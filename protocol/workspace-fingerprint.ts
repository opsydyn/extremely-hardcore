import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";

export function computeWorkspaceFingerprint(startPath: string): string {
  const root = findWorkspaceRoot(startPath);
  const head = gitText(root, ["rev-parse", "HEAD"]);
  const pathspec = [".", ":(exclude).extremely-hardcore/**"];
  const diff = gitBuffer(root, ["diff", "--binary", "HEAD", "--", ...pathspec]);
  const untracked = gitText(root, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
    "--",
    ...pathspec,
  ])
    .split("\0")
    .filter(Boolean)
    .sort();

  const hash = createHash("sha256").update(head).update("\0").update(diff);
  for (const path of untracked) {
    const absolute = join(root, path);
    const stat = lstatSync(absolute);
    hash.update("\0").update(path).update("\0");
    if (stat.isFile()) {
      hash.update(readFileSync(absolute));
    } else {
      hash.update(stat.isDirectory() ? "directory" : "non-file");
    }
  }

  const excludePath = join(root, ".git", "info", "exclude");
  if (existsSync(excludePath) && lstatSync(excludePath).isFile()) {
    hash.update("\0exclude\0").update(readFileSync(excludePath));
  }

  for (const relativePath of ["approvers.pub", join(".github", "approvers.pub")]) {
    const absolute = join(root, relativePath);
    if (existsSync(absolute) && lstatSync(absolute).isFile()) {
      hash.update("\0approver-key\0").update(relativePath).update("\0").update(readFileSync(absolute));
    }
  }

  return hash.digest("hex");
}

export function findWorkspaceRoot(startPath: string): string {
  return gitText(startPath, ["rev-parse", "--show-toplevel"]).trim();
}

export function tryFindWorkspaceRoot(startPath: string): string | undefined {
  try {
    return findWorkspaceRoot(startPath);
  } catch {
    return undefined;
  }
}

const GIT_MAX_BUFFER = 32 * 1024 * 1024;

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
