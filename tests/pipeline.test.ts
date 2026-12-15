import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processTexts } from '../src/pipeline.ts';
import { processDirectory } from '../src/node.ts';

const report = processDirectory('data/docs');
const codesFor = (id: string) => report.documents.find((d) => d.id === id)!.flags.map((f) => f.code).sort();

test('every planted problem in the sample set is caught on the right document', () => {
  assert.deepEqual(codesFor('inv_001_apex.txt'), ['DUPLICATE_INVOICE_NUMBER']);
  assert.deepEqual(codesFor('inv_002_apex_resent.txt'), ['DUPLICATE_INVOICE_NUMBER']);
  assert.deepEqual(codesFor('inv_003_bluepeak.txt'), [
    'DUE_BEFORE_INVOICE_DATE', 'INSURANCE_NOT_ACTIVE_AT_INVOICE_DATE', 'INVOICE_TOTAL_MISMATCH', 'PO_NOT_FOUND', 'VENDOR_NAME_VARIANT',
  ]);
  assert.deepEqual(codesFor('inv_004_summit.txt'), [
    'INVOICE_EXCEEDS_PO', 'MISSING_FIELD', 'MISSING_FIELD', 'NO_INSURANCE_ON_FILE', 'UNPARSEABLE_VALUE', 'VENDOR_NAME_VARIANT',
  ]);
  assert.deepEqual(codesFor('inv_005_greenline.txt'), ['AMBIGUOUS_DATE', 'MISSING_FIELD', 'NO_INSURANCE_ON_FILE']);
  assert.ok(codesFor('contract_summit.txt').includes('BILLING_EXCEEDS_CONTRACT'));
  assert.deepEqual(codesFor('lien_waiver_apex.txt').filter((c) => c !== 'AMBIGUOUS_DATE'), ['LIEN_WAIVER_UNSIGNED']);
  assert.deepEqual(codesFor('note_misc.txt'), ['UNKNOWN_DOCUMENT_TYPE']);
});

test('docs needing no review (no errors or warnings) are the PO and COI that line up with their invoice', () => {
  assert.deepEqual(report.summary.docsClean.sort(), ['coi_apex.txt', 'po_7781.txt']);
});

test('duplicate-invoice flag explains the conflict and points at the other copy', () => {
  const f = report.flags.find((x) => x.code === 'DUPLICATE_INVOICE_NUMBER' && x.docId === 'inv_001_apex.txt')!;
  assert.match(f.message, /conflicting totals/);
  assert.deepEqual(f.relatedDocIds, ['inv_002_apex_resent.txt']);
});

test('cumulative billing counts a duplicated invoice number once', () => {
  const texts = [
    { id: 'c', text: 'SUBCONTRACT AGREEMENT\nSubcontractor: Acme LLC\nProject: P\nContract Sum: $150.00' },
    { id: 'i1', text: 'Acme LLC\nINVOICE\nInvoice #: 1\nInvoice Date: 03/14/2026\nProject: P\nTotal: $100.00' },
    { id: 'i2', text: 'Acme LLC\nINVOICE\nInvoice #: 1\nInvoice Date: 03/14/2026\nProject: P\nTotal: $100.00' },
  ];
  assert.ok(!processTexts(texts).flags.some((f) => f.code === 'BILLING_EXCEEDS_CONTRACT'));
  texts.push({ id: 'i3', text: 'Acme LLC\nINVOICE\nInvoice #: 2\nInvoice Date: 03/15/2026\nProject: P\nTotal: $100.00' });
  assert.ok(processTexts(texts).flags.some((f) => f.code === 'BILLING_EXCEEDS_CONTRACT'));
});

test('insurance is matched on the invoice date, boundaries inclusive', () => {
  const coi = 'CERTIFICATE OF LIABILITY INSURANCE\nInsured: Acme LLC\nPolicy Number: X\nPolicy Effective: 01/01/2026\nPolicy Expiration: 03/14/2026';
  const inv = (d: string) => `Acme LLC\nINVOICE\nInvoice #: 1\nInvoice Date: ${d}\nTotal: $1.00`;
  const run = (d: string) => processTexts([{ id: 'c', text: coi }, { id: 'i', text: inv(d) }]).flags.map((f) => f.code);
  assert.ok(!run('03/14/2026').includes('INSURANCE_NOT_ACTIVE_AT_INVOICE_DATE'));
  assert.ok(run('03/15/2026').includes('INSURANCE_NOT_ACTIVE_AT_INVOICE_DATE'));
});

test('flags are sorted errors first and every flag has a docId that exists', () => {
  const ids = new Set(report.documents.map((d) => d.id));
  assert.ok(report.flags.every((f) => ids.has(f.docId)));
  const rank = { error: 0, warning: 1, info: 2 };
  assert.ok(report.flags.every((f, i) => i === 0 || rank[report.flags[i - 1].severity] <= rank[f.severity]));
});
