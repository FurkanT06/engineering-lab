import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, symlink, link } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { demoDataset } from '../engines/splittrace.mjs';
const cli=resolve('cli/lab.mjs');
const run=(...args)=>spawnSync(process.execPath,[cli,...args],{encoding:'utf8'});

test('CLI has useful help and rejects unknown flags and commands',()=>{
  assert.equal(run('--help').status,0);assert.match(run('--help').stdout,/Usage:/);
  assert.equal(run('unknown').status,1);assert.equal(run('retry','explore','--mystery','x').status,1);
  assert.equal(run('retry','explore','--max-depth','2.5').status,1);
});
test('CLI reads real files, produces audit/repair artifacts, and uses quality-gate exits',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'engineering-lab-'));
  try {
    const input=join(dir,'input with spaces.json');const report=join(dir,'report.json');const csv=join(dir,'manifest.csv');
    await writeFile(input,JSON.stringify(demoDataset()));
    const audit=run('split','audit',input,'--fail-on-leak','--output',report);assert.equal(audit.status,2,audit.stderr);
    assert.ok(JSON.parse(await readFile(report,'utf8')).summary.leakingComponents>0);
    const repair=run('split','repair',input,'--output',report,'--csv',csv);assert.equal(repair.status,0,repair.stderr);
    assert.ok((await readFile(csv,'utf8')).includes('split'));
    const overwrite=run('split','repair',input,'--output',input);assert.equal(overwrite.status,1);
    const soft=join(dir,'symlink.json');await symlink(input,soft);
    const hard=join(dir,'hardlink.json');await link(input,hard);
    for(const alias of [soft,hard]) assert.equal(run('split','audit',input,'--output',alias).status,1);
    assert.deepEqual(JSON.parse(await readFile(input,'utf8')),demoDataset());
  } finally {await rm(dir,{recursive:true,force:true});}
});
test('CLI trace exports round-trip and gate violations separately from execution errors',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'engineering-lab-replay-'));
  try {
    const report=join(dir,'trace.json');
    const explore=run('retry','explore','--policy','naive','--output',report,'--fail-on-violation');assert.equal(explore.status,2,explore.stderr);
    const replay=run('retry','replay',report);assert.equal(replay.status,0,replay.stderr);assert.ok(JSON.parse(replay.stdout));
    const changed=JSON.parse(await readFile(report,'utf8'));changed.version='999.0.0';await writeFile(report,JSON.stringify(changed));
    assert.equal(run('retry','replay',report).status,1);
    assert.equal(run('retry','explore','--policy','provider-key','--fail-on-violation').status,0);
    assert.equal(run('retry','explore','--policy','provider-key','--max-states','1','--fail-on-violation').status,3);
  } finally {await rm(dir,{recursive:true,force:true});}
});
