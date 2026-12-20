import { describe, expect, test } from "bun:test";
import { parseStructuredVerdict } from "../../protocol/verdicts";

describe("parseStructuredVerdict", () => {
  test("parses ratstack verify JSON conformance counts", () => {
    const verdict = parseStructuredVerdict({
      executable: "ratstack",
      args: ["verify", "--json"],
      exitCode: 0,
      output: JSON.stringify({
        schemaVersion: 1,
        vectors: { authority: 858, verdict: 112, total: 970, passed: true },
        passed: true,
      }),
    });

    expect(verdict).toEqual({
      kind: "ratstack",
      ok: true,
      passed: 970,
      failed: 0,
      total: 970,
    });
  });

  test("fails ratstack verify when the scorecard reports failure", () => {
    const verdict = parseStructuredVerdict({
      executable: "ratstack",
      args: ["verify"],
      exitCode: 1,
      output: "ratstack 0.0.0 — FAIL\nL1 authority (858) and L3 verdicts (112) — failed\n",
    });

    expect(verdict?.kind).toBe("ratstack");
    expect(verdict?.ok).toBe(false);
    expect(verdict?.failed).toBeGreaterThan(0);
  });

  test("parses ratstack text pass counts", () => {
    const verdict = parseStructuredVerdict({
      executable: "bun",
      args: ["ratstack", "verify"],
      exitCode: 0,
      output: "L1 authority (858) and L3 verdicts (112) — 970/970 passed\n",
    });

    expect(verdict).toMatchObject({ kind: "ratstack", ok: true, passed: 970, failed: 0, total: 970 });
  });

  test("parses spock prove obligation counts", () => {
    const verdict = parseStructuredVerdict({
      executable: "spock",
      args: ["prove", "spec/DeliveryReplay.spock", "--json"],
      exitCode: 0,
      output: JSON.stringify({
        version: 1,
        outcome: { kind: "proved" },
        obligations: 5,
        proved: 5,
        failed: 0,
        unknown: 0,
        unchecked: [],
      }),
    });

    expect(verdict).toEqual({
      kind: "spock",
      ok: true,
      proved: 5,
      failed: 0,
      unknown: 0,
      obligations: 5,
    });
  });

  test("fails spock prove when obligations fail even if the log is JSONL", () => {
    const verdict = parseStructuredVerdict({
      executable: "spock",
      args: ["prove", "--json"],
      exitCode: 12,
      output: `${JSON.stringify({
        version: 1,
        outcome: { kind: "failed" },
        obligations: 5,
        proved: 3,
        failed: 2,
        unknown: 0,
        unchecked: [],
      })}\n`,
    });

    expect(verdict).toMatchObject({ kind: "spock", ok: false, proved: 3, failed: 2, obligations: 5 });
  });

  test("parses moon task results from JSON and text summaries", () => {
    const jsonVerdict = parseStructuredVerdict({
      executable: "moon",
      args: ["run", ":test"],
      exitCode: 0,
      output: JSON.stringify({
        tasks: [
          { target: "app:test", status: "passed" },
          { target: "app:lint", status: "passed" },
        ],
      }),
    });
    expect(jsonVerdict).toMatchObject({ kind: "moon", ok: true, passed: 2, failed: 0 });

    const textVerdict = parseStructuredVerdict({
      executable: "moon",
      args: ["check", "--all"],
      exitCode: 1,
      output: "✓ app:lint\n✗ app:test failed\nTasks: 1 completed, 1 failed\n",
    });
    expect(textVerdict).toMatchObject({ kind: "moon", ok: false, passed: 1, failed: 1 });
  });

  test("parses checkGuardMutations and Stryker killed versus survived counts", () => {
    const mutation = parseStructuredVerdict({
      executable: "bun",
      args: ["scripts/check-guards.ts"],
      exitCode: 0,
      kind: "mutation",
      output: JSON.stringify({
        total: 3,
        killed: 3,
        survived: 0,
        results: [],
      }),
    });
    expect(mutation).toMatchObject({ kind: "mutation", ok: true, killed: 3, survived: 0, total: 3 });

    const stryker = parseStructuredVerdict({
      executable: "stryker",
      args: ["run"],
      exitCode: 1,
      output: "Mutation score: 50%\n2 killed, 2 survived\n",
    });
    expect(stryker).toMatchObject({ kind: "mutation", ok: false, killed: 2, survived: 2 });
  });

  test("returns undefined for ordinary commands", () => {
    expect(
      parseStructuredVerdict({
        executable: "bun",
        args: ["test"],
        exitCode: 0,
        output: "2 pass\n",
      }),
    ).toBeUndefined();
    expect(
      parseStructuredVerdict({
        executable: "bun",
        args: ["test"],
        exitCode: 0,
        output: JSON.stringify({ total: 2, killed: 2, survived: 0 }),
      }),
    ).toBeUndefined();
  });

  test("fails closed when a recognised tool emits an unreadable report", () => {
    const verdict = parseStructuredVerdict({
      executable: "spock",
      args: ["prove"],
      exitCode: 0,
      output: "not a report",
    });
    expect(verdict).toMatchObject({ kind: "spock", ok: false });
  });
});
