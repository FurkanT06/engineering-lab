import { demoDataset, toCSV } from '/engines/splittrace.mjs';
import { policies, demoScenarios } from '/engines/retryscope.mjs';

const $ = (id) => document.getElementById(id);
const fmt = new Intl.NumberFormat('en-US');
const number = (value) => Number.isFinite(value) ? fmt.format(value) : '—';
const counted = (value, singular, plural = `${singular}s`) => `${number(value)} ${value === 1 ? singular : plural}`;
const splitNames = ['train', 'validation', 'test'];
const splitState = { revision: 0, stale: false, busy: false, audit: null, repair: null, view: 'before', selected: null, filter: 'all', search: '', synthetic: true, task: null };
const retryState = { revision: 0, stale: false, busy: false, result: null, comparison: null, index: 0, playing: null, task: null };
let requestId = 0;
let toastTimer;

function node(tag, className, text) {
  const item = document.createElement(tag);
  if (className) item.className = className;
  if (text !== undefined && text !== null) item.textContent = String(text);
  return item;
}
function text(id, value) { $(id).textContent = value == null ? '' : String(value); }
function show(id, visible = true) { $(id).hidden = !visible; }
function badge(label, style = '') { return node('span', `pill ${style}`, label); }
function errorMessage(error) { return error?.message || 'The operation could not be completed.'; }
function notify(message) {
  clearTimeout(toastTimer);
  text('toast', message); show('toast');
  toastTimer = setTimeout(() => show('toast', false), 4000);
}
function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort().map((key) => [key, stableValue(value[key])]));
  return value;
}
function download(value, filename, type = 'application/json') {
  const contents = type === 'application/json' ? `${JSON.stringify(stableValue(value), null, 2)}\n` : value;
  const url = URL.createObjectURL(new Blob([contents], { type: `${type};charset=utf-8` }));
  const link = node('a'); link.href = url; link.download = filename;
  document.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  notify(`Prepared ${filename}`);
}
function operation(kind, payload) {
  const id = ++requestId;
  const worker = new Worker(new URL('./compute-worker.mjs', import.meta.url), { type: 'module' });
  let rejectTask;
  let complete = false;
  const promise = new Promise((resolve, reject) => {
    rejectTask = reject;
    worker.addEventListener('message', ({ data }) => {
      if (data.id !== id || complete) return;
      complete = true; worker.terminate();
      if (data.error) { const err = new Error(data.error.message); err.name = data.error.name; err.code = data.error.code; reject(err); }
      else resolve(data.result);
    });
    worker.addEventListener('error', () => {
      if (complete) return;
      complete = true; worker.terminate();
      reject(new Error('The analysis worker could not start. Reload the page or check that the engine files are available.'));
    });
    worker.postMessage({ id, kind, payload });
  });
  return { id, promise, cancel() { if (!complete) { complete = true; worker.terminate(); const err = new Error('Analysis canceled.'); err.name = 'AbortError'; rejectTask(err); } } };
}

function splitConfig() {
  const ratios = Object.fromEntries(splitNames.map((name) => [name, Number($(`ratio-${name}`).value)]));
  if (splitNames.some((name) => $(`ratio-${name}`).value.trim() === '' || !Number.isFinite(ratios[name]) || ratios[name] < 0 || ratios[name] > 100)) throw new Error('Enter a percentage from 0 to 100 for every repair split.');
  const total = Object.values(ratios).reduce((sum, n) => sum + n, 0);
  if (Math.abs(total - 100) > 0.000001) throw new Error(`Repair percentages total ${total}%. Adjust them to 100%.`);
  return { threshold: Number($('similarity-threshold').value), groupByAuthor: $('group-author').checked, groupByThread: $('group-thread').checked, nearDuplicates: $('near-duplicates').checked, ratios: Object.fromEntries(splitNames.map((name) => [name, ratios[name] / 100])) };
}
function retryConfig() {
  const checked = document.querySelector('input[name="retry-policy"]:checked');
  const values = { policy: checked?.value || 'naive', requests: Number($('retry-requests').value), maxDepth: Number($('retry-depth').value), maxStates: Number($('retry-states').value), maxCrashes: Number($('retry-crashes').value) };
  const specs = [['retry-requests', 'Duplicate deliveries', 1, 4], ['retry-depth', 'Maximum depth', 0, 40], ['retry-states', 'State limit', 1, 20000], ['retry-crashes', 'Crash budget', 0, 3]];
  for (const [id, label, min, max] of specs) {
    const value = Number($(id).value);
    if ($(id).value.trim() === '' || !Number.isSafeInteger(value) || value < min || value > max) throw new Error(`${label} must be a whole number from ${min} to ${fmt.format(max)}.`);
  }
  return values;
}
function saveSettings() {
  try { localStorage.setItem('engineering-lab.settings.v1', JSON.stringify({ split: splitConfig(), retry: retryConfig() })); } catch { /* Invalid partial edits and disabled storage are safe to ignore. */ }
}
function applyRetryOptions(options = {}) {
  const policy = policies.find((p) => p.id === options.policy);
  if (policy) document.querySelector(`input[name="retry-policy"][value="${policy.id}"]`).checked = true;
  for (const [key, id] of Object.entries({ requests: 'retry-requests', maxDepth: 'retry-depth', maxStates: 'retry-states', maxCrashes: 'retry-crashes' })) if (Number.isFinite(options[key])) $(id).value = options[key];
}
function restoreSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('engineering-lab.settings.v1') || 'null');
    if (!saved || typeof saved !== 'object') return;
    const cfg = saved.split;
    if (cfg && typeof cfg === 'object') {
      if (Number.isFinite(cfg.threshold) && cfg.threshold >= .1 && cfg.threshold <= 1) $('similarity-threshold').value = cfg.threshold;
      for (const [name, id] of Object.entries({ nearDuplicates: 'near-duplicates', groupByAuthor: 'group-author', groupByThread: 'group-thread' })) if (typeof cfg[name] === 'boolean') $(id).checked = cfg[name];
      if (cfg.ratios && splitNames.every((name) => Number.isFinite(cfg.ratios[name]))) for (const name of splitNames) $(`ratio-${name}`).value = Number((cfg.ratios[name] * 100).toFixed(4));
    }
    if (saved.retry && typeof saved.retry === 'object') applyRetryOptions(saved.retry);
  } catch { /* Settings are optional, and datasets are never persisted. */ }
}
function updateThreshold() {
  text('threshold-value', Number($('similarity-threshold').value).toFixed(2));
  $('similarity-threshold').disabled = !$('near-duplicates').checked;
  $('threshold-control').classList.toggle('is-disabled', !$('near-duplicates').checked);
}
function visibleAudit() { return splitState.repair ? (splitState.view === 'after' ? splitState.repair.auditAfter : splitState.repair.auditBefore) : splitState.audit; }
function syncSplitActions() {
  const blocked = splitState.busy || splitState.stale;
  $('run-audit').disabled = splitState.busy;
  $('run-repair').disabled = blocked || !splitState.audit;
  $('export-audit').disabled = blocked || !visibleAudit();
  for (const id of ['export-repair', 'export-repaired-csv', 'use-repaired']) $(id).disabled = blocked || !splitState.repair;
  show('split-stale', splitState.stale);
}
function markSplitStale() {
  splitState.revision++;
  splitState.stale = Boolean(splitState.audit);
  show('split-error', false); updateThreshold(); syncSplitActions(); saveSettings();
}
function setSplitBusy(busy, kind = 'audit') {
  splitState.busy = busy;
  $('split-results-region').setAttribute('aria-busy', String(busy));
  $('run-audit').setAttribute('aria-busy', String(busy && kind === 'audit'));
  $('run-audit').querySelector('.button-label').textContent = busy && kind === 'audit' ? 'Auditing…' : 'Run audit';
  $('run-repair').textContent = busy && kind === 'repair' ? 'Computing repair…' : 'Propose repair →';
  show('cancel-split', busy); syncSplitActions();
}
async function runAudit() {
  if (splitState.busy) return;
  show('split-error', false);
  let config;
  try { config = splitConfig(); if (!$('dataset-input').value.trim()) throw new Error('Add a CSV or JSON dataset, or load the synthetic example.'); }
  catch (err) { text('split-error', errorMessage(err)); show('split-error'); return; }
  const revision = splitState.revision;
  setSplitBusy(true); text('split-announcement', 'Auditing records and building relationship groups…');
  try {
    splitState.task = operation('audit', { text: $('dataset-input').value, format: $('data-format').value, config });
    const result = await splitState.task.promise;
    splitState.audit = result; splitState.repair = null; splitState.view = 'before'; splitState.selected = null;
    splitState.stale = revision !== splitState.revision;
    renderAudit(); show('repair-panel', false);
    text('split-announcement', splitState.stale ? 'Analysis finished for the previous input. Run again for your latest changes.' : `Audit complete: ${counted(result.summary.records, 'record')} in ${counted(result.summary.components, 'connected group')}.`);
  } catch (err) {
    if (err.name === 'AbortError') text('split-announcement', 'Analysis canceled. Your input is available for another run.');
    else { text('split-error', errorMessage(err)); show('split-error'); text('split-announcement', 'Audit could not complete.'); }
  } finally { splitState.task = null; setSplitBusy(false); }
}
async function runRepair() {
  if (splitState.busy || splitState.stale || !splitState.audit) return;
  const revision = splitState.revision;
  show('split-error', false); setSplitBusy(true, 'repair'); text('split-announcement', 'Proposing component assignments while preserving locked records…');
  try {
    splitState.task = operation('repair', { records: splitState.audit.records, config: splitConfig() });
    const result = await splitState.task.promise;
    splitState.repair = result; splitState.view = 'after'; splitState.selected = null; splitState.stale = revision !== splitState.revision;
    renderRepair(); renderAudit();
    text('split-announcement', splitState.stale ? 'Repair finished for the previous settings. Run the audit again to refresh.' : `Repair proposal ready: ${counted(result.summary.changedRecords, 'record')} moved; ${counted(result.summary.unresolvedComponents, 'group')} ${result.summary.unresolvedComponents === 1 ? 'remains' : 'remain'} unresolved.`);
  } catch (err) {
    if (err.name === 'AbortError') text('split-announcement', 'Repair canceled.');
    else { text('split-error', errorMessage(err)); show('split-error'); text('split-announcement', 'Repair could not complete.'); }
  } finally { splitState.task = null; setSplitBusy(false); }
}
function metric(label, value, attention = false) {
  const box = node('div', `metric${attention ? ' attention' : ''}`);
  box.append(node('span', 'metric-label', label), node('strong', 'metric-value', number(value)));
  return box;
}
function renderAudit() {
  const audit = visibleAudit(); if (!audit) return;
  show('split-empty', false); show('split-results');
  text('audit-view-label', splitState.repair ? (splitState.view === 'after' ? 'PROPOSED REPAIR / AUDIT RESULT' : 'ORIGINAL / AUDIT RESULT') : 'AUDIT RESULT');
  const { summary } = audit;
  const leaking = summary.leakingComponents > 0;
  $('audit-status').className = `pill ${leaking ? 'warning' : 'teal'}`;
  text('audit-status', leaking ? 'Leakage found' : 'No cross-split groups');
  $('audit-metrics').replaceChildren(metric('Records inspected', summary.records), metric('Connected groups', summary.components), metric('Leaking groups', summary.leakingComponents, leaking));
  const counts = Object.fromEntries(splitNames.map((name) => [name, audit.records.filter((record) => record.split === name).length]));
  const total = audit.records.length;
  text('distribution-total', `${number(total)} total`);
  $('split-distribution-bar').replaceChildren(); $('split-distribution-legend').replaceChildren();
  for (const name of splitNames) {
    if (counts[name] > 0) { const bar = node('div', `distribution-segment ${name}`); bar.style.flexGrow = String(counts[name]); bar.style.flexBasis = '0'; $('split-distribution-bar').append(bar); }
    const item = node('span', 'legend-item'); item.append(node('span', `legend-dot ${name}`), document.createTextNode(`${name} ${number(counts[name])}`)); $('split-distribution-legend').append(item);
  }
  $('relation-counts').replaceChildren();
  for (const [label, value] of [['exact pairs', summary.exactPairs], ['near pairs', summary.nearPairs], ['author / thread pairs', summary.groupPairs], ['records in leaking groups', summary.leakingRecords]]) { const item = node('span'); item.append(node('strong', '', number(value)), document.createTextNode(` ${label}`)); $('relation-counts').append(item); }
  const notes = [];
  const conflictGroups = audit.components.filter((component) => component.conflict);
  if (conflictGroups.length) {
    const alert = node('div', 'audit-conflict-note');
    alert.append(node('span', '', `${number(conflictGroups.length)} group${conflictGroups.length === 1 ? ' has' : 's have'} conflicting locks and will remain unresolved by repair.`));
    const inspect = node('button', 'text-button', 'Inspect locks →'); inspect.type = 'button';
    inspect.addEventListener('click', () => {
      splitState.filter = 'conflict';
      for (const button of document.querySelectorAll('[data-component-filter]')) button.setAttribute('aria-pressed', String(button.dataset.componentFilter === 'conflict'));
      selectComponent(conflictGroups[0].id, true);
    });
    alert.append(inspect); notes.push(alert);
  }
  if (audit.warnings?.length) {
    const details = node('details', 'audit-notes');
    details.append(node('summary', '', `Interpretation notes (${audit.warnings.length})`));
    const body = node('div', 'audit-notes-body');
    body.append(...audit.warnings.map((warning) => node('p', '', warning)));
    details.append(body); notes.push(details);
  }
  $('audit-warnings').replaceChildren(...notes);
  text('audit-fingerprint', `Engine ${audit.version || '—'} · fingerprint ${audit.fingerprint || 'not available'}`);
  if (!audit.components.some((component) => component.id === splitState.selected)) splitState.selected = (audit.components.find((component) => component.conflict) || audit.components.find((component) => component.leaking) || audit.components[0])?.id || null;
  renderComponents(); renderInspector(); syncSplitActions();
}
function chips(counts) {
  const group = node('span', 'split-chips');
  for (const name of splitNames) if (counts[name]) group.append(node('span', `split-chip ${name}`, `${name} ${counts[name]}`));
  return group;
}
function componentStatus(component) { return component.conflict ? badge('Lock conflict', 'danger') : component.leaking ? badge('Leaking', 'warning') : badge('One split', 'teal'); }
function renderComponents() {
  const audit = visibleAudit(); if (!audit) return;
  const records = new Map(audit.records.map((record) => [record.id, record]));
  const search = splitState.search.trim().toLocaleLowerCase();
  const list = audit.components.filter((component) => {
    if (splitState.filter === 'leaking' && !component.leaking) return false;
    if (splitState.filter === 'conflict' && !component.conflict) return false;
    return !search || component.id.toLocaleLowerCase().includes(search) || component.recordIds.some((id) => `${id} ${records.get(id)?.text || ''}`.toLocaleLowerCase().includes(search));
  }).sort((a, b) => Number(b.conflict) - Number(a.conflict) || Number(b.leaking) - Number(a.leaking) || a.id.localeCompare(b.id));
  const rows = list.map((component) => {
    const row = node('tr', component.id === splitState.selected ? 'is-selected' : '');
    row.append(node('td', 'row-id', component.id), node('td', '', component.recordIds.length));
    const mix = node('td'); mix.append(chips(component.splitCounts)); row.append(mix);
    const status = node('td'); status.append(componentStatus(component)); row.append(status);
    const action = node('td'); const button = node('button', 'inspect-button', '↗'); button.type = 'button'; button.setAttribute('aria-label', `Inspect group ${component.id}`); button.addEventListener('click', () => selectComponent(component.id, true)); action.append(button); row.append(action); return row;
  });
  $('component-rows').replaceChildren(...rows); text('components-count', `${number(list.length)} / ${number(audit.components.length)}`); show('components-empty', !rows.length);
}
function selectComponent(id, scroll = false) {
  splitState.selected = id; renderComponents(); renderInspector();
  if (scroll) $('component-inspector').scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'nearest' });
}
function edgeLabel(edge) {
  const label = { exact: 'Exact text', near: 'Near duplicate', author: 'Same author', thread: 'Same thread' }[edge.type] || edge.type;
  return edge.type === 'near' && Number.isFinite(edge.score) ? `${label} · ${edge.score.toFixed(3)}` : label;
}
function findWitness(component, audit) {
  const ids = new Set(component.recordIds); const records = new Map(audit.records.map((record) => [record.id, record]));
  const adjacency = new Map(component.recordIds.map((id) => [id, []]));
  for (const edge of audit.edges) if (ids.has(edge.a) && ids.has(edge.b)) { adjacency.get(edge.a).push({ ...edge }); adjacency.get(edge.b).push({ ...edge, a: edge.b, b: edge.a }); }
  const starts = component.recordIds.filter((id) => !component.conflict || records.get(id)?.locked);
  let shortest = null;
  for (const start of starts) {
    const queue = [start]; const previous = new Map([[start, null]]); let end;
    for (let i = 0; i < queue.length; i++) {
      const current = queue[i]; const record = records.get(current);
      if (current !== start && record.split !== records.get(start).split && (!component.conflict || record.locked)) { end = current; break; }
      for (const edge of adjacency.get(current) || []) if (!previous.has(edge.b)) { previous.set(edge.b, edge); queue.push(edge.b); }
    }
    if (end) { const path = []; let current = end; while (current !== start) { const edge = previous.get(current); path.unshift(edge); current = edge.a; } if (!shortest || path.length < shortest.length) shortest = path; }
    if (shortest?.length === 1) break;
  }
  return shortest;
}
function witnessBlock(path, recordMap, conflict) {
  const box = node('div', 'witness-block');
  box.append(node('p', 'witness-heading', conflict ? 'Why the locks conflict' : 'Why this group crosses splits'));
  box.append(node('p', 'witness-caption', conflict ? 'This relationship path connects records locked to different splits. The repair preserves this group.' : 'A shortest relationship path connects records in different splits.'));
  const chain = node('div', 'witness-chain');
  const appendRecord = (id) => { const record = recordMap.get(id); const item = node('span', 'witness-node'); item.append(document.createTextNode(id), node('span', `split-chip ${record?.split || ''}`, record?.split || 'unknown')); if (record?.locked) item.append(node('span', '', 'locked')); chain.append(item); };
  appendRecord(path[0].a);
  for (const edge of path) { chain.append(node('span', 'witness-edge', edgeLabel(edge))); appendRecord(edge.b); }
  box.append(chain); return box;
}
function renderInspector() {
  const audit = visibleAudit(); if (!audit) return;
  const component = audit.components.find((item) => item.id === splitState.selected);
  show('component-inspector', Boolean(component)); if (!component) return;
  text('inspector-title', component.id);
  const status = componentStatus(component); $('inspector-status').className = status.className; $('inspector-status').textContent = status.textContent;
  const records = new Map(audit.records.map((record) => [record.id, record]));
  const knownConflict = splitState.repair?.conflicts?.find((conflict) => conflict.componentId === component.id);
  const path = component.leaking ? knownConflict?.witness?.length ? knownConflict.witness : findWitness(component, audit) : null;
  $('component-witness').replaceChildren(...(path?.length ? [witnessBlock(path, records, component.conflict)] : [node('p', 'inspector-note', component.leaking ? 'This group spans multiple splits. Inspect its relationship edges below.' : 'All records in this connected group are assigned to the same split.')]));
  $('inspector-records').replaceChildren(...component.recordIds.map((id) => {
    const record = records.get(id); const card = node('details', 'record-card'); card.open = component.recordIds.length <= 6;
    const heading = node('summary'); heading.append(node('span', 'record-id', id));
    const tags = node('span', 'record-tags'); tags.append(node('span', `split-chip ${record.split}`, record.split)); if (record.locked) tags.append(badge('locked', 'amber')); if (record.label) tags.append(badge(record.label)); heading.append(tags); card.append(heading);
    card.append(node('p', 'record-text', record.text));
    const metadata = node('p', 'record-metadata'); if (record.author) metadata.append(node('span', '', `Author: ${record.author}`)); if (record.thread) metadata.append(node('span', '', `Thread: ${record.thread}`)); if (metadata.childNodes.length) card.append(metadata); return card;
  }));
  const ids = new Set(component.recordIds); const edges = audit.edges.filter((edge) => ids.has(edge.a) && ids.has(edge.b));
  const edgeNodes = edges.slice(0, 200).map((edge) => { const row = node('div', 'edge-row'); row.append(node('span', '', `${edge.a} ↔ ${edge.b}`), node('span', '', edgeLabel(edge))); return row; });
  const caption = node('p', 'inspector-note', edges.length > 200 ? `Showing 200 of ${number(edges.length)} relationships. The audit JSON contains every relationship.` : `${number(edges.length)} relationship${edges.length === 1 ? '' : 's'} in this group.`);
  $('inspector-edges').replaceChildren(caption, ...edgeNodes);
}
function renderRepair() {
  const result = splitState.repair; if (!result) { show('repair-panel', false); return; }
  show('repair-panel');
  const unresolved = result.summary.unresolvedComponents;
  $('repair-status').className = `pill ${unresolved ? 'warning' : 'teal'}`;
  text('repair-status', unresolved ? `${number(unresolved)} unresolved` : 'No unresolved groups');
  text('repair-summary', `${number(result.summary.changedRecords)} record${result.summary.changedRecords === 1 ? '' : 's'} would change split. Leaking groups: ${number(result.auditBefore.summary.leakingComponents)} before, ${number(result.auditAfter.summary.leakingComponents)} after. Choose “Use repaired data” to load the proposed splits.`);
  $('repair-ratios').replaceChildren(...splitNames.map((name) => { const row = node('span'); row.append(node('strong', '', name), document.createTextNode(` ${((result.actualRatios?.[name] || 0) * 100).toFixed(1)}% · target ${((result.targetRatios?.[name] || 0) * 100).toFixed(1)}%`)); return row; }));
  $('repair-conflicts').replaceChildren(...result.conflicts.map((conflict) => {
    const box = node('div', 'conflict-note'); box.append(node('strong', '', `Conflicting locks · ${conflict.componentId}`), node('p', '', `${number(conflict.recordIds.length)} records remain in their existing splits because locks require ${conflict.lockedSplits.join(' and ')}.`));
    const button = node('button', 'text-button', 'Inspect conflict path →'); button.type = 'button'; button.addEventListener('click', () => selectComponent(conflict.componentId, true)); box.append(button); return box;
  }));
  text('repair-changes-label', counted(result.changes.length, 'proposed record change'));
  $('repair-change-rows').replaceChildren(...result.changes.map((change) => { const row = node('tr'); row.append(node('td', 'row-id', change.id), node('td', '', change.from), node('td', '', change.to), node('td', '', change.reason)); return row; }));
  for (const button of document.querySelectorAll('[data-audit-view]')) button.setAttribute('aria-pressed', String(button.dataset.auditView === splitState.view));
}
function loadExample(run = true) {
  if (splitState.busy) splitState.task?.cancel();
  const sample = demoDataset();
  $('dataset-input').value = toCSV(sample); $('data-format').value = 'csv'; splitState.synthetic = true;
  text('dataset-origin', 'Synthetic example'); text('dataset-name', `${number(sample.length)}-record sample`);
  markSplitStale();
  if (run) setTimeout(() => { if (!splitState.busy) runAudit(); }, 0);
}
async function importFile(file) {
  if (!file) return;
  try {
    if (file.size > 8_000_000) throw new Error('Choose a file smaller than 8 MB. The engine also enforces record and text limits.');
    const content = await file.text();
    $('dataset-input').value = content; $('data-format').value = file.name.toLowerCase().endsWith('.json') || content.trimStart().startsWith('[') ? 'json' : 'csv';
    splitState.synthetic = false; text('dataset-origin', 'Imported dataset'); text('dataset-name', file.name); markSplitStale();
    text('split-announcement', 'File loaded. Run the audit to inspect it.');
  } catch (err) { text('split-error', errorMessage(err)); show('split-error'); }
  $('dataset-file').value = '';
}

function syncRetryActions() {
  const blocked = retryState.busy || retryState.stale;
  $('run-explorer').disabled = retryState.busy; $('compare-policies').disabled = retryState.busy; $('start-retry-example').disabled = retryState.busy;
  $('export-retry').disabled = blocked || !retryState.result; $('export-comparison').disabled = blocked || !retryState.comparison;
  $('validate-trace').disabled = blocked || !retryState.result?.trace?.length;
  show('retry-stale', retryState.stale);
}
function stopPlayback() { if (retryState.playing) clearInterval(retryState.playing); retryState.playing = null; text('trace-play', 'Play trace'); }
function markRetryStale() {
  retryState.revision++; retryState.stale = Boolean(retryState.result); stopPlayback(); show('retry-error', false); text('replay-status', ''); syncRetryActions(); saveSettings();
}
function setRetryBusy(busy, kind = 'explore') {
  retryState.busy = busy; $('retry-results-region').setAttribute('aria-busy', String(busy));
  $('run-explorer').setAttribute('aria-busy', String(busy && kind === 'explore'));
  $('run-explorer').querySelector('.button-label').textContent = busy && kind === 'explore' ? 'Exploring…' : 'Explore policy';
  text('compare-policies', busy && kind === 'compare' ? 'Comparing policies…' : 'Compare all three policies');
  show('cancel-retry', busy); syncRetryActions();
}
async function runExplorer(compare = false) {
  if (retryState.busy) return;
  let options;
  try { options = retryConfig(); } catch (err) { text('retry-error', errorMessage(err)); show('retry-error'); return; }
  const revision = retryState.revision;
  stopPlayback(); show('retry-error', false); text('replay-status', ''); setRetryBusy(true, compare ? 'compare' : 'explore');
  text('retry-announcement', compare ? 'Exploring all three policies with the same bounds…' : 'Exploring reachable states within the selected bounds…');
  try {
    retryState.task = operation(compare ? 'compare' : 'explore', options);
    const output = await retryState.task.promise;
    retryState.comparison = compare ? output : null;
    retryState.result = compare ? output.find((item) => (item.options?.policy || item.policy) === options.policy) || output[0] : output;
    retryState.index = Math.max(0, (retryState.result.trace?.length || 1) - 1); retryState.stale = revision !== retryState.revision;
    renderRetry();
    text('retry-announcement', retryState.stale ? 'Exploration finished for the previous settings. Run again for your latest changes.' : compare ? 'Policy comparison complete. Inspect each result below.' : 'Exploration complete. Inspect the scope and execution trace below.');
  } catch (err) {
    if (err.name === 'AbortError') text('retry-announcement', 'Exploration canceled.');
    else { text('retry-error', errorMessage(err)); show('retry-error'); text('retry-announcement', 'Exploration could not complete.'); }
  } finally { retryState.task = null; setRetryBusy(false); }
}
function outcome(status) {
  return status === 'counterexample' ? { label: 'Counterexample found', style: 'warning' } : status === 'bounded-safe' ? { label: 'No violation within bounds', style: 'teal' } : { label: 'Inconclusive', style: 'neutral' };
}
function listItems(value) {
  if (Array.isArray(value)) return value.map((item) => typeof item === 'string' ? item : JSON.stringify(item));
  if (value && typeof value === 'object') return Object.entries(value).map(([key, item]) => `${key}: ${typeof item === 'string' ? item : JSON.stringify(item)}`);
  return value ? [String(value)] : [];
}
function renderRetry() {
  const result = retryState.result; if (!result) return;
  show('retry-empty', false); show('retry-results');
  const status = outcome(result.status);
  text('exploration-title', result.label || policies.find((p) => p.id === result.options?.policy)?.label || result.policy || 'Policy result');
  $('exploration-status').className = `pill ${status.style}`; text('exploration-status', status.label);
  const scope = result.proofScope?.statement || (typeof result.proofScope === 'string' ? result.proofScope : 'Interpret this result within the configured bounds and model assumptions.');
  text('exploration-explanation', scope);
  $('retry-metrics').replaceChildren(metric('States explored', result.summary?.statesExplored), metric('Transitions explored', result.summary?.transitionsExplored), metric('Depth reached', result.summary?.maxDepthReached), metric('Trace actions', result.summary?.traceLength));
  $('retry-violations').replaceChildren(...(result.violations || []).map((violation) => { const box = node('div', 'violation'); box.append(node('strong', '', violation.invariant), document.createTextNode(violation.message)); return box; }));
  const options = result.options || {};
  text('bound-summary', `Bounds: ${counted(options.requests, 'delivery', 'deliveries')} · depth ${number(options.maxDepth)} · ${counted(options.maxStates, 'state')} · ${counted(options.maxCrashes, 'crash', 'crashes')}.`);
  $('retry-proof-scope').replaceChildren(node('p', 'proof-scope', scope));
  $('retry-assumptions').replaceChildren(...listItems(result.assumptions).map((item) => node('li', '', item)));
  $('retry-limitations').replaceChildren(...listItems(result.limitations).map((item) => node('li', '', item)));
  text('retry-frontier', `Unexplored frontier: ${number(result.frontierRemaining)} state${result.frontierRemaining === 1 ? '' : 's'}. Engine ${result.version || '—'}.`);
  renderComparison(); renderTimeline(); renderTraceStep(); syncRetryActions();
}
function renderComparison() {
  const results = retryState.comparison; show('comparison-panel', Boolean(results)); if (!results) return;
  $('comparison-rows').replaceChildren(...results.map((result) => {
    const row = node('tr'); row.append(node('td', '', result.label || result.policy));
    const status = outcome(result.status); const statusCell = node('td'); statusCell.append(badge(status.label, status.style)); row.append(statusCell, node('td', '', number(result.summary?.statesExplored)), node('td', '', number(result.summary?.maxDepthReached)));
    const action = node('td'); const button = node('button', 'text-button', 'Inspect →'); button.type = 'button'; button.disabled = retryState.stale;
    button.addEventListener('click', () => {
      if (retryState.stale || retryState.busy) return;
      stopPlayback(); applyRetryOptions(result.options); retryState.result = result; retryState.index = Math.max(0, (result.trace?.length || 1) - 1); text('replay-status', ''); saveSettings(); renderRetry();
    }); action.append(button); row.append(action); return row;
  }));
}
function actionName(step) {
  if (step.action === 'initial') return 'Initial state';
  return String(step.action || 'Transition').split(':').pop().replaceAll('-', ' ');
}
function renderTimeline() {
  const result = retryState.result; const trace = result?.trace || [];
  show('trace-content', trace.length > 0); show('no-trace', trace.length === 0);
  text('trace-title', result?.summary?.traceKind === 'shortest-counterexample' ? 'A shortest counterexample' : 'Representative execution');
  $('trace-timeline').replaceChildren(...trace.map((step, index) => {
    const item = node('li'); const button = node('button'); button.type = 'button'; button.setAttribute('aria-label', `State ${step.step ?? index}: ${actionName(step)}, ${step.actor}`);
    button.append(node('span', 'trace-number', step.step ?? index)); const label = node('span'); label.append(node('strong', '', actionName(step)), node('small', '', step.actor)); button.append(label);
    button.addEventListener('click', () => { stopPlayback(); retryState.index = index; renderTraceStep(); }); item.append(button); return item;
  }));
  $('trace-slider').max = Math.max(0, trace.length - 1); $('trace-slider').disabled = trace.length < 2;
}
function renderTraceStep() {
  const trace = retryState.result?.trace || [];
  if (!trace.length) { text('trace-position', 'No trace'); return; }
  retryState.index = Math.max(0, Math.min(retryState.index, trace.length - 1));
  const step = trace[retryState.index]; const state = step.state || {};
  text('trace-position', `State ${step.step ?? retryState.index} / ${trace.length - 1}`); $('trace-slider').value = retryState.index;
  text('trace-actor', step.actor || 'system'); text('trace-action', actionName(step)); text('trace-description', step.description || '');
  $('trace-state-metrics').replaceChildren(...[['External effects', state.effects], ['Provider calls', state.externalCalls], ['Crashes used', state.crashesUsed]].map(([label, value], index) => { const box = node('div', `state-metric${index === 0 && value > 1 ? ' effect-alert' : ''}`); box.append(node('span', '', label), node('strong', '', number(value))); return box; }));
  const local = node('p'); local.append(node('strong', '', 'Local record: '), document.createTextNode(`${state.local?.status || 'unknown'}${state.local?.owner ? ` · owned by ${state.local.owner}` : ''}`));
  const provider = node('p'); provider.append(node('strong', '', 'Provider ledger: '), document.createTextNode(retryState.result.options?.policy === 'provider-key' ? `${state.provider?.key || 'unknown'} · ${state.provider?.applied ? 'applied' : 'not applied'}` : 'not used by this policy'));
  $('trace-records').replaceChildren(local, provider);
  $('trace-actors').replaceChildren(...(state.actors || []).map((actor) => { const row = node('tr'); row.append(node('td', 'mono', actor.id), node('td', '', actor.pc), node('td', '', number(actor.retries))); return row; }));
  text('trace-raw-state', JSON.stringify(stableValue(state), null, 2));
  for (const [index, button] of [...$('trace-timeline').querySelectorAll('button')].entries()) {
    if (index === retryState.index) button.setAttribute('aria-current', 'step'); else button.removeAttribute('aria-current');
  }
  $('trace-first').disabled = retryState.index === 0; $('trace-prev').disabled = retryState.index === 0; $('trace-next').disabled = retryState.index === trace.length - 1; $('trace-last').disabled = retryState.index === trace.length - 1; $('trace-play').disabled = trace.length < 2;
}
function moveTrace(index) { stopPlayback(); retryState.index = index; renderTraceStep(); }
async function validateTrace() {
  if (retryState.busy || retryState.stale || !retryState.result?.trace?.length) return;
  const result = retryState.result;
  setRetryBusy(true, 'replay'); text('replay-status', 'Replaying every transition and checking state snapshots…');
  try {
    retryState.task = operation('replay', { trace: result.trace, options: result.options });
    const replay = await retryState.task.promise;
    text('replay-status', replay.valid ? `Trace replay matched ${number(replay.steps)} action${replay.steps === 1 ? '' : 's'} and every supplied state snapshot.` : 'The trace did not validate.');
  } catch (err) { text('replay-status', err.name === 'AbortError' ? 'Replay canceled.' : `Replay failed: ${errorMessage(err)}`); }
  finally { retryState.task = null; setRetryBusy(false); }
}

function route(focus = false) {
  const hash = location.hash.slice(1);
  if (hash === 'main') return;
  const selected = hash.startsWith('guide-') ? 'guide' : ['overview', 'splittrace', 'retryscope', 'guide'].includes(hash) ? hash : 'splittrace';
  for (const page of document.querySelectorAll('[data-page]')) page.hidden = page.dataset.page !== selected;
  for (const link of document.querySelectorAll('[data-route]')) { if (link.dataset.route === selected) link.setAttribute('aria-current', 'page'); else link.removeAttribute('aria-current'); }
  text('route-label', { overview: 'Overview', splittrace: 'SplitTrace', retryscope: 'RetryScope', guide: 'Method & guide' }[selected]);
  document.title = `${{ overview: 'Engineering Lab', splittrace: 'SplitTrace', retryscope: 'RetryScope', guide: 'Method & guide' }[selected]} · Engineering Lab`;
  if (selected !== 'retryscope') stopPlayback();
  if (hash.startsWith('guide-') && $(hash)) requestAnimationFrame(() => $(hash).scrollIntoView({ block: 'start' }));
  else if (focus) { window.scrollTo({ top: 0, behavior: 'auto' }); document.querySelector(`[data-page="${selected}"] h1`)?.focus({ preventScroll: true }); }
}

for (const policy of policies) {
  const card = node('label', 'policy-card');
  const input = node('input'); input.type = 'radio'; input.name = 'retry-policy'; input.value = policy.id; input.checked = policy.id === 'naive';
  input.addEventListener('change', () => { $('retry-scenario').value = ''; markRetryStale(); });
  card.append(input, node('strong', '', policy.label), node('small', '', policy.description)); $('policy-options').append(card);
}
for (const scenario of demoScenarios) { const option = node('option', '', scenario.label); option.value = scenario.id; $('retry-scenario').append(option); }

$('split-form').addEventListener('submit', (event) => { event.preventDefault(); runAudit(); });
$('dataset-input').addEventListener('input', () => { text('dataset-origin', splitState.synthetic ? 'Edited synthetic example' : 'Pasted dataset'); text('dataset-name', ''); markSplitStale(); });
for (const id of ['data-format', 'near-duplicates', 'group-author', 'group-thread', 'similarity-threshold', 'ratio-train', 'ratio-validation', 'ratio-test']) $(id).addEventListener('input', markSplitStale);
$('dataset-input').addEventListener('keydown', (event) => { if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') { event.preventDefault(); runAudit(); } });
$('load-demo').addEventListener('click', () => loadExample()); $('rerun-audit').addEventListener('click', runAudit); $('run-repair').addEventListener('click', runRepair);
$('cancel-split').addEventListener('click', () => splitState.task?.cancel());
$('dataset-file').addEventListener('change', (event) => importFile(event.target.files?.[0]));
for (const eventName of ['dragenter', 'dragover']) $('file-drop').addEventListener(eventName, (event) => { event.preventDefault(); $('file-drop').classList.add('drag-over'); });
for (const eventName of ['dragleave', 'drop']) $('file-drop').addEventListener(eventName, (event) => { event.preventDefault(); $('file-drop').classList.remove('drag-over'); });
$('file-drop').addEventListener('drop', (event) => importFile(event.dataTransfer?.files?.[0]));
$('component-search').addEventListener('input', () => { splitState.search = $('component-search').value; renderComponents(); });
for (const button of document.querySelectorAll('[data-component-filter]')) button.addEventListener('click', () => { splitState.filter = button.dataset.componentFilter; for (const item of document.querySelectorAll('[data-component-filter]')) item.setAttribute('aria-pressed', String(item === button)); renderComponents(); });
for (const button of document.querySelectorAll('[data-audit-view]')) button.addEventListener('click', () => { splitState.view = button.dataset.auditView; splitState.selected = null; renderRepair(); renderAudit(); });
for (const button of document.querySelectorAll('[data-inspector-tab]')) {
  button.addEventListener('click', () => {
    const tab = button.dataset.inspectorTab;
    for (const other of document.querySelectorAll('[data-inspector-tab]')) { other.setAttribute('aria-selected', String(other === button)); other.tabIndex = other === button ? 0 : -1; }
    show('inspector-records', tab === 'records'); show('inspector-edges', tab === 'edges');
  });
  button.addEventListener('keydown', (event) => { if (['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) { event.preventDefault(); const target = event.key === 'Home' ? $('record-tab') : event.key === 'End' ? $('edge-tab') : button === $('record-tab') ? $('edge-tab') : $('record-tab'); target.click(); target.focus(); } });
}
$('export-audit').addEventListener('click', () => { const audit = visibleAudit(); if (audit && !splitState.stale) download(audit, `splittrace-audit-${String(audit.fingerprint || 'result').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 16)}.json`); });
$('export-repair').addEventListener('click', () => { if (splitState.repair && !splitState.stale) download(splitState.repair, 'splittrace-repair.json'); });
$('export-repaired-csv').addEventListener('click', () => { if (splitState.repair && !splitState.stale) download(toCSV(splitState.repair.records), 'splittrace-repaired.csv', 'text/csv'); });
$('use-repaired').addEventListener('click', () => {
  if (!splitState.repair || splitState.stale || splitState.busy) return;
  const result = splitState.repair; $('dataset-input').value = toCSV(result.records); $('data-format').value = 'csv'; splitState.revision++; splitState.audit = result.auditAfter; splitState.repair = null; splitState.view = 'before'; splitState.selected = null;
  text('dataset-origin', splitState.synthetic ? 'Repaired synthetic example' : 'Repaired dataset'); text('dataset-name', counted(result.records.length, 'record')); show('repair-panel', false); renderAudit(); text('split-announcement', 'The proposed splits are now loaded. The audit shown reflects this dataset.'); notify('Repaired data loaded into the workbench.');
});

$('retry-form').addEventListener('submit', (event) => { event.preventDefault(); runExplorer(); });
for (const id of ['retry-requests', 'retry-depth', 'retry-states', 'retry-crashes']) $(id).addEventListener('input', () => { $('retry-scenario').value = ''; markRetryStale(); });
$('retry-scenario').addEventListener('change', () => { const scenario = demoScenarios.find((item) => item.id === $('retry-scenario').value); if (scenario) { applyRetryOptions(scenario.options); markRetryStale(); text('retry-announcement', scenario.description); } });
$('compare-policies').addEventListener('click', () => runExplorer(true)); $('rerun-explorer').addEventListener('click', () => runExplorer()); $('start-retry-example').addEventListener('click', () => runExplorer()); $('cancel-retry').addEventListener('click', () => retryState.task?.cancel());
$('trace-first').addEventListener('click', () => moveTrace(0)); $('trace-prev').addEventListener('click', () => moveTrace(retryState.index - 1)); $('trace-next').addEventListener('click', () => moveTrace(retryState.index + 1)); $('trace-last').addEventListener('click', () => moveTrace((retryState.result?.trace?.length || 1) - 1));
$('trace-slider').addEventListener('input', () => moveTrace(Number($('trace-slider').value)));
$('trace-play').addEventListener('click', () => {
  if (retryState.playing) { stopPlayback(); return; }
  const trace = retryState.result?.trace || []; if (trace.length < 2) return;
  if (retryState.index >= trace.length - 1) retryState.index = 0;
  renderTraceStep(); text('trace-play', 'Pause');
  retryState.playing = setInterval(() => { if (retryState.index >= trace.length - 1) { stopPlayback(); return; } retryState.index++; renderTraceStep(); }, 1100);
});
$('validate-trace').addEventListener('click', validateTrace);
$('export-retry').addEventListener('click', () => { if (retryState.result && !retryState.stale) download(retryState.result, `retryscope-${retryState.result.options?.policy || 'result'}.json`); });
$('export-comparison').addEventListener('click', () => { if (retryState.comparison && !retryState.stale) download({ kind: 'retry-policy-comparison', results: retryState.comparison }, 'retryscope-policy-comparison.json'); });
window.addEventListener('hashchange', () => route(true));
restoreSettings(); updateThreshold(); route(); loadExample(false); runAudit();
