import { processTexts } from '../src/pipeline.ts';

(globalThis as unknown as { SledgeDocs: unknown }).SledgeDocs = { analyze: processTexts };
