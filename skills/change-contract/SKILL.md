---
name: change-contract
description: Define scope and acceptance evidence before non-trivial edits, especially ambiguous or consequential changes.
---

# change-contract

## when to use

Before non-trivial edits, especially when scope, risk or acceptance is unclear.

## when not to use

Skip trivial edits with no behaviour impact.

## required inputs

Request, constraints, current Git status and relevant code or observed behaviour.
Follow `policies/scope-policy.md`: do not expand the task silently.

## required output

A clear brief or task record can be the contract. Fill only material gaps
in conversation for bounded local work. For consequential changes or a
requested or required durable record, reuse an equivalent contract or use
[templates/change-contract.md](templates/change-contract.md) (relative to this `SKILL.md`).

## procedure

1. Check the requested outcome against current behaviour. Flag conflicting
   evidence rather than assuming the proposed solution is correct.
2. Bound the minimum complete change: affected areas, exclusions, public
   contracts and risks. Preserve validation, security, error handling,
   accessibility and architectural obligations.
3. Identify what would prove the outcome and what would require a stop.
   Ask only when missing information materially affects scope, safety or
   acceptance. Otherwise state material assumptions and proceed within authority.

## quality bar

A reviewer can tell what must change, what must not, and which tests,
commands, screenshots, logs or review findings would settle acceptance.

## failure modes

- Making an unapproved product decision while fixing an implementation detail.
- Mistaking the fewest lines for the smallest safe solution.
