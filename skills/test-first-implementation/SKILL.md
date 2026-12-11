---
name: test-first-implementation
description: Choose meaningful regression tests and verification for implementation changes.
---

# test-first-implementation

## when to use

Before writing code, including bug fixes, refactors, API, persistence and
package changes.

## when not to use

Skip for explicitly approved throwaway spikes, generated code or
configuration-only changes. Still report what was not tested.

## required inputs

Contract, acceptance criteria, existing tests and commands, relevant decisions.

## required output

A brief approach and a failing behavioural test where practical. Otherwise
explain why the alternative verification fits and what it cannot prove.
An impractical reproduction alone is not a blocker. Seek approval only when
the user or repository requires it. For a durable plan, use
[templates/implementation-plan.md](templates/implementation-plan.md) (relative to this `SKILL.md`).

## procedure

1. Derive expected outcomes from requirements or domain contracts,
   independently of the implementation. Reuse tests that protect them.
2. Exercise the production path at a meaningful boundary; mock only outside
   it. For changed behaviour, confirm the test fails for the expected reason
   before implementation where practical.
3. Make the smallest complete change. Run affected tests and required
   repository checks. Refactor only after relevant tests pass.
4. Ask which plausible defect would escape. For consequential behaviour,
   demonstrate detection with the original regression or a targeted temporary
   mutation where useful. Broaden or repeat optional checks only for changes,
   failures or unresolved risks.
5. Plan recovery proportional to risk. Migrations and external effects need
   more than reverting a local diff.

On shared machines, avoid duplicate expensive builds or test runs and choose
concurrency to leave capacity for other work; give demanding checks room when
needed. At completion, stop only jobs you started and remove only your disposable
temporary resources once no longer needed. Preserve evidence, user resources
and anything still in use. Resource limits never waive required checks.

## quality bar

Assert observable outcomes and invariants, including relevant rejection,
boundary and recovery cases. Existence, truthiness, call counts or "does not
throw" suffice only when they are the contract. Judge tests by defects they
detect, not counts or coverage percentages.

## failure modes

- Manufacturing a failure where behaviour should not change.
- Copying implementation logic into expectations or weakening assertions to pass.
