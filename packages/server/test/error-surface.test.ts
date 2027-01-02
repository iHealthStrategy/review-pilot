import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";

// Compiled output lives in packages/server/dist/test/, so src/ is two levels up
// (same convention as attestation-action.test.ts's ../../../../verify-attestation).
const SRC = fileURLToPath(new URL("../../src/", import.meta.url));

/** Every *.ts under src/, recursively. */
async function tsFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await tsFiles(p)));
    else if (entry.name.endsWith(".ts")) out.push(p);
  }
  return out;
}

/**
 * Where, in packages/server/src, a downstream exception's message is taken out
 * of a caught error.
 *
 * This assertion does NOT verify that redaction happened. Wrapping a site as
 * `redactErrorText((err as Error).message)` leaves the substring in place and
 * the count unchanged, so it stays green either way. Redaction is verified by
 * the `=== literal` equations in worker / scan-service / scheduler / rest-api
 * tests — not here.
 *
 * What it does guard: anyone who writes a new extraction site, in any file,
 * turns this red and has to classify it as a landing site (persisted state or
 * an HTTP response body -> must be redacted) or a local-log-only site (left
 * alone for now; whether console output is an exfiltration surface at all is
 * still an unverified premise) before changing a number here.
 *
 *   Landing sites, redacted:
 *     worker/worker.ts        x2  check-run log line / job.error + log + outcome
 *     schedule/scan-service   x1  lastScan.branches[].error
 *     schedule/scheduler.ts   x1  (runConfig)  lastResult
 *     schedule/feishu.ts      x1  -> lastResult, via deliverFeishu's one failure exit
 *   Local log / stderr only, not changed here, premise unverified:
 *     schedule/scheduler.ts   x1  (refresh)  tick failure
 *     auth/oidc.ts            x2
 *     action/run-review.ts    x1
 *     index.ts                x2
 *   Closed upstream by an equivalent guard, not changed here:
 *     trigger/trigger-service.ts  x1  outbound passes deliverCallback's single gate
 *     review/callback.ts          x1  the return value is void-ed by both callers
 *   Sources that produce a message (not landing sites), not changed here:
 *     review/external-engine.ts x1, review/agent-sdk-engine.ts x1
 *
 * Absent on purpose: api/rest-api.ts's unclassified-500 branch no longer reads
 * `.message` at all — the response body is a fixed string and the detail goes to
 * console.error as `(err as Error).stack ?? String(err)`. That is why this table
 * lost its rest-api.ts entry in the same commit that changed the branch.
 *
 * Not covered by the pattern: mcp-server.ts's second exception exit, which is
 * written `err instanceof Error ? err.message : String(err)`.
 */
test("packages/server/src: per-file count of downstream-exception message reads", async () => {
  const EXPECTED: Record<string, number> = {
    "action/run-review.ts": 1,
    "auth/oidc.ts": 2,
    "index.ts": 2,
    "review/agent-sdk-engine.ts": 1,
    "review/callback.ts": 1,
    "review/external-engine.ts": 1,
    "schedule/feishu.ts": 1,
    "schedule/scan-service.ts": 1,
    "schedule/scheduler.ts": 2,
    "trigger/trigger-service.ts": 1,
    "worker/worker.ts": 2,
  };
  // Narrower patterns like "err as Error" miss oidc.ts's `(e as Error).message`.
  const PATTERN = "as Error).message";
  // Only src/ is walked, so this file's own copy of PATTERN is never counted.
  const files = await tsFiles(SRC);
  // Guard against pointing SRC at the wrong place and going green on an empty set.
  assert.ok(files.length > 50, `source tree not found (only ${files.length} files)`);

  const counts: Record<string, number> = {};
  for (const file of files) {
    const text = await readFile(file, "utf8");
    // Strip whole-line comments first (callback.ts spells the pattern out in
    // prose) — same convention as the other source-count assertions.
    const hits = text.split("\n").filter((line) => {
      const t = line.trim();
      if (t.startsWith("//") || t.startsWith("*") || t.startsWith("/*")) return false;
      return line.includes(PATTERN);
    }).length;
    if (hits > 0) counts[relative(SRC, file).split(sep).join("/")] = hits;
  }
  // Whole-table compare, not key-by-key: only this turns red when the pattern
  // shows up in a file that isn't listed at all.
  assert.deepEqual(counts, EXPECTED);
});
