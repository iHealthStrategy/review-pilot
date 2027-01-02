/**
 * Runtime DOM judgements for #detail — the open task's own panel — when its
 * load fails.
 *
 * The bug: showJob did `renderDetail(await load("/api/jobs/" + id, null))` and
 * `load()` hands its fallback back on ANY failure, so the guard under it
 * emptied the panel. That is byte-for-byte the blank showView leaves when no
 * task is open, so a reader on the 5s refresh() tick watched the task they
 * were reading disappear with nothing said. Two identical blanks cannot be
 * told apart by a source assertion, which is why these judgements live here.
 *
 * The second half of the round is a wording decision and is judged here too:
 * `GET /api/jobs/:id` answers a miss with `job not found: <id>`, so unlike
 * every other section on the page its 4xx detail is attacker-choosable (hand
 * someone a link) and tells the reader nothing they do not already have in
 * their address bar. #detail therefore answers the whole 4xx range from fixed
 * local strings — jobDetailErrorText — and these cases are what says the
 * server's bytes really do stop at the boundary.
 *
 * Everything needs a real browser; see `test/dom-harness.mjs` for the gate.
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { JOB_DETAIL_PROBE } from "./dom-probes.mjs";

// Canaries: ten characters, each at byte 0 of its body, for the reason
// dom-schedules.test.mjs spells out — V8 quotes only the first ten characters
// of what it failed to parse.
const C500 = "CANARY500X";
const C200 = "CANARY200X";
// The 403 detail is markup of the SERVER's own making — a proxy, a WAF, a
// validation message. This is the channel a 404 cannot test, because a 404's
// bytes are derived from the id and arrive percent-encoded. No double quote,
// for the reason the other DOM files give: under a mutation the same text is
// written with innerHTML, and a quote would close the attribute early.
const C4XX = "<b data-probe=x>BOOM403</b>";
const NOT_JSON = " <!DOCTYPE html><html>proxy</html>";
// A JobStatus the page has no label for. jobStatusLabel falls an unknown
// status through unchanged, so unlike the four known ones this value really
// does reach the summary line — which makes it the only way to judge the
// escaping at that call site. No double quote, for the reason above.
const STATUS_PAYLOAD = "<b data-probe=x>BOOMST</b>";

const ID_OK = "job_probe_1";
// Markup as an id. The real server interpolates the raw path segment into its
// 404 message, so this is what an outsider gets to choose by sending a link.
const ID_NASTY = "任务<b data-probe=x>GONE404</b>";
// A "#" is the case encodeURIComponent is actually for: unencoded, the
// fragment never leaves the browser and a DIFFERENT task is requested.
const ID_HASH = "job#frag";
const ID_A = "job_aaa_1";
const ID_B = "job_bbb_2";

const SUBJ = "任务详情加载失败:";
const TEXT_404 = SUBJ + "打不开这条任务,它可能已被删除,或链接里的任务 ID 不对";

// --- 严重度样本 -------------------------------------------------------------
// 同一套样本在 test/scan-detail-fixture.mjs 里另手写了一份(那一份被 baseline
// 对拍脚本 import,两边不宜互相牵连)。值必须逐字相同,改一边要同时改另一边。
//
// 四个合法值,逐值验中文标签。OK_FINDINGS 的顺序就是这个顺序,用例按下标取。
const SEV_OK = ["critical", "major", "minor", "info"];
// 期望文案由测试侧手写,不从被测代码算(r_a145da0e)。
const SEV_LABEL_EXPECT = ["致命", "严重", "次要", "提示"];

// 服务端词表之外的一个普通值:页面把它原样回显,这是回落路径。
const SEV_WEIRD = "weird";
// 文本插值点的转义。sevBadge 有两个 esc 插值点,一条样本只守一个(r_d4fe4328)。
// 这条不带双引号 —— 它守的是**文本**那一半,和上面 ID_NASTY / STATUS_PAYLOAD
// 那句「No double quote」讲的是同一件事。
const SEV_TEXT = "<img src=x onerror=1>";
// class **属性**插值点的转义。和上面几条相反,这条**故意带双引号**:属性位置
// 正是被测对象,提前闭合就是判据本身。不带双引号的话,把 class 那半的 esc 去掉
// 也产生不了任何新元素(< > 落在带引号的属性值里,解析器不当标签),对照就成了
// no-op(r_91be44ee)。
const SEV_ATTR = 'x" data-probe=y "z';
// Object.prototype 上本来就有的两个键名。裸属性访问下查表会摸到原型、把函数
// 源码回显上屏;走 hasOwnProperty 查表才会当成词表外的值原样回显。
const SEV_CTOR = "constructor";
const SEV_TOSTR = "toString";

const oddFinding = (severity, n) => ({
  severity,
  filePath: "src/odd-" + n + ".ts",
  line: n,
  title: "odd finding " + n,
  detail: "odd detail " + n,
});

/** 四个合法严重度各一条,顺序即 SEV_OK 的顺序 —— 用例按下标对,别重排。 */
const OK_FINDINGS = SEV_OK.map((sev, i) => ({
  severity: sev,
  filePath: "src/ok-" + i + ".ts",
  line: i + 1,
  title: "ok finding " + i,
  detail: "ok detail " + i,
}));

/** 异常样本。顺序不是判据:用例一律按 class 反查,不按下标取。 */
const ODD_FINDINGS = [
  oddFinding(SEV_WEIRD, 1),
  oddFinding(SEV_TEXT, 2),
  oddFinding(SEV_ATTR, 3),
  oddFinding(SEV_CTOR, 4),
  oddFinding(SEV_TOSTR, 5),
];

/** Obviously fake, and shaped like the real GET /api/jobs/:id body. */
function fakeDetail(id, status, findings) {
  return {
    id,
    pullRequestId: "pr_probe",
    engine: "mock",
    status: status === undefined ? "succeeded" : status,
    attempts: 1,
    progress: 100,
    logs: ["probe log line"],
    createdAt: "2026-01-01T11:57:00.000Z",
    pullRequest: { number: 1, title: "probe pr", url: "https://x/pr/1" },
    // Default stays [] on purpose: stages 6, 7 and 8 share this factory, the
    // 问题(N) heading counts off it, and s0b judges probeEls === 0 — findings
    // arriving there by default would muddy all three.
    findings: findings === undefined ? [] : findings,
  };
}

const LIST = [{
  id: ID_OK,
  pullRequestId: "pr_probe",
  engine: "mock",
  status: "succeeded",
  attempts: 1,
  progress: 100,
  logs: [],
  createdAt: "2026-01-01T11:57:00.000Z",
  pullRequest: { number: 1, title: "probe pr", url: "https://x/pr/1" },
  findingsCount: 0,
}];

/**
 * Stage numbers are stub selectors, not an order: the server keeps whichever
 * one it was last told, and the probe drives the sequence explicitly.
 */
function jobRoutes() {
  return {
    "/api/jobs": (_req, state, url) => {
      // The LIST stays healthy in every stage. This file asserts that a
      // failing #detail does not advance loadJobs's backoff, and that
      // judgement is worthless if the list is failing on its own account.
      if (url.pathname === "/api/jobs") return LIST;
      // rest-api.ts matches /^\/api\/jobs\/(?<id>[^/]+)$/ against the raw
      // pathname and interpolates THAT into its 404 message, so the echo is
      // percent-encoded. Mirrored here rather than idealised.
      const raw = url.pathname.slice("/api/jobs/".length);
      let id = raw;
      try { id = decodeURIComponent(raw); } catch { /* keep the raw form */ }
      switch (state.stage) {
        case 1: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 2:
          return rawResponse(404, "application/json", JSON.stringify({ error: "job not found: " + raw }));
        case 3: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 4: return rawResponse(200, "text/html; charset=utf-8", C200 + NOT_JSON);
        case 5: return rawResponse(401, "application/json", '{"error":"nope"}');
        // The encodeURIComponent stage: only the WHOLE id is served. A path
        // cut at the "#" asks for "job", which is a different task.
        case 7:
          return id === ID_HASH
            ? fakeDetail(id)
            : rawResponse(404, "application/json", JSON.stringify({ error: "job not found: " + raw }));
        // A healthy 200 whose status is outside the four the page knows.
        // Only the success path renders the summary line, so the escaping
        // there cannot be reached through any of the failure stages.
        case 8: return fakeDetail(id, STATUS_PAYLOAD);
        // Healthy 200s carrying a findings list. Only the success path
        // renders one, so no failure stage can reach the severity markers.
        case 9: return fakeDetail(id, undefined, OK_FINDINGS);
        case 10: return fakeDetail(id, undefined, ODD_FINDINGS);
        default: return fakeDetail(id);   // stage 6: healthy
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
  // 产物本身也带回去:交叉对照要先证明「这次变异确实落地了、而且只落在
  // 别处」,这件事在运行时读不到 —— 被改的那条路径根本不在这条探针的
  // 视野里。
  const r = await runProbe({
    chrome,
    html,
    probe: JOB_DETAIL_PROBE,
    routes: jobRoutes(),
    cfg: { idOk: ID_OK, idNasty: ID_NASTY, idHash: ID_HASH, idA: ID_A, idB: ID_B },
    hash: "#rp_session=TOKA",
    // Every stage in this file runs behind ONE boot, and there are a good
    // many of them. The default 8000 is sized for a single render. No count
    // here on purpose: a stage gets added (this round added one) and a number
    // in a comment goes stale without anything turning red.
    budget: 28000,
  });
  return Object.assign(r, { builtHtml: html });
}

let mainRun = null;
const getRun = (chrome) => (mainRun ??= runScenario(chrome, "jobdetail", null));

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

test("premise: a healthy load really does paint the task panel", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s0");

  // Without this, every "the panel is not blank" judgement below could be
  // satisfied by a showJob that does nothing at all in this harness.
  assert.equal(s.detail, true, `a successful load renders the detail: ${s.html}`);
  assert.equal(s.blank, false);
  assert.equal(s.bar, false);
});

test("the detail panel names the status in Chinese, not in JobStatus", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s0");

  // fakeDetail() is a succeeded job, so the summary line under the title is
  // the one build.mjs builds with esc(jobStatusLabel(job.status)). Both
  // halves matter: the first says the new wording arrived, the second says
  // the raw value is gone rather than printed beside it.
  assert.match(s.html, /状态 已完成/);
  assert.doesNotMatch(s.html, /状态 succeeded/);
});

test("a status the panel cannot name reaches it as text, not as markup", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s0b");

  // The four known statuses are replaced by local literals before they ever
  // reach esc(), so they cannot judge the escaping. An unknown one is handed
  // back unchanged and does — and this is the SUCCESS path, which none of the
  // error-bar cases in this file can reach.
  assert.equal(s.detail, true, `a 200 still paints the panel: ${s.html}`);
  assert.equal(s.probeEls, 0, "the status must not have become an element in the panel");
  // Escaped, it stays one text node, and innerHTML gives the entities back
  // verbatim. Parsed, the browser would normalise the attribute to
  // data-probe="x", so the escaped form is the string to compare on.
  assert.ok(s.html.includes("&lt;b data-probe=x&gt;BOOMST&lt;/b&gt;"), `the status is escaped in place: ${s.html}`);
  assert.ok(!s.html.includes("<b data-probe"), "...and never arrives as markup");
});

test("a 500 shows an error bar, and never the blank panel", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  assert.equal(s.bar, true, "a failed load has to say it failed");
  assert.equal(s.blank, false, `the panel must not look like nothing is open: ${s.html}`);
  assert.equal(s.retry, true, "and it has to offer a way back");
  assert.equal(s.barAria, "polite", "the bar announces itself to a screen reader");
  assert.equal(s.barText, SUBJ + "服务暂时不可用,稍后自动重试");
  // rest-api.ts hands an unclassified exception's own text back on a 500,
  // which can carry a connection string's password or an internal hostname.
  assert.ok(!s.html.includes(C500), "the 503 body leaked into #detail");
});

test("the first failure goes straight from the panel to the bar, never through blank", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  const tl = r.result.timeline;

  // A MutationObserver installed before the probe drove anything, so this is
  // the real sequence rather than a reading taken afterwards.
  assert.equal(tl[0], "blank", `#detail starts empty with no task open: ${tl}`);
  assert.equal(tl[1], "detail", `s0 paints the panel first: ${tl}`);
  assert.equal(tl[2], "bar", `and the first failure replaces it with the bar: ${tl}`);
  // The judgement with teeth, and it is about ORDER rather than absence:
  // blank is the honest state of a panel with nothing open (tl[0]), so
  // "blank never appears" would be the wrong thing to ask for. What must not
  // happen is a failure producing one — and after the opening blank the only
  // legitimate one is the 401 at the very end.
  const blanks = tl.map((k, i) => (k === "blank" ? i : -1)).filter((i) => i > 0);
  assert.equal(
    blanks.length,
    1,
    `the only blank after boot must be the 401's, got ${blanks.length}: ${tl}`,
  );
  assert.equal(blanks[0], tl.length - 1, `and it must be the LAST state: ${tl}`);
});

test("repeated failures rewrite the bar's wording and do not rebuild it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // showJob is on the refresh() tick, so this is not cosmetic: a bar rebuilt
  // every 5s takes the retry button out from under a finger and a keyboard
  // user can never reach it.
  assert.equal(s.focusedFirst, true, "premise: the probe really did hold focus");
  assert.equal(s.sameNode, true, "the retry button is the same node two ticks later");
  assert.equal(s.retryMark, "m1", "...and it still carries the probe's own mark");
  assert.equal(s.bar, true);
  assert.equal(s.activeId, "job-detail-error-retry", "focus survived two more failures");
});

test("a 404 says the task is gone and never echoes the id back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  assert.equal(s.bar, true);
  assert.equal(s.blank, false);
  assert.equal(s.barText, TEXT_404, "the fixed local sentence, not the server's");
  // Both forms, because encodeURIComponent decides which one the server got:
  // the raw markup and the percent-encoded echo it actually sends back.
  assert.ok(!s.html.includes("GONE404"), `the id reached the panel raw: ${s.html}`);
  assert.ok(!s.html.includes("GONE404".toLowerCase()), "nor case-folded by a round trip");
  assert.ok(!s.html.includes("%E4%BB%BB%E5%8A%A1"), "nor percent-encoded, which is how it is echoed");
  assert.ok(!s.html.includes("job not found"), "the server's own wording reached the panel");
  assert.equal(s.probeEls, 0, "...and nothing out of it became an element");
});

test("a 4xx detail of the server's own making stops at the boundary", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s4");

  // This is the case a 404 cannot cover: the bytes here are chosen by the
  // responder, not derived from the id, so they are not percent-encoded on
  // the way in. Under the old wording (jobsErrorText's 4xx branch) they would
  // be on screen as text; under jobDetailErrorText they are not on screen at
  // all. Three assertions, not one — the first alone would pass if the bar
  // vanished, the second if it said nothing, the third if it said everything.
  assert.equal(s.bar, true);
  assert.equal(s.barText, SUBJ + "请求被拒绝(HTTP 403)");
  assert.ok(!s.html.includes("BOOM403"), `the 403 detail reached the panel: ${s.html}`);
  assert.equal(s.probeEls, 0, "...and it did not become an element");
});

test("a 200 whose body is not JSON reads as a format error, not a network one", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5");

  assert.equal(s.bar, true);
  assert.equal(s.blank, false);
  assert.equal(s.barText, SUBJ + "服务返回格式异常,稍后自动重试");
  assert.ok(!s.html.includes(C200), "the non-JSON body leaked into #detail");
});

test("a network failure reads as a network failure", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s5b");

  assert.equal(s.bar, true);
  assert.equal(s.blank, false);
  assert.equal(s.barText, SUBJ + "网络连接失败,稍后自动重试");
});

test("an id carrying # is asked for whole, not cut at the fragment", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6");

  // Judged on the RENDERED outcome, not on a string: the stub serves the task
  // only when the whole id arrives, and answers 404 for the truncated one. So
  // a panel here means the request was built right. This is what
  // encodeURIComponent is for — a request built wrong, not an injection.
  assert.equal(s.detail, true, `the whole id never reached the server: ${s.html}`);
  assert.equal(s.bar, false);
  assert.ok(
    s.lastUrl.endsWith("/api/jobs/job%23frag"),
    `the "#" has to go out encoded, got ${s.lastUrl}`,
  );
});

test("a later success replaces the bar instead of stacking under it", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s6b");

  assert.equal(s.bar, false, "the bar from the previous failure is gone");
  assert.equal(s.retry, false, "and so is its button");
  assert.equal(s.detail, true, "the real panel is back");
  assert.equal(s.blank, false);
});

test("opening a second task rebinds 重试 to it, even though the bar is not rebuilt", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s7");

  // The trap this is for: the build-once guard means task A's bar is still on
  // screen when task B fails, so if the handler were written only inside the
  // guard it would keep A's id in its closure and 重试 would quietly fetch the
  // task the reader navigated AWAY from.
  assert.equal(s.sameBar, true, "premise: the guard really did keep the first bar");
  assert.equal(s.barMarkKept, "s7bar", "...the very same node, by its own mark");
  assert.equal(s.clickIssued, 1, "pressing the button issued exactly one request");
  assert.ok(
    s.clickedUrl.endsWith("/api/jobs/" + ID_B),
    `重试 asked for the wrong task: ${s.clickedUrl}`,
  );
});

test("the retry button really re-issues the request and brings the panel back", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s8");

  assert.equal(s.hadButton, true, "premise: there was a button to press");
  assert.equal(s.beforeBar, true, "premise: it started from the failure state");
  assert.equal((await getRun(gate.chrome)).result.s8timedOut, undefined, "the retry never landed");
  // The DOM outcome alone could have come from the page's own 5s poll. This
  // is what says the CLICK did it: the probe counts on the page's own fetch
  // and reads the counter either side of click() with no await in between.
  assert.equal(s.clickIssued, 1, "pressing the button issued exactly one request");
  assert.equal(s.bar, false, "the bar is gone");
  assert.equal(s.detail, true, "and the real panel is there");
});

test("a failing #detail does not advance the #jobs backoff, nor take the list down", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await getRun(gate.chrome);

  // Read across the failing stages: the detail and the list are separate
  // requests, and one dead task must not throttle polling for everybody or
  // blank the list beside it. (#jobs is healthy in every stage of this file,
  // so anything non-zero here came from #detail.)
  for (const key of ["s1", "s3", "s4", "s5", "s5b"]) {
    const s = r.result[key];
    assert.equal(s.failStreak, 0, `${key}: showJob must not touch loadJobs's streak`);
    assert.equal(s.skipUntil, 0, `${key}: nor its skip-until`);
    assert.equal(s.jobsBar, false, `${key}: the list painted a bar of its own`);
    assert.equal(s.jobsTable, true, `${key}: the list was taken down with the detail`);
  }
});

test("a 401 empties the panel and paints no bar of its own", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s9");

  // The one place on the page where the 401 guard also CLEARS. Every other
  // section returns bare, because the login overlay is already covering a
  // list or a table from the same session. #detail holds one specific task's
  // findings and logs, and the session allowed to read them has just ended —
  // leaving it on screen under a dismissible overlay is the previous user's
  // data left out.
  assert.equal(s.bar, false, "no banner under the login overlay");
  assert.equal(s.detail, false, "the previous session's task is off the screen");
  assert.equal(s.blank, true, `#detail was emptied: ${JSON.stringify(s.html)}`);
});

test("任务详情的严重度标签是中文,class 没变", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOk");

  // 四个 finding,四个标记,顺序就是 OK_FINDINGS 里的顺序。
  assert.equal(s.sevCells.length, SEV_OK.length, `问题列表里应有四个严重度标记: ${s.html}`);
  for (let i = 0; i < SEV_OK.length; i++) {
    const cell = s.sevCells[i];
    // 可见文本**精确相等**,不是 includes:includes("严重") 会被「还留着方括号
    // 的 [严重]」这种半吊子写法放过去。也不拿整页字符串找裸 major —— 那会被
    // class 名 sev-major 命中而假绿。
    assert.equal(cell.text, SEV_LABEL_EXPECT[i], `第 ${i} 个标记的文案`);
    // 旧形态的方括号一个都不剩。作用域是这一个单元格的文本,不是整页。
    assert.ok(!cell.text.startsWith("["), `第 ${i} 个标记还带着方括号: ${cell.text}`);
    // class 一个字节没变 —— 配色挂在它上面,本轮承诺不碰。
    assert.equal(cell.cls, "sev sev-" + SEV_OK[i], `第 ${i} 个标记的 class`);
  }
});

test("任务详情:词表外的严重度原样回显,注入不成为元素", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOdd");
  const byCls = (v) => s.sevCells.find((c) => c.cls === "sev sev-" + v);

  assert.equal(s.sevCells.length, ODD_FINDINGS.length, `异常样本都该上屏: ${s.html}`);

  // 两个插值点各一条。顺序是故意的:这两条排在前面,MS5(去掉文本那半的 esc)
  // 与 MS6(去掉 class 那半的 esc)才各自打红自己那一条 —— node:test 在用例内
  // 遇到第一个失败断言就终止,排在后面的断言证明不了自己(r_5032e706)。
  assert.equal(s.imgs, 0, `注入变成了一个真的 <img> 元素: ${s.html}`);
  assert.equal(s.probeEls, 0, `class 属性被提前闭合,多出了属性: ${s.html}`);

  // 回落:页面不认识的值原样上屏,不是空白、不是 undefined。
  const weird = byCls(SEV_WEIRD);
  assert.ok(weird, `回落样本没上屏: ${JSON.stringify(s.sevCells)}`);
  assert.equal(weird.text, SEV_WEIRD, "词表外的值应当原样回显");

  // 上面两条计数判的是「有没有多出元素 / 属性」,这两条判的是「原值仍然读得
  // 到」—— 转义成一堆实体再丢掉,计数一样是 0,但人就看不见这个值了。
  assert.ok(
    s.sevCells.some((c) => c.text === SEV_TEXT),
    `注入样本应当以文本形式原样显示: ${JSON.stringify(s.sevCells)}`,
  );
  assert.ok(
    byCls(SEV_ATTR),
    `class 属性应当完整收下带引号的值: ${JSON.stringify(s.sevCells)}`,
  );
});

test("任务详情:原型上的键名不会把函数源码印到页面上", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOdd");
  const byCls = (v) => s.sevCells.find((c) => c.cls === "sev sev-" + v);

  // 查表只认自有属性,所以这两个键走回落、原样显示 —— 和 weird 一个待遇。
  const ctor = byCls(SEV_CTOR);
  assert.ok(ctor, `constructor 这条样本没上屏: ${JSON.stringify(s.sevCells)}`);
  assert.equal(ctor.text, SEV_CTOR, "constructor 应当原样回显");
  const tostr = byCls(SEV_TOSTR);
  assert.ok(tostr, `toString 这条样本没上屏: ${JSON.stringify(s.sevCells)}`);
  assert.equal(tostr.text, SEV_TOSTR, "toString 应当原样回显");

  // 裸属性访问下这里会是 "function Object() { [native code] }"。整页查一遍,
  // 因为函数源码一旦上屏,落在哪个单元格里都一样难看。
  assert.ok(!s.html.includes("native code"), `函数源码上屏了: ${s.html}`);
});

// ---------------------------------------------------------------------------
// Negative controls. ONE edit each, so a red one names exactly which
// judgement stopped holding, and every one asserts the probe FINISHED before
// it asserts the judgement inverted — a control that is red because the page
// never booted proves nothing (r_14890292).
// ---------------------------------------------------------------------------

// M1: showJob's catch goes back to what it did before this round — empty the
// panel and leave. This is the bug itself, reproduced; nothing else in the
// file changes. The call site in refresh() is deliberately NOT what is
// mutated: the probe drives showJob directly, so mutating refresh() would
// leave it calling the fixed function and would invert nothing.
const M1 = {
  file: (tree) => tree.buildMjs,
  needle: `if (!document.getElementById("job-detail-error")) {
            el.innerHTML = jobsErrorBarHtml("job-detail");
          }`,
  replacement: `el.innerHTML = ""; return;`,
};

// M2: jobDetailErrorText loses its 4xx branch and delegates the whole range
// to jobsErrorText — i.e. exactly the wording decision this round took, undone
// in one edit. The 403's own markup then reaches the bar.
const M2 = {
  file: (tree) => tree.renderJobs,
  needle: "  const m = /^HTTP (4\\d\\d)/.exec(msg);",
  replacement: "  const m = null;",
};

// M3: the build-once guard always rebuilds. The bar looks identical; only
// node identity and focus can tell.
const M3 = {
  file: (tree) => tree.buildMjs,
  needle: `if (!document.getElementById("job-detail-error")) {`,
  replacement: `if (true) {`,
};

// M4: the 401 guard drops its clearing half and becomes the bare `return;`
// every other section uses. The previous session's task stays on screen.
const M4 = {
  file: (tree) => tree.buildMjs,
  needle: `if (e && e.message === "unauthorized") { el.innerHTML = ""; return; }`,
  replacement: `if (e && e.message === "unauthorized") return;`,
};

// M5: the id goes into the path raw. Everything still "works" for ordinary
// ids, which is why this needs a "#" to show up at all.
const M5 = {
  file: (tree) => tree.buildMjs,
  needle: `api("/api/jobs/" + encodeURIComponent(id))`,
  replacement: `api("/api/jobs/" + id)`,
};

// M6: the handler is bound only the first time, i.e. moved inside M3's guard
// in effect. The bar still works; it just retries the task the reader left.
const M6 = {
  file: (tree) => tree.buildMjs,
  needle: `document.getElementById("job-detail-error-retry").onclick = () => showJob(id);`,
  replacement:
    `if (!document.getElementById("job-detail-error-retry").onclick) ` +
    `document.getElementById("job-detail-error-retry").onclick = () => showJob(id);`,
};

// M21: the summary line drops its escaping. esc() is the page's own helper
// (build.mjs never names escHtml — build.test.mjs asserts that), and this is
// the one call site that prints a status, so this is a single edit against a
// single half of one line.
const M21 = {
  file: (tree) => tree.buildMjs,
  needle: "esc(jobStatusLabel(job.status))",
  replacement: "jobStatusLabel(job.status)",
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

test("control M1: without the bar, a 500 goes back to the blank panel", async (t) => {
  const r = await control(t, "jd_m1", M1);
  if (!r) return;
  assert.equal(r.result.s1.bar, false, "M1 did not remove the bar — the control proves nothing");
  assert.equal(r.result.s1.blank, true, "...and the panel is the indistinguishable blank again");
  // The premise still holds under the mutation, so the blank above really is
  // the failure path and not a broken harness.
  assert.equal(r.result.s0.detail, true, "a healthy load still paints the panel");
});

test("control M2: without the local 4xx wording, the server's markup reaches the bar", async (t) => {
  const r = await control(t, "jd_m2", M2);
  if (!r) return;
  assert.equal(r.result.s4.bar, true, "premise: there is still a bar to read");
  assert.ok(
    r.result.s4.html.includes("BOOM403"),
    `M2 did not put the 403 detail on screen — the control proves nothing: ${r.result.s4.html}`,
  );
  // And the 404 goes back to quoting the id, which is the other half of the
  // decision.
  assert.ok(
    r.result.s3.html.includes("job not found"),
    "M2 did not restore the id echo on the 404 path",
  );
  assert.notEqual(r.result.s3.barText, TEXT_404);
});

test("control M3: without the guard, the bar is rebuilt and focus is lost", async (t) => {
  const r = await control(t, "jd_m3", M3);
  if (!r) return;
  assert.equal(r.result.s2.focusedFirst, true, "premise: the probe held focus before the rebuild");
  assert.equal(r.result.s2.sameNode, false, "M3 did not rebuild the bar");
  assert.equal(r.result.s2.retryMark, null, "...the probe's mark went with the old node");
  assert.notEqual(r.result.s2.activeId, "job-detail-error-retry", "focus was taken from the button");
});

test("control M4: with the bare 401 guard, the previous session's task stays on screen", async (t) => {
  const r = await control(t, "jd_m4", M4);
  if (!r) return;
  assert.equal(r.result.s9.blank, false, "M4 did not stop the panel being emptied");
  // What is left is s8's successfully rendered task — the thing a 401 means
  // this browser is no longer allowed to show.
  assert.equal(r.result.s9.detail, true, "the stale task panel is what remains");
});

test("control M5: without encodeURIComponent, an id with # asks for the wrong task", async (t) => {
  const r = await control(t, "jd_m5", M5);
  if (!r) return;
  assert.equal(r.result.s6.detail, false, "M5 did not break the request — the control proves nothing");
  assert.equal(r.result.s6.bar, true, "the truncated path 404s");
  assert.ok(
    !r.result.s6.lastUrl.includes("%23"),
    `the "#" was still encoded: ${r.result.s6.lastUrl}`,
  );
});

test("control M6: bound once, 重试 keeps fetching the task the reader left", async (t) => {
  const r = await control(t, "jd_m6", M6);
  if (!r) return;
  assert.equal(r.result.s7.sameBar, true, "premise: the bar was reused, as it is meant to be");
  assert.equal(r.result.s7.clickIssued, 1, "premise: the click still issued a request");
  assert.ok(
    r.result.s7.clickedUrl.endsWith("/api/jobs/" + ID_A),
    `M6 did not strand the handler on the first task: ${r.result.s7.clickedUrl}`,
  );
});

test("control M21: without esc, an unnameable status becomes markup in the panel", async (t) => {
  const r = await control(t, "jd_m21", M21);
  if (!r) return;
  assert.equal(r.result.s0b.detail, true, "premise: the mutated page still paints the panel");
  assert.ok(r.result.s0b.probeEls >= 1, "M21 did not let the status become an element");
  // The mirror of the judgement: the escaped form is GONE. Read back through
  // innerHTML, not compared to the payload verbatim — the browser normalises
  // a parsed attribute (data-probe=x comes back as data-probe="x"), so only
  // the escaped form is a string both sides agree on.
  assert.ok(
    !r.result.s0b.html.includes("&lt;b data-probe"),
    `the status is still escaped — the control proves nothing: ${r.result.s0b.html}`,
  );
  // The known-status case is untouched by this edit: jobStatusLabel replaces
  // succeeded with a local literal that has nothing to escape. That is why
  // s0's two assertions cannot stand in for this control.
  assert.match(r.result.s0.html, /状态 已完成/);
});

// --- 严重度标记 -------------------------------------------------------------
// showJob 与 showScanDetail 的那一行**逐字相同**,整个 build.mjs 命中两次,所以
// needle 必须带 scope —— 不带的话 mutate 的「恰好一次」检查会当场抛错。两条对照
// 共用同一对 needle / replacement,只有 scope 不同,这正是交叉验证要的形状。
const SEV_SPAN_SRC = '<span class="sev sev-\\${esc(f.severity)}">[\\${esc(f.severity)}]</span>';
const SEV_BADGE_SRC = '\\${sevBadge(f.severity)}';
/** 同一个片段在**产物**里的样子:dist 里 \${ 已经还原成 ${。 */
const SEV_SPAN_DIST = '<span class="sev sev-${esc(f.severity)}">[${esc(f.severity)}]</span>';

// MS1:只把 showJob 那一处退回本轮之前的英文方括号写法。
const MS1 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "showJob", needle: SEV_BADGE_SRC },
  replacement: SEV_SPAN_SRC,
};
// MS2:同一个编辑,只是落在 showScanDetail 上。在**这个**文件里它是交叉对照:
// 动了扫描详情那一处,任务详情必须一点不变。
const MS2 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "showScanDetail", needle: SEV_BADGE_SRC },
  replacement: SEV_SPAN_SRC,
};

/** 变异只动了一处:产物里旧形态恰好出现一次,别处没有被顺手改掉。 */
function assertOneOldForm(r) {
  const n = r.builtHtml.split(SEV_SPAN_DIST).length - 1;
  assert.equal(n, 1, `变异应当只在产物里留下一处旧形态,实际 ${n} 处`);
}

test("control MS1: 任务详情退回英文方括号时,中文标签那条判定翻转", async (t) => {
  const r = await control(t, "jd_ms1", MS1);
  if (!r) return;
  assertOneOldForm(r);
  // 变异真的生效了 —— 没有这一句,任何「仍绿」都可能只是因为什么都没改。
  assert.equal(
    r.result.sevOk.sevCells[1].text, "[major]",
    "MS1 没把标记退回去,这条对照什么也证明不了",
  );
  assert.equal(r.result.sevOk.sevCells[0].text, "[critical]");
  // class 这一半不该动:旧写法和 sevBadge 产出的 class 逐字相同,所以「配色没被
  // 碰」这条判定对这次变异是**不敏感**的 —— 它守的是另一个方向。
  assert.equal(r.result.sevOk.sevCells[1].cls, "sev sev-major");
});

test("control MS2: 只退回扫描详情那一处时,任务详情一点不变", async (t) => {
  const r = await control(t, "jd_ms2", MS2);
  if (!r) return;
  // 前提:这次变异确实落地了,而且落在**别处** —— 产物里有一处旧形态。
  assertOneOldForm(r);
  // 判定:任务详情这一侧逐条仍是中文,方括号一个不剩。
  for (let i = 0; i < SEV_OK.length; i++) {
    assert.equal(
      r.result.sevOk.sevCells[i].text, SEV_LABEL_EXPECT[i],
      "改扫描详情把任务详情也带坏了",
    );
  }
  assert.equal(r.result.sevOdd.imgs, 0);
});
