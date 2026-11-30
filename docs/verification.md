# Verification report · 1.0.0

Recorded on 2026-11-30. This report distinguishes executable checks, browser observations, measurements, and unverified production claims. The implementation and targeted review were AI-assisted.

## Automated checks

The combined `npm test` suite contains **48 passing tests**:

| Area | Tests | Examples of behavior verified |
| --- | ---: | --- |
| SplitTrace engine | 25 | Strict parsing, Unicode normalization, exact Jaccard boundaries, transitive components, locked constraints, witness paths, input/edge caps, permutation invariance, seeded graph invariants |
| RetryScope engine | 12 | Known shortest failures, crash recovery, provider deduplication, depth/state bounds, deterministic enumeration, replay tampering |
| HTTP adapter | 8 | Engine parity, repaired identity preservation, versioned replay, invalid input, actual body-size limit, content types, methods, static route dispatch |
| CLI | 3 | Real files, quality-gate exits, version checks, linked-output protection, exact input preservation, replay round trips |

Local tests ran on Node v24.22.3, Linux x64. GitHub Actions subsequently passed all 48 tests on Node v22.23.5, Ubuntu, for [commit 03bbe40](https://github.com/FurkanT06/engineering-lab/commit/03bbe406e820a3d235a24bc37b926e5ec7e17072). The [successful run](https://github.com/FurkanT06/engineering-lab/actions/runs/46463105891) also passed dependency installation, build, artifact validation, and benchmarks. macOS and Windows execution remain unverified.

`npm run validate` imports the actual bundled ESM Worker, checks its default `fetch` export, serves the embedded application assets, verifies a source download and fingerprint, and executes a real engine through the bundled API adapter. Browser JavaScript was separately checked with `node --check`.

## Browser workflows observed

The application was exercised in Chrome through the managed preview:

- The 32-record synthetic fixture loaded and produced its real audit.
- Repair changed 16 assignments, reduced leaking groups from 5 to 1, and displayed the unresolved lock conflict and relationship witness.
- A custom two-record CSV produced one exact cross-split duplicate group.
- Editing inputs marked the previous result stale and disabled stale repair/export actions.
- An empty dataset displayed a validation error instead of a clean report.
- All three retry policies were compared under identical bounds.
- Counterexample traces stepped between initial and final states; replay matched every supplied state snapshot.
- The provider-key trace reused an external effect after a crash, with its bounded proof scope visible.
- A one-state budget displayed an inconclusive result.
- General interpretation notes were expandable while an actual lock conflict remained visible.

Responsive rendering was checked with same-origin iframe viewports of 390 and 768 pixels. Their available document widths were 375 and 753 pixels after scrollbars; both had matching `scrollWidth` and `clientWidth`, with no horizontal document overflow. The narrower layout also completed repair, retry-policy comparison, and replay. These are browser viewport checks, not physical-device or cross-browser certification.

## HTTP requests observed

The API console issued actual same-origin POST requests through the preview server:

| Route | Observed result |
| --- | --- |
| `/api/split/audit` | HTTP 200; two synthetic duplicate records formed one leaking group |
| `/api/split/repair` | HTTP 200; that group's post-repair leakage count was zero |
| `/api/retry/explore` | HTTP 200; local-key, one delivery, one crash yielded a six-action counterexample |
| `/api/retry/replay` | HTTP 200; all six exported actions replayed with the expected final violation |
| `/api/retry/replay` with an unsupported version | HTTP 400 and `version_mismatch` |

The console displays measured request duration for inspection, but those individual browser round trips are not treated as a performance benchmark.

## Reproducible algorithm measurements

The complete raw report is [benchmark.json](benchmark.json). The harness uses one warmup and five sequential samples per case. The recorded environment was Node v24.22.3 on Linux x64, Intel Xeon Platinum 8573C. Shared-machine load, JIT warmup, workload details, and the small sample count limit performance conclusions.

| Synthetic workload | Result | Median in-process duration |
| --- | --- | ---: |
| 500 records containing 250 duplicate pairs: audit | Found all 250 planted cross-split groups | 36.628 ms |
| Same records: repair and fresh re-audit | Zero remaining groups crossing splits under the enabled rules | 64.161 ms |

This workload is deliberately synthetic. It establishes reproducibility on the defined fixture, not detection recall on real data or an accuracy improvement for an ML model. There is no network in these timings and no throughput or service-level claim.

With the common RetryScope configuration (2 deliveries, 1 crash, depth 14, 12,000-state budget), the naive model finds a four-action counterexample, the local-key model finds a six-action counterexample, and the provider-key model exhausts its finite graph at 33 states with one external effect. The larger provider configuration of 4 deliveries, 3 crashes, and depth 40 exhausts 473 states and 684 transitions. These counts describe this particular model, not a real distributed service.

## Source and review

[review-findings.md](review-findings.md) records reproduced defects and their checked corrections, including filesystem output aliases, empty-input quality gates, replay version mismatch, and packaging requirements.

A generated source archive was extracted into a fresh temporary directory. Its file set and SHA-256 fingerprint were recomputed, both CLIs ran without installed dependencies, and rebuilding with the existing esbuild dependency linked in reproduced the same archive. The portable archive omitted the private Site identity and generated a neutral hosting manifest. This was a reused-dependency build test, not a fresh network install on another machine.

The build exposes `/source-manifest.json` and `/api/health` so the current source fingerprint can be inspected. Final hosting status is established by the deployment service separately from these local and preview checks.

## Practical boundaries

SplitTrace checks only the selected lexical and group relationships, accepts at most 500 records and 25,000 edges, and uses a soft balancing heuristic. RetryScope checks one explicit finite state model and one safety invariant. Neither tool has external user-adoption evidence, a production security audit, a real-model accuracy study, or a hiring-outcome study. Those are future validation opportunities, not current achievements.
