import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordCanary, readCanaries, validateCanary } from "../../protocol/canary";
import { validateCompletion } from "../../protocol/validate-run";
import { captureEvidence } from "../../protocol/evidence";
import { recordApproval } from "../../protocol/approvals";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import { createGitWorkspace } from "./support";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function createHighRiskRun(): Promise<{ root: string; runPath: string }> {
  const root = createGitWorkspace("extremely-hardcore canary ");
  roots.push(root);
  writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
  const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
  execFileSync("git", ["add", "guard.ts"], { cwd: root });
  execFileSync("git", ["commit", "-qm", "guard"], { cwd: root });

  const runPath = join(root, ".extremely-hardcore", "runs", "canary");
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        changeId: "canary",
        initialState: "implemented",
        risk: "high",
        acceptanceCriteria: [{ id: "checks-pass", description: "Checks pass.", evidenceIds: [] }],
        blockers: [],
      },
      null,
      2,
    )}\n`,
  );
  await captureEvidence({
    runPath,
    criterionId: "checks-pass",
    command: ["bun", "-e", "process.exit(0)"],
  });
  return { root, runPath };
}

describe("negative-control canary", () => {
  test("records a planted failure, restores the file, and binds the fingerprint", async () => {
    const { root, runPath } = await createHighRiskRun();
    const before = readFileSync(join(root, "guard.ts"), "utf8");

    const canary = await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: ["bun", "-e", "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('false') ? 1 : 0)"],
    });

    expect(canary.checkFailed).toBe(true);
    expect(canary.reverted).toBe(true);
    expect(canary.workspaceFingerprint).toBe(computeWorkspaceFingerprint(root));
    expect(readFileSync(join(root, "guard.ts"), "utf8")).toBe(before);
    expect(readCanaries(runPath)).toHaveLength(1);
    expect(validateCanary(runPath, canary.workspaceFingerprint).ok).toBe(true);
  });

  test("rejects a canary when the planted fault did not fail the check", async () => {
    const { runPath } = await createHighRiskRun();
    await expect(
      recordCanary({
        runPath,
        file: "guard.ts",
        find: "true",
        replace: "false",
        command: ["bun", "-e", "process.exit(0)"],
      }),
    ).rejects.toThrow(/did not fail/);
  });

  test("high-risk completion requires a current canary", async () => {
    const { root, runPath } = await createHighRiskRun();
    const fingerprint = computeWorkspaceFingerprint(root);
    recordApproval(runPath, {
      approver: "reviewer",
      decision: "approved",
      gate: "complete",
      workspaceFingerprint: fingerprint,
      reason: "reviewed",
    });

    const missing = validateCompletion(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root });
    expect(missing.errors.map(({ code }) => code)).toContain("canary.required");

    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: ["bun", "-e", "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('false') ? 1 : 0)"],
    });

    const valid = validateCompletion(runPath, {
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      workspaceRoot: root,
    });
    expect(valid.ok).toBe(true);
  });

  test("rejects a canary from a different workspace fingerprint", async () => {
    const { root, runPath } = await createHighRiskRun();
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: ["bun", "-e", "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('false') ? 1 : 0)"],
    });
    writeFileSync(join(root, "tracked.txt"), "changed after canary\n");

    const result = validateCanary(runPath, computeWorkspaceFingerprint(root));
    expect(result.ok).toBe(false);
    expect(result.errors.map(({ code }) => code)).toContain("canary.stale");
  });
});
