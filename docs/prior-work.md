# Sources and prior work

This project is an independently implemented learning and engineering artifact. It is not claimed to invent deduplication, group-aware splitting, graph constraints, idempotency, or model checking. The sources below informed problem framing; no external implementation is vendored into the engines.

## Dataset integrity

- [EvalLeak](https://github.com/rabbittsui/EvalLeak) documents exact duplicates, near duplicates, and containment across dataset split manifests. SplitTrace's focus is a small inspectable relationship graph, deterministic component repair, and concrete locked-constraint witnesses. This is a scope distinction, not a claim that other tools cannot offer these features.
- [scikit-learn common pitfalls](https://scikit-learn.org/stable/common_pitfalls.html) explains data leakage and why preprocessing must respect train/test boundaries. SplitTrace addresses record/group relationships; it cannot detect every way leakage enters a training pipeline.
- [scikit-learn cross-validation](https://scikit-learn.org/stable/modules/cross_validation.html) documents grouped splitting strategies. SplitTrace additionally joins multiple declared relationships and exposes infeasible fixed assignments in its own small input model.
- [Cleanlab](https://github.com/cleanlab/cleanlab) is a broader data-quality toolkit. This project is not a substitute for label-error estimation or broader data-centric ML workflows.

## Retry correctness

- [Stripe idempotent requests](https://docs.stripe.com/api/idempotent_requests) describes the purpose of keys and concrete provider behavior. RetryScope's idealized provider ledger does not model every detail of Stripe or any other real API, including retention and API-version-specific behavior.
- [Microsoft RESTler](https://github.com/microsoft/restler-fuzzer) exercises actual REST APIs using generated stateful request sequences. RetryScope explores three explicit abstract workflow policies; it is not an OpenAPI fuzzer or an alternative production verification system.

Sources checked during implementation on 2026-11-30. Their interfaces and behavior may change. Treat each project's own documentation as the authority for the modeled assumptions here.
