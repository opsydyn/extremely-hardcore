# decision challenge: eh verification gate

## trigger

This proposal changes the completion-gate provenance boundary, public CLI contracts, CI behaviour, and high-risk approval rules.

## proposal and claims

Extend the existing local `eh` protocol so completion evidence can carry structured tool verdicts, tripwire findings, and a high-risk negative-control canary. Add `eh ci` enforcement in GitHub workflows and an agent Stop hook that exits 2 when fingerprint-bound verification is missing, stale, or failing.

## existing-platform ownership

Git already owns the workspace diff and fingerprint inputs. Bun owns command execution. GitHub Actions owns scheduling. Rat Stack, Spock, Moon, and mutation runners own their native reports. This repository owns only the local gate that reads those reports and binds them to a run.

## durable differentiated value

Exit-code evidence can hide survived mutants, unproved obligations, or a green command after tests were skipped. Structured verdicts, tripwires, and a canary make those weakenings mechanically visible without turning EHS into an orchestrator.

## strongest counterargument

This adds ceremony to a skills repository and can fail closed on unfamiliar tool output. Agents may also treat local canary records as stronger proof than they are. The slice stays optional for standalone skill use, keeps schema 1 additive, and labels artefacts as local traceability.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Structured tool output can be judged beyond exit codes | `captureEvidence` stores exit code and log digest | No verdict parser | Parser tests for Rat Stack, Spock, Moon, mutations |
| Check-weakening diffs escalate risk | Risk is declared on `run.json` | No diff scan | Tripwire tests that escalate to `high` and record files/reasons |
| High-risk checks catch a planted regression | Test-first skill mentions mutation informally | No canary gate | Canary CLI tests bound to fingerprint |
| CI and agents can refuse incomplete proof | `eh ci` attests a completed run | No Stop hook; PR workflow does not run `eh ci` | Stop hook exit 2/0 tests and workflow wiring |

## minimum credible slice

Additive protocol modules, CLI commands, tests, policy wiring, Moon+Bun task files, and CI/Stop-hook entrypoints. No new packages. No schema bump.

## stop conditions

- Existing schema-1 fixtures or commands break without an additive path.
- A recognised structured verdict can pass with failed obligations, survived mutants, or failed conformance counts.
- High-risk completion succeeds without a fingerprint-bound canary.
- The Stop hook exits 0 when verification is missing, stale, or failing.
- The change introduces pnpm, Turborepo, or a new runtime dependency.

## verdict

proceed

## rationale

The user authorised this slice. Existing ADR 0001, 0018, and 0019 already accept a local proof-carrying gate, high-risk approval freshness, and CI attestation. This change extends those decisions rather than replacing them. Remaining limits stay explicit: local files are not tamper-proof, and optional tools are parsed only when invoked.
