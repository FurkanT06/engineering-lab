import { exploreWorkflow } from '/engines/retryscope.mjs';

const $ = (id) => document.getElementById(id);
const MAX_BYTES = 2 * 1024 * 1024;
const encoder = new TextEncoder();
const definitions = {
  '/api/split/audit': {
    description: 'Build a relationship graph and report connected groups that cross dataset splits.',
    schema: '{ records: Record[], options?: SplitOptions }',
    cli: 'node cli/lab.mjs split audit dataset.csv --output audit.json',
  },
  '/api/split/repair': {
    description: 'Propose new split assignments, preserving connected groups and exposing conflicting locks.',
    schema: '{ records: Record[], options?: SplitOptions }',
    cli: 'node cli/lab.mjs split repair dataset.csv --csv repaired.csv --output repair.json',
  },
  '/api/retry/explore': {
    description: 'Explore the finite retry model within explicit delivery, depth, state and crash bounds.',
    schema: '{ options?: RetryOptions }',
    cli: 'node cli/lab.mjs retry explore --policy local-key --requests 1 --max-depth 14 --max-states 12000 --max-crashes 1 --output result.json',
  },
  '/api/retry/replay': {
    description: 'Validate an exported execution against its original engine version, options and state snapshots.',
    schema: '{ version: "1.0.0", options: RetryOptions, trace: TraceStep[] }',
    cli: 'node cli/lab.mjs retry replay result.json',
  },
};
const retryOptions = { policy: 'local-key', requests: 1, maxDepth: 14, maxStates: 12000, maxCrashes: 1 };
let revision = 0;
let responseRevision = null;
let controller = null;

function setText(id, value) { $(id).textContent = value == null ? '' : String(value); }
function show(id, value = true) { $(id).hidden = !value; }
function bytes(value) { return `${new Intl.NumberFormat('en-US').format(value)} B`; }
function updateSize() {
  const size = encoder.encode($('api-request-body').value).byteLength;
  setText('request-size', `${bytes(size)} / 2 MiB`);
}
function markEdited() {
  revision++;
  show('response-stale', responseRevision !== null && responseRevision !== revision);
  show('api-client-error', false);
  updateSize();
}
function updateEndpoint() {
  const endpoint = $('api-endpoint').value;
  const definition = definitions[endpoint];
  if (!definition) return;
  setText('endpoint-description', definition.description);
  setText('request-schema', definition.schema);
  setText('cli-example', definition.cli);
  setText('curl-example', `curl --request POST 'http://localhost:3000${endpoint}' \\\n  --header 'Content-Type: application/json' \\\n  --data-binary @request.json`);
}
function example() {
  const endpoint = $('api-endpoint').value;
  let body;
  if (endpoint.startsWith('/api/split/')) {
    body = {
      records: [
        { id: 'sample-a', text: 'The observatory opens at midnight.', split: 'train', label: 'example' },
        { id: 'sample-b', text: 'The observatory opens at midnight.', split: 'test', label: 'example' },
      ],
      options: { threshold: .72, groupByAuthor: true, groupByThread: true, nearDuplicates: true, ratios: { train: .7, validation: .15, test: .15 } },
    };
    setText('request-origin', 'Synthetic example: two identical texts assigned to different splits.');
  } else if (endpoint === '/api/retry/explore') {
    body = { options: { ...retryOptions } };
    setText('request-origin', 'Abstract model example: one delivery with a durable local key and one possible crash.');
  } else if (endpoint === '/api/retry/replay') {
    const result = exploreWorkflow({ ...retryOptions });
    body = { version: result.version, options: result.options, trace: result.trace };
    setText('request-origin', 'Replay example generated locally by exploreWorkflow. Send request asks the server to validate this exact trace.');
  } else return;
  $('api-request-body').value = JSON.stringify(body, null, 2);
  markEdited();
}
function busy(value) {
  $('api-send').disabled = value;
  $('api-send').setAttribute('aria-busy', String(value));
  $('api-send').querySelector('.button-label').textContent = value ? 'Sending…' : 'Send request';
  $('api-response-region').setAttribute('aria-busy', String(value));
  show('api-cancel', value);
}
function clientError(message) {
  setText('api-client-error', message);
  show('api-client-error');
}
async function sendRequest() {
  if (controller) return;
  const endpoint = $('api-endpoint').value;
  const body = $('api-request-body').value;
  if (!Object.hasOwn(definitions, endpoint)) { clientError('Choose one of the four documented endpoints.'); return; }
  if (encoder.encode(body).byteLength > MAX_BYTES) { clientError('This body exceeds the 2 MiB HTTP limit. No request was sent.'); return; }
  if (!body.trim()) { clientError('Enter a JSON request body or load an example. No request was sent.'); return; }
  const sentRevision = revision;
  controller = new AbortController();
  show('api-client-error', false); busy(true);
  $('response-status').className = 'pill neutral'; setText('response-status', 'Sending');
  setText('api-live-status', `Sending POST ${endpoint}…`);
  const started = performance.now();
  try {
    const response = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body, credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', signal: controller.signal });
    const raw = await response.text();
    const elapsed = performance.now() - started;
    let pretty = raw;
    try { pretty = JSON.stringify(JSON.parse(raw), null, 2); } catch { /* Display non-JSON responses exactly as text. */ }
    setText('http-status', response.status);
    setText('http-duration', `${elapsed.toFixed(1)} ms`);
    setText('http-size', bytes(encoder.encode(raw).byteLength));
    setText('response-route', `POST ${endpoint} · ${response.headers.get('content-type') || 'content type not provided'}`);
    setText('api-response-body', pretty || '(Empty response body)');
    $('response-status').className = `pill ${response.ok ? 'teal' : 'danger'}`;
    setText('response-status', response.ok ? 'HTTP success' : 'HTTP error');
    setText('api-live-status', `Received HTTP ${response.status}.`);
    responseRevision = sentRevision;
    show('response-stale', responseRevision !== revision);
    show('response-empty', false); show('api-response-body');
  } catch (error) {
    const aborted = error?.name === 'AbortError';
    setText('http-status', '—');
    setText('http-duration', '—');
    setText('http-size', '—');
    $('response-status').className = 'pill neutral'; setText('response-status', aborted ? 'Canceled' : 'No HTTP response');
    setText('response-route', `POST ${endpoint}`);
    setText('api-response-body', JSON.stringify({ consoleError: { code: aborted ? 'request_canceled' : 'network_error', message: aborted ? 'The browser request was canceled. Server processing may already have occurred.' : error?.message || 'No HTTP response was received.' } }, null, 2));
    setText('api-live-status', aborted ? 'Request canceled.' : 'The browser did not receive an HTTP response.');
    responseRevision = sentRevision; show('response-stale', responseRevision !== revision); show('response-empty', false); show('api-response-body');
  } finally { controller = null; busy(false); }
}

$('api-request-form').addEventListener('submit', (event) => { event.preventDefault(); sendRequest(); });
$('api-endpoint').addEventListener('change', () => {
  updateEndpoint(); markEdited();
  setText('request-origin', 'Endpoint changed. Load its example or update the body before sending.');
});
$('api-request-body').addEventListener('input', () => { markEdited(); setText('request-origin', 'Edited request body. Review it before sending.'); });
$('api-load-example').addEventListener('click', () => {
  try { example(); } catch (error) { clientError(error?.message || 'The local example could not be generated.'); }
});
$('api-format-json').addEventListener('click', () => {
  try { $('api-request-body').value = JSON.stringify(JSON.parse($('api-request-body').value), null, 2); markEdited(); }
  catch (error) { clientError(`Could not format JSON: ${error.message}. Send request will still send the raw editor contents if you want to inspect the server error.`); }
});
$('api-cancel').addEventListener('click', () => controller?.abort());
$('api-download-request').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([$('api-request-body').value], { type: 'application/json;charset=utf-8' }));
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = 'request.json'; document.body.append(anchor); anchor.click(); anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
});
updateEndpoint(); example();
