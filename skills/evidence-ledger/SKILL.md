---
name: evidence-ledger
description: Report evidence and remaining uncertainty before claiming non-trivial work complete.
---

# evidence-ledger

## when to use

Use when closing non-trivial implementation, planning or review work. Completion applies only to the authorised scope; state what was not performed.

## when not to use

For trivial edits, just name the change and check.

## required inputs

The diff/conclusions, actual verification output, review notes and remaining
risks; the run path when a `.extremely-hardcore` change run exists.

## required output

A concise paragraph or short bullets: outcome, supporting checks and results,
and what remains unverified or blocked. No fixed fields for ordinary reports.
When a decision, review or follow-up is needed, recommend the next action and why.

For durable records, reuse existing evidence and applicable sections of
[templates/evidence-ledger.md](templates/evidence-ledger.md) (relative to this `SKILL.md`).
Repository-required records and formats remain binding, as do protocol states,
schemas and gates.

## procedure

1. Match claims to the revision checked. Distinguish host-captured results,
   agent-declared results and independent review. Separate passes, failures
   and checks not run. Say what any fallback actually verified.
2. Include meaningful commands, material architecture or contract impact and
   required review. Completion grants no merge, publication or deployment authority.
3. Only for an existing protocol run, capture each meaningful verification with
   `bun run eh evidence <run-path> <criterion-id> -- <command> [args...]` and use
   `bun run eh transition <run-path> complete` for completion.
   Prefer commands whose structured verdicts `eh` can parse: `moon run` / `moon check`,
   `ratstack verify`, `spock` / Z3 proofs, and mutation runs.
   High-risk completion also needs `bun run eh canary`. Finish with `bun run eh stop-hook`.
   Do not hand-author success when the gate rejects it.

## quality bar

Protocol evidence is fresh for the current workspace fingerprint. A human
report is not an attestation.

## reusable lessons

For a material, reproducible mistake, add or strengthen the smallest
deterministic check within scope. Show that it rejects the original failure and
accepts the intended behaviour, and put it in the project's existing verification
path. Reuse an effective check rather than duplicating it. If prevention needs
human judgement or work outside scope, report that limitation instead of forcing
a brittle rule or expanding scope.

An evidence record is not automatically a new instruction. Capture a reusable
lesson only after verification, when its non-obvious reasoning is absent from
code, tests, or existing docs and losing it would plausibly cause recurrence,
material risk, or substantial rediscovery. Otherwise write no extra lesson.
Use the repository's existing documentation convention; update an applicable
lesson instead of duplicating it. Keep historical evidence intact and label
superseded guidance. Propose changes to skills or standing instructions only
within the authorised scope; a successful task does not authorise self-editing.

## failure modes

- Repeating a detailed ledger instead of summarising the outcome.
- Claiming a blocked check passed because a narrower check succeeded.
