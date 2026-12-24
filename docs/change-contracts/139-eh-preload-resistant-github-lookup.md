# change contract: preload-resistant GitHub key lookup

## user intent

A high-risk completion must not pass on an approval signed by a key the agent introduced, including when the agent sets `BUN_OPTIONS`, writes `bunfig.toml`, or preloads code that replaces `fetch`. Do not merge.

## current understanding

`protocol/github-approver-keys.ts` runs `fetch` in a child `bun -e` process that inherits `process.env` and the working directory. Bun executes `BUN_OPTIONS=--preload` and a working-directory `bunfig.toml` preload in that child, so the child can return an agent-controlled key file.

## allowed scope

- GitHub approver-key lookup and GitHub review lookup used by the completion gate.
- Regression tests for both preload routes, including a fake `fetch`.
- ADR and decision notes for the trust boundary.

## forbidden scope

- Merging the pull request.
- Schema version changes.
- Treating an in-process caller’s typed `approverPublicKeys` test option as a production CLI input.

## affected areas

- `protocol/github-approver-keys.ts`
- `protocol/github-review.ts`
- `tests/protocol/hardening-regressions.test.ts`
- `docs/adr/052-eh-out-of-band-approval-signing.md`

## minimum complete change

Fetch GitHub default-branch key files and pull-request reviews without starting a Bun process and without using `fetch` in the `eh` process. The trusted snapshot must match an independent request to `api.github.com`.

## public contracts

`eh validate`, `eh transition complete`, and the Stop hook keep their commands and exit codes. High-risk completion still requires a signature from a trusted default-branch key or a verified GitHub approving review.

## assumptions

- `/usr/bin/curl` is available on the gate host.
- The network path to `api.github.com` returns GitHub’s response.
- The `eh` process itself is the verifier. Code that has already been loaded into that process can rewrite any later check.

## risks

A preload that patches the parent process after startup can still replace the lookup result. That route is outside a same-process gate.

## acceptance evidence

- Fake-`fetch` regressions for `BUN_OPTIONS` and `bunfig.toml` leave `eh validate`, `eh transition complete`, and the Stop hook non-zero.
- Earlier bypass regressions still fail closed.
- `bun run validate`, `bun run test`, and `bunx tsc --noEmit` pass.

## stop conditions

Stop if the lookup still starts Bun, still calls `fetch`, or if a fake-`fetch` preload makes a self-signed high-risk completion exit 0.
