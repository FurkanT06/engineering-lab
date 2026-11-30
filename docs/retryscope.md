# RetryScope: what is being checked

RetryScope is a dependency-free, deterministic state-space explorer for **one
logical operation delivered to several workers**. It models an external effect,
local durable bookkeeping, worker crashes, and restart. It makes no network
calls and does not charge, refund, or contact a payment provider.

The checked safety invariant is:

> At most one external effect is applied for the logical operation.

This is deliberately narrower than “exactly once.” Completion and fairness are
not checked, and no verdict establishes a production provider's behavior.

## Run and replay

```js
import { exploreWorkflow, replayTrace } from '../engines/retryscope.mjs';

const result = exploreWorkflow({
  policy: 'local-key',
  requests: 2,
  maxDepth: 14,
  maxStates: 12000,
  maxCrashes: 1,
});

console.log(result.status, result.proofScope.statement);
const replay = replayTrace(result.trace, result.options);
console.log(replay.valid, replay.finalState.effects);
```

The same module runs in Node, a browser module worker, and an ES-module server
worker. It uses no platform-specific APIs. A UI should execute exploration in a
worker to keep its main thread responsive.

```sh
node --test tests/retryscope.test.mjs
```

`fixtures/retryscope-demo.json` contains actual deterministic exploration results
for the exported demo scenarios, including their options and replayable traces.
These are modeled examples, not observed production incidents or measurements.

## Input bounds

| Option | Default | Accepted values | Meaning |
| --- | --- | --- | --- |
| `policy` | `naive` | `naive`, `local-key`, `provider-key` | Transition rules described below |
| `requests` | 2 | Integer 1–4 | Duplicate deliveries of **the same** logical operation and payload |
| `maxDepth` | 14 | Integer 0–40 | Maximum number of atomic transitions from the initial state |
| `maxStates` | 12000 | Integer 1–20000 | Maximum number of distinct states retained in the search |
| `maxCrashes` | 1 | Integer 0–3 | Total worker crashes across the whole execution |

All options are optional. `undefined` values use defaults. Unknown option names,
arrays, non-plain objects, nonintegers, and values outside these caps are
rejected. Input errors use `TypeError` or `RangeError`; replay inconsistencies
use the exported `ValidationError` class with `name === 'ValidationError'`.

There is no wall-clock cutoff: the same options yield the same exploration,
counterexample, and counts. Every retained state enables at most
`2 * requests` transitions, so the absolute transition-work bound is
`2 * requests * maxStates` (at most 160,000). The retained state cap bounds
memory use; a complete tree of trace histories is never stored. Trace parent
pointers are reconstructed only when returning a result.

## State and atomic transitions

Every state has:

- `effects`: how many times the external effect has actually occurred.
- `externalCalls`: how many provider calls have completed; a deduplicated call
  increments this counter but does not increment `effects`.
- `crashesUsed`: the scheduler's total consumed crash allowance.
- `local`: a durable `empty`, `pending`, or `done` record and an owner ID.
- `provider`: the fixed key `operation-1` and whether its durable ledger has
  recorded the operation. Only `provider-key` consults or changes this ledger.
- `actors`: labeled deliveries, each with a volatile program position (`pc`)
  and a restart counter. The restart counter is model instrumentation, not an
  application database field.

Every transition changes exactly one actor. Local reservation, provider effect,
local acknowledgement, crash, and retry are **separate** transitions. In
particular, local acknowledgement is not atomic with an external effect.

| Worker position | Enabled transition | Result |
| --- | --- | --- |
| `ready`, local `done` | `observe-complete` | Finish without an external call |
| `ready`, naive policy, local not `done` | `check` | Remember incomplete state; proceed to `calling` without reserving anything |
| `ready`, keyed policy, local `empty` | `reserve` | Atomically create pending intent owned by this actor; proceed to `calling` |
| `ready`, keyed policy, pending intent owned by this actor | `resume-intent` | Recover unresolved intent and proceed to `calling` |
| `ready`, keyed policy, pending intent owned by another actor | None | Wait for that owner's acknowledgement or recovery |
| `calling` | `apply` | Complete a provider call; proceed to `acknowledging` |
| `acknowledging` | `ack` | Write local `done`; finish this actor |
| `calling` or `acknowledging`, crash allowance remains | `crash` | Erase volatile progress/receipt; preserve both durable stores and all effects |
| `crashed` | `retry` | Restart at `ready`, increment the actor's retry counter |
| `done` | None | This delivery does not spontaneously restart |

One crash enables one retry, and there are no independent retries or new
deliveries beyond these bounds. Multiple crashes can affect the same worker.
An unresolved intent retains its owner across restart; there is no lease
expiry, owner replacement, or competing recovery process. A scheduler may
choose any enabled transition. No fairness assumption forces it to choose a
retry, and waiting/stuttering steps are not represented.

### `naive`: check, then act

The local completion flag is durable, but the read does not reserve anything.
Two actors can read incomplete state and both call the provider. An actor that
already passed its check does not recheck before the call. Each call applies
an effect, even if another actor acknowledged in the meantime.

With two deliveries and no crash, a shortest counterexample has four actions:
two checks and two effects, interleaved before completion can stop both calls.
The exact returned interleaving is deterministic.

### `local-key`: durable reservation with unresolved-intent retry

An atomic local reservation prevents concurrent owners of the same pending
operation. A duplicate delivery waits. However, if the owner crashes after its
external effect but before the local acknowledgement, its restarted process
sees only a pending intent. This policy retries that unresolved call, causing
another effect at the unprotected provider.

For one delivery and one possible crash, a shortest violating trace is:

```text
reserve → apply → crash → retry → resume-intent → apply
```

This is a property of the modeled recovery policy. A policy that permanently
refused to retry ambiguous intents could avoid this duplicate at the expense
of potentially abandoning work. RetryScope does not evaluate that alternative
or prove eventual completion.

### `provider-key`: durable reservation plus shared provider ledger

All retries use the same operation key and payload. The provider atomically
checks its durable ledger and applies the effect only when the key is absent.
Repeated calls return the existing receipt. A crash can erase the worker's
receipt without erasing this provider ledger.

The safety result is conditional on that atomic provider behavior and record
retention. It does not establish that a particular external API implements
these semantics, or that its record lasts long enough for real retries.

## Search algorithm and why the counterexample is shortest

The explorer starts with one initial state and performs breadth-first search.
Actors are enumerated in delivery order. A normal operation precedes its
optional crash in transition enumeration. Each successor is checked against
the invariant before being deduplicated and retained.

A canonical key contains the effect/call counts, crash allowance consumed,
local record, provider ledger, and every labeled actor's program position and
retry count. Actor names and the operation key are fixed by the options. Trace
history and descriptions do not affect successor behavior and are not in the
state identity. No actor-symmetry reduction or heuristic pruning is performed.

The first discovered path to a state is a shortest one. Reaching that same
state later cannot expose a new behavior: all behavior-relevant data is in the
state, and the shortest path leaves at least as much of the depth budget.
Breadth-first ordering therefore makes the first violating successor a
shortest counterexample in **number of modeled atomic actions**, not elapsed
time, probability, or real-world instructions.

If the state cap would discard a new nonviolating successor, exploration
stops immediately as inconclusive. It does not silently skip states and then
claim that a later counterexample is globally shortest. A violation already
observed on that next edge still returns a counterexample.

## Interpret the result carefully

| Status | What has been established |
| --- | --- |
| `counterexample` | A replayable violating path exists; breadth-first search found a shortest one in the model. |
| `bounded-safe`, `stateSpaceExhausted: true` | All states reachable under the selected delivery/crash assumptions were checked; the depth cap left no frontier. |
| `bounded-safe`, `stateSpaceExhausted: false` | Every state reachable in at most `maxDepth` actions was checked; paths beyond that depth remain outside the result. |
| `inconclusive` | The state-storage cap interrupted exploration; no safety claim is supported for the full declared depth bound. |

For example, depth 3 cannot contain the naive four-action failure. It correctly
returns **safe only through depth 3**, with a nonzero depth frontier. Depth 4
finds the bug. A depth-zero result checks only the initial state and is not a
useful production assurance. The UI must show `proofScope.statement` with a
safe verdict and must not hide the depth/crash bounds.

`proofScope.completeWithinBounds` is true only for bounded-safe results.
`proofScope.stateSpaceExhausted` additionally distinguishes closed finite-model
exploration from a depth cutoff. `livenessChecked` is always false.

### Counts and trace conventions

- `summary.statesExplored`: unique retained states taken from the BFS queue
  and inspected, including states at the depth boundary.
- `summary.uniqueStatesVisited`: all unique states retained, including queued
  states not yet inspected at an early stop. A failing successor is checked
  and returned directly rather than retained.
- `summary.transitionsExplored`: successor transitions examined within the
  depth bound, including edges leading to an already retained state.
- `summary.maxDepthReached`: deepest successor examined or retained, even if
  the storage budget prevents retention of that last successor.
- `summary.effects`: maximum effect count encountered, not an estimate or a
  total across different simulated runs.
- `summary.traceLength`: number of actions; the trace additionally contains
  the initial state at step 0.
- `frontierRemaining`: retained depth-boundary states plus pending BFS states;
  an early stop additionally counts its interrupted current state. This is a
  search-frontier count, **not** the number of all unknown deeper states or
  possible executions.

The trace action IDs (for example `delivery-1:reserve`) are stable replay
instructions. Each entry also contains actor, description, step number, and
a complete state snapshot. A counterexample trace ends at the first duplicate
effect. A safe/inconclusive result instead returns an illustrative execution,
preferring completed work and crash recovery with repeated provider calls.
The illustrative trace is not what proves safety; enumeration does.

`replayTrace` reconstructs the initial state and computes each action afresh.
It rejects disabled actions, altered state, missing steps, actor changes, and
changed descriptions. Object-key order does not matter. Replay does not trust
the submitted snapshots and does not turn one valid trace into an exhaustive
safety result. Save `version` and `options` alongside exported traces; results
from a different model version should be regenerated rather than silently
reinterpreted.

## Interview walkthrough

Start by finding the naive race with no crashes. Explain the atomicity gap
between checking a flag and applying an effect. Switch to local reservation
and demonstrate that the concurrent race disappears when crashes are disabled.
Then allow one crash and replay the unresolved-intent failure. Finally, switch
to provider deduplication and explain the durable state that makes replay safe.

Be ready to explain why global visited-state deduplication preserves the
depth-bounded search, why crash counters belong in the state key, and why
excluding delayed in-flight network calls limits the result. Demonstrating a
tiny state cap and a shallow depth cap is part of explaining the tool, not a
failure to hide. Future model extensions should change the transition rules
and add counterexamples/tests before making stronger claims.
