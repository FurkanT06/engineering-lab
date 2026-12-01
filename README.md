# Engineering Lab

Four inspectable portfolio tools for matching and persistence, data integrity, historical reconstruction, and reliability analysis.

## MatchLedger · Java 21 / C++20 / Python

[**Open the MatchLedger project →**](matchledger/README.md)

MatchLedger is a bounded durable matching service with a Java HTTP gateway, an original C++ price/time engine and synced command journal, and an independent Python reference model. It makes idempotent retries, queue limits, deadline uncertainty, crash recovery, and honest performance measurements directly inspectable.

Start with the [actual crash/recovery demo](matchledger/scripts/demo.py), [verification evidence](matchledger/docs/VERIFICATION.md), [eight-repository source review](matchledger/docs/SOURCE_REVIEW.md), and [interview guide](matchledger/docs/INTERVIEW_GUIDE.md). It is a separate local Java/native service; the Node/Worker application below does not host it.

## KnownThen · Python / SQL / FastAPI

[**Open the KnownThen project →**](knownthen/README.md)

KnownThen reconstructs historical feature values under source-declared knowledge cutoffs, compares them with retrospective event-time results, and explains late arrivals, corrections, and retractions. It includes an immutable SQLite ledger, data contracts and quarantine, revision-first SQL, a persistent API and local dashboard, a CLI, frozen replay manifests, an independent Python oracle, and a reproducible synthetic benchmark.

The recorded workload checks 12,000 revisions and 600 output cells per mode against that oracle. [Source research](knownthen/docs/reverse-engineering.md), [raw measurements](knownthen/docs/benchmark.json), and [résumé/interview guidance](knownthen/docs/resume-and-interviews.md) make its claims reviewable. This is a separate local Python service; the Node/Worker application below does not host it.

## SplitTrace & RetryScope · JavaScript

Two inspectable engineering tools with a shared interactive workbench, real command-line interfaces, stateless HTTP APIs, deterministic reports, and automated checks.

**SplitTrace** audits text dataset splits and proposes group-aware repairs. Its distinguishing focus is explainability: exact/lexical-near duplicate and author/thread relationships form a graph; connected components stay together; incompatible locked records produce a witness path instead of an invented solution.

**RetryScope** explores a small state-machine model of concurrent duplicate deliveries, worker crashes, and external side effects. It finds shortest duplicate-effect counterexamples using breadth-first search and exports replayable traces. Three policies make the local-acknowledgment crash window and the role of provider idempotency visible.

These are portfolio/research prototypes, with explicit bounds. Neither tool is a universal data-quality system, a live-service verifier, a claim of global novelty, or a guarantee about hiring outcomes. All bundled dataset examples are synthetic. No accuracy lift, production traffic, external users, or commercial impact is claimed.

## Run

Requires Node.js 22+, npm, and **GNU tar** for packaging (Linux/WSL, or GNU tar installed as `gtar` on macOS with `LAB_TAR=gtar`). The engines and CLI have no runtime dependencies. `esbuild` is the pinned build-only dependency.

```sh
npm ci
npm test
npm run build
npm run validate
npm start
```

Open `http://localhost:3000`. `npm run dev` serves the built artifact and picks up a new artifact after `npm run build`. This is intentionally an explicit build loop, not a framework hot-reload server. `PORT=4000 npm start` changes the port.

You can use the engines or CLI without installing the frontend build dependency:

```sh
node cli/lab.mjs split audit fixtures/splittrace-demo.json --output audit.json
node cli/lab.mjs split repair fixtures/splittrace-demo.json --output repair.json --csv proposed-splits.csv
node cli/lab.mjs retry explore --policy local-key --output counterexample.json
node cli/lab.mjs retry replay counterexample.json
node cli/lab.mjs retry explore --policy provider-key --fail-on-violation
```

For CI, `--fail-on-leak` and `--fail-on-violation` distinguish quality findings from invalid input. See `node cli/lab.mjs --help` for exit codes. Repairs are proposals; the CLI only writes the destinations you explicitly provide and rejects overwriting the input.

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
- [Interview walkthrough and honest résumé use](docs/resume-and-interviews.md)
- [Sources and prior work](docs/prior-work.md)
- [Verification report](docs/verification.md)
- [Focused review findings and fixes](docs/review-findings.md)

`npm run bench` prints a fresh measurement report. The versioned baseline, when present, is `docs/benchmark.json`. Its results are local measurements on synthetic workloads, not an SLA. The browser and HTTP API have different overheads from in-process Node measurements.

## Reproducibility and deployment

`/source-manifest.json` lists the packaged source files and their combined SHA-256 fingerprint. `/api/health` reports that same fingerprint. `/downloads/engineering-lab-source.tar.gz` provides the portable source with no credentials or Site-specific hosting identifier. A downloaded copy can build and run locally without a Site account.

The hosted artifact is a standard Worker ES module exporting `fetch`. A Node adapter is included for local use. The API console at `/api-console.html` sends explicit requests to the real same-origin endpoints; `/api` remains a JSON contract summary. This GitHub source copy intentionally omits private hosting identities and ignores `.openai/`. Local builds generate a neutral hosting manifest without requiring a Site account. Configure deployment identity separately when connecting this repository to a hosting service.

## Scope and provenance

This implementation was created with AI assistance. Keep that provenance honest and describe only contributions and measurements you can explain. It has not received an independent production security audit, been deployed to process customer data, or accumulated external usage. The tools deliberately make assumptions and limitations visible so claims remain inspectable.

The source is private/unlicensed by default. Choose an appropriate license before distributing it as an open-source project. [GitHub Actions passed](https://github.com/FurkanT06/engineering-lab/actions/runs/46463105891) tests, build, artifact validation, and benchmarks on Node 22.23.5 for the initial uploaded source commit. See the verification report for the exact evidence and platform limits.
