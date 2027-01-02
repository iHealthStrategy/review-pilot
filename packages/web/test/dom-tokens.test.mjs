/**
 * Runtime DOM judgements for the #tokens section's error state.
 *
 * bl_1f29c2b2-ebb: the personal-token list used to be `load("/api/tokens",
 * [])`, and `load()` hands its fallback back on ANY failure. A 500 therefore
 * rendered the empty state — "you have none, create one if you like" — on the
 * one view whose job is telling the reader which credentials exist. Nothing
 * short of a real render could tell that apart from "you genuinely have none",
 * which is why the judgements live here and not in a source assertion.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { TOKENS_PROBE } from "./dom-probes.mjs";

// Canaries: ten characters each, and each one sits at byte 0 of its body.
// V8's SyntaxError quotes only the first ten characters of what it failed to
// parse, so a canary placed any later could not be detected even if it leaked.
const C500 = "CANARY500X";
const C200 = "CANARY200X";
// The 4xx branch passes the server's own wording through. No double quote, for
// the reason spelled out in dom.test.mjs: the same text has to survive both a
// textContent and (under the mutation) an innerHTML write, and the judgement
// must not hinge on the parser's error recovery.
const C4XX = "<b data-probe=x>BOOM</b>";

const CPOST = "CANARYPOST";
const NOT_JSON = " <!DOCTYPE html><html>proxy</html>";

// Obviously fake, and shaped like nothing real: no rp_ / rpat_ / rsk_ prefix,
// so nothing here can be mistaken for a credential in a dump or a log.
const FAKE_ROW = { id: "tok_fake_1", name: "probe-fake", prefix: "FAKEPFX", lastUsedAt: null };

const H3_CARD = "① 安装本地 Skill(命令已内置 token)";
const H3_LIST = "② 个人访问令牌(可选,用于 API / MCP)";

const TOKENS_CFG = {
  // The jobs list is not what this file judges, but the page polls it and an
  // unanswered route would paint an error bar over the DOM being read.
  jobs: [],
};

function tokenRoutes() {
  return {
    // defaultRoutes answers kind:"admin", and renderTokens returns early for
    // admin (build.mjs:1008) — the whole branch below it would never run.
    "/api/auth/skill-token": () => ({ kind: "user", token: "SKILLTOKFAKE", configured: true }),
    "/api/tokens": (req, state) => {
      // Creating a token: 200, and a body that is not JSON. The canary is at
      // byte 0 because V8 quotes only the first ten characters of what it
      // could not parse — placed any later it could leak unnoticed.
      if (req.method === "POST") {
        return rawResponse(200, "text/html; charset=utf-8", CPOST + NOT_JSON);
      }
      switch (state.stage) {
        case 1: return [];
        case 2: return [FAKE_ROW];
        case 3: return rawResponse(500, "application/json", JSON.stringify({ error: C500 }));
        case 4: return rawResponse(200, "text/html; charset=utf-8", C200 + NOT_JSON);
        case 5: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 6: return [FAKE_ROW];
        // 9 / 10 are the retry-click pair (fu_595a6a4d): fail, then recover.
        // They take numbers nothing else uses so the probe can visit them
        // between 7 and 8 without renumbering a single existing judgement.
        case 9: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 10: return [FAKE_ROW];
        case 8: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        default: return [];
      }
    },
  };
}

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
    probe: TOKENS_PROBE,
    cfg: TOKENS_CFG,
    routes: tokenRoutes(),
    hash: "#rp_session=TOKA",
    // Eight stages behind one boot. The default 8000 is sized for a single
    // render; this one has to get through seven of them plus the page's own
    // polling.
    budget: 20000,
  });
}

let tokensRun = null;
const getRun = (chrome) => (tokensRun ??= runScenario(chrome, "tokens", null));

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

/**
 * The premise every other case rests on: the branch under judgement is
 * REACHED. build.mjs returns early for an env-admin skill token, so until this
 * scenario started answering kind:"user", the personal-token path had never
 * run under a probe at all. Without this, "no error bar appeared" could just
 * mean "nothing rendered".
 */
test("premise: the personal-token section really renders for a DB user", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  assert.deepEqual(s.h3, [H3_CARD, H3_LIST], "both headings, in order");
  assert.equal(s.empty, true, "a genuine empty list still says so");
  assert.equal(s.bar, false);
  assert.equal(s.table, false);
  assert.equal(s.card, true);
});

test("a token list that loaded renders the table, not an error", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  assert.equal(s.table, true);
  assert.equal(s.bar, false);
  assert.equal(s.empty, false, "a non-empty list must not also claim to be empty");
  assert.ok(s.html.includes("FAKEPFX"), "the row really came from the stub");
});

test("a 500 shows an error bar, and never the empty state", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // The bar itself, with the affordances the jobs one has.
  assert.equal(s.bar, true, "a failed load must say so");
  assert.equal(s.barAria, "polite");
  assert.equal(s.retry, true, "and offer a way to try again");

  // The lie that is being removed: "you have no tokens" when the truth is
  // "we could not find out".
  assert.equal(s.empty, false, "the empty state must not be shown on a failure");
  assert.equal(s.table, false, "and neither must a stale table");

  // ...and only that section. The install card above comes from a different
  // request and still works; blanking it too would be the #rulesets
  // admin-403 bug in a new place.
  assert.equal(s.card, true, "the ① install card survives");
  assert.deepEqual(s.h3, [H3_CARD, H3_LIST], "both headings survive");

  assert.ok(s.barText.startsWith("个人访问令牌加载失败"), s.barText);
  // No auto-retry is promised: nothing polls this section.
  assert.doesNotMatch(s.barText, /自动重试/);
});

test("the server's 500 body never reaches the DOM", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  const s3 = stageOf(r, "s3");
  const s4 = stageOf(r, "s4");

  // 5xx wording is fixed and interpolates nothing: rest-api.ts hands an
  // unclassified exception's own text back, which can carry a connection
  // string's password or an internal hostname.
  assert.ok(!s3.html.includes(C500), "the 500 body leaked into #tokens");
  assert.ok(!s4.html.includes(C200), "the non-JSON body leaked into #tokens");
});

test("a 200 whose body is not JSON is a failure, not an empty list", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  // This case holds down that a parse failure takes the error path at all
  // rather than the fallback one.
  //
  // The NOTE here used to say it could not tell whether api() wraps
  // res.json(), because wrapped or not the wording landed in jobsErrorText's
  // else branch and read identically. fu_60caad52 ended that: the string
  // api() throws now has a branch of its own, so the wording below really
  // does differ between the two. Under M4 (the try removed) this stage shows
  // a RAW SyntaxError, which still falls to else and reads
  // "…加载失败:网络连接失败,点「重试」重新加载" instead.
  assert.equal(s.bar, true);
  assert.equal(s.empty, false);
  assert.equal(s.table, false);
  assert.equal(s.card, true);
  // Strengthened by fu_60caad52 (it was unasserted before, because before
  // that round there was nothing here to tell apart). This is now the #tokens
  // half of that round's contrast table, judged on a real render.
  assert.equal(
    s.barText,
    "个人访问令牌加载失败:服务返回格式异常,点「重试」重新加载",
  );
});

test("a 4xx shows the server's own wording as text, never as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5");

  assert.equal(s.bar, true);
  assert.ok(s.barText.startsWith("个人访问令牌加载失败:"), s.barText);
  // Both halves, and they are not one assertion said twice: the first alone
  // would pass if the wording were dropped entirely, the second alone if it
  // were rendered as text AND as an element.
  assert.ok(s.barText.includes(C4XX), "the server's wording really is shown");
  assert.equal(s.probeEls, 0, "...and it did not become an element");
});

test("a later success replaces the bar instead of stacking under it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  assert.equal(s.bar, false, "the bar from the previous failure is gone");
  assert.equal(s.table, true);
  assert.equal(s.retry, false);
});

test("a 401 leaves the login gate to it and paints no bar", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s8");

  // Why the stage before this one must leave #tokens in a NON-error state: on
  // 401 renderTokens returns without rewriting #tokens at all, so whatever the
  // previous stage left is what gets read. If that were a bar, this case would
  // be red for a reason that has nothing to do with the 401 path. That used to
  // be stage 6; since fu_595a6a4d it is the retry-click stage, which ends on a
  // recovered, healthy table — so the premise still holds.
  assert.equal(s.bar, false, "an HTTP banner under the login overlay only misleads");
  assert.equal(s.table, true, "the previous stage's content is simply left alone");
});

/**
 * The judgement for api() wrapping res.json().
 *
 * NOT the error bar: a SyntaxError and our fixed string both fail
 * /^HTTP 5\d\d/ and /^HTTP 4\d\d/, land in jobsErrorText's else branch, and
 * that branch never reads the message — so the bar reads identically either
 * way and an assertion there could not tell them apart. The real channel is
 * the 16 places that print e.message, and #token-result is one of them.
 */
test("a create that gets a non-JSON 200 reports a format error, not the body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const s = r.result.s7;
  assert.equal(s.error, undefined, `s7 threw in the browser: ${s.error}`);
  assert.equal(s.found, true);

  assert.ok(!s.resultText.includes(CPOST), `the response body reached the screen: ${s.resultText}`);
  assert.ok(s.resultText.includes("响应格式异常"), s.resultText);
});

test("the retry button really re-issues the request and brings the list back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const s = r.result.s9;
  assert.equal(s.error, undefined, `s9 threw in the browser: ${s.error}`);
  assert.equal(s.found, true);

  // fu_595a6a4d. Every case above checked only that the button EXISTED —
  // deleting the line that binds its onclick left the whole forced suite
  // green, so the button could have been decorative and nothing would have
  // said so.
  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.before.bar, true, "premise: it started from the failure state");
  assert.equal(s.before.table, false);
  assert.equal(s.timedOut, undefined, "the retry never landed");
  assert.equal(s.after.bar, false, "the bar is gone");
  assert.equal(s.after.table, true, "and the real list is back");
  // Nothing polls #tokens — renderTokens runs on showView("account"), on a
  // revoke and on a create — so the click is the only thing that can have
  // turned one into the other.
});

// ---------------------------------------------------------------------------
// Negative controls. One mutation each, so a red one names exactly which
// judgement stopped holding, and every one asserts the probe FINISHED before
// it asserts the judgement inverted — a control that is red because the page
// never booted proves nothing.
// ---------------------------------------------------------------------------

const M1 = {
  file: (tree) => tree.buildMjs,
  needle: 'let tokens = null, err = null;\n        try { tokens = await api("/api/tokens"); }',
  replacement: 'let tokens = await load("/api/tokens", []), err = null;\n        try { /* M1 */ }',
};

const M2 = {
  file: (tree) => tree.buildMjs,
  // The bar takes over the whole container instead of its own section.
  needle: "          card\n          + ",
  replacement: '          ""\n          + ',
};

const M3 = {
  file: (tree) => tree.buildMjs,
  // The bar goes up AND the empty state is rendered underneath it.
  needle: '          section = jobsErrorBarHtml("tokens");',
  replacement:
    '          section = jobsErrorBarHtml("tokens") + ' +
    "'<p class=\"muted\">这些是可吊销的额外令牌,供脚本 / CI / MCP 调用 API。</p>';",
};

// The guard's two lines are byte-identical in renderTokens and renderUsers —
// renderUsers was written by copying this shape — so the anchor carries the
// comment that follows renderTokens's catch to stay unique. `mutate` requires
// exactly one occurrence, and without the extra context this control would
// fail outright rather than mutate the wrong function silently.
const M7 = {
  file: (tree) => tree.buildMjs,
  needle:
    '          if (e && e.message === "unauthorized") return;\n          err = e;\n        }\n' +
    "        // The bar replaces the TABLE / EMPTY STATE and nothing else.",
  replacement:
    "          err = e;\n        }\n" +
    "        // The bar replaces the TABLE / EMPTY STATE and nothing else.",
};

const M9 = {
  file: (tree) => tree.buildMjs,
  needle: 'document.getElementById("tokens-error-text").textContent = jobsErrorText(err, "tokens");',
  replacement: 'document.getElementById("tokens-error-text").innerHTML = jobsErrorText(err, "tokens");',
};

test("negative control: load(path, []) really does render the empty state on a 500", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m1", M1);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s3 = r.result.s3;
  assert.equal(s3.error, undefined, `s3 threw: ${s3.error}`);
  assert.equal(s3.bar, false, "with the fallback back, no bar is drawn");
  assert.equal(s3.empty, true, "and the page claims you have no tokens");
  // The 200-but-not-JSON stage goes the same way, which is the other half of
  // what the fallback was hiding.
  assert.equal(r.result.s4.bar, false);
  assert.equal(r.result.s4.empty, true);
});

test("negative control: a bar that replaces the whole container loses the install card", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m2", M2);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s3.error, undefined, `s3 threw: ${r.result.s3.error}`);
  assert.equal(r.result.s3.bar, true, "the bar itself still appears");
  assert.equal(r.result.s3.card, false, "but the ① install card is gone with it");
});

test("negative control: rendering the empty state under the bar is caught", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m3", M3);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s3.error, undefined, `s3 threw: ${r.result.s3.error}`);
  assert.equal(r.result.s3.bar, true, "the bar is up");
  assert.equal(r.result.s3.empty, true, "and the lie is right underneath it");
});

test("negative control: without the 401 guard a bar is drawn under the login overlay", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m7", M7);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s8.error, undefined, `s8 threw: ${r.result.s8.error}`);
  assert.equal(r.result.s8.bar, true, "the 401 now paints a bar of its own");
});

test("negative control: writing the bar's wording as innerHTML executes the 4xx body", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m9", M9);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s5.error, undefined, `s5 threw: ${r.result.s5.error}`);
  assert.ok(r.result.s5.probeEls >= 1, "the server's wording really does become an element");
});


/**
 * Mutation M4: api() hands res.json() back without the try.
 *
 * This control carries its own premise. If the mutated page did NOT put the
 * canary on screen — say V8 one day stops quoting the input in its message —
 * then the case above would be proving nothing, and it has to be reported
 * that way rather than passing quietly.
 */
const M4 = {
  file: (tree) => tree.buildMjs,
  // The needle follows api()'s current shape: the parse goes into a local
  // and the value is returned further down, after the session-generation
  // check. The replacement is the same regression as before — hand the
  // caller res.json()'s promise, so its rejection sails past the try.
  needle:
    "        try { data = await res.json(); }\n" +
    '        catch { throw new Error("响应格式异常:服务返回的内容不是合法 JSON"); }',
  replacement: "        return res.json();",
};

const M10 = {
  file: (tree) => tree.buildMjs,
  // The whole binding line, deleted. This is the hole fu_595a6a4d reported:
  // on the unmutated tree the forced suite was 106/106 green with this line
  // gone.
  needle: '          document.getElementById("tokens-error-retry").onclick = () => { renderTokens(); };\n',
  replacement: "",
};

test("negative control: a retry button with no handler stays broken", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m10", M10);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  const s = r.result.s9;
  assert.equal(s.error, undefined, `s9 threw: ${s.error}`);
  assert.equal(s.hadButton, true, "the button is still rendered — it just does nothing");
  assert.equal(s.timedOut, true, "so the recovery never arrives");
  assert.equal(s.after.bar, true, "the bar is still up");
  assert.equal(s.after.table, false, "and the list never came back");
});

test("negative control: without the try, the response body is printed verbatim", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "tok_m4", M4);

  assert.equal(r.done, true, `the control's own run must finish too (title=${r.title}, error=${r.error})`);
  assert.equal(r.result.s7.error, undefined, `s7 threw: ${r.result.s7.error}`);
  assert.ok(
    r.result.s7.resultText.includes(CPOST),
    "the leak must actually reproduce, or the case above proves nothing: " +
      r.result.s7.resultText,
  );
});
