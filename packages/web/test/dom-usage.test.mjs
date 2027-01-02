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

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { USAGE_401_PROBE, USAGE_PROBE, USAGE_SECTIONS_PROBE } from "./dom-probes.mjs";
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

// ---------------------------------------------------------------------------
// bl_0753eed5-b4e: the OTHER three loads. Same stub, same stage channel, two
// more probes — USAGE_PROBE's snapshot is hard-wired to #usage-tokens-* and
// cannot answer "which of four bars, under which heading".

async function runSections(chrome, tag, mutation, extraRoutes, routeOpts) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  const seen = [];
  const r = await runProbe({
    chrome,
    html,
    probe: USAGE_SECTIONS_PROBE,
    cfg: USAGE_CFG,
    // extraRoutes may only add routes the fixture does not own. Replacing one
    // of the four usage routes would drop it from `seen` and out of SUB_FAIL's
    // reach; usageRoutes takes options for that instead.
    routes: { ...usageRoutes(seen, routeOpts), ...(extraRoutes || {}) },
    hash: "#rp_session=TOKA",
    // Six stages plus three retry re-renders behind one boot. The figure on
    // this line was re-measured when stage 30 and the ten detail rows were
    // added, because the old note ("still finishes at 16000") stopped being
    // true: at 16000 the me-down run now reports "probe did not finish", at
    // 20000 the whole file is green again. The rest is headroom for the
    // controls, where a deleted binding spends two bounded 2s waits timing
    // out instead.
    budget: 24000,
  });
  return { ...r, seen };
}

let sectionsRun = null;
const getSections = (chrome) => (sectionsRun ??= runSections(chrome, "usage_sections", null));

/**
 * The non-admin run. /api/auth/me is OVERRIDDEN rather than the page's own
 * isAdmin() being reached around: `me` is set once, at boot, and the probe is
 * not allowed to assign it (r_7b2f33ca). /api/usage/skill is overridden too,
 * so the success shape matches what the server would really answer a non-admin
 * — the failure judgement does not depend on it, but leaving an admin-shaped
 * scope in a non-admin run would mislead the next reader.
 */
let nonAdminRun = null;
const getNonAdmin = (chrome) =>
  (nonAdminRun ??= runSections(
    chrome,
    "usage_nonadmin",
    null,
    {
      "/api/auth/me": () => ({
        user: { id: "u_probe", handle: "probe-member", name: "Probe Member", role: "member" },
        rolesManagedExternally: false,
      }),
    },
    { skillScope: "self" },
  ));

async function run401(chrome, tag, failStage) {
  const tree = await makeTree(tag);
  trees.push(tree);
  const html = await readFile(await buildTree(tree), "utf8");
  const seen = [];
  const r = await runProbe({
    chrome,
    html,
    probe: USAGE_401_PROBE,
    cfg: { ...USAGE_CFG, failStage },
    routes: usageRoutes(seen),
    hash: "#rp_session=TOKA",
    // Two renders behind one boot. Measured: it still finishes at 6000.
    budget: 10000,
  });
  return { ...r, seen };
}

/** done + no stub holes + this key did not throw, for the two new probes. */
function keyOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  const s = r.result[key];
  assert.ok(s, `${key} did not report at all`);
  assert.equal(s.error, undefined, `${key} threw in the browser: ${s.error}`);
  assert.equal(s.found, true, `${key} did not report`);
  assert.equal(s.renderThrew, undefined, `${key}: renderUsage threw: ${s.renderThrew}`);
  return s;
}

// The wording each of the three new bars must carry, whole. Same rule as the
// constants at the top of this file: asserted entire, not by `includes`, so a
// tail appended to one of them is caught.
const BAR_SKILL_5XX = "评审用量加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_PROJ_5XX = "项目问题汇总加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_RUNS_5XX = "运行明细加载失败:服务暂时不可用,点「重试」重新加载";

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


// ===========================================================================
// bl_0753eed5-b4e — the three remaining loads. Up to this round /api/usage was
// the only one of the four read through api(); the other three were
// `load(path, fallback)`, and load() hands its fallback back on ANY failure.
// So a 500 on /api/usage/skill printed 期内暂无 skill 评审记录, a 500 on
// /api/usage/skill/projects printed <period>内暂无项目数据, and a 500 on
// /api/usage/skill/runs printed <period>内暂无运行 — three positive sentences
// about requests nobody was told had failed, on the page a cost review
// screenshots. One bar per DATA SOURCE (r_81b26342), so each gets its own.
// ===========================================================================

test("premise: with everything healthy the four sections render and no bar is painted", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getSections(gate.chrome);
  const s = keyOf(r, "s1");

  // Every "exactly one bar" and "exactly four bars" reading below is relative
  // to this: a run that started with bars already up could not tell a bar it
  // painted from one it inherited.
  assert.equal(s.totalBars, 0, "a healthy render paints nothing");
  assert.equal(s.skillLive, true);
  assert.equal(s.projLive, true);
  assert.equal(s.runsLive, true);
  assert.equal(s.schedTable, true);
  assert.equal(s.taskTable, true);
  assert.equal(s.zeroTokens, 0);
  assert.deepEqual([...pathsAt(r, 1)].sort(), [...FOUR].sort(), "all four endpoints asked");
  // The admin heading, from the server's own scope. The failure-path heading
  // asserted further down has to agree with this one.
  assert.equal(s.titleAll, true, "an admin sees 用户评审效率 on the success path");
  assert.equal(s.titleSelf, false);
});

// --- A1: one section down at a time. ----------------------------------------
// The shape of the whole round: a bar covers the section its own failed
// request feeds, and nothing else on the page moves.

for (const c of [
  {
    stage: 11, kind: "usage-skill", label: "/api/usage/skill",
    text: BAR_SKILL_5XX, under: "评审", live: "skillLive", empty: "skillEmpty",
    othersLive: ["projLive", "runsLive", "schedTable", "taskTable"],
  },
  {
    stage: 12, kind: "usage-projects", label: "/api/usage/skill/projects",
    text: BAR_PROJ_5XX, under: "项目问题汇总", live: "projLive", empty: "projEmpty",
    othersLive: ["skillLive", "runsLive", "schedTable", "taskTable"],
  },
  {
    stage: 13, kind: "usage-runs", label: "/api/usage/skill/runs",
    text: BAR_RUNS_5XX, under: "运行明细", live: "runsLive", empty: "runsEmpty",
    othersLive: ["skillLive", "projLive", "schedTable", "taskTable"],
  },
]) {
  test(`a 500 on ${c.label} paints its own bar and leaves the other three alone`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const r = await getSections(gate.chrome);
    const s = keyOf(r, "s" + c.stage);

    const bar = s.bars[c.kind];
    assert.equal(bar.n, 1, `exactly one ${c.kind} bar`);
    assert.equal(bar.text, c.text, "the wording, whole");
    assert.equal(bar.retry, true, "and it offers a retry");
    // WHICH heading it landed under. A bar built into the wrong section still
    // has the right id and the right wording; this is the only reading that
    // can tell them apart.
    assert.ok(
      String(bar.under).indexOf(c.under) >= 0,
      `the bar sits under ${c.under}, got ${bar.under}`,
    );

    // The lie that used to be printed here instead.
    assert.equal(s[c.empty], false, "the fallback's positive sentence is gone");
    assert.equal(s[c.live], false, "and no stale data is passed off as current");

    // Exactly one bar on the page — the other three sections did not acquire
    // one, which is the other half of "one bar per data source".
    assert.equal(s.totalBars, 1, "nothing else painted a bar");
    for (const k of Object.keys(s.bars)) {
      if (k !== c.kind) assert.equal(s.bars[k].n, 0, `${k} has no bar`);
    }
    for (const f of c.othersLive) assert.equal(s[f], true, `${f} still renders its own data`);
    assert.equal(s.zeroTokens, 0, "and the token tables still carry real totals");

    // All four requests really were issued on this stage, so "the others are
    // unaffected" is about four live responses, not about three skipped ones.
    assert.deepEqual([...pathsAt(r, c.stage)].sort(), [...FOUR].sort());
  });
}

test("all four down at once: four bars, four different wordings, ids not crossed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s14");

  assert.equal(s.totalBars, 4, "four bars and not one more");
  const texts = [];
  for (const k of ["usage-skill", "usage-projects", "usage-runs", "usage-tokens"]) {
    // n > 1 would mean two elements answer to the same id, which is how
    // getElementById binds one section's retry button to another's bar.
    assert.equal(s.bars[k].n, 1, `${k}: exactly one element with this id`);
    assert.equal(s.bars[k].retry, true, `${k}: has its retry`);
    assert.ok(s.bars[k].text && s.bars[k].text.length > 0, `${k}: has wording`);
    texts.push(s.bars[k].text);
  }
  assert.equal(new Set(texts).size, 4, "four distinct wordings, so no bar wrote into another");
  assert.equal(s.bars["usage-skill"].text, BAR_SKILL_5XX);
  assert.equal(s.bars["usage-projects"].text, BAR_PROJ_5XX);
  assert.equal(s.bars["usage-runs"].text, BAR_RUNS_5XX);
  assert.equal(s.bars["usage-tokens"].text, BAR_5XX);

  // Each under its own heading.
  assert.ok(String(s.bars["usage-projects"].under).indexOf("项目问题汇总") >= 0);
  assert.ok(String(s.bars["usage-runs"].under).indexOf("运行明细") >= 0);
  assert.ok(String(s.bars["usage-tokens"].under).indexOf("服务端任务 Token 消耗") >= 0);

  // Not one positive claim survives anywhere on the page.
  assert.equal(s.zeroTokens, 0, "no table claims a total of zero");
  assert.equal(s.skillEmpty, false);
  assert.equal(s.projEmpty, false);
  assert.equal(s.runsEmpty, false);
  for (const k of Object.keys(s.bars)) {
    for (const lie of LIES) {
      assert.ok(String(s.bars[k].text).indexOf(lie) < 0, `${k} claims ${lie}`);
    }
  }
});

test("an admin whose skill load failed still sees 用户评审效率, not 我的评审用量", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s11");

  // The old fallback was `{ rows: [], scope: "self" }`, so the heading on the
  // failure path came from a made-up value: an admin whose request failed was
  // told the numbers below were their own. Now the heading comes from the
  // local admin flag, read before any await — and the server sets scope from
  // exactly that same fact (rest-api.ts's /api/usage/skill handler).
  assert.equal(s.titleAll, true);
  assert.equal(s.titleSelf, false, "the fallback's scope no longer decides whose page this is");
});

test("non-admin: the two admin-only sections are absent, and nothing says they failed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getNonAdmin(gate.chrome);
  const s = keyOf(r, "s1");

  // The negative control for the whole round: "not an admin" and "it failed"
  // have to stay two different faces. The old code used the same {rows:[]}
  // value for both.
  assert.deepEqual(
    [...pathsAt(r, 1)].sort(),
    ["/api/usage", "/api/usage/skill"],
    "the two admin-only endpoints are never even asked",
  );
  assert.equal(s.totalBars, 0, "and nothing painted a failure");
  assert.equal(s.projHead, false, "项目问题汇总 is absent entirely, heading included");
  assert.equal(s.runsHead, false, "运行明细 too");
  assert.equal(s.skillLive, true, "while the section a non-admin may see renders");
  assert.equal(s.schedTable, true);
});

test("non-admin: a failed skill load says 我的评审用量, and still no admin requests", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getNonAdmin(gate.chrome);
  const s = keyOf(r, "s11");

  assert.equal(s.bars["usage-skill"].n, 1, "the one section they can see says it failed");
  assert.equal(s.bars["usage-skill"].text, BAR_SKILL_5XX);
  assert.equal(s.titleSelf, true, "and it is still their own page");
  assert.equal(s.titleAll, false);
  assert.equal(s.skillEmpty, false, "no 期内暂无 skill 评审记录 on a failure");
  // Still no bars for the sections that were never requested.
  assert.equal(s.bars["usage-projects"].n, 0);
  assert.equal(s.bars["usage-runs"].n, 0);
  assert.deepEqual([...pathsAt(r, 11)].sort(), ["/api/usage", "/api/usage/skill"]);
});

// --- A5b/c/d: a 401 on each sub endpoint. -----------------------------------

for (const c of [
  { stage: 17, tag: "ug401_skill", label: "/api/usage/skill", after: ["/api/usage", "/api/usage/skill"] },
  {
    stage: 18, tag: "ug401_proj", label: "/api/usage/skill/projects",
    after: ["/api/usage", "/api/usage/skill", "/api/usage/skill/projects"],
  },
  { stage: 19, tag: "ug401_runs", label: "/api/usage/skill/runs", after: FOUR },
]) {
  test(`a 401 on ${c.label} stops the chain there and paints no banner`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    // Its own run: api() clears the token and nulls `me` on a 401, so isAdmin()
    // answers false from then on and no later stage in the same run could
    // issue the admin requests at all. Putting the session back from the probe
    // is not allowed (r_7b2f33ca), so this is three runs rather than three
    // stages.
    const r = await run401(gate.chrome, c.tag, c.stage);

    const healthy = keyOf(r, "healthy");
    assert.equal(healthy.totalBars, 0, "premise: the section was healthy going in");
    assert.equal(healthy.skillLive, true);

    const s = keyOf(r, "failed");
    // The login overlay is already covering the view; an HTTP banner under it
    // would only mislead, and its retry could earn nothing but another 401.
    assert.equal(s.totalBars, 0, "no bar under the login gate");
    // Everything after the 401 is skipped — painting three more empty states
    // behind a login overlay would be three more sentences that are not true.
    assert.deepEqual(pathsAt(r, c.stage), c.after, "the requests after the 401 never went out");
    // And #usage is simply left as it was.
    assert.equal(s.skillLive, true, "the previous stage's content is left alone");
    assert.equal(s.skillEmpty, false);
    assert.equal(s.projEmpty, false);
    assert.equal(s.runsEmpty, false);
    assert.deepEqual(r.result.rejections, []);
  });
}

// --- A6: the retries. -------------------------------------------------------

test("each bar's retry re-asks its own endpoint, and a healthy one clears the page", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getSections(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const before = keyOf(r, "s15");
  assert.equal(before.totalBars, 4, "premise: all four started from the failure state");

  for (const [key, kind] of [
    ["retrySkill", "usage-skill"],
    ["retryProjects", "usage-projects"],
    ["retryRuns", "usage-runs"],
  ]) {
    const o = r.result[key];
    assert.ok(o, `${key} did not report`);
    assert.equal(o.hadButton, true, `${kind}: premise: there was a button to press`);
    assert.equal(o.timedOut, undefined, `${kind}: the retry never reached its endpoint`);
    assert.ok(o.delta >= 1, `${kind}: the click really went back to the server`);
  }

  // The last click happens with the stub healthy again, so it has to clear the
  // whole section — all four bars, because one retry re-runs the whole render.
  const after = r.result.retryRuns.after;
  assert.ok(after, "the post-retry snapshot was taken");
  assert.equal(after.totalBars, 0, "the bars are gone");
  assert.equal(after.skillLive, true, "and all four sections have their data back");
  assert.equal(after.projLive, true);
  assert.equal(after.runsLive, true);
  assert.equal(after.schedTable, true);
  assert.equal(after.zeroTokens, 0);
  // Nothing polls #usage, so the clicks are the only thing that can have
  // turned one state into the other.
  assert.deepEqual(r.result.rejections, []);
});


/**
 * L1 — a STATUS-LOCKING case, with no discriminating power for this round.
 *
 * WHAT ITS PREMISE IS NOW. When this was written, "a valid token +
 * /api/auth/me failing with something that is not a 401 + a navigation to
 * #usage" was a state a READER could get into: init() caught any failure with
 * `catch { me = null; }` and left the token alone, and showAuth() only puts a
 * class on the gate — it did not stop showView. That route is closed:
 * showView now returns before anything renders when there is no identity, and
 * init() either retries or drops the token. dom-boot.test.mjs (A12) is where
 * the navigation half is judged, and its M1 control is the one that fails if
 * the guard goes.
 *
 * What this case still reaches, and why it is still worth running: the probe
 * calls renderUsage() DIRECTLY, so it bypasses showView and exercises the
 * function itself with `me === null`. That is now a DEFENSIVE property rather
 * than a user-reachable one — renderUsage must not throw, and must still
 * report a failed load, if it is ever called without an identity. The heading
 * it picks in that state is recorded below, not endorsed, and it is no longer
 * a symptom anyone can see.
 *
 * READ THIS BEFORE CITING THE CASE — its two halves have different strengths,
 * measured by running this exact probe against the a803731 build:
 *
 *   the heading half (titleSelf / titleAll) is IDENTICAL on the baseline:
 *   titleSelf=true, titleAll=false there too, because the old fallback's
 *   `scope: "self"` produced the same heading in this same state. It has NO
 *   discriminating power for this round and must not be cited as evidence that
 *   the heading plan works — that is what "an admin whose skill load failed
 *   still sees 用户评审效率" plus its control do. What it pins is that the
 *   round did not quietly move the state in either direction, and it is where
 *   the pool item about fixing it starts.
 *
 *   the bar half (bars / skillEmpty) DOES discriminate: the baseline answers
 *   0 bars and skillEmpty=true here, because load() swallowed the 500. So a
 *   failure is now reported even on a page with no session loaded.
 *
 * The heading is deliberately recorded rather than endorsed. It is still the
 * wrong word for an administrator; what changed is that nothing on the page
 * can navigate into the state that shows it, so it is now a property of a
 * function called out of band rather than something a reader meets.
 */
let meDownRun = null;
const getMeDown = (chrome) =>
  (meDownRun ??= runSections(chrome, "usage_medown", null, {
    "/api/auth/me": () => rawResponse(500, "application/json", JSON.stringify({ error: "down" })),
  }));

test("defensive: renderUsage called with no identity still reports the failed load", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMeDown(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, []);
  // The condition under test, stated rather than assumed: `me` never loaded.
  // Every other run in this file asserts the opposite.
  assert.equal(r.result.booted, false, "premise: /api/auth/me really did fail");

  const s = r.result.s11;
  assert.equal(s.error, undefined, `s11 threw: ${s.error}`);
  assert.equal(s.renderThrew, undefined, "a missing session does not break the render");
  // The part that IS this round's: the failure is still reported, as a bar,
  // instead of the old 期内暂无 skill 评审记录.
  assert.equal(s.bars["usage-skill"].n, 1, "the failure is still reported");
  assert.equal(s.skillEmpty, false, "and not as an empty state");
  // The part that is NOT: the heading. Recorded, not endorsed — and no longer
  // reachable by navigating, only by calling renderUsage directly as here.
  assert.equal(s.titleSelf, true, "status quo: isAdmin() is false while me is null");
  assert.equal(s.titleAll, false);
  // And the two admin-only sections are absent for the same reason (L2).
  assert.equal(s.projHead, false);
  assert.equal(s.runsHead, false);
});

// ===========================================================================
// bl_7b5e04af-bcc: the two sevBadge call sites inside renderUsage.
//
// What was missing, and it was not the function. `sevBadge` itself has an
// import suite next door (test/render-jobs.test.mjs) with its own mutation
// controls. What nothing reached was the RENDER PATH: the problem table's
// severity cell and the run detail table's severity cell. Both tables hung
// off arrays the fixture left empty, so on every DOM case in this file the
// two tables took their empty branch and those two <td>s never entered the
// DOM at all. A source count can say the call is written; only a render can
// say it is executed and that its output is what lands on the page.
//
// Why it matters on these two in particular: the data behind them is
// SkillFinding, and the read side does not re-validate severity — the sql,
// mongo and file repositories all hand the stored array straight back (the
// comment above sevBadge in src/render-jobs.mjs names the same three). So a
// value from outside the vocabulary, prototype keys included, can reach these
// cells; they are one of that path's landing points on the front end.

// The five detail rows' badges, row by row. Written out HERE, by hand, rather
// than computed from the code under test (r_a145da0e): an expectation taken
// from sevBadge() would stay green with sevBadge() broken.
//
// The four legal values are defined authoritatively in
// packages/server/src/api/rest-api.ts, by
//     const SEVERITIES: readonly Severity[]
// — that one, not the copy in config.ts (different order) and not the Set at
// the top of prompt.ts. Kept hand-written on the web side instead of reading
// across packages (r_b1e2d2fa). The cost, stated: change the vocabulary on the
// server and nothing here turns red by itself.
//
// Overlapping test/render-jobs.test.mjs's SEV_BADGE_EXPECT is deliberate and
// they are not merged: that one imports the function and calls it, this one
// reads elements a browser rendered, and the two judge different halves. (It
// also lives in a *.test.mjs, so importing it would drag its cases in — see
// the head of usage-fixture.mjs.) Change one of the four words and both have
// to be changed.
//
// The fifth row is the out-of-vocabulary sample. Its `cls` is what the browser
// hands back after PARSING: the template writes sev-&lt;b&gt;x&lt;/b&gt; and
// the HTML parser turns the entities in the attribute value back.
const SEV_ROWS = [
  { cls: "sev sev-critical", text: "致命" },
  { cls: "sev sev-major", text: "严重" },
  { cls: "sev sev-minor", text: "次要" },
  { cls: "sev sev-info", text: "提示" },
  { cls: "sev sev-<b>x</b>", text: "<b>x</b>" },
];

// Stage 30: keys that live on Object.prototype, which must come back verbatim.
const SEV_PROTO_ROWS = [
  { cls: "sev sev-constructor", text: "constructor" },
  { cls: "sev sev-toString", text: "toString" },
];

// The sentence each empty branch prints. These are scripts/build.mjs's own
// wording in projectSection / runsSection; change it there and change it here.
const EMPTY_PROBS = "这些运行只上报了问题数量,没有明细(旧版 skill)。";
const EMPTY_FINDS = "该运行没有上报问题明细。";

/**
 * Why these are two cases and not one.
 *
 * node:test abandons a case at its first failing assertion (r_5032e706), so
 * folded together, U1 and U2 below would both be "the first deepEqual went
 * red" and which call site broke could only be inferred from the order the
 * assertions happen to be in. Split, the attribution is structural. They share
 * the one getSections() run, so the second case costs no extra Chrome.
 */
for (const c of [
  {
    what: "项目问题汇总", field: "projDetail", empty: EMPTY_PROBS,
    where: "projectSection 的问题明细表",
  },
  {
    what: "运行明细", field: "runsDetail", empty: EMPTY_FINDS,
    where: "runsSection 的 findings 表",
  },
]) {
  test(`${c.what}:明细表的严重度列逐行渲染成中文徽章`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const s = keyOf(await getSections(gate.chrome), "s1");
    const d = s[c.field];

    // The premise. Without these three the row-by-row comparison below would
    // degenerate into 0 === 0 whenever the table did not render — which is
    // exactly the state these cells were in before this round.
    assert.equal(d.found, true, `${c.where}所在的卡片没找到`);
    assert.equal(d.hasTable, true, `${c.where}渲染的该是明细表,不是空态那一支`);
    assert.ok(!d.html.includes(c.empty), `走了空态分支: ${d.html}`);

    // The judgement. A page-wide substring search is bound to be green here:
    // the project cards carry four hard-coded badges in their summary, and
    // the other detail table has a column of its own (t_9fcf608c).
    assert.deepEqual(d.cells, SEV_ROWS, `严重度列: ${d.html}`);

    // A diagnostic premise, NOT independent coverage: it goes red to the same
    // degradation as the line above (the TEXT interpolation losing its
    // escaping), and this round builds no mutation of its own for it. Note
    // what this case does NOT judge: the CLASS interpolation. <b>x</b> cannot
    // reach it — the attribute value is in double quotes and angle brackets
    // do not close it early, so both a escaping and a non-escaping build
    // produce the same class here. That half is guarded by
    // render-jobs.test.mjs's "sevBadge: class 插值点的注入不会把属性提前闭合"
    // and by dom-scan-detail.test.mjs's control MS6.
    assert.equal(d.kids, SEV_ROWS.length, `每格该只有那一个徽章: ${d.html}`);
  });
}

/**
 * Stage 30 — prototype keys, on both tables at once.
 *
 * Folding the two tables into ONE case is right here and wrong above: the
 * mutation that can flip this (U3) edits sevBadge's own definition, so both
 * tables go red together and splitting them would attribute nothing.
 *
 * These rows do NOT come from the fixture's default export; they are served
 * only on this stage. usage-fixture.mjs says why (test/baseline-usage.mjs
 * drives a build of an older commit off the same stub, and that build answers
 * these keys differently).
 */
test("原型上的键名在两张明细表里都原样回显,不把函数源码印上屏", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = keyOf(await getSections(gate.chrome), "s30");

  for (const [name, d] of [["项目问题汇总", s.projDetail], ["运行明细", s.runsDetail]]) {
    assert.equal(d.found, true, `${name}:卡片没找到`);
    assert.equal(d.hasTable, true, `${name}:渲染的该是明细表`);
    assert.deepEqual(d.cells, SEV_PROTO_ROWS, `${name} 的严重度列: ${d.html}`);
    // Under a bare property lookup these two cells read
    // "function Object() { [native code] }" and
    // "function toString() { [native code] }". Checked over the whole card:
    // a function body is just as bad whichever cell it lands in.
    assert.ok(!d.html.includes("native code"), `${name}:函数源码上屏了: ${d.html}`);
    assert.ok(!d.html.includes("function Object"), `${name}: ${d.html}`);
  }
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
  // A consequence worth naming, and it CHANGED this round. With no bar built
  // there is nothing for the wording write to write into. That write used to
  // be a bare getElementById(...).textContent and renderUsage died on it; it
  // now goes through bindUsageBar, which checks the element before writing —
  // so the render runs to the end and wrapTables and the 规则贡献 bindings
  // after it still happen. The lie above is still the lie; what this line
  // records is that one missing bar no longer takes half of #usage down with
  // it. (That guard has no other witness: on the production path every err
  // that reaches bindUsageBar has had its bar rendered.)
  assert.equal(s.renderThrew, undefined, "a missing bar no longer kills the rest of the render");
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
  // Anchored on the end of the assembly expression and the first of the four
  // binding calls. The old anchor was `+ runsSection();` followed by
  // `if (usageErr) {`, and that block is gone: the four bars share one
  // binding helper now (r_ad8f9627 — move the test's anchor, not the shape of
  // the code it is judging).
  needle: '          + runsSection();\n        // 四条 bar 的文案与重试',
  replacement:
    "          + runsSection();\n" +
    '        if (usageErr) document.querySelector("#usage").innerHTML = tokenTables;\n' +
    '        // 四条 bar 的文案与重试',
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
  // The write moved into bindUsageBar this round, so the anchor moved with it.
  // It also got STRONGER by moving: one mutated line now covers all four
  // #usage bars at once, which is the same reason the helper exists.
  needle: "        if (txt) txt.textContent = jobsErrorText(err, kind);\n",
  replacement: "        if (txt) txt.innerHTML = jobsErrorText(err, kind);\n",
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

// ---------------------------------------------------------------------------
// Negative controls for the three new bars. Resident, one mutation each, and
// each one measured red before being written down (r_d21ad237).

/**
 * N1: the skill catch goes back to the old swallowing fallback.
 *
 * This is literally the line the round removes, put back: `load()` handed
 * `{ rows: [], scope: "self" }` back on any failure, so a 500 printed
 * 期内暂无 skill 评审记录 AND told an admin the numbers were their own.
 *
 * Not "delete the early return in skillSection" — on the failure path `skill`
 * is null now, so deleting the guard throws instead of rendering the empty
 * state, which demonstrates a different bug than the one this round is about.
 */
const N1 = {
  file: (tree) => tree.buildMjs,
  needle: "          skillErr = e;\n",
  replacement: '          skill = { rows: [], scope: "self" };\n',
};

test("negative control: the old skill fallback brings back 期内暂无 skill 评审记录", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "ug_n1", N1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s11;
  assert.equal(s.error, undefined, `s11 threw: ${s.error}`);
  assert.equal(s.skillEmpty, true, "the positive sentence is back on a failed request");
  assert.equal(s.bars["usage-skill"].n, 0, "and nothing says the request failed");
  // The second half of the same fallback: scope "self" decided the heading, so
  // an admin was told the empty numbers below were their own.
  assert.equal(s.titleSelf, true, "the fallback's scope decides whose page this is again");
  assert.equal(s.titleAll, false);
});

/**
 * N2: the runs bar is built inside projectSection instead of runsSection.
 *
 * Which container a bar lands in is a runtime fact no source assertion can
 * reach: the ids are right, the wording is right, and `jobsErrorBarHtml` is
 * still called once per kind — the roster in build.test.mjs stays green. Only
 * a render can say the bar is sitting under the wrong heading.
 */
const N2 = {
  file: (tree) => tree.buildMjs,
  needle: 'if (projectsErr) return \\`<h3>项目问题汇总</h3>\\` + jobsErrorBarHtml("usage-projects");',
  replacement: 'if (projectsErr) return \\`<h3>项目问题汇总</h3>\\` + jobsErrorBarHtml("usage-runs");',
};

test("negative control: a bar built into the neighbouring section is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "ug_n2", N2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  // Projects alone down: its section now flies the runs bar.
  const s12 = r.result.s12;
  assert.equal(s12.error, undefined, `s12 threw: ${s12.error}`);
  assert.equal(s12.bars["usage-projects"].n, 0, "the section that failed has no bar of its own");
  assert.equal(s12.bars["usage-runs"].n, 1, "and the runs bar turned up where it does not belong");
  assert.ok(
    String(s12.bars["usage-runs"].under).indexOf("项目问题汇总") >= 0,
    "under the wrong heading",
  );
  // All four down: now TWO elements answer to #usage-runs-error, which is how
  // one section's retry button ends up wired to another section's bar.
  const s14 = r.result.s14;
  assert.equal(s14.error, undefined, `s14 threw: ${s14.error}`);
  assert.equal(s14.bars["usage-runs"].n, 2, "two elements share one id");
  assert.equal(s14.bars["usage-projects"].n, 0);
});

/**
 * N3: the 401 guard is removed from the projects catch.
 *
 * Each of the three catches needs its own control: a guard present in two of
 * them and missing in the third is a state no other case can see.
 */
const N3 = {
  file: (tree) => tree.buildMjs,
  needle:
    '            if (e && e.message === "unauthorized") return;\n' +
    "            projectsErr = e;\n",
  replacement: "            projectsErr = e;\n",
};

test("negative control: without the projects 401 guard the chain runs on under the login gate", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const tree = await makeTree("ug_n3");
  trees.push(tree);
  await mutate(tree.buildMjs, N3.needle, N3.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  const seen = [];
  const r = await runProbe({
    chrome: gate.chrome,
    html,
    probe: USAGE_401_PROBE,
    cfg: { ...USAGE_CFG, failStage: 18 },
    routes: usageRoutes(seen),
    hash: "#rp_session=TOKA",
    budget: 10000,
  });
  r.seen = seen;

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.failed;
  assert.equal(s.error, undefined, `the 401 stage threw: ${s.error}`);
  // The request after the 401 goes out anyway...
  assert.deepEqual(
    [...pathsAt(r, 18)].sort(),
    [...FOUR].sort(),
    "the runs request is issued behind the login overlay",
  );
  // ...and an HTTP banner is painted under the login gate.
  assert.equal(s.totalBars, 1, "a banner lands under the overlay");
});

/**
 * N4: the failure heading is pinned back to 我的评审用量.
 *
 * The only case that can tell heading plan (a) from what the old fallback did:
 * every other reading on the failure path is identical either way.
 */
const N4 = {
  file: (tree) => tree.buildMjs,
  needle: 'admin ? "用户评审效率" : "我的评审用量"',
  replacement: '"我的评审用量"',
};

test("negative control: a failure heading that ignores admin is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "ug_n4", N4);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s11;
  assert.equal(s.error, undefined, `s11 threw: ${s.error}`);
  assert.equal(s.bars["usage-skill"].n, 1, "premise: the bar is still painted");
  assert.equal(s.titleAll, false, "the admin heading is gone");
  assert.equal(s.titleSelf, true, "and an admin is told these are their own numbers");
});

/**
 * N5: one of the four binding calls is deleted.
 *
 * The bar is still built, so it is still there and still has a retry button —
 * it just says nothing and does nothing. build.test.mjs's roster of
 * bindUsageBar calls catches the deletion in source; this is what it looks
 * like on the page, and it is also the only thing that proves the roster is
 * guarding something real.
 */
const N5 = {
  file: (tree) => tree.buildMjs,
  needle: '        bindUsageBar("usage-runs", runsErr);\n',
  replacement: "",
};

test("negative control: a bar whose binding is missing is blank and dead", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "ug_n5", N5);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s13;
  assert.equal(s.error, undefined, `s13 threw: ${s.error}`);
  assert.equal(s.bars["usage-runs"].n, 1, "the bar is built either way");
  assert.equal(s.bars["usage-runs"].text, "", "but it carries no wording at all");
  // And the button does nothing: the retry click never reaches the endpoint.
  const o = r.result.retryRuns;
  assert.equal(o.hadButton, true, "there is still a button to press");
  assert.equal(o.timedOut, true, "and pressing it sends nothing");
  assert.equal(o.delta, 0);
});

/**
 * U1 / U2 — the two call sites, one mutation each.
 *
 * Only ONE of the two is reverted at a time. That is the point: each call
 * site has to carry its own runtime evidence, rather than leaning on "the
 * function was proved elsewhere" (r_a6b648c4). Each control therefore also
 * asserts that the OTHER table is untouched.
 *
 * `scope` is used rather than a whole-file needle: dom-harness's FN_DECL only
 * matches `function name(` declarations, and the two tables live in
 * projectSection / runsSection, which are arrow functions and cannot be
 * sliced — renderUsage, which contains both, can. (Measured before writing
 * this: both anchors resolve to exactly one hit inside renderUsage, and one
 * hit in the whole file too.) scripts/build.mjs is itself a template literal,
 * so the interpolation reads \${ in the source and the needle carries the
 * backslash.
 *
 * `esc` is the replacement because it is what the neighbouring cells in those
 * same rows already call (esc(pr.title), esc(f.title)) — the cell keeps its
 * text and loses only the badge, which is the degradation being modelled.
 */
const U1 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "renderUsage", needle: "<td>\\${sevBadge(pr.severity)}</td>" },
  replacement: "<td>\\${esc(pr.severity)}</td>",
};
const U2 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "renderUsage", needle: "<td>\\${sevBadge(f.severity)}</td>" },
  replacement: "<td>\\${esc(f.severity)}</td>",
};

for (const c of [
  { tag: "ug_u1", mut: U1, what: "项目问题汇总", mine: "projDetail", other: "runsDetail", othern: "运行明细" },
  { tag: "ug_u2", mut: U2, what: "运行明细", mine: "runsDetail", other: "projDetail", othern: "项目问题汇总" },
]) {
  test(`negative control: ${c.what}那一格不再调 sevBadge,逐行比对就抓得到`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const r = await runSections(gate.chrome, c.tag, c.mut);

    assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
    const s = r.result.s1;
    assert.equal(s.error, undefined, `s1 threw: ${s.error}`);
    assert.equal(s.renderThrew, undefined, `s1: renderUsage threw: ${s.renderThrew}`);

    // The mutation really landed: the table is still there, the cell just no
    // longer holds a badge. Without this, "it went red" could mean nothing
    // was changed at all.
    const d = s[c.mine];
    assert.equal(d.hasTable, true, "表还在,只是那一格不再是徽章");
    assert.equal(d.cells.length, SEV_ROWS.length, `行数没变: ${d.html}`);
    assert.ok(d.cells.every((x) => x === null), `这一列一个徽章都不该剩下: ${d.html}`);

    // And the other call site is untouched — this is the cross-check.
    assert.deepEqual(s[c.other].cells, SEV_ROWS, `${c.othern}那一列不该受牵连`);
  });
}

/**
 * U3 — sevBadge's own lookup falls back to a bare property access, i.e. the
 * way the baseline commit wrote it. Anchored on the DEFINITION, so it edits
 * src/render-jobs.mjs; that file is not a template literal, so the needle's
 * ${ carries no backslash.
 *
 * dom-scan-detail.test.mjs's control MS4 is the same edit, byte for byte, and
 * this is NOT a duplicate of it. MS4 shows that sevBadge's prototype guard has
 * discriminating power, reading `li .sev` inside the scan-detail modal. This
 * one shows that the prototype judgement on the #usage detail tables really
 * reads the output of THIS render path. Different fixture, different probe,
 * different place in the DOM; they merely happen to flip on the same single
 * edit. Do not merge them away.
 */
const U3 = {
  file: (tree) => tree.renderJobs,
  needle: {
    scope: "sevBadge",
    needle: "${escHtml(Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev)}",
  },
  replacement: "${escHtml(SEV_LABEL[sev] || sev)}",
};

test("negative control: 查表退回裸属性访问,两张明细表都把函数源码印上屏", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runSections(gate.chrome, "ug_u3", U3);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s30 = r.result.s30;
  assert.equal(s30.error, undefined, `s30 threw: ${s30.error}`);
  assert.equal(s30.renderThrew, undefined, `s30: renderUsage threw: ${s30.renderThrew}`);

  for (const [name, d] of [["项目问题汇总", s30.projDetail], ["运行明细", s30.runsDetail]]) {
    // The mutation landed.
    assert.ok(d.html.includes("native code"), `${name}:变异没生效,这条对照什么也证明不了: ${d.html}`);
    // And the judgement flips. Both sides are {cls,text} arrays of the same
    // length, so this is a comparison and not a shape mismatch (r_a39133f0).
    assert.equal(d.cells.length, SEV_PROTO_ROWS.length, `${name}:行数该不变`);
    assert.notDeepEqual(d.cells, SEV_PROTO_ROWS, `${name} 的严重度列该变了: ${d.html}`);
  }

  // The other half of "strictly better": legal values, and an out-of-
  // vocabulary value that is NOT on Object.prototype, read the same under
  // both spellings. That is the runtime evidence that the guard buys
  // something and costs nothing.
  const s1 = r.result.s1;
  assert.equal(s1.error, undefined, `s1 threw: ${s1.error}`);
  assert.deepEqual(s1.projDetail.cells, SEV_ROWS, "合法值与非原型键的非法值两版同输出");
  assert.deepEqual(s1.runsDetail.cells, SEV_ROWS);
});
