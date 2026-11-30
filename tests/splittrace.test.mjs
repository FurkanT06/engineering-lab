import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import {
  VERSION, LIMITS, SPLITS, ValidationError,
  parseDataset, auditDataset, repairDataset, demoDataset, toCSV,
} from '../engines/splittrace.mjs';

const minimal = (id, text, split = 'train', extra = {}) => ({ id, text, split, ...extra });
const lexicalOnly = { groupByAuthor: false, groupByThread: false };
const exactOnly = { ...lexicalOnly, nearDuplicates: false };
const canonical = records => parseDataset(JSON.stringify(records), 'json');
const edgeKey = edge => JSON.stringify([[edge.a, edge.b].sort(), edge.type]);

test('CSV parses BOM, reordered headers, escaped quotes, commas, multiline text, and CRLF', () => {
  const csv = '\uFEFFsplit,id,text,locked,author\r\ntrain,a,"first, \"\"quoted\"\" line\r\nsecond line",TRUE, Ada \r\n\r\ntest,b,ordinary text,false,\r\n';
  const records = parseDataset(csv);
  assert.equal(records.length, 2);
  assert.equal(records[0].text, 'first, "quoted" line\r\nsecond line');
  assert.equal(records[0].locked, true);
  assert.equal(records[0].author, 'Ada');
  assert.equal(records[1].locked, false);
  assert.equal(records[1].thread, '');
});

test('CSV round-trip preserves exact text including CR/LF, quotes, Unicode, and formula-like text', () => {
  const records = [
    minimal('a', 'first\nsecond\rthird\r\nfourth, "quoted" 😃', 'validation', { label: 'uncertain', locked: true }),
    minimal('b', '=SUM(1,2)', 'test', { author: 'user/2', thread: 't:20' }),
  ];
  assert.deepEqual(parseDataset(toCSV(records)), canonical(records));
  assert.throws(() => toCSV([]), ValidationError);
});

test('JSON and JSONL accept valid record documents and explicit blank lines', () => {
  const records = [minimal('a', 'one'), minimal('b', 'two', 'test')];
  assert.deepEqual(parseDataset('\uFEFF' + JSON.stringify(records), 'JSON'), canonical(records));
  assert.deepEqual(parseDataset('\n' + records.map(JSON.stringify).join('\r\n') + '\n', 'jsonl'), canonical(records));
  assert.deepEqual(parseDataset(records.map(JSON.stringify).join('\n'), 'ndjson'), canonical(records));
});

test('malformed CSV is rejected instead of silently changing columns or truncating records', () => {
  for (const csv of [
    '',
    'id,text,text,split\na,x,y,train',
    'id,text,split,secret\na,x,train,hidden',
    'id,text\na,x',
    'id,text,split\na,"unterminated,train',
    'id,text,split\na,bare"quote,train',
    'id,text,split\na,"quoted"suffix,train',
    'id,text,split\na,x,train,extra',
    'id,text,split\na,x',
    'id,text,split,locked\na,x,train,1',
    'id,text,split\n,,',
  ]) assert.throws(() => parseDataset(csv), ValidationError, csv);
});

test('JSON errors identify format, and direct input rejects non-object records and bad fields', () => {
  assert.throws(() => parseDataset('not-json', 'json'), /valid JSON/);
  assert.throws(() => parseDataset('{"id":"a"}\nnot-json', 'jsonl'), /line 2/);
  assert.throws(() => parseDataset('{}', 'json'), /array/);
  assert.throws(() => parseDataset('x', 'xml'), /format/);
  assert.throws(() => parseDataset(42), ValidationError);
  for (const record of [
    null, [], 'record', 42,
    { text: 'x', split: 'train' },
    minimal('', 'x'), minimal('a b', 'x'), minimal('a\n', 'x'), minimal('<script>', 'x'),
    minimal('x'.repeat(129), 'x'), minimal(1, 'x'),
    minimal('a', ''), minimal('a', '\t\n '), minimal('a', 42),
    minimal('a', '\u0000'), minimal('a', '\ud800'),
    minimal('a', 'x', 'val'), minimal('a', 'x', 'TRAIN'),
    minimal('a', 'x', 'train', { locked: 'false' }),
    minimal('a', 'x', 'train', { locked: 0 }),
    minimal('a', 'x', 'train', { author: null }),
    minimal('a', 'x', 'train', { thread: 'bad\nthread' }),
    minimal('a', 'x', 'train', { label: 'x'.repeat(201) }),
    minimal('a', 'x', 'train', { extra: 'unexpected' }),
  ]) assert.throws(() => auditDataset([record]), ValidationError);
  assert.throws(() => auditDataset(new Array(1)), ValidationError);
  assert.throws(() => auditDataset([minimal('same', 'one'), minimal('same', 'two')]), /Duplicate/);
});

test('validation does not invoke accessors or accept prototype/symbol data', () => {
  let accessed = false;
  const accessor = { id: 'a', split: 'train', get text() { accessed = true; return 'x'; } };
  assert.throws(() => auditDataset([accessor]), ValidationError);
  assert.equal(accessed, false);
  const symbol = minimal('a', 'x');
  symbol[Symbol('private')] = 'secret';
  assert.throws(() => auditDataset([symbol]), ValidationError);
  assert.throws(() => parseDataset('[{"id":"a","text":"x","split":"train","__proto__":{}}]', 'json'), ValidationError);
  assert.throws(() => auditDataset([Object.assign(Object.create({ inherited: true }), minimal('a', 'x'))]), ValidationError);
  assert.equal(auditDataset([Object.assign(Object.create(null), minimal('a', 'x'))]).summary.records, 1);
});

test('record, per-text, normalized-text, aggregate-text, and import limits reject without truncation', () => {
  assert.throws(() => auditDataset(Array.from({ length: LIMITS.records + 1 }, (_, i) => minimal(`r${i}`, 'text'))), /record limit/);
  assert.throws(() => auditDataset([minimal('a', 'x'.repeat(LIMITS.textLength + 1))]), /text exceeds/);
  assert.throws(() => auditDataset([minimal('a', '\ufdfa'.repeat(1000))]), /normalized text/);
  const manyLong = Array.from({ length: 51 }, (_, i) => minimal(`r${i}`, 'x'.repeat(8000)));
  assert.throws(() => auditDataset(manyLong), /aggregate/);
  assert.throws(() => parseDataset(' '.repeat(LIMITS.inputLength + 1)), /Input exceeds/);
  const csv = 'id,text,split\n' + Array.from({ length: 501 }, (_, i) => `r${i},x,train`).join('\n');
  assert.throws(() => parseDataset(csv), /record limit/);
});

test('options reject malformed thresholds, booleans, ratio weights, and unknown keys', () => {
  for (const options of [
    null, [], { threshold: 0 }, { threshold: -1 }, { threshold: 1.01 }, { threshold: NaN },
    { threshold: Infinity }, { threshold: '0.72' }, { nearDuplicates: 'false' },
    { groupByAuthor: 0 }, { groupByThread: null }, { typo: true },
    { ratios: null }, { ratios: { train: 1 } },
    { ratios: { train: 0, validation: 0, test: 0 } },
    { ratios: { train: 1, validation: -1, test: 1 } },
    { ratios: { train: 1, validation: NaN, test: 1 } },
    { ratios: { train: 1, validation: 1, test: 1, other: 0 } },
  ]) assert.throws(() => auditDataset([], options), ValidationError);
  const config = auditDataset([minimal('a', 'x')], { ratios: { train: 70, validation: 15, test: 15 } }).config;
  assert.ok(Math.abs(config.ratios.train - 0.7) < 1e-12);
  const extreme = auditDataset([minimal('a', 'x')], { ratios: { train: Number.MAX_VALUE, validation: Number.MAX_VALUE, test: 0 } }).config;
  assert.deepEqual(extreme.ratios, { train: 0.5, validation: 0.5, test: 0 });
});

test('exact normalization handles Unicode compatibility, case, and whitespace while preserving source text', () => {
  const source = '  ＦＲＩＤＡＹ\tmeeting\nstarts at noon! ';
  const audit = auditDataset([minimal('b', source, 'test'), minimal('a', 'friday meeting starts at noon!')], exactOnly);
  assert.equal(audit.summary.exactPairs, 1);
  assert.equal(audit.summary.leakingRecords, 2);
  assert.equal(audit.records.find(record => record.id === 'b').text, source);
  assert.deepEqual(audit.edges, [{ a: 'a', b: 'b', type: 'exact' }]);
  assert.equal(auditDataset([minimal('a', 'Hello!'), minimal('b', 'hello?')], exactOnly).summary.exactPairs, 0);
});

test('near detection computes exact word-trigram set Jaccard and respects the threshold boundary', () => {
  const records = [minimal('a', 'alpha beta gamma delta epsilon'), minimal('b', 'alpha beta gamma delta zeta', 'test')];
  const audit = auditDataset(records, { ...lexicalOnly, threshold: 0.5 });
  assert.equal(audit.summary.nearPairs, 1);
  assert.equal(audit.edges[0].score, 0.5);
  assert.equal(auditDataset(records, { ...lexicalOnly, threshold: 0.500001 }).summary.nearPairs, 0);
  assert.equal(auditDataset(records, exactOnly).summary.nearPairs, 0);
  const short = auditDataset([minimal('a', 'red blue'), minimal('b', 'blue red', 'test')], { ...lexicalOnly, threshold: 1 });
  assert.equal(short.edges[0].score, 1);
});

test('empty word-token sets do not manufacture near duplicates; exact pairs are not double-counted', () => {
  const audit = auditDataset([minimal('a', '😃'), minimal('b', '😄', 'test'), minimal('c', '😃', 'validation')], lexicalOnly);
  assert.equal(audit.summary.exactPairs, 1);
  assert.equal(audit.summary.nearPairs, 0);
  assert.match(audit.warnings.join(' '), /no word tokens/);
  const duplicate = auditDataset([minimal('a', 'alpha beta gamma'), minimal('b', 'ALPHA BETA GAMMA', 'test')], lexicalOnly);
  assert.equal(duplicate.summary.exactPairs, 1);
  assert.equal(duplicate.summary.nearPairs, 0);
});

test('author/thread rules ignore blanks, remain case sensitive, and count distinct group pairs', () => {
  const records = [
    minimal('a', 'one', 'train', { author: ' Ada ', thread: 't1' }),
    minimal('b', 'two', 'test', { author: 'Ada', thread: 't1' }),
    minimal('c', 'three', 'validation', { author: 'ada' }),
    minimal('d', 'four'), minimal('e', 'five', 'test'),
  ];
  const audit = auditDataset(records, { nearDuplicates: false });
  assert.equal(audit.summary.groupPairs, 1);
  assert.deepEqual(audit.edges.map(edge => edge.type), ['author', 'thread']);
  assert.equal(audit.components.length, 4);
  assert.equal(auditDataset(records, exactOnly).summary.leakingComponents, 0);
});

test('connected components expose transitive leakage, including records without cross-split direct links', () => {
  const records = [
    minimal('a', 'first message', 'train', { author: 'same-author' }),
    minimal('b', 'second message', 'train', { author: 'same-author', thread: 'same-thread' }),
    minimal('c', 'third message', 'test', { thread: 'same-thread' }),
    minimal('d', 'independent sentence'),
  ];
  const audit = auditDataset(records, { nearDuplicates: false });
  assert.equal(audit.summary.components, 2);
  assert.equal(audit.summary.leakingComponents, 1);
  assert.equal(audit.summary.leakingRecords, 3);
  assert.deepEqual(audit.components[0].recordIds, ['a', 'b', 'c']);
  assert.deepEqual(audit.components[0].splitCounts, { train: 2, validation: 0, test: 1 });
});

test('mixed labels are reported but are neither hard constraints nor lock conflicts', () => {
  const records = [minimal('a', 'same', 'train', { label: 'vague' }), minimal('b', 'same', 'test', { label: 'not-vague' })];
  const result = repairDataset(records, exactOnly);
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.auditAfter.summary.leakingComponents, 0);
  assert.match(result.auditBefore.warnings.join(' '), /multiple nonempty labels/);
  assert.deepEqual(result.records.map(record => record.label), ['vague', 'not-vague']);
});

test('a single hard lock assigns the whole component, even when its split has a zero target ratio', () => {
  const records = [
    minimal('a', 'same', 'test', { locked: true }),
    minimal('b', 'same', 'train'),
    minimal('c', 'independent', 'validation'),
  ];
  const result = repairDataset(records, { ...exactOnly, ratios: { train: 1, validation: 0, test: 0 } });
  assert.equal(result.records.find(record => record.id === 'a').split, 'test');
  assert.equal(result.records.find(record => record.id === 'b').split, 'test');
  assert.equal(result.records.find(record => record.id === 'c').split, 'train');
  assert.equal(result.auditAfter.summary.leakingComponents, 0);
  assert.equal(result.actualRatios.test, 2 / 3);
  assert.match(result.changes.find(change => change.id === 'b').reason, /locked/);
});

test('conflicting locks preserve the entire component and provide a genuine multi-hop graph witness', () => {
  const records = [
    minimal('a', 'alpha alone', 'train', { author: 'bridge-author', locked: true }),
    minimal('b', 'beta alone', 'validation', { author: 'bridge-author', thread: 'bridge-thread' }),
    minimal('c', 'gamma alone', 'test', { thread: 'bridge-thread', locked: true }),
    minimal('d', 'separate duplicate', 'train', { locked: true }),
    minimal('e', 'separate duplicate', 'test'),
  ];
  const result = repairDataset(records, { nearDuplicates: false });
  assert.equal(result.summary.unresolvedComponents, 1);
  assert.equal(result.auditAfter.summary.leakingComponents, 1);
  assert.equal(result.records.find(record => record.id === 'e').split, 'train');
  for (const id of ['a', 'b', 'c']) {
    assert.deepEqual(result.records.find(record => record.id === id), canonical(records).find(record => record.id === id));
  }
  const conflict = result.conflicts[0];
  assert.deepEqual(conflict.lockedSplits, ['train', 'test']);
  assert.deepEqual(conflict.witness, [
    { a: 'a', b: 'b', type: 'author' },
    { a: 'b', b: 'c', type: 'thread' },
  ]);
  const actualEdges = new Set(result.auditBefore.edges.map(edgeKey));
  for (const edge of conflict.witness) assert.ok(actualEdges.has(edgeKey(edge)));
});

test('witness traversal can reverse stored edge orientation and remains shortest', () => {
  const records = [
    minimal('a', 'first', 'validation', { author: 'one', thread: 'two' }),
    minimal('b', 'second', 'train', { author: 'one', locked: true }),
    minimal('c', 'third', 'test', { thread: 'two', locked: true }),
    minimal('d', 'fourth', 'validation', { author: 'one', thread: 'three' }),
    minimal('e', 'fifth', 'validation', { author: 'three', thread: 'three' }),
  ];
  const witness = repairDataset(records, { nearDuplicates: false }).conflicts[0].witness;
  assert.equal(witness.length, 2);
  assert.equal(witness[0].a, 'b');
  assert.equal(witness[0].b, 'a');
  assert.equal(witness[1].b, 'c');
});

test('repair re-audits proposed records, preserves every other field, and reports every actual change', () => {
  const input = demoDataset();
  const result = repairDataset(input);
  assert.deepEqual(result.auditAfter, auditDataset(result.records, result.auditBefore.config));
  const original = new Map(input.map(record => [record.id, record]));
  const changes = new Map(result.changes.map(change => [change.id, change]));
  assert.equal(result.summary.changedRecords, result.changes.length);
  for (const record of result.records) {
    const before = original.get(record.id);
    assert.deepEqual({ ...record, split: before.split }, before);
    assert.equal(changes.has(record.id), record.split !== before.split);
    if (before.locked) assert.equal(record.split, before.split);
    if (changes.has(record.id)) {
      assert.equal(changes.get(record.id).from, before.split);
      assert.equal(changes.get(record.id).to, record.split);
    }
  }
});

test('audit and repair are deterministic under permutations and never mutate frozen input', () => {
  const input = demoDataset().map(Object.freeze);
  Object.freeze(input);
  const audit = auditDataset(input);
  const repair = repairDataset(input);
  for (const permutation of [
    [...input].reverse(),
    [...input.slice(9), ...input.slice(0, 9)],
    [...input.filter((_, i) => i % 2), ...input.filter((_, i) => !(i % 2))],
  ]) {
    assert.deepEqual(auditDataset(permutation), audit);
    assert.deepEqual(repairDataset(permutation), repair);
  }
  assert.match(audit.fingerprint, /^st1-[a-f0-9]{16}$/);
  assert.equal(audit.version, VERSION);
  assert.notEqual(auditDataset(input, { nearDuplicates: false }).fingerprint, audit.fingerprint);
  const changed = input.map(record => record.id === 'r01' ? { ...record, label: 'new' } : record);
  assert.notEqual(auditDataset(changed).fingerprint, audit.fingerprint);
});

test('singleton components can reach exact integer ratios; oversized components keep integrity over balance', () => {
  const singleton = Array.from({ length: 20 }, (_, i) => minimal(`r${i.toString().padStart(2, '0')}`, `unique ${i}`));
  assert.deepEqual(repairDataset(singleton, exactOnly).actualRatios, { train: 0.7, validation: 0.15, test: 0.15 });
  const oneGroup = singleton.map(record => ({ ...record, author: 'all' }));
  const result = repairDataset(oneGroup, { nearDuplicates: false });
  assert.equal(new Set(result.records.map(record => record.split)).size, 1);
  assert.equal(result.actualRatios.train, 1);
  assert.equal(result.auditAfter.summary.leakingComponents, 0);
});

test('canonical ratio configs and unchanged repaired outputs are stable when reused', () => {
  const input = demoDataset();
  for (let i = 1; i < 32; i += 1) {
    const options = { ratios: { train: i / 7, validation: (i * i % 31) + 0.05, test: 1 / (i + 1) } };
    const audit = auditDataset(input, options);
    assert.deepEqual(auditDataset(input, audit.config), audit);
  }
  const first = repairDataset(input);
  const again = repairDataset(first.records, first.auditAfter.config);
  assert.equal(again.changes.length, 0);
  assert.equal(again.auditAfter.fingerprint, first.auditAfter.fingerprint);
});

test('empty datasets cannot vacuously pass the leakage quality gate', () => {
  for (const operation of [
    () => parseDataset('[]', 'json'),
    () => parseDataset('\n\n', 'jsonl'),
    () => parseDataset('id,text,split\n', 'csv'),
    () => auditDataset([]),
    () => repairDataset([]),
    () => toCSV([]),
  ]) assert.throws(operation, error => error instanceof ValidationError && error.code === 'EMPTY_DATASET');
});

test('dense graphs fail at an explicit edge budget without returning a partial audit', () => {
  const dense = Array.from({ length: 130 }, (_, i) => minimal(`r${i}`, 'same duplicate text', i % 2 ? 'train' : 'test', { author: 'same-author', thread: 'same-thread' }));
  assert.throws(() => auditDataset(dense), error => error instanceof ValidationError && error.code === 'LIMIT_EXCEEDED' && /25,000-relationship/.test(error.message));
  assert.throws(() => repairDataset(dense), /No partial audit/);
  // 224 choose 2 = 24,976 edges: accepted immediately below the bound.
  const justBelow = Array.from({ length: 224 }, (_, i) => minimal(`r${i}`, 'same duplicate text'));
  assert.equal(auditDataset(justBelow, exactOnly).edges.length, 24976);
  assert.throws(() => auditDataset([...justBelow, minimal('extra', 'same duplicate text')], exactOnly), /relationship budget/);
});

test('synthetic demo fixture matches the API and intentionally includes both repairable and conflicting locks', async () => {
  const fixture = JSON.parse(await readFile(new URL('../fixtures/splittrace-demo.json', import.meta.url), 'utf8'));
  assert.deepEqual(canonical(fixture), demoDataset());
  const result = repairDataset(fixture);
  assert.equal(result.auditBefore.summary.records, 32);
  assert.ok(result.auditBefore.summary.exactPairs > 0);
  assert.ok(result.auditBefore.summary.nearPairs > 0);
  assert.ok(result.auditBefore.summary.groupPairs > 0);
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.auditAfter.summary.leakingComponents, 1);
  assert.ok(result.auditAfter.summary.leakingComponents < result.auditBefore.summary.leakingComponents);
  const fresh = demoDataset();
  fresh[0].text = 'mutated caller copy';
  assert.notEqual(demoDataset()[0].text, fresh[0].text);
});

test('seeded varied graphs preserve hard locks, component integrity, witness validity, and permutation invariance', () => {
  let seed = 0x31415926;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
  for (let trial = 0; trial < 24; trial += 1) {
    const input = Array.from({ length: 32 }, (_, i) => minimal(
      `r${i.toString().padStart(2, '0')}`,
      random() < 0.2 ? `duplicate token ${Math.floor(random() * 5)}` : `independent ${trial} item ${i}`,
      SPLITS[Math.floor(random() * 3)],
      {
        locked: random() < 0.18,
        author: random() < 0.35 ? `a${Math.floor(random() * 7)}` : '',
        thread: random() < 0.35 ? `t${Math.floor(random() * 7)}` : '',
      },
    ));
    const options = { nearDuplicates: false };
    const result = repairDataset(input, options);
    assert.deepEqual(result, repairDataset([...input].reverse(), options));
    const original = new Map(input.map(record => [record.id, record]));
    const final = new Map(result.records.map(record => [record.id, record]));
    for (const record of input.filter(record => record.locked)) assert.equal(final.get(record.id).split, record.split);
    const conflictIds = new Set(result.conflicts.map(conflict => conflict.componentId));
    for (const component of result.auditAfter.components) assert.equal(component.leaking, conflictIds.has(component.id));
    const edges = new Set(result.auditBefore.edges.map(edgeKey));
    for (const conflict of result.conflicts) {
      const witness = conflict.witness;
      assert.ok(witness.length >= 1);
      assert.ok(original.get(witness[0].a).locked);
      assert.ok(original.get(witness.at(-1).b).locked);
      assert.notEqual(original.get(witness[0].a).split, original.get(witness.at(-1).b).split);
      witness.forEach((edge, index) => {
        assert.ok(edges.has(edgeKey(edge)));
        if (index) assert.equal(witness[index - 1].b, edge.a);
      });
      for (const id of conflict.recordIds) assert.equal(final.get(id).split, original.get(id).split);
    }
  }
});
