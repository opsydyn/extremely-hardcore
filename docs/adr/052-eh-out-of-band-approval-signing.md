# ADR: out-of-band eh approval signing

## status

proposed

## context

High-risk completion previously accepted a local `approvals.jsonl` record with an approver name and workspace fingerprint. Optional Ed25519 signing closed some forgeries, but unsigned approvals still succeeded when no public key was configured. Keys loaded from `.extremely-hardcore/approvers.pub` were also excluded from the workspace fingerprint and tripwires. Production validation could honour `EH_GITHUB_REVIEWS_JSON`.

## decision

Keep schema version 1 and require out-of-band approval for every high-risk completion:

- A valid Ed25519 signature over `{ runId, workspaceFingerprint, evidenceDigests, canaryDigest, approver, decision, timestamp }`, or
- A verified GitHub approving review from `OWNER`, `MEMBER`, or `COLLABORATOR`, using each reviewer's latest state and the PR head SHA.

Trusted public keys come from the GitHub contents API for the repository default branch. The lookup uses `/usr/bin/curl` with a sanitised environment and does not start Bun or call `fetch`, so a `BUN_OPTIONS` or `bunfig.toml` preload cannot replace the response. The repository is taken from a local `github.com` origin URL only when no local `url.*.insteadOf` rewrite is configured. A host-level credential rewrite is not treated as a repository change, because the lookup reads the configured origin URL and then calls `api.github.com` directly. `GITHUB_ACTIONS`, `GITHUB_BASE_SHA`, local refs, and `git ls-remote` are not trust anchors for approver keys. If the GitHub key baseline cannot be established, local signed approval fails closed and a verified GitHub approving review is required. `EH_APPROVER_PUBLIC_KEY` and `EH_APPROVER_PUBKEY_PATH` are honoured only in CI, or through typed test options. If those key files are added, modified, renamed, or deleted against the baseline, local signed approval fails with `approval.key-file-modified` and an authoritative GitHub review is required. Missing keys fail closed unless a verified GitHub review is present. Production code does not read `EH_GITHUB_REVIEWS_JSON`. Private keys stay outside the repository.

## consequences

- Unsigned high-risk approvals fail closed everywhere, including `eh ci` and the Stop hook.
- Fixtures must sign with an ephemeral test key or inject a typed GitHub review binding.
- CI must pass `GITHUB_TOKEN`, `EH_GITHUB_PR`, and `GITHUB_PR_HEAD_SHA` when using review binding.
- A signature or review does not replace evidence, tripwire, or canary checks.
- The gate trusts the `eh` process that performs the check. Code already loaded into that process can rewrite the curl result or the exit status. The lookup itself does not honour workspace Bun preloads.

## options considered

### Keep optional signatures

Rejected because the sign-off audit found unsigned `--approver "Alan Currie"` still completed high-risk runs.

### Load keys from `.extremely-hardcore/approvers.pub`

Rejected because that directory is excluded from fingerprinting and tripwires.

### Add a third-party signing library

Rejected because Node/Bun `node:crypto` already provides Ed25519.

## trade-offs

High-risk completion now needs a configured public key or a verified GitHub review. The cost is fixture updates and CI key/review wiring.

## follow-up work

- Alan reviews the proposed trust model before merge.
- Operators must publish a gate-protected public key or configure GitHub review binding in CI.

## review date

On Alan's review of this pull request, or before any schema-version promotion.
