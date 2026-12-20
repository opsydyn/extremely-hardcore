# implementation plan: eh verification gate

## behaviour to protect

- Recognised Rat Stack, Spock, Moon, and mutation output is stored as a structured verdict and fails the gate when counts show failure.
- Tripwire matches escalate effective risk to `high` and record files and reasons.
- High-risk completion requires a fingerprint-bound canary whose planted check failed.
- `eh ci` writes attestation artefacts and exits non-zero when the upgraded gate fails.
- `eh stop-hook` exits 2 with actionable stderr when proof is missing, stale, or failing, and 0 when satisfied.
- Existing exit-code evidence and commands keep working.

## first failing test

Add `tests/protocol/verdicts.test.ts`, `tripwires.test.ts`, `canary.test.ts`, and `stop-hook.test.ts` against modules that do not exist yet.

## smallest implementation

Add protocol parsers and gate checks, extend `captureEvidence` and `validateCompletion`, then wire CLI commands, package exports, policy references, Moon task files, and CI.

## refactor step

Keep parsers pure. Keep Git scanning in tripwires. Keep CLI argument handling in `scripts/eh.ts`.

## checks to run

`bun install --frozen-lockfile`, `bun run validate`, `bun run test`, `bunx tsc --noEmit`.

## rollback plan

Revert the branch. Schema stays 1; no migration is required.

## notes

High-risk fixtures and the dogfood helper must record a canary after this gate lands.
