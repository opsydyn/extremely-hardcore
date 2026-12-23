# change contract: immovable approver baseline

## user intent

Stop high-risk key checks from trusting a baseline the agent can move with `GITHUB_BASE_SHA` or local `main` / `origin/main` refs. Do not merge.

## decision

For approver key loading and key-file checks only:

- Honour `GITHUB_BASE_SHA` only when `GITHUB_ACTIONS=true`.
- Otherwise read `refs/heads/main` from `origin` with `git ls-remote`, not from local refs.
- Fail closed when that remote baseline cannot be established.

Tripwire scans keep their current baseline logic.

## acceptance evidence

- Regression tests for the three reproduced bypasses.
- Existing tests, `bun run validate`, `bun run test`, `bunx tsc --noEmit`.
