import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { RunDefinition } from "./types";
import { readRun } from "./validate-run";
import { findWorkspaceRoot } from "./workspace-fingerprint";

export function initRun(runPath: string): RunDefinition {
  const run = readRun(runPath);
  const root = findWorkspaceRoot(runPath);
  const baselineRef = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: root,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  const next: RunDefinition = {
    ...run,
    runId: run.runId ?? run.changeId,
    baselineRef,
  };
  writeFileSync(join(runPath, "run.json"), `${JSON.stringify(next, null, 2)}\n`);
  return next;
}
