import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Extractor } from './extract.ts';
import { processTexts } from './pipeline.ts';

/** Node-only helper: reads every .txt file in a folder. The browser build uses processTexts directly. */
export function processDirectory(dir: string, extractor?: Extractor) {
  const files = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort();
  return processTexts(files.map((f) => ({ id: f, text: readFileSync(join(dir, f), 'utf8') })), extractor);
}
