# Resume projects and interview guide

Prepared on 2026-11-30.

## Engineering Project Resume Kit

Use the two entries below as the default Projects section. Put RetryScope first for backend roles and SplitTrace first for ML evaluation or data-quality roles. Both tools belong to the same Engineering Lab repository and share infrastructure.

The initial implementation was generated with AI assistance. These entries describe the software and recorded results. They do not claim that you independently implemented, reviewed, or tested the code. Keep the AI-assisted project label and describe your own later contributions specifically.

### SplitTrace Dataset Split Integrity

AI-assisted personal project | Nov 2026 | JavaScript, Node.js, Web Workers, HTTP APIs

- Audits train/validation/test splits using exact and lexical near-duplicate text plus author/thread relationships, with union-find components and explainable repair proposals.
- Detected 250 planted cross-split duplicate groups in 500 synthetic records; repair and re-audit left zero crossing groups under the configured rules.
- Shares one JavaScript engine across a browser workbench, CLI, and HTTP API; preserves locked assignments and reports witness paths for incompatible constraints.

### RetryScope Retry and Idempotency Explorer

AI-assisted personal project | Nov 2026 | JavaScript, Node.js, HTTP APIs, GitHub Actions

- Explores concurrent deliveries, crashes, and three idempotency policies with breadth-first search, returning shortest traces that violate an at-most-one-effect invariant.
- Reproduced four-action and six-action duplicate-effect failures; exhausted all 33 reachable provider-key states without a violation under two-delivery, one-crash bounds.
- Exports replayable JSON traces, checks recorded state snapshots, and distinguishes counterexamples, bounded safety, and inconclusive exploration.

Shared validation: 48 automated tests across both engines, HTTP API, and CLI; GitHub Actions passed tests, build, artifact validation, and benchmarks on Node.js 22.

Source: https://github.com/FurkanT06/engineering-lab. Evidence was checked against code commit 03bbe40 and its successful GitHub Actions run on 30 November 2026. [1-5]

### How to use the entries

Keep two or three bullets per project. Use one role-specific replacement from the next page when it better matches an application. If space permits only one entry, use the combined version. Use Nov 2026 as the date; extend it to Present only while actively working on the project.

## Versions for Different Roles

These are substitutions for the default bullets, not additional accomplishments to stack on the same resume. The order recommendations below are based on the implemented features.

### Backend software engineering

Lead with RetryScope. Keep its failure-trace result and use this interface bullet when API engineering matters:

- Exposes shared reliability models through a stateless HTTP API and Node.js CLI, with structured errors, versioned replay validation, and a 2 MiB streamed request-body limit.

### Full stack software engineering

Lead with the project whose demo you can explain most clearly. Replace the first bullet with one of these:

- SplitTrace: Provides an interactive workbench for CSV/JSON/JSONL imports, relationship inspection, lock-conflict explanations, and before/after audits; runs analysis in a dedicated module Web Worker.
- RetryScope: Provides configurable policy comparisons and step-by-step state traces, with replay checks and explicit counterexample, bounded-safe, and inconclusive results.

### ML and AI engineering

Lead with SplitTrace and position it as evaluation infrastructure. A suitable replacement for its first bullet is:

- Audits evaluation splits for exact duplicates, lexical near duplicates, and shared author/thread groups using Unicode normalization, word-trigram Jaccard similarity, and union-find components.

Keep the 500-record synthetic result. This project supports dataset integrity; it does not train a model, run an LLM, or measure an accuracy improvement.

### Data engineering and data science

- Data engineering: Validates CSV, JSON, and JSONL inputs and exports deterministic audit reports and proposed split assignments, with CLI quality-gate exit codes and explicit lock-conflict paths.
- Data science: Inspects train/validation/test partitions for lexical and group-based contamination, exposing linked records and reproducible repair proposals before downstream evaluation.

The strongest data role evidence is validation and reproducibility. Statistical experiments, trained baselines, SQL transformations, warehouses, and orchestration pipelines are not present in these projects.

### One combined entry when space is limited

Engineering Lab | AI-assisted personal project | JavaScript, Node.js, HTTP APIs, Web Workers, GitHub Actions | Nov 2026

- Includes SplitTrace, a graph-based dataset auditor that detected 250 planted leakage groups in 500 synthetic records and re-audited repairs with zero remaining under configured rules.
- Includes RetryScope, a bounded explorer comparing three idempotency policies and returning shortest counterexamples when violations exist; 48 automated tests cover the shared engines, HTTP API, and CLI.

## Metrics and Skills Supported by the Code

Use the planted-group result and failure traces as the main numbers. They communicate observable behavior more clearly than isolated timings. Source references appear on the final page.

| Evidence | Accurate interpretation | Boundary |
| --- | --- | --- |
| 500 records; 250 groups to 0 | Detected all 250 planted cross-split groups; repair and fresh audit left none crossing splits. [2] | Synthetic exact-duplicate fixture; selected matching rules. No real-world recall or model-quality claim. |
| 4 and 6 actions | Shortest duplicate-effect failures for naive and local-key policies. [2, 4] | Default model: 2 deliveries, 1 crash, depth 14, 12,000-state budget. |
| 33 states | All reachable provider-key states exhausted with no invariant violation. [2, 4] | The finite model assumes atomic provider deduplication for one logical operation. |
| 48 tests | 25 SplitTrace + 12 RetryScope + 8 HTTP + 3 CLI tests. CI passed all 48 on Node 22.23.5. [3, 5] | One shared repository suite; not 48 tests per project or a coverage percentage. |
| 36.6 ms; 64.2 ms | Recorded median audit and repair-with-re-audit durations on the 500-record fixture. [2] | One warmup, 5 in-process samples; Node 24.22.3, Linux, Xeon 8573C. No speedup or production SLA. |
| 32-record demo: 5 groups to 1 | Repair preserves one incompatible locked component and reports its witness. [2, 3] | Different fixture from the 500-record benchmark. Do not describe the demo as fully repaired. |

### Project technologies

JavaScript (ES modules), Node.js, HTML/CSS, browser Web Workers, HTTP/JSON APIs, CSV/JSON/JSONL, Git, GitHub Actions, esbuild, and the Node.js test runner.

### Algorithms and engineering concepts

Graph algorithms, connected components, union-find, Jaccard similarity, breadth-first search, finite-state modeling, idempotency, deterministic processing, schema validation, unit and integration checks, CLI tooling, and reproducible benchmarking.

### Skills section wording

Select only skills you can demonstrate personally. A candidate line is: JavaScript, Node.js, Git, GitHub Actions, HTTP APIs, HTML/CSS, automated testing. Add graph algorithms, data validation, or state-machine modeling only when you can explain and use them.

These implementations do not establish experience with Python, TypeScript, React, SQL, Docker, Kubernetes, PyTorch, TensorFlow, Spark, Kafka, or Airflow. Include those elsewhere only when supported by other work.

## Explaining SplitTrace in an Interview

### A one minute explanation

SplitTrace is an AI-assisted personal project for dataset split integrity. Related records can appear in both training and evaluation sets. The tool normalizes text, finds exact and lexical near duplicates, and optionally links records by author or thread. Those relationships form a graph, so connected components become the unit of repair. A deterministic heuristic proposes assignments while preserving locked records. If connected records are locked to different splits, it returns a witness path explaining the contradiction. On a 500-record synthetic fixture, it detected 250 planted cross-split groups and re-audited the repair with none remaining under the configured rules. Its main limits are lexical matching, a 500-record cap, and approximate split balancing.

### Questions to be ready for

- Why connected components? Relationships are transitive. If A is linked to B and B to C, pairwise deletion can miss the fact that all three should be considered together.
- Why Jaccard? It gives a deterministic lexical-overlap measure that is easy to inspect. It can miss paraphrases and semantic similarity and is sensitive to normalization and tokenization choices.
- Why can a repair remain incomplete? Hard locks can conflict. Preserving a lock and reporting a witness is preferable to silently moving a protected record.
- Why are target ratios approximate? Whole components are indivisible, and the assignment uses a greedy heuristic rather than a global optimizer.
- How would you scale it? Candidate retrieval or blocking could reduce pair comparisons, but its recall would need evaluation against the current exhaustive reference. This is a proposed extension, not a shipped capability.
- Does zero detected leakage prove an unbiased model evaluation? No. It means no cross-split component under enabled rules. Semantic, temporal, preprocessing, and other leakage mechanisms are outside that claim; an already-used holdout is not restored by moving records.

### A short demonstration

- Load the 32-record synthetic fixture and show the 5 leaking components.
- Inspect an edge and explain the relationship that connected its records.
- Apply a repair proposal and show 16 changed assignments, 1 remaining leaking component, and its incompatible locks.
- Explain why the 500-record benchmark has a different result: its planted pairs have no conflicting locks.

Practice until you can explain these mechanisms in your own words and change a small example without following a script. Understanding the generated code does not retroactively make the initial implementation your independent work. [2, 3, 6]

## Explaining RetryScope in an Interview

### A one minute explanation

RetryScope is an AI-assisted bounded state explorer for one logical operation delivered more than once. It models worker steps, crashes, durable acknowledgments, and external effects. Breadth-first search explores possible interleavings and returns a shortest trace when the external effect occurs twice. The naive policy fails in four actions, and a local idempotency key still fails in six because a crash can occur after the effect but before the local acknowledgment. Under the same default bounds, provider-side deduplication exhausts 33 states without a violation. The result is conditional on the finite model and provider assumptions. Exported traces can be replayed and checked against recorded states. State-budget exhaustion is inconclusive; depth-limited safety claims apply only through the declared depth.

### Questions to be ready for

- Why breadth-first search? With equal-cost actions, breadth-first traversal finds the shortest violating action sequence in the explored model. A short trace is easier to inspect.
- What survives a crash? Durable model state survives; volatile worker progress resets. Mixing them can hide the failure window being studied.
- Why can a local key fail? The external side effect and local acknowledgment are separate steps. A crash between them lets a retry repeat the external effect.
- What does provider-key safety assume? The modeled provider atomically deduplicates the same logical operation. Key expiry, changed payloads, provider bugs, and interacting operations require additional modeling.
- What belongs in the visited-state key? Every variable that can change future behavior must be represented. Omitting one can merge states that should be explored separately.
- Is this an exactly-once production guarantee? No. The invariant is at most one external effect in a specific finite model. Liveness, network protocols, and an actual service implementation are not verified.

### A short demonstration

- Compare all three policies with 2 deliveries, 1 crash, depth 14, and a 12,000-state budget.
- Step through the naive four-action failure and local-key six-action failure.
- Show the provider-key result and read its proof-scope details aloud.
- Export and replay a trace. Lower the state budget to show an inconclusive result rather than a safety claim.

Use the trace as evidence of the modeled failure. Describing this as a real distributed deployment, load test, or production reliability improvement would exceed the implementation. [2, 4]

## Application Links and Final Preparation

### Source access

The repository is private as of 30 November 2026. Before submitting a resume with its link, arrange a public source version or reviewer access and check the destination from a signed-out browser. The existing hosted preview also requires access. A working GitHub link on your own account does not establish recruiter access.

Repository: https://github.com/FurkanT06/engineering-lab

Verified CI run: https://github.com/FurkanT06/engineering-lab/actions/runs/46463105891

### Run the project before an interview

From the cloned project directory, use Node.js 22 or later, npm, and GNU tar. On Linux or WSL:

```sh
npm ci
npm test
npm run build
npm run validate
npm start
```

Open http://localhost:3000 in a normal browser. On macOS, install GNU tar as gtar and use LAB_TAR=gtar npm run build for the build step. A build is required before npm start. The reported editor webview error has not been confirmed resolved on your machine.

### Describe your own contribution precisely

The initial generation, fixes, tests, and benchmarks were performed with AI assistance in this collaboration. Do not say you personally reviewed the implementation or wrote its tests until that is true. After making a substantive change, record the problem, your exact code change, the test you ran, and the observed result; that specific contribution can become a stronger first-person accomplishment.

Useful future contributions include testing candidate retrieval against the exact SplitTrace baseline or extending RetryScope with expiring provider keys and documenting the new counterexample. These are ideas, not completed work.

### Before submitting

- Choose one role-specific version and keep only skills you can demonstrate.
- Keep synthetic workload and bounded-model qualifications next to the numbers.
- Check project links, dates, and the exported resume text. Use one column and selectable text.
- Be able to explain one algorithm, one failure case, one limitation, and one actual personal contribution.

### Evidence and writing reference

[1] Code snapshot: https://github.com/FurkanT06/engineering-lab/commit/03bbe406e820a3d235a24bc37b926e5ec7e17072

[2] Recorded benchmark: https://github.com/FurkanT06/engineering-lab/blob/03bbe406e820a3d235a24bc37b926e5ec7e17072/docs/benchmark.json

[3] Verification report: https://github.com/FurkanT06/engineering-lab/blob/main/docs/verification.md

[4] RetryScope model: https://github.com/FurkanT06/engineering-lab/blob/03bbe406e820a3d235a24bc37b926e5ec7e17072/docs/retryscope.md

[5] Successful CI run: https://github.com/FurkanT06/engineering-lab/actions/runs/46463105891

[6] SplitTrace algorithms: https://github.com/FurkanT06/engineering-lab/blob/03bbe406e820a3d235a24bc37b926e5ec7e17072/docs/splittrace.md

[7] MIT Career Advising resume guidance: https://capd.mit.edu/resources/resumes/ . Its guidance supports tailoring relevant skills and using factual, quantified accomplishments; the project claims above come from this repository.
