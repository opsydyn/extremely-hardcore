# decision challenge: preload-resistant GitHub lookup

## trigger

This proposal changes the high-risk approval provenance boundary. The GitHub key lookup currently runs inside a Bun child that honours agent-controlled preloads.

## proposal and claims

Trusted approver keys and GitHub review payloads must come from an HTTPS request that does not execute Bun preloads, `bunfig.toml`, or `globalThis.fetch`. A high-risk completion signed only by an agent-introduced key must stay rejected when those preloads are present.

## existing-platform ownership

GitHub owns the default-branch contents and pull-request reviews. The host owns `/usr/bin/curl` and the process that launches `eh`. The agent owns the workspace, including `bunfig.toml`, and can set environment variables for processes it starts.

## durable differentiated value

Replacing `fetch` through a Bun preload must not change which public key the gate trusts.

## strongest counterargument

If the agent can preload code into the `eh` process itself, that code can rewrite the curl result, the signature check, or the exit code. No check inside the same process survives that. The fix therefore relies on a narrower boundary: the lookup must not consult Bun configuration or `fetch`, and the operator must treat the `eh` process as trusted. A same-process preload remains able to lie.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Child `bun -e` honours preloads | `Bun.spawnSync` passes `process.env` and inherits cwd | Fake `fetch` repro not yet in the suite | Regression tests for `BUN_OPTIONS` and `bunfig.toml` |
| Curl can read the public API | Manual `curl` of the repository metadata returned `main` | Gate does not use curl yet | Snapshot equals an independent curl after the fix |
| Same-process code can rewrite any check | Bun runs preloads before the entry module | Not closed by moving the request | State the remaining route in the report |

## minimum credible slice

Replace the Bun `fetch` lookup with `/usr/bin/curl`, sanitise the curl environment, ignore proxy variables, and add the two fake-`fetch` regressions. Apply the same request path to GitHub review lookup.

## stop conditions

Hold if curl is unavailable on the gate host, or if the regression still exits 0 with a self-signed approval.

## verdict

proceed

## rationale

Alan approved this fix round. The reproduced bypass is the Bun child inheriting preloads. Moving the request to curl closes that route. The remaining same-process rewrite is a trust-boundary limit, not a reason to leave the child preload open.
