I'm a Computing Science (premaster) student writing a research paper for a course on academic writing and research methods. My study is an automated accessibility audit of Dutch webshops under the European Accessibility Act (EAA), and I need you to build the scanning and analysis tooling. 

## Research questions 
- RQ1: To what extent do large Dutch webshops violate the WCAG 2.1 Level AA success criteria that automated testing can detect, more than a year after the EAA came into effect? 
- RQ2: Which types of violations are most common, and do they differ between homepages and product pages, and between pages with the cookie banner open or closed?

## What I need 
A Node.js project using Playwright (Chromium) and @axe-core/playwright that: 

1. Reads an input CSV with one row per webshop: `id, shop_name, homepage_url, product_url, cookie_close_selector (optional)` I will pick the product page for each shop by hand. 

2. For EVERY page (homepage + product page), runs axe in TWO states: 
    - banner_open: the page as a first-time visitor sees it, with the cookie banner still showing (fresh browser context, no stored cookies). 
    - banner_closed: the same page after dismissing the cookie banner. Prefer accepting the cookies ("accept" / "akkoord" / "accepteren"). Try, in order: the optional per-site selector from the CSV, then common consent-management platforms (e.g. Cookiebot, OneTrust, Didomi, Usercentrics), then button text matching in Dutch and English. Record WHICH method and WHICH button was used. If the banner cannot be closed, or no banner is found, record that explicitly instead of guessing. 

3. Uses only WCAG 2.1 A/AA rules for the main results (tags: wcag2a, wcag2aa, wcag21a, wcag21aa), and runs the WCAG 2.2 AA rules (wcag22aa) as a SEPARATE result set, so I can report them separately. 

4. Saves, per page per state, the full raw axe JSON (violations, incomplete, passes, inapplicable) to a results folder, plus a screenshot. 

5. Logs metadata for reproducibility in each result and in a run summary: axe-core version, Playwright and Chromium version, timestamp, final URL after redirects, HTTP status, viewport, and banner handling details. 

6. Detects and records failures instead of silently producing empty results: bot protection / CAPTCHA pages (e.g. Cloudflare challenge), HTTP errors, timeouts, redirects to a different domain. These pages must be flagged as "excluded" with a reason. 

7. Handles dynamic pages sensibly: wait for the network to settle, scroll down to trigger lazy loading, then scroll back up before scanning. Use a fixed desktop viewport (state which one) and a fixed locale (nl-NL). 

8. Is polite: one site at a time, a delay of several seconds between requests, an honest user agent, no logging in, no form submissions, no adding items to carts. 

Then a separate analysis script (Node or Python, your choice; tell me why) that reads the raw JSON and outputs CSV files for my Results section: 
- Per page and state: number of violated success criteria, number of violation instances (nodes), and impact levels (minor ... critical). 
- Per WCAG success criterion: how many sites violate it, split by page type (homepage vs product page) and banner state (open vs closed). 
- Overall: share of sites with at least one WCAG 2.1 A/AA violation. 
- The same for the separate WCAG 2.2 set. 
- A list of excluded pages with reasons. 
Note: axe rules map to WCAG success criteria through their tags (e.g. "wcag143" = 1.4.3). Please map violations to success-criterion numbers and names. Only count `violations` as failures; keep `incomplete` ("needs review") separate and never count it as a failure. 

## How I want the answer 
- Give me the COMPLETE code for every file (not snippets or patches), so I can review everything myself. Include package.json. 
- Add comments explaining the non-obvious parts, and a short README with setup and run commands. 
- After the code, list every methodological decision you made (viewport, wait strategy, banner detection order, exclusion rules, etc.) in plain language.
- Point out known limitations of this approach that I should mention (e.g. automated tools only cover part of WCAG; single tool; snapshot in time; banner detection might fail on some sites). 
- If something is ambiguous, state your assumption and continue rather than stopping to ask. 

## My setup 
- OS: Linux Ubuntu
- Node.js installed: Yes

Thank you! <3