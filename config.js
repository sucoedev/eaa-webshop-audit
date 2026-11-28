// All tunable settings of the audit live here.
// A copy of this object is stored in every run summary.

export default {
  // ---- Browser environment -------------------------------------------------
  // Fixed desktop viewport. 1920x1080 is a common desktop resolution; what
  // matters for reproducibility is that it is fixed and reported.
  viewport: { width: 1920, height: 1080 },
  deviceScaleFactor: 1,
  // Locale sets navigator.language and the Accept-Language header (nl-NL).
  locale: 'nl-NL',
  timezoneId: 'Europe/Amsterdam',

  // Appended to Chromium's real user agent. {contact} is replaced with the
  // value of --contact. We do NOT hide that the browser is automated.
  userAgentSuffix:
    'EAA-Accessibility-Audit/1.0 (academic research, Radboud University; contact: {contact})',

  // ---- Politeness ----------------------------------------------------------
  // Pause before every page load except the very first one. Each page (home or
  // product) is loaded exactly once, so this is also the minimum time between
  // two visits to the same shop.
  delayBetweenPageLoadsMs: 5000,

  // ---- Loading and waiting -------------------------------------------------
  navigationTimeoutMs: 45000, // until DOMContentLoaded; exceeding it => excluded
  loadEventTimeoutMs: 15000, // extra wait for the "load" event (not fatal)
  networkIdleTimeoutMs: 10000, // extra wait for network idle (not fatal)
  settleDelayMs: 2000, // fixed pause after the waits above
  postScrollSettleMs: 1000, // fixed pause after scrolling back to the top

  // Scrolling to trigger lazy loading: step down the page, then back to top.
  scroll: {
    viewportFraction: 0.8, // each step scrolls 80% of the viewport height
    stepPauseMs: 250,
    maxSteps: 40, // hard stop for "infinite scroll" pages
  },

  // ---- Cookie banner -------------------------------------------------------
  bannerWaitMs: 8000, // how long to wait for a banner to appear after loading
  bannerPollIntervalMs: 500,
  bannerCloseTimeoutMs: 5000, // how long the clicked button may stay visible

  // ---- axe-core ------------------------------------------------------------
  // Two separate result sets. "wcag21aa" = all rules for WCAG 2.0 + 2.1,
  // levels A and AA (the EAA / EN 301 549 baseline). "wcag22aa" = only the
  // rules that are NEW in WCAG 2.2 AA; it is run and stored separately.
  rulesets: {
    wcag21aa: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'],
    wcag22aa: ['wcag22aa'],
  },
  axeTimeoutMs: 120000, // one axe run taking longer than this => excluded

  // ---- Sanity checks -------------------------------------------------------
  // A page whose visible text is shorter than this is treated as "empty"
  // (blank page, failed render) and excluded rather than reported as clean.
  minBodyTextLength: 100,

  // ---- Screenshots ---------------------------------------------------------
  // false = viewport only (shows the banner, small files).
  // true  = full page (large files; can itself trigger layout changes).
  fullPageScreenshot: false,
};
