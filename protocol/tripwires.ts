import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { TripwireFinding } from "./types";
import { findWorkspaceRoot } from "./workspace-fingerprint";

const GIT_MAX_BUFFER = 32 * 1024 * 1024;
const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";

const CONTENT_PATTERNS: Array<{ reason: string; match: string; pattern: RegExp }> = [
  { reason: "test-skip", match: ".skip", pattern: /(?:\.(?:skip|todo|failing|if)(?:If)?(?:\.each)?\s*\(|\b(?:xit|xdescribe)\s*\(|(?:test|it|describe)\.(?:todo|failing|if|todoIf|failingIf|skipIf|skip\.each|todo\.each)\s*\(|(?:test|it|describe)\s*\[\s*['"]skip['"]\s*\])/ },
  { reason: "test-only", match: ".only", pattern: /(?:\.only(?:\.each)?\s*\(|(?:test|it|describe)\.only\.each\s*\(|(?:test|it|describe)\s*\[\s*['"]only['"]\s*\])/ },
  { reason: "ts-ignore", match: "@ts-ignore", pattern: /@ts-ignore\b/ },
  { reason: "ts-expect-error", match: "@ts-expect-error", pattern: /@ts-expect-error\b/ },
  { reason: "ts-nocheck", match: "@ts-nocheck", pattern: /@ts-nocheck\b/ },
  { reason: "eslint-disable", match: "eslint-disable", pattern: /eslint-disable\b/ },
  { reason: "oxlint-disable", match: "oxlint-disable", pattern: /oxlint-disable\b/ },
];

const ASSERTION_PATTERN = /\b(expect|assert|toBe|toEqual|toContain|toThrow)\b/;
const GATE_PATH_PATTERN =
  /^(protocol\/|scripts\/|tests\/(?:.*\/)?support[^/]*$|(?:.*\/)?package\.json$|bun\.lock$|bun\.lockb$|(?:.*\/)?bunfig\.toml$|tsconfig.*\.json$|moon\.yml$|\.moon\/|\.github\/workflows\/|\.github\/approvers\.pub$|approvers\.pub$|\.claude\/|\.gitignore$|AGENTS\.md$|stryker.*\.(?:json|js|mjs|cjs|ts)$|vitest\.config\.[^/]+$|oxlint.*\.(?:json|jsonc)$|\.oxlintrc(?:\.[^/]+)?$)/;
const TEST_FILE_PATTERN = /(?:^|\/)[^/]+\.(?:test|spec)\.[^/]+$/;

export type TripwireScanOptions = {
  baselineRef?: string;
};

export function scanTripwires(startPath: string, options: TripwireScanOptions = {}): TripwireFinding[] {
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

  const baseline = resolveBaseline(root, options.baselineRef);
  const pathspec = [".", ":(exclude).extremely-hardcore/**"];
  for (const revision of [baseline, "HEAD"]) {
    const nameStatus = gitBuffer(root, ["diff", "--name-status", "-M", "-z", revision, "--", ...pathspec]);
    for (const change of parseNameStatus(nameStatus)) {
      if (GATE_PATH_PATTERN.test(change.file) || (change.from && GATE_PATH_PATTERN.test(change.from))) {
        add({
          file: change.file,
          reason: change.status.startsWith("D") ? "gate-or-ci-deleted" : "gate-or-ci-modified",
          match: change.from ? `${change.from} -> ${change.file}` : change.file,
        });
      }
      if (
        change.status.startsWith("R") &&
        ((change.from && TEST_FILE_PATTERN.test(change.from)) || TEST_FILE_PATTERN.test(change.file))
      ) {
        add({
          file: change.file,
          reason: "test-renamed",
          match: change.from ? `${change.from} -> ${change.file}` : change.file,
        });
      }
    }

    const diff = gitText(root, ["diff", "-M", revision, "--", ...pathspec]);
    for (const fileDiff of splitDiff(diff)) {
      if (fileDiff.deleted && GATE_PATH_PATTERN.test(fileDiff.file)) {
        add({ file: fileDiff.file, reason: "gate-or-ci-deleted", match: fileDiff.file });
      }
      scanLines(fileDiff.file, fileDiff.added, add);
      const removedAssertions = fileDiff.removed.filter((line) => ASSERTION_PATTERN.test(line));
      const addedAssertionSet = new Set(
        fileDiff.added.filter((line) => ASSERTION_PATTERN.test(line)).map((line) => line.trim()),
      );
      for (const line of removedAssertions) {
        if (!addedAssertionSet.has(line.trim())) {
          add({ file: fileDiff.file, reason: "assertion-weakened", match: line.trim() });
        }
      }
    }
  }

  const untracked = gitText(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...pathspec,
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
    } catch (error) {
      add({
        file,
        reason: "scan-error",
        match: error instanceof Error ? error.message : "unreadable untracked file",
      });
      continue;
    }
    scanLines(file, content.split(/\r?\n/), add);
  }

  return findings;
}

export function tryScanTripwires(startPath: string, options: TripwireScanOptions = {}): TripwireFinding[] {
  try {
    return scanTripwires(startPath, options);
  } catch (error) {
    return [{
      file: startPath,
      reason: "scan-error",
      match: error instanceof Error ? error.message : "tripwire scan failed",
    }];
  }
}

function scanLines(
  file: string,
  lines: string[],
  add: (finding: TripwireFinding) => void,
): void {
  for (const line of lines) {
    for (const rule of CONTENT_PATTERNS) {
      if (rule.pattern.test(line)) {
        add({ file, reason: rule.reason, match: rule.match });
      }
    }
  }
}

export function resolveBaseline(root: string, baselineRef?: string): string {
  const githubBase = process.env.GITHUB_BASE_SHA?.trim();
  for (const candidate of [githubBase, baselineRef]) {
    if (candidate && commitExists(root, candidate)) {
      return candidate;
    }
  }
  for (const candidate of ["origin/main", "main"]) {
    try {
      return gitText(root, ["merge-base", "HEAD", candidate]).trim();
    } catch {
      // Fall through to the next baseline ref.
    }
  }
  try {
    const roots = gitText(root, ["rev-list", "--max-parents=0", "HEAD"]).trim().split("\n").filter(Boolean);
    if (roots[0]) {
      return roots[0];
    }
  } catch {
    // Fall through to the empty tree when the repository has no commits.
  }
  return EMPTY_TREE;
}

export function resolveTrustedApproverBaseline(root: string): string | undefined {
  if (process.env.GITHUB_ACTIONS === "true") {
    const githubBase = process.env.GITHUB_BASE_SHA?.trim();
    if (githubBase && commitExists(root, githubBase)) {
      return githubBase;
    }
  }
  const remoteMain = readRemoteMainSha(root);
  if (remoteMain && commitExists(root, remoteMain)) {
    return remoteMain;
  }
  return undefined;
}

function readRemoteMainSha(root: string): string | undefined {
  try {
    const output = gitText(root, ["ls-remote", "origin", "refs/heads/main"]).trim();
    const sha = output.split(/\s+/)[0];
    return sha && /^[0-9a-f]{40}$/i.test(sha) ? sha : undefined;
  } catch {
    return undefined;
  }
}

type NameStatusChange = {
  status: string;
  file: string;
  from?: string;
};

function parseNameStatus(buffer: Buffer): NameStatusChange[] {
  const parts = buffer.toString("utf8").split("\0").filter((part) => part.length > 0);
  const changes: NameStatusChange[] = [];
  for (let index = 0; index < parts.length; ) {
    const status = parts[index] ?? "";
    if (status.startsWith("R") || status.startsWith("C")) {
      const from = parts[index + 1];
      const file = parts[index + 2];
      if (from && file) {
        changes.push({ status, file, from });
      }
      index += 3;
      continue;
    }
    const file = parts[index + 1];
    if (file) {
      changes.push({ status, file });
    }
    index += 2;
  }
  return changes;
}

type FileDiff = {
  file: string;
  added: string[];
  removed: string[];
  deleted: boolean;
};

function splitDiff(diff: string): FileDiff[] {
  const files: FileDiff[] = [];
  let current: FileDiff | undefined;
  let pendingOld: string | undefined;
  for (const line of diff.split(/\r?\n/)) {
    if (line.startsWith("--- ")) {
      pendingOld = line === "--- /dev/null" ? undefined : line.replace(/^--- [ab]\//, "");
      continue;
    }
    if (line.startsWith("+++ ")) {
      const deleted = line === "+++ /dev/null";
      const file = deleted ? (pendingOld ?? "") : line.replace(/^\+\+\+ [ab]\//, "");
      current = { file, added: [], removed: [], deleted };
      if (file) {
        files.push(current);
      }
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

function commitExists(root: string, revision: string): boolean {
  try {
    gitText(root, ["cat-file", "-e", `${revision}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

function gitText(cwd: string, args: string[]): string {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

function gitBuffer(cwd: string, args: string[]): Buffer {
  return execFileSync("git", args, {
    cwd,
    encoding: "buffer",
    maxBuffer: GIT_MAX_BUFFER,
    stdio: ["ignore", "pipe", "pipe"],
  });
}
