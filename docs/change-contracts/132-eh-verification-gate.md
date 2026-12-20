# change contract: eh verification gate

## user intent

Upgrade the optional `eh` proof-carrying gate so it can parse structured Moon, Rat Stack, Spock, and mutation verdicts; escalate risk when the workspace diff weakens checks; require a negative-control canary on high-risk completion; and expose `eh ci` plus an agent Stop hook. Keep the change backwards-compatible, Bun-native, and reviewable. Do not merge.

## current understanding

`eh` already captures command evidence, SHA-256 logs, workspace fingerprints, high-risk human approval, and `eh ci` attestation. Evidence currently trusts exit codes. `policies/*.md` exist and are listed by the scaffold validator and README, but `AGENTS.md` does not point at them. There is no tripwire scan, canary record, structured verdict, or Stop hook.

## allowed scope

- Wire existing policies into `AGENTS.md` and keep `skills/` aligned with the upgraded gate.
- Add additive schema-1 fields and protocol modules for verdicts, tripwires, canaries, CI, and Stop hook.
- Expose `eh` through `package.json` bin/exports without breaking existing scripts.
- Add Moon workspace files that wrap existing Bun scripts. Do not add Turborepo or pnpm.
- Update CI workflows, tests, and the minimum docs needed for the new commands.

## forbidden scope

- Publishing to npm, merging, or claiming cryptographic trust.
- New runtime dependencies, provider execution, or schema-version promotion.
- Rewriting historical evidence or requiring a protocol run for standalone skill use.

## affected areas

- `protocol/`, `scripts/eh.ts`, `scripts/stop-hook.ts`
- `package.json`, `tsconfig.json`, `.github/workflows/`
- `AGENTS.md`, selected skills, README/user guide
- `tests/protocol/`, existing high-risk fixtures and dogfood helper

## minimum complete change

A reviewer can run `bun test` and see structured verdict parsing, tripwire escalation, canary validation, `eh ci`, and Stop hook exit 2 vs 0. Existing commands keep working. High-risk completion needs a fingerprint-bound canary in addition to approval.

## public contracts

Existing `eh` commands remain. New experimental commands: `eh canary`, `eh tripwires`, `eh stop-hook`. `eh ci` keeps its current arguments and also accepts an omitted run path when exactly one run exists. Evidence records may include an optional `verdict`. Schema version stays 1.

## assumptions

- Rat Stack, Spock, Moon, and mutation tools are optional. Parsers read their documented output; the tools are not installed as dependencies.
- Standalone Markdown skills remain usable without Bun.
- Local artefacts remain traceability, not a hostile-tamper guarantee.

## risks

- High-risk fixtures and dogfood currently complete with approval only; they must also record a canary.
- `validateCompletion` unit tests are not Git workspaces; tripwire scanning must not assume Git unless a workspace root is available.
- Auto-escalation can surprise a standard-risk run that edits CI or tests.

## acceptance evidence

- Red-first protocol tests for parsers, tripwires, canary, `eh ci`, and Stop hook.
- `bun install --frozen-lockfile`, `bun run validate`, `bun run test`, `tsc --noEmit`.

## stop conditions

Stop if the change needs a new dependency, schema version 2, pnpm/Turborepo, or a claim stronger than local traceability.
