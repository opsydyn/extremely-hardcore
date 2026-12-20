import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { readRun } from "./validate-run";
import { parseStructuredVerdict } from "./verdicts";
import { computeWorkspaceFingerprint, findWorkspaceRoot } from "./workspace-fingerprint";
import type { EvidenceRecord, VerdictKind } from "./types";
import { recognisedVerdictKind } from "./verdicts";

export const DEFAULT_MAX_LOG_BYTES = 64 * 1024;
export const TRUNCATION_MARKER = Buffer.from("\n[output truncated]\n");

export type CaptureEvidenceOptions = {
  runPath: string;
  criterionId: string;
  command: string[];
  maxLogBytes?: number;
  verdictKind?: VerdictKind;
  verdictReport?: string;
};

export async function captureEvidence(
  options: CaptureEvidenceOptions,
): Promise<EvidenceRecord> {
  const [executable, ...args] = options.command;
  if (!executable) {
    throw new Error("evidence command must not be empty");
  }

  const run = readRun(options.runPath);
  const criterion = run.acceptanceCriteria.find(({ id }) => id === options.criterionId);
  if (!criterion) {
    throw new Error(`unknown acceptance criterion: ${options.criterionId}`);
  }

  const workspaceRoot = findWorkspaceRoot(options.runPath);
  const startedAt = new Date().toISOString();
  const started = performance.now();
  const commandResult = await runCommand(
    executable,
    args,
    workspaceRoot,
    options.maxLogBytes ?? DEFAULT_MAX_LOG_BYTES,
  );
  const durationMs = Math.round(performance.now() - started);
  const workspaceFingerprint = computeWorkspaceFingerprint(workspaceRoot);
  const evidenceId = randomUUID();
  const logPath = `logs/${evidenceId}.log`;
  const logSha256 = createHash("sha256").update(commandResult.log).digest("hex");
  const output = commandResult.rawOutput;
  const verdictKind = recognisedVerdictKind({ executable, args, kind: options.verdictKind });
  const reportBytes = options.verdictReport === undefined ? undefined : Buffer.from(options.verdictReport);
  const reportPath = reportBytes ? `reports/${evidenceId}.json` : undefined;
  const reportSha256 = reportBytes ? createHash("sha256").update(reportBytes).digest("hex") : undefined;
  const verdict = parseStructuredVerdict({
    executable,
    args,
    exitCode: commandResult.exitCode,
    output,
    kind: verdictKind,
    reportText: options.verdictReport,
  });
  const evidence: EvidenceRecord = {
    schemaVersion: 1,
    evidenceId,
    criterionId: options.criterionId,
    command: { executable, args },
    startedAt,
    durationMs,
    exitCode: commandResult.exitCode,
    workspaceFingerprint,
    logPath,
    logSha256,
    summary: output.trim().slice(0, 500),
    truncated: commandResult.truncated,
    ...(verdictKind ? { verdictKind } : {}),
    ...(verdict ? { verdict } : {}),
    ...(reportPath && reportSha256 ? { reportPath, reportSha256 } : {}),
  };

  mkdirSync(join(options.runPath, "logs"), { recursive: true });
  mkdirSync(join(options.runPath, "evidence"), { recursive: true });
  writeFileSync(join(options.runPath, logPath), commandResult.log);
  if (reportBytes && reportPath) {
    mkdirSync(join(options.runPath, "reports"), { recursive: true });
    writeFileSync(join(options.runPath, reportPath), reportBytes);
  }
  writeFileSync(
    join(options.runPath, "evidence", `${evidenceId}.json`),
    `${JSON.stringify(evidence, null, 2)}\n`,
  );

  criterion.evidenceIds = [evidenceId];
  writeRunAtomically(options.runPath, run);

  return evidence;
}

async function runCommand(
  executable: string,
  args: string[],
  cwd: string,
  maxLogBytes: number,
): Promise<{ exitCode: number; log: Buffer; rawOutput: string; truncated: boolean }> {
  if (maxLogBytes <= TRUNCATION_MARKER.length) {
    throw new Error("maxLogBytes must leave room for the truncation marker");
  }

  const stdoutChunks: Buffer[] = [];
  const stderrChunks: Buffer[] = [];
  const child = spawn(executable, args, {
    cwd,
    shell: false,
    stdio: ["ignore", "pipe", "pipe"],
  });
  child.stdout.on("data", (chunk: Buffer) => stdoutChunks.push(chunk));
  child.stderr.on("data", (chunk: Buffer) => stderrChunks.push(chunk));

  const exitCode = await new Promise<number>((resolve) => {
    let settled = false;
    child.on("error", (error) => {
      stderrChunks.push(Buffer.from(error.message));
      if (!settled) {
        settled = true;
        resolve(127);
      }
    });
    child.on("close", (code) => {
      if (!settled) {
        settled = true;
        resolve(code ?? 1);
      }
    });
  });

  const stdout = Buffer.concat(stdoutChunks);
  const stderr = Buffer.concat(stderrChunks);
  const rawOutput = `${stdout.toString("utf8")}${stderr.toString("utf8")}`;
  const stdoutNeedsNewline = stdout.length > 0 && stdout[stdout.length - 1] !== 0x0a;
  let log = Buffer.concat([
    Buffer.from("[stdout]\n"),
    stdout,
    ...(stdoutNeedsNewline ? [Buffer.from("\n")] : []),
    Buffer.from("[stderr]\n"),
    stderr,
  ]);
  let truncated = false;
  if (log.length > maxLogBytes) {
    truncated = true;
    log = Buffer.concat([
      log.subarray(0, maxLogBytes - TRUNCATION_MARKER.length),
      TRUNCATION_MARKER,
    ]);
  }
  return { exitCode, log, rawOutput, truncated };
}

function writeRunAtomically(runPath: string, run: ReturnType<typeof readRun>): void {
  const target = join(runPath, "run.json");
  const temporary = join(runPath, `.run-${randomUUID()}.tmp`);
  writeFileSync(temporary, `${JSON.stringify(run, null, 2)}\n`);
  renameSync(temporary, target);
}
