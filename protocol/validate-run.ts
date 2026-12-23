import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join, normalize, relative, resolve, sep } from "node:path";
import { approverKeyFilesModified, loadApproverPublicKeys, readApprovals, trustedApproverBaselineAvailable, verifyApprovalSignature } from "./approvals";
import { validateCanary } from "./canary";
import { effectiveRisk } from "./gate";
import type { GithubReviewBinding } from "./github-review";
import { classifyRisk } from "./risk";
import { tryScanTripwires } from "./tripwires";
import type { EvidenceRecord, RunDefinition, StructuredVerdict, ValidationError, ValidationResult, VerdictKind } from "./types";
import { parseStructuredVerdict, recognisedVerdictKind, verdictsEqual } from "./verdicts";
import { tryFindWorkspaceRoot } from "./workspace-fingerprint";

export type CompletionValidationOptions = {
  workspaceFingerprint: string;
  workspaceRoot?: string;
  requireSignedApproval?: boolean;
  githubReview?: GithubReviewBinding;
  approverPublicKeys?: string[];
};

export function validateCompletion(
  runPath: string,
  options: CompletionValidationOptions,
): ValidationResult {
  const run = readRun(runPath);
  const errors: ValidationError[] = [];
  if (run.acceptanceCriteria.length === 0) {
    errors.push({
      code: "criterion.empty",
      message: "completion requires at least one acceptance criterion",
    });
  }
  errors.push(
    ...run.acceptanceCriteria
      .filter((criterion) => criterion.evidenceIds.length === 0)
      .map((criterion) => ({
        code: "criterion.uncovered",
        message: `${criterion.id} has no evidence`,
      })),
  );

  for (const criterion of run.acceptanceCriteria) {
    for (const evidenceId of criterion.evidenceIds) {
      let evidence: EvidenceRecord;
      try {
        evidence = readEvidence(runPath, evidenceId);
      } catch (error) {
        if (isMissingFile(error)) {
          errors.push({
            code: "evidence.missing",
            message: `${evidenceId} evidence record is missing`,
          });
          continue;
        }
        errors.push({
          code: "evidence.invalid",
          message: `${evidenceId} evidence record is not a canonical regular file`,
        });
        continue;
      }
      if (!isEvidenceRecord(evidence)) {
        errors.push({
          code: "evidence.invalid",
          message: `${evidenceId} evidence record is malformed`,
        });
        continue;
      }
      if (evidence.evidenceId !== evidenceId) {
        errors.push({
          code: "evidence.id-mismatch",
          message: `${evidenceId} evidence record declares ${evidence.evidenceId}`,
        });
        continue;
      }
      if (evidence.exitCode !== 0) {
        errors.push({
          code: "evidence.failed",
          message: `${evidenceId} exited with status ${evidence.exitCode}`,
        });
      }
      if (evidence.verdict !== undefined && !isStructuredVerdict(evidence.verdict)) {
        errors.push({
          code: "evidence.invalid",
          message: `${evidenceId} evidence record is malformed`,
        });
        continue;
      }
      if (evidence.workspaceFingerprint !== options.workspaceFingerprint) {
        errors.push({
          code: "evidence.stale",
          message: `${evidenceId} belongs to a different workspace fingerprint`,
        });
      }
      if (evidence.criterionId !== criterion.id) {
        errors.push({
          code: "evidence.criterion-mismatch",
          message: `${evidenceId} belongs to ${evidence.criterionId}, not ${criterion.id}`,
        });
      }

      let log: Buffer;
      try {
        log = readEvidenceLog(runPath, evidence.logPath);
      } catch (error) {
        if (isMissingFile(error)) {
          errors.push({
            code: "evidence.log-missing",
            message: `${evidenceId} log is missing at ${evidence.logPath}`,
          });
          continue;
        }
        errors.push({
          code: "evidence.log-invalid",
          message: `${evidenceId} log is not a canonical regular file below logs`,
        });
        continue;
      }
      const digest = createHash("sha256").update(log).digest("hex");
      if (digest !== evidence.logSha256) {
        errors.push({
          code: "evidence.log-digest-mismatch",
          message: `${evidenceId} log digest does not match ${evidence.logPath}`,
        });
        continue;
      }
      let reportText: string | undefined;
      if (evidence.reportPath || evidence.reportSha256) {
        try {
          const report = readEvidenceReport(runPath, evidence.reportPath ?? "");
          const reportDigest = createHash("sha256").update(report).digest("hex");
          if (!evidence.reportSha256 || reportDigest !== evidence.reportSha256) {
            errors.push({
              code: "evidence.report-digest-mismatch",
              message: `${evidenceId} report digest does not match ${evidence.reportPath ?? "missing report"}`,
            });
            continue;
          }
          reportText = report.toString("utf8");
        } catch (error) {
          errors.push({
            code: isMissingFile(error) ? "evidence.report-missing" : "evidence.report-invalid",
            message: `${evidenceId} report artefact is missing or not a canonical regular file`,
          });
          continue;
        }
      }
      const recognised = recognisedVerdictKind({
        executable: evidence.command.executable,
        args: evidence.command.args,
        kind: evidence.verdictKind ?? evidence.verdict?.kind,
      });
      if (recognised || reportText !== undefined || evidence.verdict) {
        if (evidence.truncated && reportText === undefined) {
          errors.push({
            code: "evidence.verdict-truncated",
            message: `${evidenceId} structured verdict log was truncated before it could be re-derived`,
          });
        }
        const derived = parseStructuredVerdict({
          executable: evidence.command.executable,
          args: evidence.command.args,
          exitCode: evidence.exitCode,
          output: log.toString("utf8"),
          kind: recognised ?? evidence.verdict?.kind,
          reportText,
        });
        if (!derived) {
          errors.push({
            code: "evidence.verdict-missing",
            message: `${evidenceId} recognised ${recognised ?? "structured"} command has no re-derived verdict`,
          });
        } else if (!derived.ok) {
          errors.push({
            code: "evidence.verdict-failed",
            message: `${evidenceId} structured ${derived.kind} verdict failed`,
          });
        }
        if (evidence.verdict && derived && !verdictsEqual(evidence.verdict, derived)) {
          errors.push({
            code: "evidence.verdict-mismatch",
            message: `${evidenceId} stored verdict does not match the hashed ${reportText === undefined ? "log" : "report"}`,
          });
        }
      }
    }
  }

  for (const blocker of run.blockers) {
    if (blocker.status === "open") {
      errors.push({
        code: "blocker.open",
        message: `${blocker.id} is still open`,
      });
    }
  }

  if (run.riskAssessment && classifyRisk(run.riskAssessment) !== run.risk) {
    errors.push({
      code: "risk.mismatch",
      message: `risk assessment classifies this run as ${classifyRisk(run.riskAssessment)}, not ${run.risk}`,
    });
  }

  const workspaceRoot = options.workspaceRoot ?? tryWorkspaceRoot(runPath);
  const tripwires = workspaceRoot
    ? tryScanTripwires(workspaceRoot, { baselineRef: run.baselineRef })
    : [{ file: runPath, reason: "scan-error", match: "workspace root could not be resolved" }];
  const risk = effectiveRisk(run.risk, tripwires);

  if (risk === "high") {
    const githubApproved = options.githubReview?.ok === true;
    const approvals = readApprovals(runPath);
    const approval = approvals.at(-1);
    const publicKeys = loadApproverPublicKeys(workspaceRoot, options.approverPublicKeys ?? []);
    const baselineAvailable = Boolean(workspaceRoot && trustedApproverBaselineAvailable(workspaceRoot));
    const keyFilesModified = Boolean(workspaceRoot && approverKeyFilesModified(workspaceRoot));
    if (!approval && !githubApproved) {
      errors.push({
        code: "approval.required",
        message: "high-risk completion requires a signed human approval or verified GitHub review",
      });
    } else if (approval && (approval.gate !== "complete" || approval.workspaceFingerprint !== options.workspaceFingerprint) && !githubApproved) {
      errors.push({
        code: "approval.stale",
        message: `${approval.approvalId} approval belongs to a different workspace fingerprint or gate`,
      });
    } else if (approval && approval.decision !== "approved" && !githubApproved) {
      errors.push({
        code: "approval.rejected",
        message: `${approval.approvalId} approval was rejected`,
      });
    } else if (!githubApproved && !baselineAvailable && (options.approverPublicKeys ?? []).length === 0) {
      errors.push({
        code: "approval.baseline-untrusted",
        message: "high-risk approval requires a trusted baseline from GitHub Actions or origin/main",
      });
    } else if (!githubApproved && keyFilesModified) {
      errors.push({
        code: "approval.key-file-modified",
        message: "approver public key files changed against the baseline; an authoritative GitHub approving review is required",
      });
    } else if (!githubApproved && publicKeys.length === 0) {
      errors.push({
        code: "approval.missing-key",
        message: "high-risk completion requires a trusted approver public key or verified GitHub review",
      });
    } else if (approval && !verifyApprovalSignature(runPath, approval, workspaceRoot, options.approverPublicKeys ?? []) && !githubApproved) {
      errors.push({
        code: approval.signature ? "approval.invalid-signature" : "approval.unsigned",
        message: `${approval.approvalId} high-risk approval is unsigned or does not match the authorised public key`,
      });
    }
    errors.push(...validateCanary(runPath, options.workspaceFingerprint).errors);
  }

  return { ok: errors.length === 0, errors };
}

export function readRun(runPath: string): RunDefinition {
  return JSON.parse(readFileSync(join(runPath, "run.json"), "utf8")) as RunDefinition;
}

export function readEvidence(runPath: string, evidenceId: string): EvidenceRecord {
  if (!isCanonicalFileName(evidenceId)) {
    throw new UnsafeRunArtifactPathError();
  }
  return JSON.parse(readRegularFileBelow(join(runPath, "evidence"), `${evidenceId}.json`, "utf8")) as EvidenceRecord;
}

function readEvidenceLog(runPath: string, logPath: string): Buffer {
  if (!logPath.startsWith("logs/")) {
    throw new UnsafeRunArtifactPathError();
  }
  return readRegularFileBelow(join(runPath, "logs"), logPath.slice("logs/".length));
}

function readEvidenceReport(runPath: string, reportPath: string): Buffer {
  if (!reportPath.startsWith("reports/")) {
    throw new UnsafeRunArtifactPathError();
  }
  return readRegularFileBelow(join(runPath, "reports"), reportPath.slice("reports/".length));
}

function readRegularFileBelow(root: string, filePath: string, encoding: BufferEncoding): string;
function readRegularFileBelow(root: string, filePath: string): Buffer;
function readRegularFileBelow(
  root: string,
  filePath: string,
  encoding?: BufferEncoding,
): string | Buffer {
  if (!isCanonicalRelativePath(filePath)) {
    throw new UnsafeRunArtifactPathError();
  }

  const rootPath = resolve(root);
  const targetPath = resolve(rootPath, filePath);
  const targetRelativePath = relative(rootPath, targetPath);
  if (
    targetRelativePath === ".." ||
    targetRelativePath.startsWith(`..${sep}`) ||
    isAbsolute(targetRelativePath)
  ) {
    throw new UnsafeRunArtifactPathError();
  }

  let currentPath = rootPath;
  const rootStat = lstatSync(currentPath);
  if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) {
    throw new UnsafeRunArtifactPathError();
  }

  const segments = filePath.split("/");
  for (const [index, segment] of segments.entries()) {
    currentPath = join(currentPath, segment);
    const stat = lstatSync(currentPath);
    const isFinalSegment = index === segments.length - 1;
    if (
      stat.isSymbolicLink() ||
      (isFinalSegment ? !stat.isFile() : !stat.isDirectory())
    ) {
      throw new UnsafeRunArtifactPathError();
    }
  }

  return encoding ? readFileSync(targetPath, encoding) : readFileSync(targetPath);
}

function isCanonicalFileName(value: string): boolean {
  return value.length > 0 && value === basename(value) && !value.includes("\\") && !value.includes("\0");
}

function isCanonicalRelativePath(value: string): boolean {
  return (
    value.length > 0 &&
    !value.startsWith("/") &&
    !value.includes("\\") &&
    !value.includes("\0") &&
    normalize(value) === value &&
    value !== "." &&
    !value.startsWith("../")
  );
}

function isEvidenceRecord(value: unknown): value is EvidenceRecord {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const evidence = value as Partial<EvidenceRecord>;
  return (
    evidence.schemaVersion === 1 &&
    typeof evidence.evidenceId === "string" &&
    typeof evidence.criterionId === "string" &&
    typeof evidence.command?.executable === "string" &&
    Array.isArray(evidence.command.args) &&
    evidence.command.args.every((argument) => typeof argument === "string") &&
    typeof evidence.startedAt === "string" &&
    typeof evidence.durationMs === "number" &&
    typeof evidence.exitCode === "number" &&
    typeof evidence.workspaceFingerprint === "string" &&
    typeof evidence.logPath === "string" &&
    typeof evidence.logSha256 === "string" &&
    typeof evidence.summary === "string" &&
    typeof evidence.truncated === "boolean" &&
    (evidence.verdictKind === undefined || isVerdictKind(evidence.verdictKind)) &&
    (evidence.verdict === undefined || isStructuredVerdict(evidence.verdict)) &&
    (evidence.reportPath === undefined || typeof evidence.reportPath === "string") &&
    (evidence.reportSha256 === undefined || typeof evidence.reportSha256 === "string")
  );
}

function isVerdictKind(value: unknown): value is VerdictKind {
  return value === "ratstack" || value === "spock" || value === "moon" || value === "mutation";
}

function isStructuredVerdict(value: unknown): value is StructuredVerdict {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return false;
  }
  const verdict = value as Partial<StructuredVerdict>;
  const countFields = [
    verdict.passed,
    verdict.failed,
    verdict.total,
    verdict.proved,
    verdict.unknown,
    verdict.obligations,
    verdict.killed,
    verdict.survived,
  ];
  return (
    isVerdictKind(verdict.kind) &&
    typeof verdict.ok === "boolean" &&
    countFields.every((field) => field === undefined || (typeof field === "number" && Number.isFinite(field))) &&
    (verdict.detail === undefined || typeof verdict.detail === "string")
  );
}

function tryWorkspaceRoot(runPath: string): string | undefined {
  return tryFindWorkspaceRoot(runPath);
}

class UnsafeRunArtifactPathError extends Error {}

function isMissingFile(error: unknown): error is NodeJS.ErrnoException {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}
