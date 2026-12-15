import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';

const types = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.json': 'application/json',
  '.png': 'image/png'
};

const port = Number(process.env.PORT) || 3000;

createServer(async (req, res) => {
  const requestPath = normalize(decodeURIComponent((req.url ?? '/').split('?')[0]))
    .replace(/^(\.\.[/\\])+/, '');

  try {
    const file = join('public', requestPath === '/' || requestPath === '\\' ? 'index.html' : requestPath);
    const content = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] ?? 'application/octet-stream' });
    res.end(content);
  } catch {
    res.writeHead(404).end('Not found');
  }
}).listen(port, () => console.log(`\nOpen http://localhost:${port} in your browser\n`));
