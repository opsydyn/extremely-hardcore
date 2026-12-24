# domain map: eh verification hardening

## relevant workflow, inputs, outcomes and effects

The Stop hook discovers a run only inside the current repository, validates it, and exits 2 unless the run is complete and current. Tripwires diff against `GITHUB_BASE_SHA` or `run.baselineRef` before `origin/main`/`main`. High-risk approval may be a signed local record or a GitHub review bound to HEAD. Canaries must belong to the same `runId` and still match passing evidence.

## domain terms

- **baselineRef**: HEAD SHA recorded at `eh init`, used as the tripwire diff anchor.
- **Signed approval**: Ed25519 signature over the canonical approval payload.
- **GitHub review binding**: an approving pull-request review whose commit SHA matches HEAD.
- **Out-of-band trust**: a public key or GitHub review that the agent cannot mint from workspace files alone.

## policies/rules

- `stop_hook_active` never skips validation.
- Stdin `run_path` is untrusted.
- `--report` files are hashed artefacts and the source of structured re-derivation when present.
- Unsigned high-risk approval fails when a public key is configured or signed approval is required.

## invariants

- A canary `runId` must match the current run.
- A signature payload must match the current run, fingerprint, evidence digests, and canary digest.
- A GitHub review must approve the exact HEAD SHA.

## ambiguity

GitHub review binding depends on injected review payloads or the pull-request reviews API. Offline validation without those inputs still uses local signed or unsigned approvals according to configuration.
