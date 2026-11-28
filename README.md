# EAA Webshop Audit

This repository contains the code and data for the student research paper *Below the Bare Minimum? An Automated Accessibility Audit of Dutch Webshops Under the European Accessibility Act* (Suzanne Coenen, Radboud University, 2026–2027). The paper was written as part of the course 'Introduction to Academic Writing and Research Methods for Computing Scientists'.

- All methodological decisions and known limitations are in [METHODOLOGY.md](METHODOLOGY.md). 
- The scanner's configurable settings are in [config.js](config.js). 
- The classification of websites is described in [codebook.md](data/codebook.md).

The final run used axe-core 4.14.1, Playwright 1.65.1 and Chromium 159, and ran on 2026-11-28; its results can be found in [`results/run-2026-11-28T11-24-11Z/`](./results/run-2026-11-28T11-24-11Z/). The repository version used for this run and the paper is preserved under the tag [`v1.0.0`](https://github.com/sucoedev/eaa-webshop-audit/tree/v1.0.0).

The screenshots and raw axe output were left out of this repository because of their size and because the screenshots show third-party content. 

> **Use of Generative AI**<br/><br/>
> The code in this repository and [METHODOLOGY.md](./METHODOLOGY.md) were written with the help of Claude Fable 5.2 (Anthropic); the prompt is in [PROMPT.md](PROMPT.md).
> The first classification of the sampling frame was made with Claude Opus 5.5 (Anthropic).<br/><br/>
> AI was used for the code and the initial classification because the focus of this project was the research paper itself, not building the tools for it. Since the study had to be done within a single 3 EC course, developing a scanner and classifying 1,000 websites from scratch would have taken up most of the available time.<br/><br/>
> All classifications that were used in the final analysis and AI-generated documentation within this repository were manually checked by the author and modified where needed. The code was tested with unit tests. In addition, a pilot scan was run beforehand to find problems with the scanner, and the screenshots of the final scan were checked by eye.

## Repository Structure

| Folder / file | Description |
| --- | --- |
| [`config.js`](./config.js) | Scanner settings. |
| [`src/`](./src/) | Scanner (scan.js), analysis (analyze.js), and helpers. |
| [`scripts/`](./scripts/) | Contains [`make-sample.js`](./scripts/make-sample.js), which draws the random sample. |
| [`test/`](./test/) | Unit tests and an offline test server. |
| [`data/`](./data/) | CrUX list, codebook, coded sites, sample. |
| [`results/`](./results/) | Scan output (per-page `meta.json`) and analysis tables of the final run. |

## Reproducing the Study

1. [`crux_query.sql`](./data/crux_query.sql) retrieves the 1,000 most visited websites in the Netherlands for October 2026 from the public Chrome UX Report dataset in Google BigQuery. The result is [`crux_nl_202610_top1000.csv`](./data/crux_nl_202610_top1000.csv).
2. Every website was coded with the codebook in [`codebook.md`](./data/codebook.md). The result is [`data/coded_sites.csv`](./data/coded_sites.csv).
3. `npm run sample -- data/coded_sites.csv data/skipped.csv` sorts all `INCLUDE` rows alphabetically, shuffles them with a seeded Fisher–Yates shuffle (mulberry32, seed 20261119) and then takes the first 50. Shops listed in [`skipped.csv`](./data/skipped.csv) are marked as replaced and the next shop in the shuffled order takes their place. Product pages were selected manually. The first product displayed on the homepage was used where possible, but if no products were displayed, the first product in the first category accessible from the homepage was chosen instead.
4. Scan and analysis: see [Running the Audit](#running-the-audit) below.

## Setup

Requires Node.js 20 or newer.

```bash
npm ci                                        # Installs the exact versions from package-lock.json
npx playwright install --with-deps chromium   # Downloads Chromium
npm test                                      # Unit tests, no network needed
```

## Input

A CSV file with one row per shop *(see [`shops.example.csv`](./shops.example.csv), or the output of `npm run sample`)*:

```
id,shop_name,homepage_url,product_url,cookie_close_selector
```

- `id` must be unique. Comma- and semicolon-separated files both work.
- `cookie_close_selector` is optional. Use it when automatic detection fails or picks the wrong button. Quote it if it contains a comma.
- Put `none` in `cookie_close_selector` if you checked by hand that the shop shows no cookie banner at all. Without it, a page where no banner is found gets no `banner_closed` result *(see [METHODOLOGY.md](METHODOLOGY.md))*.

## Offline Test

A small local test server simulates shops with different banners, a bot challenge, a 404, a redirect and a timeout. Run in two separate terminals:

*Terminal 1:*
```bash
npm run fixtures
```

*Terminal 2:*
```bash
node src/scan.js --input test/shops.fixtures.csv --contact test@example.org --config test/test-config.js --out results/fixture-test
node src/analyze.js results/fixture-test
```

## Running the Audit

```bash
node src/scan.js --input data/sites.csv --contact your.name@ru.nl
node src/analyze.js results/run-<timestamp>
```

| Option | Meaning |
| --- | --- |
| `--contact` | Required. Added to the browser's user agent so that shop owners can see who is visiting. |
| `--out <dir>` | Results folder (default `results/run-<UTC timestamp>`). |
| `--only 3,17` | Scan only these shop ids, e.g. to redo shops after adding a selector. Combine with `--out <existing run folder>` to replace their results in that run. |
| `--config <file>` | Use another config file. |
| `--headed` | Show the browser window (debugging only; headless is the default). |

Each run creates a separate directory under [`results/`](./results/), which contains the scan output for each shop, along with the results generated by the analysis script.

## After a Run

1. Open `analysis/review.html` and check every screenshot: banner visible in `banner_open`, gone in `banner_closed`, and a real shop page (no block or error page).
2. Check `analysis/excluded.csv` and `analysis/banner_handling.csv`. For shops where the banner was not found or not closed, add a `cookie_close_selector` and re-run them with `--only`. Shops that cannot be scanned at all go into `data/skipped.csv`, after which `npm run sample` moves the next shop up.
3. Check the `final_url` column: a product URL that redirects to another page of the same shop (product no longer sold) is not detected automatically.
4. Read `analysis/analysis_info.json`; it warns if results were produced with more than one axe-core or Chromium version.
