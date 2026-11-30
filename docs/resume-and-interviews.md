# Project walkthrough and honest résumé use

The implementation was created with AI assistance. A résumé should accurately describe your own role, understanding, and verified results. There is no need to invent customers, employment, adoption, production scale, accuracy gains, or a claim that these tools caused a hiring outcome.

## SplitTrace: a five-minute explanation

1. Start with the synthetic fixture. Show that records in different splits can still be linked by exact text, lexical similarity, an author, or a thread.
2. Explain why pairwise removal is insufficient: relationships are transitive. A connected component is the unit of assignment.
3. Inspect one component and its edge types. Explain the difference between an exact match and the chosen lexical-near threshold.
4. Propose a repair. Compare the before and after audits and the actual split ratios. Explain that balance is a soft heuristic.
5. Lock two connected records to different splits. Show the conflict witness. The correct outcome is an explicit unresolved constraint, not an invented zero-leakage score.

Questions to be able to answer: What is normalization? Why can author grouping over-group data? What does Jaccard miss? Why is the runtime quadratic? What does a fingerprint prove? When should a holdout remain frozen? How would you test candidate retrieval recall if scaling to a million records?

## RetryScope: a five-minute explanation

1. Define one logical operation and concurrent deliveries of the same key.
2. Run the naive policy and step through its shortest duplicate-effect counterexample.
3. Run local idempotency. Explain the gap between an external effect and recording a local acknowledgment, and what survives a worker crash.
4. Run the provider-key policy under the same bounds. Explain exactly which external guarantees the model assumes.
5. Lower the state budget and inspect an inconclusive result. Explain why incomplete exploration must not become a green safety claim.

Questions to be able to answer: Why BFS? What belongs in the visited-state key? What is durable versus volatile? How do safety and liveness differ? Does a finite run prove production exactly-once behavior? What happens when keys expire, payloads change, or multiple logical operations interact?

## Accurate project descriptions

Use descriptions like these only after you can demonstrate and explain the corresponding behavior, and adapt wording to your actual contribution:

- **SplitTrace — dataset split integrity tooling.** Implemented or extended graph-based auditing of exact/lexical-near duplicates and author/thread groups, with deterministic split-repair proposals and witness paths for conflicting locked assignments. Exposed one shared engine through browser, CLI, and HTTP interfaces.
- **RetryScope — bounded workflow verification.** Implemented or extended a deterministic breadth-first explorer for duplicate deliveries and crash/retry behavior, exporting shortest duplicate-effect counterexamples and replayable state traces across three idempotency policies.

Do not claim both “implemented” and “extended” mechanically: choose the one that truthfully reflects your work. If discussing the initial generation, say it was AI-assisted and explain how you reviewed, verified, or changed it. Verified local benchmark figures may be added with their workload and machine context. Test counts alone are less useful than explaining a bug the tests prevent.

## Evidence worth adding next

External use, an independently reported issue, a substantive contribution you can explain, a reproducible benchmark on an appropriately licensed real dataset, and a review of the model against a small real service would strengthen the portfolio. These are future evidence, not current accomplishments.
