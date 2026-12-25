/**
 * Runtime DOM judgements for the #usage token tables' error state.
 *
 * bl_5f0e0f7f-dab, the usage slice. `/api/usage` used to be read through
 * `load("/api/usage" + q, { rows: [] })`, whose fallback comes back on ANY
 * failure — so a 500, a 403, a dropped connection or a 2xx that is not JSON
 * all fed `section()` an empty list, and it printed
 *
 *   定时扫描 (schedules)  合计 0 tokens     暂无用量数据。
 *   临时任务 (tasks)      合计 0 tokens     暂无用量数据。
 *
 * This is the one place on the console that wrote a load failure as a
 * SPECIFIC NUMBER. An empty list says "nothing here"; a zero is a claim, on
 * the page somebody screenshots for a cost review — and the other three
 * sections on the same screen rendered fine, so nothing on the page said a
 * request had failed. Only a real render can tell that apart from a
 * deployment that genuinely burned no tokens, which is why these judgements
 * live here and not in a source assertion.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { USAGE_PROBE } from "./dom-probes.mjs";
import {
  C4XX,
  CANARY_MAIL,
  CANARY_TOK,
  NOT_JSON,
  USAGE_CFG,
  usageRoutes,
} from "./usage-fixture.mjs";

// The wording is asserted WHOLE, not by `includes`. That is deliberate and it
// is what catches a bar whose text got something appended to it — err.message
// carries the request path and, on the 4xx branch, the server's own words.
// "稍后自动重试" here would also be a promise of a retry that never comes:
// #usage is not polled.
const BAR_5XX = "服务端任务 Token 消耗加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_NOT_JSON = "服务端任务 Token 消耗加载失败:服务返回格式异常,点「重试」重新加载";
const BAR_NET = "服务端任务 Token 消耗加载失败:网络连接失败,点「重试」重新加载";
const BAR_PREFIX = "服务端任务 Token 消耗加载失败:";
// The 4xx branch takes no tail (src/render-jobs.mjs explains why), and the
// request path in the wording is a settled call for this internal console
// (r_6b5f6330). `usageRange` falls back to "30d" on a clean profile.
const BAR_4XX_EMPTY = BAR_PREFIX + "HTTP 400 for /api/usage?range=30d";

// Positive claims about token consumption that no failure wording may make.
// "合计 0 tokens" is the one this round exists to remove.
const LIES = ["合计 0 tokens", "暂无用量数据", "没有用量", "暂无消耗"];

// The four endpoints #usage reads. The stub registers all four (see
// usage-fixture.mjs for why that is load-bearing); this is the set the
// premise case checks a healthy render really asks for.
const FOUR = [
  "/api/usage",
  "/api/usage/skill",
  "/api/usage/skill/projects",
  "/api/usage/skill/runs",
];

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runScenario(chrome, tag, mutation, extraRoutes) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  // The request log the probe cannot keep: from inside the page, a request
  // that was never issued and a request answered by a shorter route prefix
  // look identical.
  const seen = [];
  const r = await runProbe({
    chrome,
    html,
    probe: USAGE_PROBE,
    cfg: USAGE_CFG,
    routes: { ...usageRoutes(seen), ...(extraRoutes || {}) },
    hash: "#rp_session=TOKA",
    // Twelve renders behind one boot, plus the page's own polling. The default
    // 8000 is sized for a single render.
    budget: 26000,
  });
  return { ...r, seen };
}

let usageRun = null;
const getRun = (chrome) => (usageRun ??= runScenario(chrome, "usage", null));

/** Paths the page asked for while a given stage was selected. */
const pathsAt = (r, stage) =>
  r.seen.filter((e) => e.startsWith(stage + " ")).map((e) => e.slice(String(stage).length + 1));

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
  assert.equal(s.renderThrew, undefined, `${key}: renderUsage threw: ${s.renderThrew}`);
  return s;
}

// ---------------------------------------------------------------------------
// A15 / A6: the premise, and the half of the round that must NOT change.

/**
 * The premise every other case rests on: both token tables are REACHED and
 * carry real numbers, the other three sections render their own data, and all
 * four endpoints really are being asked separately.
 *
 * That last part is not decoration. The harness matches routes by the LONGEST
 * registered key and falls through to shorter ones, so a stub that registered
 * only /api/usage would answer all four from the stage table without leaving
 * anything in `unmatched` — and every "the other three sections are
 * unaffected" judgement below would be measuring nothing. `unmatched` is
 * asserted too (it catches a FIFTH endpoint appearing), but it cannot answer
 * this question.
 */
test("premise: all four usage endpoints are asked once, and both token tables render", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const s = stageOf(r, "s1");

  const at1 = pathsAt(r, 1);
  assert.equal(at1.length, 4, `a healthy render issues four requests, got ${JSON.stringify(at1)}`);
  assert.deepEqual([...at1].sort(), [...FOUR].sort(), "and one to each endpoint");

  assert.equal(s.schedTable, true, "the schedules token table has its row");
  assert.equal(s.taskTable, true, "the tasks token table has its row");
  assert.equal(s.zeroTokens, 0, "with real totals, nothing reads 合计 0 tokens");
  assert.equal(s.bar, false, "a healthy load paints no bar");
  assert.equal(s.bigH3, true, "and the section heading is there");
  // The other three sections, each by a marker only its own data carries.
  assert.equal(s.skillLive, true);
  assert.equal(s.projLive, true);
  assert.equal(s.runsLive, true);
});

test("a 200 that really is empty still says 合计 0 tokens, and paints no bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // The single most likely way to break this round: folding "empty" and
  // "failed" into one branch. A deployment that genuinely burned no tokens is
  // a real state, and 合计 0 tokens is the TRUE answer for it — which is
  // exactly why printing it on a failure was a lie worth removing.
  assert.equal(s.bar, false, "a genuine empty result is not a failure");
  assert.equal(s.zeroTokens, 2, "both tables say it, once each");
  assert.equal(s.noUsageData, true, "and both print the empty-state line");
  assert.equal(s.subSched, true, "the two sub headings are still there");
  assert.equal(s.subTask, true);
});

// ---------------------------------------------------------------------------
// A1 / A2 / A3 / A4: the failure state itself.

test("a 500 paints the bar instead of 合计 0 tokens", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  assert.equal(s.bar, true, "the section says it failed");
  assert.equal(s.barText, BAR_5XX);
  assert.equal(s.barAria, "polite");
  assert.equal(s.retry, true);
  // The whole point of the round. Counted, not merely absent-checked: the two
  // tables printed it once each.
  assert.equal(s.zeroTokens, 0, "no table claims a total of zero");
  assert.equal(s.noUsageData, false, "and nothing claims there is no usage data");
  assert.equal(s.schedTable, false, "neither token table was painted");
  assert.equal(s.taskTable, false);
  for (const lie of LIES) assert.ok(s.barText.indexOf(lie) < 0, `${s.barText} claims ${lie}`);
});

test("a 500 on /api/usage leaves the other three sections rendering their own data", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const s = stageOf(r, "s3");

  // r_81b26342: one bar per DATA SOURCE. 我的评审用量, 项目问题汇总 and 运行明细
  // come from three other requests that succeeded, and they are read by their
  // own data rather than by their headings — both the live and the empty
  // shape print the heading, so a heading check would be green either way.
  assert.equal(s.skillLive, true, "我的评审用量 still has its row");
  assert.equal(s.skillEmpty, false, "and is not showing its empty state");
  assert.equal(s.projLive, true, "项目问题汇总 still has its project");
  assert.equal(s.projEmpty, false);
  assert.equal(s.runsLive, true, "运行明细 still has its run");
  assert.equal(s.runsEmpty, false);
  // And the three requests really were issued on this stage, alongside the
  // one that failed.
  assert.deepEqual([...pathsAt(r, 3)].sort(), [...FOUR].sort());
});

test("the section heading survives the failure, above the bar; the two sub headings go", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // r_81b26342 case 3: 服务端任务 Token 消耗 <period> is still TRUE with the
  // response missing — the period comes from the range whitelist, not from
  // the response — and it is what gives the bar its subject. The two sub
  // headings are data labels on the tables that are gone, and the 合计 0
  // tokens this round removes was printed inside them.
  assert.equal(s.bigH3, true, "the heading stays");
  assert.equal(s.bigH3First, true, "and reads before the error bar, not after");
  assert.equal(s.subSched, false, "定时扫描 (schedules) went with its table");
  assert.equal(s.subTask, false, "临时任务 (tasks) too");
});

// ---------------------------------------------------------------------------
// A5: the other failure causes.

test("a 403 shows the server's own wording as text, and never claims zero usage", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  assert.equal(s.probeEls, 0, "the server's wording must not become an element");
  assert.ok(s.barText.includes(C4XX), `it is there, as plain text: ${s.barText}`);
  assert.ok(s.barText.startsWith(BAR_PREFIX), s.barText);
  for (const lie of LIES) assert.ok(s.barText.indexOf(lie) < 0, `${s.barText} claims ${lie}`);
  assert.equal(s.zeroTokens, 0);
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
  assert.equal(s.zeroTokens, 0);
});

test("a dropped connection reads as a network failure, not as a broken server", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5b");

  // The stub cannot drop a connection, so the probe replaces window.fetch for
  // this one stage, narrowed to the ROOT usage request. api() -> fetch ->
  // catch -> jobsErrorText is walked in full; nothing assigns to the page's
  // own variables (r_7b2f33ca), and dom-probes.mjs's #schedules suite set the
  // precedent for staging the transport this way.
  assert.equal(s.barText, BAR_NET);
  assert.equal(s.bar, true);
  // Narrowed on purpose: the other three sections must still be reachable, or
  // "only this data source went down" would be untestable here.
  assert.equal(s.skillLive, true);
  assert.equal(s.runsLive, true);
});

test("a 4xx with no detail at all still names the subject and the status", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  assert.equal(s.barText, BAR_4XX_EMPTY);
  assert.equal(s.zeroTokens, 0);
});

// ---------------------------------------------------------------------------
// A10 / A11: what the response body may and may not do on the way to the page.

/**
 * A10. The 4xx branch is the ONE branch that carries the server's detail into
 * the wording, so it is the only one on which this judgement can tell a
 * redacting build from a non-redacting one — on 5xx the detail is not
 * interpolated at all and any assertion about it is green either way.
 */
test("a credential in a 4xx detail reaches the bar masked, never raw", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s7");

  assert.equal(s.secretRaw, false, "the token is not in #usage's markup");
  assert.equal(s.canaryIn, false, "nor in its text");
  assert.equal(s.masked, true, "and redactCreds really did run: //***@ is on screen");
  assert.ok(s.barText.startsWith(BAR_PREFIX), s.barText);
});

/**
 * A11, and WHAT IT DOES NOT VERIFY, measured on this checkout: with today's
 * `api()` and `httpErrorMessage`, a 5xx body cannot reach `err.message` at all
 * — the 5xx branch returns a fixed string and never splices in the detail. So
 * this assertion is GREEN on the baseline a803731 as well, no matter what the
 * bar's wording is built from, and it is NOT evidence for anything this round
 * changed. It is a pin on the ARRANGEMENT: it goes red the day somebody
 * renders a 5xx detail or adds a res.text() here. The judgement that can
 * actually tell a polluted wording from a clean one is the byte-for-byte
 * equality on `barText` in the 500 case above.
 */
test("the 500 response body never reaches the page", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  assert.equal(s.canaryIn, false, "a response body reached #usage's text");
  assert.equal(s.canaryInHtml, false, "or its markup");
  // The whole visible page, so that content painted into the WRONG container
  // is caught too.
  assert.equal(s.bodyCanary, false, "a response body reached the page");
  assert.ok(s.barText.indexOf(CANARY_MAIL) < 0, s.barText);
  assert.ok(s.barText.indexOf(CANARY_TOK) < 0, s.barText);
});

// ---------------------------------------------------------------------------
// The retry, and A8 / A9: what a 401 does.

test("the retry button really re-issues the request and brings the tables back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const s = stageOf(r, "s8");

  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.before.bar, true, "premise: it started from the failure state");
  assert.equal(s.before.schedTable, false);
  assert.equal(s.timedOut, undefined, "the retry never landed");
  assert.ok(s.calls >= 1, "the click really went back to /api/usage");
  assert.equal(s.after.bar, false, "the bar is gone");
  assert.equal(s.after.schedTable, true, "and the real tables are back");
  assert.equal(s.after.taskTable, true);
  assert.equal(s.after.zeroTokens, 0);
  // Nothing polls #usage — renderUsage runs on showView("usage"), on a range
  // button and on this retry — so the click is the only thing that can have
  // turned one into the other.
});

test("a 401 leaves the login gate to it: no bar, and the other three are not even asked", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  // Premise: the stage before this one left #usage in a NON-error state. On a
  // 401 renderUsage returns without rewriting #usage at all, so what this case
  // reads is whatever was left — coming in from an error bar would make "no
  // bar" unreadable.
  const prev = stageOf(r, "s9again");
  assert.equal(prev.bar, false, "premise: the section was healthy going in");
  assert.equal(prev.schedTable, true);

  const s = stageOf(r, "s10");
  assert.equal(s.bar, false, "an HTTP banner under the login overlay only misleads");
  assert.equal(s.schedTable, true, "the previous stage's content is simply left alone");

  // A9, and this is a KNOWN, DELIBERATE change in what the page requests: the
  // 401 return happens before the other three loads, so they are never issued.
  // Painting 期内暂无 skill 评审记录 / 暂无项目数据 / 暂无运行 under a login
  // overlay would be three more empty states that are not true.
  assert.deepEqual(pathsAt(r, 10), ["/api/usage"], "only the root request went out");
});

test("nothing in the healthy run rejects without a handler", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  // The retry button's onclick calls renderUsage() without awaiting it, so a
  // render that throws on that path is a genuinely unhandled rejection that
  // the probe's own try/catch cannot see (t_150e331b).
  assert.deepEqual(r.result.rejections, []);
});

// ---------------------------------------------------------------------------
// Negative controls. One mutation each, so a red one names exactly which
// property went missing. They are run per r_d21ad237: each was measured red,
// and which case caught it is recorded in its comment.

/**
 * M1: the row is removed from the closed table in render-jobs.mjs.
 *
 * It guards the MECHANISM, not the facility: the unit suite can show that
 * looking up an unregistered kind throws, but only a render can show that the
 * page therefore paints no bar. The throw lands in `renderThrew`, not in
 * `unhandledrejection` — the probe awaits its own call (t_150e331b).
 */
const M1 = {
  file: (tree) => tree.renderJobs,
  needle: '    "usage-tokens": { subject: "服务端任务 Token 消耗", autoRetry: false },\n',
  replacement: "",
};

test("negative control: dropping the closed-table row takes the bar down with it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m1", M1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.ok(s.renderThrew, "an unregistered kind really is refused");
  assert.equal(s.bar, false, "and no bar is painted");
});

/**
 * M2: the catch is reached and the two tables are rendered anyway — the lie
 * comes back. This is the control the backlog item itself asks for, and it
 * guards the ONE user-visible change of this round.
 */
const M2 = {
  file: (tree) => tree.buildMjs,
  needle:
    "        const tokenTables = usageErr\n" +
    '          ? jobsErrorBarHtml("usage-tokens")\n' +
    '          : section("定时扫描 (schedules)", "schedule") + section("临时任务 (tasks)", "task");\n',
  replacement:
    "        const tokenTables = " +
    'section("定时扫描 (schedules)", "schedule") + section("临时任务 (tasks)", "task");\n',
};

test("negative control: a failure that renders the tables anyway brings 合计 0 tokens back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.zeroTokens, 2, "both tables claim a total of zero again — exactly the lie");
  assert.equal(s.noUsageData, true);
  assert.equal(s.bar, false);
  // A consequence worth naming: with no bar built, the wording write below the
  // innerHTML has nothing to write into and renderUsage dies there. That is
  // the mutated page's behaviour, not a hole in the probe — the snapshot above
  // was taken after the paint and is what the case judges.
  assert.ok(s.renderThrew, "the render died after painting the lie");
});

/**
 * M3a: the token tables (and so the bar) move ABOVE the section heading.
 *
 * Position inside the container is a runtime fact that no source assertion
 * reaches, and the heading is the only thing that tells a reader WHICH load
 * the bar is about (r_81b26342 case 3).
 */
const M3a = {
  file: (tree) => tree.buildMjs,
  needle: "          + skillSection()\n          + \\`<h3 style=\"margin-top:26px\">服务端任务 Token 消耗 <span class=\"muted\">\\${esc(period)}</span></h3>\\`\n          + tokenTables\n",
  replacement: "          + tokenTables\n          + skillSection()\n          + \\`<h3 style=\"margin-top:26px\">服务端任务 Token 消耗 <span class=\"muted\">\\${esc(period)}</span></h3>\\`\n",
};

test("negative control: a bar that floats above its own heading is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m3a", M3a);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.bar, true, "there is still a bar");
  assert.equal(s.bigH3, true, "and still a heading");
  assert.equal(s.bigH3First, false, "but the bar now reads before it");
});

/**
 * M3b: the bar is painted over the WHOLE container instead of over the node
 * its own data source feeds.
 *
 * This is the failure r_81b26342 is written against, and the case it makes
 * red — "the other three sections still render" — has nothing else guarding
 * it: every source assertion in build.test.mjs is green under this mutation.
 */
const M3b = {
  file: (tree) => tree.buildMjs,
  needle: "          + runsSection();\n        if (usageErr) {\n",
  replacement:
    "          + runsSection();\n" +
    '        if (usageErr) document.querySelector("#usage").innerHTML = tokenTables;\n' +
    "        if (usageErr) {\n",
};

test("negative control: a bar that replaces the whole container is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m3b", M3b);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.bar, true, "the bar is there");
  assert.equal(s.skillLive, false, "but 我的评审用量 was wiped with it");
  assert.equal(s.projLive, false, "and 项目问题汇总");
  assert.equal(s.runsLive, false, "and 运行明细");
  assert.equal(s.bigH3, false, "and so was the heading the bar belongs under");
});

/**
 * M4: the bar's wording is written as innerHTML.
 *
 * `dom-tokens.test.mjs`, `dom-rulesets.test.mjs` and `dom-users.test.mjs` have
 * the same control, but each guards ITS OWN line. This is a new write point
 * for unescaped, server-supplied text and nothing there can answer for it.
 */
const M4 = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("usage-tokens-error-text").textContent =\n',
  replacement: '          document.getElementById("usage-tokens-error-text").innerHTML =\n',
};

test("negative control: writing the bar's wording as innerHTML executes the 403 body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m4", M4);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s4;
  assert.equal(s.error, undefined, `s4 threw: ${s.error}`);
  assert.ok(s.probeEls >= 1, "the server's wording really does become an element");
});

/** M5a: the 401 guard is removed. */
const M5a = {
  file: (tree) => tree.buildMjs,
  needle:
    '          if (e && e.message === "unauthorized") return;\n' +
    "          usageErr = e;\n",
  replacement: "          usageErr = e;\n",
};

test("negative control: without the 401 guard an HTTP banner lands under the login gate", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m5a", M5a);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s10;
  assert.equal(s.error, undefined, `s10 threw: ${s.error}`);
  assert.equal(s.bar, true, "the 401 really does paint a bar once the guard is gone");
  // And the three sub-requests go out behind the login overlay too.
  assert.deepEqual([...pathsAt(r, 10)].sort(), [...FOUR].sort());
});

/**
 * M5b: the guard is made unconditional — every failure returns early.
 *
 * The opposite direction from M5a, and it needs its own control: a guard that
 * never fires and a guard that always fires are different bugs, and M5a's case
 * (a bar appearing on 401) cannot see the second one.
 */
const M5b = {
  file: (tree) => tree.buildMjs,
  needle:
    '          if (e && e.message === "unauthorized") return;\n' +
    "          usageErr = e;\n",
  replacement: "          if (e) return;\n          usageErr = e;\n",
};

test("negative control: a guard that swallows every failure is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m5b", M5b);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.bar, false, "a 500 now paints nothing at all");
  // And #usage is left showing whatever the previous stage put there — stage
  // 2's genuinely-empty tables. Silent staleness, which is the failure mode a
  // too-wide guard produces, and the 合计 0 tokens is back on screen with it.
  assert.equal(s.zeroTokens, 2, "the previous stage's content is left on screen");
});

/**
 * M6: the null guard on `rows` is removed.
 *
 * The likeliest regression of the lot — the next reader folds the ternary back
 * into `usageData.rows || []` because it looks like noise. On the failure path
 * `usageData` is null, the whole render throws before it paints, and #usage
 * keeps whatever was on it, which is worse than the zero this round removes.
 */
const M6 = {
  file: (tree) => tree.buildMjs,
  needle: "        const rows = usageErr ? [] : (usageData.rows || []);\n",
  replacement: "        const rows = usageData.rows || [];\n",
};

test("negative control: reading rows off a null response takes the whole render down", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "ug_m6", M6);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.ok(s.renderThrew, "the render dies on the failure path");
  assert.equal(s.bar, false, "so no bar is ever painted");
  // Stale content from the stage before, with no sign anything failed.
  assert.equal(s.zeroTokens, 2);
});
