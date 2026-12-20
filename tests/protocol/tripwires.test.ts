import { afterEach, describe, expect, test } from "bun:test";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { scanTripwires } from "../../protocol/tripwires";
import { effectiveRisk } from "../../protocol/gate";
import { createGitWorkspace } from "./support";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function workspace(): string {
  const root = createGitWorkspace("extremely-hardcore tripwires ");
  roots.push(root);
  return root;
}

describe("scanTripwires", () => {
  test("returns no findings for an unchanged workspace", () => {
    expect(scanTripwires(workspace())).toEqual([]);
  });

  test("detects skipped or exclusive tests and records the file and reason", () => {
    const root = workspace();
    writeFileSync(join(root, "tracked.txt"), "test.skip('hidden', () => {})\n");

    const findings = scanTripwires(root);
    expect(findings).toContainEqual({
      file: "tracked.txt",
      reason: "test-skip",
      match: ".skip",
    });
    expect(effectiveRisk("standard", findings)).toBe("high");
  });

  test("detects type and lint suppressions", () => {
    const root = workspace();
    writeFileSync(
      join(root, "tracked.txt"),
      "// @ts-ignore\n// @ts-expect-error\n/* eslint-disable */\n// oxlint-disable\n",
    );

    const reasons = scanTripwires(root).map((finding) => finding.reason).sort();
    expect(reasons).toEqual(["eslint-disable", "oxlint-disable", "ts-expect-error", "ts-ignore"]);
  });

  test("detects deleted assertions and edits to gate or CI files", () => {
    const root = workspace();
    mkdirSync(join(root, "protocol"), { recursive: true });
    mkdirSync(join(root, ".github", "workflows"), { recursive: true });
    writeFileSync(join(root, "tracked.txt"), "expect(value).toBe(1);\n");
    writeFileSync(join(root, "protocol", "validate-run.ts"), "export const gate = true;\n");
    writeFileSync(join(root, ".github", "workflows", "pr-check.yml"), "name: checks\n");

    const { execFileSync } = require("node:child_process") as typeof import("node:child_process");
    execFileSync("git", ["add", "tracked.txt", "protocol/validate-run.ts", ".github/workflows/pr-check.yml"], {
      cwd: root,
    });
    execFileSync("git", ["commit", "-qm", "baseline"], { cwd: root });

    writeFileSync(join(root, "tracked.txt"), "const value = 1;\n");
    writeFileSync(join(root, "protocol", "validate-run.ts"), "export const gate = false;\n");
    writeFileSync(join(root, ".github", "workflows", "pr-check.yml"), "name: weakened\n");

    const findings = scanTripwires(root);
    expect(findings.some((finding) => finding.reason === "assertion-weakened" && finding.file === "tracked.txt")).toBe(true);
    expect(findings.some((finding) => finding.reason === "gate-or-ci-modified" && finding.file === "protocol/validate-run.ts")).toBe(true);
    expect(findings.some((finding) => finding.reason === "gate-or-ci-modified" && finding.file === ".github/workflows/pr-check.yml")).toBe(true);
    expect(effectiveRisk("trivial", findings)).toBe("high");
  });

  test("does not escalate when the diff is unrelated", () => {
    const root = workspace();
    writeFileSync(join(root, "tracked.txt"), "ordinary product change\n");
    expect(scanTripwires(root)).toEqual([]);
    expect(effectiveRisk("standard", [])).toBe("standard");
  });
});
