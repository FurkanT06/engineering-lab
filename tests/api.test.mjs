import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp, MAX_BODY_BYTES } from '../worker/app.mjs';
import { demoDataset, auditDataset } from '../engines/splittrace.mjs';

const app = createApp({'/index.html':{type:'text/html; charset=utf-8',body:'<!doctype html><title>Test</title>'},'/api-console.html':{type:'text/html; charset=utf-8',body:'<!doctype html><title>API console</title>'}}, {sourceFingerprint:'test-build'});
const request = (path,body,headers={}) => app.fetch(new Request('https://example.test'+path,{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}));

test('health and static delivery expose explicit types, source identity, and HEAD semantics',async()=>{
  const health = await app.fetch(new Request('https://example.test/api/health'));
  assert.equal(health.status,200);assert.equal((await health.json()).sourceFingerprint,'test-build');
  const page=await app.fetch(new Request('https://example.test/'));
  assert.match(page.headers.get('content-type'),/text\/html/);assert.equal(page.headers.get('x-content-type-options'),'nosniff');
  const head=await app.fetch(new Request('https://example.test/',{method:'HEAD'}));
  assert.equal(head.status,200);assert.equal(await head.text(),'');
  const consolePage=await app.fetch(new Request('https://example.test/api-console.html'));assert.equal(consolePage.status,200);
});
test('API and direct engine produce identical audits without stored state',async()=>{
  const records=demoDataset();
  const response=await request('/api/split/audit',{records});
  assert.equal(response.status,200);
  assert.deepEqual(await response.json(),auditDataset(records));
  const again=await request('/api/split/audit',{records});
  assert.deepEqual(await again.json(),auditDataset(records));
});
test('repair endpoint returns a post-repair audit and preserves record identity',async()=>{
  const records=demoDataset();const response=await request('/api/split/repair',{records});
  assert.equal(response.status,200);const result=await response.json();
  assert.deepEqual(result.records.map(r=>r.id).sort(),records.map(r=>r.id).sort());
  assert.equal(result.auditAfter.summary.records,records.length);
});
test('retry counterexamples can be replayed through the API',async()=>{
  const result=await (await request('/api/retry/explore',{options:{policy:'naive'}})).json();
  assert.equal(result.status,'counterexample');assert.ok(result.trace.length>0);
  const replay=await request('/api/retry/replay',{version:result.version,options:result.options,trace:result.trace});
  assert.equal(replay.status,200);
  const missing=await request('/api/retry/replay',{version:result.version,trace:result.trace});assert.equal(missing.status,400);
  const mismatch=await request('/api/retry/replay',{version:'999.0.0',options:result.options,trace:result.trace});assert.equal(mismatch.status,400);
});
test('validation failures become 400 and never silently fall back to a sample',async()=>{
  for (const body of [{records:[]},{records:[{id:'a',text:'hello',split:'unknown'}]},{records:demoDataset(),surprise:true}]) {
    const result=await request('/api/split/audit',body);assert.equal(result.status,400);assert.ok((await result.json()).error.message);
  }
  const result=await request('/api/retry/explore',{options:{policy:'fake'}});assert.equal(result.status,400);
});
test('unsupported media types and malformed JSON are rejected explicitly',async()=>{
  const media=await request('/api/split/audit',{}, {'content-type':'text/plain'});assert.equal(media.status,415);
  for (const body of ['{','null','[]','"text"']) {
    const response=await app.fetch(new Request('https://example.test/api/split/audit',{method:'POST',headers:{'content-type':'application/json'},body}));
    assert.equal(response.status,400);
  }
});
test('body limit is enforced for both declared length and actual streamed bytes',async()=>{
  const declared=await request('/api/split/audit',{}, {'content-length':String(MAX_BODY_BYTES+1)});assert.equal(declared.status,413);
  const streamed=await app.fetch(new Request('https://example.test/api/split/audit',{method:'POST',headers:{'content-type':'application/json'},body:' '.repeat(MAX_BODY_BYTES+1)}));
  assert.equal(streamed.status,413);
});
test('unknown routes and disallowed verbs cannot mutate or expose source paths',async()=>{
  const missing=await app.fetch(new Request('https://example.test/secret'));assert.equal(missing.status,404);
  const inherited=await app.fetch(new Request('https://example.test/__proto__'));assert.equal(inherited.status,404);
  const unknown=await request('/api/unknown',{});assert.equal(unknown.status,404);
  const method=await app.fetch(new Request('https://example.test/api/split/repair'));assert.equal(method.status,405);assert.equal(method.headers.get('allow'),'POST');
  const mutate=await app.fetch(new Request('https://example.test/',{method:'DELETE'}));assert.equal(mutate.status,405);
});
