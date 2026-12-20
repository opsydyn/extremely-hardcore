import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { recordCanary } from "../../protocol/canary";

export function createGitWorkspace(prefix: string): string {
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

export async function recordPassingCanary(runPath: string): Promise<void> {
  await recordCanary({
    runPath,
    file: "tracked.txt",
    find: "protected work",
    replace: "broken work",
    command: CANARY_CHECK_COMMAND,
  });
}
