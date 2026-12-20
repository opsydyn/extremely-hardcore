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
  const result = runCli(root, ["ci"]);

  expect(result.exitCode).toBe(1);
  expect(readFileSync(join(root, ".extremely-hardcore", "ci", "attestation.json"), "utf8")).toContain("\"valid\": false");
  expect(result.stdout?.toString() ?? "").toContain("state: implemented");
  const bundle = JSON.parse(readFileSync(join(root, ".extremely-hardcore", "ci", "bundle.json"), "utf8")) as {
    schemaVersion: number;
    declaredRisk: string;
    effectiveRisk: string;
    tripwires: unknown[];
  };
  expect(bundle.schemaVersion).toBe(1);
  expect(bundle.declaredRisk).toBe("standard");
  expect(bundle.effectiveRisk).toBe("standard");
  expect(Array.isArray(bundle.tripwires)).toBe(true);
  expect(JSON.parse(readFileSync(join(runPath, "bundle.json"), "utf8"))).toEqual(bundle);
});

test("eh ci stores structured verdicts in the evidence bundle", async () => {
  const { root, runPath } = createRun();
  const result = runCli(root, [
    "evidence",
    runPath,
    "checks-pass",
    "--verdict",
    "mutation",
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
  if (!evidenceId) {
    throw new Error("missing evidence id");
  }
  const evidence = JSON.parse(readFileSync(join(runPath, "evidence", `${evidenceId}.json`), "utf8")) as {
    verdict?: { kind: string; killed: number; survived: number; ok: boolean };
  };
  if (!evidence.verdict) {
    throw new Error("missing verdict");
  }
  expect(evidence.verdict).toMatchObject({ kind: "mutation", killed: 2, survived: 0, ok: true });

  const ci = runCli(root, ["ci", runPath]);
  expect(ci.exitCode).toBe(1);
  const bundle = JSON.parse(readFileSync(join(runPath, "bundle.json"), "utf8")) as {
    verdicts: Array<{ evidenceId: string; verdict: { kind: string; ok: boolean } }>;
  };
  expect(bundle.verdicts).toEqual([
    { evidenceId, verdict: evidence.verdict },
  ]);
});

test("eh canary records a negative control through the CLI", async () => {
  const { root, runPath } = createRun();
  writeFileSync(join(root, "guard.ts"), "export const allowed = true;\n");
  const command = [
    "bun",
    "-e",
    "const text = await Bun.file('guard.ts').text(); process.exit(text.includes('allowed = true') ? 0 : 1)",
  ];
  expect(runCli(root, ["evidence", runPath, "checks-pass", "--", ...command]).exitCode).toBe(0);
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
    ...command,
  ]);

  expect(result.exitCode).toBe(0);
  expect(result.stdout?.toString() ?? "").toContain("canary recorded");
});
