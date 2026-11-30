import { performance } from 'node:perf_hooks';
import { cpus, platform, arch } from 'node:os';
import { writeFile } from 'node:fs/promises';
import { auditDataset, repairDataset, demoDataset } from '../engines/splittrace.mjs';
import { exploreWorkflow } from '../engines/retryscope.mjs';

function median(values) { const sorted = [...values].sort((a,b) => a-b); return sorted[Math.floor(sorted.length/2)]; }
function measure(fn) {
  fn();
  const times = [];
  let result;
  for (let i=0; i<5; i++) { const start = performance.now(); result = fn(); times.push(performance.now()-start); }
  return { medianMs: Number(median(times).toFixed(3)), minMs: Number(Math.min(...times).toFixed(3)), maxMs: Number(Math.max(...times).toFixed(3)), samples: 5, result };
}
function syntheticPairs(count) {
  const split = ['train','validation','test'];
  const records = [];
  let seed = 0x51a7;
  const token = () => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return `t${seed.toString(36)}`; };
  for (let i=0;i<count;i+=2) {
    const text = Array.from({length:16},token).join(' ');
    for (let j=i;j<Math.min(count,i+2);j++) records.push({id:`r${String(j).padStart(4,'0')}`,text,split:split[j%3],label:j%4<2?'A':'B'});
  }
  return records;
}
const results = [];
for (const [name, records] of [['synthetic-demo',demoDataset()],['synthetic-500-pairs',syntheticPairs(500)]]) {
  for (const [operation,fn] of [['audit',auditDataset],['repair',repairDataset]]) {
    const {result,...timing} = measure(()=>fn(records));
    results.push({project:'SplitTrace',name,operation,inputRecords:records.length,...timing,summary:result.summary,after:result.auditAfter?.summary});
  }
}
for (const policy of ['naive','local-key','provider-key']) {
  const {result,...timing} = measure(()=>exploreWorkflow({policy,requests:2,maxDepth:14,maxStates:12000,maxCrashes:1}));
  results.push({project:'RetryScope',policy,...timing,status:result.status,summary:result.summary,proofScope:result.proofScope,frontierRemaining:result.frontierRemaining});
}
const report = {
  measuredAt:new Date().toISOString(),
  environment:{node:process.version,platform:platform(),architecture:arch(),cpu:cpus()[0]?.model ?? 'unknown'},
  methodology:'One warmup, five sequential in-process samples per case; median/min/max wall-clock duration. Synthetic data only. No network latency, throughput, production reliability, model accuracy, or hiring outcome is measured. Run times depend on hardware and load.',
  syntheticGenerator:{seed:'0x51a7',records:500,duplicatePairs:250,tokensPerText:16,splitAssignment:'index mod 3'},
  results
};
const output = JSON.stringify(report,null,2)+'\n';
const args = process.argv.slice(2);
if (args.length) {
  if(args.length!==2||args[0]!=='--output') throw new TypeError('Use --output path.json.');
  await writeFile(args[1],output);
} else process.stdout.write(output);
