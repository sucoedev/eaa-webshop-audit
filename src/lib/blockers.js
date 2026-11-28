// Detection of bot-protection / CAPTCHA interstitials.
//
// If a shop serves a challenge page instead of the real page, axe would scan
// the challenge page and we would report a nearly "clean" result. So every
// loaded page is checked against the signals below and excluded on a hit.
// We never try to solve or bypass a challenge.
//
// The signals are heuristics. Each hit is recorded with the name of the signal
// so that you can verify exclusions against the screenshot.

// Page titles used by well-known interstitials (English and Dutch variants).
const TITLE_PATTERNS = [
  /^just a moment/i, // Cloudflare
  /^nog even geduld/i, // Cloudflare (nl)
  /^een ogenblik/i, // Cloudflare (nl, older)
  /attention required/i, // Cloudflare block page
  /^access denied/i, // Akamai and others
  /^toegang geweigerd/i,
  /pardon our interruption/i, // Imperva / Distil
  /^robot check/i,
  /bot verification/i,
  /are you (a )?(human|robot)/i,
  /verify(ing)? (that )?you are (a )?human/i,
  /human verification/i,
  /security check/i,
  /^ddos-guard/i,
];

// Elements that only exist on challenge pages. Deliberately NOT included:
// generic reCAPTCHA/hCaptcha/Turnstile widgets and Cloudflare's
// /cdn-cgi/challenge-platform/ scripts, because those also appear on normal
// pages (newsletter forms, background bot scoring).
const CHALLENGE_SELECTORS = [
  ['cloudflare_challenge_form', '#challenge-form, #challenge-running, #challenge-error-text, #cf-challenge-running'],
  ['datadome_captcha', 'iframe[src*="captcha-delivery.com"]'],
  ['perimeterx_captcha', '#px-captcha'],
  ['imperva_incapsula', 'iframe[src*="_Incapsula_Resource"]'],
];

// Phrases that indicate a block page. Only used when the page has very little
// text, so that a normal page that merely mentions "captcha" is not excluded.
const SHORT_PAGE_TEXT_PATTERN =
  /captcha|are you a (human|robot)|verify (that )?you are (a )?human|unusual traffic|automated (access|requests|queries)|incapsula incident|request unsuccessful|you have been blocked|access denied|toegang geweigerd|ben(t)? (je|u) een robot|geen robot|verdacht verkeer/i;
const SHORT_PAGE_MAX_CHARS = 1500;

/**
 * @param {import('playwright').Page} page
 * @param {import('playwright').Response|null} response main navigation response (may be null)
 * @returns {Promise<{blocked: boolean, signal?: string, detail?: string}>}
 */
export async function detectBotProtection(page, response) {
  // 1. Cloudflare marks challenge responses with this header.
  const cfMitigated = response?.headers()?.['cf-mitigated'];
  if (cfMitigated) {
    return { blocked: true, signal: 'cloudflare_cf_mitigated_header', detail: `cf-mitigated: ${cfMitigated}` };
  }

  // 2. Page title
  const title = await page.title().catch(() => '');
  for (const pattern of TITLE_PATTERNS) {
    if (pattern.test(title.trim())) {
      return { blocked: true, signal: 'title_pattern', detail: `title "${title.trim()}" matches ${pattern}` };
    }
  }

  // 3. Challenge-only elements
  for (const [name, selector] of CHALLENGE_SELECTORS) {
    const count = await page.locator(selector).count().catch(() => 0);
    if (count > 0) return { blocked: true, signal: name, detail: `selector matched: ${selector}` };
  }

  // 4. Short page with block-page wording
  const bodyText = await page
    .evaluate(() => (document.body ? document.body.innerText : ''))
    .catch(() => '');
  if (bodyText.length <= SHORT_PAGE_MAX_CHARS) {
    const match = bodyText.match(SHORT_PAGE_TEXT_PATTERN);
    if (match) {
      return {
        blocked: true,
        signal: 'short_page_block_text',
        detail: `page has only ${bodyText.length} characters of text and contains "${match[0]}"`,
      };
    }
  }

  return { blocked: false };
}
