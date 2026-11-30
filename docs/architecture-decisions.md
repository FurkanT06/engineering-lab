# Architecture decisions

## 1. Shared deterministic engines

Each project has a pure JavaScript module used by browser, CLI, and HTTP. This avoids a common demo failure: an attractive frontend reporting results unrelated to the backend implementation. Inputs and options determine algorithmic outputs; elapsed times are measured by an external harness and are not included in equality checks.

Tradeoff: JavaScript and a browser-friendly dependency footprint limit the scale and model sophistication. A future Python adapter or Arrow/Parquet ingestion layer can consume the stable JSON report contract without changing the meaning of the algorithms.

## 2. Explicit work bounds

SplitTrace uses exact pairwise lexical similarity on small datasets. That is simple to inspect and avoids treating an approximate candidate method as a complete detector. It has hard record and text limits. Larger data calls for streaming ingestion, a scalable candidate index, and measured recall against exact comparisons on a validation subset.

RetryScope searches a finite state model. A depth bound defines the safety claim; exhausting a resource budget before that scope has been explored yields an inconclusive result. Neither wall-clock randomness nor a hidden sampling step changes the result.

## 3. Hard constraints versus soft goals

A user's locked split assignment is a hard constraint. Whole-component assignment is possible only if a connected component has at most one distinct locked split. Incompatible locks are presented with a real relationship path; the tool does not relax them without saying so. Balance targets are soft goals achieved with a deterministic heuristic, not an integer-programming optimum.

Changing an evaluation split changes the experiment. Repairs should produce a new dataset version before model selection. A previously inspected or trained-on holdout does not become pristine merely because a manifest is repaired.

## 4. Model clarity over live-system claims

RetryScope's policies are executable state machines representing design patterns. It does not infer an application's behavior from source code or monitor a real payment processor. The provider-key policy assumes an atomic, durable external idempotency ledger with stable keys and unchanged payloads. Real systems add retention windows, provider outages, multiple operations, lease races, payload conflicts, and recovery procedures. A successful bounded run cannot certify those unmodeled behaviors.

## 5. Local workbench, optional stateless API

The browser runs analyses in a dedicated module Worker. Uploaded files stay in that browser execution path. HTTP endpoints support scripts and integrations using the identical engines. Neither interface needs accounts or a database for its domain computation. Adding a fake persistence layer would not improve the core algorithms; multi-user version management is a separate product decision.

## 6. Evidence exports

Reports include configuration, fingerprints, split changes, conflicts, or replay steps. The build also exposes a SHA-256 source manifest. SplitTrace's internal dataset fingerprint is a convenient deterministic identifier, not a cryptographic signature; the build fingerprint is SHA-256. Neither substitutes for authenticated provenance or a signed release.

## 7. Deployment and portability

One ESM Worker contains the domain APIs and text assets. A Node adapter serves the same bundle locally. The distributable source omits the private deployment identity and secrets. A pinned build dependency and lockfile support reproducible installation, while engines and CLI run with Node's standard library alone.
