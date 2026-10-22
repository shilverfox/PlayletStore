import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = await realpath(fileURLToPath(new URL('../../artifacts/modules/', import.meta.url)));
let harmonyRoot;
try { harmonyRoot=await realpath(fileURLToPath(new URL('../../apps/harmony/.debug-fixture-v3/public/',import.meta.url))); } catch {}
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, 'http://127.0.0.1:9100');
    const parts = url.pathname.slice(1).split('/').map(decodeURIComponent);
    if (!['GET', 'HEAD'].includes(request.method) || parts.some(part => !/^[A-Za-z0-9_][A-Za-z0-9._-]*$/.test(part) || part === '.' || part === '..')) throw Error('Invalid request');
    const selectedRoot=parts[0]==='harmony' && harmonyRoot ? harmonyRoot : root;
    const target = await realpath(path.join(selectedRoot, ...parts));
    if (!target.startsWith(selectedRoot + path.sep)) throw Error('Outside root');
    const file = await stat(target);
    if (!file.isFile()) throw Error('Expected file');
    response.writeHead(200, { 'Content-Type': target.endsWith('.json') ? 'application/json' : 'application/octet-stream', 'Content-Length': file.size, 'Cache-Control': 'no-store' });
    if (request.method === 'HEAD') response.end();
    else await pipeline(createReadStream(target), response);
  } catch {
    if (!response.headersSent) { response.writeHead(404); response.end(); }
    else response.destroy();
  }
});
server.listen(9100, '127.0.0.1', () => console.log('Foundation development module server listening on 9100'));
for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => server.close());
