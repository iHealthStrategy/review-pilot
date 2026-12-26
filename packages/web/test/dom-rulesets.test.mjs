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
import { RULESETS_PROBE } from "./dom-probes.mjs";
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
