# Engineering Lab

[![Engineering checks](https://github.com/FurkanT06/engineering-lab/actions/workflows/check.yml/badge.svg)](https://github.com/FurkanT06/engineering-lab/actions/workflows/check.yml)

**SplitTrace** finds related records that cross dataset splits. **RetryScope** finds ways a retried operation can happen twice. Both tools run the same JavaScript algorithms in the browser, over HTTP and from the command line.

[Product tour](docs/product-tour.md) · [Run locally](#run) · [HTTP API](docs/api.md) · [48 automated tests](docs/verification.md)

## SplitTrace

A training example can share an author with a second record that duplicates a test example. Moving just the duplicate can leave the split contaminated. SplitTrace joins related records into groups, proposes assignments that keep each group together and shows the path between conflicting locked assignments.

In the [synthetic benchmark](docs/benchmark.json), the audit found **250 planted duplicate pairs across 500 records**. A second audit found **zero crossing groups** after repair under the configured rules. The smaller [interactive example](fixtures/splittrace-demo.json) includes a conflict that cannot be resolved without changing a lock.

[How grouping works](docs/splittrace.md) · [Source](engines/splittrace.mjs) · [Tests](tests/splittrace.test.mjs)

## RetryScope

A worker sends a request to a provider and crashes before recording success. What happens when another worker retries? RetryScope explores possible action sequences with breadth-first search and returns a shortest failing trace when it finds one.

| Policy | Result for one operation, two deliveries and at most one crash |
| --- | --- |
| No deduplication | A duplicate effect is possible in 4 actions |
| Local key | A duplicate effect is possible in 6 actions |
| Provider key | All 33 reachable states checked with no duplicate effect |

These results apply to the finite model and its assumptions. Try changing the crash limit and replaying a trace.

[Model and limits](docs/retryscope.md) · [Source](engines/retryscope.mjs) · [Recorded traces](fixtures/retryscope-demo.json) · [Tests](tests/retryscope.test.mjs)

## Related projects

This repository also contains the original versions of two standalone services. Each has its own build and tests.

| Standalone repository | What to try | Original directory |
| --- | --- | --- |
| [MatchLedger](https://github.com/FurkanT06/matchledger) | Restart a C++ order book after a crash and retry through a Java gateway | [matchledger](matchledger/README.md) |
| [KnownThen](https://github.com/FurkanT06/knownthen) | Compare a historical prediction’s inputs with later corrections in SQLite | [knownthen](knownthen/README.md) |

## Run

For SplitTrace and RetryScope, use Node.js 22+, npm, and **GNU tar** for packaging (Linux/WSL, or GNU tar installed as `gtar` on macOS with `LAB_TAR=gtar`). The engines and CLI have no runtime dependencies. `esbuild` is the pinned build-only dependency.

```sh
npm ci
npm test
npm run build
npm run validate
npm start
```

Open `http://localhost:3000`. `npm run dev` serves the built artifact and picks up a new artifact after `npm run build`. Rebuild after editing the frontend. `PORT=4000 npm start` changes the port.

To try the CLI alone, skip the frontend dependencies and run these commands from the repository root.

```sh
node cli/lab.mjs split audit fixtures/splittrace-demo.json --output audit.json
node cli/lab.mjs split repair fixtures/splittrace-demo.json --output repair.json --csv proposed-splits.csv
node cli/lab.mjs retry explore --policy local-key --output counterexample.json
node cli/lab.mjs retry replay counterexample.json
node cli/lab.mjs retry explore --policy provider-key --fail-on-violation
```

For CI, `--fail-on-leak` and `--fail-on-violation` distinguish quality findings from invalid input. See `node cli/lab.mjs --help` for exit codes. The CLI writes repair proposals to the destinations you specify and rejects attempts to overwrite the input.

## Architecture

```mermaid
flowchart TD
  UI[Browser workbench] --> BW[Browser Worker]
  CLI[Node CLI] --> E[Shared pure engines]
  API[Stateless HTTP API] --> E
  BW --> E
  E --> S[Split graph and repair]
  E --> R[Bounded state explorer]
  S --> O[JSON and CSV evidence]
  R --> O
```

`engines/` contains all domain algorithms. The browser imports those same modules, with no separate mock implementation. `worker/app.mjs` adapts the engines to HTTP. `cli/lab.mjs` adapts them to files and quality gates. The build bundles one deployable ESM Worker and embeds the frontend, docs, fixtures, and a downloadable source archive.

Browser analyses run in a module Worker so the main interface remains responsive. Dataset contents are not uploaded by the workbench. Settings may be saved locally; data and results are not silently persisted. The optional API processes a submitted body in memory without application storage. The hosting platform can still record ordinary request metadata.

## What to inspect

| Area | Entry point | Engineering evidence |
| --- | --- | --- |
| Dataset integrity | `engines/splittrace.mjs` | Input validation, normalization, exact Jaccard, union-find, hard-lock conflicts, witness paths, deterministic heuristic assignment |
| Reliability model | `engines/retryscope.mjs` | Explicit transitions, durable/volatile state separation, BFS, visited-state deduplication, bounded proof scope, checked replay |
| Backend | `worker/app.mjs` | Shared domain logic, bounded streaming input, structured errors, content types and security headers |
| CLI | `cli/lab.mjs` | Real file processing, deterministic exports, quality-gate exit codes, safe output destinations |
| Build | `scripts/build.mjs` | Pinned bundler, deterministic source archive, SHA-256 source manifest, self-contained Worker |
| Verification | `tests/` | Known failures, invariant checks, parser edges, determinism, lock handling, replay tampering, API/CLI contracts |
| Reproducible measurements | `scripts/benchmark.mjs` | Synthetic workload definition, warmup, five samples, hardware/runtime disclosure |

## Documentation

- [SplitTrace algorithms and limits](docs/splittrace.md)
- [RetryScope state model and limits](docs/retryscope.md)
- [HTTP API](docs/api.md)
- [Product tour](docs/product-tour.md)
- [Architecture decisions](docs/architecture-decisions.md)
- [Sources and prior work](docs/prior-work.md)
- [Verification report](docs/verification.md)
- [Focused review findings and fixes](docs/review-findings.md)

`npm run bench` prints a fresh measurement report. Compare it with the [recorded baseline](docs/benchmark.json) for the synthetic workloads. The browser and HTTP API have different overheads from in-process Node measurements.

## Reproducibility and deployment

`/source-manifest.json` lists the packaged source files and their combined SHA-256 fingerprint. `/api/health` reports that same fingerprint. `/downloads/engineering-lab-source.tar.gz` provides the portable source with no credentials or Site-specific hosting identifier. A downloaded copy can build and run locally without a Site account.

The hosted artifact is a standard Worker ES module exporting `fetch`. A Node adapter is included for local use. The API console at `/api-console.html` sends explicit requests to the real same-origin endpoints; `/api` remains a JSON contract summary. This GitHub source copy intentionally omits private hosting identities and ignores `.openai/`. Local builds generate a neutral hosting manifest without requiring a Site account. Configure deployment identity separately when connecting this repository to a hosting service.


## Scope and provenance

These tools were developed with AI assistance. The examples use synthetic data. SplitTrace checks the enabled relationships and RetryScope checks a bounded model. Neither tool has undergone a production security audit.

The [original Node.js 22 run](https://github.com/FurkanT06/engineering-lab/actions/runs/46463105891) passed the tests, build, artifact validation and benchmarks. See the [verification report](docs/verification.md) for the environment and limits. This repository includes no open-source license.
