// Cookie banner detection and dismissal.
//
// Order of preference (first hit wins):
//   1. the per-site selector from the CSV (kind "custom")
//   2. an ACCEPT button of a known consent-management platform (CMP)
//   3. an ACCEPT button found by its text (Dutch / English)
//   4. a REJECT button of a known CMP
//   5. a REJECT button found by its text
// So "accept" always beats "reject", and within each kind a known CMP selector
// beats text matching. Reject is only a fallback, for banners where no accept
// button is recognised on the first layer. Only buttons on the first layer of
// the banner are considered: we never open a settings dialog, because that
// takes several site-specific clicks.
//
// The order of the kinds is set in KIND_PREFERENCE below.
//
// Everything is searched in the main document and in all iframes, and
// Playwright's CSS engine also looks inside open shadow DOM, which several
// CMPs use.

/** Which kind of button is tried first. The CSV selector always comes before both. */
export const KIND_PREFERENCE = ['accept', 'reject'];

// ---------------------------------------------------------------------------
// 1. Known consent-management platforms
// ---------------------------------------------------------------------------
// Selectors must be single compound selectors (no spaces / combinators),
// because the matching selector is identified with element.matches().
// These IDs/classes come from the CMPs' standard templates; shops can
// customise them, in which case text matching is the fallback.
export const CMPS = [
  {
    name: 'Cookiebot',
    reject: ['#CybotCookiebotDialogBodyButtonDecline'],
    accept: ['#CybotCookiebotDialogBodyLevelButtonLevelOptinAllowAll', '#CybotCookiebotDialogBodyButtonAccept'],
  },
  {
    name: 'OneTrust',
    reject: ['#onetrust-reject-all-handler'],
    accept: ['#onetrust-accept-btn-handler'],
  },
  {
    name: 'Didomi',
    reject: ['#didomi-notice-disagree-button', '.didomi-continue-without-agreeing'],
    accept: ['#didomi-notice-agree-button'],
  },
  {
    name: 'Usercentrics',
    reject: ['[data-testid="uc-deny-all-button"]', 'button.uc-deny-button'],
    accept: ['[data-testid="uc-accept-all-button"]', 'button.uc-accept-button'],
  },
  {
    name: 'CookieYes',
    reject: ['.cky-btn-reject'],
    accept: ['.cky-btn-accept'],
  },
  {
    name: 'Complianz',
    reject: ['.cmplz-btn.cmplz-deny'],
    accept: ['.cmplz-btn.cmplz-accept'],
  },
  {
    name: 'CookieFirst',
    reject: ['[data-cookiefirst-action="reject"]'],
    accept: ['[data-cookiefirst-action="accept"]'],
  },
  {
    name: 'Cookie-Script',
    reject: ['#cookiescript_reject'],
    accept: ['#cookiescript_accept'],
  },
  {
    name: 'iubenda',
    reject: ['.iubenda-cs-reject-btn'],
    accept: ['.iubenda-cs-accept-btn'],
  },
  {
    name: 'TrustArc',
    reject: ['#truste-consent-required'],
    accept: ['#truste-consent-button'],
  },
  {
    name: 'Sourcepoint',
    reject: ['button.sp_choice_type_13', 'button.sp_choice_type_REJECT_ALL'],
    accept: ['button.sp_choice_type_11', 'button.sp_choice_type_ACCEPT_ALL'],
  },
  {
    name: 'Shopify',
    reject: ['#shopify-pc__banner__btn-decline'],
    accept: ['#shopify-pc__banner__btn-accept'],
  },
  {
    name: 'Osano',
    reject: ['.osano-cm-deny'],
    accept: ['.osano-cm-accept-all'],
  },
  {
    name: 'Klaro',
    reject: ['.cm-btn-decline'],
    accept: ['.cm-btn-success'],
  },
];

// ---------------------------------------------------------------------------
// 2. Button texts
// ---------------------------------------------------------------------------
// Patterns are matched against the NORMALISED label (see normalizeLabel) and
// must match the whole label, so "Accepteren" matches but a sentence that
// merely contains the word does not.
export const REJECT_PATTERNS = [
  // Dutch
  /^(alles|alle|alle cookies|cookies|optionele cookies|alle optionele cookies) (weigeren|afwijzen)$/,
  /^(weigeren|weiger|afwijzen)$/,
  /^weiger (alles|alle|cookies|alle cookies|optionele cookies)$/,
  /^(alleen|enkel|uitsluitend) (de )?(strikt )?(noodzakelijke?|functionele?|essenti[eë]le|vereiste|technische)( cookies)?( accepteren| toestaan| gebruiken)?$/,
  /^(accepteer|sta) (alleen|enkel) (de )?(strikt )?(noodzakelijke?|functionele?|essenti[eë]le)( cookies)?( toe)?$/,
  /^nee( bedankt| dank je| dank u| liever niet)?$/,
  /^liever niet$/,
  /^niet (akkoord|accepteren|toestaan)$/,
  /^(doorgaan|ga verder|verder|verdergaan) zonder (te )?(accepteren|akkoord|toestemming)$/,
  
  // English
  /^(reject|decline|deny|refuse)( all| cookies| all cookies| optional cookies| non essential cookies)?$/,
  /^(accept |allow |use )?only (strictly )?(necessary|essential|required|functional)( cookies)?$/,
  /^(accept |allow |use )?(strictly )?(necessary|essential|required|functional)( cookies)? only$/,
  /^(continue|proceed) without (accepting|agreeing|consent)$/,
  /^no( thanks| thank you)?$/,
  /^(i )?(disagree|do not accept|dont accept|do not agree|dont agree)$/,
];

export const ACCEPT_PATTERNS = [
  // Dutch
  /^(ja )?((alles|alle|alle cookies|cookies) )?(accepteren|toestaan|aanvaarden)( (en )?(doorgaan|sluiten|verder|verdergaan))?$/,
  /^(ja )?(ik )?accepteer( (alles|alle|cookies|alle cookies))?( (en )?(doorgaan|sluit|sluiten|ga verder))?$/,
  /^sta (alles|alle cookies|cookies) toe$/,
  /^(ja )?((ik )?ga |ik ben )?akkoord( met (alle )?cookies)?( (en )?(doorgaan|sluiten|verder|verdergaan))?$/,
  /^(ja |ok |oke |oké |okay )?(prima|ok|oke|oké|okay|graag|(dat )?is goed|helemaal goed|dat is (ok|oke|oké|prima)|begrepen|(ik )?begrijp het|ik snap het)$/,
  /^ja$/,

  // English
  /^(yes )?(accept|allow|agree)( all| cookies| all cookies| to all)?( (and )?(close|continue|proceed))?$/,
  /^(yes )?i (accept|agree)( all| all cookies| to all| to all cookies)?$/,
  /^(ok |okay )?(got it|yes|understood|i understand|thats ok|thats okay|thats fine)$/,
];

/**
 * Normalise a button label for matching: lower case, apostrophes removed,
 * punctuation/emoji replaced by spaces, whitespace collapsed.
 *   "Nee, liever niet!" -> "nee liever niet"
 */
export function normalizeLabel(raw) {
  return String(raw ?? '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/**
 * Classify a raw label as 'reject', 'accept' or null.
 *
 * Reject is tested first on purpose, independent of KIND_PREFERENCE: labels
 * such as "Accept only necessary" contain an accept word but mean reject, so
 * the more specific reject patterns must get the first say. This only decides
 * what a label MEANS; which kind is clicked is decided in findBannerButton.
 */
export function classifyLabel(raw) {
  const label = normalizeLabel(raw);
  if (!label) return null;
  const reject = REJECT_PATTERNS.find((p) => p.test(label));
  if (reject) return { kind: 'reject', pattern: String(reject) };
  const accept = ACCEPT_PATTERNS.find((p) => p.test(label));
  if (accept) return { kind: 'accept', pattern: String(accept) };
  return null;
}

// Elements considered "buttons" for text matching.
const CLICKABLE = 'button, [role="button"], a, input[type="button"], input[type="submit"]';
// Attribute used to hand the chosen element from in-page code to Playwright.
const MARK_ATTR = 'data-eaa-audit-target';

// ---------------------------------------------------------------------------
// In-page helpers (these functions are serialised and run inside the page, so
// they cannot use anything from this module's scope)
// ---------------------------------------------------------------------------

/** Return index + label of every visible clickable element with a short label. */
function collectCandidatesInPage(elements) {
  const out = [];
  elements.forEach((el, index) => {
    const rect = el.getBoundingClientRect();
    if (rect.width < 1 || rect.height < 1) return;
    if (typeof el.checkVisibility === 'function' &&
        !el.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) return;
    const raw = (el.tagName === 'INPUT' ? el.value : el.innerText) ||
      el.getAttribute('aria-label') || el.getAttribute('title') || '';
    const text = raw.replace(/\s+/g, ' ').trim();
    if (text && text.length <= 80) out.push({ index, text });
  });
  return out;
}

/**
 * Check that element #index still has the expected label and sits in a
 * "cookie context"; optionally mark it so Playwright can click it.
 *
 * Cookie context = an ancestor (not <body>/<html> of the top document) whose
 * id/class/aria-label mentions cookie/consent/gdpr, or whose own text mentions
 * "cookie" and is short enough to be a banner rather than the whole page.
 * This is what stops a generic "OK" or "Nee" button elsewhere on the page
 * (newsletter pop-up, size picker) from being mistaken for the cookie banner.
 */
function confirmCandidateInPage(elements, { index, text, mark, markAttr }) {
  const el = elements[index];
  if (!el) return null;
  const raw = (el.tagName === 'INPUT' ? el.value : el.innerText) ||
    el.getAttribute('aria-label') || el.getAttribute('title') || '';
  if (raw.replace(/\s+/g, ' ').trim() !== text) return null; // DOM changed in between

  const ATTR_HINT = /cookie|consent|gdpr/i;
  const MAX_CONTEXT_TEXT = 4000;
  const isSubframe = window.top !== window;
  let context = null;
  let node = el;
  for (let depth = 0; node && depth < 25 && !context; depth++) {
    const isRoot = node === document.body || node === document.documentElement;
    // In the top document <body> is "the whole page", not a banner. Inside an
    // iframe the whole document may well be the banner, so <body> counts.
    if (isRoot && !isSubframe) break;
    const attrs = [
      node.id,
      typeof node.className === 'string' ? node.className : '',
      node.getAttribute('aria-label') || '',
    ].join(' ');
    if (ATTR_HINT.test(attrs)) {
      context = 'ancestor_attribute';
    } else {
      const ancestorText = node.innerText || node.textContent || '';
      if (ancestorText.length <= MAX_CONTEXT_TEXT && /cookie/i.test(ancestorText)) {
        context = 'ancestor_text';
      }
    }
    if (isRoot) break;
    // Walk up; at the top of a shadow tree continue with the shadow host.
    const root = node.getRootNode();
    node = node.parentElement || (root instanceof ShadowRoot ? root.host : null);
  }
  if (!context) return null;
  if (mark) el.setAttribute(markAttr, '1');
  return { context, tag: el.tagName.toLowerCase() };
}

// ---------------------------------------------------------------------------
// Node-side search
// ---------------------------------------------------------------------------

function frameInfo(page, frame) {
  return { in_iframe: frame !== page.mainFrame(), frame_url: frame.url() };
}

async function labelOf(locator) {
  try {
    const text = await locator.evaluate(
      (el) => (el.tagName === 'INPUT' ? el.value : el.innerText) || el.getAttribute('aria-label') || '',
      undefined,
      { timeout: 2000 },
    );
    return text.replace(/\s+/g, ' ').trim().slice(0, 120);
  } catch {
    return '';
  }
}

/** First visible element matching `selector` in any frame (main frame first). */
async function firstVisible(page, selector) {
  for (const frame of page.frames()) {
    try {
      const locator = frame.locator(selector).filter({ visible: true }).first();
      if ((await locator.count()) > 0) return { frame, locator };
    } catch {
      // detached frame or invalid selector in this frame: try the next one
    }
  }
  return null;
}

async function findCmpButton(page, kind) {
  const selectors = CMPS.flatMap((cmp) => cmp[kind]);
  const hit = await firstVisible(page, selectors.join(', '));
  if (!hit) return null;
  // Work out which selector (and therefore which CMP) matched.
  const matched = await hit.locator
    .evaluate((el, list) => list.find((s) => el.matches(s)) ?? null, selectors, { timeout: 2000 })
    .catch(() => null);
  const cmp = CMPS.find((c) => c[kind].includes(matched));
  return {
    locator: hit.locator,
    info: {
      method: 'cmp',
      cmp: cmp ? cmp.name : 'unknown',
      kind,
      selector: matched,
      button_text: await labelOf(hit.locator),
      ...frameInfo(page, hit.frame),
    },
  };
}

async function findTextButton(page, kind, mark, candidateCache) {
  for (const frame of page.frames()) {
    try {
      const clickable = frame.locator(CLICKABLE);
      if (!candidateCache.has(frame)) {
        candidateCache.set(frame, await clickable.evaluateAll(collectCandidatesInPage));
      }
      for (const candidate of candidateCache.get(frame)) {
        const cls = classifyLabel(candidate.text);
        if (!cls || cls.kind !== kind) continue;
        const confirmed = await clickable.evaluateAll(confirmCandidateInPage, {
          index: candidate.index,
          text: candidate.text,
          mark,
          markAttr: MARK_ATTR,
        });
        if (!confirmed) continue; // right words, but not inside a cookie banner
        return {
          locator: mark ? frame.locator(`[${MARK_ATTR}="1"]`).first() : null,
          info: {
            method: 'text',
            kind,
            button_text: candidate.text,
            pattern: cls.pattern,
            cookie_context: confirmed.context,
            element: confirmed.tag,
            ...frameInfo(page, frame),
          },
        };
      }
    } catch {
      // frame navigated or was detached while we looked at it
    }
  }
  return null;
}

/**
 * Look for a button that dismisses the cookie banner.
 *
 * @param {import('playwright').Page} page
 * @param {string} csvSelector optional per-site selector ('' if none)
 * @param {{mark?: boolean}} options mark=true prepares a text match for clicking
 *   (adds a data- attribute to the element). Detection before the banner_open
 *   scan uses mark=false so that the page is not modified before it is scanned.
 * @returns {Promise<{info: object|null, locator: import('playwright').Locator|null, notes: string[]}>}
 */
export async function findBannerButton(page, csvSelector, { mark = false } = {}) {
  const notes = [];

  if (csvSelector) {
    const hit = await firstVisible(page, csvSelector);
    if (hit) {
      return {
        locator: hit.locator,
        info: {
          method: 'csv_selector',
          kind: 'custom',
          selector: csvSelector,
          button_text: await labelOf(hit.locator),
          ...frameInfo(page, hit.frame),
        },
        notes,
      };
    }
    notes.push('csv_selector_no_visible_match');
  }

  const candidateCache = new Map();
  for (const kind of KIND_PREFERENCE) {
    const found =
      (await findCmpButton(page, kind)) ?? (await findTextButton(page, kind, mark, candidateCache));
    if (found) return { ...found, notes };
  }
  return { info: null, locator: null, notes };
}

/** Poll for a banner button until one is found or the time is up. */
export async function waitForBanner(page, csvSelector, config) {
  const started = Date.now();
  let last = { info: null, locator: null, notes: [] };
  for (;;) {
    last = await findBannerButton(page, csvSelector, { mark: false });
    const waited = Date.now() - started;
    if (last.info || waited >= config.bannerWaitMs) {
      return { info: last.info, notes: last.notes, waited_ms: waited };
    }
    await new Promise((resolve) => setTimeout(resolve, config.bannerPollIntervalMs));
  }
}

/**
 * Find the banner button and click it once.
 *
 * outcome:
 *   'closed'        button clicked and it disappeared
 *   'close_failed'  button found, but clicking failed or it stayed visible
 *   'not_found'     no banner button found
 */
export async function dismissBanner(page, csvSelector, config) {
  const { info, locator, notes } = await findBannerButton(page, csvSelector, { mark: true });
  if (!info) return { outcome: 'not_found', clicked: null, notes };

  const clicked = { ...info };
  try {
    await locator.click({ timeout: 5000 });
    clicked.click_mode = 'normal';
  } catch (firstError) {
    // Playwright refuses to click elements that are covered or still moving.
    // Retry once without those checks before giving up.
    try {
      await locator.click({ timeout: 3000, force: true });
      clicked.click_mode = 'forced';
    } catch (secondError) {
      clicked.click_error = String(secondError.message ?? secondError).split('\n')[0];
      return { outcome: 'close_failed', clicked, notes };
    }
  }

  // The banner counts as closed when the clicked button is gone (hidden or
  // removed, also when the click made the page reload).
  let closed;
  try {
    await locator.waitFor({ state: 'hidden', timeout: config.bannerCloseTimeoutMs });
    closed = true;
  } catch {
    // Either the button is really still visible (timeout), or the wait itself
    // broke because the iframe that contained the banner was removed. In the
    // second case asking for visibility fails too, and the button is gone.
    closed = !(await locator.isVisible().catch(() => false));
  }

  // Remove our marker again if the element still exists (hidden, not removed).
  await locator
    .evaluate((el, attr) => el.removeAttribute(attr), MARK_ATTR, { timeout: 500 })
    .catch(() => {});

  if (!closed) {
    clicked.click_error = 'button still visible after click';
    return { outcome: 'close_failed', clicked, notes };
  }
  return { outcome: 'closed', clicked, notes };
}