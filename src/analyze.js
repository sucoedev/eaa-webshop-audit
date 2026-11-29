#!/usr/bin/env node
// Analysis: reads the raw results of a scan run and writes CSV tables for the
// Results section.
//
// Usage:  node src/analyze.js results/run-<timestamp>
// Output: <run folder>/analysis/
//
// Counting rules (also documented in METHODOLOGY.md):
//  - Only axe `violations` count as failures. `incomplete` ("needs review")
//    results are reported in separate columns/files and never as failures.
//  - Excluded page-states are never counted as "no violations": they are left
//    out of every denominator and listed in excluded.csv.
//  - A "site" is one row of the input CSV (shop_id).
//  - axe rules are mapped to WCAG success criteria through their tags. A rule
//    with two criteria in its tags counts towards both.

import fs from 'node:fs';
import path from 'node:path';

import { toCsv } from './lib/csv.js';
import { scFromTags, compareSc, scName, scLevel, scVersion } from './lib/wcag.js';

const PAGE_TYPES = ['homepage', 'product'];
const STATES = ['banner_open', 'banner_closed'];
const IMPACTS = ['minor', 'moderate', 'serious', 'critical'];
const CELLS = PAGE_TYPES.flatMap((p) => STATES.map((s) => `${p}|${s}`));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
const pct = (part, whole) => (whole > 0 ? ((100 * part) / whole).toFixed(1) : '');
const union = (sets) => new Set(sets.flatMap((s) => [...(s ?? [])]));
const naturalCompare = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });

function findMetaFiles(dir) {
  if (!fs.existsSync(dir)) return [];
  const found = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) found.push(...findMetaFiles(full));
    else if (entry.name === 'meta.json') found.push(full);
  }
  return found;
}

function median(values) {
  if (values.length === 0) return '';
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
const mean = (values) =>
  values.length ? (values.reduce((a, b) => a + b, 0) / values.length).toFixed(2) : '';

function writeCsv(file, rows, columns) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, toCsv(rows, columns));
}

const escapeHtml = (value) =>
  String(value ?? '').replace(/[&<>"']/g, (c) =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// ---------------------------------------------------------------------------
// Load
// ---------------------------------------------------------------------------

const runDir = process.argv[2];
if (!runDir) {
  console.error('Usage: node src/analyze.js <run folder>');
  process.exit(1);
}
const pagesDir = path.join(runDir, 'pages');
const outDir = path.join(runDir, 'analysis');

const records = findMetaFiles(pagesDir)
  .map((file) => ({ ...readJson(file), _dir: path.dirname(file) }))
  .sort(
    (a, b) =>
      naturalCompare(a.shop_id, b.shop_id) ||
      PAGE_TYPES.indexOf(a.page_type) - PAGE_TYPES.indexOf(b.page_type) ||
      STATES.indexOf(a.state) - STATES.indexOf(b.state),
  );
if (records.length === 0) {
  console.error(`No meta.json files found under ${pagesDir}`);
  process.exit(1);
}

const cellOf = (record) => `${record.page_type}|${record.state}`;
const shopNames = new Map(records.map((r) => [r.shop_id, r.shop_name]));
const allShopIds = [...shopNames.keys()];
const rulesetNames = [...new Set(records.flatMap((r) => Object.keys(r.axe ?? {})))];
const notes = []; // things worth knowing, written to analysis_info.json

// ---------------------------------------------------------------------------
// Per rule set (wcag21aa = main results, wcag22aa = separate set)
// ---------------------------------------------------------------------------

function analyzeRuleset(ruleset) {
  const dir = path.join(outDir, ruleset);

  const scannedSites = Object.fromEntries(CELLS.map((c) => [c, new Set()])); // denominators
  const violatingSites = Object.fromEntries(CELLS.map((c) => [c, new Set()]));
  const perCellValues = Object.fromEntries(CELLS.map((c) => [c, []])); // for descriptives
  const scStats = new Map(); // sc -> { rules:Set, cells: {cell: {sites:Set, nodes}} }
  const ruleStats = new Map(); // rule id -> { help, scs, cells: {...} }
  const rulesRun = new Map(); // every rule axe evaluated, with how often it ended where
  const incompleteStats = new Map();
  const siteScs = new Map(allShopIds.map((id) => [id, new Set()]));
  const siteScannedCount = new Map(allShopIds.map((id) => [id, 0]));
  const pageRows = [];

  const cellEntry = (map, key, init) => {
    if (!map.has(key)) map.set(key, { ...init, cells: Object.fromEntries(CELLS.map((c) => [c, { sites: new Set(), nodes: 0 }])) });
    return map.get(key);
  };

  for (const record of records) {
    const row = {
      shop_id: record.shop_id,
      shop_name: record.shop_name,
      page_type: record.page_type,
      state: record.state,
      status: record.status,
      exclusion_reason: record.exclusion_reason ?? '',
      banner_outcome: record.banner?.outcome ?? '',
      banner_button_kind: record.banner?.clicked?.kind ?? '',
      warnings: (record.warnings ?? []).join(' | '),
      final_url: record.final_url ?? '',
      http_status: record.http_status ?? '',
      scan_started_at: record.scan_started_at ?? '',
    };
    const axeInfo = record.axe?.[ruleset];
    if (record.status !== 'scanned' || axeInfo?.status !== 'ok') {
      pageRows.push(row); // excluded: all count columns stay empty, not 0
      continue;
    }

    const results = readJson(path.join(record._dir, axeInfo.file));
    const cell = cellOf(record);
    scannedSites[cell].add(record.shop_id);
    siteScannedCount.set(record.shop_id, siteScannedCount.get(record.shop_id) + 1);

    // Remember every rule axe evaluated (in any of the four result lists).
    for (const list of ['violations', 'incomplete', 'passes', 'inapplicable']) {
      for (const rule of results[list] ?? []) {
        if (!rulesRun.has(rule.id)) {
          rulesRun.set(rule.id, {
            rule_id: rule.id, description: rule.description, help_url: rule.helpUrl,
            success_criteria: scFromTags(rule.tags, ruleset).join(' '), tags: (rule.tags ?? []).join(' '),
            page_states_violations: 0, page_states_incomplete: 0, page_states_passes: 0, page_states_inapplicable: 0,
          });
        }
        rulesRun.get(rule.id)[`page_states_${list}`]++;
      }
    }

    // ---- violations (the only thing counted as failure) --------------------
    const pageScs = new Set();
    const nodesByImpact = Object.fromEntries(IMPACTS.map((i) => [i, 0]));
    const rulesByImpact = Object.fromEntries(IMPACTS.map((i) => [i, 0]));
    let nodesUnknownImpact = 0;
    let nodeTotal = 0;
    const unmappedRules = [];

    for (const violation of results.violations) {
      const scs = scFromTags(violation.tags, ruleset);
      if (scs.length === 0) unmappedRules.push(violation.id);
      const nodeCount = violation.nodes.length;
      nodeTotal += nodeCount;
      if (violation.impact in rulesByImpact) rulesByImpact[violation.impact]++;
      for (const node of violation.nodes) {
        // Each failing element has its own impact; fall back to the rule's.
        const impact = node.impact ?? violation.impact;
        if (impact in nodesByImpact) nodesByImpact[impact]++;
        else nodesUnknownImpact++;
      }

      const rule = cellEntry(ruleStats, violation.id, { help: violation.help, impact: violation.impact, scs });
      rule.cells[cell].sites.add(record.shop_id);
      rule.cells[cell].nodes += nodeCount;

      for (const sc of scs) {
        pageScs.add(sc);
        const entry = cellEntry(scStats, sc, { violatedBy: new Set() });
        entry.violatedBy.add(violation.id);
        entry.cells[cell].sites.add(record.shop_id);
        entry.cells[cell].nodes += nodeCount;
        siteScs.get(record.shop_id).add(sc);
      }
    }
    if (unmappedRules.length) {
      notes.push(`${ruleset}: rule(s) without a success-criterion tag violated on ${record.shop_id}/${cell}: ${unmappedRules.join(', ')}`);
    }
    if (results.violations.length > 0) violatingSites[cell].add(record.shop_id);

    // ---- incomplete: kept apart --------------------------------------------
    let incompleteNodes = 0;
    for (const item of results.incomplete) {
      incompleteNodes += item.nodes.length;
      if (!incompleteStats.has(item.id)) {
        incompleteStats.set(item.id, {
          rule_id: item.id, help: item.help, success_criteria: scFromTags(item.tags, ruleset).join(' '),
          page_states: 0, sites: new Set(), nodes: 0,
        });
      }
      const inc = incompleteStats.get(item.id);
      inc.page_states++;
      inc.sites.add(record.shop_id);
      inc.nodes += item.nodes.length;
    }

    const sortedScs = [...pageScs].sort(compareSc);
    Object.assign(row, {
      violated_sc_count: sortedScs.length,
      violated_sc: sortedScs.join(' '),
      violated_rule_count: results.violations.length,
      violated_rules: results.violations.map((v) => v.id).join(' '),
      violation_nodes: nodeTotal,
      ...Object.fromEntries(IMPACTS.map((i) => [`nodes_${i}`, nodesByImpact[i]])),
      nodes_impact_unknown: nodesUnknownImpact,
      ...Object.fromEntries(IMPACTS.map((i) => [`rules_${i}`, rulesByImpact[i]])),
      incomplete_rule_count: results.incomplete.length,
      incomplete_nodes: incompleteNodes,
      passed_rule_count: results.passes.length,
      inapplicable_rule_count: results.inapplicable.length,
      axe_core_version: results.testEngine?.version ?? '',
    });
    pageRows.push(row);
    perCellValues[cell].push({ sc: sortedScs.length, rules: results.violations.length, nodes: nodeTotal });
  }

  // ---- 1. Per page and state ----------------------------------------------
  writeCsv(path.join(dir, 'page_state_summary.csv'), pageRows, [
    'shop_id', 'shop_name', 'page_type', 'state', 'status', 'exclusion_reason',
    'violated_sc_count', 'violated_sc', 'violated_rule_count', 'violated_rules', 'violation_nodes',
    ...IMPACTS.map((i) => `nodes_${i}`), 'nodes_impact_unknown', ...IMPACTS.map((i) => `rules_${i}`),
    'incomplete_rule_count', 'incomplete_nodes', 'passed_rule_count', 'inapplicable_rule_count',
    'banner_outcome', 'banner_button_kind', 'warnings', 'final_url', 'http_status',
    'scan_started_at', 'axe_core_version',
  ]);

  // ---- 2. Per success criterion -------------------------------------------
  // List every criterion that at least one evaluated rule can test, so that
  // criteria without any violation show up with 0 instead of being absent.
  const rulesPerSc = new Map();
  for (const rule of rulesRun.values()) {
    for (const sc of rule.success_criteria.split(' ').filter(Boolean)) {
      if (!rulesPerSc.has(sc)) rulesPerSc.set(sc, new Set());
      rulesPerSc.get(sc).add(rule.rule_id);
    }
  }
  const anyScanned = union(Object.values(scannedSites));
  const allScs = [...new Set([...rulesPerSc.keys(), ...scStats.keys()])].sort(compareSc);

  const scLong = [];
  const scWide = [];
  for (const sc of allScs) {
    const stats = scStats.get(sc);
    const base = {
      success_criterion: sc, name: scName(sc), level: scLevel(sc), wcag_version: scVersion(sc),
      axe_rules_testing_it: [...(rulesPerSc.get(sc) ?? [])].sort().join(' '),
      violated_by_rules: [...(stats?.violatedBy ?? [])].sort().join(' '),
    };
    const wide = { ...base };
    let totalNodes = 0;
    for (const cell of CELLS) {
      const [pageType, state] = cell.split('|');
      const sites = stats?.cells[cell].sites.size ?? 0;
      const nodes = stats?.cells[cell].nodes ?? 0;
      const denominator = scannedSites[cell].size;
      totalNodes += nodes;
      scLong.push({
        ...base, page_type: pageType, state,
        sites_scanned: denominator, sites_violating: sites, pct_sites_violating: pct(sites, denominator),
        violation_nodes: nodes,
      });
      const prefix = `${pageType}_${state}`;
      wide[`${prefix}_sites`] = sites;
      wide[`${prefix}_pct`] = pct(sites, denominator);
    }
    const anySites = stats ? union(CELLS.map((c) => stats.cells[c].sites)).size : 0;
    wide.any_page_state_sites = anySites;
    wide.any_page_state_pct = pct(anySites, anyScanned.size);
    wide.violation_nodes_total = totalNodes;
    scWide.push(wide);
  }
  const scBaseColumns = ['success_criterion', 'name', 'level', 'wcag_version', 'axe_rules_testing_it', 'violated_by_rules'];
  writeCsv(path.join(dir, 'sc_summary_long.csv'), scLong, [
    ...scBaseColumns, 'page_type', 'state', 'sites_scanned', 'sites_violating', 'pct_sites_violating', 'violation_nodes',
  ]);
  writeCsv(path.join(dir, 'sc_summary_wide.csv'), scWide, [
    ...scBaseColumns,
    ...CELLS.flatMap((c) => { const p = c.replace('|', '_'); return [`${p}_sites`, `${p}_pct`]; }),
    'any_page_state_sites', 'any_page_state_pct', 'violation_nodes_total',
  ]);

  // ---- 2b. Per axe rule (finer-grained than success criteria) ---------------
  const ruleLong = [];
  for (const [ruleId, stats] of [...ruleStats.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    for (const cell of CELLS) {
      const [pageType, state] = cell.split('|');
      ruleLong.push({
        rule_id: ruleId, help: stats.help, impact: stats.impact, success_criteria: stats.scs.join(' '),
        page_type: pageType, state,
        sites_scanned: scannedSites[cell].size,
        sites_violating: stats.cells[cell].sites.size,
        pct_sites_violating: pct(stats.cells[cell].sites.size, scannedSites[cell].size),
        violation_nodes: stats.cells[cell].nodes,
      });
    }
  }
  writeCsv(path.join(dir, 'rule_summary_long.csv'), ruleLong, [
    'rule_id', 'help', 'impact', 'success_criteria', 'page_type', 'state',
    'sites_scanned', 'sites_violating', 'pct_sites_violating', 'violation_nodes',
  ]);

  // ---- 3. Overall: share of sites with at least one violation --------------
  const scopes = [
    ['any page, any banner state', CELLS],
    ...CELLS.map((c) => [c.replace('|', ', '), [c]]),
    ...PAGE_TYPES.map((p) => [`${p}, any banner state`, CELLS.filter((c) => c.startsWith(`${p}|`))]),
    ...STATES.map((s) => [`any page, ${s}`, CELLS.filter((c) => c.endsWith(`|${s}`))]),
  ];
  const overall = scopes.map(([scope, cells]) => {
    // Denominator: sites with at least one scanned page-state in this scope.
    const scanned = union(cells.map((c) => scannedSites[c]));
    const violating = union(cells.map((c) => violatingSites[c]));
    return {
      scope, sites_scanned: scanned.size, sites_with_violation: violating.size,
      pct_sites_with_violation: pct(violating.size, scanned.size),
    };
  });
  // Complete cases: only sites for which all four page-states were scanned.
  const complete = allShopIds.filter((id) => CELLS.every((c) => scannedSites[c].has(id)));
  const completeViolating = complete.filter((id) => CELLS.some((c) => violatingSites[c].has(id)));
  overall.push({
    scope: 'complete cases only (all four page-states scanned), any page-state',
    sites_scanned: complete.length, sites_with_violation: completeViolating.length,
    pct_sites_with_violation: pct(completeViolating.length, complete.length),
  });
  for (const row of overall) {
    row.ruleset = ruleset;
    row.sites_in_results = allShopIds.length; // incl. sites that were excluded completely
  }
  writeCsv(path.join(dir, 'overall.csv'), overall, [
    'ruleset', 'scope', 'sites_in_results', 'sites_scanned', 'sites_with_violation', 'pct_sites_with_violation',
  ]);

  // ---- 3b. Descriptive statistics per page type and banner state -----------
  const describe = (scope, values) => ({
    ruleset, scope,
    page_states_scanned: values.length,
    page_states_with_violation: values.filter((v) => v.rules > 0).length,
    pct_page_states_with_violation: pct(values.filter((v) => v.rules > 0).length, values.length),
    ...Object.fromEntries(
      [['violated_sc', 'sc'], ['violated_rules', 'rules'], ['violation_nodes', 'nodes']].flatMap(([label, key]) => {
        const xs = values.map((v) => v[key]);
        return [
          [`${label}_mean`, mean(xs)], [`${label}_median`, median(xs)],
          [`${label}_min`, xs.length ? Math.min(...xs) : ''], [`${label}_max`, xs.length ? Math.max(...xs) : ''],
        ];
      }),
    ),
  });
  const descriptives = [
    describe('all scanned page-states', CELLS.flatMap((c) => perCellValues[c])),
    ...CELLS.map((c) => describe(c.replace('|', ', '), perCellValues[c])),
  ];
  writeCsv(path.join(dir, 'descriptives.csv'), descriptives, Object.keys(descriptives[0]));

  // ---- 3c. Per site ---------------------------------------------------------
  const siteRows = allShopIds.map((id) => {
    const scs = [...siteScs.get(id)].sort(compareSc);
    const scannedCount = siteScannedCount.get(id);
    return {
      shop_id: id, shop_name: shopNames.get(id), page_states_scanned: scannedCount,
      // Empty (not "no") when nothing could be scanned for this site.
      has_violation: scannedCount === 0 ? '' : CELLS.some((c) => violatingSites[c].has(id)) ? 'yes' : 'no',
      distinct_violated_sc_count: scannedCount === 0 ? '' : scs.length,
      distinct_violated_sc: scs.join(' '),
    };
  });
  writeCsv(path.join(dir, 'site_summary.csv'), siteRows, [
    'shop_id', 'shop_name', 'page_states_scanned', 'has_violation', 'distinct_violated_sc_count', 'distinct_violated_sc',
  ]);

  // ---- 4. Incomplete ("needs review") — never counted as failures ----------
  const incompleteRows = [...incompleteStats.values()]
    .sort((a, b) => a.rule_id.localeCompare(b.rule_id))
    .map((inc) => ({ ...inc, sites: inc.sites.size }));
  writeCsv(path.join(dir, 'incomplete_by_rule.csv'), incompleteRows, [
    'rule_id', 'help', 'success_criteria', 'page_states', 'sites', 'nodes',
  ]);

  // ---- 5. Which rules did axe evaluate? ----------
  writeCsv(
    path.join(dir, 'rules_run.csv'),
    [...rulesRun.values()].sort((a, b) => a.rule_id.localeCompare(b.rule_id)),
    ['rule_id', 'description', 'success_criteria', 'tags', 'page_states_violations',
      'page_states_incomplete', 'page_states_passes', 'page_states_inapplicable', 'help_url'],
  );

  return {
    ruleset,
    rules_evaluated: rulesRun.size,
    success_criteria_covered: rulesPerSc.size,
    sites_with_any_scan: anyScanned.size,
    headline: overall[0],
  };
}

// ---------------------------------------------------------------------------
// Tables that do not depend on the rule set
// ---------------------------------------------------------------------------

function writeExcluded() {
  const rows = records
    .filter((r) => r.status !== 'scanned')
    .map((r) => ({
      shop_id: r.shop_id, shop_name: r.shop_name, page_type: r.page_type, state: r.state,
      exclusion_reason: r.exclusion_reason, exclusion_detail: r.exclusion_detail ?? '',
      requested_url: r.requested_url, final_url: r.final_url ?? '', http_status: r.http_status ?? '',
      navigation_started_at: r.navigation_started_at ?? '',
      screenshot: r.screenshot ? path.relative(outDir, path.join(r._dir, r.screenshot)) : '',
    }));
  writeCsv(path.join(outDir, 'excluded.csv'), rows, [
    'shop_id', 'shop_name', 'page_type', 'state', 'exclusion_reason', 'exclusion_detail',
    'requested_url', 'final_url', 'http_status', 'navigation_started_at', 'screenshot',
  ]);
  return rows;
}

function writeBannerHandling() {
  // The banner record is shared by both states of a page; one row per page.
  const byPage = new Map();
  for (const r of records) {
    const key = `${r.shop_id}|${r.page_type}`;
    if (!byPage.has(key)) byPage.set(key, {});
    byPage.get(key)[r.state] = r;
  }
  const rows = [...byPage.values()].map((pair) => {
    const any = pair.banner_open ?? pair.banner_closed;
    const b = any.banner ?? {};
    const c = b.clicked ?? {};
    return {
      shop_id: any.shop_id, shop_name: any.shop_name, page_type: any.page_type,
      csv_selector: b.csv_selector ?? '',
      detected_before_open_scan: b.detected_before_open_scan ?? '',
      present_at_open_scan: b.present_at_open_scan ?? '',
      outcome: b.outcome ?? '',
      clicked_method: c.method ?? '', clicked_cmp: c.cmp ?? '', clicked_kind: c.kind ?? '',
      clicked_button_text: c.button_text ?? '', clicked_selector: c.selector ?? '',
      clicked_text_pattern: c.pattern ?? '', click_mode: c.click_mode ?? '',
      in_iframe: c.in_iframe ?? '', still_detected_after_close: b.still_detected_after_close ?? '',
      notes: (b.notes ?? []).join(' | '),
      banner_open_status: pair.banner_open?.status ?? '', banner_closed_status: pair.banner_closed?.status ?? '',
      banner_open_warnings: (pair.banner_open?.warnings ?? []).join(' | '),
      banner_closed_warnings: (pair.banner_closed?.warnings ?? []).join(' | '),
    };
  });
  writeCsv(path.join(outDir, 'banner_handling.csv'), rows, Object.keys(rows[0]));
  return rows;
}

/** One HTML page with all screenshots, to check banner handling by eye. */
function writeReviewPage() {
  const rowsHtml = records
    .map((r) => {
      const shot = r.screenshot ? path.relative(outDir, path.join(r._dir, r.screenshot)).split(path.sep).join('/') : null;
      const clicked = r.banner?.clicked;
      const bannerText = r.banner
        ? `${r.banner.outcome}${clicked ? ` — ${clicked.method}${clicked.cmp ? `/${clicked.cmp}` : ''}, ${clicked.kind}, “${clicked.button_text}”` : ''}`
        : '';
      const status = r.status === 'scanned' ? 'scanned' : `EXCLUDED: ${r.exclusion_reason}`;
      return `<tr>
  <th scope="row">${escapeHtml(r.shop_id)} ${escapeHtml(r.shop_name)}<br>${escapeHtml(r.page_type)} / ${escapeHtml(r.state)}</th>
  <td>${escapeHtml(status)}<br>${escapeHtml(r.exclusion_detail ?? '')}</td>
  <td>${escapeHtml(bannerText)}<br>${escapeHtml((r.warnings ?? []).join(', '))}</td>
  <td>${shot ? `<a href="${escapeHtml(shot)}"><img src="${escapeHtml(shot)}" alt="Screenshot of ${escapeHtml(r.shop_name)} ${escapeHtml(r.page_type)}, ${escapeHtml(r.state)}" loading="lazy"></a>` : 'no screenshot'}</td>
</tr>`;
    })
    .join('\n');
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Screenshot review</title>
<style>
  body { font-family: system-ui, sans-serif; margin: 1rem; }
  table { border-collapse: collapse; width: 100%; }
  th, td { border: 1px solid #767676; padding: .5rem; vertical-align: top; text-align: left; }
  img { width: 480px; max-width: 100%; height: auto; display: block; }
</style>
</head>
<body>
<h1>Screenshot review</h1>
<p>Check for every page that the banner is visible in <code>banner_open</code> and gone in <code>banner_closed</code>, and that the page is the real page (not a block or error page).</p>
<table>
<thead><tr><th scope="col">Page / state</th><th scope="col">Status</th><th scope="col">Banner handling / warnings</th><th scope="col">Screenshot</th></tr></thead>
<tbody>
${rowsHtml}
</tbody>
</table>
</body>
</html>
`;
  fs.writeFileSync(path.join(outDir, 'review.html'), html);
}

// ---------------------------------------------------------------------------
// Run
// ---------------------------------------------------------------------------

fs.mkdirSync(outDir, { recursive: true });
const rulesetSummaries = rulesetNames.map(analyzeRuleset);
const excluded = writeExcluded();
writeBannerHandling();
writeReviewPage();

// Reproducibility check: were all results produced with the same versions?
const distinct = (values) => [...new Set(values.filter((v) => v !== null && v !== undefined))];
const axeVersions = distinct(records.flatMap((r) => Object.values(r.axe ?? {}).map((a) => a.axe_core_version)));
const browserVersions = distinct(records.map((r) => r.environment?.browser_version));
const playwrightVersions = distinct(records.map((r) => r.environment?.playwright_version));
const runIds = distinct(records.map((r) => r.run_id));
if (axeVersions.length > 1) notes.push(`Results come from more than one axe-core version: ${axeVersions.join(', ')}`);
if (browserVersions.length > 1) notes.push(`Results come from more than one Chromium version: ${browserVersions.join(', ')}`);
if (runIds.length > 1) notes.push(`Results come from ${runIds.length} scanner runs (re-runs): ${runIds.join(', ')}`);

const scanTimes = records.map((r) => r.scan_started_at ?? r.navigation_started_at).filter(Boolean).sort();
const info = {
  generated_at: new Date().toISOString(),
  run_folder: path.resolve(runDir),
  sites_in_results: allShopIds.length,
  page_states_total: records.length,
  page_states_scanned: records.filter((r) => r.status === 'scanned').length,
  page_states_excluded: excluded.length,
  exclusion_reasons: excluded.reduce((acc, r) => ({ ...acc, [r.exclusion_reason]: (acc[r.exclusion_reason] ?? 0) + 1 }), {}),
  first_scan_at: scanTimes[0] ?? null,
  last_scan_at: scanTimes.at(-1) ?? null,
  axe_core_versions: axeVersions,
  chromium_versions: browserVersions,
  playwright_versions: playwrightVersions,
  run_ids: runIds,
  rulesets: rulesetSummaries,
  notes,
};
fs.writeFileSync(path.join(outDir, 'analysis_info.json'), JSON.stringify(info, null, 2));

console.log(`Analysed ${records.length} page-states of ${allShopIds.length} site(s): ` +
  `${info.page_states_scanned} scanned, ${info.page_states_excluded} excluded.`);
for (const s of rulesetSummaries) {
  console.log(`  ${s.ruleset}: ${s.rules_evaluated} rules evaluated covering ${s.success_criteria_covered} success criteria; ` +
    `${s.headline.sites_with_violation}/${s.headline.sites_scanned} sites with at least one violation ` +
    `(${s.headline.pct_sites_with_violation}%)`);
}
for (const note of notes) console.log(`  NOTE: ${note}`);
console.log(`Tables written to ${outDir}`);
