# decision challenge: signed high-risk approval defaults

## trigger

This proposal changes the high-risk approval security and provenance boundary and CI review wiring.

## proposal and claims

Require a valid Ed25519 signature or verified GitHub approving review for every high-risk completion. Load public keys only from out-of-band env or gate-protected files. Stop trusting `EH_GITHUB_REVIEWS_JSON`. Accept GitHub approvals only from OWNER, MEMBER, or COLLABORATOR after evaluating each reviewer's latest state against the PR head SHA.

## existing-platform ownership

Node/Bun `node:crypto` owns Ed25519. GitHub owns pull-request reviews and author association. Git owns the workspace fingerprint. This repository owns the local gate.

## durable differentiated value

An unsigned `--approver "Alan Currie"` record, a key file hidden under `.extremely-hardcore/`, or an injected review env var should not complete a high-risk run.

## strongest counterargument

Mandatory signatures break existing unsigned fixtures and offline review. The slice updates those fixtures to ephemeral test keys rather than keeping an unsigned fallback.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Unsigned high-risk approval fails closed | Signature check is optional | Default path still accepts names | B1 validate/transition/stop-hook tests |
| Trusted keys are fingerprint-bound | Keys can live in excluded `.extremely-hardcore/` | Silent key injection | B2 tripwire and fingerprint tests |
| Env review payloads cannot bypass approval | Production reads `EH_GITHUB_REVIEWS_JSON` | Env injection | B3 env-has-no-effect test |
| GitHub reviews are authoritative | Any APPROVED review can bind | Bots and stale approvals | B4 association, latest-state, and head SHA tests |

## minimum credible slice

Protocol, CLI, workflow, test, and doc updates. No new packages.

## stop conditions

- High-risk completion succeeds with an unsigned approval and no verified GitHub review.
- A missing public key silently downgrades to unsigned approval.
- Setting `EH_GITHUB_REVIEWS_JSON` changes approval validation.
- A non-collaborator or later `CHANGES_REQUESTED` review can satisfy the gate.

## verdict

proceed

## rationale

The user authorised this sign-off fix. ADR 052 already introduced optional signing; the audit showed the optional path is still a bypass.
