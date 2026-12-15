import { classify } from './classify.ts';
import { parseDate, parseMoney, parsePercent } from './normalize.ts';
import type { DocType, ExtractedDoc, Field, LineItem, Value } from './types.ts';

/** Swap this interface for an LLM-backed implementation without touching validation or reconciliation. */
export interface Extractor { extract(id: string, text: string): ExtractedDoc }

type Kind = 'text' | 'money' | 'date' | 'percent';
interface Spec { name: string; kind: Kind; labels: string[]; fallback?: (text: string) => string | null }

/** Finds "<label> [:#.-] <value to end of line>" at the start of a line. Returns the first label that hits. */
export function grab(text: string, labels: string[]): string | null {
  for (const l of labels) {
    const re = new RegExp(
      `(?:^|\\n)[ \\t]*${l}(?=[\\s:#.\\-]|$)(?:[ \\t]*\\([^)\\n]*\\))?[ \\t]*[:#.\\-]*[ \\t]*([^\\n]+)`,
      'i',
    );
    const m = text.match(re);
    if (m && m[1].trim()) return m[1].trim();
  }
  return null;
}

const TITLE_WORDS = /invoice|purchase order|certificate|agreement|waiver|acord/i;
// Banners that sit above the letterhead on re-sent or faxed documents.
const BANNER = /re-?sent|disregard|duplicate|copy|fax|page\s+\d|^[^A-Za-z0-9]/i;
/** Vendors usually head the page. Take the first line that is not a title or banner. */
const firstLineName = (text: string) => {
  const line = text.split('\n').map((l) => l.trim()).find((l) => l && !BANNER.test(l));
  return line && !TITLE_WORDS.test(line) && line.length < 80 ? line : null;
};


const SPECS: Record<Exclude<DocType, 'unknown'>, Spec[]> = {
  invoice: [
    { name: 'vendor', kind: 'text', labels: ['from', 'vendor', 'remit\\s*to'], fallback: firstLineName },
    { name: 'invoiceNumber', kind: 'text', labels: ['inv(?:oice)?\\s*(?:#|no\\.?|number)'] },
    { name: 'invoiceDate', kind: 'date', labels: ['inv(?:oice)?\\s*date', 'date'] },
    { name: 'dueDate', kind: 'date', labels: ['due\\s*date', 'payment\\s*due', 'due'] },
    { name: 'poNumber', kind: 'text', labels: ['p\\.?o\\.?\\s*(?:#|no\\.?|number)?', 'purchase\\s*order(?:\\s*(?:#|no\\.?|number))?'] },
    { name: 'project', kind: 'text', labels: ['project(?:\\s*name)?', 'job(?:\\s*name)?', 'job\\s*site'] },
    { name: 'subtotal', kind: 'money', labels: ['sub\\s*total'] },
    { name: 'tax', kind: 'money', labels: ['sales\\s*tax', 'tax'] },
    { name: 'total', kind: 'money', labels: ['(?:grand\\s*)?total(?:\\s*due)?', 'amount\\s*due', 'balance\\s*due'] },
  ],
  purchase_order: [
    { name: 'vendor', kind: 'text', labels: ['vendor', 'supplier', 'issued\\s*to'] },
    { name: 'poNumber', kind: 'text', labels: ['p\\.?o\\.?\\s*(?:#|no\\.?|number)', 'purchase\\s*order\\s*(?:#|no\\.?|number)'] },
    { name: 'issueDate', kind: 'date', labels: ['issue\\s*date', 'date'] },
    { name: 'project', kind: 'text', labels: ['project(?:\\s*name)?', 'job(?:\\s*name)?'] },
    { name: 'total', kind: 'money', labels: ['(?:grand\\s*)?total', 'po\\s*(?:amount|total)', 'amount'] },
  ],
  contract: [
    { name: 'vendor', kind: 'text', labels: ['subcontractor', 'vendor'] },
    { name: 'project', kind: 'text', labels: ['project(?:\\s*name)?'] },
    { name: 'effectiveDate', kind: 'date', labels: ['effective(?:\\s*date)?', 'date'] },
    { name: 'contractAmount', kind: 'money', labels: ['(?:sub)?contract\\s*(?:sum|amount|price|value)'] },
    { name: 'retainagePct', kind: 'percent', labels: ['retainage'] },
  ],
  insurance_certificate: [
    { name: 'vendor', kind: 'text', labels: ['named\\s*insured', 'insured'] },
    { name: 'policyNumber', kind: 'text', labels: ['policy\\s*(?:#|no\\.?|number)'] },
    { name: 'coverageType', kind: 'text', labels: ['coverage(?:\\s*type)?'] },
    { name: 'effectiveDate', kind: 'date', labels: ['policy\\s*eff(?:ective)?(?:\\s*date)?', 'eff(?:ective)?(?:\\s*date)?'] },
    { name: 'expirationDate', kind: 'date', labels: ['policy\\s*exp(?:iration|iry)?(?:\\s*date)?', 'exp(?:iration|iry)?(?:\\s*date)?', 'expires'] },
    { name: 'glLimit', kind: 'money', labels: ['each\\s*occurrence(?:\\s*limit)?', 'general\\s*liability\\s*limit'] },
  ],
  lien_waiver: [
    { name: 'vendor', kind: 'text', labels: ['claimant', 'subcontractor', 'vendor'] },
    { name: 'project', kind: 'text', labels: ['project(?:\\s*name)?', 'job(?:\\s*name)?'] },
    { name: 'throughDate', kind: 'date', labels: ['through(?:\\s*date)?'] },
    { name: 'amount', kind: 'money', labels: ['amount(?:\\s*of\\s*payment)?', 'payment\\s*amount'] },
  ],
};

function readField(text: string, spec: Spec): Field {
  let raw = grab(text, spec.labels);
  let confidence = 0.9;
  if (raw === null && spec.fallback) {
    raw = spec.fallback(text);
    confidence = 0.65; // positional guess: shown in JSON, not flagged unless it is weaker
  }
  if (raw === null) return { value: null, raw: null, confidence: 0 };

  let value: Value = null;
  let ambiguous: boolean | undefined;
  if (spec.kind === 'text') value = raw.replace(/\s+/g, ' ').trim();
  if (spec.kind === 'money') value = parseMoney(raw);
  if (spec.kind === 'percent') value = parsePercent(raw);
  if (spec.kind === 'date') {
    const d = parseDate(raw);
    value = d?.iso ?? null;
    ambiguous = d?.ambiguous;
  }
  if (value === null) confidence = 0.3; // text was there but we could not read it
  const f: Field = { value, raw, confidence };
  if (ambiguous) f.ambiguous = true;
  return f;
}

const ITEM_RE = /^\s*(?:[-*•]|\d+[.)])\s+(.+?)\s+(?:USD\s*|\$\s*)?(-?[\d,]+\.\d{2})\s*$/;

export function extractLineItems(text: string): LineItem[] {
  return text.split('\n').flatMap((line) => {
    const m = line.match(ITEM_RE);
    const amount = m ? parseMoney(m[2]) : null;
    return m && amount !== null ? [{ description: m[1].trim(), amount }] : [];
  });
}

function signature(text: string): Field {
  const raw = grab(text, ['signature', 'signed\\s*by']);
  const signed = !!raw && !/^[_\-\s.x]*$/i.test(raw) && !/unsigned|pending/i.test(raw);
  return { value: signed, raw, confidence: raw === null ? 0.6 : 0.9 };
}

/** If any date in the document is unambiguously MM/DD (e.g. 03/14/2026), the writer uses US order throughout. */
function resolveDateAmbiguity(text: string, fields: Record<string, Field>) {
  const usEvidence = /\b(0?[1-9]|1[0-2])[\/.-](1[3-9]|2\d|3[01])[\/.-]\d{2,4}\b/.test(text);
  if (!usEvidence) return;
  for (const f of Object.values(fields)) delete f.ambiguous;
}

export const ruleBasedExtractor: Extractor = {
  extract(id, text) {
    const { type, confidence } = classify(text);
    const fields: Record<string, Field> = {};
    if (type !== 'unknown') {
      for (const spec of SPECS[type]) fields[spec.name] = readField(text, spec);
      if (type === 'lien_waiver') fields.signed = signature(text);
      resolveDateAmbiguity(text, fields);
    }
    return {
      id,
      type,
      typeConfidence: confidence,
      fields,
      lineItems: type === 'invoice' ? extractLineItems(text) : [],
      flags: [],
    };
  },
};
