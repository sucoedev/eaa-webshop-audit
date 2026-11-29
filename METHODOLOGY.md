# Methodological decisions and limitations

> This document was written by Claude Fable 5.2 (Anthropic) together with the
> code in this repository, and was reviewed and updated by the author. The
> prompt used is in [`PROMPT.md`](PROMPT.md).

This file lists every choice that is built into the tooling, together with the limitations that follow from them. Values marked *(config)* can be changed in 
`config.js`; the values used are stored in every run summary.

## 1. Decisions

### 1.1 What is measured

1. **Unit of measurement.** Per shop two pages (homepage, one hand-picked
   product page), each in two states (`banner_open`, `banner_closed`). That is
   four "page-states" per shop. A "site" is one row of the input CSV.
2. **Rule sets.** axe-core is run twice per page-state on the same loaded page:
   - `wcag21aa` (main results): rules tagged `wcag2a`, `wcag2aa`, `wcag21a`,
     `wcag21aa`, i.e. WCAG 2.0 and 2.1 at levels A and AA.
   - `wcag22aa` (separate set): rules tagged `wcag22aa`, i.e. only rules that
     are new in WCAG 2.2 AA. It is not a full WCAG 2.2 audit on its own; a
     WCAG 2.2 AA figure would be the two sets combined.
   Best-practice rules, AAA rules and rules that axe marks as experimental are
   not run. `rules_run.csv` lists exactly which rules were evaluated and which 
   success criteria they cover.
3. **axe configuration.** Default configuration of `@axe-core/playwright`
   apart from the tag selection. Content inside iframes is scanned as part of
   the page (this includes third-party content such as embedded consent
   dialogs, chat widgets and ads).
4. **Raw data.** The complete, unmodified axe output (`violations`,
   `incomplete`, `passes`, `inapplicable`) is saved per page-state and rule
   set, with a screenshot of the viewport taken just before the scan.

### 1.2 Browser environment

5. **Browser.** Chromium as bundled with Playwright, headless. Exact Chromium,
   Playwright and axe-core versions are recorded in every result.
6. **Viewport.** Fixed desktop viewport of 1920 × 1080 CSS pixels, device scale
   factor 1 *(config)*. No mobile viewport is tested.
7. **Locale.** `nl-NL` (browser language and `Accept-Language` header), time
   zone `Europe/Amsterdam` *(config)*.
8. **First-visit state.** Every page is opened in a new browser context: no
   cookies, no local storage, no cache. The homepage and the product page are
   therefore both seen as by a first-time visitor, each with its own banner.
9. **JavaScript dialogs** (`alert`, `confirm`) are dismissed automatically.

### 1.3 Identification and politeness

10. **User agent.** The browser's real user agent (which contains
    "HeadlessChrome") plus a suffix naming the study and a contact address.
    Nothing is done to hide automation or to get past bot protection.
11. **Request rate.** One page at a time, 5 seconds pause before every page
    load *(config)*. Each page is loaded once per run; both banner states are
    measured within that single visit.
12. **Interaction.** Only scrolling and one click on a cookie-consent button.
    No login, no form submission, no search, nothing added to a cart.
13. **robots.txt** is not consulted: the tool does not crawl, it visits two
    hand-picked public pages per shop like a single visitor would.

### 1.4 Loading, waiting, scrolling

14. **Navigation.** Wait for `DOMContentLoaded`, at most 45 s *(config)*;
    longer means the page is excluded (`navigation_timeout`).
15. **Settling.** Then wait for the `load` event (max 15 s), then for network
    idle, meaning no network connection for 500 ms (max 10 s), then a fixed 2 s
    *(config)*. The two waits are not fatal, because many shops never become
    network-idle; whether they were reached is recorded per page-state.
16. **Waiting for the banner.** Before the first scan the tool looks for a
    cookie-banner button every 0.5 s for up to 8 s *(config)*, without
    clicking, so that late-loading banners are present in the `banner_open`
    scan.
17. **Lazy loading.** The page is scrolled down in steps of 80% of the viewport
    height with 250 ms between steps (at most 40 steps), then back to the top,
    followed by 1 s pause and up to 5 s for the network to become idle
    *(config)*. The scan is done with the viewport at the top of the page. The
    same procedure is used in both states.
18. **Order of states.** `banner_open` is scanned first; then the banner is
    dismissed on the same page (no reload by the tool), the page is given time
    to settle again (same waits as in 15), scrolled again, and scanned as
    `banner_closed`.

### 1.5 Cookie banner handling

19. **Order of methods.** (a) the per-site selector from the CSV; (b) an accept
    button of a known consent platform; (c) an accept button recognised by its
    text. All cookies are always accepted, so that the `banner_closed` state is
    the same for every shop; reject buttons are never clicked. A known
    platform selector is preferred over text matching. A shop marked `none` in
    the CSV has no banner and is not clicked at all.
20. **Known platforms.** Cookiebot, OneTrust, Didomi, Usercentrics, CookieYes,
    Complianz, CookieFirst, Cookie-Script, iubenda, TrustArc, Sourcepoint,
    Shopify, Osano, Klaro, by the standard IDs/classes of their buttons (see
    `src/lib/banner.js`).
21. **Text matching.** Visible buttons, links and `role="button"` elements
    whose whole label (after lower-casing and removing punctuation) matches a
    list of Dutch and English phrases, e.g. "weigeren", "alles weigeren",
    "alleen noodzakelijke cookies", "nee, liever niet", "reject all",
    "only necessary" for reject and "accepteren", "akkoord", "alles toestaan",
    "accept all", "ok" for accept. The full lists are in `src/lib/banner.js`.
22. **Cookie-context rule.** A text match only counts if the button sits
    inside an element whose id, class or aria-label contains
    cookie/consent/gdpr, or whose own text mentions "cookie" and is at most
    4,000 characters long. This prevents, for example, a newsletter pop-up's
    "Nee, bedankt" from being treated as the cookie banner.
23. **Where is searched.** Main document, all iframes, and open shadow DOM.
24. **First layer only.** Only buttons visible on the first layer of the banner
    are used; settings dialogs are never opened. Which kind of button was
    clicked (`accept`, or `custom` for a CSV selector) is recorded per page.
25. **Definition of "closed".** The banner counts as closed when the clicked
    button is no longer visible within 5 s *(config)*.
26. **No guessing.** If no banner button is found (`banner_not_found`) or the
    click does not close it (`banner_not_closed`), the `banner_closed` state of
    that page is excluded; the `banner_open` state is kept. A shop without any
    banner must be marked by hand with `none` in the CSV; its page is then
    scanned twice and reported with outcome `declared_absent`.
27. **Warnings instead of exclusions** for doubtful cases, recorded per
    page-state: banner detected while waiting but gone at scan time, banner
    only detected after the `banner_open` scan, a banner button still detected
    after closing.

### 1.6 Exclusion rules

A page-state is either `scanned` or `excluded` with exactly one reason.
Checks run in this order after loading:

| Reason | Rule |
| --- | --- |
| `navigation_timeout`, `navigation_error` | The page did not reach `DOMContentLoaded` in time, or the browser reported a network error |
| `bot_protection` | Cloudflare challenge header, a known challenge-page title ("Just a moment…", "Access Denied", …), a known challenge element (Cloudflare, DataDome, PerimeterX, Imperva), or a page with at most 1,500 characters of text containing block-page wording ("captcha", "unusual traffic", …) |
| `http_error` | Final HTTP status 400 or higher |
| `cross_domain_redirect` | The final URL has a different registrable domain than the requested URL. Redirects within the same domain (to `www.`, to `/nl/`) are allowed and recorded |
| `empty_page` | Fewer than 100 characters of visible text *(config)* |
| `banner_not_found`, `banner_not_closed` | `banner_closed` state only, see 26 |
| `axe_error` | An axe run failed or took longer than 120 s *(config)* |
| `no_response`, `page_unreadable`, `scanner_error` | The browser returned no response object, the document could not be read, or any other unexpected error |

The first five apply to the whole page (both states). After the consent click
the bot-protection, redirect and empty-page checks are repeated for the
`banner_closed` state.

### 1.7 Counting rules in the analysis

28. **Failures.** Only axe `violations` are failures. `incomplete` ("needs
    review") results are reported in separate columns and in
    `incomplete_by_rule.csv`, and never counted as failures.
29. **Success criteria.** Each axe rule is mapped to WCAG success criteria
    through its tags (`wcag143` → 1.4.3). A rule with two criteria in its tags
    counts towards both. A criterion is "violated" on a page-state if at least
    one rule mapped to it has a violation there.
30. **Instances.** "Violation instances" are the elements (axe "nodes") reported
    under violated rules. An element that fails two rules is counted twice.
31. **Impact.** The impact levels minor/moderate/serious/critical are axe's own
    severity labels, not WCAG conformance levels. Instances are counted by the
    impact of the element, rules by the impact of the rule result.
32. **Denominators.** Excluded page-states are never treated as "no
    violations". The share of sites violating something in a given scope is
    computed over the sites that have at least one scanned page-state in that
    scope. `overall.csv` also gives a "complete cases" row with only the sites
    for which all four page-states were scanned.
33. **Zero rows.** The per-criterion tables list every success criterion that
    the evaluated rules can test, including those with no violations.

### 1.8 Reproducibility

34. Tool versions, viewport, locale, user agent, timestamps, requested and
    final URL, redirect chain, HTTP status and banner handling are stored with
    every page-state; the run summary additionally stores the full
    configuration and a SHA-256 hash of the input CSV. `package-lock.json`
    pins the dependency versions.

## 2. Known limitations to report

1. **Automated testing covers only part of WCAG.** Many success criteria
   cannot be tested automatically at all, and for those that can, a rule only
   catches some ways of failing. The results are a lower bound: a violation
   means a real failure, but "no violations" does not mean a page conforms.
   `rules_run.csv` shows how many criteria were covered at all.
2. **One tool.** Tools differ in what they detect. axe-core is designed to
   avoid false positives and reports uncertain cases as `incomplete`; since
   those are not counted, real problems (for example text contrast on top of
   images) are missed.
3. **Snapshot.** One visit per page on one date. Shops change constantly and
   may run A/B tests or personalisation, so another visit can give other
   numbers.
4. **Two pages per shop.** Search, cart, checkout, account and customer
   service are not tested, although they matter most for actually buying
   something. The product page is hand-picked, which may introduce selection
   bias.
5. **Initial state only.** Only the page as loaded and scrolled is tested.
   Menus, dialogs, carousels, hover and focus states and error messages that
   appear after interaction are not.
6. **One environment.** One desktop viewport, one browser engine, headless,
   Dutch locale, one network location. Mobile layouts, zoom/reflow and other
   browsers are not covered.
7. **Banner detection is heuristic.** It can miss a banner, or click a button
   that is not the intended one; unusual banners need a manual selector. For 
   this reason, all screenshots were checked by eye (`review.html`), and the 
   number of pages per method and per button kind is listed in 
   `banner_handling.csv`.
8. **Accept cookies.** The `banner_closed` state is reached by accepting all
   cookies for every shop, so that this state is consistent between shops.
   The downside is that pages are not tested the way they appear to visitors
   who reject cookies, since accepting usually loads more third-party content
   (chat widgets, ads, embedded video) than rejecting would. Only if no accept
   button is recognised on the first layer of the banner does the script click
   a reject button instead. In the final scan this fallback was not needed:
   every banner was closed with an accept button or with the shop-specific
   selector from the CSV.
9. **Open versus closed is not only the banner.** Many consent dialogs lock
   scrolling, so lazy-loaded content may be missing in `banner_open` (see
   `scroll.scroll_locked` in the metadata). The closed state is also scanned
   later, after a second scroll, and with different consent. Modal banners can
   hide the rest of the page from assistive technology, which changes what axe
   evaluates. Differences between the states therefore cannot all be attributed
   to the banner itself.
10. **Bot protection and honest identification.** Because the tool identifies
    itself and runs headless, some shops will block it and be excluded. These
    are probably not a random subset (large shops use stronger protection), so 
    the exclusions are reported. A shop could also serve different content to
    automated browsers without showing a recognisable block page; the block
    detection itself is heuristic in both directions.
11. **Undetected wrong pages.** A product URL that redirects within the same
    domain, an "out of stock" page or an error page served with HTTP 200 is not
    detected automatically. Check `final_url` and the screenshots.
12. **Third-party content.** Violations inside iframes (consent platform, chat,
    ads, video players) are included. They are part of the page users get, but
    not written by the shop.
13. **Instance counts are not severity.** A single template mistake repeated
    in 60 product tiles gives 60 instances. Counts depend on page length and
    are hard to compare between pages; prevalence per criterion and per site is
    the more robust measure.
14. **Mapping to success criteria** follows axe-core's tags, which is the tool
    vendor's interpretation and partly one-to-many.
15. **Not a legal assessment.** The EAA refers to EN 301 549, which contains
    requirements beyond WCAG 2.1 AA, and the Act has exemptions (for example
    microenterprises, disproportionate burden). A WCAG violation found here is
    an indicator, not a legal finding of non-compliance.
16. **Technical reach.** Content in closed shadow DOM, in `<canvas>`, or loaded
    only after the waiting times is not evaluated; clickable `<div>`/`<span>`
    elements without a button role are not considered by the banner text
    matching.
