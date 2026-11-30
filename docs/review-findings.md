# Focused integration review

This AI-assisted review examined the HTTP adapter, CLI, packaging script, and
their contracts with the shared engines. Findings below were reproduced with
temporary files or direct requests, then checked again after corrections. This
is a targeted engineering review, not an independent production security audit.

## Corrected findings

| Finding | Original reproduction | Correction verified |
| --- | --- | --- |
| Output aliases could overwrite an input dataset | A symbolic link or hard link used as `--output` pointed at the input; the command exited successfully and replaced the dataset with a report. | Linked output files are rejected; canonical path and filesystem identity checks cover inputs, configuration, and both destinations. Temporary reproductions left input/configuration unchanged. |
| Distinct-looking output paths could denote the same new file | A real parent directory and its symbolic-link alias were used for `--output` and `--csv`. | Canonical parent resolution rejects the collision before creating either output. |
| Replay ignored an unsupported model version | Changing a saved report's version to `999.0.0` still produced a valid replay. | CLI replay rejects unsupported versions. HTTP replay requires the current version and explicit original options; valid current reports still replay successfully. |
| Empty datasets could pass a clean quality gate | An empty JSON array produced a zero-record clean report, contrary to the API test's intended validation contract. | Empty datasets now fail validation through the API and CLI; they cannot silently pass `--fail-on-leak`. |
| Packaging documentation understated its dependency | The build used GNU tar-specific flags while documentation said POSIX tar was sufficient. | README/API documentation now specify GNU tar, and the build supports `LAB_TAR=gtar` with an explicit dependency error. A BSD/macOS runtime was not exercised in this review. |

Normal CLI JSON/CSV outputs were also checked after the write changes: both
were created successfully, with no temporary-file residue. A synthetic repair
with one unresolved hard-lock conflict still returns quality-gate exit code 2.
A RetryScope state-budget cutoff returns exit code 3 when its quality gate is
enabled.

## Downloaded-source check

The generated source archive was extracted into a fresh temporary directory
and exercised with Node v24.22.3 and GNU tar on Linux:

- The archive contained neither a private `.openai` hosting identity nor
  `node_modules`.
- Both CLIs ran before dependencies were linked: the 32-record synthetic
  dataset audited successfully, and the provider-key model returned its
  bounded-safe result.
- The archived file list matched the published source manifest. Recomputing
  its documented SHA-256 scheme matched the exposed source fingerprint.
- Rebuilding used the already-installed `esbuild` dependency through a
  `node_modules` symlink. **This was not a fresh npm installation test.**
- The build generated the neutral hosting manifest, reproduced the original
  archive bytes and source fingerprint, and passed the separate artifact
  validator, including its embedded-asset checks and API smoke check.

This verifies the examined archive in that local environment. It does not
claim that macOS, Windows, Node 22 specifically, or a clean network dependency
installation was exercised.

## Claims that must remain scoped

RetryScope's depth-zero or shallow-depth result can be bounded-safe while
deeper counterexamples exist. Its CLI gate respects that user-selected scope;
the report's `proofScope.statement`, depth, and crash bounds remain necessary
context. A safe representative trace is illustrative, not the exhaustive
evidence. No liveness or live-provider guarantee follows from the model.

SplitTrace's clean result applies only to its enabled lexical/group rules.
Unresolved locked components remain explicit findings. Its proposed repair
does not restore the independence of an already inspected evaluation holdout.
