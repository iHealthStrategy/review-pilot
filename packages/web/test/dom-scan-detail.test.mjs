/**
 * Runtime DOM judgements for #scan-modal-body — one scheduled scan's own
 * result — when its load fails.
 *
 * The bug: showScanDetail did `const s = await load("/api/schedules/" + id,
 * null)` and `load()` hands its fallback back on ANY failure, so the guard
 * under it (`if (!s || !s.lastScan)`) rendered
 * `尚无扫描结果（还没成功跑过一次）`. That is a POSITIVE statement, and for a
 * scan that has been running every day it is simply false — a 503 and a scan
 * that genuinely never ran produced byte-identical markup. Two identical
 * states cannot be told apart by a source assertion, which is why these
 * judgements live here.
 *
 * The wording half is judged here too. `GET /api/schedules/:id` answers a miss
 * with `schedule not found: <id>`, and that id is an internal `sch_…` string
 * the reader has never seen — they clicked a row listed by NAME. So this
 * section answers the whole 4xx range from fixed local strings
 * (`scanDetailErrorText`), and these cases are what says the server's bytes
 * really do stop at the boundary. (Unlike #detail, the id here is NOT one an
 * outsider can choose: it comes from the page's own `data-view-id`, not from
 * location.hash. That reason is not what this decision rests on.)
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { SCAN_DETAIL_PROBE } from "./dom-probes.mjs";
import {
  BRANCH_ERR,
  BRANCH_OK,
  C200,
  C4XX,
  C500,
  ID_A,
  ID_B,
  REPO,
  scanDetailRoutes,
} from "./scan-detail-fixture.mjs";

const SUBJ = "扫描结果加载失败:";
const TEXT_404 = SUBJ + "这条定时扫描已经不在了,可能已被删除";
const TEXT_403 = SUBJ + "请求被拒绝(HTTP 403)";
const TEXT_5XX = SUBJ + "服务暂时不可用,点「重试」重新加载";
const TEXT_FMT = SUBJ + "服务返回格式异常,点「重试」重新加载";
/** The skeleton's initial title, which the 401 has to put back. */
const TITLE_BLANK = "扫描结果";
/** What a healthy load puts there instead — the name the reader gave the scan. */
const TITLE_OK = "扫描结果 · probe-scan-a";
/** The one legitimate home of that sentence, byte for byte as build.mjs writes it. */
const EMPTY_HTML = '<p class="muted">尚无扫描结果（还没成功跑过一次）。</p>';
/**
 * The same thing as SOURCE TEXT, for control M1 to splice back into
 * build.mjs. Derived from the constant above rather than typed a second
 * time, so the two cannot drift apart: build.mjs writes this literal with
 * single quotes and the sentence contains none.
 */
assert.ok(!EMPTY_HTML.includes("'"), "the literal must survive single-quoting");
const EMPTY_HTML_SRC = "'" + EMPTY_HTML + "'";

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
    probe: SCAN_DETAIL_PROBE,
    routes: scanDetailRoutes(),
    cfg: { idA: ID_A, idB: ID_B },
    hash: "#rp_session=TOKA",
    // Ten stages and two clicks behind one boot. The default 8000 is sized
    // for a single render.
    budget: 16000,
  });
}

let mainRun = null;
const getRun = (chrome) => (mainRun ??= runScenario(chrome, "scandetail", null));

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
// The judgements. V-numbers are the design's.
// ---------------------------------------------------------------------------

// V0
test("premise: a healthy load really does paint the scan result", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s0");

  // Without this, every "it is not the empty state" judgement below could be
  // satisfied by a showScanDetail that does nothing at all in this harness.
  assert.equal(s.panel, true, `a successful load renders the sections: ${s.html}`);
  assert.equal(s.open, true, "and it opens the modal");
  assert.equal(s.bar, false);
  assert.equal(s.empty, false);
  assert.equal(s.title, TITLE_OK, "the title carries the scan's name");
  // Both branch shapes are on screen: the normal one and the b.error one
  // (scanBranchErrorHtml). The baseline byte comparison drives the same two.
  assert.ok(s.html.includes(BRANCH_OK), `the healthy branch rendered: ${s.html}`);
  assert.ok(s.html.includes(BRANCH_ERR), `the failed branch rendered: ${s.html}`);
});

// V1 + V10
test("a 500 shows an error bar, and never that confident empty sentence", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const before = stageOf(r, "s0");
  const s = stageOf(r, "s1");

  assert.equal(s.bar, true, "a failed load has to say it failed");
  assert.equal(s.empty, false, `it must not claim the scan never ran: ${s.html}`);
  assert.equal(s.retry, true, "and it has to offer a way back");
  assert.equal(s.barAria, "polite", "the bar announces itself to a screen reader");
  assert.equal(s.barText, TEXT_5XX);
  assert.equal(s.open, true, "the modal still opens — the reader pressed 查看");
  // The title is the other half of what the reader sees, and it has to be put
  // back. s0 left THIS scan's own name up there and the modal was then closed
  // — closeModal only takes the `open` class off — so a failure that does not
  // reset the title shows 「扫描结果 · probe-scan-a」 over a bar saying the
  // load failed, i.e. a name belonging to a scan that is not the one that
  // just failed to load.
  assert.equal(before.title, TITLE_OK, "premise: s0 left a scan's name on the title");
  assert.equal(s.title, TITLE_BLANK, `a stale scan name is still on the title: ${s.title}`);
  // rest-api.ts hands an unclassified exception's own text back on a 5xx,
  // which can carry a connection string's password or an internal hostname.
  assert.ok(!s.html.includes(C500), "the 503 body leaked into the modal");
  // V10: the list is fed by a different request and is untouched.
  assert.equal(s.schedTable, true, "the #schedules table went away with the detail");
  assert.equal(s.schedBar, false, "a detail failure raised the list's bar too");
});

// V2
test("a healthy scan that really has never run still says exactly so", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // The sentence is not the problem — saying it on a FAILURE was. Pinned byte
  // for byte so this round cannot be read as "that wording was removed".
  assert.equal(s.html, EMPTY_HTML);
  assert.equal(s.bar, false, "a successful load must not raise an error bar");
  assert.equal(s.open, true);
  assert.equal(s.title, TITLE_OK, "the name was fetched, so it is on the title");
});

// V3 — the round's own proposition.
test("a failed load and a scan that never ran no longer look the same", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const fail = stageOf(r, "s1");
  const never = stageOf(r, "s2");

  // On the baseline this is RED: load() turned the 503 into null and both
  // states rendered EMPTY_HTML. It is the judgement the round exists for, and
  // it is a real discriminator rather than an assertion nothing can break.
  assert.notEqual(fail.html, never.html, "the two states are byte-identical again");
  assert.equal(never.html, EMPTY_HTML, "premise: the never-ran state is unchanged");
});

// V6a + V10
test("a 404 says the scan is gone, and never echoes the id or the server's words", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const before = stageOf(r, "s2");
  const s = stageOf(r, "s3");

  assert.equal(s.bar, true, "premise: there is a bar to read");
  assert.equal(s.empty, false);
  assert.equal(s.barText, TEXT_404, "the fixed local sentence, not the server's");
  assert.ok(!s.html.includes("schedule not found"), `the server's wording reached the bar: ${s.html}`);
  assert.ok(!s.html.includes(ID_A), `the internal id reached the bar: ${s.html}`);
  assert.equal(s.probeEls, 0, "...and nothing out of it became an element");
  // Same judgement as the 503's, and it has its own teeth here: s2 was a
  // SUCCESSFUL load, so it put a name on the title immediately before this.
  assert.equal(before.title, TITLE_OK, "premise: s2 left a scan's name on the title");
  assert.equal(s.title, TITLE_BLANK, `a stale scan name is still on the title: ${s.title}`);
  assert.equal(s.schedTable, true);
  assert.equal(s.schedBar, false);
});

// V6b + V10
test("a 4xx detail of the server's own making stops at the boundary", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  // Three assertions, none of them droppable: "the bytes are absent" alone
  // would be green if the bar had disappeared altogether.
  assert.equal(s.bar, true, "premise: there is still a bar to read");
  assert.equal(s.barText, TEXT_403, "only the three-digit code, out of the capture");
  assert.ok(!s.html.includes("BOOM403"), `the 403 detail reached the modal: ${s.html}`);
  assert.ok(!s.html.includes(C4XX), "the 403 detail reached the modal verbatim");
  assert.equal(s.probeEls, 0, "...and none of it became an element");
  // No failure stage may carry a name. This one's discriminating power comes
  // from the chain rather than from its own neighbour (s3 is itself a
  // failure, so with the reset in place the title is already blank going in):
  // drop the reset and every failure stage from s1 on keeps s0's name, so
  // this goes red together with the 503's and the 404's. Control M6.
  assert.equal(s.title, TITLE_BLANK, `a stale scan name is still on the title: ${s.title}`);
  assert.equal(s.schedTable, true);
  assert.equal(s.schedBar, false);
});

// V7 + V10
test("a 2xx that is not JSON reads as a format problem, not a dead network", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5");

  assert.equal(s.bar, true);
  assert.equal(s.barText, TEXT_FMT, "the server answered; it just did not answer JSON");
  assert.ok(!s.html.includes(C200), "the non-JSON body leaked into the modal");
  assert.equal(s.empty, false);
  assert.equal(s.title, TITLE_BLANK, `a stale scan name is still on the title: ${s.title}`);
  assert.equal(s.schedTable, true);
  assert.equal(s.schedBar, false);
});

// V8
test("重试 really re-sends, and brings the scan result back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  assert.equal(s.beforeBar, true, "premise: the bar was up before the click");
  assert.equal(s.hadButton, true, "premise: there was a button to press");
  // Counted at the PAGE's fetch, not at the stub: Chrome retries a reset
  // idempotent GET in its own stack, so the two are different numbers
  // (r_e5a863ac).
  assert.equal(s.clickIssued, 1, "one press, one request");
  assert.equal(s.bar, false, "the bar is replaced by the panel, not stacked under it");
  assert.equal(s.panel, true, `the scan result came back: ${s.html}`);
  assert.equal(s.title, TITLE_OK, "...and so did its name");
});

// V9
test("重试 asks for the scan the reader is looking at, not the one they left", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s7");

  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.clickIssued, 1, "premise: the click issued a request");
  assert.ok(
    s.clickedUrl.endsWith("/api/schedules/" + ID_B),
    `重试 is stranded on the first scan: ${s.clickedUrl}`,
  );
});

// V5 — the 401, and the strongest half of it is the cross-stage comparison.
test("a 401 empties the modal, resets its title, and does not open it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const before = stageOf(r, "s8");
  const s = stageOf(r, "s9");

  assert.equal(s.modalBefore, false, "premise: the modal was closed going in");
  assert.equal(s.gateOpen, true, "premise: api() really did raise the login gate");
  assert.equal(s.open, false, "an empty modal under the login gate helps nobody");
  assert.equal(s.bar, false, "a banner under an opaque overlay says nothing to anyone");
  assert.equal(s.blank, true, `the container was not emptied: ${s.html}`);
  assert.equal(s.title, TITLE_BLANK, "the previous scan's name is still on the title");

  // The judgement with teeth. closeModal only removes the `open` class, so a
  // scan the reader opened, read and CLOSED is still in the DOM when the next
  // click 401s. What has to be gone is that CONTENT, not just "innerHTML is
  // an empty string" — which would be green even if nothing had been painted.
  assert.ok(before.panel, "premise: s8 really did paint a scan result");
  assert.ok(before.html.includes(REPO), "premise: the repo name was on screen");
  assert.ok(before.html.includes(BRANCH_OK), "premise: the branch name was on screen");
  assert.equal(before.title, TITLE_OK, "premise: the scan's name was on the title");
  for (const piece of [REPO, BRANCH_OK, BRANCH_ERR, "probe finding", "src/probe.ts"]) {
    assert.ok(
      !s.html.includes(piece),
      `the previous session's scan is still readable (${piece}): ${s.html}`,
    );
  }
  assert.ok(!s.title.includes("probe-scan-a"), `the scan's name survived: ${s.title}`);
});

// ---------------------------------------------------------------------------
// Negative controls. ONE edit each, so a red one names exactly which
// judgement stopped holding, and every one asserts the probe FINISHED before
// it asserts the judgement inverted — a control that is red because the page
// never booted proves nothing (r_14890292).
// ---------------------------------------------------------------------------

// M1: the failure path paints the old sentence and opens the modal, i.e. what
// showScanDetail used to do on a 503, restored in one contiguous edit.
//
// It replaces the WORDING write rather than the bar write, and that is not an
// accident: the two statements after the bar write read #scan-detail-error-*
// out of the DOM, so an edit that removes the bar and leaves them standing
// makes showScanDetail throw. A control that is red because the page crashed
// names nothing (r_14890292) — the old behaviour has to be reproduced, not
// merely broken. Returning here is how the old code left this path too.
const M1 = {
  file: (tree) => tree.buildMjs,
  needle: `          document.getElementById("scan-detail-error-text").textContent = scanDetailErrorText(e);`,
  replacement:
    `          body.innerHTML = ` + EMPTY_HTML_SRC + `;\n` +
    `          openModal("scan-modal");\n` +
    `          return;`,
};
// M2: the request goes back through load(), i.e. the CAUSE itself restored in
// one edit — every failure is swallowed into the fallback again and merges
// back into the never-ran branch.
//
// (The design's first候补, flipping `if (!s.lastScan)` back to
// `if (!s || !s.lastScan)`, is a no-op in the new shape: `s` always has a
// value past the try, so that edit would invert nothing and would be mistaken
// for "no test catches this" — t_1be6e66f.)
const M2 = {
  file: (tree) => tree.buildMjs,
  needle: `          s = await api("/api/schedules/" + id);`,
  // The fallback is an OBJECT, not null, because that is what the old code
  // effectively had: it read `(s ? s.name : id)` and `(!s || !s.lastScan)`,
  // so a null never reached a property access. Handing back null here would
  // make the new title line throw instead of reproducing the old behaviour,
  // and a crashed page proves nothing.
  replacement: `          s = await load("/api/schedules/" + id, { name: id });`,
};

// M3a: scanDetailErrorText is dropped for jobsErrorText, i.e. exactly the
// wording decision this round took, undone in one edit. The 403's own markup
// then reaches the bar.
//
// NOT the design's original M3 (textContent -> innerHTML): as the code stands
// nothing but three digits of our own ever reaches that write, so switching
// it to innerHTML changes nothing observable and would prove nothing. That
// line is pinned in build.test.mjs instead, as the second line of defence for
// the day someone makes this very edit permanent.
const M3a = {
  file: (tree) => tree.buildMjs,
  needle: `scanDetailErrorText(e);`,
  replacement: `jobsErrorText(e, "scan-detail");`,
};

// M4: the 401 guard drops its clearing half and becomes the bare `return;`
// thirteen of the fourteen read guards use. The previous session's scan stays
// in the DOM — which is precisely what closeModal not clearing makes possible.
const M4 = {
  file: (tree) => tree.buildMjs,
  needle: `if (e && e.message === "unauthorized") { body.innerHTML = ""; title.textContent = "扫描结果"; return; }`,
  replacement: `if (e && e.message === "unauthorized") return;`,
};

// M5: the handler keeps the FIRST scan's id instead of this call's, so 重试
// fetches the scan the reader left. One line, and it leaves the premise
// intact: a button is still there and the click still issues a request, so a
// red V9 names the binding rather than the harness.
//
// NOT the design's first shape ("bind only if nothing is bound yet", copied
// from dom-job-detail's M6): that one is a NO-OP here and would be read as
// "no case catches this" (t_1be6e66f). showJob can be bound once because its
// bar is built once and the button node survives; #scan-modal-body is
// rewritten whole on every failure, so the guard would always find a brand
// new button with a null onclick and would bind again. The regression that
// shape really models — somebody copying showJob's build-once guard over —
// needs the bar and the handler wrapped TOGETHER, which is two places; it is
// pinned by the source assertion in build.test.mjs instead.
const M5 = {
  file: (tree) => tree.buildMjs,
  needle: `document.getElementById("scan-detail-error-retry").onclick = () => showScanDetail(id);`,
  replacement:
    `window.__rpStaleScanId = window.__rpStaleScanId || id; ` +
    `document.getElementById("scan-detail-error-retry").onclick = ` +
    `() => showScanDetail(window.__rpStaleScanId);`,
};
// M6: the non-401 branch stops resetting the title, so the failed modal
// keeps whatever name the last SUCCESSFUL load put there. One statement, and
// nothing after it reads the title, so the page neither crashes nor changes
// any other behaviour — the regression is exactly "a failure shows the wrong
// scan's name" and nothing else (r_14890292, n_f1718bf3).
//
// The needle carries its indentation on purpose: the bare statement also
// appears inside the 401 guard on one line, so the ten spaces are what makes
// it the single occurrence mutate() requires.
const M6 = {
  file: (tree) => tree.buildMjs,
  needle: `          title.textContent = "扫描结果";`,
  replacement: `          /* M6: the reset is gone */`,
};

async function control(t, tag, m) {
  const gate = domGate(t);
  if (!gate) return null;
  const r = await runScenario(gate.chrome, tag, m);
  assert.equal(r.done, true, `control probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the mutated page asked for an unserved route");
  assert.equal(r.result.booted, true, "the mutated page never booted");
  return r;
}

test("control M1: with the old sentence back on the failure path, the two states merge", async (t) => {
  const r = await control(t, "sd_m1", M1);
  if (!r) return;
  assert.equal(r.result.s1.bar, false, "M1 did not remove the bar — the control proves nothing");
  assert.equal(r.result.s1.empty, true, "...and the 503 claims the scan never ran again");
  // V3 inverted: the failure and the never-ran state are indistinguishable.
  assert.equal(r.result.s1.html, r.result.s2.html, "M1 did not merge the two states");
  // The premise still holds under the mutation, so the merge above really is
  // the failure path and not a broken harness.
  assert.equal(r.result.s0.panel, true, "a healthy load still paints the panel");
});

test("control M2: back through load(), every failure is the empty state again", async (t) => {
  const r = await control(t, "sd_m2", M2);
  if (!r) return;
  assert.equal(r.result.s1.bar, false, "M2 did not swallow the failure — the control proves nothing");
  assert.equal(r.result.s1.empty, true, "the 503 is reported as a scan that never ran");
  assert.equal(r.result.s1.html, r.result.s2.html, "M2 did not merge the two states");
  assert.equal(r.result.s0.panel, true, "a healthy load still paints the panel");
});

test("control M3a: without the local 4xx wording, the server's markup reaches the bar", async (t) => {
  const r = await control(t, "sd_m3a", M3a);
  if (!r) return;
  assert.equal(r.result.s4.bar, true, "premise: there is still a bar to read");
  assert.ok(
    r.result.s4.html.includes("BOOM403"),
    `M3a did not put the 403 detail on screen — the control proves nothing: ${r.result.s4.html}`,
  );
  // And the 404 goes back to quoting the id, which is the other half of the
  // decision.
  assert.ok(
    r.result.s3.html.includes("schedule not found"),
    "M3a did not restore the id echo on the 404 path",
  );
  assert.notEqual(r.result.s3.barText, TEXT_404);
});

test("control M4: with the bare 401 guard, the previous session's scan stays readable", async (t) => {
  const r = await control(t, "sd_m4", M4);
  if (!r) return;
  assert.equal(r.result.s9.blank, false, "M4 did not stop the container being emptied");
  // What is left is s8's successfully rendered scan — the thing a 401 means
  // this browser is no longer allowed to show.
  assert.ok(
    r.result.s9.html.includes(REPO),
    `the stale scan is not what remains: ${r.result.s9.html}`,
  );
  assert.ok(r.result.s9.title.includes("probe-scan-a"), "the stale name is still on the title");
});

test("control M5: with a stale id captured, 重试 fetches the scan the reader left", async (t) => {
  const r = await control(t, "sd_m5", M5);
  if (!r) return;
  assert.equal(r.result.s7.hadButton, true, "premise: there was a button to press");
  assert.equal(r.result.s7.clickIssued, 1, "premise: the click still issued a request");
  assert.ok(
    r.result.s7.clickedUrl.endsWith("/api/schedules/" + ID_A),
    `M5 did not strand the handler on the first scan: ${r.result.s7.clickedUrl}`,
  );
});

test("control M6: without the title reset, a failure wears the last scan's name", async (t) => {
  const r = await control(t, "sd_m6", M6);
  if (!r) return;
  // Premise: the stages that feed this one are untouched — s0 still succeeds
  // and still puts a name up, and the 503 still raises its bar. Without both,
  // a red title assertion would be naming the harness, not the reset.
  assert.equal(r.result.s0.title, TITLE_OK, "M6 disturbed the healthy load — it proves nothing");
  assert.equal(r.result.s1.bar, true, "M6 disturbed the failure path — it proves nothing");
  // The judgement, inverted: every failure stage now carries s0's name.
  assert.equal(r.result.s1.title, TITLE_OK, "M6 did not strand the name on the 503");
  assert.equal(r.result.s3.title, TITLE_OK, "M6 did not strand the name on the 404");
  assert.equal(r.result.s4.title, TITLE_OK, "M6 did not strand the name on the 403");
  assert.equal(r.result.s5.title, TITLE_OK, "M6 did not strand the name on the format error");
  // And the 401 is NOT affected: its own clearing half is a separate
  // statement, which is why M4 and M6 are two controls rather than one.
  assert.equal(r.result.s9.title, TITLE_BLANK, "the 401 guard resets the title on its own");
});
