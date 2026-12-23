import { execFileSync } from "node:child_process";

export type TrustedApproverKeySnapshot = {
  keys: string[];
  files: Record<string, string>;
};

const KEY_PATHS = ["approvers.pub", ".github/approvers.pub"];

let testSnapshot: TrustedApproverKeySnapshot | undefined;

export function setTrustedApproverKeySnapshot(snapshot: TrustedApproverKeySnapshot | undefined): void {
  testSnapshot = snapshot;
}

export function loadTrustedApproverKeySnapshot(workspaceRoot: string): TrustedApproverKeySnapshot | undefined {
  if (testSnapshot) {
    return testSnapshot;
  }
  const repository = githubRepositoryFromOrigin(workspaceRoot);
  if (!repository) {
    return undefined;
  }
  try {
    const metadata = fetchGithubJson(`/repos/${repository.owner}/${repository.repo}`) as { default_branch?: string };
    const ref = metadata.default_branch;
    if (!ref) {
      return undefined;
    }
    const files: Record<string, string> = {};
    const keys: string[] = [];
    for (const path of KEY_PATHS) {
      const content = fetchGithubFile(repository.owner, repository.repo, path, ref);
      if (content !== undefined) {
        files[path] = content;
        keys.push(content);
      }
    }
    return { keys, files };
  } catch {
    return undefined;
  }
}

function githubRepositoryFromOrigin(workspaceRoot: string): { owner: string; repo: string } | undefined {
  if (hasUrlRewrite(workspaceRoot)) {
    return undefined;
  }
  let url = "";
  try {
    url = execFileSync("git", ["config", "--local", "--get", "remote.origin.url"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    return undefined;
  }
  const match = url.match(/github\.com[:/]([^/]+)\/([^/.]+?)(?:\.git)?$/i);
  if (!match?.[1] || !match[2]) {
    return undefined;
  }
  return { owner: match[1], repo: match[2] };
}

function hasUrlRewrite(workspaceRoot: string): boolean {
  try {
    const output = execFileSync("git", ["config", "--show-scope", "--get-regexp", "^url\\..*\\.(insteadof|pushinsteadof)$"], {
      cwd: workspaceRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    return output.trim().length > 0;
  } catch {
    return false;
  }
}

function fetchGithubFile(owner: string, repo: string, path: string, ref: string): string | undefined {
  try {
    const payload = fetchGithubJson(`/repos/${owner}/${repo}/contents/${path}?ref=${encodeURIComponent(ref)}`) as {
      content?: string;
      encoding?: string;
    };
    if (!payload.content || payload.encoding !== "base64") {
      return undefined;
    }
    return Buffer.from(payload.content.replace(/\n/g, ""), "base64").toString("utf8");
  } catch {
    return undefined;
  }
}

function fetchGithubJson(path: string): unknown {
  const token = process.env.GITHUB_TOKEN?.trim();
  const headers = token
    ? `{ accept: "application/vnd.github+json", "user-agent": "extremely-hardcore-eh", authorization: "Bearer " + process.env.GITHUB_TOKEN }`
    : `{ accept: "application/vnd.github+json", "user-agent": "extremely-hardcore-eh" }`;
  const script = `const response = await fetch(${JSON.stringify(`https://api.github.com${path}`)}, { headers: ${headers} }); if (!response.ok) process.exit(2); process.stdout.write(await response.text());`;
  const result = Bun.spawnSync(["bun", "-e", script], {
    stdout: "pipe",
    stderr: "pipe",
    env: process.env,
  });
  if (result.exitCode !== 0) {
    throw new Error("GitHub approver key lookup failed");
  }
  return JSON.parse(result.stdout.toString());
}
