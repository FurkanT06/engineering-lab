#!/usr/bin/env node
import { readFile, writeFile, lstat, stat, realpath, rename, unlink } from 'node:fs/promises';
import { extname, resolve, dirname, basename, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { parseDataset, auditDataset, repairDataset, toCSV, demoDataset } from '../engines/splittrace.mjs';
import { exploreWorkflow, replayTrace, VERSION as RETRY_VERSION } from '../engines/retryscope.mjs';

const HELP = `Engineering Lab 1.0.0 — Node.js 22+

Usage:
  node cli/lab.mjs split audit <file.csv|json|jsonl> [--config options.json] [--output report.json] [--fail-on-leak]
  node cli/lab.mjs split repair <file> [--config options.json] [--output report.json] [--csv manifest.csv] [--fail-on-leak]
  node cli/lab.mjs split demo [--output dataset.json]
  node cli/lab.mjs retry explore [--policy naive|local-key|provider-key] [--requests 2] [--max-depth 14] [--max-states 12000] [--max-crashes 1] [--output report.json] [--fail-on-violation]
  node cli/lab.mjs retry replay <report.json> [--output replay.json]

Output is JSON on stdout unless --output is supplied. --csv writes repaired records.
No inputs are uploaded. File writes are explicit. Paths may contain spaces.
Exit: 0 completed; 1 invalid input/I/O; 2 requested quality gate failed;
      3 retry exploration inconclusive with --fail-on-violation.
All demonstration data is synthetic. Bounded-safe describes the model and declared bounds only.
`;

async function identity(path, output = false) {
  const absolute = resolve(path);
  let info;
  try {
    const linkInfo = await lstat(absolute);
    if (output && (linkInfo.isSymbolicLink() || !linkInfo.isFile() || linkInfo.nlink > 1)) throw new TypeError('Output destinations must be regular files without symbolic or hard links.');
    info = await stat(absolute);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  let canonical;
  try { canonical = await realpath(absolute); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    canonical = join(await realpath(dirname(absolute)), basename(absolute));
  }
  return { canonical, inode: info ? `${info.dev}:${info.ino}` : null };
}

async function checkDestinations(inputPaths, outputPaths) {
  const identities = await Promise.all(inputPaths.map(path => identity(path)));
  for (const path of outputPaths) {
    const candidate = await identity(path, true);
    if (identities.some(item => item.canonical === candidate.canonical || (item.inode !== null && item.inode === candidate.inode))) {
      throw new TypeError('Output destinations must differ from the input, configuration, and each other, including filesystem aliases.');
    }
    identities.push(candidate);
  }
}

async function atomicWrite(path, contents) {
  const target = resolve(path);
  const temporary = join(dirname(target), `.${basename(target)}.${randomUUID()}.tmp`);
  try {
    await writeFile(temporary, contents, { flag: 'wx', mode: 0o600 });
    await rename(temporary, target);
  } finally { await unlink(temporary).catch(error => { if (error.code !== 'ENOENT') throw error; }); }
}

async function main(argv) {
  if (!argv.length || argv.includes('--help') || argv[0] === 'help') { process.stdout.write(HELP); return; }
  if (argv[0] === '--version') { console.log('1.0.0'); return; }
  const [domain, action, ...args] = argv;
  const valued = new Set(['--config', '--output', '--csv', '--policy', '--requests', '--max-depth', '--max-states', '--max-crashes']);
  const flags = new Set(['--fail-on-leak', '--fail-on-violation']);
  const options = {};
  const positional = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (flags.has(arg)) {
      if (arg in options) throw new TypeError(`Duplicate option: ${arg}`);
      options[arg] = true;
    } else if (valued.has(arg)) {
      if (arg in options || !args[i + 1] || args[i + 1].startsWith('--')) throw new TypeError(`Provide one value for ${arg}.`);
      options[arg] = args[++i];
    } else if (arg.startsWith('--')) throw new TypeError(`Unknown option: ${arg}`);
    else positional.push(arg);
  }
  const allowedByRoute = {
    'split:audit': ['--config', '--output', '--fail-on-leak'],
    'split:repair': ['--config', '--output', '--csv', '--fail-on-leak'],
    'split:demo': ['--output'],
    'retry:explore': ['--policy', '--requests', '--max-depth', '--max-states', '--max-crashes', '--output', '--fail-on-violation'],
    'retry:replay': ['--output']
  };
  const allowed = allowedByRoute[`${domain}:${action}`];
  if (!allowed) throw new TypeError('Unknown command. Run with --help for usage.');
  for (const key of Object.keys(options)) if (!allowed.includes(key)) throw new TypeError(`${key} is not supported for ${domain} ${action}.`);
  const needsFile = (domain === 'split' && ['audit', 'repair'].includes(action)) || (domain === 'retry' && action === 'replay');
  if (positional.length !== (needsFile ? 1 : 0)) throw new TypeError(needsFile ? 'Provide exactly one input file.' : 'This command does not take an input file.');
  const destinations = [options['--output'], options['--csv']].filter(Boolean);
  await checkDestinations([...(needsFile ? [positional[0]] : []), ...(options['--config'] ? [options['--config']] : [])], destinations);
  let result;
  if (domain === 'split') {
    if (action === 'demo') result = demoDataset();
    else {
      const path = positional[0];
      const format = ({ '.csv': 'csv', '.json': 'json', '.jsonl': 'jsonl', '.ndjson': 'jsonl' })[extname(path).toLowerCase()];
      if (!format) throw new TypeError('Use a .csv, .json, .jsonl, or .ndjson input file.');
      const records = parseDataset(await readFile(path, 'utf8'), format);
      const config = options['--config'] ? JSON.parse(await readFile(options['--config'], 'utf8')) : {};
      result = action === 'audit' ? auditDataset(records, config) : repairDataset(records, config);
      if (options['--csv']) await atomicWrite(options['--csv'], toCSV(result.records));
      const audit = action === 'repair' ? result.auditAfter : result;
      if (options['--fail-on-leak'] && audit.summary.leakingComponents > 0) process.exitCode = 2;
    }
  } else if (action === 'explore') {
    const config = {};
    if (options['--policy']) config.policy = options['--policy'];
    for (const [flag, key] of [['--requests', 'requests'], ['--max-depth', 'maxDepth'], ['--max-states', 'maxStates'], ['--max-crashes', 'maxCrashes']]) {
      if (options[flag] !== undefined) {
        if (!/^\d+$/.test(options[flag])) throw new TypeError(`${flag} must be a non-negative integer.`);
        config[key] = Number(options[flag]);
      }
    }
    result = exploreWorkflow(config);
    if (options['--fail-on-violation']) process.exitCode = result.status === 'counterexample' ? 2 : result.status === 'inconclusive' ? 3 : 0;
  } else {
    const original = JSON.parse(await readFile(positional[0], 'utf8'));
    if (!original || !Array.isArray(original.trace) || !original.options) throw new TypeError('Replay expects an exported exploration report with trace and options.');
    if (original.version !== RETRY_VERSION) throw new TypeError(`Replay requires RetryScope version ${RETRY_VERSION}; received ${String(original.version)}.`);
    result = replayTrace(original.trace, original.options);
  }
  const output = JSON.stringify(result, null, 2) + '\n';
  if (options['--output']) await atomicWrite(options['--output'], output);
  else process.stdout.write(output);
}

main(process.argv.slice(2)).catch(error => {
  process.stderr.write(`Engineering Lab: ${error.message}\n`);
  process.exitCode = 1;
});
