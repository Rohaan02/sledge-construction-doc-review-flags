import { test } from 'node:test';
import assert from 'node:assert/strict';
import { levenshtein, normalizeVendor, parseDate, parseMoney, parsePercent } from '../src/normalize.ts';

test('parseDate handles ISO, US numeric, long and day-month-name formats', () => {
  assert.deepEqual(parseDate('2026-01-22'), { iso: '2026-01-22', ambiguous: false });
  assert.deepEqual(parseDate('03/14/2026'), { iso: '2026-03-14', ambiguous: false });
  assert.deepEqual(parseDate('March 3, 2026'), { iso: '2026-03-03', ambiguous: false });
  assert.deepEqual(parseDate('3-Mar-26'), { iso: '2026-03-03', ambiguous: false });
  assert.deepEqual(parseDate('14/03/2026'), { iso: '2026-03-14', ambiguous: false }); // day-first is unambiguous
});

test('parseDate marks MM/DD vs DD/MM lookalikes as ambiguous, but not when both parts are equal', () => {
  assert.equal(parseDate('04/05/2026')?.ambiguous, true);
  assert.equal(parseDate('05/05/2026')?.ambiguous, false);
});

test('parseDate rejects impossible and illegible dates', () => {
  assert.equal(parseDate('02/30/2026'), null);
  assert.equal(parseDate('______ (illegible)'), null);
  assert.equal(parseDate(null), null);
});

test('parseMoney handles symbols, USD prefix, commas, negatives and parentheses', () => {
  assert.equal(parseMoney('$12,450.00'), 12450);
  assert.equal(parseMoney('USD 3,100.50'), 3100.5);
  assert.equal(parseMoney('(1,200.00)'), -1200);
  assert.equal(parseMoney('-50'), -50);
  assert.equal(parseMoney('n/a'), null);
});

test('parsePercent', () => {
  assert.equal(parsePercent('10%'), 10);
  assert.equal(parsePercent('ten percent'), null);
});

test('vendor normalization strips punctuation and legal suffixes; levenshtein is symmetric', () => {
  assert.equal(normalizeVendor('Apex Electrical, LLC'), 'apex electrical');
  assert.equal(normalizeVendor('BluePeak Concrete, Inc.'), 'bluepeak concrete');
  assert.equal(levenshtein('steelworks', 'steelwork'), 1);
  assert.equal(levenshtein('abc', 'xyz'), levenshtein('xyz', 'abc'));
});
