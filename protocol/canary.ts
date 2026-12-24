import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  appendFileSync,
  chmodSync,
  existsSync,
  lstatSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { SCHEMA_VERSION } from "./schema-version";
import type { CanaryRecord, EvidenceRecord, ValidationError, ValidationResult } from "./types";
import { readEvidence, readRun } from "./validate-run";
import { computeWorkspaceFingerprint, findWorkspaceRoot } from "./workspace-fingerprint";

export type RecordCanaryOptions = {
  runPath: string;
  file: string;
  find: string;
  replace: string;
  command: string[];
};

const REJECTED_EXIT_CODES = new Set([126, 127]);

export async function recordCanary(options: RecordCanaryOptions): Promise<CanaryRecord> {
  const [executable, ...args] = options.command;
  if (!executable) {
    throw new Error("canary command must not be empty");
  }
  if (!options.find) {
    throw new Error("canary find text must not be empty");
  }
  if (!commandMatchesPassingEvidence(options.runPath, executable, args)) {
    throw new Error("canary command must match a recorded passing evidence command");
  }

  const workspaceRoot = findWorkspaceRoot(options.runPath);
  const target = confineWorkspaceFile(workspaceRoot, options.file);
  const originalStat = lstatSync(target);
  if (!originalStat.isFile() || originalStat.isSymbolicLink()) {
    throw new Error("canary target must be a regular file inside the workspace");
  }
  const original = readFileSync(target);
  const originalText = original.toString("utf8");
  if (!originalText.includes(options.find)) {
    throw new Error(`canary find text was not present in ${options.file}`);
  }

  const mutatedText = originalText.replace(options.find, options.replace);
  if (mutatedText === originalText) {
    throw new Error("canary mutation made no change");
  }

  const baselineExitCode = await runCommand(executable, args, workspaceRoot);
  if (baselineExitCode !== 0) {
    throw new Error(`canary baseline command exited ${baselineExitCode}, expected 0`);
  }

  writeFileSync(target, mutatedText);
  chmodSync(target, originalStat.mode);
  let checkExitCode = 1;
  let signal: NodeJS.Signals | null = null;
  try {
    const mutated = await runCommandResult(executable, args, workspaceRoot);
    checkExitCode = mutated.exitCode;
    signal = mutated.signal;
  } finally {
    writeFileSync(target, original);
    chmodSync(target, originalStat.mode);
  }

  const restored = readFileSync(target);
  const reverted = restored.equals(original);
  if (signal || REJECTED_EXIT_CODES.has(checkExitCode) || checkExitCode === 0) {
    throw new Error(
      signal
        ? `planted canary terminated by signal ${signal}`
        : `planted canary did not fail the check (exit ${checkExitCode})`,
    );
  }
  if (!reverted) {
    throw new Error("canary failed to restore the original file");
  }

  const run = readRun(options.runPath);
  const canary: CanaryRecord = {
    schemaVersion: SCHEMA_VERSION,
    canaryId: randomUUID(),
    runId: run.runId ?? run.changeId,
    at: new Date().toISOString(),
    file: options.file,
    find: options.find,
    replace: options.replace,
    command: { executable, args },
    baselineExitCode,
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
    .map((line) => parseCanaryRecord(JSON.parse(line)));
}

export function validateCanary(runPath: string, workspaceFingerprint: string): ValidationResult {
  const errors: ValidationError[] = [];
  let canaries: CanaryRecord[];
  try {
    canaries = readCanaries(runPath);
  } catch (error) {
    return {
      ok: false,
      errors: [{
        code: "canary.invalid",
        message: error instanceof Error ? error.message : "canary record is malformed",
      }],
    };
  }
  const canary = canaries.at(-1);
  if (!canary) {
    errors.push({
      code: "canary.required",
      message: "high-risk completion requires a negative-control canary",
    });
    return { ok: false, errors };
  }
  if (
    canary.baselineExitCode !== 0 ||
    !canary.checkFailed ||
    !canary.reverted ||
    canary.checkExitCode === 0 ||
    REJECTED_EXIT_CODES.has(canary.checkExitCode)
  ) {
    errors.push({
      code: "canary.invalid",
      message: `${canary.canaryId} canary did not record a baseline pass, failed check, and revert`,
    });
  }
  if (canary.workspaceFingerprint !== workspaceFingerprint) {
    errors.push({
      code: "canary.stale",
      message: `${canary.canaryId} canary belongs to a different workspace fingerprint`,
    });
  }
  const run = readRun(runPath);
  const expectedRunId = run.runId ?? run.changeId;
  if (canary.runId !== expectedRunId) {
    errors.push({
      code: "canary.run-mismatch",
      message: `${canary.canaryId} canary belongs to run ${canary.runId}, not ${expectedRunId}`,
    });
  }
  if (!commandMatchesPassingEvidence(runPath, canary.command.executable, canary.command.args)) {
    errors.push({
      code: "canary.evidence-mismatch",
      message: `${canary.canaryId} canary command no longer matches passing evidence in this run`,
    });
  }
  return { ok: errors.length === 0, errors };
}

function commandMatchesPassingEvidence(runPath: string, executable: string, args: string[]): boolean {
  const run = readRun(runPath);
  for (const criterion of run.acceptanceCriteria) {
    for (const evidenceId of criterion.evidenceIds) {
      try {
        const evidence = readEvidence(runPath, evidenceId) as EvidenceRecord;
        if (
          evidence.exitCode === 0 &&
          evidence.command.executable === executable &&
          evidence.command.args.length === args.length &&
          evidence.command.args.every((argument, index) => argument === args[index])
        ) {
          return true;
        }
      } catch {
        continue;
      }
    }
  }
  return false;
}

function confineWorkspaceFile(workspaceRoot: string, file: string): string {
  if (!file || file.includes("\0") || isAbsolute(file) || file.split(/[\\/]/).includes("..")) {
    throw new Error("canary file must be a relative path inside the workspace");
  }
  const rootPath = realpathSync(workspaceRoot);
  const targetPath = resolve(rootPath, file);
  const targetRelativePath = relative(rootPath, targetPath);
  if (
    targetRelativePath === ".." ||
    targetRelativePath.startsWith(`..${sep}`) ||
    isAbsolute(targetRelativePath)
  ) {
    throw new Error("canary file escapes the workspace");
  }
  const stat = lstatSync(targetPath);
  if (stat.isSymbolicLink()) {
    throw new Error("canary file must not be a symlink");
  }
  const realTarget = realpathSync(targetPath);
  const realRelative = relative(rootPath, realTarget);
  if (realRelative === ".." || realRelative.startsWith(`..${sep}`) || isAbsolute(realRelative)) {
    throw new Error("canary file escapes the workspace");
  }
  return realTarget;
}

function parseCanaryRecord(value: unknown): CanaryRecord {
  if (!isRecord(value)) {
    throw new Error("canary record is malformed");
  }
  const command = value.command;
  if (
    value.schemaVersion !== 1 ||
    typeof value.canaryId !== "string" ||
    typeof value.runId !== "string" ||
    typeof value.at !== "string" ||
    typeof value.file !== "string" ||
    typeof value.find !== "string" ||
    typeof value.replace !== "string" ||
    !isRecord(command) ||
    typeof command.executable !== "string" ||
    !Array.isArray(command.args) ||
    !command.args.every((argument) => typeof argument === "string") ||
    typeof value.baselineExitCode !== "number" ||
    typeof value.checkExitCode !== "number" ||
    typeof value.checkFailed !== "boolean" ||
    typeof value.reverted !== "boolean" ||
    typeof value.workspaceFingerprint !== "string"
  ) {
    throw new Error("canary record is malformed");
  }
  return value as CanaryRecord;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function runCommand(executable: string, args: string[], cwd: string): Promise<number> {
  return (await runCommandResult(executable, args, cwd)).exitCode;
}

async function runCommandResult(
  executable: string,
  args: string[],
  cwd: string,
): Promise<{ exitCode: number; signal: NodeJS.Signals | null }> {
  const child = spawn(executable, args, { cwd, shell: false, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout.resume();
  child.stderr.resume();
  return await new Promise((resolve) => {
    child.on("error", () => resolve({ exitCode: 127, signal: null }));
    child.on("close", (code, signal) => resolve({ exitCode: code ?? 1, signal }));
  });
}
