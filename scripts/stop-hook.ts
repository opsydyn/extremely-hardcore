#!/usr/bin/env bun

import { evaluateStopHook } from "../protocol/stop-hook";

const runPath = Bun.argv[2];
const result = evaluateStopHook(process.cwd(), runPath);
for (const message of result.messages) {
  console.error(message);
}
process.exit(result.exitCode);
