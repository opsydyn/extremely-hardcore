# bounded-context review: eh verification hardening

## proposed change

Add signing, GitHub review binding, Stop-hook confinement, and hashed report artefacts beside the existing protocol validator. Keep `scripts/eh.ts` as the CLI adapter.

## affected contexts

- Protocol validation, approvals, canaries, tripwires, and evidence capture
- CLI delivery and Stop hook
- GitHub workflow scheduling and optional review API reads

## allowed dependencies

- Protocol modules may read Git state, run artefacts, configured public keys, and injected or fetched GitHub reviews.
- CLI scripts may call protocol functions.
- Workflows may invoke `eh ci`, `eh stop-hook`, and the CI smoke script.

## suspicious dependencies

- Reading private keys from inside the repository.
- Letting CI artefacts become protocol input.
- Trusting stdin `run_path` or `stop_hook_active`.

## data ownership

The run directory owns evidence, report artefacts, approvals, and canaries. The operator owns private keys. GitHub owns pull-request reviews. Git owns HEAD and baseline SHAs.

## transaction boundaries

Approval recording writes one signed or unsigned `approvals.jsonl` line. Evidence capture writes the log, optional hashed report, and evidence JSON together. Canary recording restores the workspace file before writing the `runId`-bound record.

## integration events

CI may read GitHub pull-request reviews for the current head SHA. No other external writes.

## anti-corruption needs

GitHub review payloads are reduced to approver, decision, and commit SHA. Foreign report files are stored as hashed artefacts and parsed into the local verdict type.

## verdict

safe with noted risk
