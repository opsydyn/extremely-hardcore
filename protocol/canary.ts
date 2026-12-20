import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_VERSION } from "./schema-version";
import type { CanaryRecord, ValidationError, ValidationResult } from "./types";
import { computeWorkspaceFingerprint, findWorkspaceRoot } from "./workspace-fingerprint";

export type RecordCanaryOptions = {
  runPath: string;
  file: string;
  find: string;
  replace: string;
  command: string[];
};

export async function recordCanary(options: RecordCanaryOptions): Promise<CanaryRecord> {
  const [executable, ...args] = options.command;
  if (!executable) {
    throw new Error("canary command must not be empty");
  }
  if (!options.find) {
    throw new Error("canary find text must not be empty");
  }

  const workspaceRoot = findWorkspaceRoot(options.runPath);
  const target = join(workspaceRoot, options.file);
  const original = readFileSync(target, "utf8");
  if (!original.includes(options.find)) {
    throw new Error(`canary find text was not present in ${options.file}`);
  }

  const mutated = original.replace(options.find, options.replace);
  if (mutated === original) {
    throw new Error("canary mutation made no change");
  }

  writeFileSync(target, mutated);
  let checkExitCode = 1;
  try {
    checkExitCode = await runCommand(executable, args, workspaceRoot);
  } finally {
    writeFileSync(target, original);
  }

  const restored = readFileSync(target, "utf8");
  const reverted = restored === original;
  if (checkExitCode === 0) {
    throw new Error("planted canary did not fail the check");
  }
  if (!reverted) {
    throw new Error("canary failed to restore the original file");
  }

  const canary: CanaryRecord = {
    schemaVersion: SCHEMA_VERSION,
    canaryId: randomUUID(),
    at: new Date().toISOString(),
    file: options.file,
    find: options.find,
    replace: options.replace,
    command: { executable, args },
    checkExitCode,
    checkFailed: true,
    reverted: true,
    workspaceFingerprint: computeWorkspaceFingerprint(workspaceRoot),
  };
  appendFileSync(join(options.runPath, "canaries.jsonl"), `${JSON.stringify(canary)}\n`);
  return canary;
}

export function readCanaries(runPath: string): CanaryRecord[] {
  const path = join(runPath, "canaries.jsonl");
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as CanaryRecord);
}

export function validateCanary(runPath: string, workspaceFingerprint: string): ValidationResult {
  const errors: ValidationError[] = [];
  const canary = readCanaries(runPath).at(-1);
  if (!canary) {
    errors.push({
      code: "canary.required",
      message: "high-risk completion requires a negative-control canary",
    });
    return { ok: false, errors };
  }
  if (!canary.checkFailed || !canary.reverted) {
    errors.push({
      code: "canary.invalid",
      message: `${canary.canaryId} canary did not record a failed check and revert`,
    });
  }
  if (canary.workspaceFingerprint !== workspaceFingerprint) {
    errors.push({
      code: "canary.stale",
      message: `${canary.canaryId} canary belongs to a different workspace fingerprint`,
    });
  }
  return { ok: errors.length === 0, errors };
}

async function runCommand(executable: string, args: string[], cwd: string): Promise<number> {
  const child = spawn(executable, args, { cwd, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.resume();
  child.stderr.resume();
  return await new Promise<number>((resolve) => {
    child.on("error", () => resolve(127));
    child.on("close", (code) => resolve(code ?? 1));
  });
}
