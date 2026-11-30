import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const projectRoot = resolve(fileURLToPath(new URL("..", import.meta.url)));
const workerPath = resolve(projectRoot, "dist/server/index.js");
const manifestPath = resolve(projectRoot, "dist/.openai/hosting.json");

const [source, manifest] = await Promise.all([
  readFile(workerPath, "utf8"),
  readFile(manifestPath, "utf8"),
]);
JSON.parse(manifest);

// A data URL forces ESM parsing even though the generated output has no package.json.
const moduleUrl = `data:text/javascript;base64,${Buffer.from(source).toString("base64")}`;
const workerModule = await import(moduleUrl);
assert.equal(
  typeof workerModule.default?.fetch,
  "function",
  `${pathToFileURL(workerPath)} must export default.fetch`,
);

const app = workerModule.default;
const fetchPath = (path) => app.fetch(new Request('https://validation.test' + path));
const page = await fetchPath('/');
assert.equal(page.status, 200);
assert.match(page.headers.get('content-type'), /text\/html/);
const html = await page.text();
assert.ok(html.includes('SplitTrace') && html.includes('RetryScope'));
for (const path of ['/app.mjs', '/compute-worker.mjs', '/engines/splittrace.mjs', '/engines/retryscope.mjs', '/styles.css', '/docs/api.md', '/docs/splittrace.md', '/docs/retryscope.md']) {
  const response = await fetchPath(path);
  assert.equal(response.status, 200, `Missing embedded asset ${path}`);
  assert.ok((await response.text()).length > 50, `Empty embedded asset ${path}`);
}
const health = await (await fetchPath('/api/health')).json();
assert.match(health.sourceFingerprint, /^[a-f0-9]{64}$/);
const sourceManifest = await (await fetchPath('/source-manifest.json')).json();
assert.equal(health.sourceFingerprint, sourceManifest.sourceFingerprint);
assert.ok(sourceManifest.files.includes('engines/splittrace.mjs'));
assert.ok(sourceManifest.files.includes('engines/retryscope.mjs'));
assert.ok(sourceManifest.files.every(path => !path.startsWith('.openai/') && !path.startsWith('node_modules/') && !path.startsWith('.git/')));
const download = await fetchPath('/downloads/engineering-lab-source.tar.gz');
assert.equal(download.status, 200);
assert.equal(download.headers.get('content-type'), 'application/gzip');
const bytes = new Uint8Array(await download.arrayBuffer());
assert.deepEqual(Array.from(bytes.slice(0, 2)), [0x1f, 0x8b]);
const exploration = await app.fetch(new Request('https://validation.test/api/retry/explore', {method:'POST', headers:{'content-type':'application/json'}, body:JSON.stringify({options:{policy:'naive'}})}));
assert.equal(exploration.status, 200);
assert.equal((await exploration.json()).status, 'counterexample');
console.log(JSON.stringify({valid:true,format:'ESM Worker',embeddedAssetChecks:8,sourceFingerprint:health.sourceFingerprint,sourceDownloadBytes:bytes.byteLength,apiSmoke:'passed'}));
