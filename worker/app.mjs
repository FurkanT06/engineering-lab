import { auditDataset, repairDataset, demoDataset } from '../engines/splittrace.mjs';
import { exploreWorkflow, replayTrace, policies, demoScenarios, VERSION as RETRY_VERSION } from '../engines/retryscope.mjs';

export const MAX_BODY_BYTES = 2 * 1024 * 1024;
export const VERSION = '1.0.0';
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'same-origin',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'content-security-policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self' https://chatgpt.com https://*.chatgpt.com"
};

class HttpError extends Error {
  constructor(status, code, message) { super(message); this.status = status; this.code = code; }
}

function json(value, status = 200, headers = {}) {
  return new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } });
}

async function readJSON(request) {
  if (!/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') ?? '')) {
    throw new HttpError(415, 'unsupported_media_type', 'Send an application/json request body.');
  }
  const length = request.headers.get('content-length');
  if (length !== null && (!/^\d+$/.test(length) || Number(length) > MAX_BODY_BYTES)) {
    throw new HttpError(413, 'body_too_large', 'The API accepts at most 2 MiB per request.');
  }
  if (!request.body) throw new HttpError(400, 'invalid_json', 'A JSON object is required.');
  const reader = request.body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > MAX_BODY_BYTES) {
        await reader.cancel();
        throw new HttpError(413, 'body_too_large', 'The API accepts at most 2 MiB per request.');
      }
      chunks.push(value);
    }
  } finally { reader.releaseLock(); }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  let value;
  try { value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new HttpError(400, 'invalid_json', 'The body must be valid UTF-8 JSON.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new HttpError(400, 'invalid_json', 'A JSON object is required.');
  }
  return value;
}

function requireKeys(value, allowed) {
  const unknown = Object.keys(value).filter(key => !allowed.includes(key));
  if (unknown.length) throw new HttpError(400, 'invalid_input', `Unknown fields: ${unknown.join(', ')}.`);
}

const API_INFO = {
  name: 'Engineering Lab API', version: VERSION,
  execution: 'Stateless. No submitted datasets or results are stored by this application. Hosting request metadata may be logged by the host.',
  access: 'This deployment follows Site audience settings. Use npm start for a local API without Site authentication.',
  maximumBodyBytes: MAX_BODY_BYTES,
  routes: {
    'GET /api/health': 'Version and source fingerprint.',
    'GET /api/examples': 'Synthetic dataset, policies, and bounded model scenarios.',
    'POST /api/split/audit': { body: { records: 'Record[]', options: 'SplitOptions (optional)' } },
    'POST /api/split/repair': { body: { records: 'Record[]', options: 'SplitOptions (optional)' } },
    'POST /api/retry/explore': { body: { options: 'RetryOptions (optional)' } },
    'POST /api/retry/replay': { body: { version: RETRY_VERSION, trace: 'TraceStep[]', options: 'Original RetryOptions (required)' } }
  },
  documentation: ['/docs/api.md', '/docs/splittrace.md', '/docs/retryscope.md'],
  limits: ['SplitTrace: at most 500 records; lexical similarity only.', 'RetryScope: finite modeled executions, not an audit of a live service.', 'See engine documentation for all field and state-space limits.']
};

export function createApp(assets = {}, metadata = {}) {
  async function route(request) {
    const url = new URL(request.url);
    const path = url.pathname;
    const method = request.method;
    if (path === '/api' || path.startsWith('/api/')) {
      if (method === 'GET' || method === 'HEAD') {
        if (path === '/api' || path === '/api/') return json(API_INFO);
        if (path === '/api/health') return json({ status: 'ok', version: VERSION, sourceFingerprint: metadata.sourceFingerprint ?? 'development' });
        if (path === '/api/examples') return json({ synthetic: true, records: demoDataset(), policies, scenarios: demoScenarios });
        if (['/api/split/audit', '/api/split/repair', '/api/retry/explore', '/api/retry/replay'].includes(path)) {
          return json({ error: { code: 'method_not_allowed', message: 'Use POST with a JSON body.' } }, 405, { allow: 'POST' });
        }
        return json({ error: { code: 'not_found', message: 'Unknown API endpoint.' } }, 404);
      }
      const knownPost = ['/api/split/audit', '/api/split/repair', '/api/retry/explore', '/api/retry/replay'];
      if (!knownPost.includes(path)) return json({ error: { code: 'not_found', message: 'Unknown API endpoint.' } }, 404);
      if (method !== 'POST') return json({ error: { code: 'method_not_allowed', message: 'Use POST with a JSON body.' } }, 405, { allow: 'POST' });
      const body = await readJSON(request);
      if (path.startsWith('/api/split/')) {
        requireKeys(body, ['records', 'options']);
        return json(path.endsWith('/audit') ? auditDataset(body.records, body.options) : repairDataset(body.records, body.options));
      }
      if (path === '/api/retry/explore') {
        requireKeys(body, ['options']);
        return json(exploreWorkflow(body.options));
      }
      requireKeys(body, ['version', 'trace', 'options']);
      if (body.version !== RETRY_VERSION) throw new HttpError(400, 'version_mismatch', `Replay requires RetryScope version ${RETRY_VERSION}.`);
      if (!Object.hasOwn(body, 'options')) throw new HttpError(400, 'invalid_input', 'Replay requires the original options.');
      return json(replayTrace(body.trace, body.options));
    }
    if (method !== 'GET' && method !== 'HEAD') return new Response('Method not allowed', { status: 405, headers: { allow: 'GET, HEAD' } });
    const assetPath = path === '/' ? '/index.html' : path;
    if (!Object.hasOwn(assets, assetPath)) return new Response('Not found', { status: 404, headers: { 'content-type': 'text/plain; charset=utf-8' } });
    const asset = assets[assetPath];
    let body = asset.body;
    if (asset.encoding === 'base64') body = Uint8Array.from(atob(asset.body), c => c.charCodeAt(0));
    const headers = { 'content-type': asset.type, 'cache-control': 'no-cache' };
    if (assetPath.startsWith('/downloads/')) headers['content-disposition'] = 'attachment; filename="engineering-lab-source.tar.gz"';
    return new Response(body, { headers });
  }
  return {
    async fetch(request) {
      let response;
      try { response = await route(request); }
      catch (error) {
        const isValidation = error instanceof TypeError || error instanceof RangeError || error?.name === 'ValidationError';
        const status = error instanceof HttpError ? error.status : isValidation ? 400 : 500;
        response = json({ error: { code: error.code ?? (isValidation ? 'invalid_input' : 'internal_error'), message: status === 500 ? 'The request could not be completed.' : error.message } }, status);
      }
      const headers = new Headers(response.headers);
      for (const [key, value] of Object.entries(SECURITY_HEADERS)) headers.set(key, value);
      headers.set('x-engineering-lab-version', VERSION);
      return new Response(request.method === 'HEAD' ? null : response.body, { status: response.status, headers });
    }
  };
}
