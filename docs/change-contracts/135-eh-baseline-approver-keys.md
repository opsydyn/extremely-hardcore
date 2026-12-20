# change contract: baseline approver keys

## user intent

Close the remaining B2 hole: load trusted approver public keys from the baseline commit, reject local signed approval when key files change, and ignore env public-key overrides outside CI. Do not merge.

## allowed scope

- `protocol/approvals.ts`, `protocol/validate-run.ts`, shared baseline resolution, callers, tests, and the minimum trust-model docs.

## forbidden scope

- Merging, new dependencies, or reading working-tree key files as trust anchors.

## acceptance evidence

- Regression tests for overwritten keys, newly added keys, local env overrides, and an unmodified baseline key.
- `bun run validate`, `bun run test`, `bunx tsc --noEmit`.
