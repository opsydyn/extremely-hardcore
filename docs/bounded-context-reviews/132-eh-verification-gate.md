# bounded-context review: eh verification gate

## proposed change

Add verdict, tripwire, canary, CI, and Stop-hook modules beside the existing protocol validator. Keep `scripts/eh.ts` as the CLI adapter.

## affected contexts

- Protocol validation and evidence capture
- CLI delivery (`eh ci`, Stop hook)
- Skills and `AGENTS.md` routing
- GitHub workflow scheduling

## allowed dependencies

- Protocol modules may read Git workspace state, run artefacts, and command logs.
- CLI scripts may call protocol functions.
- Workflows may invoke `bun run eh ci` and upload derived artefacts.

## suspicious dependencies

- Importing Rat Stack, Spock, Moon, or Stryker packages into `protocol/`.
- Letting CI artefacts become protocol input.
- Making Markdown skills depend on Bun.

## data ownership

The run directory owns evidence, tripwire, and canary records. Git owns the workspace fingerprint inputs. External tools own their native reports; `eh` stores only the parsed verdict.

## transaction boundaries

Evidence capture writes the log, evidence JSON, optional verdict, and criterion pointer. Canary recording mutates a workspace file only for the planted check and must restore it before writing the canary record.

## integration events

None. CI uploads derived `summary.txt` and `attestation.json`.

## anti-corruption needs

Parsers translate foreign report shapes into one local verdict type. Unknown commands keep exit-code evidence.

## verdict

safe with noted risk
