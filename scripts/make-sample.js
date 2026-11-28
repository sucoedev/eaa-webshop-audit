// Draws the random sample of webshops from the coded CrUX list.
//
// The frame is every row coded INCLUDE. It is sorted alphabetically, shuffled
// with a fixed seed, and the first SAMPLE_SIZE shops form the sample. Shops
// that turn out to be unusable (for example blocked, or not meeting the
// criteria after all) are listed in a skip file; they are marked as replaced
// and the next shop in the shuffled order takes their place.
//
// Usage:
//   node scripts/make-sample.js <coded_sites.csv> [skipped.csv]
//
// coded_sites.csv  columns: origin, code
// skipped.csv      columns: origin, reason   (optional)
//
// Writes (in the current folder):
//   frame_shuffled.csv  all shops in shuffled order, with their status
//   sites.csv           the sample, in the format the scanner reads.
//                       product_url and cookie_close_selector values from an
//                       existing sites.csv are kept for shops still in the sample.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { parseCsv, toCsv } from '../src/lib/csv.js';

const SEED = 20261119;
const SAMPLE_SIZE = 50;
const FRAME_OUT = 'frame_shuffled.csv';
const SITES_OUT = 'sites.csv';

// International origins whose root may not open the Dutch storefront.
const NL_STOREFRONT = {
  'https://www.apple.com': 'https://www.apple.com/nl/',
  'https://www.samsung.com': 'https://www.samsung.com/nl/',
  'https://www.nike.com': 'https://www.nike.com/nl/',
  'https://www.ikea.com': 'https://www.ikea.com/nl/nl/',
  'https://www2.hm.com': 'https://www2.hm.com/nl_nl/index.html',
  'https://www.lego.com': 'https://www.lego.com/nl-nl',
  'https://www.uniqlo.com': 'https://www.uniqlo.com/nl/nl/',
  'https://www.c-and-a.com': 'https://www.c-and-a.com/nl/nl/shop',
  'https://www.rituals.com': 'https://www.rituals.com/nl-nl',
};

// Subdomain prefixes removed to get a readable shop name.
const PREFIXES = ['www.', 'www2.', 'm.', 'nl.', 'shop.', 'eu.'];

// mulberry32: a small, well-known seeded pseudo-random number generator.
// Returns a function that gives a number in [0, 1) on every call.
function mulberry32(seed) {
  let state = seed >>> 0;
  return function next() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Fisher-Yates shuffle with the seeded generator. Does not change the input.
function shuffle(items, seed) {
  const random = mulberry32(seed);
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

function shopName(origin) {
  let host = new URL(origin).hostname;
  for (const prefix of PREFIXES) {
    if (host.startsWith(prefix)) {
      host = host.slice(prefix.length);
      break;
    }
  }
  return host;
}

function homepageUrl(origin) {
  return NL_STOREFRONT[origin] ?? origin;
}

function fail(message) {
  console.error(message);
  process.exit(1);
}

function readRows(path, requiredColumns) {
  if (!existsSync(path)) fail(`File not found: ${path}`);
  const rows = parseCsv(readFileSync(path, 'utf8'));
  for (const column of requiredColumns) {
    if (rows.length > 0 && !(column in rows[0])) {
      fail(`${path} has no "${column}" column (found: ${Object.keys(rows[0]).join(', ')})`);
    }
  }
  return rows;
}

function main() {
  const [codedPath, skippedPath] = process.argv.slice(2);
  if (!codedPath) fail('Usage: node scripts/make-sample.js <coded_sites.csv> [skipped.csv]');

  // 1. Build the frame: every INCLUDE row, sorted so the input order does not matter.
  const coded = readRows(codedPath, ['origin', 'code']);
  const frame = coded
    .filter((row) => row.code.trim().toUpperCase() === 'INCLUDE')
    .map((row) => row.origin.trim())
    .sort();

  const duplicates = frame.filter((origin, i) => frame.indexOf(origin) !== i);
  if (duplicates.length > 0) fail(`Duplicate origins in the frame: ${duplicates.join(', ')}`);

  // 2. Read the shops that have to be replaced, if any.
  const skipped = new Map();
  if (skippedPath) {
    for (const row of readRows(skippedPath, ['origin', 'reason'])) {
      const origin = row.origin.trim();
      if (!frame.includes(origin)) fail(`Skipped origin is not in the frame: ${origin}`);
      skipped.set(origin, row.reason.trim());
    }
  }

  // 3. Keep work already done in an existing sites.csv.
  const previous = new Map();
  if (existsSync(SITES_OUT)) {
    for (const row of parseCsv(readFileSync(SITES_OUT, 'utf8'))) {
      previous.set(row.homepage_url, row);
    }
  }

  // 4. Shuffle and walk through the list until the sample is full.
  const shuffled = shuffle(frame, SEED);
  const frameRows = [];
  const siteRows = [];

  shuffled.forEach((origin, index) => {
    const order = index + 1;
    const homepage = homepageUrl(origin);
    let status;

    if (skipped.has(origin)) {
      status = 'replaced';
    } else if (siteRows.length < SAMPLE_SIZE) {
      status = 'in_sample';
      const old = previous.get(homepage);
      siteRows.push({
        id: order,
        shop_name: shopName(origin),
        homepage_url: homepage,
        product_url: old?.product_url ?? '',
        cookie_close_selector: old?.cookie_close_selector ?? '',
      });
    } else {
      status = 'reserve';
    }

    frameRows.push({
      order,
      origin,
      shop_name: shopName(origin),
      homepage_url: homepage,
      status,
      reason: skipped.get(origin) ?? '',
    });
  });

  writeFileSync(FRAME_OUT, toCsv(frameRows, ['order', 'origin', 'shop_name', 'homepage_url', 'status', 'reason']));
  writeFileSync(SITES_OUT, toCsv(siteRows, ['id', 'shop_name', 'homepage_url', 'product_url', 'cookie_close_selector']));

  console.log(`Frame: ${frame.length} shops, seed ${SEED}`);
  console.log(`Sample: ${siteRows.length} shops, ${skipped.size} replaced`);
  if (siteRows.length < SAMPLE_SIZE) console.warn(`Warning: the frame ran out before reaching ${SAMPLE_SIZE} shops.`);
  console.log(`Written: ${FRAME_OUT}, ${SITES_OUT}`);
}

main();
