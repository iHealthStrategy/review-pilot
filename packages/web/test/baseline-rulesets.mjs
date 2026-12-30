/**
 * Byte-level comparison of #rulesets against a baseline commit — a MANUAL
 * tool, re-based every round, not a fixed proof of one round's result.
 *
 * Run it by hand:   RP_BASELINE=<sha> node test/baseline-rulesets.mjs
 *
 * What it does: extracts the baseline commit with `git archive`, runs the REAL
 * build in that tree, and drives the SAME probe and the SAME stub routes
 * against both builds. The stub lives in this directory, not in either tree,
 * so both versions see exactly the same responses. Then it compares
 * `#rulesets`'s innerHTML, byte for byte.
 *
 * WHICH STAGES GO IN WHICH LIST IS PART OF EACH ROUND'S WORK. Whoever touches
 * #rulesets re-sorts `compare` and `notEqual` to match what their round meant
 * to change, re-points BASELINE at the commit they started from, and runs it;
 * the output belongs in that round's report. A stage left in `compare` after a
 * round deliberately changed it fails on `assert.equal` and reads exactly like
 * a regression, which is worse than useless.
 *
 * As it stands (bl_9c598491-1f3, the explanation's tail in the two states that
 * render no table; the table below was written against 8c02d8c):
 *
 *   MUST AGREE
 *     admin,     stage 1  — all four loads healthy, data in every section. The
 *                           tail is still the caption, and ALL_INTRO_HEAD +
 *                           ALL_INTRO_READY has to come out byte-identical to
 *                           the single constant on the baseline
 *     admin,     stage 11 — ONLY 我的规则集 500s; 全部用户规则集 loaded fine, so
 *                           its tail is the caption here too. This is the one
 *                           that proves the tier follows this section's own
 *                           allReady and not "some request failed". It sat in
 *                           MUST DIFFER for bl_9e610ae3, whose change really
 *                           did land on 我的规则集; this round does not touch it
 *     non-admin, stage 1  — the admin section is absent either way
 *
 *   MUST DIFFER
 *     admin, stage 13      — THIS round: ?scope=all 500s, so there is no cell
 *                            and there are no 查看规则 / 编辑 buttons for the
 *                            tail to caption. It switches to ALL_INTRO_IDLE,
 *                            which talks about what a ruleset carries and what
 *                            an admin may do with it. The bar and the
 *                            ALL_HEAD_ERR heading are untouched
 *     admin, stage 20      — THIS round: the vacant state takes the same IDLE
 *                            tail — the two states share one version, see the
 *                            round's design 2.4. 还没有任何用户的规则集 and
 *                            「· 0 个规则集」 are untouched
 *
 * The MUST DIFFER half is not decoration: without it the comparisons above
 * would be proving nothing.
 *
 * Whitespace is why this exists at all. Three runs of "newline + N spaces" in
 * the old concatenation were OUTPUT, not source indentation, and this round
 * moved them into escaped string constants (MINE_HEAD, ALL_INTRO_HEAD,
 * ALL_BODY).
 * Miscounting one of those 13 or 17 spaces changes the page and NOTHING in
 * `npm test` notices — this script is the only thing that would.
 *
 * NOT a `*.test.mjs`, on purpose, and that is a judgement rather than an
 * oversight (r_1f58c26c (3)) — unchanged by its promotion to a standing tool:
 *   - it pins a literal commit sha, so it turns red the day that commit is
 *     garbage-collected or the history is rewritten — a resident case that
 *     fails for a reason unrelated to the code is worse than no case;
 *   - it costs two extra trees, two extra builds and two extra Chrome
 *     launches on every `npm test`.
 * The RESIDENT guards for the success path are in `test/dom-rulesets.test.mjs`:
 * "premise: all three ruleset scopes render for an admin, and each is asked
 * once", "a 200 that really is empty still says so, on all three sections" and
 * "a non-admin never sees the admin section". This script is the byte-level
 * confirmation on top of them: those cases read named facts off the page, and
 * a stray space inside MINE_HEAD / ALL_INTRO_HEAD / ALL_BODY / ALL_EMPTY is
 * not one
 * of them.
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

// 刻意没有默认 sha。这个脚本每轮都要重新挑参照,写死一个默认值等于埋一个会过期
// 的快照:过期那天它跑得起来、然后对拍失败,读上去跟一个真回归一模一样
// (r_e1186524)。缺参数就在这里停住,比那种红有用得多。退出码 2 专门留给「你没
// 给参数」,对拍真的对不上走的是另一条路。
const BASELINE = process.env.RP_BASELINE;
if (!BASELINE) {
  console.error("用法: RP_BASELINE=<sha> node test/baseline-rulesets.mjs");
  console.error("没有默认 sha:参照提交每轮都变,写死一个只会过期成假回归。");
  process.exit(2);
}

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
    // s11 rides along with s1: only 我的规则集 fails there, 全部用户规则集 is
    // healthy, so this round must leave it byte-identical. That is the half of
    // the proof the success-path comparison alone cannot give — it shows the
    // new tier is driven by this section's own allReady and does not slide
    // over just because something else on the page went down.
    compare(base, head, ["s1", "s11"], "admin");

    // The reverse assertion, without which the lines above prove nothing.
    // s13 is the failure state of THIS section: the tail stopped captioning a
    // cell and two buttons that are not on screen. Everything else about the
    // stage — the bar, the ALL_HEAD_ERR heading, the missing count — is the
    // same on both sides, so the whole of this difference is the explanation.
    for (const stage of ["s13"]) {
      assert.notEqual(
        norm(head.result[stage].html),
        norm(base.result[stage].html),
        `${stage} is identical to the baseline — the round changed nothing`,
      );
      console.log(
        `admin ${stage}: differs, as intended — the explanation switched tiers ` +
        `(both sides: bars=${base.result[stage].totalBars}/${head.result[stage].totalBars} ` +
        `allTally=${base.result[stage].allTally}/${head.result[stage].allTally} ` +
        `adminList=${base.result[stage].adminList}/${head.result[stage].adminList})`,
      );
    }

    // Stage 20 takes the same new tail, but it is a different state reaching
    // it for a different reason — a real zero rather than a load that failed —
    // so it keeps its own line rather than joining the loop above. The two
    // sharing one version is this round's decision, not an accident, and a
    // single log line covering both would hide which of them was checked.
    assert.notEqual(
      norm(head.result.s20.html),
      norm(base.result.s20.html),
      "s20 is identical to the baseline — the vacant state was not changed",
    );
    console.log(
      `admin s20: differs, as intended — the explanation switched tiers ` +
      `(both sides: adminFilter=${base.result.s20.adminFilter}/${head.result.s20.adminFilter} ` +
      `adminList=${base.result.s20.adminList}/${head.result.s20.adminList} ` +
      `allTally=${base.result.s20.allTally}/${head.result.s20.allTally})`,
    );

    const baseM = await probeOf(chrome, baseWeb, `baseline ${BASELINE} (member)`, MEMBER);
    const headM = await probeOf(chrome, WEB_ROOT, "head (member)", MEMBER);
    compare(baseM, headM, ["s1"], "member");

    console.log("OK: every stage landed on the side of " + BASELINE + " it was meant to");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
