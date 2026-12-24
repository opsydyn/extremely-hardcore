# decision challenge: baseline approver keys

## trigger

This proposal changes the high-risk approval security and provenance boundary.

## proposal and claims

Read `approvers.pub` and `.github/approvers.pub` only from the baseline commit. Reject local signed approval when those files change. Honour env public keys only in CI or through typed test options.

## existing-platform ownership

Git owns baseline commits and diffs. This repository owns the local gate that decides which keys are trusted.

## durable differentiated value

An agent must not be able to swap the working-tree public key, re-run evidence, and self-sign a high-risk completion.

## strongest counterargument

Local fixtures currently write working-tree keys. Those fixtures must commit the key on the baseline instead of keeping a mutable trust file.

## claim-to-evidence map

| Claim | Current evidence | Gap | Required evidence |
| --- | --- | --- | --- |
| Working-tree key swaps cannot authorise approval | Keys are read from the working tree | Agent can overwrite `.github/approvers.pub` | Overwrite and feature-branch swap tests |
| New key files cannot bootstrap trust | Untracked `approvers.pub` is loaded | Agent can add a root key | Added-key fail-closed test |
| Local env keys cannot bypass baseline loading | Env keys are always honoured | Local override | Non-CI env override test |

## minimum credible slice

Baseline key loading, key-file diff rejection, CI-only env overrides, fixture updates, and regression tests.

## stop conditions

- A working-tree or feature-branch key swap can complete a high-risk run with a local signature.
- Adding `approvers.pub` after the baseline can authorise a self-signed approval.
- Setting `EH_APPROVER_PUBLIC_KEY` outside CI bypasses baseline key loading.

## verdict

proceed

## rationale

The user authorised this remaining B2 fix. Working-tree key files are mutable by the agent under review.
