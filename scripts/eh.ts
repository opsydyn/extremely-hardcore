#!/usr/bin/env bun

import { captureEvidence } from "../protocol/evidence";
import { canonicalApprovalPayload, recordApproval } from "../protocol/approvals";
import { createAttestation } from "../protocol/attestation";
import { writeEvidenceBundle } from "../protocol/bundle";
import { recordCanary } from "../protocol/canary";
import { loadGithubReviewBinding } from "../protocol/github-review";
import { initRun } from "../protocol/init-run";
import { transitionTo, transitionToComplete } from "../protocol/transition";
import { readRunStatus, type RunStatus } from "../protocol/status";
import { discoverRunPath, evaluateStopHook } from "../protocol/stop-hook";
import { scanTripwires } from "../protocol/tripwires";
import type { RunState, ValidationResult } from "../protocol/types";
import { readRun, validateCompletion } from "../protocol/validate-run";
import { computeWorkspaceFingerprint, findWorkspaceRoot } from "../protocol/workspace-fingerprint";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

const USAGE = `usage:
  eh init <run-path>
  eh evidence <run-path> <criterion-id> [--verdict ratstack|spock|moon|mutation] [--report <path>] -- <command> [args...]
  eh validate <run-path> [--require-signed-approval]
  eh status <run-path>
  eh approve <run-path> --approver <name> --decision approved|rejected --reason <text> [--signature <base64>]
  eh transition <run-path> <target> [--reason <text>]
  eh summary <run-path>
  eh attest <run-path> [output-path]
  eh ci [run-path] [output-directory] [--require-signed-approval]
  eh canary <run-path> --file <path> --find <text> --replace <text> -- <command> [args...]
  eh tripwires [run-path] [--fail-on-escalation]
  eh stop-hook [run-path]`;

class UsageError extends Error {}

export async function main(args: string[]): Promise<number> {
  try {
    const [command, ...rest] = args;
    if (command === "init") {
      return initCommand(rest);
    }
    if (command === "evidence") {
      return await evidenceCommand(rest);
    }
    if (command === "validate") {
      return await validateCommand(rest);
    }
    if (command === "transition") {
      return await transitionCommand(rest);
    }
    if (command === "status") {
      return await statusCommand(rest);
    }
    if (command === "approve") {
      return approveCommand(rest);
    }
    if (command === "summary") {
      return await summaryCommand(rest);
    }
    if (command === "attest") {
      return await attestCommand(rest);
    }
    if (command === "ci") {
      return await ciCommand(rest);
    }
    if (command === "canary") {
      return await canaryCommand(rest);
    }
    if (command === "tripwires") {
      return tripwiresCommand(rest);
    }
    if (command === "stop-hook") {
      return await stopHookCommand(rest);
    }

    throw new UsageError(USAGE);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(error instanceof UsageError ? message : `error: ${message}`);
    return error instanceof UsageError ? 2 : 1;
  }
}

async function evidenceCommand(args: string[]): Promise<number> {
  const separator = args.indexOf("--");
  if (separator < 2 || args.length < separator + 2) {
    throw new UsageError(USAGE);
  }

  const [runPath, criterionId] = args;
  if (!runPath || !criterionId) {
    throw new UsageError(USAGE);
  }
  const flags = parseFlags(args.slice(2, separator), ["--verdict", "--report"]);
  const verdictKind = flags.get("--verdict");
  if (verdictKind && verdictKind !== "ratstack" && verdictKind !== "spock" && verdictKind !== "moon" && verdictKind !== "mutation") {
    throw new UsageError(USAGE);
  }
  const reportPath = flags.get("--report");

  const evidence = await captureEvidence({
    runPath,
    criterionId,
    command: args.slice(separator + 1),
    ...(verdictKind === "ratstack" || verdictKind === "spock" || verdictKind === "moon" || verdictKind === "mutation"
      ? { verdictKind }
      : {}),
    ...(reportPath ? { verdictReport: await Bun.file(reportPath).text() } : {}),
  });
  const verdict = evidence.verdict ? ` verdict=${evidence.verdict.kind}:${evidence.verdict.ok ? "pass" : "fail"}` : "";
  console.log(
    `${evidence.evidenceId}: ${criterionId} exited ${evidence.exitCode} (${evidence.durationMs}ms)${verdict}`,
  );
  return evidence.verdict && !evidence.verdict.ok ? 1 : evidence.exitCode;
}

function initCommand(args: string[]): number {
  const [runPath] = args;
  if (!runPath || args.length !== 1) {
    throw new UsageError(USAGE);
  }
  const run = initRun(runPath);
  console.log(`run initialised (${run.runId ?? run.changeId}) baseline=${run.baselineRef}`);
  return 0;
}

async function validateCommand(args: string[]): Promise<number> {
  const positional = args.filter((argument) => argument !== "--require-signed-approval");
  const [runPath] = positional;
  if (!runPath || positional.length !== 1) {
    throw new UsageError(USAGE);
  }

  const workspaceRoot = findWorkspaceRoot(runPath);
  const workspaceFingerprint = computeWorkspaceFingerprint(workspaceRoot);
  writeEvidenceBundle(runPath, workspaceFingerprint, workspaceRoot);
  const result = validateCompletion(runPath, {
    workspaceFingerprint,
    workspaceRoot,
    requireSignedApproval: true,
    githubReview: await currentGithubReview(workspaceRoot),
  });
  if (!result.ok) {
    printErrors(result);
    return 1;
  }

  console.log("completion gate valid");
  return 0;
}

async function transitionCommand(args: string[]): Promise<number> {
  const [runPath, target, ...flags] = args;
  if (!runPath || !isRunState(target) || flags.length > 2 || flags.length === 1 ||
    (flags.length > 0 && flags[0] !== "--reason")) {
    throw new UsageError(USAGE);
  }
  const reason = flags.length === 2 ? flags[1] : undefined;
  if (flags.length === 2 && !reason) {
    throw new UsageError(USAGE);
  }

  const workspaceRoot = findWorkspaceRoot(runPath);
  const workspaceFingerprint = computeWorkspaceFingerprint(workspaceRoot);
  const result = target === "complete"
    ? transitionToComplete(runPath, {
        workspaceFingerprint,
        workspaceRoot,
        githubReview: await currentGithubReview(workspaceRoot),
        ...(reason ? { reason } : {}),
      })
    : transitionTo(runPath, target, {
        workspaceFingerprint,
        workspaceRoot,
        reason,
      });
  if (!result.ok || !result.event) {
    printErrors(result);
    return 1;
  }

  console.log(`${result.event.from} -> ${result.event.to} (${result.event.transitionId})`);
  return 0;
}

async function statusCommand(args: string[]): Promise<number> {
  const [runPath] = args;
  if (!runPath || args.length !== 1) {
    throw new UsageError(USAGE);
  }
  const workspaceRoot = findWorkspaceRoot(runPath);
  const status = readRunStatus(runPath, {
    workspaceFingerprint: computeWorkspaceFingerprint(workspaceRoot),
    githubReview: await currentGithubReview(workspaceRoot),
  });
  console.log(JSON.stringify(status, null, 2));
  return 0;
}

function approveCommand(args: string[]): number {
  const [runPath, ...flags] = args;
  if (!runPath) {
    throw new UsageError(USAGE);
  }
  const values = parseFlags(flags, ["--approver", "--decision", "--reason", "--signature"]);
  const decision = values.get("--decision");
  const approver = values.get("--approver");
  const reason = values.get("--reason");
  const signature = values.get("--signature");
  if (
    !approver ||
    !reason ||
    (decision !== "approved" && decision !== "rejected")
  ) {
    throw new UsageError(USAGE);
  }
  const workspaceFingerprint = computeWorkspaceFingerprint(runPath);
  const timestamp = new Date().toISOString();
  if (signature) {
    canonicalApprovalPayload(runPath, { approver, decision, timestamp, workspaceFingerprint });
  }
  const approval = recordApproval(runPath, {
    approver,
    decision,
    gate: "complete",
    workspaceFingerprint,
    reason,
    timestamp,
    ...(signature ? { signature } : {}),
  });
  console.log(`${approval.decision} approval recorded (${approval.approvalId})`);
  return 0;
}

async function summaryCommand(args: string[]): Promise<number> {
  const [runPath] = args;
  if (!runPath || args.length !== 1) {
    throw new UsageError(USAGE);
  }
  const status = await getStatus(runPath);
  console.log(formatSummary(status));
  return status.validation.ok && status.state === "complete" ? 0 : 1;
}

async function attestCommand(args: string[]): Promise<number> {
  const [runPath, outputPath] = args;
  if (!runPath || args.length > 2) {
    throw new UsageError(USAGE);
  }
  const workspaceRoot = findWorkspaceRoot(runPath);
  const attestation = createAttestation(runPath, {
    workspaceFingerprint: computeWorkspaceFingerprint(workspaceRoot),
    workspaceRoot,
    githubReview: await currentGithubReview(workspaceRoot),
  });
  if (outputPath) {
    mkdirSync(dirname(resolve(outputPath)), { recursive: true });
    writeFileSync(resolve(outputPath), `${JSON.stringify(attestation, null, 2)}\n`);
    console.log(resolve(outputPath));
  } else {
    console.log(JSON.stringify(attestation, null, 2));
  }
  return attestation.valid ? 0 : 1;
}

async function ciCommand(args: string[]): Promise<number> {
  const positional = args.filter((argument) => argument !== "--require-signed-approval");
  if (positional.length > 2) {
    throw new UsageError(USAGE);
  }
  const explicitRunPath = positional[0] && looksLikeRunPath(positional[0]) ? positional[0] : undefined;
  const runPath = resolveRunPath(explicitRunPath);
  const outputDirectory = explicitRunPath ? positional[1] : positional[0];
  const workspaceRoot = findWorkspaceRoot(runPath);
  const directory = resolve(
    outputDirectory ?? join(workspaceRoot, ".extremely-hardcore", "ci"),
  );
  mkdirSync(directory, { recursive: true });
  const workspaceFingerprint = computeWorkspaceFingerprint(workspaceRoot);
  const githubReview = await currentGithubReview(workspaceRoot);
  const bundle = writeEvidenceBundle(runPath, workspaceFingerprint, workspaceRoot);
  const status = await getStatus(runPath, githubReview);
  const attestation = createAttestation(runPath, {
    workspaceFingerprint,
    workspaceRoot,
    requireSignedApproval: true,
    githubReview,
  });
  writeFileSync(join(directory, "summary.txt"), `${formatSummary(status)}\n`);
  writeFileSync(join(directory, "attestation.json"), `${JSON.stringify(attestation, null, 2)}\n`);
  writeFileSync(join(directory, "bundle.json"), `${JSON.stringify(bundle, null, 2)}\n`);
  console.log(formatSummary(status));
  console.log(`attestation: ${join(directory, "attestation.json")}`);
  return attestation.valid ? 0 : 1;
}

async function canaryCommand(args: string[]): Promise<number> {
  const separator = args.indexOf("--");
  if (separator < 1 || args.length < separator + 2) {
    throw new UsageError(USAGE);
  }
  const runPath = args[0];
  if (!runPath) {
    throw new UsageError(USAGE);
  }
  const values = parseFlags(args.slice(1, separator), ["--file", "--find", "--replace"]);
  const file = values.get("--file");
  const find = values.get("--find");
  const replace = values.get("--replace");
  if (!file || !find || replace === undefined) {
    throw new UsageError(USAGE);
  }
  const canary = await recordCanary({
    runPath,
    file,
    find,
    replace,
    command: args.slice(separator + 1),
  });
  console.log(`canary recorded (${canary.canaryId})`);
  return 0;
}

function tripwiresCommand(args: string[]): number {
  const failOnEscalation = args.includes("--fail-on-escalation");
  const positional = args.filter((argument) => argument !== "--fail-on-escalation");
  if (positional.length > 1) {
    throw new UsageError(USAGE);
  }
  const start = positional[0] ?? process.cwd();
  let baselineRef: string | undefined;
  try {
    const runPath = positional[0] && looksLikeRunPath(positional[0]) ? positional[0] : discoverRunPath(process.cwd());
    if (runPath) {
      baselineRef = readRun(runPath).baselineRef;
    }
  } catch {
    baselineRef = undefined;
  }
  const findings = scanTripwires(start, { baselineRef });
  const escalated = findings.length > 0;
  console.log(JSON.stringify({ findings, escalated }, null, 2));
  return failOnEscalation && escalated ? 1 : 0;
}

async function stopHookCommand(args: string[]): Promise<number> {
  try {
    if (args.length > 1) {
      throw new UsageError(USAGE);
    }
    const result = evaluateStopHook(process.cwd(), args[0], {
      githubReview: await currentGithubReview(findWorkspaceRoot(process.cwd())),
    });
    for (const message of result.messages) {
      console.error(message);
    }
    return result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

async function currentGithubReview(workspaceRoot: string) {
  const localHead = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: workspaceRoot,
    encoding: "utf8",
  }).trim();
  return loadGithubReviewBinding(workspaceRoot, localHead);
}

function resolveRunPath(candidate: string | undefined): string {
  if (candidate && !candidate.startsWith("-") && looksLikeRunPath(candidate)) {
    return candidate;
  }
  const discovered = discoverRunPath(process.cwd());
  if (!discovered) {
    throw new UsageError(USAGE);
  }
  return discovered;
}

function looksLikeRunPath(candidate: string): boolean {
  return candidate.includes("/") || candidate.includes("\\") || candidate.startsWith(".");
}

async function getStatus(
  runPath: string,
  githubReview?: Awaited<ReturnType<typeof currentGithubReview>>,
): Promise<RunStatus> {
  const workspaceRoot = findWorkspaceRoot(runPath);
  return readRunStatus(runPath, {
    workspaceFingerprint: computeWorkspaceFingerprint(workspaceRoot),
    githubReview: githubReview ?? await currentGithubReview(workspaceRoot),
  });
}

function formatSummary(status: RunStatus): string {
  return [
    `change: ${status.changeId}`,
    `state: ${status.state}`,
    `risk: ${status.risk}`,
    `criteria: ${status.criteria.covered}/${status.criteria.total} covered`,
    `blockers: ${status.blockers.open} open`,
    `validation: ${status.validation.ok ? "valid" : "invalid"}`,
    `next: ${status.nextAction}`,
  ].join("\n");
}

function parseFlags(flags: string[], allowed: string[]): Map<string, string> {
  const values = new Map<string, string>();
  for (let index = 0; index < flags.length; index += 2) {
    const flag = flags[index];
    const value = flags[index + 1];
    if (!flag || !allowed.includes(flag) || value === undefined || values.has(flag)) {
      throw new UsageError(USAGE);
    }
    values.set(flag, value);
  }
  return values;
}

function isRunState(value: string | undefined): value is RunState {
  return value === "implemented" || value === "blocked" || value === "needs-human-decision" ||
    value === "abandoned" || value === "complete";
}

function printErrors(result: ValidationResult): void {
  for (const error of result.errors) {
    console.error(`${error.code}: ${error.message}`);
  }
}

if (import.meta.main) {
  process.exitCode = await main(Bun.argv.slice(2));
}
