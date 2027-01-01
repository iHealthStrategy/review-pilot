/**
 * Runtime DOM judgements for the built page.
 *
 * Everything here needs a real browser. Without one the cases skip (and say
 * so, loudly, on stderr); with RP_DOM_REQUIRED=1 or CI=true they fail instead.
 * See `test/dom-harness.mjs`.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { MAIN_PROBE, RAW_PROBE, STUCK_PROBE } from "./dom-probes.mjs";

/**
 * The harness's own self-check, and it goes first on purpose.
 *
 * Chrome dumps the DOM when the virtual clock runs out, finished or not, and
 * exits 0 regardless. So "the dump contains no bad markup" is worthless on its
 * own — a probe that never got started produces exactly that. Every other case
 * in this file asserts `done` before it asserts anything else, and this case
 * is what proves `done` can actually be false.
 *
 * No build needed: a minimal inline page is enough and keeps it fast.
 */
test("a run that never finished is not reported as done", async (t) => {
  const gate = domGate(t);
  if (!gate) return;

  const html =
    "<!doctype html><html><head><title>boot</title></head><body><p>hi</p></body></html>";
  const r = await runProbe({ chrome: gate.chrome, html, probe: STUCK_PROBE, cfg: {} });

  assert.equal(r.done, false, "a probe stuck on a promise that never settles must not read as done");
  assert.notEqual(r.title, "PROBE_DONE", "the title must still be the page's own");
  assert.equal(r.title, "boot");
  assert.equal(r.result, null, "and no result payload should have been parsed");
});

/**
 * The raw-response sentinel's self-check, and it is the harness judging
 * itself, so it comes before anything that relies on it.
 *
 * Two things are being held down:
 *
 *  1. a route configured with `rawResponse` really answers with that status
 *     and that body, so a case can say "the backend returned 500 / returned a
 *     200 that is not JSON" and mean it;
 *  2. it does NOT go down the stub's own failure path. `state.unmatched` is
 *     "the stub has no answer for this", every DOM case asserts it is empty,
 *     and if a deliberate 500 were recorded there, every backend-failure case
 *     in this repo would be red by construction and the obvious fix would be
 *     to stop asserting `unmatched` at all.
 *
 * The second point has no line of code to delete — the raw branch simply does
 * not touch `state.unmatched`. So the resident form of that control is the
 * `unmatched` assertion below; the one-off mutation (push the path in the raw
 * branch, watch this go red) is in the test report, not here, because
 * `mutate()` only edits a copied BUILD tree and cannot reach this harness.
 *
 * No build: a minimal inline page is enough and keeps it under two seconds.
 */
test("a raw-response route answers verbatim and is not recorded as a stub hole", async (t) => {
  const gate = domGate(t);
  if (!gate) return;

  const html =
    "<!doctype html><html><head><title>boot</title></head><body><p>hi</p></body></html>";
  const r = await runProbe({
    chrome: gate.chrome,
    html,
    probe: RAW_PROBE,
    cfg: {},
    routes: {
      "/api/raw500": () =>
        rawResponse(500, "application/json", JSON.stringify({ error: "RAWCANARY" })),
      "/api/plain": () => ({ ok: 1 }),
    },
  });

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "a raw response must not travel the stub-broke channel");

  assert.equal(r.result.raw.error, undefined, `the raw fetch threw: ${r.result.raw.error}`);
  assert.equal(r.result.raw.found, true);
  assert.equal(r.result.raw.status, 500, "the configured status, not the stub's own 500");
  assert.equal(r.result.raw.contentType, "application/json");
  assert.ok(r.result.raw.body.includes("RAWCANARY"), "the body arrives byte for byte");

  // And a route that was NOT configured raw still answers 200 + JSON, so the
  // new branch did not swallow the ordinary path on its way past.
  assert.equal(r.result.plain.error, undefined, `the plain fetch threw: ${r.result.plain.error}`);
  assert.equal(r.result.plain.found, true);
  assert.equal(r.result.plain.status, 200);
  assert.equal(r.result.plain.json.ok, 1);
});

/**
 * A failed job whose error text is markup. Everything about this payload is
 * deliberate:
 *
 *  - no double quote. `jobsTableHtml` puts the same text in `title="…"` AND in
 *    the cell body; a quoted payload would close the attribute early once the
 *    escaping is removed, and whether `[data-probe]` then exists would be down
 *    to the parser's error recovery rather than to the thing being judged.
 *  - 24 characters, under `redactJobError`'s 120 — not truncated.
 *  - no `//user@host` — `redactCreds` leaves it alone.
 *  - no newline — `split("\n")[0]` leaves it alone.
 */
const PAYLOAD = "<b data-probe=x>BOOM</b>";

/**
 * The same shape of payload, in a JobStatus. jobStatusLabel hands an unknown
 * status back unchanged — `status` is the server's vocabulary, not this
 * file's closed one — so the raw value really does reach the cell body, and
 * the escaping at that call site is the only thing between it and the DOM.
 * Its own marker text so a failure names which cell leaked.
 */
const STATUS_PAYLOAD = "<b data-probe=x>BOOMST</b>";

const MAIN_CFG = {
  jobId: "job_probe_1",
  nastyJobId: "job_probe_2",
  tokenB: "TOKB",
  // Both under 28 characters, so `elideSecret` leaves them whole, and the same
  // length as each other, so length itself carries no signal.
  skillTokens: ["SKILLTOKA", "SKILLTOKB"],
  jobs: [
    {
      id: "job_probe_1",
      pullRequestId: null,
      engine: "mock",
      status: "failed",
      attempts: 1,
      progress: 100,
      logs: [],
      createdAt: "2026-01-01T11:57:00.000Z",
      // The SAME payload in the PR title. jobsTableHtml escapes it at a
      // different call site (render-jobs.mjs:134) than the error column's
      // (:139), and until this round only the error column had a runtime
      // judgement — dropping escHtml(pr.title) left the whole suite green
      // (fu_666161ab). The no-double-quote rule above applies here for the
      // same reason and doubly so: :142 puts prText in title="…" AND in the
      // cell body.
      pullRequest: { number: 7, title: PAYLOAD, url: "https://example.invalid/pr/7" },
      findingsCount: 0,
      error: PAYLOAD,
    },
    {
      // A status outside the four the page knows. Everything else on this row
      // is deliberately boring: the judgement is about the status cell, and a
      // second payload elsewhere would let one leak hide behind another.
      id: "job_probe_2",
      pullRequestId: null,
      engine: "mock",
      status: STATUS_PAYLOAD,
      attempts: 1,
      progress: 0,
      logs: [],
      createdAt: "2026-01-01T11:56:00.000Z",
      pullRequest: { number: 8, title: "plain title", url: "https://example.invalid/pr/8" },
      // A real zero: it keeps this row on the findings cell's default branch
      // (an unknown status claims nothing) instead of the n > 0 one.
      findingsCount: 0,
      error: null,
    },
  ],
};

/** Mutation M1: drop the escaping at the ONE call site that renders j.error. */
const M1 = {
  file: (tree) => tree.renderJobs,
  // The call site, not escHtml's definition: killing the definition would
  // unescape the whole page and the judgement would stop being about this line.
  needle: "escHtml(redactJobError(j.error, 120))",
  replacement: "redactJobError(j.error, 120)",
};

/** Mutation M5: drop the escaping at the ONE call site that renders pr.title. */
const M5 = {
  file: (tree) => tree.renderJobs,
  needle: "escHtml(pr.title)",
  replacement: "pr.title",
};

/**
 * Mutation M16: drop the escaping at the ONE call site that renders the
 * status label. The class half beside it keeps its own escHtml, so this is a
 * single edit against a single half of one cell.
 */
const M16 = {
  file: (tree) => tree.renderJobs,
  needle: "escHtml(jobStatusLabel(j.status))",
  replacement: "jobStatusLabel(j.status)",
};

/** Mutation M2: drop the cache invalidation setToken does on account switch. */
const M2 = {
  file: (tree) => tree.buildMjs,
  needle: "function setToken(t) { _skillTokCache.invalidate(); ",
  replacement: "function setToken(t) { ",
};

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

/** Build a (possibly mutated) copy of the page and run MAIN_PROBE against it. */
async function runScenario(chrome, tag, mutation) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const indexHtml = await buildTree(tree);
  const html = await readFile(indexHtml, "utf8");
  return runProbe({
    chrome,
    html,
    probe: MAIN_PROBE,
    cfg: MAIN_CFG,
    // init() reads the session out of the fragment, so this is all it takes to
    // boot signed in — and it lands on the default `tasks` view, where #jobs is.
    hash: "#rp_session=TOKA",
  });
}

// Every judgement against the unmutated page comes out of ONE boot: closer to
// what a real session does, one Chrome start instead of one per judgement, and
// the probe's per-judgement try/catch keeps a failure on one side from hiding
// the others.
let mainRun = null;
const getMainRun = (chrome) => (mainRun ??= runScenario(chrome, "main", null));

test("a failed job's error text is rendered as text, not as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMainRun(gate.chrome);

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  const j1 = r.result.j1;
  assert.equal(j1.error, undefined, `J1 threw in the browser: ${j1.error}`);
  assert.equal(j1.found, true);

  // These two are a pair, not one assertion said twice. Only the first would
  // also pass if the cell rendered nothing at all; only the second would also
  // pass if the payload were rendered BOTH as text and as an element.
  assert.equal(j1.probeEls, 0, "the payload must not have become an element in the cell");
  assert.ok(j1.text.includes("<b"), "the raw text must be visible as text");
  assert.equal(j1.text, PAYLOAD);
  assert.equal(j1.titleAttr, PAYLOAD, "and the tooltip carries the same text, unparsed");
});

test("the status and findings cells read as Chinese in a real browser", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMainRun(gate.chrome);

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  const j4 = r.result.j4;
  assert.equal(j4.error, undefined, `J4 threw in the browser: ${j4.error}`);
  assert.equal(j4.found, true);

  // MAIN_CFG's first job is failed with findingsCount: 0 — the cell that used
  // to claim "0 个问题" about code that was never reviewed. Expectations are
  // hand-written, not taken from jobStatusLabel / jobFindingsCell.
  assert.equal(j4.statusText, "失败");
  assert.equal(j4.statusClass, "status failed", "the class stays the raw English status");
  assert.equal(j4.findingsText, "—");
  assert.equal(j4.findingsTitle, "任务失败,未产出问题清单");

  // Reaching the assertions above at all is the evidence that both new
  // functions are in INLINE_RENDER_FNS: drop either registration and
  // jobsTableHtml is a ReferenceError in the browser, no row renders, and J4
  // reports a timeout instead. The source-level scan in build.test.mjs cannot
  // show this (t_2c073f8b).
});

test("a status the page cannot name is rendered as text, not as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMainRun(gate.chrome);

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  const j5 = r.result.j5;
  assert.equal(j5.error, undefined, `J5 threw in the browser: ${j5.error}`);
  assert.equal(j5.found, true);

  // jobStatusLabel's fall-through is what makes this reachable: an unknown
  // status is handed back unchanged, so the server's bytes land in the cell
  // body and only escHtml at that call site keeps them inert. The four known
  // statuses cannot show this — they are replaced by local literals before
  // they ever reach escHtml.
  //
  // A pair, not one assertion twice: the first alone would also pass on a
  // cell that rendered nothing, the second alone on a payload rendered BOTH
  // as text and as an element.
  assert.equal(j5.probeEls, 0, "the status must not have become an element in the cell");
  assert.ok(j5.text.includes("<b"), "the raw status must be visible as text");
  assert.equal(j5.text, STATUS_PAYLOAD);
  // The class half is escaped at its own call site and is read back decoded,
  // so this says the raw value went into the attribute rather than into
  // markup that closed it early.
  assert.equal(j5.statusClass, "status " + STATUS_PAYLOAD);
});

test("a PR title that is markup is rendered as text, not as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMainRun(gate.chrome);

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  const j3 = r.result.j3;
  assert.equal(j3.error, undefined, `J3 threw in the browser: ${j3.error}`);
  assert.equal(j3.found, true);

  // The expected string is built HERE, from the literals in
  // render-jobs.mjs:134 ("#" + number + " " + title) — not by calling escHtml
  // or jobsTableHtml. An expectation computed by the code under test stays
  // green when that code breaks.
  const expected = "#7 " + PAYLOAD;
  assert.equal(j3.probeEls, 0, "the title must not have become an element in the cell");
  assert.ok(j3.text.includes("<b"), "the raw text must be visible as text");
  assert.equal(j3.text, expected);
  assert.equal(j3.titleAttr, expected, "and the tooltip carries the same text, unparsed");
});

test("switching accounts invalidates the cached skill token", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getMainRun(gate.chrome);

  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const j2 = r.result.j2;
  assert.equal(j2.error, undefined, `J2 threw in the browser: ${j2.error}`);
  assert.equal(j2.found, true);

  // Premises first: without these, the two assertions below could be passing
  // on an account switch that never happened.
  assert.equal(j2.tokenA, "TOKA", "the boot fragment should have put account A's token in place");
  assert.equal(j2.tokenB, "TOKB", "setToken should have put account B's token in place");
  assert.ok(j2.copy1.includes("SKILLTOKA"), "the first render should carry account A's skill token");

  assert.ok(j2.copy2.includes("SKILLTOKB"), "after the switch the command must carry account B's token");
  assert.ok(!j2.copy2.includes("SKILLTOKA"), "and must not still carry account A's");
});

// ---------------------------------------------------------------------------
// Negative controls. They are here, and not only in a test report, because a
// one-off mutation proves the harness worked once; these keep proving it. One
// mutation each, so a red one names exactly which judgement stopped holding.
//
// Both assert `done` FIRST. A mutated page that never finished booting would
// also fail the "good" assertions, and a control that passes for that reason
// proves nothing at all.
// ---------------------------------------------------------------------------

test("negative control: dropping escHtml at that call site turns J1 red", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "m1", M1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const j1 = r.result.j1;
  assert.equal(j1.error, undefined, `J1 threw in the browser: ${j1.error}`);
  assert.equal(j1.found, true, "the mutated page must still render the row");
  assert.ok(j1.probeEls >= 1, "without escHtml the payload must really become an element");
  assert.ok(!j1.text.includes("<b"), "...and must stop being visible as text");
});

test("negative control: dropping _skillTokCache.invalidate() turns J2 red", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const j2 = r.result.j2;
  assert.equal(j2.error, undefined, `J2 threw in the browser: ${j2.error}`);
  assert.equal(j2.found, true, "the mutated page must still render an install block");
  assert.equal(j2.tokenB, "TOKB", "the account switch itself still has to happen");
  assert.ok(
    j2.copy2.includes("SKILLTOKA"),
    "without invalidate() the second render must still serve account A's cached token",
  );
});

test("negative control: dropping escHtml at the pr.title call site turns J3 red", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "m5", M5);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const j3 = r.result.j3;
  assert.equal(j3.error, undefined, `J3 threw in the browser: ${j3.error}`);
  assert.equal(j3.found, true, "the mutated page must still render the row");
  assert.ok(j3.probeEls >= 1, "without escHtml the title must really become an element");
  assert.ok(!j3.text.includes("<b"), "...and must stop being visible as text");
});

test("negative control: dropping escHtml at the status call site turns J5 red", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "m16", M16);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const j5 = r.result.j5;
  assert.equal(j5.error, undefined, `J5 threw in the browser: ${j5.error}`);
  assert.equal(j5.found, true, "the mutated page must still render the row");
  assert.ok(j5.probeEls >= 1, "without escHtml the status must really become an element");
  assert.ok(!j5.text.includes("<b"), "...and must stop being visible as text");

  // The other cells on the row are untouched by this one edit, so a red J5
  // really is about the status cell and not about a page that stopped
  // rendering. J4 reads the FIRST row, whose status is a known one.
  const j4 = r.result.j4;
  assert.equal(j4.error, undefined, `J4 threw in the browser: ${j4.error}`);
  assert.equal(j4.statusText, "失败", "a known status is a local literal and is unaffected");
});
