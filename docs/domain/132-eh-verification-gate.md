# domain map: eh verification gate

## relevant workflow, inputs, outcomes and effects

A protocol run captures command evidence against the current workspace fingerprint. Recognised tools also emit a structured verdict. The gate scans the workspace diff for tripwires, computes effective risk, and on high risk requires approval plus a canary. `eh ci` and `eh stop-hook` re-validate that bundle against the current fingerprint.

## domain terms

- **Structured verdict**: parsed pass/fail counts from Rat Stack, Spock, Moon, or a mutation run.
- **Tripwire**: a diff match that weakens tests, types, lint, assertions, or gate/CI files.
- **Effective risk**: declared risk, raised to `high` when any tripwire matches.
- **Canary**: a negative-control record proving a planted fault failed the check and was reverted.
- **Stop hook**: agent entrypoint that exits 2 when fingerprint-bound verification is missing, stale, or failing.

## policies/rules

- Exit code 0 is not enough when a structured verdict reports failures.
- Tripwire matches escalate risk; they do not silently rewrite `run.json`.
- High-risk completion needs a fresh approval and a fresh canary.
- Standalone skill use still does not require a protocol run.

## invariants

- Evidence, approval, and canary fingerprints must match the current workspace.
- A canary is valid only when the planted check failed and the workspace was restored.
- Stop hook success means current validation passed, not that a human reviewed the change.

## ambiguity

Moon human-readable summaries vary by version. The parser accepts Moon JSON when present and otherwise counts passed/failed task lines plus the process exit code.
