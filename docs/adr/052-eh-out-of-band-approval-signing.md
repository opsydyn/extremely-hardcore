# ADR: out-of-band eh approval signing

## status

proposed

## context

High-risk completion currently accepts a local `approvals.jsonl` record with an approver name and workspace fingerprint. That record is useful traceability, but an agent can forge `--approver "Alan Currie"` or replay an approval from another run. ADR 0018 and ADR 051 labelled approvals as local records, not signatures.

## decision

Keep schema version 1 and add optional Ed25519 signatures over a canonical payload `{ runId, workspaceFingerprint, evidenceDigests, canaryDigest, approver, decision, timestamp }`.

- `eh approve` accepts `--signature <base64>` or signs with `EH_APPROVER_PRIVATE_KEY_PATH` kept outside the repository.
- Verification uses `EH_APPROVER_PUBLIC_KEY`, `EH_APPROVER_PUBKEY_PATH`, or `.extremely-hardcore/approvers.pub`.
- When an authorised public key is configured, or `--require-signed-approval` is set, unsigned or tampered approvals fail closed.
- CI may alternatively bind a GitHub approving review to the exact pull-request head SHA.
- Canary records include `runId` and must still match passing evidence in the same run.

Unsigned local approvals remain valid only when no authorised public key is configured and signed approval is not required.

## consequences

- High-risk CI can demand a signature or a GitHub review bound to HEAD.
- Private keys never belong in the repository.
- Local unsigned approvals remain available for offline fixtures.
- A signature does not replace evidence, tripwire, or canary checks.

## options considered

### Keep name-only approvals

Rejected because the remaining audit found forged approver names and replayed records.

### Require signatures for every high-risk run

Rejected because existing fixtures and offline review still need an unsigned path when no trust anchor is configured.

### Add a third-party signing library

Rejected because Node/Bun `node:crypto` already provides Ed25519.

## trade-offs

The gate can now distinguish a configured human key or GitHub review from a local name string. The cost is key management outside the repository and stricter CI configuration.

## follow-up work

- Alan reviews the proposed trust model before merge.
- Operators who want strict CI must configure a public key or `--require-signed-approval`.

## review date

On Alan's review of this pull request, or before any schema-version promotion.
