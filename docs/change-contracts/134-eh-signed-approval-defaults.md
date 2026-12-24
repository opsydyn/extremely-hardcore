# change contract: signed high-risk approval defaults

## user intent

Close B1–B4 from the sign-off audit: require signed high-risk approvals by default, move trusted public keys out of `.extremely-hardcore/`, remove `EH_GITHUB_REVIEWS_JSON` from production code, and harden GitHub approving-review verification. Do not merge.

## current understanding

High-risk completion still accepts an unsigned local approval unless a public key or `--require-signed-approval` is configured. Trusted keys can be loaded from excluded `.extremely-hardcore/approvers.pub`. Production validation can honour `EH_GITHUB_REVIEWS_JSON`. GitHub review binding accepts any approving account and does not honour later `CHANGES_REQUESTED` or an explicit PR head SHA.

## allowed scope

- Make signed approval or a verified GitHub review mandatory for every high-risk completion.
- Load public keys from env or gate-protected `approvers.pub` / `.github/approvers.pub`.
- Remove env-injected GitHub review payloads from production code.
- Require collaborator association, latest-review evaluation, and explicit PR head SHA matching.
- Update high-risk tests, CI wiring, and the minimum trust-model docs.

## forbidden scope

- Merging, new dependencies, schema promotion, or storing private keys in the repository.

## acceptance evidence

- Named B1–B4 regression tests.
- `bun run validate`, `bun run test`, `bunx tsc --noEmit`.
