import type { DocType, ExtractedDoc, Flag, Severity } from './types.ts';

/** Fields every document of a type must have (error) or should have (warning). */
const REQUIRED: Record<Exclude<DocType, 'unknown'>, { error: string[]; warning: string[] }> = {
  invoice: { error: ['vendor', 'invoiceNumber', 'invoiceDate', 'total'], warning: ['dueDate', 'poNumber', 'project'] },
  purchase_order: { error: ['vendor', 'poNumber', 'total'], warning: ['project', 'issueDate'] },
  contract: { error: ['vendor', 'project', 'contractAmount'], warning: ['effectiveDate'] },
  insurance_certificate: { error: ['vendor', 'policyNumber', 'effectiveDate', 'expirationDate'], warning: ['glLimit'] },
  lien_waiver: { error: ['vendor', 'project', 'amount'], warning: ['throughDate'] },
};

const CENT = 0.005;
const money = (n: number) => n.toLocaleString('en-US', { style: 'currency', currency: 'USD' });

export const num = (d: ExtractedDoc, f: string): number | null => {
  const v = d.fields[f]?.value;
  return typeof v === 'number' ? v : null;
};
export const str = (d: ExtractedDoc, f: string): string | null => {
  const v = d.fields[f]?.value;
  return typeof v === 'string' ? v : null;
};

/** Checks that need only one document. Cross-document checks live in reconcile.ts. */
export function validateDoc(doc: ExtractedDoc): Flag[] {
  const flags: Flag[] = [];
  const add = (code: string, severity: Severity, message: string, field?: string) =>
    flags.push({ docId: doc.id, code, severity, message, field });

  if (doc.type === 'unknown') {
    add('UNKNOWN_DOCUMENT_TYPE', 'warning', 'Could not classify this document as an invoice, PO, contract, COI or lien waiver; route to manual triage.');
    return flags;
  }
  if (doc.typeConfidence < 0.5) {
    add('LOW_CONFIDENCE_TYPE', 'warning', `Classified as ${doc.type} with low confidence (${doc.typeConfidence.toFixed(2)}).`);
  }

  const req = REQUIRED[doc.type];
  for (const [list, severity] of [[req.error, 'error'], [req.warning, 'warning']] as const) {
    for (const name of list) {
      const f = doc.fields[name];
      if (f && f.value !== null) continue;
      if (f && f.raw !== null) {
        add('UNPARSEABLE_VALUE', severity, `Found "${f.raw}" for ${name} but could not read it as a valid value.`, name);
      } else {
        add('MISSING_FIELD', severity, `${name} was not found in the document.`, name);
      }
    }
  }

  for (const [name, f] of Object.entries(doc.fields)) {
    if (f.ambiguous) {
      add('AMBIGUOUS_DATE', 'info', `"${f.raw}" could be MM/DD or DD/MM; read as MM/DD (${f.value}). Confirm.`, name);
    }
    if (f.value !== null && f.confidence > 0 && f.confidence < 0.6 && !f.ambiguous) {
      add('LOW_CONFIDENCE_FIELD', 'info', `${name} was inferred without a label ("${f.raw}"); verify.`, name);
    }
  }

  if (doc.type === 'invoice') {
    const subtotal = num(doc, 'subtotal'), tax = num(doc, 'tax'), total = num(doc, 'total');
    const items = doc.lineItems.reduce((s, i) => s + i.amount, 0);
    if (subtotal !== null && total !== null) {
      const expected = subtotal + (tax ?? 0);
      if (Math.abs(expected - total) > CENT) {
        add('INVOICE_TOTAL_MISMATCH', 'error',
          `Subtotal ${money(subtotal)} + tax ${money(tax ?? 0)} = ${money(expected)}, but total says ${money(total)} (off by ${money(Math.abs(expected - total))}).`, 'total');
      }
    }
    if (doc.lineItems.length > 0 && subtotal !== null && Math.abs(items - subtotal) > CENT) {
      add('LINE_ITEMS_SUM_MISMATCH', 'error', `Line items add up to ${money(items)} but subtotal says ${money(subtotal)}.`, 'subtotal');
    }
    if (total !== null && total <= 0) add('NON_POSITIVE_TOTAL', 'warning', `Total is ${money(total)}; confirm this is a credit memo.`, 'total');
    const inv = str(doc, 'invoiceDate'), due = str(doc, 'dueDate');
    if (inv && due && due < inv) add('DUE_BEFORE_INVOICE_DATE', 'error', `Due date ${due} is before invoice date ${inv}.`, 'dueDate');
  }

  if (doc.type === 'insurance_certificate') {
    const eff = str(doc, 'effectiveDate'), exp = str(doc, 'expirationDate');
    if (eff && exp && exp <= eff) add('COI_DATES_INVALID', 'error', `Policy expires (${exp}) on or before it takes effect (${eff}).`, 'expirationDate');
  }

  if (doc.type === 'lien_waiver' && doc.fields.signed?.value !== true) {
    add('LIEN_WAIVER_UNSIGNED', 'error', 'Lien waiver has no signature; it is not enforceable until signed.', 'signed');
  }
  return flags;
}
