/**
 * Runtime DOM judgements for the 项目必选规则 section's error state.
 *
 * bl_86c3ac29-31e. `loadProjectRules` used to be `load("/api/project-rules",
 * { rulesets: [] })`, and `load()` hands its fallback back on ANY failure. A
 * 500 therefore rendered "还没有项目必选规则" — a positive claim that nobody
 * on this project is bound by a mandatory rule, on the one section whose
 * subject is rules everybody is held to. Nothing short of a real render can
 * tell that apart from a project that genuinely has none, which is why these
 * judgements live here and not in a source assertion.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { RULESETS_401_PROBE, RULESETS_PROBE, RULESETS_SECTIONS_PROBE } from "./dom-probes.mjs";
import { C4XX, NOT_JSON, RULESETS_CFG, rulesetRoutes } from "./rulesets-fixture.mjs";

// The wording is asserted whole, not by `includes`: the subject comes from the
// closed table and the tail from its autoRetry flag, and "稍后自动重试" here
// would be a promise of a retry that never comes — #rulesets is not polled.
const BAR_5XX = "项目必选规则加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_NOT_JSON = "项目必选规则加载失败:服务返回格式异常,点「重试」重新加载";
const BAR_PREFIX = "项目必选规则加载失败:";

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runScenario(chrome, tag, mutation) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  return runProbe({
    chrome,
    html,
    probe: RULESETS_PROBE,
    cfg: RULESETS_CFG,
    routes: rulesetRoutes(),
    hash: "#rp_session=TOKA",
    // Eight stages behind one boot, plus the page's own polling. The default
    // 8000 is sized for a single render.
    budget: 20000,
  });
}

let rulesetsRun = null;
const getRun = (chrome) => (rulesetsRun ??= runScenario(chrome, "rulesets", null));

/** done + no stub holes + this stage did not throw. Every case opens with it. */
function stageOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  const s = r.result[key];
  assert.equal(s.error, undefined, `${key} threw in the browser: ${s.error}`);
  assert.equal(s.found, true, `${key} did not report`);
  // The probe records a throwing render rather than raising it, so that a
  // mutated page can still be read. Nothing healthy may throw.
  assert.equal(s.renderThrew, undefined, `${key}: renderRulesets threw: ${s.renderThrew}`);
  return s;
}

/**
 * The premise every other case rests on: the branch under judgement is
 * REACHED, and the things later cases expect to DISAPPEAR are here to begin
 * with. Without it, "no demote button appeared" could just mean "nothing
 * rendered".
 */
test("premise: the project-rules section really renders for an admin", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  assert.equal(s.pr, true, "the fixture's rule is on screen");
  assert.equal(s.bar, false, "a healthy load paints no bar");
  assert.equal(s.emptyLie, false, "and does not claim there are none");
  assert.ok(s.demote >= 1, "an admin really does get the 移出 button here");
  assert.equal(s.card, true, "and the install card renders");
  assert.equal(s.tally, true, "the count is there when there is data to count");
});

test("a 500 paints the bar instead of claiming the project has no mandatory rules", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  assert.equal(s.bar, true, "the section says it failed");
  assert.equal(s.barText, BAR_5XX);
  assert.equal(s.retry, true);
  assert.equal(s.barAria, "polite");
  // The whole point of the round.
  assert.equal(s.emptyLie, false, "a failed load must never say 还没有项目必选规则");
  // An action on data we do not have. The 移出 button carries a project and a
  // title read off the list that failed to load, so in the failure state there
  // is nothing for it to act on; s1 above proves it would otherwise be here.
  assert.equal(s.demote, 0, "no operations entry point over absent data");
});

test("the bar covers that one section and nothing else under #rulesets", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // r_81b26342: one bar per DATA SOURCE, not per container. These three come
  // from their own requests and go on working.
  assert.equal(s.card, true, "the install card is from /api/auth/skill-token");
  assert.equal(s.mine, true, "我的规则集 is from /api/rulesets");
  assert.equal(s.pub, true, "社区规则集 is from /api/rulesets?scope=public");
  assert.ok(s.h3.some((h) => h.indexOf("我的规则集") >= 0), s.h3.join(" | "));
  assert.ok(s.h3.some((h) => h.indexOf("社区规则集") >= 0), s.h3.join(" | "));
});

test("the failure state keeps the explanation and drops the invented count", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // Case (1) of r_81b26342: every sentence in the paragraph is about the
  // institution itself and all of it is still true with the list missing.
  assert.equal(s.intro, true, "the 管理员从个人规则中…提升 paragraph stays");
  assert.ok(
    s.h3.some((h) => h.indexOf("项目必选规则") === 0),
    `the heading stays: ${s.h3.join(" | ")}`,
  );
  // "N 个项目" is the one thing in there that would be made up.
  assert.equal(s.tally, false, "a count with no data behind it is not rendered");
});

test("a 200 that really is empty still says so", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // The negative half of the round: the empty state is not what got removed,
  // only its use as a stand-in for a failure.
  assert.equal(s.emptyLie, true, "a genuine empty list still says 还没有项目必选规则");
  assert.equal(s.bar, false, "and paints no bar");
  assert.equal(s.tally, true, "0 个项目 is a real count");
});

test("a 4xx shows the server's own wording as text, never as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  assert.equal(s.probeEls, 0, "the server's wording must not become an element");
  assert.ok(s.barText.includes(C4XX), `it is there, as plain text: ${s.barText}`);
  assert.ok(s.barText.startsWith(BAR_PREFIX), s.barText);
});

test("a 2xx that is not JSON blames the format, and does not quote the body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5");

  assert.equal(s.barText, BAR_NOT_JSON);
  assert.ok(
    !s.barText.includes(NOT_JSON.slice(0, 9)),
    `the response body reached the screen: ${s.barText}`,
  );
});

test("the retry button really re-issues the request and brings the list back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.before.bar, true, "premise: it started from the failure state");
  assert.equal(s.before.pr, false);
  assert.equal(s.timedOut, undefined, "the retry never landed");
  assert.ok(s.calls >= 1, "the click really went back to /api/project-rules");
  assert.equal(s.after.bar, false, "the bar is gone");
  assert.equal(s.after.pr, true, "and the real list is back");
  assert.equal(s.after.emptyLie, false);
  // Nothing polls #rulesets — renderRulesets runs on showView("rulesets"), on
  // a delete, a fork and a demote — so the click is the only thing that can
  // have turned one into the other.
});

test("a 401 leaves the login gate to it and paints no bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s8");

  // Why the stage before this one must leave #rulesets in a NON-error state:
  // on 401 renderRulesets returns without rewriting #rulesets at all, so
  // whatever the previous stage left is what gets read. The retry pair ends on
  // a recovered, healthy render, so the premise holds.
  assert.equal(s.bar, false, "an HTTP banner under the login overlay only misleads");
  assert.equal(s.pr, true, "the previous stage's content is simply left alone");
});

// ---------------------------------------------------------------------------
// Negative controls. One mutation each, so a red one names exactly which
// property went missing.

/**
 * Mutation M2: the catch is reached, and the section renders the empty state
 * anyway. This is the control the backlog item itself asks for, and it guards
 * the one user-visible change of this round — without it, someone restoring
 * the empty state on the failure path would leave every case above green.
 */
const M2 = {
  file: (tree) => tree.buildMjs,
  needle: '        if (err) return intro + jobsErrorBarHtml("project-rules");',
  replacement: "        if (err) return projectRulesSection([], null);",
};

test("negative control: a failure that renders the empty state is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "rs_m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.emptyLie, true, "the lie really does come back without the bar");
  assert.equal(s.bar, false);
  // A consequence worth naming: with no bar built, the wording write below
  // the innerHTML has nothing to write into and renderRulesets dies there.
  // That is the mutated page's behaviour, not a hole in the probe — the
  // snapshot above was taken after the paint and is what the case judges.
  assert.ok(s.renderThrew, "the render died after painting the empty state");
});

/**
 * Mutation M5: the bar's wording is written as innerHTML.
 *
 * `dom-tokens.test.mjs` has the same control for #tokens, but it guards THAT
 * line; this is a new write point and nothing there can answer for it.
 */
const M5 = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("project-rules-error-text").textContent =',
  replacement: '          document.getElementById("project-rules-error-text").innerHTML =',
};

test("negative control: writing the bar's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "rs_m5", M5);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s4;
  assert.equal(s.error, undefined, `s4 threw: ${s.error}`);
  assert.ok(s.probeEls >= 1, "the server's wording really does become an element");
});

// ---------------------------------------------------------------------------
// bl_9e610ae3-478: the OTHER three loads. Same stub, same stage channel, a
// second probe — RULESETS_PROBE's snapshot is hard-wired to #project-rules-*
// and cannot answer "which of three bars, under which heading".
//
// All three used to be `load(path, [])`, and load() hands its fallback back on
// ANY failure. So a 500 printed 还没有规则集,点上方「+ 新建规则集」创建。 /
// 社区暂无公开规则集。 / 0 个规则集 — three positive sentences about requests
// nobody was told had failed, on the page whose whole subject is which rules
// exist and who they bind.

/** The wording each new bar must carry, WHOLE — same rule as the four above. */
const BAR_MINE_5XX = "我的规则集加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_PUB_5XX = "社区规则集加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_ALL_5XX = "全部用户规则集加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_MINE_NOT_JSON = "我的规则集加载失败:服务返回格式异常,点「重试」重新加载";
const BAR_PUB_NOT_JSON = "社区规则集加载失败:服务返回格式异常,点「重试」重新加载";
const BAR_ALL_NOT_JSON = "全部用户规则集加载失败:服务返回格式异常,点「重试」重新加载";
// The 4xx branch takes no tail (src/render-jobs.mjs explains why), and the
// request path in the wording is a settled call for this internal console
// (r_6b5f6330). All three scopes share ONE pathname, so the path in the
// wording is also the only thing that tells the three bars apart by eye.
const TAIL_MINE = " for /api/rulesets";
const TAIL_PUB = " for /api/rulesets?scope=public";
const TAIL_ALL = " for /api/rulesets?scope=all";

async function runSections(chrome, tag, mutation, extraRoutes) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  // The request log the probe cannot keep: from inside the page, a request
  // that was never issued and a request answered by a shorter route prefix
  // look identical. All three scopes share ONE pathname, so the log has to
  // carry the scope too.
  const seen = [];
  const r = await runProbe({
    chrome,
    html,
    probe: RULESETS_SECTIONS_PROBE,
    cfg: RULESETS_CFG,
    // extraRoutes may only add routes the fixture does not own. Replacing
    // /api/rulesets would drop it from `seen` and out of RS_FAIL's reach, and
    // both failures look exactly like the thing under judgement.
    routes: { ...rulesetRoutes(seen), ...(extraRoutes || {}) },
    hash: "#rp_session=TOKA",
    // Nine stages plus three retry rounds (two renders each) behind one boot,
    // plus the page's own polling. The default 8000 is sized for one render.
    budget: 32000,
  });
  return { ...r, seen };
}

let sectionsRun = null;
const getSections = (chrome) => (sectionsRun ??= runSections(chrome, "rs_sections", null));

/**
 * The non-admin run. /api/auth/me is OVERRIDDEN rather than the page's own
 * isAdmin() being reached around: `me` is set once, at boot, and the probe is
 * not allowed to assign it (r_7b2f33ca). /api/rulesets is NOT overridden — the
 * fixture owns it, and replacing it would drop it from `seen` and out of
 * RS_FAIL's reach, which is exactly the two things this run has to measure.
 */
let nonAdminRun = null;
const getNonAdmin = (chrome) =>
  (nonAdminRun ??= runSections(chrome, "rs_nonadmin", null, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-member", name: "Probe Member", role: "member" },
      rolesManagedExternally: false,
    }),
  }));

async function run401(chrome, tag, failStage) {
  const tree = await makeTree(tag);
  trees.push(tree);
  const html = await readFile(await buildTree(tree), "utf8");
  const seen = [];
  const r = await runProbe({
    chrome,
    html,
    probe: RULESETS_401_PROBE,
    cfg: { ...RULESETS_CFG, failStage },
    routes: rulesetRoutes(seen),
    hash: "#rp_session=TOKA",
    // Two renders behind one boot.
    budget: 10000,
  });
  return { ...r, seen };
}

/** Paths the page asked for while a given stage was selected. */
const pathsAt = (r, stage) =>
  r.seen.filter((e) => e.startsWith(stage + " ")).map((e) => e.slice(String(stage).length + 1));

/** done + no stub holes + this key did not throw, for the new probe. */
function keyOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  const s = r.result[key];
  assert.ok(s, `${key} did not report at all`);
  assert.equal(s.error, undefined, `${key} threw in the browser: ${s.error}`);
  assert.equal(s.found, true, `${key} did not report`);
  assert.equal(s.renderThrew, undefined, `${key}: renderRulesets threw: ${s.renderThrew}`);
  return s;
}

/**
 * The premise every other case rests on: all three sections are REACHED and
 * carry real data, and all four endpoints really are being asked separately.
 *
 * That last part is not decoration. The harness matches routes by the LONGEST
 * registered key, so a stub that only registered /api would answer everything
 * without leaving anything in `unmatched`, and every "the other sections are
 * unaffected" judgement below would be measuring nothing.
 */
test("premise: all three ruleset scopes render for an admin, and each is asked once", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getSections(gate.chrome);
  const s = keyOf(r, "s1");

  assert.deepEqual(
    pathsAt(r, 1).sort(),
    [
      "/api/project-rules",
      "/api/rulesets",
      "/api/rulesets?scope=all",
      "/api/rulesets?scope=public",
    ],
    `a healthy admin render issues four requests, got ${JSON.stringify(pathsAt(r, 1))}`,
  );
  assert.ok(s.mine.tables >= 1, "我的规则集 really renders its table");
  assert.ok(s.pub.text.includes("FAKERS-PUB"), "社区规则集 really renders its card");
  assert.equal(s.allTally, true, "the count is there when there is data to count");
  assert.equal(s.adminListFilled, true, "renderAdminRulesets really filled the list");
  assert.equal(s.totalBars, 0, "a healthy render paints no bar at all");
  assert.equal(s.card, true, "and the install card renders");
});

test("a 500 on 我的规则集 paints the bar instead of claiming there are none", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s11");

  assert.deepEqual(s.mine.bars, ["rulesets-mine-error"], "exactly its own bar, in its own slice");
  assert.equal(s.mine.barText, BAR_MINE_5XX);
  assert.equal(s.mine.retry, true);
  // The whole point of the round.
  assert.equal(s.mineLie, false, "a failed load must never say 还没有规则集");
  assert.equal(s.mine.tables, 0, "and must not render a table over data it does not have");
});

test("that bar covers 我的规则集 and nothing else under #rulesets", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s11");

  // r_81b26342: one bar per DATA SOURCE, not per container. These come from
  // their own requests and go on working.
  assert.equal(s.totalBars, 1, `one failure, one bar: ${JSON.stringify(s.barIds)}`);
  assert.deepEqual(s.pub.bars, [], "社区规则集 has no bar of its own");
  assert.ok(s.pub.text.includes("FAKERS-PUB"), "and still renders its data");
  assert.equal(s.adminListFilled, true, "全部用户规则集 still renders its list");
  assert.equal(s.prBar, false, "项目必选规则 did not fail");
  assert.equal(s.prData, true, "and still renders its rule");
  assert.equal(s.card, true, "the install card is from /api/auth/skill-token");
});

// ---------------------------------------------------------------------------
// Negative controls for the three new sections. One mutation each, so a red
// one names exactly which property went missing.

/**
 * Mutation M-A1: the catch is reached and the error is DROPPED — exactly the
 * behaviour this round removes, since `mine` is still the [] it was
 * initialised to and every reader downstream sees "there are none".
 *
 * It has to be caught by a RUNTIME case, not by a source assertion: with the
 * array left at [] rather than null, a missing `mineErr = e` is invisible to
 * the source and to the types alike.
 */
const M_A1 = {
  file: (tree) => tree.buildMjs,
  needle: '          if (e && e.message === "unauthorized") return;\n          mineErr = e;',
  replacement: '          if (e && e.message === "unauthorized") return;',
};

test("negative control: dropping 我的规则集's error brings the empty-state lie back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma1", M_A1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s11;
  assert.equal(s.error, undefined, `s11 threw: ${s.error}`);
  assert.equal(s.mineLie, true, "the lie really does come back without the err");
  assert.deepEqual(s.mine.bars, [], "and no bar is painted");
  assert.equal(s.totalBars, 0);
  // No renderThrew here, and that is the point: this failure is SILENT. The
  // page renders cleanly and tells the reader something untrue.
  assert.equal(s.renderThrew, undefined, "the mutated page does not even fail loudly");
});

/**
 * Mutation M-A5-mine: the bar's wording is written as innerHTML.
 *
 * The same control exists for #project-rules and for #tokens, but each guards
 * THAT line. This is a new write point and nothing elsewhere can answer for it.
 */
const M_A5_MINE = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("rulesets-mine-error-text").textContent =',
  replacement: '          document.getElementById("rulesets-mine-error-text").innerHTML =',
};

test("negative control: 我的规则集's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma5mine", M_A5_MINE);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s15;
  assert.equal(s.error, undefined, `s15 threw: ${s.error}`);
  assert.ok(s.mine.probeEls >= 1, "the server's wording really does become an element");
});

test("a 500 on 社区规则集 paints the bar instead of claiming the community is empty", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s12");

  assert.deepEqual(s.pub.bars, ["rulesets-public-error"], "exactly its own bar, in its own slice");
  assert.equal(s.pub.barText, BAR_PUB_5XX);
  assert.equal(s.pub.retry, true);
  assert.equal(s.pubLie, false, "a failed load must never say 社区暂无公开规则集");
  // And it covers that section only.
  assert.equal(s.totalBars, 1, `one failure, one bar: ${JSON.stringify(s.barIds)}`);
  assert.ok(s.mine.tables >= 1, "我的规则集 still renders its table");
  assert.equal(s.adminListFilled, true, "全部用户规则集 still renders its list");
  assert.equal(s.prBar, false, "项目必选规则 did not fail");
  assert.equal(s.card, true, "the install card is from /api/auth/skill-token");
});

/** Mutation M-A2a: 社区规则集's catch drops the error. Same shape as M-A1. */
const M_A2A = {
  file: (tree) => tree.buildMjs,
  needle: '          if (e && e.message === "unauthorized") return;\n          pubErr = e;',
  replacement: '          if (e && e.message === "unauthorized") return;',
};

test("negative control: dropping 社区规则集's error brings the empty-state lie back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma2a", M_A2A);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s12;
  assert.equal(s.error, undefined, `s12 threw: ${s.error}`);
  assert.equal(s.pubLie, true, "the lie really does come back without the err");
  assert.deepEqual(s.pub.bars, [], "and no bar is painted");
  assert.equal(s.totalBars, 0);
  assert.equal(s.renderThrew, undefined, "the mutated page does not even fail loudly");
});

/** Mutation M-A5-public: a second NEW write point; M_A5_MINE cannot answer for it. */
const M_A5_PUB = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("rulesets-public-error-text").textContent =',
  replacement: '          document.getElementById("rulesets-public-error-text").innerHTML =',
};

test("negative control: 社区规则集's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma5pub", M_A5_PUB);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s15;
  assert.equal(s.error, undefined, `s15 threw: ${s.error}`);
  assert.ok(s.pub.probeEls >= 1, "the server's wording really does become an element");
  // Pinned to THIS section: a control that fired everywhere would not be
  // telling us which write point it reached.
  assert.equal(s.mine.probeEls, 0, "and only in its own section");
});

test("a 500 on 全部用户规则集 keeps the heading and the explanation, drops the count", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s13");

  assert.deepEqual(s.all.bars, ["rulesets-all-error"], "exactly its own bar, in its own slice");
  assert.equal(s.all.barText, BAR_ALL_5XX);
  assert.equal(s.all.retry, true);
  // Case (1) of r_81b26342: every sentence in the heading and the paragraph is
  // about the institution itself — what this section is, who it is for, how to
  // use it — and all of it is still true, and still worth reading, with the
  // list missing.
  assert.equal(s.all.headText, "全部用户规则集 仅管理员", s.all.headText);
  assert.ok(s.all.text.includes("每个人名下的规则集"), "the explanation stays");
  // "· N 个规则集" is the one thing in there that would be invented.
  assert.equal(s.allTally, false, "a count with no data behind it is not rendered");
  // A filter that can filter nothing and an empty list are both worse than
  // absent, so neither is rendered.
  assert.equal(s.adminFilter, false, "no filter box over absent data");
  assert.equal(s.adminList, false, "and no empty list container either");
  // And it covers that section only.
  assert.equal(s.totalBars, 1, `one failure, one bar: ${JSON.stringify(s.barIds)}`);
  assert.ok(s.mine.tables >= 1, "我的规则集 still renders its table");
  assert.ok(s.pub.text.includes("FAKERS-PUB"), "社区规则集 still renders its card");
  assert.equal(s.prBar, false, "项目必选规则 did not fail");
  assert.equal(s.card, true, "the install card is from /api/auth/skill-token");
});

test("all three down at once: three bars, three subjects, no ids crossed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s14");

  assert.deepEqual(
    s.barIds,
    ["rulesets-mine-error", "rulesets-public-error", "rulesets-all-error"],
    "three bars, in reading order, and nothing else",
  );
  assert.deepEqual(s.mine.bars, ["rulesets-mine-error"], "each sits in its own slice");
  assert.deepEqual(s.pub.bars, ["rulesets-public-error"]);
  assert.deepEqual(s.all.bars, ["rulesets-all-error"]);
  assert.equal(s.mine.barText, BAR_MINE_5XX);
  assert.equal(s.pub.barText, BAR_PUB_5XX);
  assert.equal(s.all.barText, BAR_ALL_5XX);
  // Not one of the three positive sentences survives.
  assert.equal(s.mineLie, false);
  assert.equal(s.pubLie, false);
  assert.equal(s.allTally, false);
  assert.equal(s.prBar, false, "项目必选规则 is fed by a different endpoint and is fine");
  assert.equal(s.prData, true);
  assert.equal(s.card, true);
});

test("a 4xx shows each server wording as text, never as markup, in its own bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s15");

  // t_3b30ca28: the 4xx branch is DESIGNED to pass the server's own wording
  // through (redacted). The judgement is therefore that it arrives as PLAIN
  // TEXT — the injection payload producing zero elements — not that the text
  // is absent.
  assert.equal(s.probeEls, 0, "the server's wording must not become an element");
  assert.ok(s.mine.barText.includes(C4XX), `plain text: ${s.mine.barText}`);
  assert.ok(s.pub.barText.includes(C4XX), `plain text: ${s.pub.barText}`);
  assert.ok(s.all.barText.includes(C4XX), `plain text: ${s.all.barText}`);
  // The three scopes share ONE pathname, so the query string is the only thing
  // that differs — which makes these three tails the cheapest available proof
  // that no bar got wired to the neighbouring section's error object.
  assert.ok(s.mine.barText.endsWith(TAIL_MINE), s.mine.barText);
  assert.ok(s.pub.barText.endsWith(TAIL_PUB), s.pub.barText);
  assert.ok(s.all.barText.endsWith(TAIL_ALL), s.all.barText);
});

test("a 2xx that is not JSON blames the format, and does not quote the body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s16");

  assert.equal(s.mine.barText, BAR_MINE_NOT_JSON);
  assert.equal(s.pub.barText, BAR_PUB_NOT_JSON);
  assert.equal(s.all.barText, BAR_ALL_NOT_JSON);
  for (const txt of [s.mine.barText, s.pub.barText, s.all.barText]) {
    assert.ok(!txt.includes(NOT_JSON.slice(0, 9)), `the response body reached the screen: ${txt}`);
  }
  // r_4f282970 — the strength of this case, written out so nobody reads more
  // into it later. The non-JSON branch is a FIXED sentence that never reads
  // the response body, so this case is green on the baseline too: it is a
  // current-behaviour lock, NOT evidence that this round's redaction works.
  // The judgement with discriminating power is the 4xx one above.
});

test("an admin's own 403 on ?scope=all is an HTTP failure, not an expired login", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s19");

  // The server answers 403 to a non-admin asking for ?scope=all
  // (packages/server/test/rulesets-api.test.ts pins that). An admin getting
  // one means the server and the local `me` disagree — worth saying out loud,
  // through the normal HTTP bar. Only 401 means the login went.
  assert.deepEqual(s.all.bars, ["rulesets-all-error"]);
  assert.ok(
    s.all.barText.startsWith("全部用户规则集加载失败:HTTP 403"),
    s.all.barText,
  );
  assert.equal(s.all.barText.endsWith(TAIL_ALL), true, s.all.barText);
  assert.equal(s.probeEls, 0, "still plain text");
  assert.equal(s.totalBars, 1, `and nothing else failed: ${JSON.stringify(s.barIds)}`);
  assert.ok(s.mine.tables >= 1, "我的规则集 renders");
  assert.ok(s.pub.text.includes("FAKERS-PUB"), "社区规则集 renders");
});

test("a 200 that really is empty still says so, on all three sections", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s20");

  // The negative half of the round: the empty states are not what got removed,
  // only their use as stand-ins for a failure.
  assert.equal(s.mineLie, true, "a genuine empty list still says 还没有规则集");
  assert.equal(s.pubLie, true, "and 社区暂无公开规则集");
  assert.equal(s.allTally, true, "and 0 个规则集 is a real count");
  assert.ok(s.all.headText.includes("0 个规则集"), s.all.headText);
  assert.equal(s.totalBars, 0, "and no bar is painted");
  // Existing behaviour, FIXED here rather than improved: with all.length 0 the
  // admin branch still renders the filter box and the list container, and
  // renderAdminRulesets is never called, so the container stays an empty div
  // that does not even say 没有匹配…。 That is bl_9e610ae3's sibling item, out
  // of scope this round.
  assert.equal(s.adminFilter, true);
  assert.equal(s.adminList, true);
  assert.equal(s.adminListFilled, false, "renderAdminRulesets was never called");
  // What this case does NOT verify: whether `rulesOwnerSeed` gets cleared.
  // Inside the probe it is "" from first render to last, so "cleared" and "not
  // cleared" produce exactly the same observation; telling them apart needs a
  // jump from the usage table, which is beyond this round.
});

test("each retry button really re-runs the render and brings all three back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getSections(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);

  for (const kind of ["rulesets-mine", "rulesets-public", "rulesets-all"]) {
    const o = r.result["retry_" + kind];
    assert.ok(o, `${kind}: no retry round reported`);
    assert.equal(o.error, undefined, `${kind}: ${o.error}`);
    assert.equal(o.hadButton, true, `${kind}: premise — there was a button to press`);
    assert.equal(o.before.totalBars, 3, `${kind}: premise — it started from three bars`);
    assert.equal(o.timedOut, undefined, `${kind}: the retry never landed`);
    assert.equal(o.after.totalBars, 0, `${kind}: every bar is gone`);
    assert.ok(o.after.mine.tables >= 1, `${kind}: 我的规则集 came back`);
    assert.ok(o.after.pub.text.includes("FAKERS-PUB"), `${kind}: 社区规则集 came back`);
    assert.equal(o.after.adminListFilled, true, `${kind}: 全部用户规则集 came back`);
  }
  // Three rounds rather than three clicks in one: a click re-runs the WHOLE
  // renderRulesets, so after the first one all three bars are gone and a
  // single round could only ever prove that ONE button is wired. Nothing polls
  // #rulesets — renderRulesets runs on showView("rulesets"), on a delete, a
  // fork and a demote, never on a timer — so the click is the only thing that
  // can have turned one into the other.
});

// ---------------------------------------------------------------------------
// The non-admin run. Two cases, and between them they are what keeps
// "not an admin" and "it failed to load" from ever being the same shape again.

test("a non-admin never sees the admin section, and nobody tells them it failed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getNonAdmin(gate.chrome);
  const s = keyOf(r, "s1");

  assert.equal(s.all.head, false, "the 全部用户规则集 heading is not rendered at all");
  assert.equal(s.adminFilter, false);
  assert.equal(s.adminList, false);
  assert.equal(s.totalBars, 0, `and no bar anywhere: ${JSON.stringify(s.barIds)}`);
  // The two sections a member does get.
  assert.ok(s.mine.tables >= 1, "我的规则集 renders");
  assert.ok(s.pub.text.includes("FAKERS-PUB"), "社区规则集 renders");
  assert.equal(s.prData, true, "项目必选规则 renders");
  // Premise for the next case: the admin request is not issued at all.
  assert.deepEqual(
    pathsAt(r, 1).sort(),
    ["/api/project-rules", "/api/rulesets", "/api/rulesets?scope=public"],
    `three requests, not four, got ${JSON.stringify(pathsAt(r, 1))}`,
  );
});

test("a non-admin's #rulesets is byte-identical whatever ?scope=all would answer", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getNonAdmin(gate.chrome);
  const s1 = keyOf(r, "s1");
  const s13 = keyOf(r, "s13");   // ?scope=all would 500
  const s19 = keyOf(r, "s19");   // ?scope=all would 403

  assert.equal(s13.html, s1.html, "a 500 on ?scope=all changed a non-admin's page");
  assert.equal(s19.html, s1.html, "a 403 on ?scope=all changed a non-admin's page");
  // The byte comparison alone cannot see a request that goes out and whose
  // answer is then discarded — and that is a real failure mode, because the
  // server answers a member's ?scope=all with 403 and the page would be
  // generating one per render. M_A4 below is the control that proves only
  // this assertion can catch it.
  assert.equal(
    r.seen.filter((e) => e.includes("scope=all")).length,
    0,
    `a non-admin asked for ?scope=all: ${JSON.stringify(r.seen)}`,
  );
});

// ---------------------------------------------------------------------------
// 401 on each of the three scopes. One run each: api() clears the token and
// nulls `me`, so no stage after a 401 could issue the admin request at all.

for (const [scope, failStage, expected] of [
  ["我的规则集", 21, ["/api/rulesets"]],
  ["社区规则集", 22, ["/api/rulesets", "/api/rulesets?scope=public"]],
  ["全部用户规则集", 23, [
    "/api/rulesets",
    "/api/rulesets?scope=public",
    "/api/rulesets?scope=all",
  ]],
]) {
  test(`a 401 on ${scope} leaves the login gate to it and stops the requests after it`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const r = await run401(gate.chrome, "rs_401_" + failStage, failStage);
    assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
    assert.deepEqual(r.unmatched, [], "the page asked for a route the stub does not serve");
    assert.equal(r.result.booted, true, "the page never finished booting");

    // Premise: stage 1 rendered cleanly, so "no bar" below means "this stage
    // painted none", not "a previous bar is still up".
    const h = r.result.healthy;
    assert.equal(h.found, true);
    assert.equal(h.totalBars, 0, "premise: the healthy render painted no bar");
    assert.equal(h.mine, true, "premise: the healthy render has real data on it");

    const f = r.result.failed;
    assert.equal(f.found, true);
    assert.equal(f.renderThrew, undefined, `renderRulesets threw: ${f.renderThrew}`);
    assert.equal(f.totalBars, 0, "an HTTP banner under the login overlay only misleads");
    assert.equal(f.mine, true, "the previous stage's content is simply left alone");
    assert.equal(f.mineLie, false, "and no empty state was painted under the gate");
    assert.equal(f.pubLie, false);

    // The requests after the one that 401'd are never issued — including
    // /api/project-rules, which comes last. Three more empty states under a
    // login gate would be three more lies.
    assert.deepEqual(
      pathsAt(r, failStage),
      expected,
      `stage ${failStage} issued ${JSON.stringify(pathsAt(r, failStage))}`,
    );
  });
}

// ---------------------------------------------------------------------------
// The remaining negative controls for 全部用户规则集.

/** Mutation M-A2b: 全部用户规则集's catch drops the error. Note the indent. */
const M_A2B = {
  file: (tree) => tree.buildMjs,
  needle: '            if (e && e.message === "unauthorized") return;\n            allErr = e;',
  replacement: '            if (e && e.message === "unauthorized") return;',
};

test("negative control: dropping 全部用户规则集's error brings the invented count back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma2b", M_A2B);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s13;
  assert.equal(s.error, undefined, `s13 threw: ${s.error}`);
  assert.equal(s.allTally, true, "0 个规则集 really does come back without the err");
  assert.deepEqual(s.all.bars, [], "and no bar is painted");
  assert.equal(s.totalBars, 0);
  assert.equal(s.renderThrew, undefined, "the mutated page does not even fail loudly");
});

/**
 * Mutation M-A3: the RENDER gate goes. A non-admin is then shown the admin
 * section — headings, explanation, filter box and all — over data they were
 * never allowed to have and in this case never even asked for.
 */
const M_A3 = {
  file: (tree) => tree.buildMjs,
  // The line alone is not unique — renderUsage's projectSection and
  // runsSection open with the same guard — so the needle carries the line
  // below it, which names this section's own error variable (t_21ae9f97).
  needle: '          if (!admin) return "";\n          // 标题和那段制度说明都留着',
  replacement: "          // 标题和那段制度说明都留着",
};

test("negative control: without the render gate a non-admin sees the admin section", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma3", M_A3, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-member", name: "Probe Member", role: "member" },
      rolesManagedExternally: false,
    }),
  });

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s1 = r.result.s1;
  assert.equal(s1.error, undefined, `s1 threw: ${s1.error}`);
  assert.equal(s1.all.head, true, "the heading really does appear for a member");
  assert.equal(s1.adminList, true, "and so does the list container");
  // Measured, and it corrects what the design稿 predicted: the byte comparison
  // across stages stays GREEN under this mutation. The REQUEST gate is still
  // in place, so ?scope=all is never issued, `allErr` is never set, and the
  // admin section renders the same 0 个规则集 shell on stage 1, 13 and 19
  // alike. So this control is caught by the case above and by nothing else —
  // which is the opposite half of M_A4's story, where the DOM is untouched and
  // only `seen` can see the problem. Neither assertion is redundant.
  assert.equal(
    r.result.s13.html,
    s1.html,
    "premise for the comment above: the byte comparison really cannot see this one",
  );
});

/**
 * Mutation M-A4: the REQUEST gate goes, the render gate stays.
 *
 * This is the one that justifies asserting the request count at all. With the
 * render gate still in place, `allSection` returns "" either way and the page
 * is byte-for-byte identical — the whole-page comparison, the heading check,
 * the bar count, every DOM reading there is stays green. The only visible
 * trace is that a member's browser now sends a ?scope=all the server will
 * answer 403 to, once per render. `seen` is the only thing that can see it.
 */
const M_A4 = {
  file: (tree) => tree.buildMjs,
  needle: "        let all = [], allErr = null;\n        if (admin) {",
  replacement: "        let all = [], allErr = null;\n        if (true) {",
};

test("negative control: without the request gate a member's page asks for ?scope=all", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma4", M_A4, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-member", name: "Probe Member", role: "member" },
      rolesManagedExternally: false,
    }),
  });

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s1 = r.result.s1;
  assert.equal(s1.error, undefined, `s1 threw: ${s1.error}`);
  // The DOM is untouched — stated as an assertion rather than left implicit,
  // because it is the reason the `seen` assertion exists.
  assert.equal(s1.all.head, false, "the section still does not render");
  assert.equal(s1.totalBars, 0, "and no bar is painted");
  assert.ok(
    r.seen.filter((e) => e.includes("scope=all")).length > 0,
    "the request really does go out now",
  );
});

/** Mutation M-A5-all: the third NEW write point. */
const M_A5_ALL = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("rulesets-all-error-text").textContent =',
  replacement: '          document.getElementById("rulesets-all-error-text").innerHTML =',
};

test("negative control: 全部用户规则集's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "rs_ma5all", M_A5_ALL);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s15;
  assert.equal(s.error, undefined, `s15 threw: ${s.error}`);
  assert.ok(s.all.probeEls >= 1, "the server's wording really does become an element");
  assert.equal(s.mine.probeEls, 0, "and only in its own section");
  assert.equal(s.pub.probeEls, 0);
});
