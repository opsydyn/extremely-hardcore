# change contract: GitHub-sourced approver keys

## user intent

Stop approver key checks from trusting agent-controlled environment variables, local remotes, or git URL rewrites. Do not merge.

## decision

Load trusted approver keys from the GitHub contents API for a `github.com` origin, after refusing any `url.*.insteadOf` rewrite. Ignore `GITHUB_ACTIONS`, `GITHUB_BASE_SHA`, and local git refs for key trust. Fail closed when that GitHub baseline cannot be established. Unit tests may freeze a typed key snapshot.

## acceptance evidence

- Regression tests for spoofed `GITHUB_ACTIONS`, `set-url`, and `insteadOf`.
- Earlier bypasses and Scenarios A/B still fail.
- `bun run validate`, `bun run test`, `bunx tsc --noEmit`.
