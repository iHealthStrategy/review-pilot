/**
 * Runtime DOM judgements for the #schedules section's load-failure state.
 *
 * The bug: refresh() called `renderSchedules(await load("/api/schedules",
 * []))`, and `load()` hands its fallback back on ANY failure. renderSchedules
 * turns [] into "暂无定时扫描。点上方 + 新建定时扫描…" — so a reader with ten
 * live scans was told, every five seconds, that they had none, and invited to
 * create another. Nothing short of a real render can tell that apart from
 * "you genuinely have none", which is why these judgements live here rather
 * than in a source assertion: the empty state and the failure state produced
 * byte-identical DOM.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { SCHEDULES_PROBE, SCHEDULES_RETRY_PROBE } from "./dom-probes.mjs";

// Canaries: ten characters, each at byte 0 of its body. V8's SyntaxError
// quotes only the first ten characters of what it failed to parse, so a canary
// placed any later could not be detected even if it did leak.
const C500 = "CANARY500X";
const C200 = "CANARY200X";
// The 4xx branch passes the server's own wording through. No double quote, for
// the reason spelled out in dom.test.mjs and dom-tokens.test.mjs: under M5 the
// same text is written with innerHTML instead of textContent, and a quote
// would close the attribute early — whether the selector then matched would
// depend on the parser's error recovery rather than on the mutation.
const C4XX = "<b data-probe=x>BOOM</b>";
const NOT_JSON = " <!DOCTYPE html><html>proxy</html>";

// Obviously fake and shaped like nothing real.
const FAKE_SCHED = {
  id: "sch_fake_1", name: "probe-sched", repoFullName: "acme/probe",
  branches: ["main"], timeOfDay: "03:00", timezone: "UTC",
  delivery: { type: "none" }, enabled: true, running: false,
};

const SUBJ = "定时扫描列表加载失败:";
const EMPTY_TEXT = "暂无定时扫描";

/**
 * Stage numbers are stub selectors, not an order: the server keeps whichever
 * one it was last told (dom-harness.mjs), and the probe drives the sequence
 * explicitly. That is why the healthy-empty-list stage is 9 even though the
 * probe visits it between 6 and 7 — inserting it as a number would have
 * renumbered judgements that have nothing to do with it.
 */
function scheduleRoutes() {
  return {
    // #jobs stays healthy everywhere except the both-down stage. Any other
    // failure here would advance loadJobs's backoff, which this file asserts
    // #schedules does NOT touch.
    "/api/jobs": (_req, state) => {
      return state.stage === 7
        ? rawResponse(503, "application/json", '{"error":"both down"}')
        : [];
    },
    "/api/schedules": (_req, state) => {
      switch (state.stage) {
        // 503 is the only failure this endpoint produces naturally:
        // rest-api.ts:1714 throws HttpError(503, "schedule store not
        // available") and nothing else on the list path raises a 4xx.
        case 1:
        case 2: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        // Everything below 503 has to be forged with rawResponse. That is a
        // real limit on what this file proves — see the report's sample-blind-
        // spot note — not a shortcut.
        case 3: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 4: return rawResponse(404, "application/json", "{}");
        case 5: return rawResponse(200, "text/html; charset=utf-8", C200 + NOT_JSON);
        case 6: return [FAKE_SCHED];
        case 7: return rawResponse(503, "application/json", '{"error":"both down"}');
        case 8: return rawResponse(401, "application/json", '{"error":"nope"}');
        default: return [];   // stage 9: healthy, and genuinely empty
      }
    },
  };
}

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runScenario(chrome, tag, mutation, opts) {
  const o = opts || {};
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  const r = await runProbe({
    chrome,
    html,
    probe: o.probe || SCHEDULES_PROBE,
    routes: scheduleRoutes(),
    hash: "#rp_session=TOKA",
    // Twelve stages behind one boot. The default 8000 is sized for a single
    // render.
    budget: o.budget || 24000,
  });
  return { r };
}

let mainRun = null;
const getRun = (chrome) => (mainRun ??= runScenario(chrome, "sched", null));

/** done + no stub holes + this stage did not throw. Every case opens with it. */
function stageOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  const s = r.result[key];
  assert.equal(s.error, undefined, `${key} threw in the browser: ${s.error}`);
  assert.equal(s.found, true, `${key} did not report`);
  return s;
}

// ---------------------------------------------------------------------------
// The judgements.
// ---------------------------------------------------------------------------

test("a 503 shows an error bar, and never the empty state", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s1");

  assert.equal(s.bar, true, "a failed load has to say it failed");
  assert.equal(s.empty, false, `the section must not claim there are no scans: ${s.html}`);
  assert.equal(s.table, false);
  assert.equal(s.retry, true, "and it has to offer a way back");
  assert.equal(s.barAria, "polite", "the bar announces itself to a screen reader");
  assert.equal(s.barText, SUBJ + "服务暂时不可用,稍后自动重试");
  // rest-api.ts hands an unclassified exception's own text back on a 500, and
  // that can carry a connection string's password or an internal hostname.
  assert.ok(!s.html.includes(C500), "the 503 body leaked into #schedules");
});

test("the first paint goes straight from 加载中 to the bar, never through the empty state", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = (await getRun(gate.chrome)).r;
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const tl = r.result.timeline;

  // A MutationObserver installed before the first render lands, so this is the
  // real sequence and not a reading taken afterwards.
  assert.equal(tl[0], "loading", `the section starts on its static loading div: ${tl}`);
  assert.equal(tl[1], "bar", `the first failure must paint the bar next: ${tl}`);
  // The judgement with teeth: the empty state is never reached from a
  // failure. It is NOT "empty never appears" — s6b is a healthy empty list,
  // where saying "暂无定时扫描" is the truth and has its own case. So the
  // judgement is ordering: the first time the words appear at all must come
  // after the list has successfully rendered once.
  const firstTable = tl.indexOf("table");
  const firstEmpty = tl.indexOf("empty");
  assert.ok(firstTable > 0, `premise: the list rendered at some point: ${tl}`);
  assert.ok(
    firstEmpty === -1 || firstEmpty > firstTable,
    `the empty state was shown before the list had ever loaded: ${tl}`,
  );
});

test("repeated failures rewrite the bar's wording and do not rebuild it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s2");

  // NOT a DOM snapshot comparison: the bar renders the same bytes whether it
  // was rewritten or rebuilt, so a snapshot would be green either way. The
  // judgement is node identity, carried across the serialisation boundary by
  // a mark the probe wrote onto the node itself.
  assert.equal(s.focusedFirst, true, "premise: the probe really did hold focus");
  assert.equal(s.sameNode, true, "the retry button is the same node two ticks later");
  assert.equal(s.retryMark, "m1", "...and it still carries the probe's own mark");
  assert.equal(s.bar, true);
  // Which is what it is FOR: a bar rebuilt every 5s takes the button out from
  // under a finger, and a keyboard user can never reach it.
  assert.equal(s.activeId, "schedules-error-retry", "focus survived two more failures");
});

test("a failure does not steal focus from somewhere else on the page", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s2b");

  assert.equal(s.focusedOther, true, "premise: focus really did start elsewhere");
  assert.equal(s.bar, true, "premise: the failure really did repaint the wording");
  assert.equal(
    s.activeId,
    "open-schedule-modal",
    "a background poll failing must not yank the caret out of what the reader is doing",
  );
});

test("a 4xx shows the server's own wording as text, never as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s3");

  assert.equal(s.bar, true);
  assert.equal(s.empty, false);
  assert.ok(s.barText.startsWith(SUBJ), s.barText);
  // Both halves, and not one assertion said twice: the first alone would pass
  // if the wording were dropped entirely, the second alone if it were rendered
  // as text AND as an element.
  assert.ok(s.barText.includes(C4XX), "the server's wording really is shown");
  assert.equal(s.probeEls, 0, "...and it did not become an element");
});

test("a 4xx with no detail at all still names the failure", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s4");

  assert.equal(s.bar, true);
  assert.equal(s.empty, false);
  // The whole string is ours here (there is no server detail to echo), so it
  // is pinned exactly. The " for /api/schedules" tail is httpErrorMessage's
  // long-standing wording, reaching #schedules for the first time this round;
  // whether an API path belongs on a user-facing bar at all is its own pool
  // item, deliberately not settled here.
  assert.equal(s.barText, SUBJ + "HTTP 404 for /api/schedules");
});

test("a 200 whose body is not JSON reads as a format error, not a network one", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s5");

  assert.equal(s.bar, true);
  assert.equal(s.empty, false, "a proxy's HTML page is not an empty list");
  assert.equal(s.table, false);
  // fu_60caad52: before that fix this read "网络连接失败" — the reader's network
  // blamed for a server that was up and answering with something else.
  assert.equal(s.barText, SUBJ + "服务返回格式异常,稍后自动重试");
  assert.ok(!s.html.includes(C200), "the non-JSON body leaked into #schedules");
});

test("a network failure reads as a network failure", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s5b");

  // The stub server cannot produce this: its routes return responses and
  // cannot drop a connection, and an unrouted path would land in
  // state.unmatched, which stageOf asserts is empty. So the probe replaces
  // window.fetch for this one stage, narrowed to /api/schedules and restored
  // in a finally.
  assert.equal(s.bar, true);
  assert.equal(s.empty, false);
  assert.equal(s.barText, SUBJ + "网络连接失败,稍后自动重试");
});

test("a later success replaces the bar instead of stacking under it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s6");

  assert.equal(s.bar, false, "the bar from the previous failure is gone");
  assert.equal(s.retry, false, "and so is its button");
  assert.equal(s.table, true, "the real list is back");
  assert.equal(s.empty, false);
});

test("a healthy EMPTY list still says there are no scans", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s6b");

  // The linchpin. Everything above pushes the empty state out of the failure
  // path; this is the case that stops it being pushed out of the path where
  // it is the truth. Without it, "never show 暂无定时扫描" would be satisfiable
  // by deleting the empty state altogether.
  assert.equal(s.bar, false, "an empty list is not a failure");
  assert.equal(s.empty, true, `and it is still said out loud: ${s.html}`);
  assert.ok(s.html.includes(EMPTY_TEXT));
});

test("a failing #schedules does not advance the #jobs backoff", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s6b");

  // Read here on purpose: s7 is the one stage that fails /api/jobs, so it is
  // the only thing that may legitimately move these. Read after it and the
  // reading would say nothing. By now #schedules has failed six times.
  assert.equal(s.failStreak, 0, "loadSchedules must not touch loadJobs's streak");
  assert.equal(s.skipUntil, 0, "nor its skip-until");
});

test("the sub-head and its + button survive a failure untouched", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = (await getRun(gate.chrome)).r;

  // The error bar's scope is the SECTION its failed request feeds, not the
  // container around it: <section id="schedules"> is fed by /api/schedules
  // alone, while the "定时任务" heading and the "+ 新建定时扫描" button sit
  // outside it and are fed by nothing.
  //
  // This pins the current state, it does not endorse it: the + button stays
  // clickable during a failure, so a reader who cannot see their scans can
  // still open the create dialog. Taking the invitation out of the empty
  // state removed the prompt, not the possibility. Disabling it is a
  // behaviour change and deliberately out of this round.
  for (const key of ["s1", "s3", "s5", "s7"]) {
    assert.equal(r.result[key].headAlive, true, `${key}: the + button was taken down with the list`);
  }
});

test("both sections failing at once gives two bars whose retries do not cross", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s7");

  // #schedules (build.mjs:382) and #jobs (387) are both inside view-tasks, so
  // this round is the first time two error bars can share a page. The hazard
  // errorBarKind exists to prevent is exactly this: shared ids would make
  // getElementById hand back whichever rendered first, binding one section's
  // retry button to the other section's loader.
  assert.equal(s.bothBars, true, "both sections report their own failure");
  assert.equal(s.idUnique, true, "neither bar's retry id appears twice on the page");
  assert.equal(s.crossed, false, "the two retry buttons are not the same node");
  assert.equal(s.schedRetryInSched, true, "#schedules's retry really is inside #schedules");
  assert.equal(s.jobsRetryInJobs, true, "#jobs's retry really is inside #jobs");
  assert.equal(s.empty, false);
});

test("a 401 leaves the login gate to it and paints no bar of its own", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf((await getRun(gate.chrome)).r, "s8");

  // What this asserts is "this tick did not repaint #schedules", NOT "there is
  // no bar on screen" — s7 left one up, and on a 401 loadSchedules returns
  // before touching the section at all, so the s7 bar is exactly what should
  // still be there, mark and wording intact. Asserting bar === false here
  // would be asserting the wrong thing and would be red for the right code.
  assert.equal(s.bar, true, "premise: s7's bar is what is being looked at");
  assert.equal(s.barMark, "s7bar", "the 401 tick did not build a new bar");
  assert.equal(
    s.barText,
    SUBJ + "服务暂时不可用,稍后自动重试",
    "nor did it rewrite s7's wording with the 401's — a banner under the login overlay only misleads",
  );
});

test("the retry button really re-issues the request and brings the list back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sched_retry", null, {
    probe: SCHEDULES_RETRY_PROBE,
    budget: 4500,
  });

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, []);
  assert.equal(r.result.error, undefined, `the probe threw: ${r.result.error}`);
  assert.equal(r.result.found, true);
  assert.equal(r.result.hadButton, true, "premise: there was a button to press");
  assert.equal(r.result.before.bar, true, "premise: it started from the failure state");
  assert.equal(r.result.timedOut, undefined, "the retry never landed");
  assert.equal(r.result.after.bar, false, "the bar is gone");
  assert.equal(r.result.after.table, true, "and the real list is there");
  // The DOM outcome alone could in principle have come from the page's own 5s
  // poll. This is what says the CLICK did it: the probe counts requests on
  // the page's own fetch and reads the counter either side of click() with no
  // await in between, so there is no suspension point for a poll to use. A
  // short virtual-time budget was tried for this first and does not work —
  // see the probe's own note.
  assert.equal(r.result.clickIssued, 1, "pressing the button issued exactly one request");
});

// ---------------------------------------------------------------------------
// Negative controls. One mutation each, so a red one names exactly which
// judgement stopped holding, and every one asserts the probe FINISHED before
// it asserts the judgement inverted — a control that is red because the page
// never booted proves nothing.
// ---------------------------------------------------------------------------

// loadSchedules's BODY reverts to the single expression it replaced, rather
// than the call site in refresh() doing so. The probe drives loadSchedules
// directly — mutating refresh() would leave the probe calling the fixed
// function and invert nothing, which is exactly what the first version of
// this control did. On e380d8a the function did not exist at all, so
// reproducing that page under the same probe means keeping the name and
// giving it back the old behaviour.
const M1 = {
  file: (tree) => tree.buildMjs,
  // loadSchedules's BODY goes back to the single expression it replaced. Note
  // it is the body and NOT the call site in refresh(): the probe drives
  // loadSchedules directly, so mutating refresh() would leave the probe
  // calling the fixed function and would invert nothing. (That was the first
  // version of this control, and it reported green against a page that still
  // behaved correctly — which is precisely the failure every control here is
  // asserted against.) On e380d8a the function did not exist at all, so
  // reproducing that page under this probe means keeping the name and giving
  // it back the old behaviour.
  needle: [
    "        let schedules;",
    "        try {",
    '          schedules = await api("/api/schedules");',
    "        } catch (e) {",
    // These four lines are PROSE, and they are part of the anchor only
    // because this control replaces the whole body. When that comment is
    // reworded the needle has to follow it, or `mutate` refuses with "0
    // occurrences" and this control silently stops being one (r_ad8f9627).
    "          // The session this request was made under is over — a 401, or an",
    "          // answer refused because the session had already been replaced; the",
    "          // login gate is up either way (staleSession), so the section sits",
    "          // behind an overlay and a banner under it would only mislead.",
    "          // Same guard, same reason, as loadJobs and renderTokens.",
    '          if (e && e.message === "unauthorized") return;',
    "          console.error(e);                        // already redacted; see api()",
    "          showSchedulesError(e);",
    "          return;",
    "        }",
    "        renderSchedules(schedules);",
  ].join("\n"),
  replacement: '        renderSchedules(await load("/api/schedules", []));',
};

const M2 = {
  file: (tree) => tree.buildMjs,
  needle: '        if (!document.getElementById("schedules-error")) {',
  replacement: "        if (true) {",
};

const M3 = {
  file: (tree) => tree.buildMjs,
  // The focus grab goes OUTSIDE the if, so it runs on every tick. Inside it
  // would fire once, before the probe ever takes focus, and invert nothing —
  // a control that cannot go red is not a control.
  needle:
    '        document.getElementById("schedules-error-text").textContent = jobsErrorText(err, "schedules");\n'
    + "      }",
  replacement:
    '        document.getElementById("schedules-error-text").textContent = jobsErrorText(err, "schedules");\n'
    + '        document.getElementById("schedules-error-retry").focus();\n'
    + "      }",
};

const M4 = {
  file: (tree) => tree.buildMjs,
  // That guard line is one of fifteen byte-identical copies in build.mjs —
  // every read path's catch opens the same way. Naming loadSchedules as the
  // scope is what makes it unique here, so the needle can be the single line
  // this control is actually about. It used to have to drag the next two lines
  // along just to be unique, which also meant the mutation quietly deleted the
  // `already redacted` comment beside console.error — an edit this control
  // never meant to make.
  needle: {
    scope: "loadSchedules",
    needle: '          if (e && e.message === "unauthorized") return;\n',
  },
  replacement: "",
};

const M5 = {
  file: (tree) => tree.buildMjs,
  needle: 'document.getElementById("schedules-error-text").textContent = jobsErrorText(err, "schedules");',
  replacement: 'document.getElementById("schedules-error-text").innerHTML = jobsErrorText(err, "schedules");',
};

const M6 = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("schedules-error-retry").onclick = () => { loadSchedules(); };\n',
  replacement: "",
};

test("negative control: load(path, []) really does render the lie this round removes", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m1", M1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  // This is the baseline reproduction, and a stronger form of it than running
  // e380d8a would be: same probe, same stub, same inputs, one line different.
  const s1 = r.result.s1;
  assert.equal(s1.error, undefined, `s1 threw: ${s1.error}`);
  assert.equal(s1.bar, false, "with the fallback back, no bar is drawn");
  assert.equal(s1.empty, true, "and the page claims there are no scheduled scans");
  // The non-JSON stage goes the same way, which is the other half of what the
  // fallback was hiding.
  assert.equal(r.result.s5.bar, false);
  assert.equal(r.result.s5.empty, true);
  // ...and it said so on the very first paint, before any list had ever
  // loaded — which is the ordering the main case forbids.
  assert.equal(r.result.timeline[0], "loading", `timeline: ${r.result.timeline}`);
  assert.equal(r.result.timeline[1], "empty", `timeline: ${r.result.timeline}`);
});

test("negative control: rebuilding the bar every tick loses the button and the focus", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s2 = r.result.s2;
  assert.equal(s2.error, undefined, `s2 threw: ${s2.error}`);
  assert.equal(s2.bar, true, "the bar is still up — which is why a snapshot could not tell");
  assert.equal(s2.sameNode, false, "but it is a different node now");
  assert.equal(s2.retryMark, null, "the probe's mark went with the old one");
  assert.notEqual(s2.activeId, "schedules-error-retry", "and focus fell off it");
});

test("negative control: a bar that grabs focus is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m3", M3);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s2b = r.result.s2b;
  assert.equal(s2b.error, undefined, `s2b threw: ${s2b.error}`);
  assert.equal(s2b.activeId, "schedules-error-retry", "the failure yanked focus out of the + button");
});

test("negative control: without the 401 guard a bar is painted under the login overlay", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m4", M4);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s8 = r.result.s8;
  assert.equal(s8.error, undefined, `s8 threw: ${s8.error}`);
  // s7's bar is overwritten by the 401's own wording — which is the misleading
  // banner the guard exists to prevent.
  assert.equal(s8.barText, SUBJ + "网络连接失败,稍后自动重试");
  assert.notEqual(s8.barText, SUBJ + "服务暂时不可用,稍后自动重试");
});

test("negative control: writing the bar's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m5", M5);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s3 = r.result.s3;
  assert.equal(s3.error, undefined, `s3 threw: ${s3.error}`);
  assert.ok(s3.probeEls >= 1, "the server's wording really does become an element");
});

test("negative control: a retry button with no handler stays broken", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const { r } = await runScenario(gate.chrome, "sch_m6", M6, {
    probe: SCHEDULES_RETRY_PROBE,
    budget: 4500,
  });

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.error, undefined, `the probe threw: ${r.result.error}`);
  assert.equal(r.result.hadButton, true, "the button is still rendered — it just does nothing");
  // The one inversion, and deliberately the only one: pressing it issues
  // nothing. This is exactly the hole fu_595a6a4d reported for #tokens —
  // delete the binding and every "is there a retry button" assertion stays
  // green, because the button is still there.
  assert.equal(r.result.clickIssued, 0, "the click issued no request at all");
  // What this control does NOT assert, on purpose: that the section stays
  // broken. #schedules is polled every 5 seconds, so the page repairs itself
  // shortly after the stub turns healthy whether or not the button works —
  // measured, not assumed: this control was first written to assert
  // after.bar === true and went red because the poll had already fixed it.
  // That is the whole reason the judgement above is a request-count delta
  // taken across click() with no await, rather than a DOM reading. (#tokens
  // has no poll behind it, so its equivalent control in dom-tokens.test.mjs
  // can and does assert the DOM.)
});
