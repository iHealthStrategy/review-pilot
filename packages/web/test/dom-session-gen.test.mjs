/**
 * Runtime DOM judgements for the session generation check api() makes.
 *
 * fu_bc23d98f, the cross-session half. showScanDetail asked for a scan and
 * applied whatever came back. Log out — or get a 401 somewhere else on the
 * page, which clears the token and raises the gate — while that request is in
 * the air, and the answer still landed: the previous session's repository,
 * its branches and every finding painted into #scan-modal-body, with that
 * scan's name on the title, under a login gate. The fix is NOT in
 * showScanDetail: api() stamps every request with the session generation and
 * refuses to hand back an answer made under a generation that is gone, which
 * covers all of this page's call sites at once (r_c765f2c2).
 *
 * Three things are judged here, and they need three different scenarios
 * because two different checks are involved:
 *
 *   S1   the session changes while the RESPONSE HEADERS are in the air — the
 *        check in front of api()'s 401 branch;
 *   S1b  the session changes while the BODY is still being read — the check
 *        after res.json(), which is where a JSON response actually arrives;
 *   S1c  a LATE 401 arrives after the reader has already obtained a new
 *        session. The answer must be dropped WITHOUT api() running its 401
 *        branch, because that branch would clear the token the reader just
 *        got and open the gate over a session that is perfectly good.
 *
 * S1-neg is the negative control the other three rest on (r_e40b43cb): the
 * same probe, same stage, same stub, with the session left alone. The scan
 * really does paint, so "the canary is not on screen" is a judgement rather
 * than a probe that never got anywhere.
 *
 * WHAT IS NOT JUDGED HERE. Two scan details opened in order within ONE
 * session, where A's late answer overwrites B — the other half of
 * fu_bc23d98f. api() serves every call site on this page and has no way to
 * know which container a result is bound for, so it cannot tell "A's answer
 * arriving for B" from "#jobs and #schedules each loading", which is ordinary
 * concurrency. That half needs a per-container sequence inside
 * showScanDetail, and fu_bc23d98f does not close on this round.
 *
 * The other thirty-odd api() call sites are covered by the same lines of code
 * but have no runtime evidence here; see this round's report.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { NO_DIALOG_PREAMBLE, SESSION_GEN_PROBE } from "./dom-probes.mjs";
import { ID_A, ID_B, STALE_CANARY, scanDetailRoutes } from "./scan-detail-fixture.mjs";

/** The skeleton's own title, which the guard has to put back. */
const TITLE_BLANK = "扫描结果";
/** What the PRIME leaves there: scan B's name, from the fixture's healthy row. */
const TITLE_PRIMED = "扫描结果 · probe-scan-a";
/**
 * What a successful render of stage 11 would leave there. Built from the
 * fixture's canary the same way staleScan builds the name, so the two cannot
 * drift; the wording around it is typed here rather than read out of the page.
 */
const TITLE_STALE = "扫描结果 · " + STALE_CANARY + "-name";

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runScenario(chrome, tag, mode, mutation) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  return runProbe({
    chrome,
    html,
    probe: SESSION_GEN_PROBE,
    preamble: NO_DIALOG_PREAMBLE,
    routes: scanDetailRoutes(),
    cfg: { idA: ID_A, idB: ID_B, mode },
    hash: "#rp_session=TOKA",
    // Boot, one priming render, then one held-and-released request. The
    // default 8000 is sized for a single render.
    budget: 15000,
  });
}

/**
 * One browser per mode, shared by every case that reads it.
 *
 * Each assertion gets its OWN test(): node:test stops a case at its first
 * failing assertion, so several assertions in one body cannot each be shown
 * to have teeth — a mutation would only ever be proved against the first one
 * (r_5032e706).
 */
const runs = {};
const getRun = (chrome, mode) => (runs[mode] ??= runScenario(chrome, "sesgen_" + mode, mode, null));

/** done + no stub holes + booted + the probe's own body did not throw. */
function snapOf(r) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  const s = r.result.s;
  assert.equal(s.error, undefined, `the probe threw in the browser: ${s.error}`);
  assert.equal(s.found, true, "the probe did not report");
  return s;
}

// ---------------------------------------------------------------------------
// S1: logged out while the response headers were in the air.
// ---------------------------------------------------------------------------

test("S1 premise: the priming render really did paint a scan", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome, "logout");
  snapOf(r);
  // Without this, "the title is 扫描结果" below is satisfied by a
  // showScanDetail that never writes a title at all — the markup ships with
  // that exact string in it.
  assert.equal(r.result.primedTitle, TITLE_PRIMED, "the prime left scan B's name on the title");
  assert.equal(r.result.primedBlank, false, "and a panel in the body");
});

test("S1 premise: the request really was issued and really was released", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  assert.equal(s.intercepted, true, "the detail request went out and was held");
  assert.equal(s.released, true, "and it was let go again — nothing was judged on a request still in the air");
});

test("S1: the dropped answer's data is nowhere in the panel", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  assert.ok(
    s.html.indexOf(STALE_CANARY) < 0,
    `the previous session's scan is on screen: ${s.html.slice(0, 200)}`,
  );
});

test("S1: and what the previous session HAD painted is cleared, not just left alone", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  // closeModal only takes the `open` class off, so "not painted" is not
  // enough: the primed panel would still be sitting there.
  assert.equal(s.blank, true, `#scan-modal-body still holds: ${s.html.slice(0, 200)}`);
});

test("S1: the title goes back to the skeleton's, carrying no scan's name", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  // Strict equality, and with the prime in front of it this has teeth on both
  // sides: TITLE_PRIMED is what it was, TITLE_STALE is what applying the
  // answer would have made it.
  assert.equal(s.title, TITLE_BLANK, "the title still names a scan");
  assert.notEqual(s.title, TITLE_STALE);
});

test("S1: no error bar — the login gate is the whole story", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  assert.equal(s.bar, false, "a banner under the login overlay would only mislead");
  assert.deepEqual(s.alerts, [], "and nothing was thrown at the reader in a native dialog");
});

test("S1 premise: the logout really happened", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "logout"));
  assert.equal(s.gateOpen, true, "the page ends at the login gate");
  assert.equal(s.tokenNow, null, "and the session is gone from storage");
});

// ---------------------------------------------------------------------------
// S1-neg: the same everything, with the session left alone.
// ---------------------------------------------------------------------------

test("S1-neg: with the session untouched, the held answer IS applied", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "keep"));
  assert.ok(s.html.indexOf(STALE_CANARY) >= 0, "the scan did not paint — S1's judgements would be empty");
});

test("S1-neg: and it puts the scan's name on the title", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "keep"));
  assert.equal(s.title, TITLE_STALE);
  assert.equal(s.gateOpen, false, "nobody logged out in this one");
});

// ---------------------------------------------------------------------------
// S1b: the session changed while the BODY was still being read.
// ---------------------------------------------------------------------------

test("S1b premise: the body really was still being read when the session changed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "body"));
  // Without this the case could have been stopped by the FIRST check and
  // would prove nothing about the second one.
  assert.equal(s.jsonCalled, true, "res.json() was never reached");
  assert.equal(s.released, true);
});

test("S1b: an answer whose body arrived after the session changed is dropped too", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "body"));
  assert.ok(s.html.indexOf(STALE_CANARY) < 0, `on screen: ${s.html.slice(0, 200)}`);
});

test("S1b: and the panel is cleared and the title reset", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "body"));
  assert.equal(s.blank, true);
  assert.equal(s.title, TITLE_BLANK);
  assert.equal(s.bar, false);
});

// ---------------------------------------------------------------------------
// S1c: a late 401, after the reader already holds a NEW session.
// ---------------------------------------------------------------------------

test("S1c premise: the request was held while the session was replaced", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "swap401"));
  assert.equal(s.intercepted, true);
  assert.equal(s.released, true);
});

test("S1c: a late 401 does not clear the session the reader just obtained", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "swap401"));
  // This is why the generation check sits in FRONT of api()'s 401 branch and
  // not only after res.json(): that branch does setToken("").
  assert.equal(s.tokenNow, "TOKB", "the new session was thrown away by an answer about the old one");
});

test("S1c: nor does it raise the login gate over a session that is fine", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "swap401"));
  assert.equal(s.gateOpen, false);
});

test("S1c: and the stale panel is still cleared", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = snapOf(await getRun(gate.chrome, "swap401"));
  assert.equal(s.blank, true);
  assert.equal(s.title, TITLE_BLANK);
});

// ---------------------------------------------------------------------------
// Negative controls. One single edit each (r_042eb5ca); which cases each one
// turns red was measured, and this round's report carries the full table.
// ---------------------------------------------------------------------------

const buildFile = (tree) => tree.buildMjs;

/**
 * M-G1: the shared predicate is made to say yes always.
 *
 * NOT "delete one of the two comparisons": there are two check points and
 * they back each other up, so deleting either one on its own leaves S1 green
 * and the control would prove nothing (r_91be44ee). This edit takes out both
 * at once while still being a single edit; M-G1a and M-G1b below are what
 * give each check point its own evidence.
 */
test("negative control: with the generation check disabled, the stale scan paints", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg1", "logout", {
    file: buildFile,
    needle: { scope: "sessionAlive", needle: "return g === _sessionGen;" },
    replacement: "return true;",
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s;
  assert.ok(s.html.indexOf(STALE_CANARY) >= 0, "the previous session's scan is back on screen");
  assert.equal(s.title, TITLE_STALE, "with its name on the title");
  assert.equal(s.gateOpen, true, "under the login gate, which is the whole bug");
});

/** M-G2: setToken stops moving the counter, so no request can ever be stale. */
test("negative control: without setToken bumping the generation, nothing is ever dropped", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg2", "logout", {
    file: buildFile,
    needle: { scope: "setToken", needle: "_sessionGen += 1; " },
    replacement: "",
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.ok(r.result.s.html.indexOf(STALE_CANARY) >= 0, "the counter is what S1 rests on, not luck");
});

/**
 * M-G1a: the check in FRONT of the 401 branch is deleted, the one after
 * res.json() left in place. S1 and S1b are still caught by the survivor; only
 * S1c, where the answer IS a 401, can tell the difference.
 */
test("negative control: without the check before the 401 branch, a late 401 eats the new session", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg1a", "swap401", {
    file: buildFile,
    needle: {
      scope: "api",
      needle: "        if (!sessionAlive(g)) throw staleSession();\n        if (res.status === 401)",
    },
    replacement: "        if (res.status === 401)",
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s.tokenNow, null, "S1c's TOKB is pinned by that check, not by luck");
  assert.equal(r.result.s.gateOpen, true, "and so is the gate staying down");
});

/**
 * M-G1b: the mirror image — the check after res.json() is deleted and the one
 * in front of the 401 branch left in place. Only S1b, where the session
 * changes after the headers are through, can tell.
 */
test("negative control: without the check after res.json(), a body that arrives late is applied", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg1b", "body", {
    file: buildFile,
    needle: {
      scope: "api",
      needle: "        if (!sessionAlive(g)) throw staleSession();\n        return data;",
    },
    replacement: "        return data;",
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.ok(r.result.s.html.indexOf(STALE_CANARY) >= 0, "S1b is pinned by the second check, not by the first");
});

/**
 * M-G4: the dropped answer is raised with a DIFFERENT sentence, so the
 * page's unauthorized guards stop recognising it and the failure falls
 * through to the error bar — under a login gate the reader cannot see it
 * through. Sharing the 401's literal is the decision this control pins.
 */
test("negative control: with a sentence the guards do not know, a drop draws a banner", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg4", "logout", {
    file: buildFile,
    needle: { scope: "staleSession", needle: 'new Error("unauthorized")' },
    replacement: 'new Error("stale")',
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s.bar, true, "S1's `no bar` is pinned by the shared literal");
});

/**
 * M-G5: showScanDetail's guard stops resetting the title and only empties the
 * body. The canary judgements stay green — the body is still cleared — and
 * only the title one moves, which is the whole reason it is a case of its own.
 */
test("negative control: without the title reset, the gone session's scan name stays up", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "sesgen_mg5", "logout", {
    file: buildFile,
    needle: {
      scope: "showScanDetail",
      needle: '{ body.innerHTML = ""; title.textContent = "扫描结果"; return; }',
    },
    replacement: '{ body.innerHTML = ""; return; }',
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s.title, TITLE_PRIMED, "the title the reader is left looking at names the old scan");
  assert.equal(r.result.s.blank, true, "while the body half is untouched by this edit");
});
