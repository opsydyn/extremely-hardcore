#!/usr/bin/env bun

import { evaluateStopHook } from "../protocol/stop-hook";

export async function runStopHook(argv: string[], stdinText = ""): Promise<number> {
  try {
    const payload = parseHookPayload(stdinText);
    if (payload?.stop_hook_active === true) {
      return 0;
    }
    const runPath = argv[0] ?? (typeof payload?.run_path === "string" ? payload.run_path : undefined);
    const result = evaluateStopHook(process.cwd(), runPath);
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
