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
  SEV_ATTR,
  SEV_CTOR,
  SEV_LABEL_EXPECT,
  SEV_ODD,
  SEV_OK,
  SEV_TEXT,
  SEV_TOSTR,
  SEV_WEIRD,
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
/**
 * stage 9 的两个分支各自那一行 <h3> 的量词段,按 innerHTML 序列化后的形态逐字
 * 写死。数值来自 scan-detail-fixture.mjs 的 withScan():正常分支 commitCount 3
 * 且四条 finding,b.error 分支 commitCount 1。
 *
 * 两条都**带后缀**。只断言 "(3 个提交)" 是不够的:两处的前半段一模一样,会互相
 * 兜底,单侧改错照样全绿。
 *
 * H3_ERR 的尾巴和本文件里「借色标记」那条断言的字面量重合 —— 这是有意的重叠,
 * 不为去重而合并(r_fe914df7):那一条守的是 class 没被误伤,这一条守的是量词。
 */
const H3_OK = '<span class="muted">(3 个提交)</span> — 4 个问题';
const H3_ERR = '<span class="muted">(1 个提交)</span> — <span class="sev sev-major">⚠️ 评审失败</span>';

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
    probe: SCAN_DETAIL_PROBE,
    routes: scanDetailRoutes(),
    cfg: { idA: ID_A, idB: ID_B },
    hash: "#rp_session=TOKA",
    // Ten stages and two clicks behind one boot. The default 8000 is sized
    // for a single render.
    budget: 20000,
  });
  return Object.assign(r, { builtHtml: html });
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

test("扫描详情的严重度标签是中文,class 没变", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOk");

  // 四个 finding,四个标记,顺序就是 fixture 里的顺序。
  assert.equal(s.sevCells.length, SEV_OK.length, `问题列表里应有四个严重度标记: ${s.html}`);
  for (let i = 0; i < SEV_OK.length; i++) {
    const cell = s.sevCells[i];
    // 可见文本**精确相等**,不是 includes:includes("严重") 会被「还留着方括号
    // 的 [严重]」这种半吊子写法放过去。也不拿整页字符串找裸 major —— 那会被
    // class 名 sev-major 命中而假绿,这个面上尤其如此:b.error 那一支借了同一个
    // class 去取配色。
    assert.equal(cell.text, SEV_LABEL_EXPECT[i], `第 ${i} 个标记的文案`);
    // 旧形态的方括号一个都不剩。作用域是这一个单元格的文本,不是整页。
    assert.ok(!cell.text.startsWith("["), `第 ${i} 个标记还带着方括号: ${cell.text}`);
    // class 一个字节没变 —— 配色挂在它上面,本轮承诺不碰。
    assert.equal(cell.cls, "sev sev-" + SEV_OK[i], `第 ${i} 个标记的 class`);
  }

  // 借色那个标记长在 h3 里、不在任何 li 内,所以它既不该进 sevCells,也不该被
  // 本轮改动碰到。这一条是上面那个选择器够窄的运行时凭据。
  assert.ok(
    s.html.includes('<span class="sev sev-major">⚠️ 评审失败</span>'),
    `b.error 分支那个借色标记被改动误伤了: ${s.html}`,
  );
});

// 本轮:两个分支 <h3> 上的提交数量词。判据是 s.html 的**精确子串**,不是
// includes("个提交") —— 后者会被另一处命中而假绿,也放得过「(3 个提交次)」这
// 种半吊子写法。两处拆成两个用例,不塞进一条:node:test 在用例内遇到第一个失败
// 断言就终止(r_5032e706),拆开之后「哪条变异红了哪条判定」是结构性成立的,不
// 靠断言顺序推理。主运行由 getRun() 共享,多一个 test 不多跑一次 Chrome。
test("扫描详情:正常分支的提交数是中文量词", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOk");
  assert.ok(s.html.includes(H3_OK), `正常分支那一行的量词不是中文: ${s.html}`);
});

test("扫描详情:评审失败分支的提交数是中文量词", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOk");
  assert.ok(s.html.includes(H3_ERR), `b.error 分支那一行的量词不是中文: ${s.html}`);
});

test("扫描详情:词表外的严重度原样回显,注入不成为元素", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "sevOdd");
  const byCls = (v) => s.sevCells.find((c) => c.cls === "sev sev-" + v);

  assert.equal(s.sevCells.length, SEV_ODD.length, `异常样本都该上屏: ${s.html}`);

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

test("扫描详情:原型上的键名不会把函数源码印到页面上", async (t) => {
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

// --- 严重度标记 -------------------------------------------------------------
// showJob 与 showScanDetail 的那一行**逐字相同**,整个 build.mjs 命中两次,所以
// needle 必须带 scope —— 不带的话 mutate 的「恰好一次」检查会当场抛错。MS1 / MS2
// 共用同一对 needle / replacement,只有 scope 不同,这正是交叉验证要的形状;同一
// 对常量在 test/dom-job-detail.test.mjs 里另写了一份,改一边要同时改另一边。
const SEV_SPAN_SRC = '<span class="sev sev-\\${esc(f.severity)}">[\\${esc(f.severity)}]</span>';
const SEV_BADGE_SRC = '\\${sevBadge(f.severity)}';
/** 同一个片段在**产物**里的样子:dist 里 \${ 已经还原成 ${。 */
const SEV_SPAN_DIST = '<span class="sev sev-${esc(f.severity)}">[${esc(f.severity)}]</span>';

// MS2:只把 showScanDetail 那一处退回本轮之前的英文方括号写法。
const MS2 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "showScanDetail", needle: SEV_BADGE_SRC },
  replacement: SEV_SPAN_SRC,
};
// MS1:同一个编辑,只是落在 showJob 上。在**这个**文件里它是交叉对照:动了任务
// 详情那一处,扫描详情必须一点不变。
const MS1 = {
  file: (tree) => tree.buildMjs,
  needle: { scope: "showJob", needle: SEV_BADGE_SRC },
  replacement: SEV_SPAN_SRC,
};
// MS3:查表里的一个中文文案写错。两条路径共用 sevBadge,所以两边都该红 ——
// 这里只证扫描详情这一侧。sevBadge 连同 SEV_LABEL 已搬进 src/render-jobs.mjs,
// 下面四条因此都改打那个文件;SEV_LABEL 整行在该文件里唯一,不需要 scope。
const MS3 = {
  file: (tree) => tree.renderJobs,
  needle: 'major: "严重"',
  replacement: 'major: "严正"',
};
// MS5:sevBadge 文本那一半的 escHtml 没了。注入样本于是被解析成一个真元素。
// render-jobs.mjs 不是模板串,源码里字面就是 ${,不像 build.mjs 那样要写 \${。
const MS5 = {
  file: (tree) => tree.renderJobs,
  needle: {
    scope: "sevBadge",
    needle: '>${escHtml(Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev)}<',
  },
  replacement: '>${Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev}<',
};
// MS6:sevBadge **class 属性**那一半的 escHtml 没了。带双引号的样本于是把属性
// 提前闭合,span 上多出一个 data-probe。
const MS6 = {
  file: (tree) => tree.renderJobs,
  needle: { scope: "sevBadge", needle: 'sev-${escHtml(sev)}' },
  replacement: 'sev-${sev}',
};

/** 变异只动了一处:产物里旧形态恰好出现一次,别处没有被顺手改掉。 */
function assertOneOldForm(r) {
  const n = r.builtHtml.split(SEV_SPAN_DIST).length - 1;
  assert.equal(n, 1, `变异应当只在产物里留下一处旧形态,实际 ${n} 处`);
}

test("control MS2: 扫描详情退回英文方括号时,中文标签那条判定翻转", async (t) => {
  const r = await control(t, "sd_ms2", MS2);
  if (!r) return;
  assertOneOldForm(r);
  // 变异真的生效了 —— 没有这一句,任何「仍绿」都可能只是因为什么都没改。
  assert.equal(
    r.result.sevOk.sevCells[1].text, "[major]",
    "MS2 没把标记退回去,这条对照什么也证明不了",
  );
  assert.equal(r.result.sevOk.sevCells[0].text, "[critical]");
  // class 这一半不该动:旧写法和 sevBadge 产出的 class 逐字相同,所以「配色没被
  // 碰」这条判定对这次变异是**不敏感**的 —— 它守的是另一个方向。
  assert.equal(r.result.sevOk.sevCells[1].cls, "sev sev-major");
});

test("control MS1: 只退回任务详情那一处时,扫描详情一点不变", async (t) => {
  const r = await control(t, "sd_ms1", MS1);
  if (!r) return;
  // 前提:这次变异确实落地了,而且落在**别处** —— 产物里有一处旧形态。
  assertOneOldForm(r);
  // 判定:扫描详情这一侧逐条仍是中文,方括号一个不剩。
  for (let i = 0; i < SEV_OK.length; i++) {
    assert.equal(
      r.result.sevOk.sevCells[i].text, SEV_LABEL_EXPECT[i],
      "改任务详情把扫描详情也带坏了",
    );
  }
  assert.equal(r.result.sevOdd.imgs, 0);
});

test("control MS3: 查表里的文案写错时,逐值断言抓得到", async (t) => {
  const r = await control(t, "sd_ms3", MS3);
  if (!r) return;
  assert.equal(
    r.result.sevOk.sevCells[1].text, "严正",
    "MS3 没改到那个文案,这条对照什么也证明不了",
  );
  // 只错了这一个键,别的三个原样 —— 「逐值」不是摆设。
  assert.equal(r.result.sevOk.sevCells[0].text, "致命");
  assert.equal(r.result.sevOk.sevCells[2].text, "次要");
  assert.equal(r.result.sevOk.sevCells[3].text, "提示");
});

test("control MS5: 文本那半的 esc 没了,注入就成了一个真元素", async (t) => {
  const r = await control(t, "sd_ms5", MS5);
  if (!r) return;
  // 判定翻转的正是 imgs === 0 那一条。
  assert.equal(r.result.sevOdd.imgs, 1, "MS5 没让注入变成元素,这条对照什么也证明不了");
  // class 那一半没被这次编辑碰到:属性仍然是转义的,probeEls 还是 0。两条
  // 对照各打红各自那一条,不互相顶替。
  assert.equal(r.result.sevOdd.probeEls, 0, "MS5 不该连属性那一半一起弄坏");
  assert.equal(r.result.sevOk.sevCells[1].text, "严重", "合法值这条路不受影响");
});

test("control MS6: class 那半的 esc 没了,带引号的值就把属性提前闭合", async (t) => {
  const r = await control(t, "sd_ms6", MS6);
  if (!r) return;
  // 判定翻转的正是 probeEls === 0 那一条。
  assert.ok(
    r.result.sevOdd.probeEls >= 1,
    `MS6 没让属性被提前闭合,这条对照什么也证明不了: ${r.result.sevOdd.html}`,
  );
  // 文本那一半没被这次编辑碰到:注入仍然只是文字,imgs 还是 0。
  assert.equal(r.result.sevOdd.imgs, 0, "MS6 不该连文本那一半一起弄坏");
});

// MS4:查表退回裸属性访问,即本轮那条红线被拆掉。两条路径共用 sevBadge,所以两
// 边的原型键判定都该红 —— 这里只证扫描详情这一侧。
const MS4 = {
  file: (tree) => tree.renderJobs,
  needle: {
    scope: "sevBadge",
    needle: '${escHtml(Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev)}',
  },
  replacement: '${escHtml(SEV_LABEL[sev] || sev)}',
};

test("control MS4: 退回裸属性访问,原型上的键名就把函数源码带上屏", async (t) => {
  const r = await control(t, "sd_ms4", MS4);
  if (!r) return;
  const s = r.result.sevOdd;
  // 变异真的生效了:这正是判定的镜像 —— 函数源码上屏。
  assert.ok(
    s.html.includes("native code"),
    `MS4 没让原型键摸到原型,这条对照什么也证明不了: ${s.html}`,
  );
  const byCls = (v) => s.sevCells.find((c) => c.cls === "sev sev-" + v);
  assert.notEqual(byCls(SEV_CTOR).text, SEV_CTOR, "constructor 仍在原样回显");
  assert.notEqual(byCls(SEV_TOSTR).text, SEV_TOSTR, "toString 仍在原样回显");
  // 合法值与普通词表外值零行为变化 —— 这条红线只在原型键上有分别,「严格改善」
  // 这个说法的运行时凭据就是它。
  assert.equal(r.result.sevOk.sevCells[1].text, "严重");
  assert.equal(byCls(SEV_WEIRD).text, SEV_WEIRD);
});

// --- 提交数量词 ------------------------------------------------------------
// MS7:b.error 分支那一行的量词退回英文。needle 必须带 sev-major 那个后缀 ——
// 裸的 " 个提交)</span>" 在整文件里是两处,mutate 会当场报「不是恰好 1 次」。
// scope:"showScanDetail" 救不了场:两处本来就都在这个函数体里。
const MS7 = {
  file: (tree) => tree.buildMjs,
  needle: ' 个提交)</span> — <span class="sev sev-major">',
  replacement: ' commits)</span> — <span class="sev sev-major">',
};
// MS8:同一个编辑,落在正常分支那一行。needle 里的 \${ 是必需的:build.mjs 整份
// 页面脚本是模板字符串,源码里字面就是反斜杠加 ${(b.findings。单引号串里写
// \\${ 得到的字节才是 \${ —— 和本文件 MS5 / MS6 同一写法。
const MS8 = {
  file: (tree) => tree.buildMjs,
  needle: ' 个提交)</span> — \\${(b.findings',
  replacement: ' commits)</span> — \\${(b.findings',
};

/** 变异只动了一处:产物里旧形态恰好留下一处。 */
function assertOneEnglishCount(r) {
  const n = r.builtHtml.split(" commits)").length - 1;
  assert.equal(n, 1, `变异应当只在产物里留下一处英文量词,实际 ${n} 处`);
}

test("control MS7: 评审失败分支的量词退回英文时,只有那一条判定翻转", async (t) => {
  const r = await control(t, "sd_ms7", MS7);
  if (!r) return;
  assertOneEnglishCount(r);
  const s = r.result.sevOk;
  // 变异真的生效了 —— 没有这一句,任何「仍绿」都可能只是因为什么都没改。
  assert.ok(
    s.html.includes('<span class="muted">(1 commits)</span> — <span class="sev sev-major">'),
    `MS7 没把量词退回去,这条对照什么也证明不了: ${s.html}`,
  );
  // 交叉:正常分支那一条**不受影响**,所以两条判定各守各的那一处。
  assert.ok(s.html.includes(H3_OK), "MS7 把正常分支也带坏了");
});

test("control MS8: 正常分支的量词退回英文时,只有那一条判定翻转", async (t) => {
  const r = await control(t, "sd_ms8", MS8);
  if (!r) return;
  assertOneEnglishCount(r);
  const s = r.result.sevOk;
  assert.ok(
    s.html.includes('<span class="muted">(3 commits)</span> — 4 个问题'),
    `MS8 没把量词退回去,这条对照什么也证明不了: ${s.html}`,
  );
  assert.ok(s.html.includes(H3_ERR), "MS8 把 b.error 分支也带坏了");
});
