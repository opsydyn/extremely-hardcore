---
name: using-extremely-hardcore
description: Route non-trivial coding changes to risk-appropriate EHS guidance.
---

# using-extremely-hardcore

## when to use

Route non-trivial work by blast radius, reversibility, security, compatibility
and uncertainty. Skip implementation guidance for assessment-only work.

## when not to use

Skip the full loop for trivial copy, formatting or local fixes with no behaviour
impact. A one-line auth, billing, migration or deployment change is not
automatically trivial.

## required inputs

User request and constraints, repository guidance, current Git status.

## required output

Make scope and verification clear. Explain routing only when it materially
affects the work.

## procedure

Routine path: scope and constraints -> smallest complete change -> meaningful
verification -> outcome and limitations. Reuse the brief, accepted decisions
and equivalent workflow records. Keep local records conversational unless
durable records are required. EHS alone never requires a protocol run.

Start non-trivial work with `change-contract`. Load only applicable guidance:

- `domain-discovery` for unclear or changing rules, language or ownership.
- `simple-made-easy` for competing solutions or accidental complexity.
- `decision-challenge` before planning when its trigger rubric applies.
- `architecture-decision` for consequential new or revised decisions.
- `bounded-context-review` for changes to dependency direction, ownership or integration behaviour.
- `test-first-implementation` before writing code.
- `evidence-ledger` to finish every non-trivial task, including planning and review.

Continue through authorised implementation and verification; routine steps
do not create new approval gates. After an interruption, recheck the agreed
outcome, current state and outstanding checks.

If an approach fails, use the evidence to try another approach within scope.
Check for prior side effects before retrying; never repeat an action that
could duplicate an unresolved external change. Stop retrying when another
attempt would yield no new information.

Pause affected work when required approval is missing or uncertainty prevents safe
progress. Ask before changing the scope or agreed outcome. Continue independent
authorised work and report what remains blocked. Respect user constraints,
repository requirements and host permissions throughout.

## execution approach

Honour the chosen user/host method; otherwise choose the simplest effective
approach: inline for tightly coupled work, or native subagents for independent
work or fresh review when available, authorised and worth their
context/coordination cost. Ask only if the choice changes scope, budget or
permissions. Workers need requirements, scope and verification expectations,
not extra authority. One owner handles overlapping writes; the parent owns
integration and final verification.

## durable run handoff

When a run path already exists, inspect it before relying on conversation history:

```bash
bun run eh status <run-path>
```

Read `state`, `risk`, `criteria`, `blockers`, `validation`, and `nextAction`. Continue only from the recorded state. Use `summary` for a human review handoff, and record a reason when moving to `blocked`, `needs-human-decision`, or `abandoned`.

High-risk runs require a signed human approval recorded against the current workspace fingerprint before `complete`. The approval must be an Ed25519 signature over the canonical run payload, or CI may bind a verified GitHub approving review to the pull-request head SHA. Unsigned local approval cannot complete a high-risk run.

If the workspace diff trips a check-weakening pattern, treat the run as high risk. High-risk completion also needs `bun run eh canary` to show a planted fault failed the check and was reverted. Use `bun run eh stop-hook` before claiming the workspace is verified.

## quality bar

Add a document, test or review only if required or likely to change the
implementation or confidence in it. For risky changes, review architecture,
delivery, failure paths and assertion strength. Use independent review when
available and authorised; otherwise label self-review. It cannot replace
required independent review or human approval.

## failure modes

- Loading every skill for a routine fix.
- Relaxing acceptance criteria to make a workaround count as success.
