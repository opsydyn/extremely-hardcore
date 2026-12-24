# decision challenge: eh verification hardening

## trigger

This proposal changes the Stop-hook trust boundary, CI enforcement, tripwire provenance, and high-risk approval security.

## proposal and claims

Always validate the Stop hook, confine `run_path` to the current repository, make tripwire escalation optionally fail CI, bind structured reports as hashed artefacts, anchor diffs to `baselineRef`/`GITHUB_BASE_SHA`, and require Ed25519 or GitHub review binding when an authorised public key or strict mode is configured.

## existing-platform ownership

Git owns the workspace diff and HEAD SHA. GitHub owns pull-request reviews. Node/Bun `node:crypto` owns Ed25519. This repository owns only the local gate that verifies those inputs.

## durable differentiated value

A second Stop-hook attempt, a decoy run in another repository, a deleted `verdictKind`, or a forged approver name should not satisfy the gate. Out-of-band signatures bind approval to the exact run, fingerprint, evidence, and canary.

## strongest counterargument

Unsigned local approvals remain useful for fixtures and offline work. Making signatures mandatory everywhere would break existing high-risk tests and local review. The slice therefore requires signatures only when a public key is configured or `--require-signed-approval` is set.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Stop hook always validates | Hook exits 2 on missing proof | `stop_hook_active` exits 0; stdin `run_path` is trusted | Tests for second-stop and decoy paths |
| CI can fail on tripwire escalation | `eh tripwires` prints findings | Exit code stays 0 | `--fail-on-escalation` test and smoke workflow |
| Structured reports cannot drift from logs | Verdicts re-derived from logs | `--report` is not hashed | Report artefact re-derivation test |
| Approvals can be bound out of band | Local approver string | Forged names and replayed records | Ed25519 signed vs forged tests |

## minimum credible slice

Protocol, CLI, workflow, test, and doc updates. No new packages. Private keys stay outside the repository.

## stop conditions

- The Stop hook can exit 0 without a complete, valid run.
- A decoy `run_path` outside the current repository can exit 0.
- A configured public key accepts an unsigned or tampered high-risk approval.
- The change introduces a new runtime dependency.

## verdict

proceed

## rationale

The user authorised this hardening. ADR 051 already proposed the gate; this slice closes remaining bypasses and adds an optional cryptographic approval boundary without promoting schema 1 or adding packages.
