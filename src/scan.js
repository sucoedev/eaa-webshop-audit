#!/usr/bin/env node
// Scanner: visits every shop's homepage and product page once, and runs
// axe-core twice per page — with the cookie banner open (first visit) and after
// dismissing it. Raw axe output, a screenshot and a metadata file are stored
// per page per state.
//
// Usage:
//   node src/scan.js --input shops.csv --contact you@example.org
// Options:
//   --out <dir>       results folder (default: results/run-<UTC timestamp>)
//   --only <ids>      comma-separated shop ids; scan only these (for re-runs)
//   --config <file>   alternative config module (default: ./config.js)
//   --headed          show the browser window (debugging)

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { parseArgs } from 'node:util';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { chromium } from 'playwright';
import * as axePlaywright from '@axe-core/playwright';

import { parseCsv } from './lib/csv.js';
import { isHttpUrl, sameSite } from './lib/urls.js';
import { detectBotProtection } from './lib/blockers.js';
import { settle, scrollThroughPage, pageStats, sleep } from './lib/page-prep.js';
import { findBannerButton, waitForBanner, dismissBanner } from './lib/banner.js';

// @axe-core/playwright has exported AxeBuilder both as a named and as a
// default export across versions; accept either.
const AxeBuilder =
  axePlaywright.AxeBuilder ?? axePlaywright.default?.AxeBuilder ?? axePlaywright.default;

const PAGE_TYPES = ['homepage', 'product'];
const STATES = ['banner_open', 'banner_closed'];
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);

// ---------------------------------------------------------------------------
// Small helpers
// ---------------------------------------------------------------------------

const firstLine = (error) => String(error?.message ?? error).split('\n')[0];

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

/** Reject if `promise` does not settle within `ms` milliseconds. */
function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Version and folder of an installed package. Reads the package.json that
 * belongs to the resolved entry file (works even when a package does not
 * export its package.json).
 */
function installedPackage(name, resolver = require) {
  try {
    let dir = path.dirname(resolver.resolve(name));
    for (;;) {
      const file = path.join(dir, 'package.json');
      if (fs.existsSync(file)) {
        const pkg = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (pkg.name === name) return { version: pkg.version, dir };
      }
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  } catch {
    return null;
  }
}

function slugify(text) {
  return String(text)
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .toLowerCase()
    .slice(0, 40);
}

/** All URLs of the HTTP redirect chain that led to `response`, in order. */
function redirectChain(response) {
  const chain = [];
  let request = response?.request();
  while (request) {
    chain.unshift(request.url());
    request = request.redirectedFrom();
  }
  return chain;
}

// ---------------------------------------------------------------------------
// Input
// ---------------------------------------------------------------------------

function loadShops(file) {
  const rows = parseCsv(fs.readFileSync(file, 'utf8'));
  const errors = [];
  const seen = new Set();
  if (rows.length === 0) errors.push('no data rows found');

  rows.forEach((row, i) => {
    const line = i + 2; // +1 for the header, +1 because lines start at 1
    for (const column of ['id', 'shop_name', 'homepage_url', 'product_url']) {
      if (!row[column]) errors.push(`line ${line}: column "${column}" is missing or empty`);
    }
    if (row.id && seen.has(row.id)) errors.push(`line ${line}: duplicate id "${row.id}"`);
    seen.add(row.id);
    for (const column of ['homepage_url', 'product_url']) {
      if (row[column] && !isHttpUrl(row[column])) {
        errors.push(`line ${line}: ${column} is not a valid http(s) URL: ${row[column]}`);
      }
    }
    row.cookie_close_selector = row.cookie_close_selector ?? '';
  });

  if (errors.length) {
    throw new Error(`Problems in ${file}:\n  - ${errors.join('\n  - ')}`);
  }
  return rows;
}

// ---------------------------------------------------------------------------
// One page (homepage or product page) of one shop
// ---------------------------------------------------------------------------

/**
 * Decide whether the loaded page can be used at all. Returns null if it can,
 * otherwise { reason, detail } for the exclusion list.
 *
 * @param response main navigation response; pass undefined to skip the checks
 *   that need it (second check, after the consent click)
 */
async function findPageProblem(page, response, requestedUrl, config) {
  const block = await detectBotProtection(page, response ?? null);
  if (block.blocked) {
    return { reason: 'bot_protection', detail: `${block.signal}: ${block.detail}` };
  }
  if (response !== undefined) {
    if (response === null) return { reason: 'no_response', detail: 'navigation returned no response' };
    if (response.status() >= 400) {
      return { reason: 'http_error', detail: `HTTP ${response.status()} ${response.statusText()}`.trim() };
    }
  }
  if (!sameSite(requestedUrl, page.url())) {
    return { reason: 'cross_domain_redirect', detail: `${requestedUrl} -> ${page.url()}` };
  }
  const stats = await pageStats(page);
  if (stats.error) return { reason: 'page_unreadable', detail: stats.error };
  if (stats.body_text_length < config.minBodyTextLength) {
    return {
      reason: 'empty_page',
      detail: `only ${stats.body_text_length} characters of visible text (minimum ${config.minBodyTextLength})`,
    };
  }
  return null;
}

async function takeScreenshot(page, dir, config) {
  try {
    fs.mkdirSync(dir, { recursive: true });
    await page.screenshot({
      path: path.join(dir, 'screenshot.png'),
      fullPage: config.fullPageScreenshot,
      timeout: 15000,
    });
    return 'screenshot.png';
  } catch {
    return null;
  }
}

/**
 * Load one URL in a fresh browser context and scan it in both banner states.
 * Always returns two records (banner_open, banner_closed) and writes them to
 * <pageDir>/<state>/meta.json — also when the page had to be excluded.
 */
async function auditPage({ browser, config, environment, runId, shop, pageType, pageDir }) {
  const url = pageType === 'homepage' ? shop.homepage_url : shop.product_url;
  fs.rmSync(pageDir, { recursive: true, force: true }); // no stale files on re-runs

  // "none" in the CSV = "I checked by hand: this shop shows no cookie banner".
  const declaredAbsent = /^none$/i.test(shop.cookie_close_selector);
  const csvSelector = declaredAbsent ? '' : shop.cookie_close_selector;

  // Fields shared by both states of this page
  const common = {
    schema_version: 1,
    run_id: runId,
    shop_id: shop.id,
    shop_name: shop.shop_name,
    page_type: pageType,
    requested_url: url,
    navigation_started_at: null,
    http_status: null,
    redirect_chain: [],
  };
  const banner = {
    csv_selector: shop.cookie_close_selector || null,
    detected_before_open_scan: null, // found while waiting, before banner_open was scanned
    present_at_open_scan: null, // still/also found right before the banner_open scan
    wait_ms: null,
    detection: null, // which button was detected (before any click)
    outcome: 'not_attempted', // closed | close_failed | not_found | declared_absent | not_attempted
    clicked: null, // which button was actually clicked, and how
    still_detected_after_close: null,
    notes: [],
  };
  const states = {};
  for (const state of STATES) {
    states[state] = {
      state,
      status: 'excluded', // becomes 'scanned' only after both axe runs succeeded
      exclusion_reason: 'not_reached',
      exclusion_detail: null,
      final_url: null,
      scan_started_at: null,
      warnings: [],
      load: null,
      scroll: null,
      page_stats: null,
      screenshot: null,
      axe: {},
    };
  }
  const exclude = (stateNames, reason, detail) => {
    for (const name of stateNames) {
      Object.assign(states[name], { status: 'excluded', exclusion_reason: reason, exclusion_detail: detail });
    }
  };
  const stateDir = (state) => path.join(pageDir, state);

  // A fresh context = no cookies, no localStorage, no cache: a first visit.
  const context = await browser.newContext({
    viewport: config.viewport,
    deviceScaleFactor: config.deviceScaleFactor,
    locale: config.locale,
    timezoneId: config.timezoneId,
    userAgent: environment.user_agent,
  });
  const page = await context.newPage();
  // Never leave a JavaScript alert/confirm hanging; dismiss = "Cancel".
  page.on('dialog', (dialog) => dialog.dismiss().catch(() => {}));

  /** Scroll, screenshot and run both axe rule sets for one banner state. */
  const scanState = async (stateName, load) => {
    const st = states[stateName];
    st.load = load;
    st.scroll = await scrollThroughPage(page, config);
    st.page_stats = await pageStats(page);
    st.final_url = page.url();

    if (stateName === 'banner_open' && !declaredAbsent) {
      // Is the banner (still) there at the moment we scan? Scrolling can make
      // "implied consent" banners disappear, and slow banners can appear late.
      const check = await findBannerButton(page, csvSelector);
      banner.present_at_open_scan = Boolean(check.info);
      if (check.info && !banner.detection) banner.detection = check.info;
      if (banner.detected_before_open_scan && !check.info) {
        st.warnings.push('banner_disappeared_before_open_scan');
      }
    }

    st.screenshot = await takeScreenshot(page, stateDir(stateName), config);
    st.scan_started_at = new Date().toISOString();

    const errors = [];
    for (const [name, tags] of Object.entries(config.rulesets)) {
      try {
        // withTags() restricts axe to rules carrying at least one of the tags.
        // AxeBuilder also scans the content of iframes.
        const results = await withTimeout(
          new AxeBuilder({ page }).withTags(tags).analyze(),
          config.axeTimeoutMs,
          `axe run "${name}"`,
        );
        const file = `axe-${name}.json`;
        writeJson(path.join(stateDir(stateName), file), results); // raw, unmodified
        st.axe[name] = {
          status: 'ok',
          file,
          tags,
          axe_core_version: results.testEngine?.version ?? null,
          counts: {
            violations: results.violations.length,
            incomplete: results.incomplete.length,
            passes: results.passes.length,
            inapplicable: results.inapplicable.length,
          },
        };
      } catch (error) {
        st.axe[name] = { status: 'error', tags, error: firstLine(error) };
        errors.push(`${name}: ${firstLine(error)}`);
      }
    }
    if (errors.length) {
      exclude([stateName], 'axe_error', errors.join(' | '));
    } else {
      Object.assign(st, { status: 'scanned', exclusion_reason: null, exclusion_detail: null });
    }
  };

  /** The actual visit. An early `return` means: stop here, the states that
   *  were not scanned have already been marked as excluded. */
  const visit = async () => {
    // ---- 1. Navigate -------------------------------------------------------
    common.navigation_started_at = new Date().toISOString();
    let response;
    try {
      response = await page.goto(url, {
        waitUntil: 'domcontentloaded',
        timeout: config.navigationTimeoutMs,
      });
    } catch (error) {
      const reason = error.name === 'TimeoutError' ? 'navigation_timeout' : 'navigation_error';
      exclude(STATES, reason, firstLine(error));
      return;
    }
    common.http_status = response ? response.status() : null;
    common.redirect_chain = redirectChain(response);

    // ---- 2. Wait until the page has settled, then sanity-check it ----------
    const load = await settle(page, config);
    states.banner_open.final_url = states.banner_closed.final_url = page.url();

    let problem = await findPageProblem(page, response, url, config);
    if (problem) {
      states.banner_open.screenshot = await takeScreenshot(page, stateDir('banner_open'), config);
      exclude(STATES, problem.reason, problem.detail);
      return;
    }

    // ---- 3. Give the cookie banner time to appear (nothing is clicked) -----
    if (declaredAbsent) {
      banner.detected_before_open_scan = false;
      banner.notes.push('declared_absent_in_csv');
    } else {
      const waited = await waitForBanner(page, csvSelector, config);
      banner.detected_before_open_scan = Boolean(waited.info);
      banner.detection = waited.info;
      banner.wait_ms = waited.waited_ms;
    }

    // ---- 4. State 1: banner open -------------------------------------------
    await scanState('banner_open', load);

    // ---- 5. Dismiss the banner ---------------------------------------------
    if (declaredAbsent) {
      banner.outcome = 'declared_absent';
    } else {
      const dismissal = await dismissBanner(page, csvSelector, config);
      banner.outcome = dismissal.outcome;
      banner.clicked = dismissal.clicked;
      banner.notes.push(...dismissal.notes);

      if (dismissal.outcome === 'not_found') {
        exclude(['banner_closed'], 'banner_not_found',
          'no cookie banner button was detected, so a banner_closed state could not be established');
        return;
      }
      if (dismissal.outcome === 'close_failed') {
        states.banner_closed.screenshot = await takeScreenshot(page, stateDir('banner_closed'), config);
        exclude(['banner_closed'], 'banner_not_closed', dismissal.clicked?.click_error ?? null);
        return;
      }
      if (!banner.present_at_open_scan) {
        // We could click a banner now that was not there when banner_open was
        // scanned: that scan may not show the banner.
        states.banner_open.warnings.push('banner_detected_only_after_open_scan');
      }
    }

    // ---- 6. State 2: banner closed -----------------------------------------
    // The consent click may reload the page; wait for it to settle again.
    await page
      .waitForLoadState('domcontentloaded', { timeout: config.navigationTimeoutMs })
      .catch(() => {});
    const loadAfterClose = await settle(page, config);
    states.banner_closed.final_url = page.url();

    problem = await findPageProblem(page, undefined, url, config);
    if (problem) {
      states.banner_closed.screenshot = await takeScreenshot(page, stateDir('banner_closed'), config);
      exclude(['banner_closed'], problem.reason, problem.detail);
      return;
    }
    if (!declaredAbsent) {
      const leftover = await findBannerButton(page, csvSelector);
      banner.still_detected_after_close = Boolean(leftover.info);
      if (leftover.info) {
        states.banner_closed.warnings.push('banner_button_still_detected_after_close');
      }
    }
    await scanState('banner_closed', loadAfterClose);
  };

  try {
    await visit();
  } catch (error) {
    // Anything unexpected: never lose the page silently.
    for (const state of STATES) {
      if (states[state].exclusion_reason === 'not_reached') {
        exclude([state], 'scanner_error', firstLine(error));
      }
    }
  } finally {
    await context.close().catch(() => {});
    banner.notes = [...new Set(banner.notes)];
  }

  // Always write both records, also for excluded states.
  return STATES.map((state) => {
    const record = { ...common, ...states[state], banner, environment };
    writeJson(path.join(stateDir(state), 'meta.json'), record);
    return record;
  });
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const { values: args } = parseArgs({
    options: {
      input: { type: 'string', default: 'shops.csv' },
      out: { type: 'string' },
      only: { type: 'string' },
      contact: { type: 'string' },
      config: { type: 'string' },
      headed: { type: 'boolean', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
  });
  if (args.help) {
    console.log('Usage: node src/scan.js --input shops.csv --contact you@example.org ' +
      '[--out <dir>] [--only id1,id2] [--config <file>] [--headed]');
    return;
  }

  const contact = args.contact ?? process.env.AUDIT_CONTACT;
  if (!contact) {
    throw new Error(
      'Please pass --contact <email or URL> (or set AUDIT_CONTACT). It is added to the user agent ' +
        'so that site owners can see who is visiting and reach you.',
    );
  }

  const configFile = path.resolve(args.config ?? path.join(PROJECT_ROOT, 'config.js'));
  const config = (await import(pathToFileURL(configFile).href)).default;

  const allShops = loadShops(args.input);
  const only = args.only ? new Set(args.only.split(',').map((s) => s.trim())) : null;
  const shops = only ? allShops.filter((shop) => only.has(shop.id)) : allShops;
  if (shops.length === 0) throw new Error('No shops to scan (check --only).');

  const startedAt = new Date();
  const stamp = startedAt.toISOString().replace(/\.\d+Z$/, 'Z').replace(/:/g, '-');
  const runId = `run-${stamp}`;
  const outDir = path.resolve(args.out ?? path.join('results', runId));
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({ headless: !args.headed });

  // The browser's own user agent plus an honest identification of this study.
  const probe = await browser.newPage();
  const defaultUserAgent = await probe.evaluate(() => navigator.userAgent);
  await probe.close();

  const axePlaywrightPkg = installedPackage('@axe-core/playwright');
  const axeCorePkg = axePlaywrightPkg
    ? installedPackage('axe-core', createRequire(path.join(axePlaywrightPkg.dir, 'package.json')))
    : null;

  const environment = {
    // The axe-core version that actually produced a result is also stored in
    // every raw result file (testEngine.version).
    axe_core_version: axeCorePkg?.version ?? null,
    axe_core_playwright_version: axePlaywrightPkg?.version ?? null,
    playwright_version: installedPackage('playwright')?.version ?? null,
    browser_name: 'chromium',
    browser_version: browser.version(),
    headless: !args.headed,
    user_agent: `${defaultUserAgent} ${config.userAgentSuffix.replace('{contact}', contact)}`,
    viewport: config.viewport,
    device_scale_factor: config.deviceScaleFactor,
    locale: config.locale,
    timezone_id: config.timezoneId,
    node_version: process.version,
    os: `${os.type()} ${os.release()} ${os.arch()}`,
  };

  const summary = {
    run_id: runId,
    started_at: startedAt.toISOString(),
    finished_at: null,
    input_file: path.resolve(args.input),
    input_sha256: crypto.createHash('sha256').update(fs.readFileSync(args.input)).digest('hex'),
    shops_in_input: allShops.length,
    shops_in_this_run: shops.length,
    only_ids: only ? [...only] : null,
    environment,
    config,
    counts: { page_states_scanned: 0, page_states_excluded: 0, exclusion_reasons: {} },
    page_states: [],
  };
  const summaryFile = path.join(outDir, `run-summary-${stamp}.json`);

  console.log(`Run ${runId}: ${shops.length} shop(s), results in ${outDir}`);
  console.log(`User agent: ${environment.user_agent}\n`);

  let firstLoad = true;
  try {
    for (const [index, shop] of shops.entries()) {
      for (const pageType of PAGE_TYPES) {
        // Politeness: one page at a time, with a pause before each new load.
        if (!firstLoad) await sleep(config.delayBetweenPageLoadsMs);
        firstLoad = false;

        const folder = `${slugify(shop.id)}_${slugify(shop.shop_name)}`;
        const pageDir = path.join(outDir, 'pages', folder, pageType);
        console.log(`[${index + 1}/${shops.length}] ${shop.shop_name} — ${pageType}`);

        const records = await auditPage({ browser, config, environment, runId, shop, pageType, pageDir });

        for (const record of records) {
          const scanned = record.status === 'scanned';
          if (scanned) {
            summary.counts.page_states_scanned++;
          } else {
            summary.counts.page_states_excluded++;
            const reasons = summary.counts.exclusion_reasons;
            reasons[record.exclusion_reason] = (reasons[record.exclusion_reason] ?? 0) + 1;
          }
          summary.page_states.push({
            shop_id: record.shop_id,
            shop_name: record.shop_name,
            page_type: record.page_type,
            state: record.state,
            status: record.status,
            exclusion_reason: record.exclusion_reason,
            exclusion_detail: record.exclusion_detail,
            requested_url: record.requested_url,
            final_url: record.final_url,
            http_status: record.http_status,
            scan_started_at: record.scan_started_at,
            banner_outcome: record.banner.outcome,
            banner_method: record.banner.clicked?.method ?? null,
            banner_button: record.banner.clicked?.button_text ?? null,
            warnings: record.warnings,
            violated_rules: Object.fromEntries(
              Object.entries(record.axe).map(([name, r]) => [name, r.counts?.violations ?? null]),
            ),
            meta_file: path.relative(outDir, path.join(pageDir, record.state, 'meta.json')),
          });
          const info = scanned
            ? Object.entries(record.axe).map(([n, r]) => `${n}: ${r.counts.violations} rules violated`).join(', ')
            : `EXCLUDED (${record.exclusion_reason}${record.exclusion_detail ? `: ${record.exclusion_detail}` : ''})`;
          console.log(`    ${record.state.padEnd(13)} ${info}`);
        }
        const b = records[0].banner;
        console.log(`    banner        ${b.outcome}` +
          (b.clicked ? ` via ${b.clicked.method}${b.clicked.cmp ? `/${b.clicked.cmp}` : ''} [${b.clicked.kind}] "${b.clicked.button_text}"` : ''));

        // Save after every page, so an interrupted run still leaves a summary.
        writeJson(summaryFile, summary);
      }
    }
  } finally {
    await browser.close().catch(() => {});
  }

  summary.finished_at = new Date().toISOString();
  writeJson(summaryFile, summary);
  console.log(`\nDone: ${summary.counts.page_states_scanned} page-states scanned, ` +
    `${summary.counts.page_states_excluded} excluded.`);
  console.log(`Run summary: ${summaryFile}`);
  console.log(`Next: node src/analyze.js ${path.relative(process.cwd(), outDir) || '.'}`);
}

main().catch((error) => {
  console.error(`\nERROR: ${error.message}`);
  process.exitCode = 1;
});
