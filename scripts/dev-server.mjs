import { createServer } from 'node:http';
import { Readable } from 'node:stream';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { stat } from 'node:fs/promises';

const root = resolve(fileURLToPath(new URL('..', import.meta.url)));
const artifact = resolve(root, 'dist/server/index.js');
const production = process.argv.includes('--production');
let app;
let lastMtime = -1;
async function loadApp() {
  if (production && app) return app;
  const mtime = (await stat(artifact)).mtimeMs;
  if (!app || mtime !== lastMtime) {
    app = (await import(pathToFileURL(artifact).href + '?build=' + mtime)).default;
    lastMtime = mtime;
  }
  return app;
}
await loadApp();
const args = process.argv.slice(2);
function argument(name) {
  const position = args.indexOf(name);
  if (position !== -1) return args[position + 1];
  return args.find(value => value.startsWith(name + '='))?.slice(name.length + 1);
}
const port = Number(argument('--port') || process.env.PORT || 3000);
const host = argument('--host') || process.env.HOST || '127.0.0.1';
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('PORT must be an integer between 1 and 65535.');
const server = createServer(async (incoming, outgoing) => {
  try {
    const method = incoming.method || 'GET';
    const options = { method, headers: incoming.headers };
    if (method !== 'GET' && method !== 'HEAD') { options.body = Readable.toWeb(incoming); options.duplex = 'half'; }
    const request = new Request(`http://localhost:${port}${incoming.url}`, options);
    const response = await (await loadApp()).fetch(request);
    outgoing.writeHead(response.status, Object.fromEntries(response.headers));
    if (response.body) Readable.fromWeb(response.body).pipe(outgoing);
    else outgoing.end();
  } catch {
    if (!outgoing.headersSent) outgoing.writeHead(500, { 'content-type': 'application/json' });
    outgoing.end(JSON.stringify({ error: { code: 'server_error', message: 'The request could not be completed.' } }));
  }
});
server.requestTimeout = 30_000;
server.headersTimeout = 10_000;
server.listen(port, host, () => console.log(`Engineering Lab listening on http://${host}:${port}`));
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.close(() => process.exit(0)));
