import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processTexts } from '../src/pipeline.ts';

const codes = (text: string, id = 'x.txt') => processTexts([{ id, text }]).flags.map((f) => f.code);
const INV = (extra = '') => `Acme Co\nINVOICE\nInvoice #: A-1\nInvoice Date: 03/14/2026\nDue Date: 04/13/2026\nProject: P\nPO #: PO-1\n${extra}`;

test('clean invoice produces no error or warning from single-document checks', () => {
  const flags = processTexts([{ id: 'a', text: INV('- Work   $100.00\nSubtotal: $100.00\nTax: $8.00\nTotal: $108.00') }]).flags;
  assert.deepEqual(flags.filter((f) => f.severity !== 'info').map((f) => f.code).sort(), ['NO_INSURANCE_ON_FILE', 'PO_NOT_FOUND']);
});

test('INVOICE_TOTAL_MISMATCH when subtotal + tax != total, tolerant of sub-cent rounding', () => {
  assert.ok(codes(INV('Subtotal: $100.00\nTax: $8.00\nTotal: $109.00')).includes('INVOICE_TOTAL_MISMATCH'));
  assert.ok(!codes(INV('Subtotal: $100.00\nTax: $8.00\nTotal: $108.00')).includes('INVOICE_TOTAL_MISMATCH'));
});

test('missing tax is treated as zero rather than a conflict', () => {
  assert.ok(!codes(INV('Subtotal: $100.00\nTotal: $100.00')).includes('INVOICE_TOTAL_MISMATCH'));
});

test('LINE_ITEMS_SUM_MISMATCH when items do not add to subtotal', () => {
  assert.ok(codes(INV('- A   $60.00\n- B   $30.00\nSubtotal: $100.00\nTotal: $100.00')).includes('LINE_ITEMS_SUM_MISMATCH'));
});

test('DUE_BEFORE_INVOICE_DATE', () => {
  const t = INV('Total: $1.00').replace('04/13/2026', '02/01/2026');
  assert.ok(codes(t).includes('DUE_BEFORE_INVOICE_DATE'));
});

test('MISSING_FIELD is an error for required fields and a warning for optional ones', () => {
  const flags = processTexts([{ id: 'a', text: 'Acme Co\nINVOICE\nInvoice Date: 03/14/2026\nTotal: $1.00' }]).flags;
  const sev = (field: string) => flags.find((f) => f.code === 'MISSING_FIELD' && f.field === field)?.severity;
  assert.equal(sev('invoiceNumber'), 'error');
  assert.equal(sev('dueDate'), 'warning');
});

test('UNPARSEABLE_VALUE when text is present but invalid (Feb 30)', () => {
  assert.ok(codes(INV('Total: $1.00').replace('03/14/2026', '02/30/2026')).includes('UNPARSEABLE_VALUE'));
});

test('NON_POSITIVE_TOTAL for credit memos', () => {
  assert.ok(codes(INV('Total: ($50.00)')).includes('NON_POSITIVE_TOTAL'));
});

test('COI_DATES_INVALID when expiration precedes effective date', () => {
  const t = 'CERTIFICATE OF LIABILITY INSURANCE\nInsured: Acme\nPolicy Number: X1\nPolicy Effective: 06/01/2026\nPolicy Expiration: 06/01/2025';
  assert.ok(codes(t).includes('COI_DATES_INVALID'));
});

test('LIEN_WAIVER_UNSIGNED for blank, underscore and missing signature lines; signed passes', () => {
  const base = 'LIEN WAIVER\nClaimant: Acme\nProject: P\nAmount of Payment: $5.00\nThrough Date: 03/14/2026\n';
  assert.ok(codes(base + 'Signature: ______').includes('LIEN_WAIVER_UNSIGNED'));
  assert.ok(codes(base).includes('LIEN_WAIVER_UNSIGNED'));
  assert.ok(!codes(base + 'Signature: J. Smith, Acme').includes('LIEN_WAIVER_UNSIGNED'));
});

test('UNKNOWN_DOCUMENT_TYPE short-circuits other checks', () => {
  assert.deepEqual(codes('lunch on thursday?'), ['UNKNOWN_DOCUMENT_TYPE']);
});

test('empty input does not throw', () => {
  assert.deepEqual(codes(''), ['UNKNOWN_DOCUMENT_TYPE']);
});
