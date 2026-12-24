import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readCanaries } from "./canary";
import { effectiveRisk } from "./gate";
import { SCHEMA_VERSION } from "./schema-version";
import { tryScanTripwires } from "./tripwires";
import type { EvidenceBundle, EvidenceRecord } from "./types";
import { readEvidence, readRun } from "./validate-run";

export function writeEvidenceBundle(
  runPath: string,
  workspaceFingerprint: string,
  workspaceRoot: string,
): EvidenceBundle {
  const run = readRun(runPath);
  const tripwires = tryScanTripwires(workspaceRoot, { baselineRef: run.baselineRef });
  const verdicts = run.acceptanceCriteria.flatMap((criterion) =>
    criterion.evidenceIds.flatMap((evidenceId) => {
      try {
        const evidence = readEvidence(runPath, evidenceId) as EvidenceRecord;
        return evidence.verdict ? [{ evidenceId, verdict: evidence.verdict }] : [];
      } catch {
        return [];
      }
    }),
  );
  const canaryId = readCanaries(runPath).at(-1)?.canaryId;
  const bundle: EvidenceBundle = {
    schemaVersion: SCHEMA_VERSION,
    workspaceFingerprint,
    declaredRisk: run.risk,
    effectiveRisk: effectiveRisk(run.risk, tripwires),
    tripwires,
    verdicts,
    ...(canaryId ? { canaryId } : {}),
  };
  mkdirSync(runPath, { recursive: true });
  writeFileSync(join(runPath, "bundle.json"), `${JSON.stringify(bundle, null, 2)}\n`);
  return bundle;
}
