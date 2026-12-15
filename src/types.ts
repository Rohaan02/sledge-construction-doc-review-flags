export type DocType = 'invoice' | 'purchase_order' | 'contract' | 'insurance_certificate' | 'lien_waiver' | 'unknown';
export type Severity = 'error' | 'warning' | 'info';
export type Value = string | number | boolean | null;

export interface Field {
  /** Normalized value (ISO date, number, trimmed string) or null if absent/unparseable. */
  value: Value;
  /** Text exactly as found in the document, kept for reviewer display and provenance. */
  raw: string | null;
  /** 0..1. Label match = high, positional fallback = medium, parse failure = low. */
  confidence: number;
  /** True when a date like 04/05/2026 could be read as either MM/DD or DD/MM. */
  ambiguous?: boolean;
}

export interface LineItem { description: string; amount: number }

export interface Flag {
  docId: string;
  code: string;
  severity: Severity;
  message: string;
  field?: string;
  relatedDocIds?: string[];
}

export interface ExtractedDoc {
  id: string;
  type: DocType;
  typeConfidence: number;
  fields: Record<string, Field>;
  lineItems: LineItem[];
  flags: Flag[];
}

export interface Report {
  generatedAt: string;
  documents: ExtractedDoc[];
  flags: Flag[];
  summary: {
    documents: number;
    byType: Record<string, number>;
    flagsBySeverity: Record<Severity, number>;
    flagsByCode: Record<string, number>;
    docsNeedingReview: string[];
    docsClean: string[];
  };
}
