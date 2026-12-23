import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, createPublicKey, randomUUID, sign, verify } from "node:crypto";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SCHEMA_VERSION } from "./schema-version";
import { resolveTrustedApproverBaseline } from "./tripwires";
import type { ApprovalDecision, ApprovalRecord, CanaryRecord, EvidenceRecord, RunDefinition } from "./types";

export type RecordApprovalOptions = {
  approver: string;
  decision: ApprovalDecision;
  gate: "complete";
  workspaceFingerprint: string;
  reason: string;
  signature?: string;
  timestamp?: string;
  privateKeyPath?: string;
};

export type CanonicalApprovalInput = {
  approver: string;
  decision: ApprovalDecision;
  timestamp: string;
  workspaceFingerprint: string;
};

export type ApprovalPayload = {
  runId: string;
  workspaceFingerprint: string;
  evidenceDigests: Record<string, string>;
  canaryDigest: string;
  approver: string;
  decision: ApprovalDecision;
  timestamp: string;
};

export function recordApproval(runPath: string, options: RecordApprovalOptions): ApprovalRecord {
  if (!options.approver.trim() || !options.reason.trim()) {
    throw new Error("approval approver and reason are required");
  }
  const timestamp = options.timestamp ?? new Date().toISOString();
  const run = readRunFile(runPath);
  const payload = canonicalApprovalPayload(runPath, {
    approver: options.approver.trim(),
    decision: options.decision,
    timestamp,
    workspaceFingerprint: options.workspaceFingerprint,
  });
  const privateKeyPath = options.privateKeyPath ?? process.env.EH_APPROVER_PRIVATE_KEY_PATH;
  const signature = options.signature ?? (privateKeyPath ? signApprovalPayload(payload, privateKeyPath) : undefined);
  const approval: ApprovalRecord = {
    schemaVersion: SCHEMA_VERSION,
    approvalId: randomUUID(),
    approver: options.approver.trim(),
    decision: options.decision,
    gate: options.gate,
    at: timestamp,
    workspaceFingerprint: options.workspaceFingerprint,
    reason: options.reason.trim(),
    runId: run.runId ?? run.changeId,
    ...(signature ? { signature } : {}),
    ...(signature ? { publicKeyFingerprint: publicKeyFingerprint(loadApproverPublicKeys()[0]) } : {}),
  };
  appendFileSync(join(runPath, "approvals.jsonl"), `${JSON.stringify(approval)}\n`);
  return approval;
}

export function readApprovals(runPath: string): ApprovalRecord[] {
  const path = join(runPath, "approvals.jsonl");
  if (!existsSync(path)) {
    return [];
  }
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line.trim().length > 0)
    .map((line) => JSON.parse(line) as ApprovalRecord);
}

export function canonicalApprovalPayload(runPath: string, input: CanonicalApprovalInput): string {
  const run = readRunFile(runPath);
  const payload: ApprovalPayload = {
    runId: run.runId ?? run.changeId,
    workspaceFingerprint: input.workspaceFingerprint,
    evidenceDigests: collectEvidenceDigests(runPath, run),
    canaryDigest: currentCanaryDigest(runPath),
    approver: input.approver,
    decision: input.decision,
    timestamp: input.timestamp,
  };
  return JSON.stringify(payload);
}

export function signedApprovalRequired(_requireSignedApproval = true): boolean {
  return true;
}

export function verifyApprovalSignature(
  runPath: string,
  approval: ApprovalRecord,
  workspaceRoot?: string,
  extraKeys: string[] = [],
  _baselineRef?: string,
): boolean {
  if (!approval.signature) {
    return false;
  }
  const payload = canonicalApprovalPayload(runPath, {
    approver: approval.approver,
    decision: approval.decision,
    timestamp: approval.at,
    workspaceFingerprint: approval.workspaceFingerprint,
  });
  return loadApproverPublicKeys(workspaceRoot, extraKeys).some((publicKey) => {
    try {
      return verify(null, Buffer.from(payload), publicKey, Buffer.from(approval.signature ?? "", "base64"));
    } catch {
      return false;
    }
  });
}

const APPROVER_KEY_PATHS = ["approvers.pub", ".github/approvers.pub"];

export function loadApproverPublicKeys(
  workspaceRoot?: string,
  extraKeys: string[] = [],
  _baselineRef?: string,
): string[] {
  const keys: string[] = [...extraKeys];
  if (envPublicKeysAllowed()) {
    const inline = process.env.EH_APPROVER_PUBLIC_KEY?.trim();
    if (inline) {
      keys.push(inline);
    }
    const configuredPath = process.env.EH_APPROVER_PUBKEY_PATH?.trim();
    if (configuredPath && existsSync(configuredPath)) {
      keys.push(readFileSync(configuredPath, "utf8"));
    }
  }
  if (workspaceRoot) {
    const baseline = resolveTrustedApproverBaseline(workspaceRoot);
    if (baseline) {
      for (const relativePath of APPROVER_KEY_PATHS) {
        const content = readBaselineFile(workspaceRoot, baseline, relativePath);
        if (content) {
          keys.push(content);
        }
      }
    }
  }
  return keys.flatMap(splitPublicKeys);
}

export function trustedApproverBaselineAvailable(workspaceRoot: string): boolean {
  return resolveTrustedApproverBaseline(workspaceRoot) !== undefined;
}

export function approverKeyFilesModified(workspaceRoot: string, _baselineRef?: string): boolean {
  const baseline = resolveTrustedApproverBaseline(workspaceRoot);
  if (!baseline) {
    return false;
  }
  const pathspec = APPROVER_KEY_PATHS;
  const changed = [
    gitOutput(workspaceRoot, ["diff", "--name-only", baseline, "--", ...pathspec]),
    gitOutput(workspaceRoot, ["diff", "--cached", "--name-only", baseline, "--", ...pathspec]),
    gitOutput(workspaceRoot, ["ls-files", "--others", "--exclude-standard", "--", ...pathspec]),
  ]
    .join("\n")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  return changed.length > 0;
}

function envPublicKeysAllowed(): boolean {
  return process.env.GITHUB_ACTIONS === "true" || process.env.CI === "true";
}

function readBaselineFile(workspaceRoot: string, baseline: string, relativePath: string): string | undefined {
  try {
    return execFileSync("git", ["show", `${baseline}:${relativePath}`], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return undefined;
  }
}

function gitOutput(workspaceRoot: string, args: string[]): string {
  try {
    return execFileSync("git", args, {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch {
    return "";
  }
}

function signApprovalPayload(payload: string, privateKeyPath: string): string {
  const privateKey = createPrivateKey(readFileSync(privateKeyPath));
  return sign(null, Buffer.from(payload), privateKey).toString("base64");
}

function readRunFile(runPath: string): RunDefinition {
  return JSON.parse(readFileSync(join(runPath, "run.json"), "utf8")) as RunDefinition;
}

function collectEvidenceDigests(runPath: string, run: RunDefinition): Record<string, string> {
  const digests: Record<string, string> = {};
  for (const criterion of run.acceptanceCriteria) {
    for (const evidenceId of criterion.evidenceIds) {
      const evidencePath = join(runPath, "evidence", `${evidenceId}.json`);
      if (!existsSync(evidencePath)) {
        digests[evidenceId] = "missing";
        continue;
      }
      const evidence = JSON.parse(readFileSync(evidencePath, "utf8")) as EvidenceRecord;
      digests[evidenceId] = evidence.reportSha256
        ? `${evidence.logSha256}:${evidence.reportSha256}`
        : evidence.logSha256;
    }
  }
  return Object.fromEntries(Object.entries(digests).sort(([left], [right]) => left.localeCompare(right)));
}

function currentCanaryDigest(runPath: string): string {
  const path = join(runPath, "canaries.jsonl");
  if (!existsSync(path)) {
    return "";
  }
  const lines = readFileSync(path, "utf8").split("\n").filter((line) => line.trim().length > 0);
  const last = lines.at(-1);
  if (!last) {
    return "";
  }
  const canary = JSON.parse(last) as CanaryRecord;
  return createHash("sha256").update(JSON.stringify(canary)).digest("hex");
}

function splitPublicKeys(value: string): string[] {
  if (!value.includes("BEGIN PUBLIC KEY")) {
    return [value];
  }
  return value
    .split(/-----END PUBLIC KEY-----/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => `${part}\n-----END PUBLIC KEY-----\n`);
}

function publicKeyFingerprint(publicKey: string | undefined): string | undefined {
  if (!publicKey) {
    return undefined;
  }
  try {
    const key = createPublicKey(publicKey);
    return createHash("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex");
  } catch {
    return undefined;
  }
}