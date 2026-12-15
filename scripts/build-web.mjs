import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('public', { recursive: true });
const dir = 'data/docs';
const samples = readdirSync(dir).filter((f) => f.endsWith('.txt')).sort()
  .map((id) => ({ id, text: readFileSync(`${dir}/${id}`, 'utf8') }));
writeFileSync('public/samples.json', JSON.stringify(samples));
for (const file of ['index.html', 'logo.png', 'icon.png']) {
  copyFileSync(`sledge-task/web/${file}`, `public/${file}`);
}
await build({ entryPoints: ['web/entry.ts'], bundle: true, format: 'iife', minify: true, target: 'es2020', outfile: 'public/app.js' });
console.log(`built public/ (${samples.length} sample documents)`);
