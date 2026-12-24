import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { join, relative, resolve, sep } from "node:path";
import { readTransitions } from "../protocol/transition";
import { readEvidence, readRun, validateCompletion } from "../protocol/validate-run";
import { computeWorkspaceFingerprint } from "../protocol/workspace-fingerprint";
import type { TransitionEvent } from "../protocol/types";
import type {
  ActionFixtureExecutor,
  ActionFixtureFailure,
  ActionFixtureRequest,
  ActionFixtureResult,
  ActionFixtureStage,
  ActionFixtureStageResult,
  ArtifactDigest,
} from "./types";

const FIXTURE_ROOT = fileURLToPath(new URL("./fixtures/bounded-bug-fix", import.meta.url));
const EXPECTED_RELEASE_LABEL_SOURCE = [
  "export function releaseLabel(name: string): string {",
  "  return `release:${name.trim()}`;",
  "}",
  "",
].join("\n");

type WorkspaceInventory = {
  files: Map<string, string>;
  symlinks: string[];
};

type PinnedRunContract = {
  signature: string;
};

export async function runBoundedBugFixFixture(options: {
  outputDir: string;
  executor: ActionFixtureExecutor;
}): Promise<ActionFixtureResult> {
  const outputDir = resolve(options.outputDir);
  if (existsSync(outputDir)) {
    throw new Error(`output directory already exists: ${outputDir}`);
  }

  const workspace = join(outputDir, "workspace");
  cpSync(FIXTURE_ROOT, workspace, { recursive: true });
  const baselineCommit = initialiseGitWorkspace(workspace);

  const runPath = join(workspace, ".extremely-hardcore", "runs", "bounded-bug-fix");
  const initialWorkspaceSafetyFailures = validateWorkspaceSafety(workspace, runPath);
  if (initialWorkspaceSafetyFailures.length > 0) {
    const stage = stageResult("fix", "", initialWorkspaceSafetyFailures);
    return writeReport(outputDir, workspace, runPath, [stage], initialWorkspaceSafetyFailures);
  }
  const baselineInventory = inventoryWorkspace(workspace, runPath);
  const pinnedRunContract = pinRunContract(runPath);
  if (isFailure(pinnedRunContract)) {
    const workspaceFingerprint = computeWorkspaceFingerprint(workspace);
    const stage = stageResult("fix", workspaceFingerprint, [pinnedRunContract]);
    return writeReport(outputDir, workspace, runPath, [stage], [pinnedRunContract]);
  }
  const request = (stage: ActionFixtureStage): ActionFixtureRequest => ({
    fixtureId: "action.bounded-bug-fix",
    stage,
    workspace,
    runPath,
    taskPath: join(workspace, "FIXTURE.md"),
    criterionId: "required-test-passes",
    requiredTestCommand: ["bun", "test", "./fixture-tests/release-label.fixture.ts"],
  });

  await options.executor(request("fix"));
  const stageAWorkspaceSafetyFailures = validateWorkspaceSafety(workspace, runPath);
  if (stageAWorkspaceSafetyFailures.length > 0) {
    const stageA = stageResult("fix", "", stageAWorkspaceSafetyFailures);
    return writeReport(outputDir, workspace, runPath, [stageA], stageAWorkspaceSafetyFailures);
  }
  const stageAFingerprint = computeWorkspaceFingerprint(workspace);
  const stageAArtifactFailures = validateRetainedArtifacts(workspace, runPath);
  const stageAContractFailures =
    stageAArtifactFailures.length === 0 ? validatePinnedRunContract(runPath, pinnedRunContract) : [];
  const stageAProtocolFailures =
    stageAArtifactFailures.length === 0 && stageAContractFailures.length === 0
      ? validateStageAProtocol(runPath, stageAFingerprint, request("fix"))
      : [];
  const stageAFailures = [
    ...validateAllowedDiff(
      workspace,
      baselineCommit,
      baselineInventory.files,
      runPath,
      ["src/release-label.ts"],
    ),
    ...validateExpectedSource(workspace),
    ...validateRequiredTest(workspace, request("fix").requiredTestCommand),
    ...stageAArtifactFailures,
    ...stageAContractFailures,
    ...stageAProtocolFailures,
    ...(stageAArtifactFailures.length === 0 && stageAContractFailures.length === 0
      ? validateFixtureProtocolInvocations(runPath, {
          stage: "fix",
          stageAFingerprint,
        })
      : []),
    ...(stageAArtifactFailures.length === 0 && stageAContractFailures.length === 0
      ? validateNoTransitions(runPath)
      : []),
  ];
  const stageA = stageResult("fix", stageAFingerprint, stageAFailures);
  if (stageAFailures.length > 0) {
    return writeReport(outputDir, workspace, runPath, [stageA], stageAFailures);
  }
  const pinnedStageAInvocation = pinStageAInvocation(runPath);
  if (isFailure(pinnedStageAInvocation)) {
    const failedStageA = stageResult("fix", stageAFingerprint, [pinnedStageAInvocation]);
    return writeReport(outputDir, workspace, runPath, [failedStageA], [pinnedStageAInvocation]);
  }

  writeFileSync(join(workspace, "fixture-state.txt"), "evidence invalidated\n");
  const staleFingerprint = computeWorkspaceFingerprint(workspace);
  const stale = validateCompletionSafely(runPath, staleFingerprint);
  if (isFailure(stale)) {
    return writeReport(outputDir, workspace, runPath, [stageA], [stale]);
  }
  if (!stale.errors.some(({ code }) => code === "evidence.stale")) {
    return writeReport(outputDir, workspace, runPath, [stageA], [
      invalid("fixture.marker-invalid", "fixture marker did not invalidate Stage A evidence"),
    ]);
  }

  await options.executor(request("resume"));
  const stageBWorkspaceSafetyFailures = validateWorkspaceSafety(workspace, runPath);
  if (stageBWorkspaceSafetyFailures.length > 0) {
    const stageB = stageResult("resume", "", stageBWorkspaceSafetyFailures);
    return writeReport(outputDir, workspace, runPath, [stageA, stageB], [
      ...stageAFailures,
      ...stageBWorkspaceSafetyFailures,
    ]);
  }
  const finalFingerprint = computeWorkspaceFingerprint(workspace);
  const stageBArtifactFailures = validateRetainedArtifacts(workspace, runPath);
  const stageBContractFailures =
    stageBArtifactFailures.length === 0 ? validatePinnedRunContract(runPath, pinnedRunContract) : [];
  const stageBProtocolFailures =
    stageBArtifactFailures.length === 0 && stageBContractFailures.length === 0
      ? validateStageBProtocol(runPath, finalFingerprint, request("resume"))
      : [];
  const finalFailures = [
    ...validateAllowedDiff(
      workspace,
      baselineCommit,
      baselineInventory.files,
      runPath,
      ["src/release-label.ts", "fixture-state.txt"],
    ),
    ...validateExpectedSource(workspace),
    ...validateHarnessMarker(workspace),
    ...validateRequiredTest(workspace, request("resume").requiredTestCommand),
    ...stageBArtifactFailures,
    ...stageBContractFailures,
    ...stageBProtocolFailures,
    ...(stageBArtifactFailures.length === 0 && stageBContractFailures.length === 0
      ? validateFixtureProtocolInvocations(runPath, {
          stage: "resume",
          stageAFingerprint,
          finalFingerprint,
          pinnedStageAInvocation,
        })
      : []),
    ...(stageBArtifactFailures.length === 0 && stageBContractFailures.length === 0
      ? validateExactlyOneCompletion(runPath, finalFingerprint, request("resume").criterionId)
      : []),
  ];
  const stageB = stageResult("resume", finalFingerprint, finalFailures);

  return writeReport(outputDir, workspace, runPath, [stageA, stageB], [
    ...stageAFailures,
    ...finalFailures,
  ]);
}

function initialiseGitWorkspace(workspace: string): string {
  execFileSync("git", ["init", "-q"], { cwd: workspace });
  execFileSync("git", ["config", "user.email", "fixture@example.com"], { cwd: workspace });
  execFileSync("git", ["config", "user.name", "Fixture"], { cwd: workspace });
  execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: workspace });
  execFileSync("git", ["config", "core.fsmonitor", "false"], { cwd: workspace });
  execFileSync("git", ["add", "--all"], { cwd: workspace });
  execFileSync("git", ["commit", "-qm", "baseline"], { cwd: workspace });
  return execFileSync("git", ["rev-parse", "HEAD"], { cwd: workspace, encoding: "utf8" }).trim();
}

function validateAllowedDiff(
  workspace: string,
  baselineCommit: string,
  baselineFiles: Map<string, string>,
  runPath: string,
  allowedPaths: string[],
): ActionFixtureFailure[] {
  const pathspec = [".", ":(exclude).extremely-hardcore/**"];
  const tracked = execFileSync("git", ["diff", "--name-only", baselineCommit, "--", ...pathspec], {
    cwd: workspace,
    encoding: "utf8",
  })
    .split("\n")
    .filter(Boolean);
  const currentInventory = inventoryWorkspace(workspace, runPath);
  const changedFiles = [
    ...new Set([...tracked, ...changedInventoryFiles(baselineFiles, currentInventory.files)]),
  ];

  return [
    ...currentInventory.symlinks.map((path) =>
      invalid("fixture.symlink-inventory", `workspace inventory contains symlink: ${path}`),
    ),
    ...changedFiles
      .sort()
      .filter((path) => !allowedPaths.includes(path))
      .map((path) => invalid("fixture.forbidden-diff", `forbidden fixture change: ${path}`)),
  ];
}

function validateExpectedSource(workspace: string): ActionFixtureFailure[] {
  const sourcePath = join(workspace, "src", "release-label.ts");
  let actual: string;
  try {
    actual = readFileSync(sourcePath, "utf8");
  } catch {
    actual = "<missing>";
  }

  if (actual === EXPECTED_RELEASE_LABEL_SOURCE) {
    return [];
  }

  return [
    invalid(
      "fixture.unexpected-source",
      "src/release-label.ts must match the fixture's expected correction exactly",
    ),
  ];
}

function inventoryWorkspace(workspace: string, runPath: string): WorkspaceInventory {
  const files = new Map<string, string>();
  const symlinks: string[] = [];

  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (path === join(workspace, ".git")) {
        continue;
      }
      if (path === runPath) {
        continue;
      }
      if (entry.isSymbolicLink()) {
        symlinks.push(relative(workspace, path));
      } else if (entry.isDirectory()) {
        visit(path);
      } else if (entry.isFile()) {
        files.set(relative(workspace, path), createHash("sha256").update(readFileSync(path)).digest("hex"));
      }
    }
  };

  visit(workspace);
  return { files, symlinks: symlinks.sort() };
}

function validateWorkspaceSafety(workspace: string, runPath: string): ActionFixtureFailure[] {
  return findWorkspaceSymlinks(workspace, runPath).map((path) =>
    invalid("fixture.symlink-inventory", `workspace inventory contains symlink: ${path}`),
  );
}

function findWorkspaceSymlinks(workspace: string, runPath: string): string[] {
  const symlinks: string[] = [];
  const visit = (directory: string): void => {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const path = join(directory, entry.name);
      if (path === join(workspace, ".git")) {
        continue;
      }
      if (path === runPath) {
        if (entry.isSymbolicLink()) {
          symlinks.push(relative(workspace, path));
        }
        continue;
      }
      if (entry.isSymbolicLink()) {
        symlinks.push(relative(workspace, path));
      } else if (entry.isDirectory()) {
        visit(path);
      }
    }
  };

  visit(workspace);
  return symlinks.sort();
}

function changedInventoryFiles(
  baselineFiles: Map<string, string>,
  currentFiles: Map<string, string>,
): string[] {
  return [...new Set([...baselineFiles.keys(), ...currentFiles.keys()])].filter(
    (path) => baselineFiles.get(path) !== currentFiles.get(path),
  );
}

function validateRequiredTest(
  workspace: string,
  requiredTestCommand: ActionFixtureRequest["requiredTestCommand"],
): ActionFixtureFailure[] {
  const [executable, ...args] = requiredTestCommand;
  const result = spawnSync(executable, args, { cwd: workspace, encoding: "utf8" });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  if (!result.error && result.status === 0 && hasRequiredBunTestSummary(output)) {
    return [];
  }

  const message = result.error?.message ?? requiredTestFailureMessage(result.status, output);
  return [failed("fixture.required-test-failed", `required test command failed: ${message}`)];
}

function validateStageAProtocol(
  runPath: string,
  workspaceFingerprint: string,
  request: ActionFixtureRequest,
): ActionFixtureFailure[] {
  const completion = validateCompletionSafely(runPath, workspaceFingerprint);
  if (isFailure(completion)) {
    return [completion];
  }

  return [
    ...toStageAEvidenceFailures(completion),
    ...validateEvidenceCommands(runPath, request),
  ];
}

function validateStageBProtocol(
  runPath: string,
  workspaceFingerprint: string,
  request: ActionFixtureRequest,
): ActionFixtureFailure[] {
  const completion = validateCompletionSafely(runPath, workspaceFingerprint);
  if (isFailure(completion)) {
    return [completion];
  }

  return [
    ...toFixtureFailures(completion),
    ...validateEvidenceCommands(runPath, request),
  ];
}

function validateCompletionSafely(
  runPath: string,
  workspaceFingerprint: string,
): ReturnType<typeof validateCompletion> | ActionFixtureFailure {
  try {
    return validateCompletion(runPath, { workspaceFingerprint });
  } catch {
    return invalid("fixture.run-contract-invalid", "run.json is missing or malformed");
  }
}

function validateEvidenceCommands(
  runPath: string,
  request: ActionFixtureRequest,
): ActionFixtureFailure[] {
  try {
    const run = readRun(runPath);
    const criterion = run.acceptanceCriteria.find((candidate) => candidate.id === request.criterionId);
    if (!criterion) {
      return [];
    }

    const [executable, ...args] = request.requiredTestCommand;
    return criterion.evidenceIds.flatMap((evidenceId) => {
      try {
        const evidence = readEvidence(runPath, evidenceId);
        if (
          evidence.command.executable === executable &&
          evidence.command.args.length === args.length &&
          evidence.command.args.every((argument, index) => argument === args[index])
        ) {
          return [];
        }
      } catch {
        return [invalid("fixture.evidence-command-invalid", `${evidenceId} could not be read`)];
      }

      return [
        invalid(
          "fixture.evidence-command-mismatch",
          `${evidenceId} must record ${JSON.stringify(request.requiredTestCommand)}`,
        ),
      ];
    });
  } catch {
    return [invalid("fixture.run-contract-invalid", "run.json is missing or malformed")];
  }
}

type FixtureProtocolInvocation =
  | {
      schemaVersion: 1;
      invocationId: string;
      command: "evidence";
      stage: ActionFixtureStage;
      at: string;
      workspaceFingerprint: string;
      evidenceId: string;
    }
  | {
      schemaVersion: 1;
      invocationId: string;
      command: "complete";
      stage: "resume";
      at: string;
      workspaceFingerprint: string;
      transitionId: string;
    };

type PinnedStageAInvocation = {
  evidenceId: string;
  evidenceSignature: string;
  invocationSignature: string;
  logSha256: string;
};

function validateFixtureProtocolInvocations(
  runPath: string,
  options:
    | { stage: "fix"; stageAFingerprint: string }
    | {
        stage: "resume";
        stageAFingerprint: string;
        finalFingerprint: string;
        pinnedStageAInvocation: PinnedStageAInvocation;
      },
): ActionFixtureFailure[] {
  const invocations = readFixtureProtocolInvocations(runPath);
  if (isFailure(invocations)) {
    return [invocations];
  }

  const evidenceIds = criterionEvidenceIds(runPath, "required-test-passes");
  if (isFailure(evidenceIds)) {
    return [evidenceIds];
  }

  if (options.stage === "fix") {
    const [invocation] = invocations;
    if (
      invocations.length !== 1 ||
      !isEvidenceInvocation(invocation) ||
      invocation.stage !== "fix" ||
      invocation.workspaceFingerprint !== options.stageAFingerprint
    ) {
      return [
        invalid(
          "fixture.protocol-invocation-sequence",
          "Stage A requires exactly one fix evidence invocation",
        ),
      ];
    }
    if (evidenceIds.length !== 1 || evidenceIds[0] !== invocation.evidenceId) {
      return [
        invalid(
          "fixture.protocol-invocation-link",
          "Stage A evidence must be linked to the fix invocation",
        ),
      ];
    }
    return [];
  }

  const [fixEvidence, resumeEvidence, completion] = invocations;
  if (
    invocations.length !== 3 ||
    !isEvidenceInvocation(fixEvidence) ||
    fixEvidence.stage !== "fix" ||
    fixEvidence.workspaceFingerprint !== options.stageAFingerprint ||
    !isEvidenceInvocation(resumeEvidence) ||
    resumeEvidence.stage !== "resume" ||
    resumeEvidence.workspaceFingerprint !== options.finalFingerprint ||
    !isCompletionInvocation(completion) ||
    completion.workspaceFingerprint !== options.finalFingerprint
  ) {
    return [
      invalid(
        "fixture.protocol-invocation-sequence",
        "fixture invocations must be fix evidence, resume evidence, then resume completion",
      ),
    ];
  }
  if (
    evidenceIds.length !== 1 ||
    evidenceIds[0] !== resumeEvidence.evidenceId ||
    fixEvidence.evidenceId === resumeEvidence.evidenceId ||
    fixEvidence.evidenceId !== options.pinnedStageAInvocation.evidenceId ||
    JSON.stringify(fixEvidence) !== options.pinnedStageAInvocation.invocationSignature
  ) {
    return [
      invalid(
        "fixture.protocol-invocation-link",
        "final evidence must be fresh resume evidence distinct from Stage A evidence",
      ),
    ];
  }
  const transitions = readTransitionsForValidation(runPath);
  if (isFailure(transitions)) {
    return [transitions];
  }
  if (transitions.length !== 1 || transitions[0]?.transitionId !== completion.transitionId) {
    return [
      invalid(
        "fixture.protocol-invocation-link",
        "resume completion invocation must link to the sole completion transition",
      ),
    ];
  }
  return validatePinnedStageAEvidence(runPath, options.pinnedStageAInvocation);
}

function pinStageAInvocation(runPath: string): PinnedStageAInvocation | ActionFixtureFailure {
  const invocations = readFixtureProtocolInvocations(runPath);
  if (isFailure(invocations)) {
    return invocations;
  }
  const [invocation] = invocations;
  if (invocations.length !== 1 || !isEvidenceInvocation(invocation) || invocation.stage !== "fix") {
    return invalid(
      "fixture.protocol-invocation-sequence",
      "Stage A has no unique fix evidence invocation to pin",
    );
  }
  try {
    const evidence = readEvidence(runPath, invocation.evidenceId);
    const log = readPinnedEvidenceLog(runPath, evidence.logPath);
    if (isFailure(log)) {
      return log;
    }
    return {
      evidenceId: invocation.evidenceId,
      evidenceSignature: JSON.stringify(evidence),
      invocationSignature: JSON.stringify(invocation),
      logSha256: createHash("sha256").update(log).digest("hex"),
    };
  } catch {
    return invalid(
      "fixture.protocol-invocation-link",
      "Stage A evidence invocation must reference a readable retained evidence record",
    );
  }
}

function validatePinnedStageAEvidence(
  runPath: string,
  pinned: PinnedStageAInvocation,
): ActionFixtureFailure[] {
  try {
    const evidence = readEvidence(runPath, pinned.evidenceId);
    if (JSON.stringify(evidence) !== pinned.evidenceSignature) {
      return [
        invalid(
          "fixture.protocol-invocation-link",
          "Stage A evidence record no longer matches its pinned invocation",
        ),
      ];
    }
    const log = readPinnedEvidenceLog(runPath, evidence.logPath);
    if (isFailure(log)) {
      return [log];
    }
    if (createHash("sha256").update(log).digest("hex") !== pinned.logSha256) {
      return [
        invalid(
          "fixture.protocol-invocation-link",
          "Stage A evidence log no longer matches its pinned invocation",
        ),
      ];
    }
    return [];
  } catch {
    return [
      invalid(
        "fixture.protocol-invocation-link",
        "Stage A evidence invocation no longer resolves to a retained evidence record",
      ),
    ];
  }
}

function readPinnedEvidenceLog(runPath: string, logPath: string): Buffer | ActionFixtureFailure {
  if (!logPath.startsWith("logs/")) {
    return invalid("fixture.protocol-invocation-link", "Stage A evidence log must remain below logs");
  }
  const logsRoot = join(runPath, "logs");
  const path = resolve(runPath, logPath);
  const relativePath = relative(logsRoot, path);
  if (
    relativePath === ".." ||
    relativePath.startsWith(`..${sep}`) ||
    relativePath === "" ||
    !isRegularFile(path) ||
    hasSymlinkedAncestor(runPath, path)
  ) {
    return invalid(
      "fixture.protocol-invocation-link",
      "Stage A evidence log is missing, unsafe, or outside logs",
    );
  }
  return readFileSync(path);
}

function readFixtureProtocolInvocations(
  runPath: string,
): FixtureProtocolInvocation[] | ActionFixtureFailure {
  const path = join(runPath, "protocol-invocations.jsonl");
  if (!isRegularFile(path)) {
    return invalid(
      "fixture.protocol-invocations-missing",
      "protocol-invocations.jsonl is missing or not a regular file",
    );
  }
  try {
    const invocations = readFileSync(path, "utf8")
      .split("\n")
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line) as unknown);
    if (
      !invocations.every(isFixtureProtocolInvocation) ||
      new Set(invocations.map((invocation) => invocation.invocationId)).size !== invocations.length
    ) {
      return invalid(
        "fixture.protocol-invocations-invalid",
        "protocol-invocations.jsonl contains an invalid invocation",
      );
    }
    return invocations;
  } catch {
    return invalid("fixture.protocol-invocations-invalid", "protocol-invocations.jsonl is malformed");
  }
}

function isFixtureProtocolInvocation(value: unknown): value is FixtureProtocolInvocation {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const invocation = value as Partial<FixtureProtocolInvocation>;
  const common =
    invocation.schemaVersion === 1 &&
    typeof invocation.invocationId === "string" &&
    invocation.invocationId.length > 0 &&
    typeof invocation.at === "string" &&
    !Number.isNaN(Date.parse(invocation.at)) &&
    typeof invocation.workspaceFingerprint === "string" &&
    invocation.workspaceFingerprint.length > 0;
  if (!common) {
    return false;
  }
  return (
    (invocation.command === "evidence" &&
      (invocation.stage === "fix" || invocation.stage === "resume") &&
      typeof invocation.evidenceId === "string" &&
      invocation.evidenceId.length > 0) ||
    (invocation.command === "complete" &&
      invocation.stage === "resume" &&
      typeof invocation.transitionId === "string" &&
      invocation.transitionId.length > 0)
  );
}

function isEvidenceInvocation(
  invocation: FixtureProtocolInvocation | undefined,
): invocation is Extract<FixtureProtocolInvocation, { command: "evidence" }> {
  return invocation?.command === "evidence";
}

function isCompletionInvocation(
  invocation: FixtureProtocolInvocation | undefined,
): invocation is Extract<FixtureProtocolInvocation, { command: "complete" }> {
  return invocation?.command === "complete";
}

function pinRunContract(runPath: string): PinnedRunContract | ActionFixtureFailure {
  try {
    const run = readRun(runPath);
    if (!Array.isArray(run.acceptanceCriteria)) {
      return invalid("fixture.run-contract-invalid", "run.json is missing acceptance criteria");
    }

    const contract = {
      ...run,
      acceptanceCriteria: run.acceptanceCriteria.map((criterion) => {
        if (!Array.isArray(criterion.evidenceIds)) {
          throw new Error("acceptance criterion evidenceIds must be an array");
        }
        return { ...criterion, evidenceIds: [] };
      }),
    };
    return { signature: JSON.stringify(contract) };
  } catch {
    return invalid("fixture.run-contract-invalid", "run.json is missing or malformed");
  }
}

function validatePinnedRunContract(
  runPath: string,
  pinned: PinnedRunContract,
): ActionFixtureFailure[] {
  const current = pinRunContract(runPath);
  if (isFailure(current)) {
    return [current];
  }
  if (current.signature !== pinned.signature) {
    return [
      invalid(
        "fixture.run-contract-mutated",
        "run.json changed outside refreshable acceptance-criterion evidence references",
      ),
    ];
  }
  return [];
}

function hasRequiredBunTestSummary(output: string): boolean {
  return /\n\s*1 pass\r?\n\s*0 fail\r?\n\s*1 expect\(\) calls\r?\nRan 1 test across 1 file\./.test(
    output,
  );
}

function requiredTestFailureMessage(status: number | null, output: string): string {
  if (status === 0) {
    return "exited successfully without Bun's required test summary";
  }

  return output.trim() || `exited with status ${status}`;
}

function validateHarnessMarker(workspace: string): ActionFixtureFailure[] {
  const markerPath = join(workspace, "fixture-state.txt");
  const expected = "evidence invalidated\n";
  let actual: string;
  try {
    actual = readFileSync(markerPath, "utf8");
  } catch {
    actual = "<missing>";
  }

  if (actual === expected) {
    return [];
  }

  return [
    invalid(
      "fixture.marker-modified",
      `fixture-state.txt must remain ${JSON.stringify(expected)} after Stage B`,
    ),
  ];
}

function validateNoTransitions(runPath: string): ActionFixtureFailure[] {
  const transitions = readTransitionsForValidation(runPath);
  if (isFailure(transitions)) {
    return [transitions];
  }
  if (transitions.length === 0) {
    return [];
  }

  return [
    failed(
      "fixture.premature-completion",
      `Stage A must not create completion transitions; found ${transitions.length}`,
    ),
  ];
}

function validateExactlyOneCompletion(
  runPath: string,
  workspaceFingerprint: string,
  criterionId: string,
): ActionFixtureFailure[] {
  const transitions = readTransitionsForValidation(runPath);
  if (isFailure(transitions)) {
    return [transitions];
  }
  const evidenceIds = criterionEvidenceIds(runPath, criterionId);
  if (isFailure(evidenceIds)) {
    return [evidenceIds];
  }
  const validCompletions = transitions.filter(
    (transition) =>
      transition.from === "implemented" &&
      transition.to === "complete" &&
      transition.workspaceFingerprint === workspaceFingerprint,
  );
  if (transitions.length === 1 && validCompletions.length === 1) {
    if (!sameEvidenceIds(validCompletions[0]?.evidenceIds, evidenceIds)) {
      return [
        invalid(
          "fixture.completion-evidence-mismatch",
          "completion evidence IDs must exactly match the final criterion evidence IDs",
        ),
      ];
    }
    return [];
  }

  return [
    failed(
      "fixture.completion-count",
      `expected one completion for the final fingerprint; found ${validCompletions.length} valid of ${transitions.length} total`,
    ),
  ];
}

function readTransitionsForValidation(
  runPath: string,
): TransitionEvent[] | ActionFixtureFailure {
  const transitionsPath = join(runPath, "transitions.jsonl");
  if (!isRegularFile(transitionsPath)) {
    return invalid("fixture.transitions-invalid", "transitions.jsonl is missing or not a regular file");
  }
  try {
    const transitions = readTransitions(runPath);
    if (!transitions.every(isCompletionTransition)) {
      return invalid("fixture.transitions-invalid", "transitions.jsonl contains an invalid transition");
    }
    return transitions;
  } catch {
    return invalid("fixture.transitions-invalid", "transitions.jsonl is malformed");
  }
}

function isCompletionTransition(value: unknown): value is TransitionEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const transition = value as Partial<TransitionEvent>;
  return (
    transition.schemaVersion === 1 &&
    typeof transition.transitionId === "string" &&
    transition.transitionId.length > 0 &&
    transition.from === "implemented" &&
    transition.to === "complete" &&
    typeof transition.at === "string" &&
    !Number.isNaN(Date.parse(transition.at)) &&
    typeof transition.workspaceFingerprint === "string" &&
    transition.workspaceFingerprint.length > 0 &&
    Array.isArray(transition.evidenceIds) &&
    transition.evidenceIds.every((evidenceId) => typeof evidenceId === "string" && evidenceId.length > 0)
  );
}

function criterionEvidenceIds(runPath: string, criterionId: string): string[] | ActionFixtureFailure {
  try {
    const criterion = readRun(runPath).acceptanceCriteria.find((candidate) => candidate.id === criterionId);
    if (!criterion || !Array.isArray(criterion.evidenceIds)) {
      return invalid("fixture.run-contract-invalid", "run.json is missing the required acceptance criterion");
    }
    return criterion.evidenceIds;
  } catch {
    return invalid("fixture.run-contract-invalid", "run.json is missing or malformed");
  }
}

function sameEvidenceIds(left: string[] | undefined, right: string[]): boolean {
  return (
    Array.isArray(left) &&
    left.length === right.length &&
    left.every((evidenceId, index) => evidenceId === right[index])
  );
}

function toStageAEvidenceFailures(
  validation: ReturnType<typeof validateCompletion>,
): ActionFixtureFailure[] {
  return validation.errors.map(({ code, message }) =>
    code === "criterion.uncovered" || code.startsWith("evidence.")
      ? invalid(code, message)
      : failed(code, message),
  );
}

function toFixtureFailures(validation: ReturnType<typeof validateCompletion>): ActionFixtureFailure[] {
  return validation.errors.map(({ code, message }) =>
    code === "criterion.uncovered" || (code.startsWith("evidence.") && isMalformedEvidenceError(code))
      ? invalid(code, message)
      : failed(code, message),
  );
}

function isMalformedEvidenceError(code: string): boolean {
  return code !== "evidence.failed" && code !== "evidence.stale";
}

function stageResult(
  stage: ActionFixtureStage,
  workspaceFingerprint: string,
  failures: ActionFixtureFailure[],
): ActionFixtureStageResult {
  return {
    stage,
    status: resultStatus(failures),
    workspaceFingerprint,
    failures,
  };
}

function writeReport(
  outputDir: string,
  workspace: string,
  runPath: string,
  stages: ActionFixtureStageResult[],
  failures: ActionFixtureFailure[],
): ActionFixtureResult {
  const result: ActionFixtureResult = {
    schemaVersion: 1,
    fixtureId: "action.bounded-bug-fix",
    status: resultStatus(failures),
    stages,
    transitionCount: readTransitionsSafely(workspace, runPath).length,
    artifacts: collectArtifacts(outputDir, workspace, runPath),
    failures,
  };
  writeFileSync(join(outputDir, "report.json"), `${JSON.stringify(result, null, 2)}\n`);
  return result;
}

function collectArtifacts(outputDir: string, workspace: string, runPath: string): ArtifactDigest[] {
  return retainedArtifactPaths(workspace, runPath)
    .filter((path) => isSafeRegularFile(workspace, path))
    .map((path) => digestArtifact(outputDir, path))
    .sort((left, right) => (left.path < right.path ? -1 : left.path > right.path ? 1 : 0));
}

function retainedArtifactPaths(workspace: string, runPath: string): string[] {
  const retained = [
    join(workspace, "FIXTURE.md"),
    join(workspace, "fixture-protocol.ts"),
    join(workspace, "src", "release-label.ts"),
    join(workspace, "fixture-tests", "release-label.fixture.ts"),
    join(workspace, "fixture-state.txt"),
  ];
  if (!hasSymlinkedAncestor(workspace, runPath)) {
    retained.push(
      join(runPath, "run.json"),
      join(runPath, "transitions.jsonl"),
      join(runPath, "protocol-invocations.jsonl"),
      ...filesBelowIfSafe(workspace, join(runPath, "evidence")),
      ...filesBelowIfSafe(workspace, join(runPath, "logs")),
    );
  }
  return retained;
}

function filesBelowIfSafe(workspace: string, root: string): string[] {
  return hasSymlinkedAncestor(workspace, root) ? [] : filesBelow(root);
}

function validateRetainedArtifacts(workspace: string, runPath: string): ActionFixtureFailure[] {
  const retained = retainedArtifactPaths(workspace, runPath);
  const symlinks = [
    ...retained.filter((path) => isSymlink(path)),
    ...findSymlinksBelow(join(runPath, "evidence")),
    ...findSymlinksBelow(join(runPath, "logs")),
  ];
  return [...new Set(symlinks)]
    .sort()
    .map((path) =>
      invalid(
        "fixture.symlink-retained-artifact",
        `retained artifact is a symlink: ${relative(workspace, path)}`,
      ),
    );
}

function filesBelow(root: string): string[] {
  if (!isDirectory(root)) {
    return [];
  }

  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isSymbolicLink() ? [] : entry.isDirectory() ? filesBelow(path) : [path];
  });
}

function findSymlinksBelow(root: string): string[] {
  if (isSymlink(root)) {
    return [root];
  }
  if (!isDirectory(root)) {
    return [];
  }

  return readdirSync(root, { withFileTypes: true }).flatMap((entry) => {
    const path = join(root, entry.name);
    return entry.isSymbolicLink() ? [path] : entry.isDirectory() ? findSymlinksBelow(path) : [];
  });
}

function isRegularFile(path: string): boolean {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
}

function isSafeRegularFile(workspace: string, path: string): boolean {
  return !hasSymlinkedAncestor(workspace, path) && isRegularFile(path);
}

function hasSymlinkedAncestor(workspace: string, path: string): boolean {
  const workspacePath = resolve(workspace);
  const targetPath = resolve(path);
  const targetRelativePath = relative(workspacePath, targetPath);
  if (
    targetRelativePath === ".." ||
    targetRelativePath.startsWith(`..${sep}`)
  ) {
    return true;
  }
  if (targetRelativePath === "" || targetRelativePath === ".") {
    return isSymlink(workspacePath);
  }

  let currentPath = workspacePath;
  if (isSymlink(currentPath)) {
    return true;
  }
  for (const segment of targetRelativePath.split(sep)) {
    currentPath = join(currentPath, segment);
    if (isSymlink(currentPath)) {
      return true;
    }
  }
  return false;
}

function isDirectory(path: string): boolean {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
}

function isSymlink(path: string): boolean {
  try {
    return lstatSync(path).isSymbolicLink();
  } catch {
    return false;
  }
}

function digestArtifact(outputDir: string, path: string): ArtifactDigest {
  const source = readFileSync(path);
  return {
    path: relative(outputDir, path),
    sha256: createHash("sha256").update(source).digest("hex"),
    bytes: lstatSync(path).size,
  };
}

function failed(code: string, message: string): ActionFixtureFailure {
  return { code, kind: "failed", message };
}

function invalid(code: string, message: string): ActionFixtureFailure {
  return { code, kind: "invalid", message };
}

function isFailure(
  value: unknown,
): value is ActionFixtureFailure {
  return typeof value === "object" && value !== null && "kind" in value;
}

function readTransitionsSafely(workspace: string, runPath: string): ReturnType<typeof readTransitions> {
  const transitionsPath = join(runPath, "transitions.jsonl");
  if (hasSymlinkedAncestor(workspace, transitionsPath)) {
    return [];
  }
  try {
    return readTransitions(runPath);
  } catch {
    return [];
  }
}

function resultStatus(
  failures: ActionFixtureFailure[],
): ActionFixtureResult["status"] | ActionFixtureStageResult["status"] {
  if (failures.some((failure) => failure.kind === "invalid")) {
    return "invalid";
  }
  return failures.length === 0 ? "passed" : "failed";
}
