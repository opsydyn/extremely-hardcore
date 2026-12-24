import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { captureEvidence } from "../../protocol/evidence";
import { validateCompletion } from "../../protocol/validate-run";
import { computeWorkspaceFingerprint } from "../../protocol/workspace-fingerprint";
import type { EvidenceRecord } from "../../protocol/types";
import { createGitWorkspace } from "./support";

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

test("rejects completion when a structured mutation verdict has survivors", async () => {
  const root = createGitWorkspace("extremely-hardcore evidence verdict ");
  roots.push(root);
  const runPath = join(root, ".extremely-hardcore", "runs", "verdict");
  mkdirSync(runPath, { recursive: true });
  writeFileSync(
    join(runPath, "run.json"),
    JSON.stringify({
      schemaVersion: 1,
      changeId: "verdict",
      initialState: "implemented",
      risk: "standard",
      acceptanceCriteria: [{ id: "mutations", description: "Mutations die.", evidenceIds: [] }],
      blockers: [],
    }),
  );

  const evidence = await captureEvidence({
    runPath,
    criterionId: "mutations",
    command: [
      "bun",
      "-e",
      "console.log(JSON.stringify({ total: 2, killed: 1, survived: 1, results: [] }))",
    ],
    verdictKind: "mutation",
  });

  expect(evidence.exitCode).toBe(0);
  expect((evidence as EvidenceRecord).verdict).toMatchObject({
    kind: "mutation",
    ok: false,
    survived: 1,
  });

  const result = validateCompletion(runPath, {
    workspaceFingerprint: computeWorkspaceFingerprint(root),
    workspaceRoot: root,
  });
  expect(result.ok).toBe(false);
  expect(result.errors.some(({ code }) => code === "evidence.verdict-failed")).toBe(true);
  expect(readFileSync(join(runPath, evidence.logPath), "utf8")).toContain("survived");
});
