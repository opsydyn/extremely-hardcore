# Extremely Hardcore

Architecture before acceleration.
Evidence before confidence.
Scope before action.
Small changes before big dreams.

<p align="center">
  <img src="assets/extremely-hardcore-skills-banner.jpg" alt="Extremely Hardcore Skills" width="960">
</p>

Read [The Extremely Hardcore Manifesto](MANIFESTO.md) for the operating doctrine behind the skills.

See the [product roadmap](ROADMAP.md) for completed work, next priorities, release gates, and deferred initiatives.

## What Is Extremely Hardcore?

EHS is a standalone engineering method for coding agents, delivered as nine
Markdown skills. It is for non-trivial software changes: explicit scope, domain
and architecture judgement, meaningful tests, and evidence before completion.

It gives agents a dry set of guardrails: define the change, discover the domain, make architecture decisions explicit, test behaviour first, review boundaries, and record evidence.

## Why This Exists

A quick implementation still needs clear boundaries and verification. EHS
makes the intended change and its supporting evidence explicit.

The goal is not to slow every edit to a committee meeting. Trivial edits stay trivial. Risky changes get the engineering ceremony they have been quietly asking for.

## Start Here

For the [experimental v0.0.4 skills-only preview](https://github.com/opsydyn/extremely-hardcore/releases/tag/v0.0.4),
download [`extremely-hardcore-0.0.4-skills-only-preview.zip`](https://github.com/opsydyn/extremely-hardcore/releases/download/v0.0.4/extremely-hardcore-0.0.4-skills-only-preview.zip).
Extract it outside your project and follow the README inside for Codex, Claude
Code or Pi. GitHub's automatic source archives contain the full repository.
See the [publication record](docs/evaluations/131-v0.0.4-preview-publication.md)
for the checksum, verified contents and limits.

Use your host's usual setup and sign-in. The Markdown skills need no Bun, `eh`
run, provider adapter or evaluation harness. The [user guide](docs/user-guide.md)
shows how to try a bounded task and review the evidence.

The commands below use a source checkout with optional development tooling,
not the preview ZIP. Pi can install directly from Git. EHS is not published
to npm. A new preview does not update installed copies, and installation
alone does not prove your host follows the skills.

## Installing For Codex

For a local checkout with the Codex CLI, register the repository's local
marketplace and install the plugin:

```bash
EHS_ROOT=/absolute/path/to/extremely-hardcore-skill
codex plugin marketplace add "$EHS_ROOT"
codex plugin add extremely-hardcore@extremely-hardcore-dev
codex plugin list
```

The Codex plugin metadata lives at `.codex-plugin/plugin.json`. The full
loading smoke and the explicit fallback for environments without local
marketplace support are in the [provider onboarding guide](docs/provider-onboarding.md).

## Installing For Claude

Validate the local Claude metadata, then load the checkout for one session:

```bash
EHS_ROOT=/absolute/path/to/extremely-hardcore-skill
claude plugin validate "$EHS_ROOT/.claude-plugin/plugin.json"
claude --plugin-dir "$EHS_ROOT"
```

To install the local marketplace at a chosen scope:

```bash
claude plugin marketplace add "$EHS_ROOT" --scope user
claude plugin install extremely-hardcore@extremely-hardcore-dev
```

The skill content is plain markdown and does not require runtime code to use.

## Installing For Pi

Install the native Pi package for your user:

```bash
pi install git:github.com/opsydyn/extremely-hardcore
pi list
```

The minimal `package.json` manifest exposes the existing `skills/` directory:
`"pi": { "skills": ["./skills"] }`. It adds no Pi runtime extension or runtime
dependency. Pi manages the Git checkout and its package settings; this is not an
npm installation or npm publication. Git installation fetches the development
repository, not the lean preview ZIP; only its skills are exposed to Pi. Review
the source before installing: Pi may
run its dependency-install step, and skills are instructions, not a sandbox.

Update only EHS:

```bash
pi update git:github.com/opsydyn/extremely-hardcore
```

Remove EHS and verify its package declaration is gone:

```bash
pi remove git:github.com/opsydyn/extremely-hardcore
pi list
```

Use the targeted update above, not bare `pi update`, which updates Pi itself on
current releases. `pi update --extensions` updates all installed packages. An
unversioned Git source follows the repository's default branch. Tags/commit pins
do not move to another ref automatically. For a project-local install, add `-l`
to installation/removal and observe Pi's project-trust requirements.

To verify, first confirm EHS appears in `pi list`. Start a new Pi session or use
`/reload`, inspect startup diagnostics, and use `/skill:` command completion to
check all nine EHS names listed below. `pi config` can show whether its skills
are disabled; command completion also depends on Pi's `enableSkillCommands`
setting. For real work, explicitly invoke `/skill:using-extremely-hardcore` when
you need the router loaded. Listing a package or skill does not prove adherence,
and starting a normal model session can contact your configured provider.

Native install/update/removal and nine-skill discovery were checked with Pi
`1.5.2` using isolated configuration and no model calls. Older Pi versions and
full engineering behaviour remain separate compatibility gaps; see the
[decision and evidence](docs/adr/050-native-pi-skill-package.md). The Git command
also worked against the existing public checkout via conventional discovery;
the explicit manifest was tested separately as a source change. The skills-only
preview ZIP does not include the native Pi Git package manifest.

For session-only loading from a local checkout, the existing fallback remains:

```bash
EHS_ROOT=/absolute/path/to/extremely-hardcore-skill
pi --skill "$EHS_ROOT/skills/"
```

Pass the directory, not only the router, so all nine skills are available. See
the [provider onboarding guide](docs/provider-onboarding.md) for historical
model observations and their limits. No Claude or Codex metadata changes are
required for Pi packaging.

See [host evidence and limits](docs/provider-onboarding.md#evidence-and-limits)
before interpreting compatibility. Current Codex proof uses a staged native
worker, not the CLI marketplace route. Claude Code has planning and parent-verified
fix observations; Pi has session-local reading/planning observations. Full
host qualification remains open, with no Claude Chat/Cowork parity claim.

## Routine Work

Use the applicable parts, scaled to risk; this is not a mandatory state machine
or document-per-step workflow.

1. Establish scope and constraints, reusing a clear brief or existing record.
2. Make the smallest complete change, with meaningful behavioural RED where practical.
3. Run relevant verification and required repository checks.
4. Report the outcome, supporting results and limitations concisely.

Use domain discovery for unclear or changing rules; architecture/boundary review
for consequential choices, changed assumptions or ownership/contracts; challenge
high-consequence proposals before planning. Reuse accepted decisions without
waiving security, compatibility or required approvals. No fixed completion form,
routine no-ADR announcement or document per skill is required.

ADR storage is lazy and repository-local. Installing EHS never creates an
`docs/adr/` directory. During a change, the architecture-decision skill first
reuses the repository's existing convention; only when an ADR is required and
no convention exists does it propose `docs/adr/` and create it with the first
ADR. See the [user guide](docs/user-guide.md) for the newcomer explanation.

## Included Skills

- `using-extremely-hardcore`: decides when to run the full loop.
- `change-contract`: fixes intent, scope, risks, public contracts, and stop conditions before editing.
- `domain-discovery`: clarifies rules, workflows, valid states, expected rejections and ownership, using proportionate modelling in the existing stack.
- `simple-made-easy`: compares complete implementation paths and exposes accidental complexity without treating line count as quality.
- `architecture-decision`: records decisions when architecture, contracts, or operational behaviour changes.
- `bounded-context-review`: checks coupling, ownership, dependencies, transactions, and context leakage.
- `decision-challenge`: tests high-consequence execution, boundary, differentiation, and comparison claims before planning.
- `test-first-implementation`: plans behaviour-first implementation with the first failing test.
- `evidence-ledger`: supports completion claims with verification and limitations; ordinary reports can be a concise paragraph.

## Agent Roles

The `agents/` directory contains optional role prompts for focused review work:

- `scout`: reads the repo and explains the current shape.
- `architect`: proposes boundaries, decisions, and trade-offs.
- `implementer`: makes the smallest safe approved change.
- `test-critic`: finds weak tests and false confidence.
- `architecture-critic`: checks coupling, contracts, and domain leakage.
- `delivery-critic`: checks delivery and operational risk.
- `pr-scribe`: writes final review notes and evidence.

## Policies

The `policies/` directory defines the house rules. `AGENTS.md` points agents at these files:

- `scope-policy.md`: do not expand the task silently.
- `command-policy.md`: prefer read-only commands and record meaningful commands.
- `dependency-policy.md`: do not add dependencies by default.
- `architecture-policy.md`: keep domain code away from delivery machinery and name dangerous shortcuts.

## Example Workflow

See `examples/saved-search-ddd-change/` for a worked change where web and mobile saved-search formats need a canonical API and persistence model.

The example includes a change contract, domain map, ADR, implementation plan, and evidence ledger.

## Optional Repository Tooling

The Bun CLI, protocol demos, evaluation adapters and CI projections are separate
development/evidence tools. They are not prerequisites for installing or using
EHS. Schema version 1 and provider adapters remain experimental; their gates do
not become guarantees of the standalone skills.

### Local Development

After changing the repo, run:

```bash
bun install --frozen-lockfile
bun run check
```

### Proof-carrying Completion

The first executable protocol slice records verification commands and prevents an `implemented -> complete` transition until every criterion has fresh passing evidence and every blocker is resolved:

```bash
bun run eh evidence <run-path> <criterion-id> -- <command> [args...]
bun run eh validate <run-path>
bun run eh transition <run-path> complete
```

See [`examples/proof-carrying-completion/`](examples/proof-carrying-completion/) for an isolated end-to-end demo.

### Durable Run Handoff

Run state survives the agent session. A fresh agent should inspect it before editing:

```bash
bun run eh status <run-path>
bun run eh summary <run-path>
```

Use `blocked`, `needs-human-decision`, and `abandoned` transitions with a reason when work cannot proceed. High-risk completion requires an approval tied to the current workspace fingerprint:

```bash
bun run eh approve <run-path> --approver <name> --decision approved --reason "reviewed"
bun run eh transition <run-path> complete
```

The status output is the handoff contract: current state, risk lane, criterion coverage, blockers, validation, and one next action.

### Pressure Evaluation

The first Milestone 2 slice runs deterministic completion-gate pressure scenarios and prints a machine-readable report:

```bash
bun run evaluate
```

It currently covers uncovered criteria, failed and stale evidence, missing evidence artefacts, open blockers, and repeated completion. The deterministic protocol runner does not invoke external coding agents; explicit provider adapters are documented separately in [`docs/evaluations/`](docs/evaluations/).

The full local policy runner combines all 20 manifest scenarios for three repetitions. Its structured agent attempts are assessor inputs, not provider evidence:

```bash
bun run evaluate:full
```

The controlled dogfood command exercises ten temporary Git repositories across completion, stale refresh, blocking, approval, and abandonment paths:

```bash
bun run dogfood
```

The results are deliberately labelled controlled evidence. They do not replace real operator dogfood or establish provider claims.

The provider-neutral adapter surface now includes the shared runner and experimental Claude Code and Pi read-only leaves. The runner centralizes scenario coverage, scoring, capability evidence levels, and retained-artifact integrity; each leaf owns only its provider command construction, output parsing, and raw process artefacts. Writable execution, containment, fuller Pi engineering adherence, and provider comparisons remain separate evidence gates. See [`docs/adr/0020-provider-neutral-read-only-adapter-contract.md`](docs/adr/0020-provider-neutral-read-only-adapter-contract.md), [`docs/adr/0021-claude-read-only-leaf-adapter.md`](docs/adr/0021-claude-read-only-leaf-adapter.md), and [`docs/adr/0022-pi-read-only-leaf-adapter.md`](docs/adr/0022-pi-read-only-leaf-adapter.md).

### CI Attestation

The local delivery command writes `summary.txt`, `attestation.json`, and `bundle.json`, and exits non-zero unless the run is valid and complete. `eh evidence` stores structured verdicts for Moon, Rat Stack, Spock, and mutation commands. High-risk runs also need `eh canary`. Agents can call `eh stop-hook`, which exits 2 when proof is missing, stale, or failing.

```bash
bun run eh ci <run-path> <output-directory>
bun run eh canary <run-path> --file <path> --find <text> --replace <text> -- <command>
bun run eh stop-hook <run-path>
```

See [the reference workflow](.github/workflows/extremely-hardcore.yml) and the [compatibility policy](docs/COMPATIBILITY.md). Attestations provide local traceability, not cryptographic trust.

## Project Status

The standalone feature set is implemented; release qualification is not
complete. See the [roadmap](ROADMAP.md) for the remaining support and distribution
choices.

V0 protocol mechanics now include risk-aware lifecycle states, high-risk
approval freshness, durable handoff status, repeated evaluation policy, CI
artefacts, and controlled dogfood. Ten real operator dogfood records are
complete. Schema version 1 remains experimental; aggregate operational review,
current-version provider loading evidence, accepted containment, and any
provider comparison remain separate evidence gates.

## Licence

MIT; see [LICENSE](LICENSE).
