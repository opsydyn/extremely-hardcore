# ADR: structured eh verification gate

## status

proposed

## context

The experimental schema-1 gate binds command exit codes, log digests, and workspace fingerprints. That is enough to reject missing or stale evidence, but not enough to reject a passing exit code from a weakened check, a mutation run with survivors, or a formal proof with failed obligations. High-risk completion currently requires a human approval only. Agents can also stop without a machine-readable missing-proof signal.

## decision

Keep schema version 1 and add optional, backwards-compatible gate records:

- Evidence may store a structured `verdict` parsed from Rat Stack, Spock/Z3, Moon, or mutation output.
- The workspace diff is scanned for check-weakening tripwires. Any match escalates effective risk to `high` and is recorded with files and reasons.
- High-risk completion requires a fingerprint-bound negative-control canary showing a planted fault failed the check before revert.
- `eh ci` continues to attest a run and now enforces the upgraded gate. `eh stop-hook` exits 2 with missing or stale proof items on stderr, and 0 when the current fingerprint is satisfied.

Moon workspace files wrap the existing Bun scripts. Bun remains the runtime and test runner. No Turborepo or pnpm dependency is added.

## consequences

- Standard-risk runs that trip a wire inherit high-risk approval and canary requirements.
- Existing evidence without `verdict` remains valid when the command is not a recognised structured tool.
- Recognised structured tools fail closed when their report cannot be parsed or shows failures.
- Local records remain traceability unless ADR 052 signing or GitHub review binding is configured.

## options considered

### Keep exit-code evidence only

Rejected because it cannot see survived mutants, failed obligations, or skipped tests behind a zero exit.

### Promote schema version 2

Rejected because ADR 0004 deferred stability and compatibility policy. Additive optional fields preserve existing readers that ignore unknown keys, with validator updates for the new required high-risk artefacts.

### Install Rat Stack, Spock, Moon, and Stryker as dependencies

Rejected because this repository should parse those reports when present without taking on their runtimes.

## trade-offs

The gate becomes stricter and more useful for Moon+Bun and Rat Stack workflows. The cost is extra records on high-risk work and fail-closed parsing for recognised tools.

## follow-up work

- Alan reviews the proposed gate before merge.
- A later ADR can decide whether schema 1 should become stable.

## review date

On Alan's review of this pull request, or before any schema-version promotion.
