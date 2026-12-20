import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureEvidence } from "../../protocol/evidence";
import { transitionToComplete } from "../../protocol/transition";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import { createGitWorkspace } from "./support";

const CLI_PATH = join(import.meta.dir, "..", "..", "scripts", "eh.ts");
const HOOK_PATH = join(import.meta.dir, "..", "..", "scripts", "stop-hook.ts");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function createRun(): { root: string; runPath: string } {
  const root = createGitWorkspace("extremely-hardcore stop hook ");
  roots.push(root);
  const runPath = join(root, ".extremely-hardcore", "runs", "stop-hook");
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        changeId: "stop-hook",
        initialState: "implemented",
        risk: "standard",
        acceptanceCriteria: [{ id: "checks-pass", description: "Checks pass.", evidenceIds: [] }],
        blockers: [],
      },
      null,
      2,
    )}\n`,
  );
  return { root, runPath };
}

function run(root: string, script: string, args: string[]): ReturnType<typeof Bun.spawnSync> {
  return Bun.spawnSync(["bun", script, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
}

describe("eh stop-hook", () => {
  test("exits 2 and prints missing proof when no evidence exists", () => {
    const { root, runPath } = createRun();
    const result = run(root, CLI_PATH, ["stop-hook", runPath]);

    expect(result.exitCode).toBe(2);
    expect(result.stderr?.toString() ?? "").toContain("criterion.uncovered");
    expect(result.stderr?.toString() ?? "").toMatch(/missing|stale|failing/i);
  });

  test("exits 2 when evidence is stale", async () => {
    const { root, runPath } = createRun();
    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["bun", "-e", "process.exit(0)"],
    });
    writeFileSync(join(root, "tracked.txt"), "changed after evidence\n");

    const result = run(root, HOOK_PATH, [runPath]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr?.toString() ?? "").toContain("evidence.stale");
  });

  test("exits 0 when fingerprint-bound verification is satisfied", async () => {
    const { root, runPath } = createRun();
    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["bun", "-e", "process.exit(0)"],
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    expect(transitionToComplete(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root }).ok).toBe(true);

    const result = run(root, CLI_PATH, ["stop-hook", runPath]);
    expect(result.exitCode).toBe(0);
    expect(result.stderr?.toString() ?? "").toBe("");
  });

  test("exits 2 when the run is still implemented", async () => {
    const { root, runPath } = createRun();
    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["bun", "-e", "process.exit(0)"],
    });

    const result = run(root, HOOK_PATH, [runPath]);
    expect(result.exitCode).toBe(2);
    expect(result.stderr?.toString() ?? "").toContain("run.state: expected complete, found implemented");
  });
});
