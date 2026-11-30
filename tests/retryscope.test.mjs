import test from 'node:test';
import assert from 'node:assert/strict';
import { exploreWorkflow, replayTrace, demoScenarios, policies, limits } from '../engines/retryscope.mjs';

test('concurrent naive deliveries produce a shortest four-action counterexample without a crash', () => {
  const result = exploreWorkflow({ policy: 'naive', requests: 2, maxCrashes: 0 });
  assert.equal(result.status, 'counterexample');
  assert.equal(result.summary.effects, 2);
  assert.equal(result.summary.traceLength, 4);
  assert.equal(result.proofScope.shortestCounterexample, true);
  assert.deepEqual(new Set(result.trace.slice(1).map((step) => step.actor)), new Set(['delivery-1', 'delivery-2']));
  assert.equal(result.trace.some((step) => step.action.endsWith(':ack')), false);
  assert.equal(replayTrace(result.trace, result.options).violations[0].invariant, 'at-most-one-external-effect');
  const shallower = exploreWorkflow({ policy: 'naive', requests: 2, maxCrashes: 0, maxDepth: 3 });
  assert.equal(shallower.status, 'bounded-safe');
  assert.equal(shallower.proofScope.stateSpaceExhausted, false);
  assert.ok(shallower.frontierRemaining > 0);
  assert.equal(shallower.proofScope.completeWithinBounds, true);
});

test('one naive delivery is safe without crashes but can duplicate after a crash', () => {
  const clean = exploreWorkflow({ policy: 'naive', requests: 1, maxCrashes: 0 });
  assert.equal(clean.status, 'bounded-safe');
  assert.equal(clean.proofScope.stateSpaceExhausted, true);
  assert.equal(clean.summary.effects, 1);
  const crashed = exploreWorkflow({ policy: 'naive', requests: 1, maxCrashes: 1 });
  assert.equal(crashed.status, 'counterexample');
  assert.equal(crashed.summary.traceLength, 6);
});

test('local reservation prevents the concurrent check race when there are no crashes', () => {
  const result = exploreWorkflow({ policy: 'local-key', requests: 4, maxCrashes: 0 });
  assert.equal(result.status, 'bounded-safe');
  assert.equal(result.summary.effects, 1);
  assert.equal(result.proofScope.stateSpaceExhausted, true);
  assert.equal(result.frontierRemaining, 0);
  assert.equal(replayTrace(result.trace, result.options).valid, true);
});

test('local durable intent does not close the external effect / local acknowledgement window', () => {
  const result = exploreWorkflow({ policy: 'local-key', requests: 1, maxCrashes: 1 });
  assert.equal(result.status, 'counterexample');
  assert.equal(result.summary.traceLength, 6);
  assert.deepEqual(result.trace.slice(1).map((step) => step.action.split(':')[1]),
    ['reserve', 'apply', 'crash', 'retry', 'resume-intent', 'apply']);
  const crash = result.trace.find((step) => step.action.endsWith(':crash'));
  assert.equal(crash.state.effects, 1);
  assert.equal(crash.state.local.status, 'pending');
  assert.equal(crash.state.local.owner, 'delivery-1');
  assert.equal(crash.state.actors[0].pc, 'crashed');
  assert.equal(replayTrace(result.trace, result.options).finalState.effects, 2);
  const shallow = exploreWorkflow({ policy: 'local-key', requests: 1, maxCrashes: 1, maxDepth: 5 });
  assert.equal(shallow.status, 'bounded-safe');
  assert.equal(shallow.proofScope.stoppedBecause, 'depth-bound');
});

test('provider ledger deduplicates retries and survives worker crash', () => {
  const result = exploreWorkflow({ policy: 'provider-key' });
  assert.equal(result.status, 'bounded-safe');
  assert.equal(result.proofScope.stateSpaceExhausted, true);
  assert.equal(result.proofScope.livenessChecked, false);
  assert.equal(result.summary.effects, 1);
  assert.deepEqual(result.violations, []);
  const replay = replayTrace(result.trace, result.options);
  assert.equal(replay.finalState.effects, 1);
  assert.equal(replay.finalState.externalCalls, 2);
  assert.equal(replay.finalState.provider.applied, true);
  assert.equal(replay.finalState.actors.every((actor) => actor.pc === 'done'), true);
  const crashIndex = result.trace.findIndex((step) => step.action.endsWith(':crash'));
  assert.ok(crashIndex > 0);
  assert.equal(result.trace[crashIndex - 1].state.provider.applied, true);
  assert.deepEqual(result.trace[crashIndex].state.provider, result.trace[crashIndex - 1].state.provider);
  assert.ok(result.trace.some((step) => step.description.includes('existing receipt')));
});

test('depth zero proves only the initial state and exposes its unexpanded frontier', () => {
  const result = exploreWorkflow({ maxDepth: 0 });
  assert.equal(result.status, 'bounded-safe');
  assert.equal(result.summary.statesExplored, 1);
  assert.equal(result.summary.transitionsExplored, 0);
  assert.equal(result.summary.maxDepthReached, 0);
  assert.equal(result.trace.length, 1);
  assert.equal(result.frontierRemaining, 1);
  assert.equal(result.proofScope.stateSpaceExhausted, false);
  assert.match(result.proofScope.statement, /through 0 atomic transitions/);
});

test('state-budget truncation cannot be reported as safe', () => {
  const result = exploreWorkflow({ policy: 'provider-key', maxStates: 1 });
  assert.equal(result.status, 'inconclusive');
  assert.equal(result.proofScope.completeWithinBounds, false);
  assert.equal(result.proofScope.stoppedBecause, 'state-budget');
  assert.equal(result.summary.uniqueStatesVisited, 1);
  assert.ok(result.frontierRemaining > 0);
  assert.equal(replayTrace(result.trace, result.options).valid, true);
});

test('all declared demos reproduce their expected verdicts', () => {
  assert.equal(policies.length, 3);
  for (const scenario of demoScenarios) {
    const result = exploreWorkflow(scenario.options);
    assert.equal(result.status, scenario.expectedStatus, scenario.id);
    assert.equal(replayTrace(JSON.parse(JSON.stringify(result.trace)), result.options).valid, true);
  }
});

test('enumeration and explanatory traces are deterministic', () => {
  for (const { id: policy } of policies) {
    assert.deepEqual(exploreWorkflow({ policy }), exploreWorkflow({ policy }));
  }
});

test('input limits reject unbounded, malformed, fractional and unknown parameters', () => {
  for (const input of [null, [], 'naive', 2, true, new Date()]) {
    assert.throws(() => exploreWorkflow(input), TypeError);
  }
  assert.throws(() => exploreWorkflow({ policy: 'exactly-once' }), RangeError);
  assert.throws(() => exploreWorkflow({ maxRetries: 99 }), TypeError);
  for (const [name, range] of Object.entries(limits)) {
    for (const value of [range.min - 1, range.max + 1, NaN, Infinity, 1.5, '2']) {
      assert.throws(() => exploreWorkflow({ [name]: value }), RangeError, `${name}=${value}`);
    }
  }
});

test('replay rejects tampered effects, action IDs, actors, descriptions and removed transitions', () => {
  const result = exploreWorkflow({ policy: 'local-key', requests: 1 });
  const mutate = (change) => {
    const trace = JSON.parse(JSON.stringify(result.trace));
    change(trace);
    assert.throws(() => replayTrace(trace, result.options), /Trace/);
  };
  mutate((trace) => { trace[2].state.effects = 99; });
  mutate((trace) => { trace[1].action = 'delivery-1:ack'; });
  mutate((trace) => { trace[1].actor = 'delivery-2'; });
  mutate((trace) => { trace[1].description = 'This proves exactly once.'; });
  mutate((trace) => { trace.splice(2, 1); });
  mutate((trace) => { trace[0].state.provider.applied = true; });
  assert.throws(() => replayTrace([], result.options), TypeError);
  assert.throws(() => replayTrace(result.trace, { ...result.options, maxDepth: 2 }), RangeError);
});

test('replay does not depend on JSON object key order', () => {
  const result = exploreWorkflow();
  const reorder = (value) => Array.isArray(value) ? value.map(reorder)
    : value !== null && typeof value === 'object'
      ? Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, reorder(item)]))
      : value;
  assert.equal(replayTrace(reorder(result.trace), result.options).valid, true);
});
