import { afterEach, describe, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { recordCanary } from "../../protocol/canary";
import { captureEvidence } from "../../protocol/evidence";
import { evaluateStopHook } from "../../protocol/stop-hook";
import { scanTripwires, tryScanTripwires } from "../../protocol/tripwires";
import { validateCompletion } from "../../protocol/validate-run";
import { parseStructuredVerdict } from "../../protocol/verdicts";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import { createGitWorkspace } from "./support";

const roots: string[] = [];
const CLI_PATH = join(import.meta.dir, "..", "..", "scripts", "eh.ts");
const HOOK_PATH = join(import.meta.dir, "..", "..", "scripts", "stop-hook.ts");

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

function createRun(root: string, overrides: Record<string, unknown> = {}): string {
  const runPath = join(root, ".extremely-hardcore", "runs", "audit");
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    `${JSON.stringify({
      schemaVersion: 1,
      changeId: "audit",
      initialState: "implemented",
      risk: "standard",
      acceptanceCriteria: [{ id: "checks-pass", description: "Checks pass.", evidenceIds: [] }],
      blockers: [],
      ...overrides,
    }, null, 2)}\n`,
  );
  return runPath;
}

describe("audit regressions", () => {
  test("keeps tripwires after a weakening change is committed", () => {
    const root = workspace("audit committed tripwire ");
    writeFileSync(join(root, "tracked.txt"), "test.skip('hidden', () => {})\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "weaken"], { cwd: root });

    expect(scanTripwires(root).some((finding) => finding.reason === "test-skip")).toBe(true);
  });

  test("detects deleted tests and gate files", () => {
    const root = workspace("audit deleted tripwire ");
    mkdirSync(join(root, "protocol"), { recursive: true });
    writeFileSync(join(root, "protocol", "validate-run.ts"), "export const gate = true;\n");
    writeFileSync(join(root, "example.test.ts"), "expect(1).toBe(1);\n");
    execFileSync("git", ["add", "protocol/validate-run.ts", "example.test.ts"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "gate"], { cwd: root });
    execFileSync("git", ["rm", "-q", "protocol/validate-run.ts", "example.test.ts"], { cwd: root });

    const findings = scanTripwires(root);
    expect(findings.some((finding) => finding.file === "protocol/validate-run.ts" && finding.reason === "gate-or-ci-deleted")).toBe(true);
    expect(findings.some((finding) => finding.file === "example.test.ts" && finding.reason === "assertion-weakened")).toBe(true);
  });

  test("fails closed when the tripwire scan cannot resolve a workspace", () => {
    const findings = tryScanTripwires("/tmp/eh-missing-workspace-root");
    expect(findings).toEqual([
      expect.objectContaining({ reason: "scan-error" }),
    ]);
  });

  test("detects expanded skip forms and does not double-count .only", () => {
    const root = workspace("audit skip forms ");
    writeFileSync(
      join(root, "tracked.txt"),
      "test.skipIf(true)('x', () => {})\ntest.todo('later')\ntest.only('focus', () => {})\n// @ts-nocheck\n",
    );
    const reasons = scanTripwires(root).map((finding) => finding.reason).sort();
    expect(reasons).toContain("test-skip");
    expect(reasons).toContain("test-only");
    expect(reasons).toContain("ts-nocheck");
    expect(reasons.filter((reason) => reason === "test-skip" || reason === "test-only")).toEqual(["test-only", "test-skip"]);
  });

  test("re-derives a forged stored verdict from the hashed log", async () => {
    const root = workspace("audit forged verdict ");
    const runPath = createRun(root);
    const evidence = await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      verdictKind: "mutation",
      command: ["bun", "-e", "console.log(JSON.stringify({ total: 2, killed: 1, survived: 1 }))"],
    });
    const evidencePath = join(runPath, "evidence", `${evidence.evidenceId}.json`);
    const stored = JSON.parse(readFileSync(evidencePath, "utf8")) as { verdict: { ok: boolean } };
    stored.verdict.ok = true;
    writeFileSync(evidencePath, `${JSON.stringify(stored, null, 2)}\n`);

    const result = validateCompletion(runPath, {
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      workspaceRoot: root,
    });
    expect(result.errors.map(({ code }) => code)).toContain("evidence.verdict-mismatch");
    expect(result.errors.map(({ code }) => code)).toContain("evidence.verdict-failed");
  });

  test("rejects empty acceptance criteria", () => {
    const root = workspace("audit empty criteria ");
    const runPath = createRun(root, { acceptanceCriteria: [] });
    const result = validateCompletion(runPath, {
      workspaceFingerprint: computeWorkspaceFingerprint(root),
      workspaceRoot: root,
    });
    expect(result.errors.map(({ code }) => code)).toContain("criterion.empty");
  });

  test("rejects canary exit 127, missing baseline evidence, and path traversal", async () => {
    const root = workspace("audit canary harden ");
    const runPath = createRun(root, { risk: "high" });
    writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["bun", "-e", "process.exit(0)"],
    });

    await expect(recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: ["definitely-missing-eh-canary-binary"],
    })).rejects.toThrow(/passing evidence/);

    writeFileSync(
      join(root, "canary-check.sh"),
      "#!/bin/sh\nif grep -q false guard.ts; then exit 127; fi\nexit 0\n",
    );
    execFileSync("chmod", ["+x", "canary-check.sh"], { cwd: root });
    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["./canary-check.sh"],
    });
    await expect(recordCanary({
      runPath,
      file: "guard.ts",
      find: "true",
      replace: "false",
      command: ["./canary-check.sh"],
    })).rejects.toThrow(/exit 127|did not fail/);

    await captureEvidence({
      runPath,
      criterionId: "checks-pass",
      command: ["bun", "-e", "process.exit(0)"],
    });
    await expect(recordCanary({
      runPath,
      file: "../outside.ts",
      find: "true",
      replace: "false",
      command: ["bun", "-e", "process.exit(0)"],
    })).rejects.toThrow(/relative path|escapes/);

    symlinkSync(join(root, "guard.ts"), join(root, "guard-link.ts"));
    await expect(recordCanary({
      runPath,
      file: "guard-link.ts",
      find: "true",
      replace: "false",
      command: ["bun", "-e", "process.exit(0)"],
    })).rejects.toThrow(/symlink|regular file/);
  });

  test("stop hook exits 2 on malformed run state and exceptions", () => {
    const root = workspace("audit stop hook ");
    const runPath = createRun(root);
    writeFileSync(join(runPath, "run.json"), "{not json");
    const malformed = Bun.spawnSync(["bun", HOOK_PATH, runPath], { cwd: root, stdout: "pipe", stderr: "pipe" });
    expect(malformed.exitCode).toBe(2);
    expect(malformed.stderr.toString().length).toBeGreaterThan(0);

    const missing = evaluateStopHook("/tmp/eh-not-a-git-dir");
    expect(missing.exitCode).toBe(2);
  });

  test("fingerprint ignores nested git directories instead of throwing", () => {
    const root = workspace("audit fingerprint ");
    mkdirSync(join(root, "nested", ".git"), { recursive: true });
    writeFileSync(join(root, "nested", ".git", "HEAD"), "ref: refs/heads/main\n");
    expect(() => computeWorkspaceFingerprint(root)).not.toThrow();
  });
});

describe("verdict parser edge cases", () => {
  test("fails empty mutation totals and later JSON failures", () => {
    expect(parseStructuredVerdict({
      executable: "stryker",
      args: ["run"],
      exitCode: 0,
      output: "0 killed, 0 survived\n",
    })).toMatchObject({ kind: "mutation", ok: false, total: 0 });

    expect(parseStructuredVerdict({
      executable: "stryker",
      args: ["run"],
      exitCode: 0,
      output: `${JSON.stringify({ total: 1, killed: 1, survived: 0 })}\n${JSON.stringify({ total: 1, killed: 0, survived: 1 })}\n`,
    })).toMatchObject({ kind: "mutation", ok: false, survived: 1 });
  });

  test("fails moon skipped tasks and spock reports without obligations", () => {
    expect(parseStructuredVerdict({
      executable: "moon",
      args: ["run", ":test"],
      exitCode: 0,
      output: JSON.stringify({ tasks: [{ target: "app:test", status: "skipped" }] }),
    })).toMatchObject({ kind: "moon", ok: false });

    expect(parseStructuredVerdict({
      executable: "spock",
      args: ["prove"],
      exitCode: 0,
      output: JSON.stringify({ outcome: { kind: "timeout" } }),
    })).toMatchObject({ kind: "spock", ok: false });
  });
});

test("eh cli remains the verification entrypoint", () => {
  const result = Bun.spawnSync(["bun", CLI_PATH], { stdout: "pipe", stderr: "pipe" });
  expect(result.exitCode).toBe(2);
});
