import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordCanary, readCanaries, validateCanary } from "../../protocol/canary";
import { validateCompletion } from "../../protocol/validate-run";
import { captureEvidence } from "../../protocol/evidence";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import { commitTestApprover, createGitWorkspace, installTestApprover, recordSignedTestApproval } from "./support";

const CANARY_COMMAND = [
  "bun",
  "-e",
  "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
];

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

async function createHighRiskRun(): Promise<{ root: string; runPath: string; approver: ReturnType<typeof installTestApprover> }> {
  const root = createGitWorkspace("extremely-hardcore canary ");
  roots.push(root);
  const approver = installTestApprover(root);
  commitTestApprover(root);
  writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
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
    command: CANARY_COMMAND,
  });
  return { root, runPath, approver };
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
      command: CANARY_COMMAND,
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
    const alwaysPass = ["bun", "-e", "process.exit(0)"];
    await captureEvidence({ runPath, criterionId: "checks-pass", command: alwaysPass });
    await expect(
      recordCanary({
        runPath,
        file: "guard.ts",
        find: "true",
        replace: "false",
        command: alwaysPass,
      }),
    ).rejects.toThrow(/did not fail/);
  });

  test("high-risk completion requires a current canary", async () => {
    const { root, runPath, approver } = await createHighRiskRun();
    const fingerprint = computeWorkspaceFingerprint(root);
    const missing = validateCompletion(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root });
    expect(missing.errors.map(({ code }) => code)).toContain("canary.required");

    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: CANARY_COMMAND,
    });
    recordSignedTestApproval(runPath, approver, {
      approver: "reviewer",
      decision: "approved",
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      reason: "reviewed",
    });

    const valid = validateCompletion(runPath, {
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      workspaceRoot: root,
      approverPublicKeys: [approver.publicPem],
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
      command: CANARY_COMMAND,
    });
    writeFileSync(join(root, "tracked.txt"), "changed after canary\n");

    const result = validateCanary(runPath, computeWorkspaceFingerprint(root));
    expect(result.ok).toBe(false);
    expect(result.errors.map(({ code }) => code)).toContain("canary.stale");
  });
});
