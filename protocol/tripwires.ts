import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TripwireFinding } from "./types";
import { findWorkspaceRoot } from "./workspace-fingerprint";

const CONTENT_PATTERNS: Array<{ reason: string; match: string; pattern: RegExp }> = [
  { reason: "test-skip", match: ".skip", pattern: /\.(skip|only)\s*\(/ },
  { reason: "test-only", match: ".only", pattern: /\.(only)\s*\(/ },
  { reason: "ts-ignore", match: "@ts-ignore", pattern: /@ts-ignore\b/ },
  { reason: "ts-expect-error", match: "@ts-expect-error", pattern: /@ts-expect-error\b/ },
  { reason: "eslint-disable", match: "eslint-disable", pattern: /eslint-disable\b/ },
  { reason: "oxlint-disable", match: "oxlint-disable", pattern: /oxlint-disable\b/ },
];

const ASSERTION_PATTERN = /\b(expect|assert|toBe|toEqual|toContain|toThrow)\b/;
const GATE_PATH_PATTERN =
  /^(protocol\/|scripts\/eh\.ts$|scripts\/validate\.ts$|scripts\/stop-hook\.ts$|\.github\/workflows\/)/;

export function scanTripwires(startPath: string): TripwireFinding[] {
  const root = findWorkspaceRoot(startPath);
  const findings: TripwireFinding[] = [];
  const seen = new Set<string>();

  const add = (finding: TripwireFinding): void => {
    const key = `${finding.file}:${finding.reason}:${finding.match}`;
    if (!seen.has(key)) {
      seen.add(key);
      findings.push(finding);
    }
  };

  const diff = gitText(root, ["diff", "--binary", "HEAD", "--", ".", ":(exclude).extremely-hardcore/**"]);
  for (const fileDiff of splitDiff(diff)) {
    if (GATE_PATH_PATTERN.test(fileDiff.file)) {
      add({ file: fileDiff.file, reason: "gate-or-ci-modified", match: fileDiff.file });
    }
    for (const line of fileDiff.added) {
      for (const rule of CONTENT_PATTERNS) {
        if (rule.pattern.test(line)) {
          add({ file: fileDiff.file, reason: rule.reason, match: rule.match });
        }
      }
    }
    const removedAssertions = fileDiff.removed.filter((line) => ASSERTION_PATTERN.test(line));
    const addedAssertions = fileDiff.added.filter((line) => ASSERTION_PATTERN.test(line));
    if (removedAssertions.length > addedAssertions.length) {
      add({
        file: fileDiff.file,
        reason: "assertion-weakened",
        match: removedAssertions[0]?.trim() ?? "assertion",
      });
    }
  }

  const untracked = gitText(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ".",
    ":(exclude).extremely-hardcore/**",
  ])
    .split("\0")
    .filter(Boolean);

  for (const file of untracked) {
    if (GATE_PATH_PATTERN.test(file)) {
      add({ file, reason: "gate-or-ci-modified", match: file });
    }
    let content = "";
    try {
      content = readFileSync(join(root, file), "utf8");
    } catch {
      continue;
    }
    for (const line of content.split(/\r?\n/)) {
      for (const rule of CONTENT_PATTERNS) {
        if (rule.pattern.test(line)) {
          add({ file, reason: rule.reason, match: rule.match });
        }
      }
    }
  }

  return findings;
}

export function tryScanTripwires(startPath: string): TripwireFinding[] {
  try {
    return scanTripwires(startPath);
  } catch {
    return [];
  }
}

type FileDiff = {
  file: string;
  added: string[];
  removed: string[];
};

function splitDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | undefined;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      current = { file: line.slice("+++ b/".length), added: [], removed: [] };
      files.push(current);
      continue;
    }
    if (!current || line.startsWith("+++ ") || line.startsWith("--- ")) {
      continue;
    }
    if (line.startsWith("+")) {
      current.added.push(line.slice(1));
    } else if (line.startsWith("-")) {
      current.removed.push(line.slice(1));
    }
  }
  return files;
}

function gitText(cwd: string, args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" });
}
