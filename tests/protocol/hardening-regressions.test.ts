import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordApproval } from "../../protocol/approvals";
import { recordCanary, validateCanary } from "../../protocol/canary";
import { captureEvidence } from "../../protocol/evidence";
import { canonicalApprovalPayload } from "../../protocol/approvals";
import { verifyGithubApprovingReview } from "../../protocol/github-review";
import { scanTripwires } from "../../protocol/tripwires";
import { validateCompletion } from "../../protocol/validate-run";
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

function workspace(prefix: string): string {
  const root = createGitWorkspace(prefix);
  roots.push(root);
  return root;
}

function writeRun(root: string, changeId: string, overrides: Record<string, unknown> = {}): string {
  const runPath = join(root, ".extremely-hardcore", "runs", changeId);
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    `${JSON.stringify({
      schemaVersion: 1,
      changeId,
      runId: changeId,
      initialState: "implemented",
      risk: "standard",
      acceptanceCriteria: [{ id: "checks-pass", description: "Checks pass.", evidenceIds: [] }],
      blockers: [],
      ...overrides,
    }, null, 2)}\n`,
  );
  return runPath;
}

async function completeStandardRun(root: string, runPath: string): Promise<void> {
  await captureEvidence({
    runPath,
    criterionId: "checks-pass",
    command: ["bun", "-e", "process.exit(0)"],
  });
  const fingerprint = computeWorkspaceFingerprint(root);
  const result = Bun.spawnSync(["bun", CLI_PATH, "transition", runPath, "complete"], {
    cwd: root,
    stdout: "pipe",
    stderr: "pipe",
  });
  if (result.exitCode !== 0) {
    throw new Error(result.stderr?.toString() ?? "transition failed");
  }
  void fingerprint;
}

describe("stop-hook hardening", () => {
  test("stop_hook_active true still exits 2 when the run is unverified", () => {
    const root = workspace("hardening stop active ");
    const runPath = writeRun(root, "stop-active");
    const result = Bun.spawnSync(["bun", HOOK_PATH, runPath], {
      cwd: root,
      stdin: Buffer.from(JSON.stringify({ stop_hook_active: true })),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(result.exitCode).toBe(2);
    expect(result.stderr?.toString() ?? "").toMatch(/missing|stale|failing|uncovered/i);
  });

  test("decoy run_path outside the current repository exits 2", async () => {
    const root = workspace("hardening decoy host ");
    writeRun(root, "host-run");
    const decoyRoot = workspace("hardening decoy other ");
    const decoyRun = writeRun(decoyRoot, "decoy-run");
    await completeStandardRun(decoyRoot, decoyRun);

    const fromStdin = Bun.spawnSync(["bun", HOOK_PATH], {
      cwd: root,
      stdin: Buffer.from(JSON.stringify({ run_path: decoyRun })),
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(fromStdin.exitCode).toBe(2);

    const fromArgv = Bun.spawnSync(["bun", HOOK_PATH, decoyRun], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(fromArgv.exitCode).toBe(2);
    expect(fromArgv.stderr?.toString() ?? "").toMatch(/outside|confined|runs/i);
  });
});

describe("tripwire and parser hardening", () => {
  test("eh tripwires --fail-on-escalation exits non-zero when findings exist", () => {
    const root = workspace("hardening fail on escalation ");
    writeFileSync(join(root, "tracked.txt"), "test.skip('hidden', () => {})\n");
    const printed = Bun.spawnSync(["bun", CLI_PATH, "tripwires"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(printed.exitCode).toBe(0);
    expect(printed.stdout?.toString() ?? "").toContain("\"escalated\": true");

    const failed = Bun.spawnSync(["bun", CLI_PATH, "tripwires", "--fail-on-escalation"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(failed.exitCode).not.toBe(0);
  });

  test("re-derives structured verdicts from the hashed --report artefact", async () => {
    const root = workspace("hardening report artefact ");
    const runPath = writeRun(root, "report-artefact");
    const reportPath = join(root, "mutation-report.json");
    writeFileSync(reportPath, JSON.stringify({ total: 2, killed: 1, survived: 1 }));
    const evidence = await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      verdictKind: "mutation",
      verdictReport: readFileSync(reportPath, "utf8"),
      command: ["bun", "-e", "console.log(JSON.stringify({ total: 2, killed: 2, survived: 0 }))"],
    });
    expect(evidence.reportPath).toBeDefined();
    expect(evidence.reportSha256).toMatch(/^[a-f0-9]{64}$/);

    const evidencePath = join(runPath, "evidence", `${evidence.evidenceId}.json`);
    const stored = JSON.parse(readFileSync(evidencePath, "utf8")) as {
      verdictKind?: string;
      verdict?: { ok: boolean };
    };
    delete stored.verdictKind;
    if (stored.verdict) {
      stored.verdict.ok = true;
    }
    writeFileSync(evidencePath, `${JSON.stringify(stored, null, 2)}\n`);

    const result = validateCompletion(runPath, {
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      workspaceRoot: root,
    });
    expect(result.errors.map(({ code }) => code)).toContain("evidence.verdict-failed");
  });

  test("baselineRef still finds tripwires after commits on main", () => {
    const root = workspace("hardening baseline main ");
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    const baselineRef = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    writeFileSync(join(root, "tracked.txt"), "test.skip('hidden', () => {})\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "weaken on main"], { cwd: root });

    expect(scanTripwires(root).some((finding) => finding.reason === "test-skip")).toBe(false);
    expect(scanTripwires(root, { baselineRef }).some((finding) => finding.reason === "test-skip")).toBe(true);
  });

  test("flags a pure rename of a test file", () => {
    const root = workspace("hardening test rename ");
    writeFileSync(join(root, "example.test.ts"), "expect(1).toBe(1);\n");
    execFileSync("git", ["add", "example.test.ts"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "add test"], { cwd: root });
    execFileSync("git", ["mv", "example.test.ts", "example.moved.test.ts"], { cwd: root });

    const findings = scanTripwires(root);
    expect(findings.some((finding) => finding.reason === "test-renamed")).toBe(true);
  });
});

describe("canary and approval hardening", () => {
  test("rejects a canary replayed from another run", async () => {
    const root = workspace("hardening canary replay ");
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const command = [
      "bun",
      "-e",
      "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
    ];
    const first = writeRun(root, "canary-a", { risk: "high" });
    const second = writeRun(root, "canary-b", { risk: "high" });
    await captureEvidence({ runPath: first, criterionId: "checks-pass", command });
    await captureEvidence({ runPath: second, criterionId: "checks-pass", command });
    await recordCanary({
      runPath: first,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    writeFileSync(join(second, "canaries.jsonl"), readFileSync(join(first, "canaries.jsonl")));

    const result = validateCanary(second, computeWorkspaceFingerprint(root));
    expect(result.ok).toBe(false);
    expect(result.errors.map(({ code }) => code)).toContain("canary.run-mismatch");
  });

  test("accepts a signed high-risk approval and rejects forged or tampered records", async () => {
    const root = workspace("hardening signed approval ");
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const command = [
      "bun",
      "-e",
      "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
    ];
    const runPath = writeRun(root, "signed-approval", { risk: "high" });
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });

    const { publicKey, privateKey } = generateKeyPairSync("ed25519");
    const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
    const fingerprint = computeWorkspaceFingerprint(root);
    const previous = process.env.EH_APPROVER_PUBLIC_KEY;
    process.env.EH_APPROVER_PUBLIC_KEY = publicPem;
    try {
      recordApproval(runPath, {
        approver: "Alan Currie",
        decision: "approved",
        gate: "complete",
        workspaceFingerprint: fingerprint,
        reason: "forged unsigned approval",
      });
      const unsigned = validateCompletion(runPath, {
        workspaceFingerprint: fingerprint,
        workspaceRoot: root,
        requireSignedApproval: true,
      });
      expect(unsigned.errors.map(({ code }) => code)).toContain("approval.unsigned");

      const payload = canonicalApprovalPayload(runPath, {
        approver: "Alan Currie",
        decision: "approved",
        timestamp: new Date().toISOString(),
        workspaceFingerprint: fingerprint,
      });
      const signature = sign(null, Buffer.from(payload), privateKey).toString("base64");
      writeFileSync(join(runPath, "approvals.jsonl"), "");
      recordApproval(runPath, {
        approver: "Alan Currie",
        decision: "approved",
        gate: "complete",
        workspaceFingerprint: fingerprint,
        reason: "signed approval",
        signature,
        timestamp: JSON.parse(payload).timestamp as string,
      });
      const signed = validateCompletion(runPath, {
        workspaceFingerprint: fingerprint,
        workspaceRoot: root,
        requireSignedApproval: true,
      });
      expect(signed.ok).toBe(true);

      const approvalPath = join(runPath, "approvals.jsonl");
      const approval = JSON.parse(readFileSync(approvalPath, "utf8")) as { workspaceFingerprint: string };
      approval.workspaceFingerprint = "tampered-fingerprint";
      writeFileSync(approvalPath, `${JSON.stringify(approval)}\n`);
      const tampered = validateCompletion(runPath, {
        workspaceFingerprint: fingerprint,
        workspaceRoot: root,
        requireSignedApproval: true,
      });
      expect(tampered.ok).toBe(false);
    } finally {
      if (previous === undefined) {
        delete process.env.EH_APPROVER_PUBLIC_KEY;
      } else {
        process.env.EH_APPROVER_PUBLIC_KEY = previous;
      }
    }
  });
});

test("binds a GitHub approving review to the exact head SHA", () => {
  const head = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  expect(verifyGithubApprovingReview([
    { user: { login: "alan" }, state: "APPROVED", commit_id: head },
  ], head)).toMatchObject({ ok: true, approver: "alan", commitId: head });
  expect(verifyGithubApprovingReview([
    { user: { login: "alan" }, state: "APPROVED", commit_id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb" },
  ], head).ok).toBe(false);
});

test("eh ci smoke script completes a disposable run", () => {
  const result = Bun.spawnSync(["bun", join(import.meta.dir, "..", "..", "scripts", "eh-ci-smoke.ts")], {
    cwd: tmpdir(),
    stdout: "pipe",
    stderr: "pipe",
    env: { ...process.env, GITHUB_BASE_SHA: "ffffffffffffffffffffffffffffffffffffffff" },
  });
  expect(result.exitCode).toBe(0);
});
