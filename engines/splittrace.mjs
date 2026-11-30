/**
 * SplitTrace: dependency-free, deterministic dataset leakage auditing.
 * Runs unchanged in Node 22+, modern browsers, and module Workers.
 * See docs/splittrace.md for the deliberately limited leakage model.
 */

export const VERSION = 'splittrace/1.0.0';
export const SPLITS = Object.freeze(['train', 'validation', 'test']);
export const LIMITS = Object.freeze({
  records: 500,
  textLength: 8000,
  totalTextLength: 400000,
  inputLength: 8000000,
  edges: 25000,
  idLength: 128,
  metadataLength: 200,
});

const FIELDS = Object.freeze(['id', 'text', 'split', 'label', 'author', 'thread', 'locked']);
const FIELD_SET = new Set(FIELDS);
const OPTION_KEYS = new Set(['threshold', 'groupByAuthor', 'groupByThread', 'nearDuplicates', 'ratios']);
const EDGE_ORDER = Object.freeze({ exact: 0, near: 1, author: 2, thread: 3 });
const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;
const BAD_TEXT_CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/u;
const BAD_METADATA_CONTROL = /[\u0000-\u001F\u007F]/u;
const hasOwn = (value, key) => Object.prototype.hasOwnProperty.call(value, key);
const compare = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const counts = () => ({ train: 0, validation: 0, test: 0 });

export class ValidationError extends TypeError {
  constructor(message, code = 'INVALID_INPUT') {
    super(message);
    this.name = 'ValidationError';
    this.code = code;
  }
}

function invalid(message, code) {
  throw new ValidationError(message, code);
}

function plainObject(value, description) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    invalid(`${description} must be a plain object.`, 'INVALID_FIELD');
  }
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) {
    invalid(`${description} must be a plain object.`, 'INVALID_FIELD');
  }
  // Data imported from JSON cannot contain getters. Reject them in the direct
  // JavaScript API as well, so validation never executes a field getter.
  for (const key of Reflect.ownKeys(value)) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (typeof key !== 'string' || !descriptor || !hasOwn(descriptor, 'value')) {
      invalid(`${description} may contain only named data fields.`, 'INVALID_FIELD');
    }
  }
}

function wellFormed(text) {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      const next = text.charCodeAt(i + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return false;
      i += 1;
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      return false;
    }
  }
  return true;
}

function metadata(value, field, row) {
  if (typeof value !== 'string') {
    invalid(`Record ${row}: ${field} must be a string when supplied.`, 'INVALID_RECORD');
  }
  if (value.length > LIMITS.metadataLength || BAD_METADATA_CONTROL.test(value) || !wellFormed(value)) {
    invalid(`Record ${row}: ${field} must be at most ${LIMITS.metadataLength} characters without control characters.`, 'INVALID_RECORD');
  }
  return value.trim();
}

function validateRecords(input) {
  if (!Array.isArray(input)) invalid('Dataset must be an array of records.', 'INVALID_DATASET');
  if (input.length === 0) invalid('Dataset must contain at least one record; an empty dataset cannot pass a leakage audit.', 'EMPTY_DATASET');
  if (input.length > LIMITS.records) {
    invalid(`Dataset exceeds the ${LIMITS.records}-record limit. No records were truncated.`, 'LIMIT_EXCEEDED');
  }
  const ids = new Set();
  let totalText = 0;
  let totalNormalizedText = 0;
  return Array.from(input, (record, index) => {
    const row = index + 1;
    plainObject(record, `Record ${row}`);
    for (const key of Object.keys(record)) {
      if (!FIELD_SET.has(key)) invalid(`Record ${row}: unrecognized field ${key}.`, 'INVALID_RECORD');
    }
    for (const key of ['id', 'text', 'split']) {
      if (!hasOwn(record, key)) invalid(`Record ${row}: missing required field ${key}.`, 'INVALID_RECORD');
    }
    if (typeof record.id !== 'string' || !ID_PATTERN.test(record.id)) {
      invalid(`Record ${row}: id must be 1–${LIMITS.idLength} ASCII letters, digits, or . _ : / -, starting with a letter or digit.`, 'INVALID_RECORD');
    }
    if (ids.has(record.id)) invalid(`Duplicate record id: ${record.id}.`, 'DUPLICATE_ID');
    ids.add(record.id);
    if (typeof record.text !== 'string' || !record.text.trim()) {
      invalid(`Record ${row}: text must be a nonempty string.`, 'INVALID_RECORD');
    }
    if (record.text.length > LIMITS.textLength) {
      invalid(`Record ${row}: text exceeds ${LIMITS.textLength} characters. No text was truncated.`, 'LIMIT_EXCEEDED');
    }
    if (BAD_TEXT_CONTROL.test(record.text) || !wellFormed(record.text)) {
      invalid(`Record ${row}: text contains invalid Unicode or disallowed control characters.`, 'INVALID_RECORD');
    }
    totalText += record.text.length;
    const normalizedText = normalize(record.text);
    if (normalizedText.length > LIMITS.textLength) {
      invalid(`Record ${row}: normalized text exceeds ${LIMITS.textLength} characters. No text was truncated.`, 'LIMIT_EXCEEDED');
    }
    totalNormalizedText += normalizedText.length;
    if (totalText > LIMITS.totalTextLength || totalNormalizedText > LIMITS.totalTextLength) {
      invalid(`Dataset text exceeds the aggregate ${LIMITS.totalTextLength}-character limit. No text was truncated.`, 'LIMIT_EXCEEDED');
    }
    if (!SPLITS.includes(record.split)) {
      invalid(`Record ${row}: split must be train, validation, or test.`, 'INVALID_RECORD');
    }
    if (hasOwn(record, 'locked') && typeof record.locked !== 'boolean') {
      invalid(`Record ${row}: locked must be a boolean.`, 'INVALID_RECORD');
    }
    return {
      id: record.id,
      text: record.text,
      split: record.split,
      label: hasOwn(record, 'label') ? metadata(record.label, 'label', row) : '',
      author: hasOwn(record, 'author') ? metadata(record.author, 'author', row) : '',
      thread: hasOwn(record, 'thread') ? metadata(record.thread, 'thread', row) : '',
      locked: record.locked ?? false,
    };
  });
}

function validateConfig(options) {
  plainObject(options, 'Options');
  for (const key of Object.keys(options)) {
    if (!OPTION_KEYS.has(key)) invalid(`Unrecognized option: ${key}.`, 'INVALID_OPTIONS');
  }
  const threshold = hasOwn(options, 'threshold') ? options.threshold : 0.72;
  if (typeof threshold !== 'number' || !Number.isFinite(threshold) || threshold <= 0 || threshold > 1) {
    invalid('threshold must be a finite number greater than 0 and at most 1.', 'INVALID_OPTIONS');
  }
  const config = { threshold };
  for (const key of ['groupByAuthor', 'groupByThread', 'nearDuplicates']) {
    const value = hasOwn(options, key) ? options[key] : true;
    if (typeof value !== 'boolean') invalid(`${key} must be a boolean.`, 'INVALID_OPTIONS');
    config[key] = value;
  }
  const ratios = hasOwn(options, 'ratios') ? options.ratios : { train: 0.7, validation: 0.15, test: 0.15 };
  plainObject(ratios, 'ratios');
  if (Object.keys(ratios).length !== 3 || SPLITS.some(split => !hasOwn(ratios, split))) {
    invalid('ratios must contain exactly train, validation, and test.', 'INVALID_OPTIONS');
  }
  for (const split of SPLITS) {
    if (typeof ratios[split] !== 'number' || !Number.isFinite(ratios[split]) || ratios[split] < 0) {
      invalid(`ratios.${split} must be a finite nonnegative number.`, 'INVALID_OPTIONS');
    }
  }
  // Scaling by the maximum avoids overflow for valid large numeric weights.
  const scale = Math.max(...SPLITS.map(split => ratios[split]));
  if (scale === 0) invalid('At least one split ratio must be positive.', 'INVALID_OPTIONS');
  const directTotal = SPLITS.reduce((sum, split) => sum + ratios[split], 0);
  if (Math.abs(directTotal - 1) <= Number.EPSILON * 4) {
    // Re-auditing the returned canonical config must not drift a floating-point
    // ratio and therefore change the fingerprint for an unchanged dataset.
    config.ratios = Object.fromEntries(SPLITS.map(split => [split, ratios[split]]));
  } else {
    const total = SPLITS.reduce((sum, split) => sum + ratios[split] / scale, 0);
    config.ratios = Object.fromEntries(SPLITS.map(split => [split, (ratios[split] / scale) / total]));
  }
  return config;
}

function parseCSV(text) {
  const rows = [];
  let row = [];
  let field = '';
  let state = 'start';

  function endField() {
    row.push(field);
    if (row.length > FIELDS.length) invalid('CSV has more than seven fields in a row.', 'INVALID_CSV');
    field = '';
    state = 'start';
  }
  function endRow() {
    endField();
    // Only genuinely blank physical rows are ignored, not rows of empty cells.
    if (!(row.length === 1 && !row[0].trim())) rows.push(row);
    row = [];
    if (rows.length > LIMITS.records + 1) invalid(`CSV exceeds the ${LIMITS.records}-record limit.`, 'LIMIT_EXCEEDED');
  }
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (state === 'quoted') {
      if (char === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          state = 'afterQuote';
        }
      } else {
        field += char;
      }
      continue;
    }
    if (char === ',') {
      endField();
    } else if (char === '\n' || char === '\r') {
      endRow();
      if (char === '\r' && text[i + 1] === '\n') i += 1;
    } else if (char === '"' && state === 'start') {
      state = 'quoted';
    } else if (char === '"' || state === 'afterQuote') {
      invalid(`Malformed CSV quoting near character ${i + 1}.`, 'INVALID_CSV');
    } else {
      field += char;
      state = 'unquoted';
    }
  }
  if (state === 'quoted') invalid('CSV contains an unterminated quoted field.', 'INVALID_CSV');
  if (field.length || row.length || state !== 'start') endRow();
  if (!rows.length) invalid('CSV must contain a header row.', 'INVALID_CSV');
  const headers = rows.shift().map(header => header.trim());
  if (new Set(headers).size !== headers.length) invalid('CSV contains duplicate column headers.', 'INVALID_CSV');
  if (headers.some(header => !FIELD_SET.has(header))) {
    invalid('CSV accepts only id, text, split, label, author, thread, and locked columns.', 'INVALID_CSV');
  }
  if (['id', 'text', 'split'].some(key => !headers.includes(key))) {
    invalid('CSV requires id, text, and split headers.', 'INVALID_CSV');
  }
  return rows.map((values, index) => {
    if (values.length !== headers.length) {
      invalid(`CSV data row ${index + 1} has ${values.length} fields; expected ${headers.length}.`, 'INVALID_CSV');
    }
    const record = {};
    headers.forEach((header, column) => { record[header] = values[column]; });
    if (hasOwn(record, 'locked')) {
      const value = record.locked.trim().toLowerCase();
      if (!['', 'true', 'false'].includes(value)) {
        invalid(`CSV data row ${index + 1}: locked must be true, false, or blank.`, 'INVALID_CSV');
      }
      record.locked = value === 'true';
    }
    return record;
  });
}

/** Parse strict CSV, a JSON array, or one JSON object per nonblank JSONL line. */
export function parseDataset(text, format = 'csv') {
  if (typeof text !== 'string') invalid('Dataset input must be a string.', 'INVALID_INPUT');
  if (text.length > LIMITS.inputLength) invalid(`Input exceeds ${LIMITS.inputLength} characters.`, 'LIMIT_EXCEEDED');
  if (typeof format !== 'string') invalid('format must be csv, json, or jsonl.', 'INVALID_FORMAT');
  const kind = format.trim().toLowerCase();
  const source = text.replace(/^\uFEFF/u, '');
  let parsed;
  if (kind === 'csv') {
    parsed = parseCSV(source);
  } else if (kind === 'json') {
    try {
      parsed = JSON.parse(source);
    } catch {
      invalid('Input is not valid JSON. Expected an array of records.', 'INVALID_JSON');
    }
  } else if (kind === 'jsonl' || kind === 'ndjson') {
    parsed = [];
    for (const [index, line] of source.split(/\r\n|\n|\r/u).entries()) {
      if (!line.trim()) continue;
      if (parsed.length >= LIMITS.records) invalid(`JSONL exceeds the ${LIMITS.records}-record limit.`, 'LIMIT_EXCEEDED');
      try {
        parsed.push(JSON.parse(line));
      } catch {
        invalid(`JSONL line ${index + 1} is not valid JSON.`, 'INVALID_JSON');
      }
    }
  } else {
    invalid('format must be csv, json, or jsonl (ndjson is also accepted).', 'INVALID_FORMAT');
  }
  return validateRecords(parsed);
}

/** Exact, lossless text CSV exchange; output is not a spreadsheet formula sanitizer. */
export function toCSV(records) {
  const checked = validateRecords(records);
  const cell = value => /[",\r\n]/u.test(String(value))
    ? `"${String(value).replace(/"/gu, '""')}"`
    : String(value);
  return [FIELDS.join(','), ...checked.map(record => FIELDS.map(field => cell(record[field])).join(','))].join('\r\n') + '\r\n';
}

function normalize(text) {
  return text.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim();
}

function shingles(text) {
  const words = text.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
  const result = new Set();
  if (words.length < 3) {
    for (const word of words) result.add(`w:${word}`);
  } else {
    for (let i = 0; i + 2 < words.length; i += 1) result.add(`t:${words[i]}\u001F${words[i + 1]}\u001F${words[i + 2]}`);
  }
  return result;
}

function qualifyingJaccard(a, b, threshold) {
  if (!a.size || !b.size) return null;
  const small = a.size <= b.size ? a : b;
  const large = a.size <= b.size ? b : a;
  if (small.size / large.size < threshold) return null;
  let intersection = 0;
  let remaining = small.size;
  // This is an exact upper-bound rejection, not sampling or approximation.
  for (const feature of small) {
    if (large.has(feature)) intersection += 1;
    remaining -= 1;
    const possible = intersection + remaining;
    if (possible / (small.size + large.size - possible) < threshold) return null;
  }
  const score = intersection / (small.size + large.size - intersection);
  return score >= threshold ? score : null;
}

function fingerprint(records, config) {
  // Two 32-bit FNV-style passes are a reproducibility checksum, not security.
  const source = JSON.stringify({ version: VERSION, config, records });
  let left = 0x811c9dc5;
  let right = 0x9e3779b9;
  for (let i = 0; i < source.length; i += 1) {
    const code = source.charCodeAt(i);
    left = Math.imul(left ^ code, 0x01000193) >>> 0;
    right = Math.imul(right ^ code, 0x85ebca6b) >>> 0;
  }
  return `st1-${left.toString(16).padStart(8, '0')}${right.toString(16).padStart(8, '0')}`;
}

/** Audit all pairs and return the graph, its components, and explicit assumptions. */
export function auditDataset(input, options = {}) {
  const config = validateConfig(options);
  const records = validateRecords(input).sort((a, b) => compare(a.id, b.id));
  const normalized = records.map(record => normalize(record.text));
  const features = config.nearDuplicates ? normalized.map(shingles) : [];
  const parents = records.map((_, index) => index);
  function root(index) {
    let current = index;
    while (parents[current] !== current) {
      parents[current] = parents[parents[current]];
      current = parents[current];
    }
    return current;
  }
  function join(a, b) {
    const left = root(a);
    const right = root(b);
    if (left !== right) parents[Math.max(left, right)] = Math.min(left, right);
  }
  const edges = [];
  let exactPairs = 0;
  let nearPairs = 0;
  let groupPairs = 0;
  function link(i, j, type, score) {
    if (edges.length >= LIMITS.edges) {
      invalid(`Dataset exceeds the ${LIMITS.edges.toLocaleString('en-US')}-relationship budget. Reduce the dataset size or disable an inappropriate grouping rule. No partial audit or truncated graph was returned.`, 'LIMIT_EXCEEDED');
    }
    const edge = { a: records[i].id, b: records[j].id, type };
    if (score !== undefined) edge.score = score;
    edges.push(edge);
    join(i, j);
  }
  for (let i = 0; i < records.length; i += 1) {
    for (let j = i + 1; j < records.length; j += 1) {
      if (normalized[i] === normalized[j]) {
        exactPairs += 1;
        link(i, j, 'exact');
      } else if (config.nearDuplicates) {
        const score = qualifyingJaccard(features[i], features[j], config.threshold);
        if (score !== null) {
          nearPairs += 1;
          link(i, j, 'near', score);
        }
      }
      const sameAuthor = config.groupByAuthor && records[i].author !== '' && records[i].author === records[j].author;
      const sameThread = config.groupByThread && records[i].thread !== '' && records[i].thread === records[j].thread;
      if (sameAuthor) link(i, j, 'author');
      if (sameThread) link(i, j, 'thread');
      if (sameAuthor || sameThread) groupPairs += 1;
    }
  }
  const groups = new Map();
  records.forEach((record, index) => {
    const key = root(index);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(record);
  });
  let mixedLabelComponents = 0;
  const components = [...groups.values()].map(group => {
    const splitCounts = counts();
    const locked = new Set();
    const labels = new Set();
    for (const record of group) {
      splitCounts[record.split] += 1;
      if (record.locked) locked.add(record.split);
      if (record.label) labels.add(record.label);
    }
    if (labels.size > 1) mixedLabelComponents += 1;
    const lockedSplits = SPLITS.filter(split => locked.has(split));
    return {
      id: `c:${group[0].id}`,
      recordIds: group.map(record => record.id),
      splitCounts,
      leaking: SPLITS.filter(split => splitCounts[split] > 0).length > 1,
      lockedSplits,
      conflict: lockedSplits.length > 1,
    };
  }).sort((a, b) => compare(a.id, b.id));
  const leaking = components.filter(component => component.leaking);
  const conflicts = components.filter(component => component.conflict);
  const warnings = [
    'A clean audit means no overlaps under the enabled lexical and group rules; it does not prove the absence of all data leakage.',
    'Split ratios are a soft record-count objective. Labels are metadata; repairs do not perform label stratification.',
  ];
  if (config.nearDuplicates) {
    warnings.push('Near duplicates use word-trigram set Jaccard, with word sets for texts shorter than three words. This is lexical overlap, not semantic similarity.');
    if (features.some(set => set.size === 0)) warnings.push('Some texts contain no word tokens. They receive exact and group checks, but no near-duplicate comparison.');
  }
  if (config.groupByAuthor || config.groupByThread) {
    warnings.push('Enabled author/thread rules connect equal nonempty, case-sensitive identifiers. Large or unrelated groups may need review.');
  }
  if (mixedLabelComponents) warnings.push(`${mixedLabelComponents} connected component(s) contain multiple nonempty labels; review them without treating label differences as hard-lock conflicts.`);
  if (conflicts.length) warnings.push(`${conflicts.length} component(s) contain records locked to different splits. A repair cannot resolve these without changing a lock or a grouping assumption.`);
  return {
    version: VERSION,
    fingerprint: fingerprint(records, config),
    records,
    config,
    summary: {
      records: records.length,
      components: components.length,
      leakingComponents: leaking.length,
      leakingRecords: leaking.reduce((sum, component) => sum + component.recordIds.length, 0),
      exactPairs,
      nearPairs,
      groupPairs,
      conflicts: conflicts.length,
    },
    edges,
    components,
    warnings,
  };
}

function graphAdjacency(audit) {
  const adjacency = new Map(audit.records.map(record => [record.id, []]));
  for (const edge of audit.edges) {
    adjacency.get(edge.a).push({ next: edge.b, edge });
    adjacency.get(edge.b).push({ next: edge.a, edge });
  }
  for (const neighbors of adjacency.values()) {
    neighbors.sort((a, b) => compare(a.next, b.next) || EDGE_ORDER[a.edge.type] - EDGE_ORDER[b.edge.type]);
  }
  return adjacency;
}

function conflictWitness(component, byId, adjacency) {
  const start = component.recordIds.find(id => byId.get(id).locked);
  const startSplit = byId.get(start).split;
  const queue = [start];
  const previous = new Map([[start, null]]);
  let end;
  for (let index = 0; index < queue.length && end === undefined; index += 1) {
    const current = queue[index];
    for (const { next, edge } of adjacency.get(current)) {
      if (previous.has(next)) continue;
      previous.set(next, { id: current, edge });
      const record = byId.get(next);
      if (record.locked && record.split !== startSplit) {
        end = next;
        break;
      }
      queue.push(next);
    }
  }
  if (end === undefined) throw new Error('Internal invariant failed: conflicting locks have no graph path.');
  const path = [];
  for (let current = end; current !== start;) {
    const step = previous.get(current);
    path.push({ ...step.edge, a: step.id, b: current });
    current = step.id;
  }
  return path.reverse();
}

/**
 * Move feasible connected components intact, respecting every hard lock.
 * Conflicting components remain wholly unchanged and are explicitly returned.
 * Assignment is a deterministic largest-first heuristic, not an optimizer.
 */
export function repairDataset(input, options = {}) {
  const auditBefore = auditDataset(input, options);
  const byId = new Map(auditBefore.records.map(record => [record.id, record]));
  const adjacency = graphAdjacency(auditBefore);
  const assigned = new Map();
  const componentByRecord = new Map();
  const allocated = counts();
  const conflicts = [];
  const free = [];
  for (const component of auditBefore.components) {
    for (const id of component.recordIds) componentByRecord.set(id, component);
    if (component.conflict) {
      conflicts.push({
        componentId: component.id,
        recordIds: [...component.recordIds],
        lockedSplits: [...component.lockedSplits],
        witness: conflictWitness(component, byId, adjacency),
      });
      // Preserve all records here, including unlocked ones: no cosmetic partial
      // change can make an intrinsically inconsistent component leakage-free.
      for (const split of SPLITS) allocated[split] += component.splitCounts[split];
    } else if (component.lockedSplits.length) {
      const split = component.lockedSplits[0];
      assigned.set(component.id, split);
      allocated[split] += component.recordIds.length;
    } else {
      free.push(component);
    }
  }
  const targetRatios = { ...auditBefore.config.ratios };
  const targets = Object.fromEntries(SPLITS.map(split => [split, auditBefore.records.length * targetRatios[split]]));
  free.sort((a, b) => b.recordIds.length - a.recordIds.length || compare(a.id, b.id));
  for (const component of free) {
    const size = component.recordIds.length;
    let best;
    for (const split of SPLITS) {
      if (targetRatios[split] === 0) continue;
      const error = SPLITS.reduce((sum, candidate) => {
        const difference = allocated[candidate] + (candidate === split ? size : 0) - targets[candidate];
        return sum + difference * difference;
      }, 0);
      const moved = size - component.splitCounts[split];
      if (!best || error < best.error - 1e-9 || (Math.abs(error - best.error) <= 1e-9 && moved < best.moved)) {
        best = { split, error, moved };
      }
    }
    assigned.set(component.id, best.split);
    allocated[best.split] += size;
  }
  const changes = [];
  const records = auditBefore.records.map(record => {
    const component = componentByRecord.get(record.id);
    const split = assigned.get(component.id) ?? record.split;
    if (record.locked && split !== record.split) throw new Error('Internal invariant failed: repair moved a locked record.');
    if (split !== record.split) {
      changes.push({
        id: record.id,
        from: record.split,
        to: split,
        componentId: component.id,
        reason: component.lockedSplits.length
          ? `Kept this connected component with its record(s) locked to ${split}.`
          : `Assigned this whole connected component to ${split} using the record-count ratio heuristic.`,
      });
    }
    return { ...record, split };
  });
  // Always run a fresh audit. The proposed result is never declared successful
  // merely because the assignment code completed.
  const auditAfter = auditDataset(records, auditBefore.config);
  const conflictIds = new Set(conflicts.map(conflict => conflict.componentId));
  for (const component of auditAfter.components) {
    if (component.leaking !== conflictIds.has(component.id)) {
      throw new Error('Internal invariant failed: repaired component state is inconsistent.');
    }
  }
  if (auditAfter.summary.leakingComponents !== conflicts.length) {
    throw new Error('Internal invariant failed: unresolved component count changed unexpectedly.');
  }
  const actualCounts = counts();
  for (const record of records) actualCounts[record.split] += 1;
  const actualRatios = Object.fromEntries(SPLITS.map(split => [split, records.length ? actualCounts[split] / records.length : 0]));
  return {
    auditBefore,
    auditAfter,
    records,
    changes,
    conflicts,
    summary: { changedRecords: changes.length, unresolvedComponents: auditAfter.summary.leakingComponents },
    targetRatios,
    actualRatios,
  };
}

const DEMO = [
  { id: 'r01', text: 'I will explain what happened when the time is right.', split: 'train', label: 'vague_candidate', author: 'ava', thread: 't01' },
  { id: 'r02', text: '  I WILL explain what happened when the time is right.  ', split: 'test', label: 'vague_candidate', author: 'ben', thread: 't02' },
  { id: 'r03', text: 'I will explain what happened when the time is right tomorrow.', split: 'validation', label: 'vague_candidate', author: 'cara', thread: 't03' },
  { id: 'r04', text: 'Our cabin booking includes breakfast and a kayak rental.', split: 'train', label: 'not_vague', author: 'cara', thread: 'cabin-plan' },
  { id: 'r05', text: 'We leave for the lake at noon on Saturday.', split: 'test', label: 'not_vague', author: 'dev', thread: 'cabin-plan' },
  { id: 'r06', text: 'The workshop begins at 09:00 on Friday in Room 12.', split: 'train', label: 'not_vague', author: 'erin', thread: 't06', locked: true },
  { id: 'r07', text: 'THE WORKSHOP begins at 09:00 on Friday in Room 12.', split: 'test', label: 'not_vague', author: 'fred', thread: 't07' },
  { id: 'r08', text: 'Bring a laptop with the sample repository downloaded.', split: 'validation', label: 'not_vague', author: 'fred', thread: 't08' },
  { id: 'r09', text: 'A small green robot sorted six boxes before lunch.', split: 'train', label: 'not_vague', author: 'robot-keeper', thread: 't09', locked: true },
  { id: 'r10', text: 'There is something about that conversation I cannot share yet.', split: 'validation', label: 'vague_candidate', author: 'robot-keeper', thread: 'locked-bridge' },
  { id: 'r11', text: 'The interview is scheduled for Tuesday at 14:00.', split: 'test', label: 'not_vague', author: 'gia', thread: 'locked-bridge', locked: true },
  { id: 'r12', text: 'Our team shipped version 2.4 with export support today.', split: 'test', label: 'not_vague', author: 'hana', thread: 't12', locked: true },
  { id: 'r13', text: 'Some people really showed who they are this week.', split: 'train', label: 'vague_candidate', author: 'ian', thread: 't13' },
  { id: 'r14', text: 'I watered the balcony tomatoes twice during the heatwave.', split: 'train', label: 'not_vague', author: 'jules', thread: 't14' },
  { id: 'r15', text: 'You will understand why I disappeared eventually.', split: 'test', label: 'vague_candidate', author: 'jules', thread: 't15' },
  { id: 'r16', text: 'The museum closes at five on public holidays.', split: 'train', label: 'not_vague', author: 'kai', thread: 't16' },
  { id: 'r17', text: 'A few changes are coming, and that is all I can say.', split: 'validation', label: 'vague_candidate', author: 'lee', thread: 't17' },
  { id: 'r18', text: 'That explains a lot.', split: 'train', label: 'uncertain', author: 'mo', thread: 't18' },
  { id: 'r19', text: 'That explains a lot.', split: 'test', label: 'vague_candidate', author: 'noor', thread: 't19' },
  { id: 'r20', text: 'Nadia won the university chess final in forty moves.', split: 'train', label: 'not_vague', author: 'oli', thread: 't20' },
  { id: 'r21', text: 'Funny how silence can answer the biggest questions.', split: 'validation', label: 'vague_candidate', author: 'pia', thread: 't21' },
  { id: 'r22', text: 'The new library branch opens on May 12 at 10:00.', split: 'test', label: 'not_vague', author: 'quinn', thread: 't22' },
  { id: 'r23', text: 'There are reasons I stopped replying, but never mind.', split: 'train', label: 'vague_candidate', author: 'rae', thread: 't23' },
  { id: 'r24', text: 'The blue bicycle needs a replacement rear brake cable.', split: 'train', label: 'not_vague', author: 'sam', thread: 't24' },
  { id: 'r25', text: 'Nobody is ready for what happens next.', split: 'test', label: 'vague_candidate', author: 'toni', thread: 't25' },
  { id: 'r26', text: 'I submitted my robotics assignment through the course portal.', split: 'train', label: 'not_vague', author: 'uma', thread: 't26' },
  { id: 'r27', text: 'Maybe one day the entire story will make sense.', split: 'validation', label: 'vague_candidate', author: 'vic', thread: 't27' },
  { id: 'r28', text: 'The bakery sells walnut bread every Wednesday morning.', split: 'train', label: 'not_vague', author: 'will', thread: 't28' },
  { id: 'r29', text: 'The next chapter is closer than you think.', split: 'train', label: 'vague_candidate', author: 'xiu', thread: 't29' },
  { id: 'r30', text: 'We measured a median request latency of 42 milliseconds locally.', split: 'train', label: 'not_vague', author: 'yara', thread: 't30' },
  { id: 'r31', text: 'You know exactly what this means.', split: 'test', label: 'uncertain', author: 'zed', thread: 't31' },
  { id: 'r32', text: 'The train to Brighton departs from platform seven.', split: 'train', label: 'not_vague', author: 'ada', thread: 't32' },
];

/** Fresh synthetic examples, not collected social-media records or results. */
export function demoDataset() {
  return validateRecords(DEMO);
}
