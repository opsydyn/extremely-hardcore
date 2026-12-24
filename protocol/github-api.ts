import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const CURL_PATH = "/usr/bin/curl";

export function fetchGithubApi(path: string, token?: string): { status: number; body: string } {
  if (!existsSync(CURL_PATH)) {
    throw new Error("GitHub lookup requires /usr/bin/curl");
  }
  if (!path.startsWith("/") || path.includes("\n") || path.includes("\"")) {
    throw new Error("GitHub lookup path is invalid");
  }

  const directory = mkdtempSync(join(tmpdir(), "eh-github-"));
  const bodyPath = join(directory, "body");
  try {
    const config = [
      `url = "https://api.github.com${path}"`,
      `header = "accept: application/vnd.github+json"`,
      `header = "user-agent: extremely-hardcore-eh"`,
      token ? `header = "authorization: Bearer ${escapeCurl(token)}"` : "",
      "silent",
      "show-error",
      `noproxy = "*"`,
      `max-time = "20"`,
    ].filter(Boolean).join("\n");
    const statusText = execFileSync(CURL_PATH, ["-K", "-", "-o", bodyPath, "-w", "%{http_code}"], {
      input: config,
      encoding: "utf8",
      env: { PATH: "/usr/bin:/bin", LANG: "C" },
      stdio: ["pipe", "pipe", "pipe"],
    }).trim();
    const status = Number(statusText);
    if (!Number.isInteger(status)) {
      throw new Error("GitHub lookup returned no status");
    }
    return { status, body: existsSync(bodyPath) ? readFileSync(bodyPath, "utf8") : "" };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

function escapeCurl(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, "\\\"");
}
