import type { StructuredVerdict, VerdictKind } from "./types";

export type VerdictInput = {
  executable: string;
  args: string[];
  exitCode: number;
  output: string;
  kind?: VerdictKind;
  reportText?: string;
};

const PASSING_SPOCK_OUTCOMES = new Set(["proved", "ok", "checked"]);
const FAILING_SPOCK_OUTCOMES = new Set([
  "failed",
  "cti",
  "counterexample",
  "invariant",
  "deadlock",
  "timeout",
  "unknown",
  "error",
]);
const PASSING_MOON_STATUSES = new Set(["passed", "pass", "completed", "success", "cached"]);
const FAILING_MOON_STATUSES = new Set([
  "failed",
  "fail",
  "error",
  "skipped",
  "aborted",
  "timed-out",
  "timed_out",
  "timeout",
]);

export function recognisedVerdictKind(input: Pick<VerdictInput, "executable" | "args" | "kind">): VerdictKind | undefined {
  if (input.kind) {
    return input.kind;
  }
  const command = [input.executable, ...input.args].join(" ").toLowerCase();
  if (/(^|[\s/])ratstack(\s|$)/.test(command) && command.includes("verify")) {
    return "ratstack";
  }
  if (/(^|[\s/])spock(\s|$)/.test(command)) {
    return "spock";
  }
  if (/(^|[\s/])moon(\s|$)/.test(command) && /\b(run|check|ci)\b/.test(command)) {
    return "moon";
  }
  if (/\b(stryker|checkguardmutations)\b/.test(command)) {
    return "mutation";
  }
  return undefined;
}

export function parseStructuredVerdict(input: VerdictInput): StructuredVerdict | undefined {
  const kind = recognisedVerdictKind(input);
  if (!kind) {
    return undefined;
  }
  const output = stripLogHeaders(input.reportText ?? input.output);
  if (kind === "ratstack") {
    return parseRatstack(output, input.exitCode);
  }
  if (kind === "spock") {
    return parseSpock(output, input.exitCode);
  }
  if (kind === "moon") {
    return parseMoon(output, input.exitCode);
  }
  return parseMutation(output, input.exitCode);
}

export function verdictsEqual(left: StructuredVerdict | undefined, right: StructuredVerdict | undefined): boolean {
  return JSON.stringify(left ?? null) === JSON.stringify(right ?? null);
}

function parseRatstack(output: string, exitCode: number): StructuredVerdict {
  const report = lastJsonObject(output, (value) => isRecord(value.vectors) || typeof value.passed === "boolean");
  if (report && isRecord(report.vectors)) {
    const total = numberField(report.vectors.total) ?? 0;
    const passedFlag = report.vectors.passed === true && report.passed !== false && exitCode === 0 && total > 0;
    return {
      kind: "ratstack",
      ok: passedFlag,
      passed: passedFlag ? total : 0,
      failed: passedFlag ? 0 : Math.max(total, 1),
      total,
    };
  }

  const counts = [...output.matchAll(/(\d+)\s*\/\s*(\d+)\s+passed/gi)].at(-1);
  if (counts) {
    const passed = Number(counts[1]);
    const total = Number(counts[2]);
    const failed = Math.max(total - passed, 0);
    return {
      kind: "ratstack",
      ok: exitCode === 0 && failed === 0 && total > 0,
      passed,
      failed,
      total,
    };
  }

  return {
    kind: "ratstack",
    ok: false,
    passed: 0,
    failed: 1,
    total: 0,
    detail: "ratstack verify report could not be parsed",
  };
}

function parseSpock(output: string, exitCode: number): StructuredVerdict {
  const reports = jsonObjects(output).filter((report) => typeof report.obligations === "number");
  if (reports.length === 0) {
    return { kind: "spock", ok: false, detail: "spock report requires explicit obligations" };
  }

  let proved = 0;
  let failed = 0;
  let unknown = 0;
  let obligations = 0;
  let ok = exitCode === 0;

  for (const report of reports) {
    const reportObligations = numberField(report.obligations) ?? 0;
    const reportProved = numberField(report.proved) ?? 0;
    const reportFailed = numberField(report.failed) ?? 0;
    const reportUnknown = numberField(report.unknown) ?? 0;
    obligations += reportObligations;
    proved += reportProved;
    failed += reportFailed;
    unknown += reportUnknown;
    const outcome = isRecord(report.outcome) ? String(report.outcome.kind ?? "") : "";
    if (
      reportObligations <= 0 ||
      reportFailed > 0 ||
      reportUnknown > 0 ||
      reportProved !== reportObligations ||
      !PASSING_SPOCK_OUTCOMES.has(outcome) ||
      FAILING_SPOCK_OUTCOMES.has(outcome)
    ) {
      ok = false;
    }
  }

  return { kind: "spock", ok: ok && obligations > 0 && failed === 0 && unknown === 0 && proved === obligations, proved, failed, unknown, obligations };
}

function parseMoon(output: string, exitCode: number): StructuredVerdict {
  const report = lastJsonObject(output, (value) => value.tasks !== undefined);
  const tasks = Array.isArray(report?.tasks)
    ? report.tasks
    : isRecord(report?.tasks)
      ? Object.values(report.tasks).flatMap((value) => (isRecord(value) ? Object.values(value) : [value]))
      : [];

  if (tasks.length > 0) {
    let passed = 0;
    let failed = 0;
    for (const task of tasks) {
      const status = (isRecord(task) ? String(task.status ?? task.state ?? "") : String(task)).toLowerCase();
      if (PASSING_MOON_STATUSES.has(status)) {
        passed += 1;
      } else {
        failed += 1;
      }
    }
    return { kind: "moon", ok: exitCode === 0 && failed === 0 && passed > 0, passed, failed, total: passed + failed };
  }

  const passed = (output.match(/^[✓✔]/gm) ?? []).length;
  const failedMarks = (output.match(/^[✗×]/gm) ?? []).length;
  const skipped = countStatus(output, "skipped") + countStatus(output, "aborted") + countStatus(output, "timed-out");
  const failed = failedMarks + countStatus(output, "failed") + skipped;
  const summary = output.match(/Tasks:\s+(\d+)\s+completed(?:,\s+(\d+)\s+failed)?/i);
  const completed = summary ? Number(summary[1]) : passed;
  const failedSummary = summary?.[2] ? Number(summary[2]) : failed;
  if (completed + failedSummary === 0) {
    return { kind: "moon", ok: false, detail: "moon report could not be parsed" };
  }
  return {
    kind: "moon",
    ok: exitCode === 0 && failedSummary === 0 && skipped === 0 && completed > 0,
    passed: completed,
    failed: failedSummary,
    total: completed + failedSummary,
  };
}

function parseMutation(output: string, exitCode: number): StructuredVerdict {
  const report = lastJsonObject(
    output,
    (value) =>
      (typeof value.killed === "number" && typeof value.survived === "number") ||
      isRecord(value.metrics),
  );
  if (report && typeof report.killed === "number" && typeof report.survived === "number") {
    return mutationVerdict(report.killed, report.survived, numberField(report.total), exitCode, report);
  }

  const metrics = isRecord(report?.metrics) ? report.metrics : undefined;
  if (metrics && typeof metrics.killed === "number" && typeof metrics.survived === "number") {
    return mutationVerdict(metrics.killed, metrics.survived, numberField(metrics.total), exitCode, metrics);
  }

  const text = [...output.matchAll(/(\d+)\s+killed,\s+(\d+)\s+survived/gi)].at(-1);
  if (text) {
    return mutationVerdict(Number(text[1]), Number(text[2]), undefined, exitCode);
  }

  return { kind: "mutation", ok: false, detail: "mutation report could not be parsed" };
}

function mutationVerdict(
  killed: number,
  survived: number,
  totalField: number | undefined,
  exitCode: number,
  source?: Record<string, unknown>,
): StructuredVerdict {
  const total = totalField ?? killed + survived;
  const extras = source ? extraMutationFailures(source) : 0;
  return {
    kind: "mutation",
    ok: exitCode === 0 && survived === 0 && extras === 0 && total > 0,
    killed,
    survived,
    total,
  };
}

function extraMutationFailures(source: Record<string, unknown>): number {
  return ["noCoverage", "timeout", "error", "errors", "runtimeErrors"]
    .map((key) => numberField(source[key]) ?? 0)
    .reduce((sum, value) => sum + value, 0);
}

function stripLogHeaders(output: string): string {
  return output.replace(/^\[(stdout|stderr)\]\n/gm, "");
}

function jsonObjects(output: string): Record<string, unknown>[] {
  const objects: Record<string, unknown>[] = [];
  const trimmed = output.trim();
  const whole = parseObject(trimmed);
  if (whole) {
    objects.push(whole);
    return objects;
  }
  for (const line of trimmed.split(/\r?\n/)) {
    const parsed = parseObject(line.trim());
    if (parsed) {
      objects.push(parsed);
    }
  }
  return objects;
}

function lastJsonObject(
  output: string,
  predicate: (value: Record<string, unknown>) => boolean,
): Record<string, unknown> | undefined {
  return jsonObjects(output).filter(predicate).at(-1);
}

function parseObject(value: string): Record<string, unknown> | undefined {
  if (!value.startsWith("{")) {
    return undefined;
  }
  try {
    const parsed: unknown = JSON.parse(value);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function numberField(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined;
}

function countStatus(output: string, status: string): number {
  return (output.match(new RegExp(`\\b${status}\\b`, "gi")) ?? []).length;
}
