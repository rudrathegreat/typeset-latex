import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { readFileSync } from 'node:fs';
import { extname } from 'node:path';

const engineVersion = '0.1.7';
const pdfVersion = '4.10.38';
const publicFiles = new Set(['index.html', 'style.css', 'app.js', 'sample.js', 'icons.js', 'tex-worker.js', 'Inter-Regular.woff2', 'Inter-OFL.txt']);
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.wasm': 'application/wasm', '.json': 'application/json', '.gz': 'application/gzip',
  '.woff2': 'font/woff2', '.txt': 'text/plain' };

const engineRoot = new URL('./node_modules/glyphtex-engine/', import.meta.url);

function engineModule() {
  const metadata = JSON.parse(readFileSync(new URL('package.json', engineRoot), 'utf8'));
  const main = metadata.exports?.['.'] ?? metadata.exports;
  const entry = typeof main === 'string' ? main : main?.browser ?? main?.import ?? main?.default;
  return new URL(entry ?? metadata.module ?? metadata.main ?? 'index.js', engineRoot);
}

const server = createServer(async (request, response) => {
  try {
    const path = new URL(request.url, 'http://localhost').pathname.slice(1) || 'index.html';
    let url;
    if (publicFiles.has(path)) {
      url = new URL('./public/' + path, import.meta.url);
    } else if (path === 'engine-module') {
      try {
        const module = engineModule();
        const relative = module.href.slice(engineRoot.href.length);
        response.writeHead(302, { Location: '/engine-files/' + relative }).end();
      } catch {
        response.writeHead(404).end('Install glyphtex-engine to compile offline.');
      }
      return;
    } else if (/^engine-files\/(?:[\w-]+\/)*[\w.-]+\.(?:js|mjs|wasm)$/.test(path)) {
      url = new URL(path.slice('engine-files/'.length), engineRoot);
    } else if (path === 'tex-assets/packs/pack-newtx.tar.gz') {
      url = new URL('./tex-assets/pack-newtx.tar.gz', import.meta.url);
    } else if (/^tex-assets\/(?:wasm|bundle|packs\/(?:index\.json|pack-[a-z0-9-]+\.tar\.gz))$/.test(path)) {
      const asset = path.slice('tex-assets/'.length);
      const specifier = 'glyphtex-engine/' + asset;
      try { url = new URL(import.meta.resolve(specifier)); }
      catch {
        response.writeHead(302, { Location: 'https://unpkg.com/glyphtex-engine@' + engineVersion + '/' + asset }).end();
        return;
      }
    } else if (/^pdf-assets\/pdf(?:\.worker)?\.mjs$/.test(path)) {
      const asset = path.slice('pdf-assets/'.length);
      url = new URL('./node_modules/pdfjs-dist/build/' + asset, import.meta.url);
      try { await readFile(url); }
      catch {
        response.writeHead(302, { Location: 'https://cdn.jsdelivr.net/npm/pdfjs-dist@' + pdfVersion + '/build/' + asset }).end();
        return;
      }
    } else {
      response.writeHead(404).end('Not found');
      return;
    }
    const data = await readFile(url);
    response.writeHead(200, { 'Content-Type': types[extname(url.pathname)] || 'application/octet-stream',
      'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' });
    response.end(data);
  } catch {
    response.writeHead(404).end('Not found');
  }
});
server.listen(Number(process.env.PORT || 3000), '127.0.0.1', () => {
  console.log('Typeset is running at http://localhost:' + server.address().port);
});
