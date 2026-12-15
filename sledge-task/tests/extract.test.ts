import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { classify } from '../src/classify.ts';
import { extractLineItems, grab, ruleBasedExtractor } from '../src/extract.ts';

const doc = (name: string) => readFileSync(`data/docs/${name}`, 'utf8');
const extract = (name: string) => ruleBasedExtractor.extract(name, doc(name));

test('classifies each document family and sends chatter to unknown', () => {
  assert.equal(classify(doc('inv_001_apex.txt')).type, 'invoice');
  assert.equal(classify(doc('po_7781.txt')).type, 'purchase_order');
  assert.equal(classify(doc('contract_summit.txt')).type, 'contract');
  assert.equal(classify(doc('coi_apex.txt')).type, 'insurance_certificate');
  assert.equal(classify(doc('lien_waiver_apex.txt')).type, 'lien_waiver');
  assert.equal(classify(doc('note_misc.txt')).type, 'unknown');
  assert.equal(classify('').type, 'unknown');
});

test('an invoice that merely mentions a purchase order stays an invoice', () => {
  assert.equal(classify('INVOICE\nInvoice #: 1\nPurchase Order: PO-1\nTotal: $5.00').type, 'invoice');
});

test('extracts the full invoice field set with normalized values', () => {
  const d = extract('inv_001_apex.txt');
  const v = (k: string) => d.fields[k].value;
  assert.equal(v('vendor'), 'APEX ELECTRICAL LLC');
  assert.equal(v('invoiceNumber'), 'INV-2041');
  assert.equal(v('invoiceDate'), '2026-03-14');
  assert.equal(v('dueDate'), '2026-04-13');
  assert.equal(v('poNumber'), 'PO-7781');
  assert.equal(v('project'), 'Riverside Medical Center');
  assert.equal(v('subtotal'), 12450);
  assert.equal(v('total'), 12450);
  assert.equal(d.lineItems.length, 2);
});

test('handles label variants: "Inv No.", "Job Name", "Tax (8%)", unlabeled Subtotal', () => {
  const d = extract('inv_003_bluepeak.txt');
  assert.equal(d.fields.invoiceNumber.value, '889');
  assert.equal(d.fields.invoiceDate.value, '2026-03-03');
  assert.equal(d.fields.project.value, 'Riverside Medical Center');
  assert.equal(d.fields.tax.value, 656);
  assert.equal(d.fields.subtotal.value, 8200);
});

test('handles numbered line items and USD-prefixed amounts', () => {
  const d = extract('inv_005_greenline.txt');
  assert.deepEqual(d.lineItems.map((i) => i.amount), [3100.5, 640]);
  assert.equal(d.fields.total.value, 3740.5);
});

test('keeps raw text when a value is present but unreadable', () => {
  const f = extract('inv_004_summit.txt').fields.invoiceDate;
  assert.equal(f.value, null);
  assert.match(f.raw!, /illegible/);
  assert.ok(f.confidence < 0.5);
});

test('a missing field has null raw and zero confidence', () => {
  const f = extract('inv_004_summit.txt').fields.invoiceNumber;
  assert.deepEqual([f.value, f.raw, f.confidence], [null, null, 0]);
});

test('vendor fallback skips "RE-SENT" banners and does not confuse "Policy" with "PO"', () => {
  assert.equal(extract('inv_002_apex_resent.txt').fields.vendor.value, 'APEX ELECTRICAL LLC');
  assert.equal(grab('Policy Number: GL-1', ['p\\.?o\\.?\\s*(?:#|no\\.?|number)?']), null);
});

test('extracts contract, COI and lien waiver fields', () => {
  const c = extract('contract_summit.txt').fields;
  assert.equal(c.contractAmount.value, 38500);
  assert.equal(c.retainagePct.value, 10);
  assert.equal(c.vendor.value, 'Summit Steelworks LLC');
  const i = extract('coi_apex.txt').fields;
  assert.equal(i.policyNumber.value, 'GL-4452190');
  assert.equal(i.expirationDate.value, '2026-06-01');
  assert.equal(i.glLimit.value, 1000000);
  assert.equal(extract('lien_waiver_apex.txt').fields.signed.value, false);
});

test('line item regex ignores subtotal/total rows', () => {
  assert.deepEqual(extractLineItems('Subtotal: $10.00\nTotal: $10.00'), []);
});

test('date ambiguity is cleared when the same document has an unambiguous US-format date', () => {
  assert.equal(extract('inv_001_apex.txt').fields.dueDate.ambiguous, undefined);
  assert.equal(extract('inv_005_greenline.txt').fields.invoiceDate.ambiguous, true);
});
