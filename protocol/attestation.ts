import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { effectiveRisk } from "./gate";
import { deriveCurrentState, readTransitions } from "./transition";
import { tryScanTripwires } from "./tripwires";
import { readRun, validateCompletion } from "./validate-run";
import type { GithubReviewBinding } from "./github-review";
import type { RunState, ValidationResult } from "./types";
import { tryFindWorkspaceRoot } from "./workspace-fingerprint";

export type AttestationArtifact = {
  path: string;
  sha256: string;
  bytes: number;
};

export type RunAttestation = {
  schemaVersion: 1;
  kind: "extremely-hardcore.run-attestation";
  generatedAt: string;
  changeId: string;
  state: RunState;
  risk: string;
  workspaceFingerprint: string;
  valid: boolean;
  validation: ValidationResult;
  artifacts: AttestationArtifact[];
  limitations: string[];
};

export type AttestationOptions = {
  workspaceFingerprint: string;
  workspaceRoot?: string;
  requireSignedApproval?: boolean;
  githubReview?: GithubReviewBinding;
  approverPublicKeys?: string[];
};

export function createAttestation(runPath: string, options: AttestationOptions): RunAttestation {
  const run = readRun(runPath);
  const state = deriveCurrentState(run.initialState, readTransitions(runPath));
  const validation = validateCompletion(runPath, options);
  const artifacts = ["run.json", "transitions.jsonl", "approvals.jsonl", "canaries.jsonl", "bundle.json"]
    .filter((path) => existsSync(join(runPath, path)))
    .map((path) => digestArtifact(runPath, path));
  const workspaceRoot = options.workspaceRoot ?? tryFindWorkspaceRoot(runPath);
  const tripwires = workspaceRoot
    ? tryScanTripwires(workspaceRoot, { baselineRef: run.baselineRef })
    : [{ file: runPath, reason: "scan-error", match: "workspace root could not be resolved" }];
  return {
    schemaVersion: 1,
    kind: "extremely-hardcore.run-attestation",
    generatedAt: new Date().toISOString(),
    changeId: run.changeId,
    state,
    risk: effectiveRisk(run.risk, tripwires),
    workspaceFingerprint: options.workspaceFingerprint,
    valid: state === "complete" && validation.ok,
    validation,
    artifacts,
    limitations: [
      "attestation file is derived local traceability; high-risk approval may carry an out-of-band Ed25519 signature",
      "derived from the current workspace and run directory",
      "agent identity, command ownership, sandbox enforcement, and provider compliance are not attested",
    ],
  };
}

function digestArtifact(runPath: string, relativePath: string): AttestationArtifact {
  const source = readFileSync(join(runPath, relativePath));
  return {
    path: relativePath,
    sha256: createHash("sha256").update(source).digest("hex"),
    bytes: statSync(join(runPath, relativePath)).size,
  };
}
