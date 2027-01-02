/**
 * Runtime DOM judgements for the 用户管理 section's error state.
 *
 * bl_5f0e0f7f-dab, the users slice. The section used to read the user list
 * through `load()`, whose fallback comes back on ANY failure — so a 500, a
 * 403, a dropped connection or a 2xx that is not JSON all rendered a table
 * with nothing but a header, and, when roles are IdP-managed, a note above it
 * saying the roles come from authentik. Read together that says "the identity
 * provider synced nobody", on the one section that answers "who is on this
 * deployment", to the one reader who would then go digging through authentik
 * groups. Nothing short of a real render can tell that apart from a
 * deployment that genuinely has no users, which is why these judgements live
 * here and not in a source assertion.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { USERS_PROBE } from "./dom-probes.mjs";
import {
  C4XX,
  CANARY_MAIL,
  CANARY_TOK,
  NOT_JSON,
  USERS_CFG,
  userRoutes,
} from "./users-fixture.mjs";

// The wording is asserted WHOLE, not by `includes`. That is deliberate and it
// is what catches a bar whose text got something appended to it — err.message
// carries the request path and, on other branches, the server's own words.
// "稍后自动重试" here would also be a promise of a retry that never comes:
// #users is not polled.
const BAR_5XX = "用户列表加载失败:服务暂时不可用,点「重试」重新加载";
const BAR_NOT_JSON = "用户列表加载失败:服务返回格式异常,点「重试」重新加载";
const BAR_PREFIX = "用户列表加载失败:";

// Positive claims about the user list that no failure wording may make.
const LIES = ["没有用户", "暂无用户", "一个都没有", "还没有"];

// authentik 说明的第 1 句分两档:成功态说「此处只读」—— 指的是表里那一列只读
// 的角色单元格;失败态表被错误条替换掉,那半句没有指代对象,换成一句讲这个页面
// 本身的话。第 2 句两态都成立,原文不动。
const NOTE_OK_TAIL = "此处只读。";
const NOTE_ERR_TAIL = "不在这个页面上改。";
const NOTE_SECOND = "请在 authentik 中调整用户所属的组。";
const NOTE_FULL_OK =
  "角色由身份提供方(authentik)按用户组统一管理,此处只读。请在 authentik 中调整用户所属的组。";

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runScenario(chrome, tag, mutation, extraRoutes) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  return runProbe({
    chrome,
    html,
    probe: USERS_PROBE,
    cfg: USERS_CFG,
    routes: { ...userRoutes(), ...(extraRoutes || {}) },
    hash: "#rp_session=TOKA",
    // Nine stages behind one boot, plus the page's own polling. The default
    // 8000 is sized for a single render.
    budget: 20000,
  });
}

let usersRun = null;
const getRun = (chrome) => (usersRun ??= runScenario(chrome, "users", null));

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
  assert.equal(s.renderThrew, undefined, `${key}: renderUsers threw: ${s.renderThrew}`);
  return s;
}

// ---------------------------------------------------------------------------
// P6 / P5: the premise, and the half of the round that must NOT change.

/**
 * The premise every other case rests on: the branch under judgement is
 * REACHED, and the things later cases expect to DISAPPEAR are here to begin
 * with. Without it, "no select appeared" could just mean "nothing rendered".
 */
test("premise: the user table really renders for an admin", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  assert.equal(s.table, true, "there is a table");
  assert.equal(s.rows, 2, "both fixture users are on screen");
  assert.equal(s.selects, 2, "and each row has an editable role select");
  assert.equal(s.userA, true, "the fixture's user is named");
  assert.equal(s.bar, false, "a healthy load paints no bar");
  // emailOf is untouched by this round: the synthetic placeholder address the
  // IdP leaves behind is still hidden.
  assert.equal(s.placeholderMail, false, "@users.noreply.local is still hidden");
});

test("a 200 that really is empty still renders the table, not the bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // The single most likely way to break this round: folding "empty" and
  // "failed" into one branch. A deployment with no users is a real state and
  // it must still render exactly what it rendered before — a table with a
  // header and no rows.
  assert.equal(s.table, true, "a genuine empty list still renders the table");
  assert.equal(s.rows, 0, "with no rows");
  assert.equal(s.bar, false, "and no bar");
});

// ---------------------------------------------------------------------------
// P1 / P3: the failure state itself.

test("a 500 paints the bar instead of an empty user table", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // The whole point of the round: no TABLE ELEMENT at all. "zero rows" would
  // be satisfied by the header-only table that was the lie.
  assert.equal(s.table, false, "a failed load must not paint a user table");
  assert.equal(s.rows, 0);
  // An action on data we do not have: the select writes a role for a user id
  // read off the list that failed to load. s1 proves it would otherwise be here.
  assert.equal(s.selects, 0, "no operations entry point over absent data");
  assert.equal(s.bar, true, "the section says it failed");
  assert.equal(s.barText, BAR_5XX);
  assert.equal(s.retry, true);
  assert.equal(s.barAria, "polite");
  for (const lie of LIES) assert.ok(s.barText.indexOf(lie) < 0, `${s.barText} claims ${lie}`);
});

test("without IdP-managed roles the failure state is the bar and nothing else", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // The second of the two shapes this section has. rolesManagedExternally is
  // false in the default stub, so the authentik note is not rendered at all —
  // and that must not be mistaken for "the note was dropped on failure",
  // which is what the next case (a separate boot) is for.
  assert.equal(s.note, false, "there is no note to keep in this configuration");
  assert.equal(s.bar, true);
});

test("with IdP-managed roles the note survives the failure, above the bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  // rolesManagedExt is set ONCE, at boot, from /api/auth/me — so the true
  // state needs its own run. The probe is not allowed to assign the page's
  // top-level variable directly: that would be the test reaching around the
  // code under judgement to arrange the state it then judges.
  const r = await runScenario(gate.chrome, "users_idp", null, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-admin", name: "Probe Admin", role: "admin" },
      rolesManagedExternally: true,
    }),
  });
  const s = stageOf(r, "s3");

  // r_81b26342 case 3: the note's first sentence points at the table, its
  // second ("请在 authentik 中调整用户所属的组") is still something the reader
  // can act on with the table missing. So it stays, unchanged, and above.
  assert.equal(s.note, true, "the authentik note is still there");
  assert.equal(s.noteFirst, true, "and it reads before the error bar, not after");
  assert.equal(s.bar, true);
  assert.equal(s.barText, BAR_5XX);
  assert.equal(s.table, false, "the bar replaced the table, not the container");
  // V2.2 第 1 句换档:表没了,「此处只读」没有指代对象,所以它不许再出现;
  // 换上的那半句讲的是这个页面不接受改角色,与表在不在无关。第 2 句原样留着
  // —— 读者没有表照样能照做,那正是 r_81b26342 情形三保留它的理由。
  assert.ok(s.noteText.includes(NOTE_ERR_TAIL), s.noteText);
  assert.ok(!s.noteText.includes(NOTE_OK_TAIL), "a caption for a column that is not rendered");
  assert.ok(s.noteText.includes(NOTE_SECOND), s.noteText);
  // V2.3 换档之后它仍然不替用户列表表态:列表取没取到,这一段一个字都不说。
  for (const lie of LIES) assert.ok(s.noteText.indexOf(lie) < 0, `${s.noteText} claims ${lie}`);
  // In this configuration the role cell is read-only anyway; the healthy stage
  // confirms the run really is in the IdP-managed shape.
  const healthy = stageOf(r, "s1");
  assert.equal(healthy.selects, 0, "premise: IdP-managed roles render read-only");
  assert.equal(healthy.note, true);
  assert.equal(healthy.rows, 2);
  // V2.1 成功态的那一段逐字不变,整句比对而不是 includes:片段比对挡不住在
  // 开头或结尾多接一句话。
  assert.equal(healthy.noteText, NOTE_FULL_OK, healthy.noteText);
});

// ---------------------------------------------------------------------------
// P4 / C2: the other failure causes.

test("a 403 shows the server's own wording as text, and never says there are no users", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  assert.equal(s.probeEls, 0, "the server's wording must not become an element");
  assert.ok(s.barText.includes(C4XX), `it is there, as plain text: ${s.barText}`);
  assert.ok(s.barText.startsWith(BAR_PREFIX), s.barText);
  // The reading that drives the wrong action. A 403 means "you may not see
  // this list", never "this list is empty".
  for (const lie of LIES) assert.ok(s.barText.indexOf(lie) < 0, `${s.barText} claims ${lie}`);
  assert.equal(s.table, false);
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
  assert.equal(s.table, false);
});

/**
 * The canary: a made-up address and a made-up token in the 500 and non-JSON
 * bodies, asserted absent from #users and from the page's visible text.
 *
 * WHAT THIS CASE DOES NOT VERIFY, measured on this checkout: with today's
 * `api()` and `httpErrorMessage`, neither of those two bodies can reach
 * `err.message` at all — the 5xx branch of `httpErrorMessage`
 * (src/render-jobs.mjs:469-475) returns a fixed string and never splices in
 * the detail, and a non-JSON 2xx makes `api()` throw one fixed string of its
 * own. So this assertion is GREEN today no matter what the bar's wording is
 * built from; appending `err.message` to it would not turn it red. It is a
 * pin on the ARRANGEMENT, not a test of the wording: it goes red the day
 * somebody adds a `res.text()` here, or renders a 5xx detail. The judgement
 * that can actually tell a polluted wording from a clean one is the
 * byte-for-byte equality on `barText` in the 500 and non-JSON cases above.
 */
test("the 500 and non-JSON response bodies never reach the page", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  for (const key of ["s3", "s5"]) {
    const s = stageOf(r, key);
    assert.equal(s.canaryIn, false, `${key}: a response body reached #users`);
    // The whole visible page, so that content painted into the WRONG container
    // is caught too.
    assert.equal(s.bodyCanary, false, `${key}: a response body reached the page`);
    assert.ok(s.barText.indexOf(CANARY_MAIL) < 0, s.barText);
    assert.ok(s.barText.indexOf(CANARY_TOK) < 0, s.barText);
  }
});

// ---------------------------------------------------------------------------
// P8 / P7 / P9 / P10: the behaviours around the bar.

test("the retry button really re-issues the request and brings the list back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.before.bar, true, "premise: it started from the failure state");
  assert.equal(s.before.table, false);
  assert.equal(s.timedOut, undefined, "the retry never landed");
  assert.ok(s.calls >= 1, "the click really went back to /api/users");
  assert.equal(s.after.bar, false, "the bar is gone");
  assert.equal(s.after.table, true, "and the real table is back");
  assert.equal(s.after.rows, 2);
  // Nothing polls #users — renderUsers runs on showView("users") and on the
  // re-render after a failed role change — so the click is the only thing
  // that can have turned one into the other.
});

test("a viewer sees the admin-only notice and the user list is never requested", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "users_viewer", null, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-viewer", name: "Probe Viewer", role: "viewer" },
      rolesManagedExternally: false,
    }),
  });
  const s = stageOf(r, "s1");

  assert.equal(s.adminOnly, true, "the section says it is admin-only");
  assert.equal(s.table, false);
  assert.equal(s.bar, false, "and no error bar, because nothing was attempted");
  // The isAdmin() guard comes BEFORE the request. A 403 bar here would be a
  // worse answer than the notice, and it would mean the page asked a question
  // it already knew the answer to. Asserted over the LAST stage so that all
  // nine renders are covered, not just the first.
  const last = stageOf(r, "s9");
  assert.equal(last.calls, 0, "no render in this run ever fetched /api/users");
});

test("a 401 leaves the login gate to it and paints no bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  // Premise: the stage before this one left #users in a NON-error state. On a
  // 401 renderUsers returns without rewriting #users at all, so what this case
  // reads is whatever was left — coming in from an error bar would make "no
  // bar" unreadable.
  const prev = stageOf(r, "s7again");
  assert.equal(prev.bar, false, "premise: the section was healthy going in");
  assert.equal(prev.table, true);

  const s = stageOf(r, "s9");
  assert.equal(s.bar, false, "an HTTP banner under the login overlay only misleads");
  assert.equal(s.table, true, "the previous stage's content is simply left alone");
  assert.equal(s.rows, 2);
});

/**
 * The known pile-up, FIXED AS CURRENT BEHAVIOUR rather than improved: a role
 * PATCH fails, build.mjs:1992 alerts and re-renders, and that re-render's GET
 * fails too — so the reader gets a modal AND a bar. The alert is a separate
 * backlog item (bl_57e2793e-dbb, the 9 alert(e.message) sinks) and this round
 * does not touch that line. This case exists so that whoever does take it on
 * finds the present behaviour written down.
 */
test("a failed role change on top of a failed reload: both the alert and the bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s8");

  assert.equal(s.hadSelect, true, "premise: the retry pair left an editable table behind");
  assert.equal(s.alertsAfter - s.alertsBefore, 1, "the PATCH failure still alerts");
  assert.equal(s.timedOut, undefined, "the un-awaited re-render did land");
  assert.equal(s.bar, true, "and the failed reload under it paints the bar");
  assert.equal(s.barText, BAR_5XX);
  assert.equal(s.table, false);
});

test("nothing in the healthy run rejects without a handler", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  // build.mjs's role-change catch calls renderUsers() without awaiting it, so
  // a render that throws on that path is a genuinely unhandled rejection that
  // the probe's own try/catch cannot see (t_150e331b). On the real code it
  // never throws, and this says so out loud.
  assert.deepEqual(r.result.rejections, []);
});

// ---------------------------------------------------------------------------
// Negative controls. One mutation each, so a red one names exactly which
// property went missing. They are run per r_d21ad237: each was measured red,
// and which case caught it is recorded in its comment.

/**
 * M1: the row is removed from errorBarKind's closed table.
 *
 * errorBarKind throws on an unknown kind by design, so the render dies where
 * the bar would have been built. Caught by the 500 case. The companion
 * mutation (flipping this row's autoRetry to true) is NOT kept as a resident
 * control: its effect is on the wording only, and
 * `test/render-jobs.test.mjs`'s unit case for #users pins that same value
 * without paying for a browser launch (r_53f00ac8 B(2)). This run already
 * demonstrates the harness can tell a change to that table apart.
 */
const M1 = {
  file: (tree) => tree.renderJobs,
  needle: '    users: { subject: "用户列表", autoRetry: false },\n',
  replacement: "",
};

test("negative control: dropping the closed-table row takes the bar down with it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m1", M1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.ok(s.renderThrew, "errorBarKind really does refuse an unregistered kind");
  assert.equal(s.bar, false, "and no bar is painted");
});

/**
 * M2: the catch is reached, and the section renders the empty table anyway.
 * This is the control the backlog item itself asks for, and it guards the ONE
 * user-visible change of this round — without it, someone restoring the
 * header-only table on the failure path would leave every case above green.
 */
const M2 = {
  file: (tree) => tree.buildMjs,
  needle: '          section = jobsErrorBarHtml("users");',
  replacement:
    '          section = "<table><thead><tr><th>名称</th><th>邮箱</th><th>角色</th>"\n' +
    '            + "<th>创建时间</th></tr></thead><tbody></tbody></table>";',
};

test("negative control: a failure that renders the empty table is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.table, true, "the header-only table really does come back");
  assert.equal(s.rows, 0, "with nothing in it — exactly the lie");
  assert.equal(s.bar, false);
  // A consequence worth naming: with no bar built, the wording write below the
  // innerHTML has nothing to write into and renderUsers dies there. That is
  // the mutated page's behaviour, not a hole in the probe — the snapshot above
  // was taken after the paint and is what the case judges.
  assert.ok(s.renderThrew, "the render died after painting the empty table");
});

/** M3: the whole section is painted into the wrong container. */
const M3 = {
  file: (tree) => tree.buildMjs,
  needle: '        document.querySelector("#users").innerHTML = note + section;',
  replacement: '        document.querySelector("#tokens").innerHTML = note + section;',
};

test("negative control: painting the section into another container is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m3", M3);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.bar, false, "#users got neither a bar");
  assert.equal(s.table, false, "nor a table");
});

/**
 * M5a: the 401 guard is removed.
 *
 * The needle carries the line above it: `e.message === "unauthorized"` appears
 * five times in build.mjs now, and `mutate` requires an anchor that is unique.
 */
const M5a = {
  file: (tree) => tree.buildMjs,
  needle:
    '          if (e && e.message === "unauthorized") return;\n' +
    "          err = e;\n" +
    "        }\n" +
    '        const roleOpts = (sel) => ["viewer", "member", "admin"]',
  replacement:
    "          err = e;\n" +
    "        }\n" +
    '        const roleOpts = (sel) => ["viewer", "member", "admin"]',
};

test("negative control: without the 401 guard an HTTP banner lands under the login gate", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m5a", M5a);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s9;
  assert.equal(s.error, undefined, `s9 threw: ${s.error}`);
  assert.equal(s.bar, true, "the 401 really does paint a bar once the guard is gone");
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
    "          err = e;\n" +
    "        }\n" +
    '        const roleOpts = (sel) => ["viewer", "member", "admin"]',
  replacement:
    "          if (e) return;\n" +
    "          err = e;\n" +
    "        }\n" +
    '        const roleOpts = (sel) => ["viewer", "member", "admin"]',
};

test("negative control: a guard that swallows every failure is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m5b", M5b);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.bar, false, "a 500 now paints nothing at all");
  // And #users is simply left showing whatever the previous stage put there —
  // stage 2's genuinely-empty table. Silent staleness, which is the failure
  // mode a too-wide guard produces.
  assert.equal(s.table, true, "the previous stage's content is left on screen");
});

/** M6: the isAdmin() guard is removed, so a viewer's page asks anyway. */
const M6 = {
  file: (tree) => tree.buildMjs,
  needle:
    '        if (!isAdmin()) { document.querySelector("#users").innerHTML = ' +
    "'<p class=\"muted\">仅管理员可见。</p>'; return; }\n",
  replacement: "",
};

test("negative control: without the isAdmin guard a viewer's page requests the user list", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m6", M6, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-viewer", name: "Probe Viewer", role: "viewer" },
      rolesManagedExternally: false,
    }),
  });

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s1;
  assert.equal(s.error, undefined, `s1 threw: ${s.error}`);
  assert.equal(s.adminOnly, false, "the notice is gone");
  assert.ok(s.calls > 0, "and the page really did go and ask for the user list");
});

/**
 * M7: the bar's wording is written as innerHTML.
 *
 * `dom-tokens.test.mjs` and `dom-rulesets.test.mjs` have the same control, but
 * each guards ITS OWN line. This is a new write point for unescaped,
 * server-supplied text and nothing there can answer for it.
 */
const M7 = {
  file: (tree) => tree.buildMjs,
  needle: '          document.getElementById("users-error-text").textContent =',
  replacement: '          document.getElementById("users-error-text").innerHTML =',
};

test("negative control: writing the bar's wording as innerHTML executes the 403 body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m7", M7);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s4;
  assert.equal(s.error, undefined, `s4 threw: ${s.error}`);
  assert.ok(s.probeEls >= 1, "the server's wording really does become an element");
});

/**
 * M8: NOTE_HEAD_ERR goes back to carrying NOTE_HEAD_OK's text — one edit, the
 * string literal and nothing else. The failure state then tells the reader the
 * role is read-only "此处", pointing at a column that the bar replaced.
 *
 * Needs its own boot with rolesManagedExternally:true, same as the positive
 * case above: rolesManagedExt is read once, at boot, from /api/auth/me.
 */
const M8 = {
  file: (tree) => tree.buildMjs,
  needle: "角色由身份提供方(authentik)按用户组统一管理,不在这个页面上改。",
  replacement: "角色由身份提供方(authentik)按用户组统一管理,此处只读。",
};

test("negative control: the read-only caption back on the failure state points at no column", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "us_m8", M8, {
    "/api/auth/me": () => ({
      user: { id: "u_probe", handle: "probe-admin", name: "Probe Admin", role: "admin" },
      rolesManagedExternally: true,
    }),
  });

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = stageOf(r, "s3");
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.equal(s.note, true, "premise: the note is rendered in this configuration");
  assert.equal(s.table, false, "premise: and the table really is gone");
  // Both tiers collapse to one, and it is the wrong one for this state.
  assert.ok(s.noteText.includes(NOTE_OK_TAIL), "the failure state says 此处只读 again");
  assert.ok(!s.noteText.includes(NOTE_ERR_TAIL), "and the rewritten half is gone");
  // The healthy state is untouched: that is what makes this one edit, not two.
  assert.equal(stageOf(r, "s1").noteText, NOTE_FULL_OK, "s1 still reads the same");
});
