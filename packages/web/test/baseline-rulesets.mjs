/**
 * One-off proof that this round left the #rulesets SUCCESS path byte-identical.
 *
 * Run it by hand:   node test/baseline-rulesets.mjs
 *
 * What it does: extracts the baseline commit with `git archive`, runs the REAL
 * build in that tree, and drives the SAME probe and the SAME stub routes
 * against both builds. The stub lives in this directory, not in either tree,
 * so both versions see exactly the same responses. Then it compares
 * `#rulesets`'s innerHTML, byte for byte, where the two versions must agree:
 *
 *   admin,     stage 1  — all four loads healthy
 *   admin,     stage 20 — the three scopes answer a 200 that really IS empty
 *                         (还没有规则集 / 社区暂无公开规则集 / 0 个规则集 are
 *                         all TRUE here, and this round does not touch them)
 *   non-admin, stage 1  — the admin section is absent either way
 *
 * Only those. The failure stages are the point of the round and the baseline
 * swallows them through `load()`'s fallback, so they must NOT agree —
 * asserted below, or the comparisons above would be proving nothing.
 *
 * Whitespace is why this exists at all. Three runs of "newline + N spaces" in
 * the old concatenation were OUTPUT, not source indentation, and this round
 * moved them into escaped string constants (MINE_HEAD, ALL_INTRO, ALL_BODY).
 * Miscounting one of those 13 or 17 spaces changes the page and NOTHING in
 * `npm test` notices — this script is the only thing that would.
 *
 * NOT a `*.test.mjs`, on purpose, and that is a judgement rather than an
 * oversight (r_1f58c26c (3)):
 *   - it pins a literal commit sha, so it turns red the day that commit is
 *     garbage-collected or the history is rewritten — a resident case that
 *     fails for a reason unrelated to the code is worse than no case;
 *   - it costs two extra trees, two extra builds and two extra Chrome
 *     launches on every `npm test`.
 * The RESIDENT guards for the success path are in `test/dom-rulesets.test.mjs`:
 * "premise: all three ruleset scopes render for an admin, and each is asked
 * once", "a 200 that really is empty still says so, on all three sections" and
 * "a non-admin never sees the admin section". This script is the one-off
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
import { RULESETS_SECTIONS_PROBE } from "./dom-probes.mjs";
import { RULESETS_CFG, rulesetRoutes } from "./rulesets-fixture.mjs";

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = dirname(HERE);
const REPO_ROOT = dirname(dirname(WEB_ROOT));

const BASELINE = process.env.RP_BASELINE || "f4c718c";

const MEMBER = {
  "/api/auth/me": () => ({
    user: { id: "u_probe", handle: "probe-member", name: "Probe Member", role: "member" },
    rolesManagedExternally: false,
  }),
};

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

/**
 * The ONE thing normalised away: the stub server's ephemeral port.
 *
 * #rulesets' install card bakes `location.origin` into every command it shows,
 * and each run gets a fresh port — so the two trees differ in exactly those
 * digits and in nothing else. Narrow on purpose: it rewrites only
 * http://127.0.0.1:<digits>, so a change to any other part of a command still
 * shows up. (test/baseline-usage.mjs needs no such thing; #usage prints no
 * URLs.)
 */
const norm = (s) => s.replace(/http:\/\/127\.0\.0\.1:\d+/g, "http://127.0.0.1:PORT");

async function probeOf(chrome, webDir, label, extraRoutes) {
  await execFileP(process.execPath, [join(webDir, "scripts", "build.mjs")]);
  const html = await readFile(join(webDir, "dist", "index.html"), "utf8");
  const r = await runProbe({
    chrome,
    html,
    probe: RULESETS_SECTIONS_PROBE,
    cfg: RULESETS_CFG,
    routes: { ...rulesetRoutes(), ...(extraRoutes || {}) },
    hash: "#rp_session=TOKA",
    // On the BASELINE the three retry rounds find no button and spend their
    // bounded 2s waits timing out, so this needs more headroom than the
    // resident run does.
    budget: 44000,
  });
  assert.equal(r.done, true, `${label}: probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], `${label}: unserved routes`);
  return r;
}

function compare(base, head, stages, what) {
  for (const stage of stages) {
    const a = norm(base.result[stage].html);
    const b = norm(head.result[stage].html);
    console.log(
      `${what} ${stage}: baseline sha256=${sha(a)} head sha256=${sha(b)} len=${a.length}/${b.length}`,
    );
    assert.equal(b, a, `${what} ${stage}: #rulesets innerHTML differs from the baseline`);
  }
}

async function main() {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome; set CHROME_PATH");

  const tmp = await mkdtemp(join(tmpdir(), "rp_baseline_rulesets_"));
  try {
    // git archive, not git worktree: a worktree needs to write into the main
    // repository's .git, and not every checkout may (m_11dad02f). Not makeTree
    // either — its source root is the working copy by construction.
    const tar = join(tmp, "base.tar");
    await execFileP("sh", ["-c", `git -C '${REPO_ROOT}' archive ${BASELINE} -o '${tar}'`]);
    const baseDir = join(tmp, "base");
    await execFileP("sh", ["-c", `mkdir -p '${baseDir}' && tar -x -f '${tar}' -C '${baseDir}'`]);
    const baseWeb = join(baseDir, "packages", "web");

    const base = await probeOf(chrome, baseWeb, `baseline ${BASELINE}`);
    const head = await probeOf(chrome, WEB_ROOT, "head");
    compare(base, head, ["s1", "s20"], "admin");

    // The reverse assertion, without which the two lines above prove nothing:
    // on a failure the baseline swallowed the error and printed the empty
    // state, and that is exactly what this round changed.
    for (const stage of ["s11", "s13"]) {
      assert.notEqual(
        norm(head.result[stage].html),
        norm(base.result[stage].html),
        `${stage} is identical to the baseline — the round changed nothing`,
      );
      console.log(
        `admin ${stage}: differs, as intended (baseline bars=${base.result[stage].totalBars} ` +
        `mineLie=${base.result[stage].mineLie} allTally=${base.result[stage].allTally}, ` +
        `head bars=${head.result[stage].totalBars} mineLie=${head.result[stage].mineLie} ` +
        `allTally=${head.result[stage].allTally})`,
      );
    }

    const baseM = await probeOf(chrome, baseWeb, `baseline ${BASELINE} (member)`, MEMBER);
    const headM = await probeOf(chrome, WEB_ROOT, "head (member)", MEMBER);
    compare(baseM, headM, ["s1"], "member");

    console.log("OK: the #rulesets success path is byte-identical to " + BASELINE);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
