import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureEvidence } from "../../protocol/evidence";
import { createGitWorkspace } from "./support";

const CLI_PATH = join(import.meta.dir, "..", "..", "scripts", "eh.ts");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function createRun(): { root: string; runPath: string } {
  const root = createGitWorkspace("extremely-hardcore ci gate ");
  roots.push(root);
  const runPath = join(root, ".extremely-hardcore", "runs", "ci-gate");
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    `${JSON.stringify(
      {
        schemaVersion: 1,
        changeId: "ci-gate",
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

function runCli(root: string, args: string[]): ReturnType<typeof Bun.spawnSync> {
  return Bun.spawnSync(["bun", CLI_PATH, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
}

test("eh ci discovers the only run and fails before completion", async () => {
  const { root, runPath } = createRun();
  await captureEvidence({
    runPath,
    criterionId: "checks-pass",
    command: ["bun", "-e", "process.exit(0)"],
  });
  const outputDir = join(root, "ci-output");
  const result = runCli(root, ["ci"]);

  expect(result.exitCode).toBe(1);
  expect(readFileSync(join(runPath, "ci", "attestation.json"), "utf8")).toContain("\"valid\": false");
  expect(result.stdout.toString()).toContain("state: implemented");
  void outputDir;
});

test("eh ci stores structured verdicts in the evidence bundle", async () => {
  const { root, runPath } = createRun();
  const result = runCli(root, [
    "evidence",
    runPath,
    "checks-pass",
    "--",
    "bun",
    "-e",
    "console.log(JSON.stringify({ total: 2, killed: 2, survived: 0, results: [] }))",
  ]);
  expect(result.exitCode).toBe(0);

  const run = JSON.parse(readFileSync(join(runPath, "run.json"), "utf8")) as {
    acceptanceCriteria: { evidenceIds: string[] }[];
  };
  const evidenceId = run.acceptanceCriteria[0]?.evidenceIds[0];
  const evidence = JSON.parse(readFileSync(join(runPath, "evidence", `${evidenceId}.json`), "utf8")) as {
    verdict?: { kind: string; killed: number; survived: number; ok: boolean };
  };
  expect(evidence.verdict).toMatchObject({ kind: "mutation", killed: 2, survived: 0, ok: true });
});

test("eh canary records a negative control through the CLI", async () => {
  const { root, runPath } = createRun();
  writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
  const result = runCli(root, [
    "canary",
    runPath,
    "--file",
    "guard.ts",
    "--find",
    "true",
    "--replace",
    "false",
    "--",
    "bun",
    "-e",
    "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('false') ? 1 : 0)",
  ]);

  expect(result.exitCode).toBe(0);
  expect(result.stdout.toString()).toContain("canary recorded");
});
