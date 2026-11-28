// Unit tests for the pure helper functions.  Run with:  npm test
import test from 'node:test';
import assert from 'node:assert/strict';

import { parseCsv, toCsv } from '../src/lib/csv.js';
import { scFromTags, compareSc, scName, scLevel } from '../src/lib/wcag.js';
import { registrableDomain, sameSite } from '../src/lib/urls.js';
import { classifyLabel, normalizeLabel } from '../src/lib/banner.js';

test('csv: quoted fields, embedded commas/quotes, CRLF, BOM', () => {
  const text = '﻿id,shop_name,homepage_url,product_url,cookie_close_selector\r\n' +
    '1,"Shop, The",https://a.nl/,https://a.nl/p/1,"button[data-x=""a,b""]"\r\n' +
    '2,Other,https://b.nl/,https://b.nl/p/2,\r\n';
  const rows = parseCsv(text);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].shop_name, 'Shop, The');
  assert.equal(rows[0].cookie_close_selector, 'button[data-x="a,b"]');
  assert.equal(rows[1].cookie_close_selector, '');
});

test('csv: semicolon-separated files (Dutch Excel) and missing optional column', () => {
  const rows = parseCsv('ID;Shop_Name;homepage_url;product_url\n7;Winkel;https://w.nl/;https://w.nl/p\n');
  assert.deepEqual(rows[0], { id: '7', shop_name: 'Winkel', homepage_url: 'https://w.nl/', product_url: 'https://w.nl/p' });
});

test('csv: toCsv quotes what needs quoting and round-trips', () => {
  const csv = toCsv([{ a: 'x, y', b: 'say "hi"', c: 3 }], ['a', 'b', 'c']);
  assert.equal(csv, 'a,b,c\n"x, y","say ""hi""",3\n');
  assert.deepEqual(parseCsv(csv)[0], { a: 'x, y', b: 'say "hi"', c: '3' });
});

test('wcag: tags map to success criteria', () => {
  assert.deepEqual(scFromTags(['cat.color', 'wcag2aa', 'wcag143', 'TTv5', 'EN-301-549']), ['1.4.3']);
  assert.deepEqual(scFromTags(['wcag21aa', 'wcag1410']), ['1.4.10']);
  assert.deepEqual(scFromTags(['wcag22aa', 'wcag258']), ['2.5.8']);
  assert.deepEqual(scFromTags(['wcag412', 'wcag244', 'wcag2a']), ['2.4.4', '4.1.2']);
  // level/version tags are not success criteria
  assert.deepEqual(scFromTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice']), []);
  assert.equal(scName('1.4.3'), 'Contrast (Minimum)');
  assert.equal(scLevel('2.5.8'), 'AA');
  assert.deepEqual(['1.4.10', '1.4.3', '1.1.1'].sort(compareSc), ['1.1.1', '1.4.3', '1.4.10']);
});

test('urls: registrable domain and same-site check', () => {
  assert.equal(registrableDomain('www.bol.com'), 'bol.com');
  assert.equal(registrableDomain('shop.example.co.uk'), 'example.co.uk');
  assert.equal(registrableDomain('127.0.0.1'), '127.0.0.1');
  assert.equal(registrableDomain('localhost'), 'localhost');
  assert.ok(sameSite('https://coolblue.nl/', 'https://www.coolblue.nl/en'));
  assert.ok(!sameSite('https://shop.nl/', 'https://shop.com/'));
  assert.ok(!sameSite('https://a.co.uk/', 'https://b.co.uk/'));
});

test('banner: label normalisation', () => {
  assert.equal(normalizeLabel('  Nee,  liever niet! '), 'nee liever niet');
  assert.equal(normalizeLabel("Don't accept"), 'dont accept');
  assert.equal(normalizeLabel('Oké ✓'), 'oké');
});

test('banner: reject labels are classified as reject', () => {
  for (const label of [
    'Weigeren', 'Alles weigeren', 'Weiger alles', 'Alle cookies weigeren', 'Afwijzen',
    'Alleen noodzakelijk', 'Alleen noodzakelijke cookies', 'Alleen noodzakelijke cookies accepteren',
    'Alleen functionele cookies', 'Enkel essentiële cookies', 'Nee, liever niet', 'Nee, bedankt', 'Nee',
    'Niet akkoord', 'Doorgaan zonder te accepteren',
    'Reject', 'Reject all', 'Decline', 'Deny all', 'Only necessary', 'Necessary cookies only',
    'Use necessary cookies only', 'Reject non-essential cookies', 'Continue without accepting', 'No, thanks',
  ]) {
    assert.equal(classifyLabel(label)?.kind, 'reject', label);
  }
});

test('banner: accept labels are classified as accept', () => {
  for (const label of [
    'Accepteren', 'Alles accepteren', 'Accepteer alles', 'Alle cookies accepteren', 'Akkoord',
    'Ik ga akkoord', 'Ja, ik ga akkoord', 'Ja, prima', 'Oké', 'OK', 'Toestaan', 'Alles toestaan', 'Begrepen',
    'Accept', 'Accept all', 'Accept all cookies', 'Allow all', 'I agree', 'Agree', 'Got it',
  ]) {
    assert.equal(classifyLabel(label)?.kind, 'accept', label);
  }
});

test('banner: other labels are not classified', () => {
  for (const label of [
    'Instellingen', 'Cookie-instellingen', 'Voorkeuren aanpassen', 'Meer informatie', 'Sluiten',
    'In winkelwagen', 'Bestellen', 'Inloggen', 'Manage preferences', 'Learn more',
    'Wij gebruiken cookies om je ervaring te verbeteren en dat vind je vast prima', '',
  ]) {
    assert.equal(classifyLabel(label), null, label);
  }
});
