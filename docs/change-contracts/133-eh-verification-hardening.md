# change contract: eh verification hardening

## user intent

Close the remaining Stop-hook, CI, parser, and tripwire bypasses on PR #12, and add out-of-band Ed25519 signing plus GitHub review binding for high-risk approvals. Do not merge. Add no npm dependencies.

## current understanding

The Stop hook still exits 0 when `stop_hook_active` is true, and it trusts `run_path` from stdin. `eh tripwires` prints escalation and exits 0. `--report` is not a hashed artefact, so validation can re-derive a different verdict from the log. Tripwires fall back to `origin/main`/`main`, which hides commits made directly on `main`. High-risk approval is still a local name string. Canaries are not bound to `runId`.

## allowed scope

- Confine Stop-hook run discovery to the current repository and always validate.
- Add `eh tripwires --fail-on-escalation`, `eh init` baseline stamping, and a real CI smoke check.
- Hash `--report` artefacts, anchor tripwire baselines, and expand tripwire tokens.
- Add Ed25519 approval signatures, GitHub review binding, and canary `runId` checks.
- Update tests and the minimum docs for the out-of-band trust model.

## forbidden scope

- Merging, publishing, schema-version promotion, or new runtime dependencies.
- Storing private keys in the repository.
- Claiming that local files alone are tamper-proof.

## affected areas

- `protocol/`, `scripts/eh.ts`, `scripts/stop-hook.ts`, `scripts/eh-ci-smoke.ts`
- `.github/workflows/`, `tests/protocol/`
- `AGENTS.md`, ADR 051/052, user guide

## minimum complete change

Regression tests reject the named bypasses. A configured public key or `--require-signed-approval` rejects unsigned or tampered high-risk approvals. Legitimate PRs on this repository still pass CI.

## public contracts

Existing commands remain. Additive flags: `eh tripwires --fail-on-escalation`, `eh approve --signature`, `eh validate|ci --require-signed-approval`. New command: `eh init`. Schema stays 1 with additive fields.

## assumptions

- Approver private keys stay outside the repository.
- GitHub review binding is an alternative CI approval source, not a replacement for canaries.
- Unsigned local approvals remain valid only when no authorised public key is configured and signed approval is not required.

## risks

- CI smoke must not inherit `GITHUB_BASE_SHA` into a disposable repository.
- Requiring `runId` on new canaries must keep existing high-risk fixtures working through `recordCanary`.

## acceptance evidence

- Named regression tests in `tests/protocol/`.
- `bun run validate`, `bun run test`, `bunx tsc --noEmit`.

## stop conditions

Stop if the change needs a new dependency, schema version 2, or a private key committed to the repository.
