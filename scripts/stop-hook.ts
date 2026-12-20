#!/usr/bin/env bun

import { execFileSync } from "node:child_process";
import { loadGithubReviewBinding } from "../protocol/github-review";
import { evaluateStopHook } from "../protocol/stop-hook";
import { findWorkspaceRoot } from "../protocol/workspace-fingerprint";

export async function runStopHook(argv: string[], stdinText = ""): Promise<number> {
  try {
    parseHookPayload(stdinText);
    const runPath = argv[0];
    const workspaceRoot = findWorkspaceRoot(process.cwd());
    const localHead = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: workspaceRoot,
      encoding: "utf8",
    }).trim();
    const result = evaluateStopHook(process.cwd(), runPath, {
      githubReview: await loadGithubReviewBinding(workspaceRoot, localHead),
    });
    for (const message of result.messages) {
      console.error(message);
    }
    return result.exitCode;
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 2;
  }
}

function parseHookPayload(stdinText: string): { stop_hook_active?: unknown; run_path?: unknown } | undefined {
  const trimmed = stdinText.trim();
  if (!trimmed) {
    return undefined;
  }
  const parsed: unknown = JSON.parse(trimmed);
  if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
    throw new Error("stop-hook stdin must be a JSON object");
  }
  return parsed as { stop_hook_active?: unknown; run_path?: unknown };
}

if (import.meta.main) {
  const stdinText = process.stdin.isTTY ? "" : await Bun.stdin.text();
  process.exit(await runStopHook(Bun.argv.slice(2), stdinText));
}
