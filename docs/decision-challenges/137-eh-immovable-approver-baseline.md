# decision challenge: immovable approver baseline

## trigger

This proposal changes the high-risk approval provenance boundary.

## proposal and claims

Approver keys must come from GitHub Actions `GITHUB_BASE_SHA` or from `origin`'s advertised `main`, never from local refs or an unauthenticated environment variable.

## existing-platform ownership

GitHub Actions owns `GITHUB_BASE_SHA` in CI. The `origin` remote owns the published `main` tip. Local refs and process environment are agent-writable.

## durable differentiated value

Moving local `main` or setting `GITHUB_BASE_SHA` must not make a swapped approver key look trusted.

## strongest counterargument

Local-only repositories without `origin` can no longer complete high-risk runs with a local signature. That is the intended fail-closed result.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Local `GITHUB_BASE_SHA` cannot retarget keys | Resolver trusts any existing SHA | Env override | Bypass 1 test |
| Moved `origin/main` cannot retarget keys | Resolver uses local remote-tracking refs | `update-ref` | Bypass 2 test |
| Moved local `main` cannot retarget keys | Resolver falls back to local `main` | `branch -f main` | Bypass 3 test |

## minimum credible slice

Change only trusted approver baseline resolution. Keep tripwire baseline behaviour.

## stop conditions

- Any of the three reproduced bypasses still lets validate, transition complete, or the stop hook succeed.

## verdict

proceed

## rationale

Alan approved this remaining baseline-move fix. Local refs are not a trust anchor.
