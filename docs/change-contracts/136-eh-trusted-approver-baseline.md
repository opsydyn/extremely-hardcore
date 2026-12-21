# change contract: trusted approver baseline

## user intent

Stop trusting `run.json` `baselineRef` when loading approver keys or checking key-file modifications. Keep `baselineRef` for tripwire scans. Do not merge.

## acceptance evidence

- Scenario A and Scenario B regression tests fail with `approval.key-file-modified`.
- `bun run validate`, `bun run test`, `bunx tsc --noEmit`.
