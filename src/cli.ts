import { mkdirSync, writeFileSync } from 'node:fs';
import { processDirectory } from './node.ts';

const dir = process.argv[2] ?? 'data/docs';
const report = processDirectory(dir);
mkdirSync('output', { recursive: true });
writeFileSync('output/report.json', JSON.stringify(report, null, 2));

const icon = { error: 'ERROR  ', warning: 'WARNING', info: 'INFO   ' } as const;
console.log(`Processed ${report.summary.documents} documents from ${dir}\n`);
for (const d of report.documents) {
  console.log(`${d.id}  [${d.type}]`);
  for (const f of d.flags.sort((a, b) => a.severity.localeCompare(b.severity))) {
    console.log(`   ${icon[f.severity]} ${f.code}: ${f.message}`);
  }
  if (d.flags.length === 0) console.log('   clean');
}
const s = report.summary.flagsBySeverity;
console.log(`\n${s.error} errors, ${s.warning} warnings, ${s.info} info. Full JSON: output/report.json`);
