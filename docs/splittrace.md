# SplitTrace engine

SplitTrace audits a small dataset for explicitly defined relationships that cross train, validation, and test splits. It builds a graph from exact text matches, lexical near duplicates, shared authors, and shared threads. Its repair proposal keeps each feasible connected component in one split while respecting hard locks.

The module is dependency-free ECMAScript. It runs in Node 22+, modern browsers, and module Web Workers without a network call, DOM access, Node-only imports, or storage access. The surrounding application decides where to execute it and whether to retain an input or result.

## Scope and claims

A clean report means no cross-split components were found **under the enabled rules**. It does not establish the absence of semantic duplicates, temporal leakage, preprocessing leakage, label leakage, or other contamination. Exact matching also applies a declared normalization policy, so even an “exact” edge is a normalized-text relationship rather than proof that two source posts are identical.

This is a bounded, inspectable prototype, not a distributed deduplication system. It does not collect social-media data, validate permission to use source records, create labels, or estimate model performance. The included 32 records and their candidate labels are **synthetic demonstration data**. Numbers occurring inside their text are fictional example content, not measured product results.

## Public API

```js
import {
  parseDataset,
  auditDataset,
  repairDataset,
  demoDataset,
  toCSV,
  ValidationError,
  LIMITS,
  SPLITS,
  VERSION,
} from './engines/splittrace.mjs';

const records = parseDataset(csvText, 'csv');
const audit = auditDataset(records);
const proposal = repairDataset(records, {
  threshold: 0.72,
  groupByAuthor: true,
  groupByThread: true,
  nearDuplicates: true,
  ratios: { train: 0.7, validation: 0.15, test: 0.15 },
});

if (proposal.summary.unresolvedComponents !== 0) {
  // Show proposal.conflicts; do not describe this result as a clean split.
}

const proposedCsv = toCSV(proposal.records);
```

All exports are synchronous. In a browser, run audits and repairs in a module Worker so computation does not block interaction. An interface should treat input or configuration changes as making an earlier result stale. A repair is a proposed new array; the engine never edits the supplied records.

### Record schema

```ts
type Split = 'train' | 'validation' | 'test';

type InputRecord = {
  id: string;
  text: string;
  split: Split;
  label?: string;
  author?: string;
  thread?: string;
  locked?: boolean;
};
```

Only these seven fields are accepted. IDs are unique ASCII strings of 1–128 characters, starting with a letter or digit and containing only letters, digits, `.`, `_`, `:`, `/`, and `-`. IDs and split names are not silently trimmed or corrected. `val` is not an alias for `validation`.

Text is required and cannot be blank. Original text is preserved, including punctuation, case, tabs, and line endings. Unpaired UTF-16 surrogates and control characters other than tab/newline/carriage-return are rejected. Optional string fields are at most 200 UTF-16 code units, cannot contain control characters, and are trimmed. Author and thread identifiers remain case-sensitive; empty identifiers never create a group edge.

Canonical records always contain all seven fields. Missing optional strings become `''`; missing `locked` becomes `false`. `null`, numeric IDs, and string booleans in JSON/direct input are rejected. Plain objects with null prototypes are accepted, but inherited custom prototypes, getter/setter fields, symbols, and unknown fields are rejected.

### Import and export

`parseDataset(text, format = 'csv')` accepts:

- **CSV:** Header names `id`, `text`, and `split` are required; other supported fields are optional. Header order can vary. Quoted commas, doubled quotes, quoted multiline text, CRLF, LF, CR, and an initial BOM are supported. Truly blank physical rows are ignored. Duplicate/unknown headers, inconsistent field counts, stray quotes, and unfinished quoted fields are rejected. The CSV `locked` cell accepts blank, `true`, or `false`, case-insensitively with surrounding whitespace ignored.
- **JSON:** One array of records.
- **JSONL/NDJSON:** One JSON object per nonblank physical line. A newline inside a JSON string must be escaped as required by JSON syntax.

The parser preserves record order. Audits and repairs return records sorted by ID using deterministic code-unit ordering. `toCSV(records)` emits a fixed seven-column header and CRLF rows, quoting fields when required. It preserves text rather than changing formula-like values; use JSON or a text-aware CSV importer when that distinction matters.

Empty datasets are rejected throughout the public API. A header-only CSV, an empty JSON array, or blank JSONL cannot produce a vacuously clean audit.

Validation failures throw the exported `ValidationError`, which extends `TypeError`, has `name === 'ValidationError'`, and carries a machine-readable `code`. Codes include `EMPTY_DATASET`, `LIMIT_EXCEEDED`, `DUPLICATE_ID`, `INVALID_RECORD`, `INVALID_OPTIONS`, `INVALID_CSV`, and `INVALID_JSON`. No partially parsed dataset or partial graph is returned after a failure.

### Configuration

Defaults match the example above. Unknown options and nonboolean flags are errors. `threshold` must be finite and in `(0, 1]`, inclusive at the upper endpoint. Ratios must supply exactly the three split names, with finite nonnegative weights and a positive total. Weights such as `70 / 15 / 15` are normalized to proportions. Canonical proportions are preserved within floating-point precision when reused, preventing fingerprints from drifting on a re-audit.

Ratios affect repair, not edge construction. A zero-weight split is not chosen for an unconstrained component; existing hard locks and unresolved conflicts may still leave records there. Labels do not constrain grouping or placement and are not stratified.

## Exact algorithm

### 1. Normalize without modifying the source

For matching only, each text receives Unicode NFKC normalization, Unicode lowercase conversion, whitespace collapse to one ASCII space, and trimming. Punctuation is retained for exact matching. This is lowercase conversion, not full Unicode case-folding; for example, the engine does not promise to equate `ß` and `ss`.

### 2. Examine every unordered record pair

For each pair, in canonical ID order:

1. Equal normalized strings create an `exact` edge.
2. Otherwise, if enabled, compute lexical near duplication. Tokens are consecutive Unicode letters, combining marks, or numbers (`[\p{L}\p{M}\p{N}]+`). Texts with at least three tokens become sets of consecutive word trigrams. Shorter texts use sets of individual words. Set Jaccard is `intersection size / union size`; an edge is added when the score is at least the threshold. Texts with no word tokens receive no near edge. Exact pairs are never counted again as near pairs.
3. If enabled, equal nonempty authors add an `author` edge.
4. If enabled, equal nonempty threads add a `thread` edge.

Near detection is exhaustive within the limits. Set-size bounds and an upper bound on the remaining possible intersection skip pairs that mathematically cannot meet the threshold. No MinHash approximation, feature sampling, text truncation, or embedding service is used.

The method is lexical, not semantic. It is sensitive to token order in longer text, ignores repeated shingles, and ignores word order in the short-text fallback. Punctuation-only differences can produce a near score of 1. Languages without word boundaries may receive poor near-duplicate recall. Review these assumptions before interpreting an edge as contamination.

One pair can have several edge types. `summary.groupPairs` counts distinct unordered pairs with an author or thread relationship, even when both edges exist. `exactPairs` and `nearPairs` each count their respective pair types. These counters include relationships within a split as well as cross-split relationships.

### 3. Construct connected components

Union-find joins every linked pair, including links already within a split. A component is leaking when its records occupy more than one split. Thus a train record can belong to a leaking component through a chain of other records, even without a direct edge to test data.

A component ID is `c:` followed by its smallest record ID. `leakingRecords` counts every record in a leaking component. `lockedSplits` lists the distinct splits containing locked members, in train/validation/test order. A hard-lock conflict exists precisely when that list has more than one element.

Components with differing nonempty labels generate a review warning. Label disagreement is not a hard-lock conflict and does not make an otherwise feasible repair impossible.

### 4. Repair feasible components

The repair first accounts for all unavoidable placements:

- A conflicting component stays entirely unchanged, including its unlocked members. The result reports it as unresolved.
- A component with locks in exactly one split is assigned wholly to that split.
- Remaining components are processed largest first, with component ID as the deterministic size tie-breaker.

For each free component of size `s`, evaluate each positive-target split. Choose the placement minimizing the sum of squared differences between currently allocated record counts and final desired counts `N * ratio`, after adding this component. If errors tie within `1e-9`, prefer fewer changed records in this component, then train/validation/test order.

This greedy method is a **soft balance heuristic**. It does not solve global constrained optimization, minimize total moves, guarantee exact ratios, stratify labels, or preserve chronology. It can move already-clean components to improve the count objective. Large indivisible components and hard locks can make the requested proportions impossible.

### 5. Explain conflicts and verify the result

For each conflict, breadth-first search finds a shortest graph path from the smallest locked record ID to a record locked in a different split. Neighbors are ordered by record ID and then edge type. Each witness item is an actual edge with `a` and `b` oriented along the path; a witness may therefore reverse an edge's stored audit orientation.

After proposing new splits, the engine runs `auditDataset` again. It verifies that every remaining leaking component corresponds to a reported original hard-lock conflict. Every lock is checked before a changed record is created. An unexpected invariant failure throws an internal error rather than returning a success-shaped result.

`summary.unresolvedComponents === 0` is necessary for a clean repair under these rules. Merely having some changes, or fewer leaking components, is not success.

## Return structures

```ts
type Edge = { a: string; b: string; type: 'exact' | 'near' | 'author' | 'thread'; score?: number };

type Component = {
  id: string;
  recordIds: string[];
  splitCounts: { train: number; validation: number; test: number };
  leaking: boolean;
  lockedSplits: Split[];
  conflict: boolean;
};

type Audit = {
  version: string;
  fingerprint: string;
  records: InputRecord[]; // canonical records: all optional fields populated
  config: object;
  summary: {
    records: number; components: number; leakingComponents: number;
    leakingRecords: number; exactPairs: number; nearPairs: number;
    groupPairs: number; conflicts: number;
  };
  edges: Edge[];
  components: Component[];
  warnings: string[];
};

type Repair = {
  auditBefore: Audit;
  auditAfter: Audit;
  records: InputRecord[];
  changes: { id: string; from: Split; to: Split; componentId: string; reason: string }[];
  conflicts: { componentId: string; recordIds: string[]; lockedSplits: Split[]; witness: Edge[] }[];
  summary: { changedRecords: number; unresolvedComponents: number };
  targetRatios: { train: number; validation: number; test: number };
  actualRatios: { train: number; validation: number; test: number };
};
```

The fingerprint covers the engine version, canonical configuration, and ID-sorted canonical records, including original text, labels, splits, and locks. It uses two 32-bit FNV-style passes over UTF-16 code units. It is a deterministic, **noncryptographic** reproducibility checksum; it is not collision-proof, anonymization, a signature, or a security boundary.

## Resource envelope and complexity

The engine rejects inputs beyond any of these independent limits:

| Limit | Value |
| --- | ---: |
| Records | 500 |
| Text length per record, both raw and normalized | 8,000 UTF-16 code units |
| Aggregate text length, both raw and normalized | 400,000 UTF-16 code units |
| Import string length | 8,000,000 UTF-16 code units |
| Emitted graph edges across all types | 25,000 |
| Record ID | 128 ASCII characters |
| Each optional string field | 200 UTF-16 code units |

NFKC can expand characters, so normalized text is checked separately rather than relying only on raw length. The relationship budget also applies to dense duplicate/group datasets with fewer than 500 records. Exceeding it aborts the whole operation; edges are never silently omitted. Removing an inappropriate grouping rule or working on a deliberately smaller analysis subset may make an input fit, but each changes the scope of the audit.

Let `N` be record count, `L` aggregate normalized text length, `G_i` the number of unique shingles for record `i`, `E` emitted edges, and `C` components. Pair inspection uses `O(N²)` comparisons, with near work bounded by `O(sum over i<j of min(G_i, G_j))`, at most `O(N * sum G_i)`. Normalization/tokenization/fingerprinting are linear in the size of the canonical input. Union-find and component construction add graph bookkeeping; the implementation uses deterministic roots and path compression.

Repair sorts free components in `O(C log C)`, evaluates three placements per component, builds/sorts adjacency in at most `O(E log E)`, and traverses conflict components for witness paths. It then pays for one complete additional audit. Algorithmic memory is `O(L + N + E)` plus input parsing and serialized reports. Parser overhead also scales with the supplied import string. The module does not promise a wall-clock deadline or a fixed resident-memory value across runtimes; the caps bound work and retained graph size. Hosting layers may enforce stricter byte/request limits independently.

## Tests and reproducible demo

Run:

```sh
node --test tests/splittrace.test.mjs
```

The suite exercises multiline CSV and exact round trips; malformed formats, IDs, Unicode, booleans, ratios, and object fields; empty-input rejection; per-record, aggregate, and dense-graph budgets; exact and near thresholds; blank/case-sensitive grouping; transitive leakage; hard locks; actual multi-hop witnesses; post-repair re-auditing; source preservation; deterministic permutations; canonical configuration stability; and seeded varied-graph invariants.

`demoDataset()` and `fixtures/splittrace-demo.json` contain identical synthetic data. The default audit contains exact, near, and group links. The chain `r09 → r10 → r11` intentionally connects a train lock to a test lock using author and thread edges. That component remains unresolved. A separate `r06–r08` component has one train lock and can be moved consistently. Keeping both cases makes the distinction between a repaired component and a globally clean dataset visible.
