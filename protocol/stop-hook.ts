import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { deriveCurrentState, readTransitions } from "./transition";
import { readRun, validateCompletion } from "./validate-run";
import { computeWorkspaceFingerprint, findWorkspaceRoot } from "./workspace-fingerprint";

export type StopHookResult = {
  exitCode: 0 | 2;
  messages: string[];
};

export function discoverRunPath(startPath: string, explicit?: string): string | undefined {
  if (explicit) {
    return explicit;
  }
  const root = findWorkspaceRoot(startPath);
  const runsDir = join(root, ".extremely-hardcore", "runs");
  if (!existsSync(runsDir)) {
    return undefined;
  }
  const runs = readdirSync(runsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(runsDir, entry.name, "run.json")))
    .map((entry) => join(runsDir, entry.name));
  return runs.length === 1 ? runs[0] : undefined;
}

export function evaluateStopHook(startPath: string, runPath?: string): StopHookResult {
  try {
    const resolved = discoverRunPath(startPath, runPath);
    if (!resolved) {
      return {
        exitCode: 2,
        messages: [
          "eh verification is missing: no unique protocol run was found",
          "create a run, capture fingerprint-bound evidence, then retry",
        ],
      };
    }

    const workspaceRoot = findWorkspaceRoot(resolved);
    const workspaceFingerprint = computeWorkspaceFingerprint(workspaceRoot);
    const run = readRun(resolved);
    const state = deriveCurrentState(run.initialState, readTransitions(resolved));
    const validation = validateCompletion(resolved, { workspaceFingerprint, workspaceRoot });
    if (state === "complete" && validation.ok) {
      return { exitCode: 0, messages: [] };
    }

    return {
      exitCode: 2,
      messages: [
        "eh verification is missing, stale, or failing",
        ...(state === "complete" ? [] : [`run.state: expected complete, found ${state}`]),
        ...validation.errors.map((error) => `${error.code}: ${error.message}`),
      ],
    };
  } catch (error) {
    return {
      exitCode: 2,
      messages: [
        "eh verification is missing, stale, or failing",
        error instanceof Error ? error.message : String(error),
      ],
    };
  }
}
