/**
 * One-off proof that this round left the #users SUCCESS path byte-identical.
 *
 * Run it by hand:   node test/baseline-users.mjs
 *
 * What it does: extracts the baseline commit with `git archive`, runs the REAL
 * build in that tree, and drives the SAME probe and the SAME stub routes
 * against both builds. Then it compares `#users`'s innerHTML, byte for byte,
 * on the two stages where the two versions are supposed to agree:
 *
 *   stage 1 — a 200 with two users
 *   stage 2 — a 200 that really is an empty list
 *
 * Only those two. Stages 3-9 are failure stages and the baseline swallows them
 * through `load()`'s fallback — disagreeing there is the point of the round.
 *
 * NOT a `*.test.mjs`, on purpose, and this is a judgement rather than an
 * oversight (D2 of the design):
 *   - it pins a literal commit sha, so it turns red the day that commit is
 *     garbage-collected or the history is rewritten — a resident case that
 *     fails for a reason unrelated to the code is worse than no case;
 *   - it costs an extra tree, an extra build and an extra Chrome launch on
 *     every `npm test`.
 * The RESIDENT guards for the success path are in `test/dom-users.test.mjs`:
 * "premise: the user table really renders for an admin" (two rows, two role
 * selects, the placeholder email still hidden) and "a 200 that really is empty
 * still renders the table, not the bar". This script is the one-off
 * byte-level confirmation on top of them; its result belongs in the round's
 * report, and it stays here so anyone can re-run it.
 */
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { findChrome, runProbe } from "./dom-harness.mjs";
import { USERS_PROBE } from "./dom-probes.mjs";
import { USERS_CFG, userRoutes } from "./users-fixture.mjs";

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = dirname(HERE);
const REPO_ROOT = dirname(dirname(WEB_ROOT));

const BASELINE = process.env.RP_BASELINE || "f4f4dc4";

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

async function probeOf(chrome, webDir, label) {
  await execFileP(process.execPath, [join(webDir, "scripts", "build.mjs")]);
  const html = await readFile(join(webDir, "dist", "index.html"), "utf8");
  const r = await runProbe({
    chrome,
    html,
    probe: USERS_PROBE,
    cfg: USERS_CFG,
    routes: userRoutes(),
    hash: "#rp_session=TOKA",
    budget: 20000,
  });
  assert.equal(r.done, true, `${label}: probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], `${label}: unserved routes`);
  return r;
}

async function main() {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome; set CHROME_PATH");

  const tmp = await mkdtemp(join(tmpdir(), "rp_baseline_users_"));
  try {
    // git archive, not git worktree: a worktree needs to write into the main
    // repository's .git, and not every checkout may (m_11dad02f). Not makeTree
    // either — its source root is the working copy by construction.
    const tar = join(tmp, "base.tar");
    await execFileP("sh", ["-c", `git -C '${REPO_ROOT}' archive ${BASELINE} -o '${tar}'`]);
    const baseDir = join(tmp, "base");
    await execFileP("sh", ["-c", `mkdir -p '${baseDir}' && tar -x -f '${tar}' -C '${baseDir}'`]);

    const base = await probeOf(chrome, join(baseDir, "packages", "web"), `baseline ${BASELINE}`);
    const head = await probeOf(chrome, WEB_ROOT, "head");

    for (const stage of ["s1", "s2"]) {
      const a = base.result[stage].html;
      const b = head.result[stage].html;
      console.log(`${stage}: baseline sha256=${sha(a)} head sha256=${sha(b)} len=${a.length}/${b.length}`);
      assert.equal(b, a, `${stage}: #users innerHTML differs from the baseline`);
    }
    // And the round really did change something: the failure stage must NOT
    // agree, or the comparison above would be proving nothing.
    assert.notEqual(
      head.result.s3.html,
      base.result.s3.html,
      "s3 (500) is identical to the baseline — the round changed nothing",
    );
    console.log(`s3: differs, as intended (baseline bar=${base.result.s3.bar}, head bar=${head.result.s3.bar})`);
    console.log("OK: the #users success path is byte-identical to " + BASELINE);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
