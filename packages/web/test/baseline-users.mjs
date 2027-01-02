/**
 * Byte-level comparison of #users against a baseline commit — a MANUAL tool,
 * re-based every round, not a fixed proof of one round's result.
 *
 * Run it by hand:   RP_BASELINE=<sha> node test/baseline-users.mjs
 *
 * What it does: extracts the baseline commit with `git archive`, runs the REAL
 * build in that tree, and drives the SAME probe and the SAME stub routes
 * against both builds. Then it compares `#users`'s innerHTML, byte for byte,
 * stage by stage.
 *
 * WHICH STAGES GO IN WHICH LIST IS PART OF EACH ROUND'S WORK. Whoever touches
 * #users re-sorts the lists to match what their round meant to change,
 * re-points BASELINE at the commit they started from, and runs it; the output
 * belongs in that round's report. A stage left on the agree side after a round
 * deliberately changed it reads exactly like a regression, which is worse than
 * useless.
 *
 * It runs the stages TWICE, under two values of rolesManagedExternally. That
 * is not belt-and-braces: the flag is read once, at boot, from /api/auth/me,
 * and the harness default is false — under which the authentik note is not
 * rendered at all, so a round that only changes the note's wording is
 * invisible in that configuration. Both halves have to be stated.
 *
 * As it stands (bl_a49d0bc6-ab2, the note's first sentence on the failure
 * state; the table below was written against 8c02d8c):
 *
 *   rolesManagedExternally: false — no note in either version
 *     MUST AGREE  stage 1 / 2 / 3 — this round does not touch this shape at
 *                 all, failure stage included
 *
 *   rolesManagedExternally: true — the note is rendered
 *     MUST AGREE  stage 1 — a 200 with two users; the note is NOTE_HEAD_OK and
 *                 has to come out byte-identical to the single literal on the
 *                 baseline
 *     MUST AGREE  stage 2 — a 200 that really is an empty list. Still a success
 *                 (the table renders with an empty tbody), so still the OK tier
 *     MUST DIFFER stage 3 — THIS round: the bar replaced the table, so
 *                 「此处只读」 has no column to point at and the first sentence
 *                 switches to NOTE_HEAD_ERR. The second sentence, the note's
 *                 position above the bar, and the bar itself are untouched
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
 * selects, the placeholder email still hidden), "a 200 that really is empty
 * still renders the table, not the bar", and "with IdP-managed roles the note
 * survives the failure, above the bar", which compares the healthy note whole.
 * This script is the byte-level confirmation on top of them: those cases read
 * named facts off the page, and a stray space inside the note is not one.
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

// 刻意没有默认 sha。这个脚本每轮都要重新挑参照,写死一个默认值等于埋一个会过期
// 的快照:过期那天它跑得起来、然后对拍失败,读上去跟一个真回归一模一样
// (r_e1186524)。缺参数就在这里停住,比那种红有用得多。退出码 2 专门留给「你没
// 给参数」,对拍真的对不上走的是另一条路。
const BASELINE = process.env.RP_BASELINE;
if (!BASELINE) {
  console.error("用法: RP_BASELINE=<sha> node test/baseline-users.mjs");
  console.error("没有默认 sha:参照提交每轮都变,写死一个只会过期成假回归。");
  process.exit(2);
}

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

// The IdP-managed shape. rolesManagedExt is set ONCE, at boot, from
// /api/auth/me, so it needs its own pair of runs rather than a stage.
const IDP = {
  "/api/auth/me": () => ({
    user: { id: "u_probe", handle: "probe-admin", name: "Probe Admin", role: "admin" },
    rolesManagedExternally: true,
  }),
};

async function probeOf(chrome, webDir, label, extraRoutes) {
  await execFileP(process.execPath, [join(webDir, "scripts", "build.mjs")]);
  const html = await readFile(join(webDir, "dist", "index.html"), "utf8");
  const r = await runProbe({
    chrome,
    html,
    probe: USERS_PROBE,
    cfg: USERS_CFG,
    routes: { ...userRoutes(), ...(extraRoutes || {}) },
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

    const baseWeb = join(baseDir, "packages", "web");

    const agree = (base, head, stages, what) => {
      for (const stage of stages) {
        const a = base.result[stage].html;
        const b = head.result[stage].html;
        console.log(
          `${what} ${stage}: baseline sha256=${sha(a)} head sha256=${sha(b)} len=${a.length}/${b.length}`,
        );
        assert.equal(b, a, `${what} ${stage}: #users innerHTML differs from the baseline`);
      }
    };

    // Half one: the harness default, rolesManagedExternally false. No note in
    // either version, so this round must leave every stage alone — the failure
    // stage included. That is a real assertion, not filler: it is what says
    // the new tier hangs off the note and did not leak into the bar.
    const base = await probeOf(chrome, baseWeb, `baseline ${BASELINE}`);
    const head = await probeOf(chrome, WEB_ROOT, "head");
    agree(base, head, ["s1", "s2", "s3"], "no-idp");

    // Half two: the IdP-managed shape, where the note is actually rendered.
    const baseI = await probeOf(chrome, baseWeb, `baseline ${BASELINE} (idp)`, IDP);
    const headI = await probeOf(chrome, WEB_ROOT, "head (idp)", IDP);
    agree(baseI, headI, ["s1", "s2"], "idp");

    // And the round really did change something: the failure stage must NOT
    // agree, or the comparisons above would be proving nothing. Everything
    // else on that stage — the bar, its wording, the note sitting above it —
    // is the same on both sides, so the whole of this difference is the
    // note's first sentence.
    assert.notEqual(
      headI.result.s3.html,
      baseI.result.s3.html,
      "idp s3 (500) is identical to the baseline — the round changed nothing",
    );
    console.log(
      `idp s3: differs, as intended — the note's first sentence switched tiers ` +
      `(both sides: note=${baseI.result.s3.note}/${headI.result.s3.note} ` +
      `noteFirst=${baseI.result.s3.noteFirst}/${headI.result.s3.noteFirst} ` +
      `bar=${baseI.result.s3.bar}/${headI.result.s3.bar} ` +
      `table=${baseI.result.s3.table}/${headI.result.s3.table})`,
    );
    console.log("OK: every stage landed on the side of " + BASELINE + " it was meant to");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
