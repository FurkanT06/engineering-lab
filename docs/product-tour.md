# Engineering Lab product tour

Engineering Lab has two browser workbenches, an overview and a method guide. The interface uses the same dependency-free engine modules as the server API. It does not send dataset contents to the API during browser analysis.

## Routes

- `#overview`: the two projects, the engineering concepts they demonstrate, and links to the workbenches.
- `#splittrace`: the default workspace. A synthetic example is loaded and audited on first visit.
- `#retryscope`: retry-policy configuration, bounded exploration, policy comparison and execution traces.
- `#guide`: definitions, interpretation, exports and limits.
- `/api-console.html`: human-readable API console, opened separately from the local workbenches.
- `/api`: raw API metadata.
- `/downloads/engineering-lab-source.tar.gz`: source archive provided by the server.

## SplitTrace walkthrough

1. Start with **Load example**. The example is explicitly marked synthetic. It includes a relationship chain with incompatible locks so that unresolved repair behavior is inspectable.
2. Paste CSV/JSON, choose a local file, or drop a file in the import field. Imports populate the editor; **Run audit** starts analysis. The editor supports Command/Ctrl + Enter.
3. Choose lexical near-duplicate detection and author/thread grouping. Exact normalized text matching is always included. The similarity threshold affects lexical matching only.
4. Inspect the actual record count, connected groups, leaking groups, split distribution and relationship counts returned by the engine.
5. Filter connected groups or search record IDs and text. The inspector shows exact record text, metadata, locks, and relationships. A witness path connects different splits; conflicting locks are shown separately.
6. Expand **Repair target proportions** to configure train/validation/test targets. The interface accepts percentages totaling 100. The engine assigns whole connected groups and respects locks.
7. **Propose repair** computes a proposal without silently replacing input. Review the original and proposed audits, per-record moves, target versus actual proportions, and unresolved conflicts.
8. Export audit JSON, repair JSON or repaired CSV. **Use repaired data** explicitly loads the proposed records into the editor and displays their matching audit.

Changes to the editor or configuration mark displayed results stale and disable exports and repair actions until a fresh audit. An edit made while analysis is running also leaves the returned result marked stale.

### Input bounds

The engine enforces 500 records, 8,000 UTF-16 characters per record text, 400,000 aggregate text characters, 8,000,000 import-string characters and 25,000 emitted edges. Empty datasets are rejected. The browser file picker adds an 8 MB file-size limit. Server request-size limits are documented independently in the API reference.

## RetryScope walkthrough

1. Choose one of the engine-defined examples or configure a policy directly. The policy descriptions are imported from the engine.
2. Configure duplicate deliveries of **one logical operation**, maximum path depth, total explored states and a crash budget.
3. **Explore policy** runs the deterministic engine in a module worker. **Compare all three policies** applies the same bounds to each policy.
4. Read the result’s `proofScope.statement` above the metrics. The interface distinguishes a counterexample, no violation within bounds, and an inconclusive search. It also exposes the remaining frontier and model limitations.
5. Inspect the execution with previous/next/first/last controls, a slider, a keyboard-accessible transition list or optional playback. Each state displays actual effect/call/crash counts, local state, provider-ledger use and delivery program states.
6. Expand the full state JSON to inspect the exact snapshot. A counterexample trace is evidence of a modeled violation; a representative execution illustrates one path and is not itself the bounded search proof.
7. **Replay & validate trace** runs `replayTrace` against the result’s original options and every supplied state snapshot. The interface reports the returned validation outcome.
8. Export a result or policy comparison as deterministic JSON. No export timestamp is injected.

The UI uses the result’s own bounds and policy when displaying and replaying a trace. Changing settings marks previous results stale. Comparison rows can be inspected individually while preserving the shared bounds.

## API console

The API reference link opens `/api-console.html`. Select one of four POST endpoints, load or edit its JSON body and explicitly choose **Send request**. The console calls the actual same-origin HTTP API and displays the returned status, body and observed browser round-trip duration. Nothing is POSTed on page load. Requests are not saved in local storage.

The default synthetic example places two identical texts in different splits. The retry exploration example models one delivery with a durable local key and a possible crash. The replay example is generated locally with `exploreWorkflow`, then sends its exact version, options and trace only when requested. Malformed JSON can be sent as entered to inspect a real server validation response; **Format JSON** validates locally without sending.

The request-size display measures UTF-8 body bytes and prevents sends above the 2 MiB HTTP cap. A displayed duration describes one browser request, not hosted API performance. The console also provides local curl/CLI examples and links to the engine and HTTP contracts.

## Runtime and data handling

- `public/app.mjs` manages interface state, accessible forms and safe DOM rendering.
- `public/compute-worker.mjs` imports both engines and executes audits, repairs, exploration, comparisons and replay outside the main UI thread.
- Each operation has a request ID and its own worker. Cancel terminates that operation; SplitTrace and RetryScope jobs do not cancel each other.
- Dynamic record text, labels, IDs, engine messages and state values are rendered with `textContent` or text nodes, not HTML interpolation.
- Only workbench configuration is stored in `localStorage`. Datasets and results remain in page memory and are not silently persisted.
- Exports use stable object-key ordering, preserve array order and include engine outputs. SplitTrace JSON and CSV contain record text.
- All styling and scripts are local. No external font, CSS, JavaScript or analytics dependencies are required by the frontend.

## Accessibility and responsive behavior

The interface includes labeled controls, native form elements, visible focus indicators, a skip link, live error/status messages, tab semantics for the group inspector and keyboard-operable trace navigation. Movement is reduced when the browser requests reduced motion. On narrow screens, navigation becomes horizontal and the workbenches stack; wide data tables scroll within their panels.

`/responsive-check.html` is an unlinked developer QA helper with same-origin, fixed-width 390 px and 768 px iframes. It enables inspection at those viewport widths without changing the outer browser size. Its presence is not a record of completed responsive testing.

## Interpretation boundaries

SplitTrace identifies relationships under configured rules. Those relationships must match the evaluation design before a proposed repair is adopted. Lexical similarity is not semantic equivalence. Conflicting locks remain unresolved instead of being silently changed.

RetryScope is a finite, abstract state model. Provider-key behavior depends on its stated provider assumptions. Its bounded results do not establish correctness for an arbitrary deployed system, real payment integration or unmodeled failure.
