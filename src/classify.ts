import type { DocType } from './types.ts';

interface Rule { title: RegExp; body: RegExp[] }

const RULES: Record<Exclude<DocType, 'unknown'>, Rule> = {
  invoice: {
    title: /^\s*(tax\s+)?invoice\b/im,
    body: [/\binvoice\b/i, /bill(ed)?\s+to/i, /(amount|balance)\s+due/i, /\bsub\s*total\b/i],
  },
  purchase_order: {
    title: /^\s*purchase\s+order\b/im,
    body: [/\bpo\s*(#|no\.?|number)/i, /ship\s+to|deliver\s+to/i, /issued?\s+(to|date)/i],
  },
  contract: {
    title: /subcontract|^\s*(construction\s+)?agreement\b/im,
    body: [/retainage/i, /scope\s+of\s+work/i, /contract\s+(sum|amount|price)/i],
  },
  insurance_certificate: {
    title: /certificate\s+of\s+(liability\s+)?insurance|\bacord\b/i,
    body: [/policy\s*(#|no\.?|number)/i, /general\s+liability/i, /\binsured\b/i],
  },
  lien_waiver: {
    title: /lien\s+waiver|waiver\s+and\s+release|release\s+of\s+lien/i,
    body: [/\bclaimant\b/i, /(un)?conditional/i, /through\s+date/i],
  },
};

/** Title in the first five non-empty lines is the strongest signal (+4); each body cue adds +1. */
export function classify(text: string): { type: DocType; confidence: number } {
  const head = text.split('\n').filter((l) => l.trim()).slice(0, 5).join('\n');
  let best: DocType = 'unknown';
  let bestScore = 0;
  for (const [type, rule] of Object.entries(RULES) as [DocType, Rule][]) {
    const score = (rule.title.test(head) ? 4 : 0) + rule.body.filter((r) => r.test(text)).length;
    if (score > bestScore) { best = type; bestScore = score; }
  }
  if (bestScore < 3) return { type: 'unknown', confidence: Math.min(1, bestScore / 6) };
  return { type: best, confidence: Math.min(1, bestScore / 6) };
}
