import { ruleBasedExtractor, type Extractor } from './extract.ts';
import { validateDoc } from './flags.ts';
import { reconcile } from './reconcile.ts';
import type { ExtractedDoc, Flag, Report, Severity } from './types.ts';

const ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

export function processTexts(inputs: { id: string; text: string }[], extractor: Extractor = ruleBasedExtractor): Report {
  const documents: ExtractedDoc[] = inputs.map(({ id, text }) => {
    const doc = extractor.extract(id, text);
    doc.flags = validateDoc(doc);
    return doc;
  });
  const cross = reconcile(documents);
  for (const f of cross) documents.find((d) => d.id === f.docId)!.flags.push(f);

  const flags: Flag[] = documents.flatMap((d) => d.flags).sort((a, b) => ORDER[a.severity] - ORDER[b.severity] || a.docId.localeCompare(b.docId));
  const count = <T extends string>(xs: T[]) => xs.reduce<Record<string, number>>((m, x) => ((m[x] = (m[x] ?? 0) + 1), m), {});
  // "Needs review" = any error or warning. Info-only docs (e.g. an ambiguous date) are still listed in the report.
  const needs = documents.filter((d) => d.flags.some((f) => f.severity !== 'info')).map((d) => d.id);
  return {
    generatedAt: new Date().toISOString(),
    documents,
    flags,
    summary: {
      documents: documents.length,
      byType: count(documents.map((d) => d.type)),
      flagsBySeverity: { error: 0, warning: 0, info: 0, ...count(flags.map((f) => f.severity)) } as Report['summary']['flagsBySeverity'],
      flagsByCode: count(flags.map((f) => f.code)),
      docsNeedingReview: needs,
      docsClean: documents.filter((d) => !needs.includes(d.id)).map((d) => d.id),
    },
  };
}
