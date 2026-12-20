import type { SCHEMA_VERSION } from "./schema-version";

export type Risk = "trivial" | "standard" | "high";
export type RiskFactor =
  | "blast-radius"
  | "reversibility"
  | "data-sensitivity"
  | "privilege"
  | "public-contract"
  | "operational-impact"
  | "uncertainty";
export type RiskLevel = "low" | "medium" | "high";
export type RiskAssessment = {
  factors: Partial<Record<RiskFactor, RiskLevel>>;
  rationale?: string;
};
export type RunState =
  | "implemented"
  | "blocked"
  | "needs-human-decision"
  | "abandoned"
  | "complete";

export type AcceptanceCriterion = {
  id: string;
  description: string;
  evidenceIds: string[];
};

export type Blocker = {
  id: string;
  description: string;
  status: "open" | "resolved";
};

export type RunDefinition = {
  schemaVersion: typeof SCHEMA_VERSION;
  changeId: string;
  runId?: string;
  baselineRef?: string;
  initialState: "implemented";
  risk: Risk;
  riskAssessment?: RiskAssessment;
  acceptanceCriteria: AcceptanceCriterion[];
  blockers: Blocker[];
};

export type ApprovalDecision = "approved" | "rejected";

export type ApprovalRecord = {
  schemaVersion: typeof SCHEMA_VERSION;
  approvalId: string;
  approver: string;
  decision: ApprovalDecision;
  gate: "complete";
  at: string;
  workspaceFingerprint: string;
  reason: string;
  runId?: string;
  signature?: string;
  publicKeyFingerprint?: string;
};

export type VerdictKind = "ratstack" | "spock" | "moon" | "mutation";

export type StructuredVerdict = {
  kind: VerdictKind;
  ok: boolean;
  passed?: number;
  failed?: number;
  total?: number;
  proved?: number;
  unknown?: number;
  obligations?: number;
  killed?: number;
  survived?: number;
  detail?: string;
};

export type TripwireFinding = {
  file: string;
  reason: string;
  match: string;
};

export type CanaryRecord = {
  schemaVersion: typeof SCHEMA_VERSION;
  canaryId: string;
  runId: string;
  at: string;
  file: string;
  find: string;
  replace: string;
  command: {
    executable: string;
    args: string[];
  };
  baselineExitCode: number;
  checkExitCode: number;
  checkFailed: boolean;
  reverted: boolean;
  workspaceFingerprint: string;
};

export type EvidenceBundle = {
  schemaVersion: typeof SCHEMA_VERSION;
  workspaceFingerprint: string;
  declaredRisk: Risk;
  effectiveRisk: Risk;
  tripwires: TripwireFinding[];
  verdicts: Array<{ evidenceId: string; verdict: StructuredVerdict }>;
  canaryId?: string;
};

export type EvidenceRecord = {
  schemaVersion: typeof SCHEMA_VERSION;
  evidenceId: string;
  criterionId: string;
  command: {
    executable: string;
    args: string[];
  };
  startedAt: string;
  durationMs: number;
  exitCode: number;
  workspaceFingerprint: string;
  logPath: string;
  logSha256: string;
  summary: string;
  truncated: boolean;
  verdictKind?: VerdictKind;
  verdict?: StructuredVerdict;
  reportPath?: string;
  reportSha256?: string;
};

export type ValidationError = {
  code: string;
  message: string;
};

export type ValidationResult = {
  ok: boolean;
  errors: ValidationError[];
};

export type TransitionEvent = {
  schemaVersion: typeof SCHEMA_VERSION;
  transitionId: string;
  from: RunState;
  to: RunState;
  at: string;
  workspaceFingerprint: string;
  evidenceIds: string[];
  reason?: string;
};

export type TransitionResult = ValidationResult & {
  event?: TransitionEvent;
};
