# decision challenge: trusted approver baseline

## trigger

This proposal changes the high-risk approval provenance boundary.

## proposal and claims

Approver key loading and key-file modification checks must resolve the baseline from `GITHUB_BASE_SHA` or merge-base with `origin/main` / `main`, never from agent-writable `run.baselineRef`.

## existing-platform ownership

Git owns merge-base and `GITHUB_BASE_SHA`. `run.json` is agent-writable and gitignored.

## durable differentiated value

An agent must not be able to commit a swapped key and then point `eh init` or `baselineRef` at that commit.

## strongest counterargument

Tripwires still need `run.baselineRef` so commits on `main` remain visible. The slice keeps that field for tripwires only.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Pre-init key swap cannot become the trusted baseline | `resolveBaseline` prefers `run.baselineRef` | `eh init` after the swap | Scenario A |
| Editing `baselineRef` cannot hide a key swap | Key checks read `run.baselineRef` | gitignored `run.json` edit | Scenario B |

## minimum credible slice

Ignore `run.baselineRef` for key loading and key-file checks. Add the two regression tests.

## stop conditions

- Scenario A or B can complete a high-risk run with a local self-signature.

## verdict

proceed

## rationale

The user reproduced both bypasses on `c704210` and authorised this surgical fix.
