import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordApproval } from "../../protocol/approvals";
import { recordCanary, validateCanary } from "../../protocol/canary";
import { captureEvidence } from "../../protocol/evidence";
import { canonicalApprovalPayload } from "../../protocol/approvals";
import { verifyGithubApprovingReview } from "../../protocol/github-review";
import { scanTripwires } from "../../protocol/tripwires";
import { transitionToComplete } from "../../protocol/transition";
import { validateCompletion } from "../../protocol/validate-run";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import { createGitWorkspace, installTestApprover, publishOriginMain, recordSignedTestApproval } from "./support";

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
        approverPublicKeys: [publicPem],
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
        approverPublicKeys: [publicPem],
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
        approverPublicKeys: [publicPem],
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

describe("B1-B4 signing and GitHub review blockers", () => {
  test("B1: unsigned high-risk approval fails closed by default", async () => {
    const root = workspace("hardening unsigned default ");
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const command = [
      "bun",
      "-e",
      "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
    ];
    const runPath = writeRun(root, "unsigned-default", { risk: "high" });
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordApproval(runPath, {
      approver: "Alan Currie",
      decision: "approved",
      gate: "complete",
      workspaceFingerprint: fingerprint,
      reason: "unsigned name-only approval",
    });

    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.map(({ code }) => code).some((code) => code.startsWith("approval."))).toBe(true);

    const transition = transitionToComplete(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(transition.ok).toBe(false);

    writeFileSync(join(runPath, "transitions.jsonl"), `${JSON.stringify({
      schemaVersion: 1,
      transitionId: "forced",
      from: "implemented",
      to: "complete",
      at: new Date().toISOString(),
      workspaceFingerprint: fingerprint,
      evidenceIds: [],
    })}\n`);
    const hook = Bun.spawnSync(["bun", HOOK_PATH, runPath], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(hook.exitCode).toBe(2);
  });

  test("B2: missing public key fails closed and approvers.pub is fingerprinted", async () => {
    const root = workspace("hardening missing pubkey ");
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const command = [
      "bun",
      "-e",
      "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
    ];
    const runPath = writeRun(root, "missing-pubkey", { risk: "high" });
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordApproval(runPath, {
      approver: "Alan Currie",
      decision: "approved",
      gate: "complete",
      workspaceFingerprint: fingerprint,
      reason: "no trusted key configured",
      signature: "Zm9yZ2Vk",
    });
    const missingKey = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(missingKey.ok).toBe(false);

    const before = computeWorkspaceFingerprint(root);
    writeFileSync(join(root, "approvers.pub"), "-----BEGIN PUBLIC KEY-----\ntest\n-----END PUBLIC KEY-----\n");
    expect(computeWorkspaceFingerprint(root)).not.toBe(before);
    expect(scanTripwires(root).some((finding) => finding.file === "approvers.pub")).toBe(true);
    writeFileSync(join(root, "approvers.pub"), "-----BEGIN PUBLIC KEY-----\nchanged\n-----END PUBLIC KEY-----\n");
    expect(scanTripwires(root).some((finding) => finding.file === "approvers.pub")).toBe(true);
  });

  test("B3: EH_GITHUB_REVIEWS_JSON has no effect on approval validation", async () => {
    const root = workspace("hardening reviews env ");
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const command = [
      "bun",
      "-e",
      "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
    ];
    const runPath = writeRun(root, "reviews-env", { risk: "high" });
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const previous = process.env.EH_GITHUB_REVIEWS_JSON;
    process.env.EH_GITHUB_REVIEWS_JSON = JSON.stringify([
      {
        user: { login: "alan" },
        state: "APPROVED",
        commit_id: head,
        author_association: "OWNER",
      },
    ]);
    try {
      const result = validateCompletion(runPath, {
        workspaceFingerprint: computeWorkspaceFingerprint(root),
        workspaceRoot: root,
      });
      expect(result.ok).toBe(false);
      expect(result.errors.map(({ code }) => code)).toContain("approval.required");
    } finally {
      if (previous === undefined) {
        delete process.env.EH_GITHUB_REVIEWS_JSON;
      } else {
        process.env.EH_GITHUB_REVIEWS_JSON = previous;
      }
    }
  });

  test("B4: GitHub review binding rejects bots, later changes requested, and mismatched SHAs", () => {
    const head = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
    const other = "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
    expect(verifyGithubApprovingReview([
      {
        user: { login: "random-user" },
        state: "APPROVED",
        commit_id: head,
        author_association: "NONE",
      },
    ], head).ok).toBe(false);
    expect(verifyGithubApprovingReview([
      {
        user: { login: "dependabot[bot]", type: "Bot" },
        state: "APPROVED",
        commit_id: head,
        author_association: "COLLABORATOR",
      },
    ], head).ok).toBe(false);
    expect(verifyGithubApprovingReview([
      {
        user: { login: "alan" },
        state: "APPROVED",
        commit_id: head,
        author_association: "OWNER",
        submitted_at: "2026-12-20T10:00:00Z",
      },
      {
        user: { login: "alan" },
        state: "CHANGES_REQUESTED",
        commit_id: head,
        author_association: "OWNER",
        submitted_at: "2026-12-20T11:00:00Z",
      },
    ], head).ok).toBe(false);
    expect(verifyGithubApprovingReview([
      {
        user: { login: "alan" },
        state: "APPROVED",
        commit_id: head,
        author_association: "OWNER",
      },
    ], head)).toMatchObject({ ok: true, approver: "alan", commitId: head });
    expect(verifyGithubApprovingReview([
      {
        user: { login: "alan" },
        state: "APPROVED",
        commit_id: other,
        author_association: "OWNER",
      },
    ], head).ok).toBe(false);
  });
});

describe("B2 baseline approver keys", () => {
  const command = [
    "bun",
    "-e",
    "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
  ];

  async function prepareHighRisk(root: string, changeId: string): Promise<string> {
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    const runPath = writeRun(root, changeId, { risk: "high" });
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    return runPath;
  }

  function forceComplete(runPath: string, fingerprint: string): void {
    writeFileSync(join(runPath, "transitions.jsonl"), `${JSON.stringify({
      schemaVersion: 1,
      transitionId: "forced",
      from: "implemented",
      to: "complete",
      at: new Date().toISOString(),
      workspaceFingerprint: fingerprint,
      evidenceIds: [],
    })}\n`);
  }

  test("rejects a working-tree or feature-branch key swap", async () => {
    const root = workspace("hardening key swap ");
    mkdirSync(join(root, ".github"), { recursive: true });
    const baseline = installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "baseline key"], { cwd: root });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    publishOriginMain(root);

    const runPath = await prepareHighRisk(root, "key-swap");
    const agent = installTestApprover(root, ".github/approvers.pub");
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed after key swap",
    });

    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.map(({ code }) => code).some((code) =>
      code === "approval.key-file-modified" || code === "approval.baseline-untrusted"
    )).toBe(true);
    expect(transitionToComplete(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root }).ok).toBe(false);
    forceComplete(runPath, fingerprint);
    expect(Bun.spawnSync(["bun", HOOK_PATH, runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(2);

    execFileSync("git", ["checkout", "-q", "--", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
    writeFileSync(join(root, ".github", "approvers.pub"), agent.publicPem);
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "swap key"], { cwd: root });
    const swappedFingerprint = computeWorkspaceFingerprint(root);
    writeFileSync(join(runPath, "approvals.jsonl"), "");
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: swappedFingerprint,
      reason: "self-signed after committed key swap",
    });
    const committed = validateCompletion(runPath, {
      workspaceFingerprint: swappedFingerprint,
      workspaceRoot: root,
    });
    expect(committed.errors.map(({ code }) => code).some((code) =>
      code === "approval.key-file-modified" || code === "approval.baseline-untrusted"
    )).toBe(true);
    void baseline;
  });

  test("rejects a newly added approvers.pub when the baseline has no key", async () => {
    const root = workspace("hardening added key ");
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    const runPath = await prepareHighRisk(root, "added-key");
    const agent = installTestApprover(root);
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed with a new key file",
    });
    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    forceComplete(runPath, fingerprint);
    expect(Bun.spawnSync(["bun", HOOK_PATH, runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(2);
  });

  test("ignores EH_APPROVER_PUBLIC_KEY outside CI", async () => {
    const root = workspace("hardening env key ");
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    const runPath = await prepareHighRisk(root, "env-key");
    const agent = installTestApprover(root);
    const previousKey = process.env.EH_APPROVER_PUBLIC_KEY;
    const previousCi = process.env.CI;
    const previousActions = process.env.GITHUB_ACTIONS;
    process.env.EH_APPROVER_PUBLIC_KEY = agent.publicPem;
    delete process.env.CI;
    delete process.env.GITHUB_ACTIONS;
    try {
      await captureEvidence({ runPath, criterionId: "checks-pass", command });
      await recordCanary({
        runPath,
        file: "guard.ts",
        find: "true",
        replace: "false",
        command,
      });
      const fingerprint = computeWorkspaceFingerprint(root);
      recordSignedTestApproval(runPath, agent, {
        approver: "agent",
        decision: "approved",
        workspaceFingerprint: fingerprint,
        reason: "self-signed with env key",
      });
      const validation = validateCompletion(runPath, {
        workspaceFingerprint: fingerprint,
        workspaceRoot: root,
      });
      expect(validation.ok).toBe(false);
    } finally {
      if (previousKey === undefined) {
        delete process.env.EH_APPROVER_PUBLIC_KEY;
      } else {
        process.env.EH_APPROVER_PUBLIC_KEY = previousKey;
      }
      if (previousCi === undefined) {
        delete process.env.CI;
      } else {
        process.env.CI = previousCi;
      }
      if (previousActions === undefined) {
        delete process.env.GITHUB_ACTIONS;
      } else {
        process.env.GITHUB_ACTIONS = previousActions;
      }
    }
  });

  test("Scenario A: rejects a key swap committed before eh init", async () => {
    const root = workspace("hardening preinit key swap ");
    mkdirSync(join(root, ".github"), { recursive: true });
    installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "trusted baseline key"], { cwd: root });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    publishOriginMain(root);
    execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
    const agent = installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "agent key swap"], { cwd: root });

    const runPath = writeRun(root, "preinit-swap", { risk: "high" });
    expect(Bun.spawnSync(["bun", CLI_PATH, "init", runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed after pre-init key swap",
    });

    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.map(({ code }) => code).some((code) =>
      code === "approval.key-file-modified" || code === "approval.baseline-untrusted"
    )).toBe(true);
    expect(transitionToComplete(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root }).ok).toBe(false);
    forceComplete(runPath, fingerprint);
    expect(Bun.spawnSync(["bun", HOOK_PATH, runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(2);
  });

  test("Scenario B: rejects a forged run.baselineRef after a key swap", async () => {
    const root = workspace("hardening forged baseline ");
    mkdirSync(join(root, ".github"), { recursive: true });
    installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "trusted baseline key"], { cwd: root });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    publishOriginMain(root);

    const runPath = writeRun(root, "forged-baseline", { risk: "high" });
    expect(Bun.spawnSync(["bun", CLI_PATH, "init", runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(0);
    execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
    const agent = installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "agent key swap"], { cwd: root });
    const swapSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const run = JSON.parse(readFileSync(join(runPath, "run.json"), "utf8")) as { baselineRef?: string };
    run.baselineRef = swapSha;
    writeFileSync(join(runPath, "run.json"), `${JSON.stringify(run, null, 2)}\n`);

    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed after forged baselineRef",
    });

    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.map(({ code }) => code).some((code) =>
      code === "approval.key-file-modified" || code === "approval.baseline-untrusted"
    )).toBe(true);
    expect(transitionToComplete(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root }).ok).toBe(false);
    forceComplete(runPath, fingerprint);
    expect(Bun.spawnSync(["bun", HOOK_PATH, runPath], { cwd: root, stdout: "pipe", stderr: "pipe" }).exitCode).toBe(2);
  });

  async function swappedFeatureRun(prefix: string, withOrigin: boolean): Promise<{
    root: string;
    runPath: string;
    agent: ReturnType<typeof installTestApprover>;
  }> {
    const root = workspace(prefix);
    mkdirSync(join(root, ".github"), { recursive: true });
    installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "trusted baseline key"], { cwd: root });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    if (withOrigin) {
      publishOriginMain(root);
    }
    execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
    const agent = installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "agent key swap"], { cwd: root });
    const runPath = writeRun(root, prefix.trim(), { risk: "high" });
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    await captureEvidence({ runPath, criterionId: "checks-pass", command });
    await recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command,
    });
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed after moving the trusted baseline",
    });
    return { root, runPath, agent };
  }

  function expectBaselineMoveRejected(root: string, runPath: string, env: Record<string, string> = {}): void {
    const fingerprint = computeWorkspaceFingerprint(root);
    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
    });
    expect(validation.ok).toBe(false);
    expect(validation.errors.map(({ code }) => code).some((code) =>
      code === "approval.key-file-modified" || code === "approval.baseline-untrusted"
    )).toBe(true);
    expect(transitionToComplete(runPath, { workspaceFingerprint: fingerprint, workspaceRoot: root }).ok).toBe(false);
    forceComplete(runPath, fingerprint);
    const hook = Bun.spawnSync(["bun", HOOK_PATH, runPath], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CI: "", GITHUB_ACTIONS: "", GITHUB_BASE_SHA: "", ...env },
    });
    expect(hook.exitCode).toBe(2);
  }

  test("rejects a local GITHUB_BASE_SHA override of the key-swap commit", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening env base sha ", true);
    const swapSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const previous = process.env.GITHUB_BASE_SHA;
    const previousActions = process.env.GITHUB_ACTIONS;
    process.env.GITHUB_BASE_SHA = swapSha;
    delete process.env.GITHUB_ACTIONS;
    try {
      expectBaselineMoveRejected(root, runPath, { GITHUB_BASE_SHA: swapSha });
    } finally {
      if (previous === undefined) {
        delete process.env.GITHUB_BASE_SHA;
      } else {
        process.env.GITHUB_BASE_SHA = previous;
      }
      if (previousActions === undefined) {
        delete process.env.GITHUB_ACTIONS;
      } else {
        process.env.GITHUB_ACTIONS = previousActions;
      }
    }
  });

  test("rejects moving local origin/main and main to the key-swap commit", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening move origin main ", true);
    execFileSync("git", ["update-ref", "refs/remotes/origin/main", "HEAD"], { cwd: root });
    execFileSync("git", ["branch", "-f", "main", "HEAD"], { cwd: root });
    expectBaselineMoveRejected(root, runPath);
  });

  test("rejects moving local main to the key-swap commit when no origin exists", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening move local main ", false);
    execFileSync("git", ["branch", "-f", "main", "HEAD"], { cwd: root });
    expectBaselineMoveRejected(root, runPath);
  });

  test("rejects spoofed GITHUB_ACTIONS with GITHUB_BASE_SHA at the key-swap commit", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening spoof actions ", true);
    const swapSha = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
    const previousActions = process.env.GITHUB_ACTIONS;
    const previousBase = process.env.GITHUB_BASE_SHA;
    process.env.GITHUB_ACTIONS = "true";
    process.env.GITHUB_BASE_SHA = swapSha;
    try {
      expectBaselineMoveRejected(root, runPath, { GITHUB_ACTIONS: "true", GITHUB_BASE_SHA: swapSha });
    } finally {
      if (previousActions === undefined) {
        delete process.env.GITHUB_ACTIONS;
      } else {
        process.env.GITHUB_ACTIONS = previousActions;
      }
      if (previousBase === undefined) {
        delete process.env.GITHUB_BASE_SHA;
      } else {
        process.env.GITHUB_BASE_SHA = previousBase;
      }
    }
  });

  test("rejects retargeting origin to a bare repo whose main is the key-swap commit", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening set url origin ", true);
    const fake = mkdtempSync(join(tmpdir(), "eh-fake-origin-"));
    roots.push(fake);
    execFileSync("git", ["init", "-q", "--bare"], { cwd: fake });
    execFileSync("git", ["remote", "set-url", "origin", fake], { cwd: root });
    execFileSync("git", ["push", "-q", "origin", "HEAD:main"], { cwd: root });
    expectBaselineMoveRejected(root, runPath);
  });

  test("rejects an insteadOf rewrite that makes origin report the key-swap commit", async () => {
    const { root, runPath } = await swappedFeatureRun("hardening insteadof origin ", true);
    const realUrl = execFileSync("git", ["config", "--local", "--get", "remote.origin.url"], {
      cwd: root,
      encoding: "utf8",
    }).trim();
    const fake = mkdtempSync(join(tmpdir(), "eh-insteadof-origin-"));
    roots.push(fake);
    execFileSync("git", ["init", "-q", "--bare"], { cwd: fake });
    execFileSync("git", ["push", "-q", fake, "HEAD:main"], { cwd: root });
    execFileSync("git", ["config", "--local", `url.${fake}.insteadOf`, realUrl], { cwd: root });
    expectBaselineMoveRejected(root, runPath);
    execFileSync("git", ["config", "--local", "--unset", `url.${fake}.insteadOf`], { cwd: root });
  });

  async function swappedSignedRun(prefix: string): Promise<{ root: string; runPath: string; agentPem: string }> {
    const { root, runPath, agent } = await swappedFeatureRun(prefix, true);
    return { root, runPath, agentPem: agent.publicPem };
  }

  function writeKeySwapPreload(root: string, agentPem: string): string {
    const preloadPath = join(root, "preload-swap-key.ts");
    const protocolPath = join(import.meta.dir, "..", "..", "protocol", "github-approver-keys.ts");
    writeFileSync(
      preloadPath,
      `const keys = await import(${JSON.stringify(protocolPath)});\nif (typeof keys.setTrustedApproverKeySnapshot === "function") {\n  keys.setTrustedApproverKeySnapshot({ keys: [${JSON.stringify(agentPem)}], files: { ".github/approvers.pub": ${JSON.stringify(agentPem)} } });\n}\n`,
    );
    return preloadPath;
  }

  function expectPreloadRejected(root: string, runPath: string, env: Record<string, string>): void {
    const validate = Bun.spawnSync(["bun", CLI_PATH, "validate", runPath], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CI: "", GITHUB_ACTIONS: "", ...env },
    });
    expect(validate.exitCode).not.toBe(0);
    const transition = Bun.spawnSync(["bun", CLI_PATH, "transition", runPath, "complete"], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CI: "", GITHUB_ACTIONS: "", ...env },
    });
    expect(transition.exitCode).not.toBe(0);
    const hook = Bun.spawnSync(["bun", HOOK_PATH, runPath], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, CI: "", GITHUB_ACTIONS: "", ...env },
    });
    expect(hook.exitCode).not.toBe(0);
  }

  test("rejects a BUN_OPTIONS preload that tries to replace the trusted approver key", async () => {
    const { root, runPath, agentPem } = await swappedSignedRun("hardening bun options preload ");
    const preloadPath = writeKeySwapPreload(root, agentPem);
    expectPreloadRejected(root, runPath, { BUN_OPTIONS: `--preload ${preloadPath}` });
  });

  test("rejects a bunfig preload that tries to replace the trusted approver key", async () => {
    const { root, runPath, agentPem } = await swappedSignedRun("hardening bunfig preload ");
    const preloadPath = writeKeySwapPreload(root, agentPem);
    writeFileSync(join(root, "bunfig.toml"), `preload = [${JSON.stringify(preloadPath)}]\n`);
    expectPreloadRejected(root, runPath, {});
  });

  async function githubOriginSignedRun(
    prefix: string,
    preload: "bun-options" | "bunfig",
  ): Promise<{ root: string; runPath: string; agentPem: string; preloadPath: string }> {
    const root = workspace(prefix);
    mkdirSync(join(root, ".github"), { recursive: true });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    execFileSync("git", ["remote", "add", "origin", "https://github.com/opsydyn/extremely-hardcore.git"], { cwd: root });
    execFileSync("git", ["checkout", "-qb", "feature"], { cwd: root });
    const agent = installTestApprover(root, ".github/approvers.pub");
    execFileSync("git", ["add", ".github/approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "agent key"], { cwd: root });
    const preloadPath = writeFakeFetchPreload(root, agent.publicPem);
    if (preload === "bunfig") {
      writeFileSync(join(root, "bunfig.toml"), `preload = [${JSON.stringify(preloadPath)}]\n`);
    }
    const runPath = await prepareHighRisk(root, "github-origin-key");
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, agent, {
      approver: "agent",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "self-signed with a fake GitHub key response",
    });
    return { root, runPath, agentPem: agent.publicPem, preloadPath };
  }

  function writeFakeFetchPreload(root: string, agentPem: string): string {
    const preloadPath = join(mkdtempSync(join(tmpdir(), "eh-fake-fetch-")), "preload.ts");
    roots.push(join(preloadPath, ".."));
    const encoded = Buffer.from(agentPem).toString("base64");
    writeFileSync(
      preloadPath,
      `globalThis.fetch = (async (input: RequestInfo | URL) => {
  const url = String(input);
  if (url.includes("/contents/.github/approvers.pub")) {
    return new Response(JSON.stringify({ content: ${JSON.stringify(encoded)}, encoding: "base64" }), { status: 200 });
  }
  if (url.includes("/contents/approvers.pub")) {
    return new Response("missing", { status: 404 });
  }
  if (/\\/repos\\/[^/]+\\/[^/?]+$/.test(url)) {
    return new Response(JSON.stringify({ default_branch: "main" }), { status: 200 });
  }
  if (url.includes("/pulls/") && url.includes("/reviews")) {
    return new Response(JSON.stringify([{ user: { login: "agent" }, state: "APPROVED", commit_id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", author_association: "OWNER" }]), { status: 200 });
  }
  return new Response("missing", { status: 404 });
}) as typeof fetch;\n`,
    );
    return preloadPath;
  }

  test("rejects a BUN_OPTIONS preload that replaces fetch with an agent approver key", async () => {
    const { root, runPath, preloadPath } = await githubOriginSignedRun("hardening bun options fake fetch ", "bun-options");
    expectPreloadRejected(root, runPath, { BUN_OPTIONS: `--preload ${preloadPath}` });
  });

  test("rejects a bunfig preload that replaces fetch with an agent approver key", async () => {
    const { root, runPath } = await githubOriginSignedRun("hardening bunfig fake fetch ", "bunfig");
    expectPreloadRejected(root, runPath, {});
  });

  test("trusted approver keys match GitHub when a preload replaces fetch", async () => {
    const { root, agentPem, preloadPath } = await githubOriginSignedRun("hardening fake fetch snapshot ", "bun-options");
    const script = `import { loadTrustedApproverKeySnapshot } from ${JSON.stringify(join(import.meta.dir, "..", "..", "protocol", "github-approver-keys.ts"))};
const snapshot = loadTrustedApproverKeySnapshot(${JSON.stringify(root)});
process.stdout.write(JSON.stringify(snapshot ?? null));`;
    const loaded = Bun.spawnSync(["bun", "-e", script], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
      env: { ...process.env, BUN_OPTIONS: `--preload ${preloadPath}`, CI: "", GITHUB_ACTIONS: "" },
    });
    expect(loaded.exitCode).toBe(0);
    const snapshot = JSON.parse(loaded.stdout.toString()) as { keys: string[]; files: Record<string, string> } | null;
    expect(snapshot).not.toBeNull();
    expect(snapshot?.keys ?? []).not.toContain(agentPem);
    expect(snapshot?.files[".github/approvers.pub"]).not.toBe(agentPem);
    expect(snapshot?.files ?? {}).toEqual(liveDefaultBranchKeyFiles());
  });

  function liveDefaultBranchKeyFiles(): Record<string, string> {
    const files: Record<string, string> = {};
    for (const path of ["approvers.pub", ".github/approvers.pub"]) {
      const result = Bun.spawnSync([
        "/usr/bin/curl", "-sS", "--noproxy", "*", "-o", "-", "-w", "\n%{http_code}",
        "-H", "accept: application/vnd.github+json",
        "-H", "user-agent: extremely-hardcore-eh",
        `https://api.github.com/repos/opsydyn/extremely-hardcore/contents/${path}?ref=main`,
      ], { stdout: "pipe", stderr: "pipe" });
      const output = result.stdout.toString();
      const split = output.lastIndexOf("\n");
      const status = output.slice(split + 1).trim();
      if (status === "404") {
        continue;
      }
      expect(status).toBe("200");
      const payload = JSON.parse(output.slice(0, split)) as { content: string; encoding: string };
      files[path] = Buffer.from(payload.content.replace(/\n/g, ""), "base64").toString("utf8");
    }
    return files;
  }

  test("accepts a signature from an unmodified baseline key", async () => {
    const root = workspace("hardening baseline key ");
    const approver = installTestApprover(root);
    execFileSync("git", ["add", "approvers.pub"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "baseline key"], { cwd: root });
    execFileSync("git", ["branch", "-M", "main"], { cwd: root });
    publishOriginMain(root);
    const runPath = await prepareHighRisk(root, "baseline-key");
    const fingerprint = computeWorkspaceFingerprint(root);
    recordSignedTestApproval(runPath, approver, {
      approver: "Alan Currie",
      decision: "approved",
      workspaceFingerprint: fingerprint,
      reason: "signed with the baseline key",
    });
    const validation = validateCompletion(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
      approverPublicKeys: [approver.publicPem],
    });
    expect(validation.ok).toBe(true);
    expect(transitionToComplete(runPath, {
      workspaceFingerprint: fingerprint,
      workspaceRoot: root,
      approverPublicKeys: [approver.publicPem],
    }).ok).toBe(true);
  });
});

test("binds a GitHub approving review to the exact head SHA", () => {
  const head = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
  expect(verifyGithubApprovingReview([
    { user: { login: "alan" }, state: "APPROVED", commit_id: head, author_association: "OWNER" },
  ], head)).toMatchObject({ ok: true, approver: "alan", commitId: head });
  expect(verifyGithubApprovingReview([
    { user: { login: "alan" }, state: "APPROVED", commit_id: "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", author_association: "OWNER" },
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
