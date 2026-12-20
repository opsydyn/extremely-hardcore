import type { StructuredVerdict } from "./types";

export type VerdictInput = {
  executable: string;
  args: string[];
  exitCode: number;
  output: string;
};

export function parseStructuredVerdict(input: VerdictInput): StructuredVerdict | undefined {
  const command = [input.executable, ...input.args].join(" ").toLowerCase();
  const output = stripLogPrefixes(input.output);

  if (isRatstackCommand(command)) {
    return parseRatstack(output, input.exitCode);
  }
  if (isSpockCommand(command)) {
    return parseSpock(output, input.exitCode);
  }
  if (isMoonCommand(command)) {
    return parseMoon(output, input.exitCode);
  }
  if (isMutationCommand(command, output)) {
    return parseMutation(output, input.exitCode);
  }
  return undefined;
}

function isRatstackCommand(command: string): boolean {
  return /(^|[\s/])ratstack(\s|$)/.test(command) && command.includes("verify");
}

function isSpockCommand(command: string): boolean {
  return /(^|[\s/])spock(\s|$)/.test(command);
}

function isMoonCommand(command: string): boolean {
  return /(^|[\s/])moon(\s|$)/.test(command) && /\b(run|check|ci)\b/.test(command);
}

function isMutationCommand(command: string, output: string): boolean {
  if (/\b(stryker|checkguardmutations|mutation)\b/.test(command)) {
    return true;
  }
  const report = firstJsonObject(output);
  return Boolean(
    report &&
      typeof report.killed === "number" &&
      typeof report.survived === "number" &&
      typeof report.total === "number",
  );
}

function parseRatstack(output: string, exitCode: number): StructuredVerdict {
  const report = firstJsonObject(output);
  if (report && isRecord(report.vectors)) {
    const total = numberField(report.vectors.total) ?? 0;
    const passedFlag = report.vectors.passed === true && report.passed !== false && exitCode === 0;
    return {
      kind: "ratstack",
      ok: passedFlag && total > 0,
      passed: passedFlag ? total : 0,
      failed: passedFlag ? 0 : Math.max(total, 1),
      total,
    };
  }

  const counts = output.match(/(\d+)\s*\/\s*(\d+)\s+passed/i);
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

  if (/\bFAIL\b/.test(output) || exitCode !== 0) {
    return { kind: "ratstack", ok: false, passed: 0, failed: 1, total: 1, detail: "ratstack verify failed" };
  }

  return {
    kind: "ratstack",
    ok: false,
    detail: "ratstack verify report could not be parsed",
  };
}

function parseSpock(output: string, exitCode: number): StructuredVerdict {
  const reports = jsonObjects(output);
  if (reports.length === 0) {
    return { kind: "spock", ok: false, detail: "spock report could not be parsed" };
  }

  let proved = 0;
  let failed = 0;
  let unknown = 0;
  let obligations = 0;
  let sawProof = false;
  let sawCheckFailure = false;

  for (const report of reports) {
    if (typeof report.obligations === "number") {
      sawProof = true;
      obligations += report.obligations;
      proved += numberField(report.proved) ?? 0;
      failed += numberField(report.failed) ?? 0;
      unknown += numberField(report.unknown) ?? 0;
    }
    const outcome = isRecord(report.outcome) ? String(report.outcome.kind ?? "") : "";
    if (["failed", "cti", "counterexample", "invariant", "deadlock"].includes(outcome)) {
      sawCheckFailure = true;
    }
  }

  if (sawProof) {
    const ok = exitCode === 0 && failed === 0 && unknown === 0 && obligations > 0 && proved === obligations;
    return { kind: "spock", ok, proved, failed, unknown, obligations };
  }

  return {
    kind: "spock",
    ok: exitCode === 0 && !sawCheckFailure,
    proved: sawCheckFailure ? 0 : reports.length,
    failed: sawCheckFailure || exitCode !== 0 ? 1 : 0,
    obligations: reports.length,
  };
}

function parseMoon(output: string, exitCode: number): StructuredVerdict {
  const report = firstJsonObject(output);
  const tasks = Array.isArray(report?.tasks)
    ? report.tasks
    : isRecord(report?.tasks)
      ? Object.values(report.tasks).flatMap((value) => (isRecord(value) ? Object.values(value) : [value]))
      : [];

  if (tasks.length > 0) {
    let passed = 0;
    let failed = 0;
    for (const task of tasks) {
      const status = isRecord(task) ? String(task.status ?? task.state ?? "") : String(task);
      if (/fail|error/.test(status)) {
        failed += 1;
      } else {
        passed += 1;
      }
    }
    return { kind: "moon", ok: exitCode === 0 && failed === 0, passed, failed, total: passed + failed };
  }

  const passed = (output.match(/^[✓✔]/gm) ?? []).length + countStatus(output, "passed");
  const failed = (output.match(/^[✗×]/gm) ?? []).length + countStatus(output, "failed");
  const summary = output.match(/Tasks:\s+(\d+)\s+completed(?:,\s+(\d+)\s+failed)?/i);
  const completed = summary ? Number(summary[1]) : passed;
  const failedSummary = summary?.[2] ? Number(summary[2]) : failed;
  const total = completed + failedSummary;
  if (total === 0 && exitCode !== 0) {
    return { kind: "moon", ok: false, passed: 0, failed: 1, total: 1, detail: "moon tasks failed" };
  }
  if (total === 0) {
    return { kind: "moon", ok: false, detail: "moon report could not be parsed" };
  }
  return {
    kind: "moon",
    ok: exitCode === 0 && failedSummary === 0,
    passed: completed,
    failed: failedSummary,
    total,
  };
}

function parseMutation(output: string, exitCode: number): StructuredVerdict {
  const report = firstJsonObject(output);
  if (report && typeof report.killed === "number" && typeof report.survived === "number") {
    const killed = report.killed;
    const survived = report.survived;
    const total = numberField(report.total) ?? killed + survived;
    return {
      kind: "mutation",
      ok: exitCode === 0 && survived === 0 && total > 0,
      killed,
      survived,
      total,
    };
  }

  const metrics = isRecord(report?.metrics) ? report.metrics : undefined;
  if (metrics && typeof metrics.killed === "number" && typeof metrics.survived === "number") {
    const killed = metrics.killed;
    const survived = metrics.survived;
    return {
      kind: "mutation",
      ok: exitCode === 0 && survived === 0,
      killed,
      survived,
      total: killed + survived,
    };
  }

  const text = output.match(/(\d+)\s+killed,\s+(\d+)\s+survived/i);
  if (text) {
    const killed = Number(text[1]);
    const survived = Number(text[2]);
    return {
      kind: "mutation",
      ok: exitCode === 0 && survived === 0,
      killed,
      survived,
      total: killed + survived,
    };
  }

  return { kind: "mutation", ok: false, detail: "mutation report could not be parsed" };
}

function stripLogPrefixes(output: string): string {
  return output.replace(/^\[(stdout|stderr)\]\n?/gm, "");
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

function firstJsonObject(output: string): Record<string, unknown> | undefined {
  return jsonObjects(output)[0];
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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function numberField(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function countStatus(output: string, status: string): number {
  return (output.match(new RegExp(`\\b${status}\\b`, "gi")) ?? []).length;
}
