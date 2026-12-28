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
import { RULESETS_PROBE, RULESETS_SECTIONS_PROBE } from "./dom-probes.mjs";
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
