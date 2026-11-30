/**
 * RetryScope: a deliberately small, deterministic model of duplicate deliveries.
 * No network, timers, dependencies, persistence, or real payment operations.
 * See docs/retryscope.md for the complete model and the meaning of its bounds.
 */

export const VERSION = '1.0.0';

export const limits = Object.freeze({
  requests: Object.freeze({ min: 1, max: 4 }),
  maxDepth: Object.freeze({ min: 0, max: 40 }),
  maxStates: Object.freeze({ min: 1, max: 20_000 }),
  maxCrashes: Object.freeze({ min: 0, max: 3 }),
});

export const policies = Object.freeze([
  Object.freeze({
    id: 'naive',
    label: 'Check, then act',
    description: 'Read a local completion flag, call an unprotected provider, then acknowledge locally.',
  }),
  Object.freeze({
    id: 'local-key',
    label: 'Durable local key',
    description: 'Atomically reserve a local intent; retry unresolved work after its owner crashes.',
  }),
  Object.freeze({
    id: 'provider-key',
    label: 'Local + provider key',
    description: 'Reserve local intent and use one shared, durable idempotency key at the external provider.',
  }),
]);

const DEFAULTS = Object.freeze({
  policy: 'naive', requests: 2, maxDepth: 14, maxStates: 12_000, maxCrashes: 1,
});
const OPERATION_KEY = 'operation-1';
const INITIAL_DESCRIPTION = 'Duplicate deliveries share one logical operation. Local and provider stores start empty.';
const INVARIANT = 'at-most-one-external-effect';

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ValidationError';
  }
}

export const demoScenarios = Object.freeze([
  Object.freeze({
    id: 'concurrent-checks',
    label: 'Two deliveries, no crash',
    description: 'Concurrent check-then-act workers can both apply the same operation before either acknowledges it.',
    options: Object.freeze({ ...DEFAULTS, policy: 'naive', maxCrashes: 0 }),
    expectedStatus: 'counterexample',
  }),
  Object.freeze({
    id: 'local-crash-window',
    label: 'Crash after the effect',
    description: 'A durable local intent survives a crash but cannot determine whether an unprotected external call already succeeded.',
    options: Object.freeze({ ...DEFAULTS, policy: 'local-key', requests: 1 }),
    expectedStatus: 'counterexample',
  }),
  Object.freeze({
    id: 'provider-deduplication',
    label: 'Provider reuses the receipt',
    description: 'The shared provider ledger recognizes a retried operation within this finite model.',
    options: Object.freeze({ ...DEFAULTS, policy: 'provider-key' }),
    expectedStatus: 'bounded-safe',
  }),
]);

function normalizeOptions(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)
      || ![Object.prototype, null].includes(Object.getPrototypeOf(input))) {
    throw new TypeError('RetryScope options must be a plain object.');
  }
  for (const name of Object.keys(input)) {
    if (!Object.hasOwn(DEFAULTS, name)) throw new TypeError(`Unknown RetryScope option: ${name}.`);
  }
  const options = { ...DEFAULTS };
  for (const name of Object.keys(DEFAULTS)) {
    if (input[name] !== undefined) options[name] = input[name];
  }
  if (!policies.some((policy) => policy.id === options.policy)) {
    throw new RangeError('policy must be naive, local-key, or provider-key.');
  }
  for (const [name, range] of Object.entries(limits)) {
    const value = options[name];
    if (!Number.isSafeInteger(value) || value < range.min || value > range.max) {
      throw new RangeError(`${name} must be an integer from ${range.min} to ${range.max}.`);
    }
  }
  return options;
}

function initialState(options) {
  return {
    effects: 0,
    externalCalls: 0,
    crashesUsed: 0,
    local: { status: 'empty', owner: null },
    provider: { key: OPERATION_KEY, applied: false },
    actors: Array.from({ length: options.requests }, (_, index) => ({
      id: `delivery-${index + 1}`, pc: 'ready', retries: 0,
    })),
  };
}

function copyState(state) {
  return {
    effects: state.effects,
    externalCalls: state.externalCalls,
    crashesUsed: state.crashesUsed,
    local: { ...state.local },
    provider: { ...state.provider },
    actors: state.actors.map((actor) => ({ ...actor })),
  };
}

// All values that affect successor generation or the invariant are present.
// Histories and trace descriptions do not belong in the state identity.
function stateKey(state) {
  return [
    state.effects, state.externalCalls, state.crashesUsed,
    state.local.status, state.local.owner ?? '-', Number(state.provider.applied),
    ...state.actors.map((actor) => `${actor.pc}:${actor.retries}`),
  ].join('|');
}

/** Enumerate every enabled atomic transition in actor/action order. */
function successors(state, options) {
  const transitions = [];
  const add = (index, name, description, update) => {
    const next = copyState(state);
    update(next, next.actors[index]);
    transitions.push({ actor: state.actors[index].id, action: `${state.actors[index].id}:${name}`, description, next });
  };

  state.actors.forEach((actor, index) => {
    if (actor.pc === 'ready') {
      if (state.local.status === 'done') {
        add(index, 'observe-complete', 'Read the durable local acknowledgement; finish without calling the provider.',
          (_next, worker) => { worker.pc = 'done'; });
      } else if (options.policy === 'naive') {
        add(index, 'check', 'Read an incomplete local operation. This check does not reserve the right to apply it.',
          (_next, worker) => { worker.pc = 'calling'; });
      } else if (state.local.status === 'empty') {
        add(index, 'reserve', 'Atomically create a durable local intent and reserve it for this delivery.',
          (next, worker) => {
            next.local = { status: 'pending', owner: worker.id };
            worker.pc = 'calling';
          });
      } else if (state.local.owner === actor.id) {
        add(index, 'resume-intent', 'Recover an unresolved durable intent. Local state cannot tell whether its external effect already happened.',
          (_next, worker) => { worker.pc = 'calling'; });
      }
      // A different owner of a pending intent blocks this delivery. Waiting is
      // not a state-changing transition, and no lease expiry is modeled.
    } else if (actor.pc === 'calling') {
      const deduplicated = options.policy === 'provider-key' && state.provider.applied;
      const description = deduplicated
        ? 'Provider recognizes operation-1 and returns its existing receipt. No additional external effect is applied.'
        : options.policy === 'provider-key'
          ? 'Provider atomically records operation-1 and applies its external effect. The local acknowledgement is still absent.'
          : 'Provider applies an external effect without a provider idempotency key. The local acknowledgement is still absent.';
      add(index, 'apply', description, (next, worker) => {
        next.externalCalls += 1;
        if (!deduplicated) next.effects += 1;
        if (options.policy === 'provider-key') next.provider.applied = true;
        worker.pc = 'acknowledging';
      });
    } else if (actor.pc === 'acknowledging') {
      add(index, 'ack', 'Durably mark the local operation complete and finish this delivery.',
        (next, worker) => { next.local.status = 'done'; worker.pc = 'done'; });
    } else if (actor.pc === 'crashed') {
      add(index, 'retry', 'Restart this crashed delivery at the beginning; durable local and provider records survive.',
        (_next, worker) => { worker.pc = 'ready'; worker.retries += 1; });
    }

    // A crash erases the worker's volatile position, including any receipt.
    // It does not roll back either store, an external effect, or the model's
    // scheduler counters. Each crash enables at most one restart transition.
    if (state.crashesUsed < options.maxCrashes
        && (actor.pc === 'calling' || actor.pc === 'acknowledging')) {
      add(index, 'crash', 'Crash this worker and lose its volatile progress/receipt. Durable records and external effects survive.',
        (next, worker) => { next.crashesUsed += 1; worker.pc = 'crashed'; });
    }
  });
  return transitions;
}

function violationsFor(state) {
  return state.effects > 1 ? [{
    invariant: INVARIANT,
    message: `One logical operation applied ${state.effects} external effects; the invariant permits at most one.`,
  }] : [];
}

function initialStep(state) {
  return { step: 0, actor: 'system', action: 'initial', description: INITIAL_DESCRIPTION, state: copyState(state) };
}

function reconstructTrace(nodes, nodeIndex, finalTransition) {
  const reversed = [];
  for (let index = nodeIndex; nodes[index].parent !== -1; index = nodes[index].parent) {
    const node = nodes[index];
    reversed.push({ step: node.depth, ...node.transition, state: copyState(node.state) });
  }
  const trace = [initialStep(nodes[0].state), ...reversed.reverse()];
  if (finalTransition) {
    const { next, ...transition } = finalTransition;
    trace.push({ step: trace.length, ...transition, state: copyState(next) });
  }
  return trace;
}

// Safe/inconclusive traces are examples, never the evidence for the verdict.
// Prefer a completed run, then crash recovery with a repeated provider call.
function representativeScore(node) {
  return [
    Number(node.state.actors.every((actor) => actor.pc === 'done')),
    node.state.crashesUsed, node.state.externalCalls, node.depth,
  ];
}

function isBetterRepresentative(candidate, current) {
  const a = representativeScore(candidate);
  const b = representativeScore(current);
  for (let index = 0; index < a.length; index += 1) {
    if (a[index] !== b[index]) return a[index] > b[index];
  }
  return false;
}

/**
 * Breadth-first exploration of all reachable distinct states within maxDepth.
 * State-budget exhaustion is inconclusive. An exhausted depth boundary supports
 * only the explicitly stated depth-bounded safety result, never deeper paths.
 */
export function exploreWorkflow(input = {}) {
  const options = normalizeOptions(input);
  const nodes = [{ state: initialState(options), parent: -1, depth: 0, transition: null }];
  const visited = new Set([stateKey(nodes[0].state)]);
  let head = 0;
  let statesExpanded = 0;
  let transitionsExplored = 0;
  let maxDepthReached = 0;
  let representative = 0;
  let depthBoundaryStates = 0;
  let maxEffects = 0;

  const finish = (status, reason, trace, frontierRemaining, violationState = null) => {
    const depthLimited = depthBoundaryStates > 0;
    const completeWithinBounds = status === 'bounded-safe';
    const stateSpaceExhausted = completeWithinBounds && !depthLimited;
    const label = policies.find((policy) => policy.id === options.policy).label;
    const boundSentence = stateSpaceExhausted
      ? 'All reachable states of this finite model were checked under the declared delivery and crash bounds.'
      : completeWithinBounds
        ? `Every reachable state through ${options.maxDepth} atomic transitions was checked; deeper paths were not checked.`
        : status === 'counterexample'
          ? 'Breadth-first search found a shortest violating execution in this model.'
          : 'The state budget stopped exploration before every state within the depth bound could be checked.';
    return {
      version: VERSION,
      options: { ...options },
      policy: options.policy,
      label,
      status,
      summary: {
        statesExplored: statesExpanded,
        uniqueStatesVisited: visited.size,
        transitionsExplored,
        maxDepthReached,
        effects: violationState?.effects ?? maxEffects,
        traceLength: trace.length - 1,
        traceKind: status === 'counterexample' ? 'shortest-counterexample' : 'representative-execution',
      },
      trace,
      violations: violationState ? violationsFor(violationState) : [],
      assumptions: [
        `${options.requests} deliveries refer to one operation with the same payload and shared key ${OPERATION_KEY}.`,
        'Each transition is atomic; the scheduler explores every enabled interleaving without assuming fairness.',
        'Local reservation/acknowledgement and the provider ledger are durable, linearizable stores; actors are fail-stop.',
        'A pending local intent has one owner. Other deliveries wait, and only that owner may restart it; no lease expiry or owner takeover is modeled.',
        `There are at most ${options.maxCrashes} total worker crashes. Each crashed delivery can restart once per crash; no independent redelivery source is modeled.`,
        options.policy === 'provider-key'
          ? 'The provider atomically deduplicates and applies the effect for one shared key, retaining the record for the whole modeled execution.'
          : 'The external provider applies every call; local bookkeeping cannot roll back an external effect.',
      ],
      limitations: [
        'This is a synthetic finite model, not a test of a payment API or a production service.',
        'The invariant is at most one external effect. Eventual completion, delivery fairness, and exactly-once execution are not proved.',
        'Network partitions, delayed in-flight calls, failed storage writes, corruption, timeouts, leases, key expiry, payload conflicts, and provider failures are not modeled.',
        'A representative safe trace is illustrative; the verdict comes from state-space enumeration, not from that one trace.',
        boundSentence,
      ],
      frontierRemaining,
      proofScope: {
        invariant: INVARIANT,
        definition: 'effects <= 1 for the single logical operation',
        method: 'breadth-first search with exact labeled-state deduplication',
        requests: options.requests,
        maxCrashes: options.maxCrashes,
        maxDepth: options.maxDepth,
        maxStates: options.maxStates,
        completeWithinBounds,
        stateSpaceExhausted,
        depthBoundaryStates,
        shortestCounterexample: status === 'counterexample',
        stoppedBecause: reason,
        statement: boundSentence,
        livenessChecked: false,
      },
    };
  };

  while (head < nodes.length) {
    const nodeIndex = head++;
    const node = nodes[nodeIndex];
    statesExpanded += 1;
    const enabled = successors(node.state, options);
    if (node.depth === options.maxDepth) {
      if (enabled.length) depthBoundaryStates += 1;
      continue;
    }
    for (const transition of enabled) {
      transitionsExplored += 1;
      maxDepthReached = Math.max(maxDepthReached, node.depth + 1);
      maxEffects = Math.max(maxEffects, transition.next.effects);
      // Checking before the storage cap means a real observed violation never
      // becomes an inconclusive result merely because its node cannot be saved.
      if (transition.next.effects > 1) {
        return finish('counterexample', 'invariant-violation',
          reconstructTrace(nodes, nodeIndex, transition), nodes.length - head + depthBoundaryStates + 1,
          transition.next);
      }
      const key = stateKey(transition.next);
      if (visited.has(key)) continue;
      if (visited.size === options.maxStates) {
        return finish('inconclusive', 'state-budget', reconstructTrace(nodes, representative),
          nodes.length - head + depthBoundaryStates + 1);
      }
      visited.add(key);
      const { next, ...action } = transition;
      const child = { state: next, parent: nodeIndex, depth: node.depth + 1, transition: action };
      nodes.push(child);
      if (isBetterRepresentative(child, nodes[representative])) representative = nodes.length - 1;
    }
  }
  return finish('bounded-safe', depthBoundaryStates ? 'depth-bound' : 'model-exhausted',
    reconstructTrace(nodes, representative), depthBoundaryStates);
}

function equalData(actual, expected) {
  if (actual === expected) return true;
  if (actual === null || expected === null || typeof actual !== 'object' || typeof expected !== 'object') return false;
  if (Array.isArray(actual) !== Array.isArray(expected)) return false;
  const actualKeys = Object.keys(actual);
  const expectedKeys = Object.keys(expected);
  return actualKeys.length === expectedKeys.length
    && expectedKeys.every((key) => Object.hasOwn(actual, key) && equalData(actual[key], expected[key]));
}

/** Recompute a trace from its action IDs; never trust its submitted snapshots. */
export function replayTrace(trace, input = {}) {
  const options = normalizeOptions(input);
  if (!Array.isArray(trace) || trace.length === 0) throw new TypeError('trace must be a non-empty array including initial step 0.');
  if (trace.length > options.maxDepth + 1) throw new RangeError('Trace action count exceeds maxDepth.');
  let state = initialState(options);
  if (!equalData(trace[0], initialStep(state))) throw new ValidationError('Trace mismatch at step 0: expected the canonical initial state.');
  for (let step = 1; step < trace.length; step += 1) {
    const supplied = trace[step];
    const transition = successors(state, options).find((candidate) => candidate.action === supplied?.action);
    if (!transition) throw new ValidationError(`Trace action is not enabled at step ${step}: ${String(supplied?.action)}.`);
    const { next, ...action } = transition;
    const expected = { step, ...action, state: next };
    if (!equalData(supplied, expected)) throw new ValidationError(`Trace mismatch at step ${step}: actor, description, step number, or state was changed.`);
    state = next;
  }
  return { valid: true, version: VERSION, steps: trace.length - 1, finalState: copyState(state), violations: violationsFor(state) };
}
