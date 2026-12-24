#!/usr/bin/env bun

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CLI_PATH = join(import.meta.dir, "eh.ts");
const HOOK_PATH = join(import.meta.dir, "stop-hook.ts");

export async function runCiSmoke(): Promise<number> {
  const root = mkdtempSync(join(tmpdir(), "eh-ci-smoke-"));
  try {
    execFileSync("git", ["init", "-q"], { cwd: root });
    execFileSync("git", ["config", "user.email", "smoke@example.com"], { cwd: root });
    execFileSync("git", ["config", "user.name", "Smoke"], { cwd: root });
    execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
    execFileSync("git", ["config", "core.fsmonitor", "false"], { cwd: root });
    writeFileSync(join(root, "tracked.txt"), "protected work\n");
    execFileSync("git", ["add", "tracked.txt"], { cwd: root });
    execFileSync("git", ["commit", "-qm", "initial"], { cwd: root });

    const runPath = join(root, ".extremely-hardcore", "runs", "ci-smoke");
    mkdirSync(runPath, { recursive: true });
    writeFileSync(
      join(runPath, "run.json"),
      `${JSON.stringify({
        schemaVersion: 1,
        changeId: "ci-smoke",
        initialState: "implemented",
        risk: "standard",
        acceptanceCriteria: [{ id: "checks-pass", description: "Checks pass.", evidenceIds: [] }],
        blockers: [],
      }, null, 2)}\n`,
    );

    run(root, CLI_PATH, ["init", runPath]);
    run(root, CLI_PATH, ["evidence", runPath, "checks-pass", "--", "bun", "-e", "process.exit(0)"]);
    run(root, CLI_PATH, ["transition", runPath, "complete"]);
    run(root, CLI_PATH, ["ci", runPath, join(root, ".extremely-hardcore", "ci")]);
    run(root, HOOK_PATH, [runPath]);
    console.log("eh ci smoke passed");
    return 0;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

function run(cwd: string, script: string, args: string[]): void {
  const result = Bun.spawnSync(["bun", script, ...args], { cwd, stdout: "pipe", stderr: "pipe" });
  if (result.exitCode !== 0) {
    throw new Error(
      `${script} ${args.join(" ")} exited ${result.exitCode}: ${result.stderr?.toString() ?? ""}${result.stdout?.toString() ?? ""}`,
    );
  }
}

if (import.meta.main) {
  process.exit(await runCiSmoke());
}
