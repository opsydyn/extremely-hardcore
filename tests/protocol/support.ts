import { execFileSync } from "node:child_process";
import { generateKeyPairSync, sign, type KeyObject } from "node:crypto";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canonicalApprovalPayload, recordApproval } from "../../protocol/approvals";
import { setTrustedApproverKeySnapshot } from "../../protocol/github-approver-keys";
import { readFileSync } from "node:fs";
import { recordCanary } from "../../protocol/canary";
import type { ApprovalDecision } from "../../protocol/types";

export function createGitWorkspace(prefix: string): string {
  clearTrustedTestKeys();
  const root = mkdtempSync(join(tmpdir(), prefix));
  execFileSync("git", ["init", "-q"], { cwd: root });
  execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: root });
  execFileSync("git", ["config", "user.name", "Test User"], { cwd: root });
  execFileSync("git", ["config", "commit.gpgsign", "false"], { cwd: root });
  execFileSync("git", ["config", "core.fsmonitor", "false"], { cwd: root });
  writeFileSync(join(root, "tracked.txt"), "protected work\n");
  execFileSync("git", ["add", "tracked.txt"], { cwd: root });
  execFileSync("git", ["commit", "-qm", "initial"], { cwd: root });
  return root;
}

export const CANARY_CHECK_COMMAND = [
  "bun",
  "-e",
  "const text = await Bun.file('tracked.txt').text(); process.exit(text.includes('protected work') ? 0 : 1)",
];

export type TestApprover = {
  publicPem: string;
  privateKey: KeyObject;
};

export function installTestApprover(root: string, relativePath = "approvers.pub"): TestApprover {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const publicPem = publicKey.export({ type: "spki", format: "pem" }).toString();
  writeFileSync(join(root, relativePath), publicPem);
  return { publicPem, privateKey };
}

export function commitTestApprover(root: string, relativePath = "approvers.pub"): void {
  execFileSync("git", ["add", relativePath], { cwd: root });
  execFileSync("git", ["commit", "-qm", "baseline approver key"], { cwd: root });
  execFileSync("git", ["branch", "-M", "main"], { cwd: root });
  publishOriginMain(root);
}

export function publishOriginMain(root: string): void {
  const remotes = execFileSync("git", ["remote"], { cwd: root, encoding: "utf8" }).trim();
  if (!remotes.split("\n").includes("origin")) {
    const remote = mkdtempSync(join(tmpdir(), "eh-origin-"));
    execFileSync("git", ["init", "-q", "--bare"], { cwd: remote });
    execFileSync("git", ["remote", "add", "origin", remote], { cwd: root });
  }
  execFileSync("git", ["push", "-q", "origin", "main"], { cwd: root });
  execFileSync("git", ["fetch", "-q", "origin"], { cwd: root });
  freezeTrustedTestKeys(root);
}

export function freezeTrustedTestKeys(root: string): void {
  const files: Record<string, string> = {};
  const keys: string[] = [];
  for (const relativePath of ["approvers.pub", ".github/approvers.pub"]) {
    const absolute = join(root, relativePath);
    try {
      const content = readFileSync(absolute, "utf8");
      files[relativePath] = content;
      keys.push(content);
    } catch {
      // The trusted snapshot only includes key files that exist at freeze time.
    }
  }
  setTrustedApproverKeySnapshot({ keys, files });
}

export function clearTrustedTestKeys(): void {
  setTrustedApproverKeySnapshot(undefined);
}

export function recordSignedTestApproval(
  runPath: string,
  approverKeys: TestApprover,
  options: {
    approver: string;
    decision: ApprovalDecision;
    workspaceFingerprint: string;
    reason: string;
  },
): void {
  const timestamp = new Date().toISOString();
  const payload = canonicalApprovalPayload(runPath, {
    approver: options.approver,
    decision: options.decision,
    timestamp,
    workspaceFingerprint: options.workspaceFingerprint,
  });
  recordApproval(runPath, {
    ...options,
    gate: "complete",
    timestamp,
    signature: sign(null, Buffer.from(payload), approverKeys.privateKey).toString("base64"),
  });
}

export async function recordPassingCanary(runPath: string): Promise<void> {
  await recordCanary({
    runPath,
    file: "tracked.txt",
    find: "protected work",
    replace: "broken work",
    command: CANARY_CHECK_COMMAND,
  });
}
