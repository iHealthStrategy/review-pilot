/**
 * Runtime DOM judgements for boot: what the page does between "there is a
 * token in storage" and "there is an identity", and what it refuses to render
 * while that is still unknown.
 *
 * bl_4db41cc6-1ce. init() used to catch ANY failure of /api/auth/me with
 * `catch { me = null; }` and leave the token in place, and the hashchange
 * listener is registered unconditionally while showAuth() only puts a class on
 * the gate. So "a valid token + /api/auth/me failing with something that is
 * not a 401" left the page in a half-logged-in state in which every renderX
 * still ran, with me === null — and isAdmin() answers false there. An
 * administrator navigating to #usage read 我的评审用量 over their own data,
 * and the two admin-only sections were simply gone.
 *
 * Two changes are judged here:
 *   · init() classifies the failure (authRetryable) and either keeps the token
 *     and retries three times, or drops it and opens the gate;
 *   · showView returns before anything renders when there is no identity.
 *
 * ONE SHAPE IS NOT COVERED HERE, on purpose: "an unrecognised message". With
 * the api() this page ships, every failure of /api/auth/me arrives as a 401's
 * fixed string, an `HTTP <code>` from httpErrorMessage, the fixed 响应格式异常
 * string, or a rejected fetch — there is no runtime input that produces a
 * fifth. That branch's behaviour (keep the token) is covered in
 * render-jobs.test.mjs at the unit level, where it CAN be produced.
 *
 * Request counts here are counted at the PAGE's fetch, never at the stub
 * server: Chrome retries a reset idempotent GET inside its own HTTP stack, so
 * the server's hit count is not the number of times the page asked
 * (t_f2ce8e98). BOOT_PREAMBLE does the counting.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { BOOT_PREAMBLE, BOOT_PROBE } from "./dom-probes.mjs";

const NOTICE = "正在连接服务,重试中…";
const FAILED = "连接服务失败,请稍后重试(登录状态仍然保留)";
/**
 * What a boot whose session was replaced mid-flight says instead. Typed out
 * here, not derived from anything the page computes: an expectation that the
 * page itself produces is green whatever the page does (r_a145da0e).
 */
const SWAPPED = "登录状态已变化,请刷新页面后继续";
const OIDC_ERR = "login_required";

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

/**
 * One boot, one browser.
 *
 * `mePlan` is the per-attempt script for /api/auth/me, written out in the case
 * beside the assertions that read it. `after` names one post-boot action from
 * the probe's closed table. `seedToken` puts a session in localStorage instead
 * of handing it over in the fragment — needed only where the fragment has to
 * carry something else, because consumeAuthFragment reads rp_session OR
 * oidc_error, never both. `swapTo` asks the preamble to put a DIFFERENT
 * session into storage while the first attempt is still in flight.
 *
 * The budget is 24000 of PAGE time, not wall clock: two retries are 4s of page
 * time and Chrome's virtual clock spends well under a second of real time on
 * them. The headroom is for the controls, where a boot can take the long way.
 */
async function runBoot(chrome, tag, opts) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (opts.mutation) await mutate(opts.mutation.file(tree), opts.mutation.needle, opts.mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  return runProbe({
    chrome,
    html,
    probe: BOOT_PROBE,
    preamble: BOOT_PREAMBLE,
    cfg: { mePlan: opts.mePlan, after: opts.after || "none" },
    bootCfg: { mePlan: opts.mePlan, token: opts.seedToken || "", swapTo: opts.swapTo || "" },
    routes: { "/api/usage/skill": () => ({ rows: [] }) },
    hash: opts.hash === undefined ? "#rp_session=TOKA" : opts.hash,
    budget: 24000,
  });
}

/** Assert the run itself is sound before reading anything out of it. */
function ok(r) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the stub answered everything the page asked for");
  assert.equal(r.result.boot.error, undefined, `the boot snapshot threw: ${r.result.boot.error}`);
  assert.equal(r.result.settled, true, "init() reached one of its two endings");
  return r.result;
}

// ---------------------------------------------------------------------------
// The retryable kinds: keep the token, ask three times, say so, open the gate.
// Three separate runs because they are three different failures — and because
// A1's is produced in the browser rather than by the server.
// ---------------------------------------------------------------------------

const kept = [
  ["A1", "a rejected fetch", ["net", "net", "net"]],
  ["A2", "a 503", ["503", "503", "503"]],
  ["A3", "a 2xx that is not JSON", ["html", "html", "html"]],
];

for (const [id, what, mePlan] of kept) {
  let run = null;
  test(`${id}: ${what} is retried three times and the session is kept`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const s = ok((run ??= await runBoot(gate.chrome, `boot_${id.toLowerCase()}`, { mePlan })));

    assert.equal(s.boot.meCalls, 3, "three attempts, counted at the page's own fetch");
    assert.equal(s.boot.tokenKept, true, "the session survives a failure the server never refused");
    assert.equal(s.boot.gateOpen, true, "and the reader ends up at the login gate");
    assert.equal(s.boot.bootFail, FAILED, "with the one sentence that says the token is still there");
    assert.equal(s.boot.bootStatus, "", "the retrying notice is cleared either way");
    // Whole-string comparisons, not `includes`: the wording must not be able
    // to grow a tail carrying the message, which holds the endpoint path.
    assert.equal(s.boot.authResult, "", "#auth-result belongs to the login button, not to this");
    assert.equal(s.sawNotice, true, "the reader was told the page was retrying");
    assert.equal(s.noticeWithGate, false, "and the gate was NOT up while it was still trying");
    assert.deepEqual(s.rejections, []);
  });
}

// ---------------------------------------------------------------------------
// The refused kinds: the server read the request and said no. One attempt, the
// token goes, the gate opens, and nothing claims the connection failed.
//
// 429 is in this group deliberately. This checkout's server emits no 429
// anywhere and /api/auth/me cannot produce a 403 or a 404 either (its required
// role is viewer, the lowest), so all three can only come from a proxy, a
// gateway or a WAF. Treating them as a refusal is the decided behaviour, not
// an oversight; a real 429 would want Retry-After handled with it and that is
// a separate item.
// ---------------------------------------------------------------------------

const refused = [
  ["A4", "403", ["403"]],
  ["A5", "404", ["404"]],
  ["A6", "429", ["429"]],
  ["A7", "401", ["401"]],
];

for (const [id, code, mePlan] of refused) {
  let run = null;
  test(`${id}: a ${code} is not retried, and the session is dropped`, async (t) => {
    const gate = domGate(t);
    if (!gate) return;
    const s = ok((run ??= await runBoot(gate.chrome, `boot_${id.toLowerCase()}`, { mePlan })));

    assert.equal(s.boot.meCalls, 1, "asked once — a refusal does not earn three more tries");
    assert.equal(s.boot.tokenKept, false, "the token is cleared");
    assert.equal(s.boot.gateOpen, true, "and the gate is the whole story");
    // The empty string is the assertion, not an absence of one: saying
    // 连接服务失败 here would be a false sentence, because the service
    // answered. M5 is the control that this is pinned rather than incidental.
    assert.equal(s.boot.bootFail, "", "nothing claims the connection failed");
    assert.equal(s.boot.bootStatus, "");
    assert.deepEqual(s.rejections, []);
  });
}

// ---------------------------------------------------------------------------
// The two states that must not change.
// ---------------------------------------------------------------------------

let okRun = null;
test("A8: a boot that works is one request, no notice left behind, and a view", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = ok((okRun ??= await runBoot(gate.chrome, "boot_a8", { mePlan: ["ok"] })));

  assert.equal(s.boot.meCalls, 1, "the retry ladder costs a healthy boot nothing");
  assert.equal(s.boot.gateOpen, false);
  assert.equal(s.boot.tokenKept, true);
  assert.equal(s.boot.bootStatus, "");
  assert.equal(s.boot.bootFail, "");
  assert.equal(s.boot.activeView, "view-tasks", "showView ran: the gate does not block a real identity");
  assert.equal(s.boot.navUsers, "", "and applyMe revealed the admin-only nav");
  assert.deepEqual(s.rejections, []);
});

let recoverRun = null;
test("A9: two failures then an answer — the reader never sees the failure text", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = ok((recoverRun ??= await runBoot(gate.chrome, "boot_a9", { mePlan: ["503", "503", "ok"] })));

  assert.equal(s.boot.meCalls, 3, "it used both retries");
  assert.equal(s.sawNotice, true, "and said so while it was trying");
  assert.equal(s.boot.gateOpen, false, "then logged in normally");
  assert.equal(s.boot.bootFail, "", "the failure sentence belongs to the exhausted case only");
  assert.equal(s.boot.bootStatus, "");
  assert.equal(s.boot.activeView, "view-tasks");
  // The frames are what prove the notice was transient rather than never
  // written: a final snapshot alone cannot tell "shown then cleared" from
  // "never shown".
  assert.ok(
    s.frames.some((f) => f.status === NOTICE) && s.frames[s.frames.length - 1].status === "",
    `frames: ${JSON.stringify(s.frames)}`,
  );
});

test("A10: an OIDC error and a boot failure are both readable, neither overwrites the other", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  // The reachable shape: last session's token is still in storage, the reader
  // clicks 登录, the provider fails, and the callback comes back with
  // #oidc_error. consumeAuthFragment reads rp_session OR oidc_error, so the
  // session has to be seeded in storage for the fragment to carry the error.
  const s = ok(
    await runBoot(gate.chrome, "boot_a10", {
      mePlan: ["503", "503", "503"],
      seedToken: "TOKA",
      hash: `#oidc_error=${OIDC_ERR}`,
    }),
  );

  assert.equal(s.boot.authResult, `✗ ${OIDC_ERR}`, "the OIDC error is still there, whole");
  assert.equal(s.boot.bootFail, FAILED, "and the boot failure is there too");
  assert.equal(s.boot.gateOpen, true, "both of them inside the gate the reader is looking at");
  assert.equal(s.boot.tokenKept, true);
});

test("A11: with no session at all, neither boot element is ever written", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = ok(await runBoot(gate.chrome, "boot_a11", { mePlan: ["ok"], hash: "" }));

  assert.equal(s.boot.meCalls, 0, "a logged-out page asks nobody who it is");
  assert.equal(s.sawNotice, false, "and is told nothing about retrying");
  assert.equal(s.boot.bootStatus, "");
  assert.equal(s.boot.bootFail, "");
  assert.equal(s.boot.gateOpen, true);
});

// ---------------------------------------------------------------------------
// Session generation, at its minimum.
// ---------------------------------------------------------------------------

let swapRun = null;
test("A14: an answer made with a session that has since been replaced is dropped", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  // The preamble hands the request to the real fetch and only THEN calls the
  // page's own setToken, so a second session lands while the first attempt is
  // still in the air — through the same door the login and logout paths use
  // (r_7b2f33ca), not by writing to a page variable. The server answers that
  // attempt normally, with an administrator: the answer is perfectly good, it
  // just belongs to a session that is no longer the page's.
  //
  // WHAT THIS CASE IS, now that there are TWO checks. init()'s retry loop
  // compares the token at send against the token at return, and api() stamps
  // every request with the session generation and refuses an answer made
  // under a generation that is gone. Both fire here and both reach the same
  // two statements, so this case judges the OUTCOME on the boot path and is
  // not evidence for either check on its own — the controls below take them
  // one at a time. The general problem, from a request made anywhere else on
  // the page, is judged in test/dom-session-gen.test.mjs.
  const s = ok((swapRun ??= await runBoot(gate.chrome, "boot_a14", { mePlan: ["ok"], swapTo: "TOKB" })));

  assert.equal(s.boot.meCalls, 1, "asked once: a replaced session is not a reason to ask again");
  assert.equal(
    s.boot.tokenIsSwapped,
    true,
    "the NEW session is still in storage — dropping the answer must not drop it too",
  );
  // What "dropped" means, read three ways. None of them is a restatement of
  // the others: the gate is what the reader sees, navUsers is the admin-only
  // nav that applyMe would have revealed had an identity been applied, and
  // activeView is showView having run at all.
  assert.equal(s.boot.gateOpen, true, "the page ends with no identity");
  assert.equal(s.boot.navUsers, "none", "the admin-only nav was never revealed");
  assert.equal(s.boot.activeView, null, "and no view was painted for an identity the page does not have");
  assert.deepEqual(s.rejections, []);
  // fu_7cebead2 / fu_97554bc5. This door used to write the exhausted-retries
  // sentence — `retryable` is still at the true it starts at — and that
  // sentence was a lie: the server answered this request perfectly well, the
  // answer just belonged to a session that is gone. Then it said nothing at
  // all, which left the reader standing at a login gate with a perfectly good
  // NEWER session sitting in storage and no way to know that one refresh
  // would let them in. It now says exactly that, and nothing else: a fixed
  // sentence, through textContent, carrying no part of any message or URL.
  //
  // It still does not clear the token — what is in storage is the newer
  // session, and dropping it would throw away the login the reader has just
  // obtained — so this branch takes neither of the two exits the exhausted
  // path has. (tokenIsSwapped above is the other half of that.)
  //
  // WHAT IS STILL OPEN: the refresh is still the reader's to make. Re-running
  // the attempt with the new token is a different change — it needs an
  // attempt cap, isolation from the existing retry budget, and an argument
  // that a session being replaced over and over cannot spin — and none of
  // that is in this round's scope.
  //
  // Whole-string equality, and the two sentences are mutually exclusive by
  // construction: M-G3 below changes one character of this one, and A1-A3
  // pin the other.
  assert.equal(s.boot.bootFail, SWAPPED, "the reader is not told that a refresh is all it takes");
});

// ---------------------------------------------------------------------------
// showView's guard. These are the symptom the round was opened on.
// ---------------------------------------------------------------------------

let halfRun = null;
test("A12: with the gate up, navigating to #usage renders nothing and asks for nothing", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = ok(
    (halfRun ??= await runBoot(gate.chrome, "boot_a12", {
      mePlan: ["503", "503", "503"],
      after: "hashUsage",
    })),
  );
  assert.equal(s.after.error, undefined, `the follow-up threw: ${s.after && s.after.error}`);

  // The old symptom, stated as its negation: renderUsage did not run, so there
  // is no heading to be wrong, and the request it would have made was never
  // sent carrying a token the page has no identity for.
  assert.equal(s.after.skillCalls, 0, "no request went out for a page with no identity");
  assert.equal(s.after.usageTitle, null, "#usage was not rendered at all");
  assert.equal(s.after.activeView, null, "and no view was switched to");
  assert.equal(s.after.gateOpen, true, "the gate is still what the reader sees");
  assert.deepEqual(s.rejections, []);
});

let logoutRun = null;
test("A13: after logging out, a hash change changes neither the view nor rp_view", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = ok(
    (logoutRun ??= await runBoot(gate.chrome, "boot_a13", { mePlan: ["ok"], after: "logoutThenHash" })),
  );
  assert.equal(s.after.error, undefined, `the follow-up threw: ${s.after && s.after.error}`);

  const { before, after: post } = s.after;
  assert.equal(before.activeView, "view-tasks", "premise: a view was active before logging out");
  assert.equal(before.rpView, "tasks", "premise: and rp_view recorded it");
  // The connected behaviour change, recorded rather than assumed: whatever was
  // active STAYS active under the gate — nothing is torn down — and the next
  // session still opens where this one left off, because a half-identified
  // page can no longer rewrite that.
  assert.equal(post.activeView, "view-tasks", "the view underneath is left as it was");
  assert.equal(post.rpView, "tasks", "and where the NEXT session opens is not rewritten");
  assert.equal(post.skillCalls, 0, "nothing was loaded for a reader who just left");
  assert.equal(post.gateOpen, true);
  assert.equal(post.tokenKept, false);
});

// ---------------------------------------------------------------------------
// Negative controls. One single-edit mutation each (r_042eb5ca), so a red one
// names exactly which property went missing. Each was measured red; the case
// it turns red is named in its comment.
// ---------------------------------------------------------------------------

const buildFile = (tree) => tree.buildMjs;

/** M1: showView's guard is removed — the half-logged-in render comes back. */
test("negative control: without the guard, a gated page renders #usage anyway", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m1", {
    mePlan: ["503", "503", "503"],
    after: "hashUsage",
    mutation: { file: buildFile, needle: "        if (!me) return;\n        // The hash is the source of truth", replacement: "        // The hash is the source of truth" },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result;
  // Both halves of the symptom are back: a request goes out, and #usage is
  // painted with the per-user heading at an administrator.
  assert.equal(s.after.skillCalls, 1, "the request the guard was stopping");
  assert.equal(s.after.usageTitle, "我的评审用量", "and the heading this round was opened on");
});

/** M2: the refuse path stops clearing the token — the half state is back. */
test("negative control: without the clear, a refused boot leaves the token behind", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m2", {
    mePlan: ["403"],
    mutation: { file: buildFile, needle: '            else setToken("");', replacement: "            else me = null;" },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.boot.tokenKept, true, "A4-A7 would go green on a page that kept it");
});

/** M3: the ladder is emptied — one attempt instead of three. */
test("negative control: with no delays left, a retryable failure is tried once", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m3", {
    mePlan: ["503", "503", "503"],
    mutation: { file: buildFile, needle: "const BOOT_RETRY_DELAYS_MS = [1000, 3000];", replacement: "const BOOT_RETRY_DELAYS_MS = [];" },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.boot.meCalls, 1, "A1-A3's count of three is pinned by the ladder, not by luck");
});

/** M4: the failure sentence is never written. */
test("negative control: without the write, an exhausted boot says nothing", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m4", {
    mePlan: ["503", "503", "503"],
    mutation: { file: buildFile, needle: '                "连接服务失败,请稍后重试(登录状态仍然保留)";', replacement: '                "";' },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.boot.bootFail, "", "A1-A3 catch a silent exhausted boot");
  assert.equal(r.result.boot.tokenKept, true, "and the rest of that path is unchanged");
});

/** M5: the sentence is written unconditionally — a refusal is relabelled. */
test("negative control: unconditionally, a refused boot claims the connection failed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m5", {
    mePlan: ["403"],
    mutation: { file: buildFile, needle: "            if (retryable)\n", replacement: "            if (true)\n" },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  // This is what A4-A7's `bootFail === ""` is for: a 403 would be reported to
  // the reader as a connection failure, which the service answering disproves.
  assert.equal(r.result.boot.bootFail, FAILED, "A4-A7 catch the false sentence");
});
/**
 * M6 used to be A14's negative control: delete init()'s token comparison and
 * the replaced session's answer got applied. It is not that any more. api()
 * now refuses the answer on its own, so this single edit leaves A14's
 * outcome exactly as it is — and a control whose edit changes nothing must
 * not be reported as evidence (r_91be44ee, r_8a2781e2).
 *
 * What it still measures is worth keeping, so it is kept with its judgements
 * turned round: it shows that api()'s guard ALONE carries the boot path. M8
 * below is the mirror — init()'s comparison alone carries it too. Neither is
 * a negative control for A14; together they say why A14 cannot have one that
 * is a single edit, and the discriminating evidence for api()'s guard lives
 * in test/dom-session-gen.test.mjs.
 */
test("api()'s guard alone drops a replaced session's answer, with init()'s comparison gone", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m6", {
    mePlan: ["ok"],
    swapTo: "TOKB",
    mutation: {
      file: buildFile,
      needle: "              if (token() !== sent) { me = null; sessionChanged = true; break; }\n",
      replacement: "",
    },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  // Unchanged from A14: no identity is applied, so the admin-only nav stays
  // hidden and no view is painted.
  assert.equal(r.result.boot.navUsers, "none", "api() refused the answer by itself");
  assert.equal(r.result.boot.activeView, null, "so nothing was painted for an identity the page does not have");
  assert.equal(r.result.boot.tokenIsSwapped, true, "and the new session is still in storage");
});

/**
 * M8: the mirror of M6. api()'s shared predicate is made to say yes always,
 * leaving init()'s token comparison as the only check — and A14's outcome is
 * again unchanged. Like M6 this is a subsumption measurement, not a negative
 * control: it is here so that the pair of them, measured rather than argued,
 * says why no single edit can turn A14 red.
 */
test("init()'s comparison alone drops it too, with api()'s generation check disabled", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m8", {
    mePlan: ["ok"],
    swapTo: "TOKB",
    mutation: {
      file: buildFile,
      needle: { scope: "sessionAlive", needle: "return g === _sessionGen;" },
      replacement: "return true;",
    },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.boot.navUsers, "none", "init()'s own comparison still refuses the answer");
  assert.equal(r.result.boot.activeView, null);
  assert.equal(r.result.boot.tokenIsSwapped, true);
});

/**
 * M7: the `sessionChanged` half of the collapsed condition is deleted, so the
 * generation-check door falls back through the exhausted-retries exit and
 * writes 连接服务失败 again — the false sentence fu_7cebead2 reported.
 *
 * A14's control and only A14's: no other case in this file replaces a session
 * mid-flight, so this edit leaves every one of them green. It is also the
 * complement of M6 — M6 deletes the check itself (the answer gets applied),
 * this one keeps the check and breaks only what the page SAYS afterwards.
 */
test("negative control: without sessionChanged, a door that worked claims the connection failed", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_m7", {
    mePlan: ["ok"],
    swapTo: "TOKB",
    mutation: {
      file: buildFile,
      needle: "          if (!me && !sessionChanged) {\n",
      replacement: "          if (!me) {\n",
    },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(
    r.result.boot.bootFail,
    FAILED,
    "A14's empty bootFail is pinned by the new flag, not by luck",
  );
  // The rest of A14 is untouched by this edit: the answer is still dropped.
  // Said out loud so the control cannot be read as "the generation check broke".
  assert.equal(r.result.boot.navUsers, "none", "the answer is still dropped");
  assert.equal(r.result.boot.activeView, null);
});

/**
 * M-G3: one character of the replaced-session sentence is changed.
 *
 * A14's is the only case that reads it, so this is A14's control and only
 * A14's — the exhausted-retries sentence A1-A3 read is a different literal
 * and this edit does not touch it. It runs through the real browser rather
 * than against the source text, because #boot-fail's textContent is a write
 * point this round added (r_9edc954b).
 */
test("negative control: one character off, and A14's sentence assertion goes red", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runBoot(gate.chrome, "boot_mg3", {
    mePlan: ["ok"],
    swapTo: "TOKB",
    mutation: {
      file: buildFile,
      needle: '              "登录状态已变化,请刷新页面后继续";',
      replacement: '              "登录状态已变化,请刷新页面后继读";',
    },
  });
  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.notEqual(r.result.boot.bootFail, SWAPPED, "A14's wording is pinned byte for byte, not by luck");
  assert.equal(r.result.boot.bootFail, "登录状态已变化,请刷新页面后继读");
});
