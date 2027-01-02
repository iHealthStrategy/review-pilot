import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
// The namespace, not named imports: the two loops below walk every exported
// function, so nothing here needs updating when one is added.
import * as RJ from "../src/render-jobs.mjs";
// Only the tree helpers — no browser is involved in this file.
import { buildTree, makeTree, mutate } from "./dom-harness.mjs";
import {
  ERROR_BAR_KINDS,
  barCallArgs,
  barCallKinds,
  diffSets,
  guardShape,
  measuredGuardShape,
  registryKinds,
  stripLineComments,
  subOnce,
  textCallArgs,
  textCallKinds,
  viaErrorTextKinds,
} from "./error-bar-registry.mjs";

const run = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));

// The two ordered rosters below used to sit inline in their assertions. They are
// constants now only so the negative controls further down have the same thing
// to compare against; every literal, and the order, is unchanged. The ORDER is
// SOURCE order and it is the point of both assertions — it cannot be derived
// from the registry, whose rows run in the closed table's definition order and
// diverge from source order from the sixth entry on.
const BAR_CALL_ORDER = [
  '"jobs"',
  '"job-detail"',
  '"scan-detail"',
  '"tokens"',
  '"project-rules"',
  '"rulesets-mine"',
  '"rulesets-public"',
  '"rulesets-all"',
  '"usage-skill"',
  '"usage-projects"',
  '"usage-runs"',
  '"usage-tokens"',
  '"users"',
  '"schedules"',
];
const TEXT_CALL_ORDER = [
  'err, "jobs"',
  'err, "tokens"',
  'projectRulesErr, "project-rules"',
  'mineErr, "rulesets-mine"',
  'pubErr, "rulesets-public"',
  'allErr, "rulesets-all"',
  'err, kind',
  'err, "users"',
  'err, "schedules"',
];

test("web build emits a static index.html artifact", async () => {
  const dist = resolve(root, "dist");
  await rm(dist, { recursive: true, force: true });
  await run(process.execPath, [resolve(root, "scripts/build.mjs")]);
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  assert.match(html, /ReviewPilot/);
  // Sidebar "任务" view holds both scheduled (定时任务) + one-time (一次性任务) tasks.
  assert.match(html, /data-view="tasks"/);
  assert.match(html, /id="view-tasks"/);
  assert.match(html, /定时任务/);
  assert.match(html, /一次性任务/);
  // Both creation forms live in modal dialogs opened by "+ New" buttons.
  assert.match(html, /id="open-schedule-modal"/);
  assert.match(html, /id="open-task-modal"/);
  assert.match(html, /id="schedule-modal"[^>]*data-modal/);
  assert.match(html, /id="task-modal"[^>]*data-modal/);
  assert.match(html, /id="schedule-form"/);
  assert.match(html, /id="task-form"/);
  // Task + schedule lists.
  assert.match(html, /id="jobs"/);
  assert.match(html, /id="schedules"/);
  // Scheduled-scan detail viewer (per-branch findings from lastScan).
  assert.match(html, /id="scan-modal"/);
  assert.match(html, /data-view-id/);
  assert.match(html, /lastScan/);
  // The page is fed only by the REST API; there is no built-in demo data to
  // stand in for it when a call fails.
  assert.doesNotMatch(html, /id="mock-data"/, "the build-time demo payload is gone");
  assert.doesNotMatch(html, /Add feature/, "no demo PR title survives");
  assert.doesNotMatch(html, /job_1/, "no demo job id survives");
  assert.doesNotMatch(html, /MOCK\.jobs/, "no demo fallback at the call site");
  assert.doesNotMatch(html, /\bMOCK\b/, "all three MOCK sites removed together");
  assert.match(html, /\/api\/tasks/);
  assert.match(html, /\/api\/jobs/);
  assert.match(html, /\/api\/schedules/);
  // The jobs list asks for the most recent 50 rather than the whole table.
  // Both quotes belong to the pattern. Drop the closing one and limit=500
  // still matches as a prefix -- that is exactly the false green fu_0179be99
  // reported: the page would promise "the latest 50" while asking for 500,
  // and nothing here would go red. This case pins the absolute value; the
  // relationship to JOBS_LIMIT is held further down, by "the jobs request
  // asks for exactly JOBS_LIMIT rows".
  assert.match(html, /"\/api\/jobs\?limit=50"/);
  // The jobs table and the error bar in the page are the very functions
  // `render-jobs.test.mjs` exercises — inlined verbatim, not re-typed.
  // Every registered function, not a hand-picked three: a function added to
  // src/render-jobs.mjs and to INLINE_RENDER_FNS is covered here automatically.
  for (const fn of RJ.INLINE_RENDER_FNS) {
    assert.ok(
      html.includes(fn.toString()),
      `${fn.name} is inlined from src/render-jobs.mjs verbatim`,
    );
  }
  // A failing jobs load shows an accessible error bar with a retry. The three
  // ids are composed from errorBarKind's prefix now that #tokens has a bar of
  // its own, so the literal `id="jobs-error"` no longer appears in dist; the
  // exact markup for kind "jobs" is pinned byte for byte in
  // render-jobs.test.mjs. What dist answers for is the call site that picks
  // the prefix, and the wiring that looks those same ids back up.
  assert.match(html, /jobsErrorBarHtml\("jobs"\)/);
  assert.match(html, /getElementById\("jobs-error"\)/);
  assert.match(html, /getElementById\("jobs-error-retry"\)/);
  assert.match(html, /getElementById\("jobs-error-text"\)/);
  assert.match(html, /aria-live="polite"/);
  // Same three, for #schedules: the call site that picks the prefix and the
  // wiring that looks those ids back up both have to survive the inlining.
  assert.match(html, /jobsErrorBarHtml\("schedules"\)/);
  assert.match(html, /getElementById\("schedules-error"\)/);
  assert.match(html, /getElementById\("schedules-error-retry"\)/);
  assert.match(html, /getElementById\("schedules-error-text"\)/);
  // ...and the fallback call it replaces is gone: load() swallowed every
  // failure into [], which renderSchedules renders as "you have no scans".
  // Anchored on the whole call expression, not on the load(...) fragment:
  // loadSchedules names the old call in a comment, and a looser pattern would
  // be answered by that comment forever after.
  assert.doesNotMatch(html, /renderSchedules\(await load\("\/api\/schedules", \[\]\)\)/);
  assert.match(html, /await loadSchedules\(\);/);
  // The list gained a created-at and an error column.
  assert.match(html, /<th>创建时间<\/th><th>错误<\/th>/);
  // State survives refresh: view restored from hash (with localStorage fallback),
  // open job detail encoded as #tasks/<id>, usage time range persisted.
  assert.match(html, /localStorage.getItem\("rp_view"\)/);
  assert.match(html, /location.hash = "tasks\/"/);
  assert.match(html, /rp_range/);
  // The usage control is a time RANGE, and every label states the window it
  // actually scans — the old day/week/month buttons scanned 30/84/366 days.
  for (const range of ["7d", "30d", "90d", "365d"]) {
    assert.match(html, new RegExp(`data-range="${range}"`));
  }
  assert.match(html, /近 7 天/);
  assert.doesNotMatch(html, /data-bucket=/, "the granularity control is gone");
  // Admin overview of everyone's rulesets (private ones included), grouped by
  // user, with a filter — and the usage table's 规则贡献 cell links into it.
  assert.match(html, /\/api\/rulesets\?scope=all/);
  assert.match(html, /全部用户规则集/);
  assert.match(html, /id="rs-admin-filter"/);
  assert.match(html, /id="rs-admin-list"/);
  assert.match(html, /data-rules-of=/);
  // Project-level mandatory rules: a section everyone can read, plus the admin
  // promote/demote flow that fills it.
  assert.match(html, /\/api\/project-rules/);
  assert.match(html, /项目必选规则/);
  assert.match(html, /id="promote-modal"/);
  assert.match(html, /id="promote-form"/);
  assert.match(html, /data-promote-rs=/);
  assert.match(html, /data-demote-project=/);
  assert.match(html, /project-rules\/promote/);
  assert.match(html, /project-rules\/demote/);
});

test("layout: one line per cell, and nothing but a scroll container scrolls sideways", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  // Cells never wrap; long values clip with the full text in a tooltip, and an
  // over-wide table scrolls inside .table-wrap.
  assert.match(html, /th, td \{ white-space: nowrap; \}/);
  assert.match(html, /td\.clip \{[^}]*text-overflow: ellipsis/);
  assert.match(html, /\.table-wrap > table \{ width: max-content; min-width: 100%; \}/);
  // Action buttons: one inline-block group per cell, so the column is sized to
  // the buttons and rows align.
  assert.match(html, /\.btn-row \{ display: inline-block; white-space: nowrap; \}/);
  assert.match(html, /<td class="actions"><span class="btn-row">/);
  // min-width:0 on every flex/grid ancestor of wide content — without it the
  // PAGE scrolls sideways instead of the container.
  assert.match(html, /main \{[^}]*min-width: 0/);
  assert.match(html, /\.inst-grid \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/);
  // Install commands: one line with the token abbreviated for display, while
  // the copy button carries the real command.
  assert.match(html, /function elideSecret/);
  assert.match(html, /<pre data-copy="/);
  assert.match(html, /pre\.dataset\.copy \|\| pre\.innerText/);
  // ...and the tooltip no longer carries the raw command. Both the baseline
  // form title="${esc(cmd)}" (back when the block was inline in build.mjs)
  // and the un-fixed extracted form title="${escHtml(cmd)}" must be gone;
  // only the elided value may remain. Exact forms, never a prefix like
  // title="${esc( — 22 other title="${esc(...)}" in the page are none of
  // this round's business (author, branches, call, project, v, r.name,
  // pr.title, ...): not one of them carries a token. Count with
  //   grep -o 'title="${esc([^)]*)}"' dist/index.html | wc -l
  assert.ok(!html.includes('title="${esc(cmd)}"'), "the tooltip must not carry the raw command");
  assert.ok(!html.includes('title="${escHtml(cmd)}"'), "the tooltip must not carry the raw command");
  assert.match(html, /title="\$\{escHtml\(shown\)\}"/);
  assert.match(html, /function installBlockHtml\(/);
  assert.match(html, /pre code \{[^}]*word-break: normal/);
});

test("the install block template lives in installBlockHtml only", async () => {
  // Source assertions, DELIBERATELY WEAKER than the unit tests in
  // render-jobs.test.mjs: they stop the template being pasted back inline
  // (which would route around the fix), but not a version that is wired up
  // wrongly and still renders the token. The runtime proof is the one-off
  // headless probe in the report.
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.ok(
    !buildSrc.includes('<div class="inst"><label>'),
    "the inst template must live in installBlockHtml only",
  );
  assert.match(buildSrc, /return installBlockHtml\(h\.label, h\.dir, cmd\);/);
});

test("the embedded app script is syntactically valid JS", async () => {
  const dist = resolve(root, "dist");
  await run(process.execPath, [resolve(root, "scripts/build.mjs")]);
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  // Grab the last <script>…</script> (the app, not the JSON mock-data block).
  const parts = html.split(/<script[^>]*>/);
  const appJs = parts[parts.length - 1].split("</script>")[0];
  const tmp = resolve(dist, "__app.check.mjs");
  await writeFile(tmp, appJs);
  // `node --check` parses without executing; a syntax error rejects (non-zero).
  await run(process.execPath, ["--check", tmp]);
  await rm(tmp, { force: true });
});

/**
 * Which exported render-jobs functions the page reaches but dist does not
 * define — i.e. which ones are missing from INLINE_RENDER_FNS.
 *
 * t_2c073f8b: the inline script gets only what INLINE_RENDER_FNS lists. A
 * function left off it is a ReferenceError in the browser that neither the
 * `node --check` syntax test nor the verbatim-inlining loop above can see
 * (that loop only walks the registered ones — it cannot miss what is missing).
 *
 * Two rules, and both are needed, but not in the proportion this comment
 * used to claim. Measured on this checkout rather than recalled: build.mjs
 * writes down MOST of the registered names itself — errorBarKind among them,
 * which the control below says in so many words — and only escHtml,
 * redactCreds, redactJobError, redactJobLogs, relTime and jobFindingsCell are
 * reached purely through the body of something already inlined. Those six are
 * what rule two exists for; rule one cannot see any of them. Recompute rather
 * than trusting this list, it drifts:
 *   for (const fn of RJ.INLINE_RENDER_FNS) new RegExp(`\\b${fn.name}\\b`).test(buildSrc)
 *
 * Lifted out of the case below so a mutated copy of the tree can be put
 * through the SAME scan; see the two controls after it. Test-side only — no
 * production code moved.
 */
function scanMissingRegistrations(mod, buildSrc, html) {
  const names = Object.entries(mod)
    .filter(([, v]) => typeof v === "function")
    .map(([k]) => k);
  const referenced = new Set();
  for (const n of names) {
    const re = new RegExp(`\\b${n}\\b`);
    // Rule one: named directly in the inline script.
    if (re.test(buildSrc)) referenced.add(n);
    // Rule two: called from the body of something already inlined.
    for (const fn of mod.INLINE_RENDER_FNS) {
      if (fn.name !== n && re.test(fn.toString())) referenced.add(n);
    }
  }
  // Guard against the scan itself silently finding nothing and passing.
  assert.ok(referenced.size >= 6, `the reference scan found only ${referenced.size}`);
  return [...referenced].filter((n) => !html.includes(`function ${n}(`));
}

test("every render-jobs function the page reaches has a definition in dist", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.deepEqual(
    scanMissingRegistrations(RJ, buildSrc, html),
    [],
    "referenced but undefined in dist/index.html — missing from INLINE_RENDER_FNS?",
  );
});

// ---------------------------------------------------------------------------
// The scan's own negative controls, one per rule. Until now it had none, and
// t_2115e5a5 is why they have to go through a real build: deleting an entry
// from INLINE_RENDER_FNS in memory changes nothing, because dist was built
// from the complete list. So each control copies the tree, edits the copy's
// registration array, runs the real build there, and scans THAT.
//
// The anchors are at the end of the array on purpose. INLINE_RENDER_FNS and
// the `export {}` block below it hold the same names in the same order, so a
// name in the middle has no unique anchor; the array ends with `];` and the
// export block with `};`, which makes the last two entries addressable.
// ---------------------------------------------------------------------------

const scanTrees = [];
after(async () => {
  for (const tr of scanTrees) await tr.cleanup().catch(() => {});
});

async function scanMutatedTree(tag, needle, replacement) {
  const tree = await makeTree(tag);
  scanTrees.push(tree);
  await mutate(tree.renderJobs, needle, replacement);
  const indexHtml = await buildTree(tree);
  const html = await readFile(indexHtml, "utf8");
  const buildSrc = await readFile(tree.buildMjs, "utf8");
  const mod = await import(pathToFileURL(tree.renderJobs).href);
  return scanMissingRegistrations(mod, buildSrc, html);
}

test("negative control: rule one catches a name build.mjs calls directly", async () => {
  // jobsBackoffMs is written out in loadJobs (`const wait = jobsBackoffMs(…)`),
  // so rule one alone is enough to mark it referenced.
  assert.deepEqual(
    await scanMutatedTree(
      "scan_r1",
      // Extended by one line when authRetryable was appended: the anchor is
      // unique only because it ends the ARRAY (`];`) rather than the export
      // block (`};`), so it has to reach the real last entry.
      "  jobsBackoffMs,\n  errorBarKind,\n  authRetryable,\n];",
      "  errorBarKind,\n  authRetryable,\n];",
    ),
    ["jobsBackoffMs"],
  );
});

test("negative control: rule two catches a name only another inlined body calls", async () => {
  // escHtml appears nowhere in build.mjs — the page has its own local `esc`,
  // and escHtml is reached only from inside jobsTableHtml and the other
  // registered bodies. Rule one cannot see it; this is the slip the second
  // rule exists for.
  //
  // This control used to use errorBarKind, and moved in the round that gave
  // #usage its remaining three error bars: bindUsageBar calls errorBarKind
  // straight from build.mjs now, so rule ONE would mark it referenced and this
  // case would have been quietly testing nothing. The subject of a rule-two
  // control has to be a name build.mjs never writes down — assert that here
  // rather than trusting it, because the premise is what decides whether this
  // case has any discriminating power at all.
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.equal(buildSrc.split("escHtml").length - 1, 0, "premise: build.mjs never names it");
  // Addressable because it is the FIRST entry: INLINE_RENDER_FNS and the
  // `export {}` block below it hold the same names in the same order, so the
  // opening line is what makes this one unique (the two anchors at the end of
  // the array do the same job for the last two entries).
  assert.deepEqual(
    await scanMutatedTree("scan_r2", "INLINE_RENDER_FNS = [\n  escHtml,\n", "INLINE_RENDER_FNS = [\n"),
    ["escHtml"],
  );
});

// ---------------------------------------------------------------------------
// 「⏳ 运行中」这句话在生产代码里写了两份,谁也替不了谁:
//   A 侧 src/render-jobs.mjs 的 jobStatusLabel 闭表,输入是 JobStatus 枚举;
//   B 侧 scripts/build.mjs 的 renderSchedules,`s.running ?` 那一臂,输入是一个
//       布尔,根本不是 JobStatus。
// 两处输入形态不同,强行共用一张闭表是错误抽象,所以本仓不合并实现。代价是
// 「一字不差」没有了结构性保证:改了任一处,另一处不会跟着动,而这两节在同一
// 个视图里上下相邻、胶囊还挂着同一个 .status running,漂开就是看得见的不一致。
//
// **以后要改这句文案,一共三处要一起改:上面两处生产代码,加下面这个常量。**
// 要把两处收成一处的话,那是另外一件事,单独立项,不在功能轮顺手做。
//
// 期望值手写在这里,只写一次。以前这条用例拿 jobStatusLabel("running") 的返回值
// 去比 build.mjs 的源码 —— 那是同源断言:两侧一起改成同一个错值时它照样全绿
// (实测过,fail 全落在隔壁 render-jobs.test.mjs 上)。也就是说它的判别力当时
// 挂在另一个文件的一行手写字面量上,那一行哪天被人动了,这条跨文件断言会静默
// 退化成恒绿,而没有任何用例会因此变红。现在两侧各自对下面这个常量负责。
//
// 拆成两条独立用例而不是一条用例里两条断言:node:test 在用例内遇到第一个失败
// 断言就终止,合在一条里就只有排在前面的那条能被单独证伪。本文件下面那组
// JOBS_LIMIT 用例也是这么拆的。
// ---------------------------------------------------------------------------

// 测试侧的唯一真相。下面两条用例、两条阴性对照的期望值和变异锚点全部由它拼出,
// 没有第二处写死这个串。
const RUNNING_PILL = "⏳ 运行中";
// B 侧在 build.mjs 源码里的原文形状,按上面那个常量拼,不写死整串。
const runningPillHtml = (text) => '<span class="status running">' + text + "</span>";

test("the two tables that show a running job word it the same", async () => {
  // B 侧:这份字面量在页面内联脚本的模板字符串里,import 不进来,只能读源码。
  // 先滤掉整行注释再计数:今天全文恰好 1 次,滤不滤结果一样;滤是为了防着将来
  // 有人把这句话抄进注释,把计数顶成 2、让这条断言假红。
  const src = stripLineComments(await readFile(resolve(root, "scripts/build.mjs"), "utf8"));
  assert.equal(
    src.split(runningPillHtml(RUNNING_PILL)).length - 1,
    1,
    `#schedules 的运行中胶囊必须一字不差地写成「${RUNNING_PILL}」`,
  );
});

test("jobStatusLabel words a running job the way the check above expects", async () => {
  // A 侧:这一侧可以 import,所以走真实调用而不是读源码。
  //
  // 这条和 render-jobs.test.mjs 里那条「四个 JobStatus 值」看着重复,是有意的:
  // 上面那条跨文件断言的期望值来自本文件的 RUNNING_PILL,所以本文件必须自己把
  // A 侧也钉在同一个常量上,不能指望隔壁。隔壁那条哪天被删掉或改坏,两侧一起改
  // 错仍然要在这里变红。
  assert.equal(
    RJ.jobStatusLabel("running"),
    RUNNING_PILL,
    `jobStatusLabel 必须一字不差地返回「${RUNNING_PILL}」`,
  );
});

// 两条常驻内存级阴性对照,守的是上面那两条断言本身有没有判别力。不开浏览器、
// 不建树:一条在内存里改 build.mjs 的源码文本,一条把改过的 render-jobs.mjs 当
// data: 模块 import 进来调一次。scripts/build.mjs 与 src/render-jobs.mjs 都不会
// 被写盘。
//
// 为什么要常驻:不常驻就等于把这两条断言的判别力只写在某一轮的报告里,下一轮
// 重构时没人拦得住它退化成恒绿 —— 这正是上面那段注释讲的、以前真发生过的事。
// 每条只做一种编辑;断言写成正向等式(变异后出现次数 === 0 / 返回值 === 变异
// 值),不用 notEqual 那类否定型写法。
//
// 变异锚点一律按 RUNNING_PILL 拼,不在这里写死「⏳ 运行中」:这句文案真改了,
// 改 RUNNING_PILL 一处,这两条对照跟着走。

test("negative control: rewording the #schedules pill alone is caught", async () => {
  const src = stripLineComments(await readFile(resolve(root, "scripts/build.mjs"), "utf8"));
  const bad = subOnce(
    src,
    runningPillHtml(RUNNING_PILL),
    runningPillHtml(RUNNING_PILL + "中"),
  );
  assert.equal(
    bad.split(runningPillHtml(RUNNING_PILL)).length - 1,
    0,
    "B 侧文案被改动一个字之后,上面那条计数断言必须在这里判否",
  );
});

test("negative control: rewording jobStatusLabel's table alone is caught", async () => {
  // 这一条不滤注释:它不是计数断言,是语义对照 —— 要的是一个除了闭表那一个字
  // 以外与真模块逐字节相同的副本。render-jobs.mjs 里有大量 HTML 模板字符串,滤
  // 注释万一删到模板里 trim 后以 // 开头的行,语法照样合法,输出却悄悄变了。
  // subOnce 本身保证锚点恰好命中一次,不滤也不会误替换。
  const src = await readFile(resolve(root, "src/render-jobs.mjs"), "utf8");
  const bad = subOnce(
    src,
    'running: "' + RUNNING_PILL + '"',
    'running: "' + RUNNING_PILL + '中"',
  );
  const mutated = await import("data:text/javascript," + encodeURIComponent(bad));
  assert.equal(
    mutated.jobStatusLabel("running"),
    RUNNING_PILL + "中",
    "前提:变异确实落在闭表的 running 那一行上",
  );
  assert.equal(
    mutated.jobStatusLabel("running") === RUNNING_PILL,
    false,
    "A 侧闭表被改动一个字之后,上面那条运行时断言必须在这里判否",
  );
});

test("no second, unredacted rendering path survives in dist", async () => {
  // Guards the other half of the fix: adding the redacting helper but leaving
  // the old raw interpolation in place would pass every unit test.
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.doesNotMatch(html, /esc\(job\.error\)/, "task detail must go through jobErrorHtml");
  assert.doesNotMatch(html, /esc\(b\.error\)/, "scan detail must go through scanBranchErrorHtml");
  assert.doesNotMatch(
    html,
    /job\.logs\s*\|\|\s*\[\]\)\.map\(esc\)/,
    "the log pane must go through jobLogsHtml",
  );
});

test("renderUsage reads all four of its endpoints through api(), none through load()", async () => {
  // bl_0753eed5-b4e. Three of the four used to be `load(path, fallback)`, and
  // load() hands the fallback back on ANY failure — so a 500 printed
  // 期内暂无 skill 评审记录 / 暂无项目数据 / 暂无运行, three positive
  // sentences about a request nobody was told had failed. (The fourth,
  // /api/usage, was fixed the round before.)
  //
  // These are source assertions and they are weak by construction, exactly as
  // the renderTokens ones below are: they catch a line being deleted, not a
  // line wired somewhere that no longer runs. The judgement with teeth is in
  // test/dom-usage.test.mjs, which drives this function in a browser and reads
  // #usage back.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderUsage() {");
  assert.ok(i >= 0, "renderUsage still exists");
  const body = src.slice(i, src.indexOf("async function renderIntegrations(", i));
  assert.ok(body.length > 0, "renderUsage's body was sliced");
  assert.doesNotMatch(body, /load\("\/api\/usage/, "no swallowing fallback is left");
  // Failure and "genuinely empty" must stay distinguishable in the TYPE, which
  // is what null rather than {rows:[]} buys (r_99309f6f). A fallback object
  // sneaking back in would read identically to a successful empty response.
  assert.match(body, /let usageData = null, usageErr = null;/);
  assert.match(body, /let skill = null, skillErr = null;/);
  assert.match(body, /let byProject = null, projectsErr = null;/);
  assert.match(body, /let runsRes = null, runsErr = null;/);
  assert.equal(
    body.split('await api("/api/usage').length - 1,
    4,
    "four endpoints, four api() calls",
  );
  // The two admin-only loads stay behind the admin check rather than behind a
  // fallback value: "not an admin" and "it failed" are two different faces,
  // and conflating them is what the {rows:[]} placeholder used to do.
  assert.equal(body.split("if (admin) {").length - 1, 2, "projects and runs stay admin-gated");
});

/**
 * From `const <name> = () => {` to the `};` that closes it, at that indent,
 * with whole-line comments dropped.
 *
 * Dropping them is load-bearing, not tidiness: the assertion below is about
 * the order of two pieces of CODE, and mineSection's own comment explains why
 * the early return comes before any `.length` — so the phrase is in the body
 * twice over and the naive search finds the prose first.
 */
function sliceArrow(src, opener) {
  const i = src.indexOf(opener);
  assert.ok(i >= 0, `${opener} still exists`);
  const end = src.indexOf("\n        };", i);
  assert.ok(end > i, `${opener} is still closed at its own indent`);
  return src
    .slice(i, end)
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");
}

test("renderRulesets reads all four of its endpoints through api(), none through load()", async () => {
  // bl_9e610ae3-478. The three /api/rulesets scopes used to be
  // `load(path, [])`, and load() hands its fallback back on ANY failure — so a
  // 500 printed 还没有规则集,点上方「+ 新建规则集」创建。 / 社区暂无公开规则集。
  // / 0 个规则集, three positive sentences about requests nobody was told had
  // failed. (The fourth, /api/project-rules, was fixed the round before.)
  //
  // These are source assertions and they are weak by construction: they catch
  // a line being deleted, not a line wired somewhere that no longer runs. The
  // judgement with teeth is in test/dom-rulesets.test.mjs, which drives this
  // function in a browser and reads #rulesets back.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderRulesets() {");
  assert.ok(i >= 0, "renderRulesets still exists");
  const body = src.slice(i, src.indexOf("\n      // --- Token usage", i));
  assert.ok(body.length > 0, "renderRulesets' body was sliced");
  assert.doesNotMatch(body, /load\("\/api\/rulesets/, "no swallowing fallback is left");
  // Unlike renderUsage's four, these stay [] rather than null — the one
  // downstream reader that works off [] itself ([...mine, ...pub, ...all])
  // spreads zero entries, which is simply the right value. The other reader,
  // the admin section's "is there anything to filter", is no longer an
  // `if (all.length)` taking [] as evidence: it is `allReady`, which reads
  // admin, allErr and all.length as three separate facts. What makes the []
  // safe is the err-first return in each section function, which the next
  // test pins.
  assert.match(body, /let mine = \[\], mineErr = null;/);
  assert.match(body, /let pub = \[\], pubErr = null;/);
  assert.match(body, /let all = \[\], allErr = null;/);
  // Anchored on the closing quote: this function also issues
  // api("/api/rulesets/" + id) for delete and for fork, and a prefix count
  // would quietly include those two and keep agreeing with 3 after one of the
  // three loads went away.
  assert.equal(
    [...body.matchAll(/await api\("\/api\/rulesets(?:\?scope=\w+)?"\)/g)].length,
    3,
    "three scopes, three api() calls",
  );
  // The admin-only one stays behind the admin check rather than behind a
  // fallback value: "not an admin" and "it failed" are two different faces,
  // and conflating them is what the [] placeholder used to do.
  assert.equal(body.split("if (admin) {").length - 1, 1, "scope=all stays admin-gated");
  // And the check is read ONCE. There are four awaits in this function and
  // api() nulls `me` on a 401, so a second isAdmin() could answer differently
  // from the first within a single render.
  assert.match(body, /const admin = isAdmin\(\);/);
  assert.equal(body.split("isAdmin()").length - 1, 1, "the local `admin` is the only reader");
  // 「这一节有东西可筛吗」定义一次、被读三次:说明段尾段的档位、allSection 的
  // 三元,和末尾那道取 #rs-admin-filter 的闸。三处隔着一百多行,共用一个名字是
  // 它们唯一的联系 —— 任一处换回 all.length,下面这几条就红。第三个读者(说明
  // 段)是后加的:尾段在成功态是给屏幕上那张表写的图注,失败态与真空态屏幕上
  // 没有那一格,所以档位必须和渲染档位走同一个闸,否则会出现「筛选框画出来了、
  // 图注却说没有按钮」这种自相矛盾的半截页面。
  //
  // 计数前先把整行注释滤掉(同 sliceArrow 的理由,只是这里自己滤):上面那段
  // body 是带注释的切片,而这个常量的存在理由本身就写在注释里、按名字提了好
  // 几次。连注释一起数出来的那个数字,改一句话就会变,挡不住任何东西。
  const code = body.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.equal(code.split("const allReady = ").length - 1, 1, "allReady is defined once");
  assert.equal(code.split("allReady").length - 1, 4, "one definition, exactly three readers");
  // 总数之外,三个读者各自钉住形状:总数对了而某一处换了写法,上面那条看不见。
  assert.equal(
    code.split("const ALL_INTRO = ALL_INTRO_HEAD + (allReady ?").length - 1, 1,
    "reader 1: the explanation's wording tier",
  );
  assert.equal(
    code.split("(allReady ? ALL_BODY : ALL_EMPTY)").length - 1, 1,
    "reader 2: the rendering tier",
  );
  assert.equal(
    code.split("if (allReady) {").length - 1, 1,
    "reader 3: the gate over #rs-admin-filter",
  );
  // 它只守源码形状。真正的运行时守护在 dom-rulesets.test.mjs 的 M_A4 那条
  // renderThrew 断言上:两处判据一旦不同源,末尾那个 filter.value 会当场抛。
});

test("negative control: inlining the second allReady read turns the above red", async () => {
  // In memory, no browser: the assertion under test is a source assertion, so
  // its control can be one too (same shape as the mineSection control below).
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderRulesets() {");
  const body = src.slice(i, src.indexOf("\n      // --- Token usage", i));
  const code = body.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  const guard = "          if (allReady) {\n";
  assert.equal(code.split(guard).length - 1, 1, "exactly one occurrence to inline");
  const mutated = code.replace(guard, "          if (all.length > 0) {\n");
  assert.equal(mutated.split("const allReady = ").length - 1, 1, "the definition is untouched");
  assert.notEqual(mutated.split("allReady").length - 1, 4, "losing a reader must be visible");
});

test("each #rulesets section returns its bar BEFORE it reads a length", async () => {
  // This is the compensation for keeping the arrays at [] instead of null.
  // With null, forgetting the err-first return is a TypeError the first time
  // the failure path runs; with [], it is invisible to the source and to the
  // types alike and simply prints the empty state again. So the ORDER is
  // pinned here, structurally: move the early return below the length check,
  // or insert a length read above it, and this turns red. The runtime half is
  // in test/dom-rulesets.test.mjs.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  for (const [fn, errVar] of [
    ["mineSection", "mineErr"],
    ["pubSection", "pubErr"],
    ["allSection", "allErr"],
  ]) {
    const b = sliceArrow(src, "const " + fn + " = () => {");
    const ret = b.indexOf("if (" + errVar + ") return");
    const len = b.indexOf(".length");
    assert.ok(ret >= 0, `${fn} still returns early on its own error`);
    // Not optional: without it, deleting the length read entirely would leave
    // the comparison below vacuously true.
    assert.ok(len >= 0, `${fn} still reads a length at all`);
    assert.ok(ret < len, `${fn}: the error return must precede every .length`);
  }
});

test("negative control: moving the error return below the length check turns the above red", async () => {
  // In memory, no browser: the assertion under test is a source assertion, so
  // its control can be one too.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const before = sliceArrow(src, "const mineSection = () => {");
  const guard = '          if (mineErr) return MINE_HEAD + jobsErrorBarHtml("rulesets-mine");\n';
  assert.equal(
    before.split(guard).length - 1,
    1,
    "exactly one occurrence to move, so the control lands where it means to",
  );
  // Same two lines, swapped: the guard now sits after a read of mine.length.
  const mutated = src.replace(
    guard,
    "          const n = mine.length;\n" + guard + "          void n;\n",
  );
  assert.notEqual(mutated, src, "the control really changed something");
  const b = sliceArrow(mutated, "const mineSection = () => {");
  assert.ok(
    b.indexOf('if (mineErr) return') > b.indexOf(".length"),
    "the control did put a length read first",
  );
});

test("renderTokens keeps the install card up when the token list fails", async () => {
  // bl_1f29c2b2-ebb: the section used to be `load("/api/tokens", [])`, and
  // load() hands the fallback back on ANY failure — so a 500 rendered the
  // "you have none, make one if you like" paragraph. The page could not tell
  // "you have no tokens" from "this did not load", on the one view whose
  // whole job is telling you which credentials exist.
  //
  // These are source assertions and they are weak by construction: they catch
  // a line being deleted, not a line wired somewhere that no longer runs. The
  // judgement with teeth is in test/dom-tokens.test.mjs, which drives this
  // function in a browser and reads the DOM back.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderTokens(");
  assert.ok(i >= 0, "renderTokens still exists");
  const body = src.slice(i, src.indexOf("\n      document.getElementById(\"token-form\")", i));
  assert.doesNotMatch(body, /load\("\/api\/tokens"/, "the swallowing fallback is gone");
  assert.match(body, /let tokens = null, err = null;/);
  assert.match(body, /try \{ tokens = await api\("\/api\/tokens"\); \}/);
  // The table/empty-state is built in the else branch only: on failure
  // `tokens` is null, so a stray `tokens.map` outside it would throw rather
  // than quietly render a lie.
  assert.equal(body.split("tokens.map(").length - 1, 1, "one tokens.map, and it is guarded");
  assert.ok(
    body.indexOf("} else {") < body.indexOf("tokens.map("),
    "tokens.map must sit inside the else branch",
  );
  // card and the ② heading are concatenated unconditionally — the bar replaces
  // the section its failed request feeds, not the whole container.
  // build.mjs is itself a template literal, so an inner backtick reads `\``.
  const paint = body.slice(body.indexOf('document.querySelector("#tokens").innerHTML =\n          card'));
  assert.match(
    paint,
    /^document\.querySelector\("#tokens"\)\.innerHTML =\n {10}card\n {10}\+ \\`<h3>② /,
    "card and the ② heading are concatenated unconditionally",
  );
  assert.match(paint, /\+ section;/);
  // The 401 guard is renderTokens's own, and it precedes everything that
  // paints: same reason as loadJobs's, which has its own case below.
  assert.match(body, /if \(e && e\.message === "unauthorized"\) return;/);
  assert.ok(
    body.indexOf('e.message === "unauthorized"') < body.indexOf('jobsErrorBarHtml("tokens")'),
    "the guard comes before the bar is built",
  );
  // And the wording goes in as text. innerHTML here would be an XSS: the 4xx
  // branch of jobsErrorText carries the server's own, unescaped wording.
  assert.match(body, /getElementById\("tokens-error-text"\)\.textContent = jobsErrorText\(err, "tokens"\)/);
  assert.doesNotMatch(body, /tokens-error-text"\)\.innerHTML/);
});

test("renderUsers no longer turns a failed /api/users into an empty user table", async () => {
  // bl_5f0e0f7f-dab, the users slice. The section was `load("/api/users", [])`,
  // and load() hands its fallback back on ANY failure — so a 500 / 403 / a
  // non-JSON 2xx all rendered a table with nothing but a header, which on the
  // one section that answers "who is on this deployment" reads as "the IdP
  // synced nobody".
  //
  // WHAT THIS CASE DOES NOT VERIFY (s_76358bb0): these are source assertions
  // and weak by construction. They catch a line being deleted; they cannot
  // catch a line wired into a branch that no longer runs, and they say nothing
  // about what the browser actually paints. The judgements with teeth are in
  // test/dom-users.test.mjs, which drives renderUsers in a real browser and
  // reads #users back.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderUsers(");
  assert.ok(i >= 0, "renderUsers still exists");
  const body = src.slice(i, src.indexOf("\n      // #schedules is the same shape", i));
  assert.doesNotMatch(body, /load\("\/api\/users"/, "the swallowing fallback is gone");
  assert.match(body, /let users = null, err = null;/);
  assert.match(body, /try \{ users = await api\("\/api\/users"\); \}/);
  // The table is built in the else branch only: on failure `users` is null, so
  // a stray `users.map` outside it would throw rather than quietly render a lie.
  assert.equal(body.split("users.map(").length - 1, 1, "one users.map, and it is guarded");
  assert.ok(
    body.indexOf("} else {") < body.indexOf("users.map("),
    "users.map must sit inside the else branch",
  );
  // The note is concatenated FIRST, and its text does not come out of the bar.
  // Its first sentence now has two tiers and the bar's presence (err) picks
  // which — but the note is still assembled from rolesManagedExt plus two
  // literals of its own, never from jobsErrorText's output, and it is still
  // laid down above the bar. Those are the two facts these assertions pin.
  // Neither of them is "the note ignores err", which stopped being true the
  // round NOTE_HEAD_ERR was added.
  assert.match(body, /innerHTML = note \+ section;/);
  assert.ok(
    body.indexOf("const note = rolesManagedExt") > body.indexOf('jobsErrorBarHtml("users")'),
    "the note is still assembled from rolesManagedExt, not from the bar",
  );
  // The 401 guard precedes everything that paints, same as renderTokens's.
  assert.ok(
    body.indexOf('e.message === "unauthorized"') < body.indexOf('jobsErrorBarHtml("users")'),
    "the guard comes before the bar is built",
  );
  // And the wording goes in as text. innerHTML here would be an XSS: the 4xx
  // branch of jobsErrorText carries the server's own, unescaped wording.
  assert.match(body, /getElementById\("users-error-text"\)\.textContent = jobsErrorText\(err, "users"\)/);
  assert.doesNotMatch(body, /users-error-text"\)\.innerHTML/);
});

test("loadJobs returns on 401 before it ever renders an error bar", async () => {
  // Source-level assertion, deliberately weaker than the runtime ones above:
  // loadJobs lives inside build.mjs's template literal, so it cannot be
  // imported and called. It pins settled decision 7 — api() already cleared
  // the token and raised the login gate, so an HTTP banner on top of the
  // overlay would only mislead, and advancing the backoff would swallow the
  // first refresh after signing back in.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const guard = 'if (e && e.message === "unauthorized") return;';
  // Scoped to loadJobs. renderTokens carries the same guard now, for the same
  // reason, and has its own case; counting across the whole file would make
  // this one answer for both and stop being about loadJobs at all.
  const i = src.indexOf("async function loadJobs(");
  assert.ok(i >= 0, "loadJobs still exists");
  // The end anchor used to be the "// Replace the list with an error bar"
  // comment, which sits ABOVE loadJobs — indexOf(..., i) answered -1 and
  // slice(i, -1) quietly became "loadJobs to the end of the file". It was
  // green only because nothing below loadJobs happened to carry a second
  // guard; loadSchedules would have been counted as loadJobs's own had it
  // gone underneath. Anchor on what really follows loadJobs, and assert the
  // anchor was FOUND so this can never silently widen again.
  const end = src.indexOf("\n      async function refresh(", i);
  assert.ok(end > i, "the end anchor must be found — a miss silently slices to EOF");
  const body = src.slice(i, end);
  assert.equal(body.split(guard).length - 1, 1, "exactly one 401 early-return guard in loadJobs");
  assert.ok(
    body.indexOf("showJobsError(e)") > body.indexOf(guard),
    "the guard comes before the error bar is rendered",
  );
});

test("loadSchedules returns on 401 before it ever renders an error bar", async () => {
  // The same source-level case loadJobs has, and deliberately the same
  // weakness: loadSchedules lives inside build.mjs's template literal and
  // cannot be imported. The runtime judgement for this is s8 in
  // test/dom-schedules.test.mjs, with M4 as its negative control.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const guard = 'if (e && e.message === "unauthorized") return;';
  const i = src.indexOf("async function loadSchedules(");
  assert.ok(i >= 0, "loadSchedules still exists");
  const end = src.indexOf("\n      // The jobs list deliberately does not go through load()", i);
  assert.ok(end > i, "the end anchor must be found — a miss silently slices to EOF");
  const body = src.slice(i, end);
  assert.equal(body.split(guard).length - 1, 1, "exactly one 401 early-return guard in loadSchedules");
  assert.ok(
    body.indexOf("showSchedulesError(e)") > body.indexOf(guard),
    "the guard comes before the error bar is rendered",
  );
  // It must never throw: refresh() awaits it BEFORE loadJobs, so an escaping
  // rejection would take the jobs list down with it on the same tick.
  assert.doesNotMatch(body, /throw/, "loadSchedules swallows its own failure by design");
  assert.equal(body.split("return;").length - 1, 2, "both catch paths return");
});

test("the #schedules bar is rewritten, never rebuilt, and its wording is text", async () => {
  // Three properties of showSchedulesError, all source-level; the runtime
  // judgements are s2 / s2b / s3 in test/dom-schedules.test.mjs.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("function showSchedulesError(");
  assert.ok(i >= 0, "showSchedulesError still exists");
  const body = src.slice(i, src.indexOf("\n      async function loadSchedules(", i));

  // 1. The container is only written while no bar is up. Rebuilding it every
  //    tick would swap the retry button out from under a finger every 5s.
  assert.match(body, /if \(!document\.getElementById\("schedules-error"\)\) \{/);
  assert.ok(
    body.indexOf('if (!document.getElementById("schedules-error"))')
      < body.indexOf('querySelector("#schedules").innerHTML'),
    "the existence check guards the rebuild",
  );
  // 2. The wording goes in as text. innerHTML here would be an XSS: the 4xx
  //    branch of jobsErrorText carries the server's own, unescaped wording.
  assert.match(body, /getElementById\("schedules-error-text"\)\.textContent = jobsErrorText\(err, "schedules"\)/);
  assert.doesNotMatch(body, /schedules-error-text"\)\.innerHTML/);
  // 3. The retry button carries no data of its own and only re-runs the load.
  assert.match(body, /getElementById\("schedules-error-retry"\)\.onclick = \(\) => \{ loadSchedules\(\); \};/);
});

test("the failure path of getSkillToken cannot regress to the old write-through cache", async () => {
  // Source/artifact assertions, DELIBERATELY WEAKER than the unit tests in
  // render-jobs.test.mjs: getSkillToken and its four call sites live inside
  // build.mjs's template literal, so they cannot be imported and called. These
  // pin the shape of the fix; the runtime proof that the branches are wired to
  // the right containers is the one-off headless probe in the report.
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");

  // 1. The old "cache whatever load() returned, fallback included" line is gone.
  assert.doesNotMatch(
    html,
    /if \(!_skillTok\) _skillTok = await load\(/,
    "the fallback-caching getSkillToken must not survive",
  );
  // 2. ...and the cache is fed by api(), not load(): load() swallows the
  //    exception, so a cache built on it would store failure as success.
  assert.match(html, /makeOnceCache\(\(\) => api\("\/api\/auth\/skill-token"\)\)/);
  //    Changing account or logging out must invalidate it first, or the new
  //    account keeps serving the previous account's skill token. Same weak
  //    class as the rest of this test: it catches the line being deleted, not
  //    a version wired to the wrong place. To become a runtime case once the
  //    DOM harness exists.
  assert.match(src, /function setToken\(t\) \{ _skillTokCache\.invalidate\(\)/);
  // 3. The third skillInstallCmd branch — a copyable curl with no auth header,
  //    which the server answers with 401 every time — must not come back.
  assert.doesNotMatch(html, /'curl -fsSL ' \+ url/, "the un-authenticated branch is gone");
  // 4. All three failure branches render the notice block.
  assert.equal(
    src.split("skillUnavailableHtml()").length - 1,
    3,
    "renderTokens / renderRulesets / renderIntegrations each branch on null",
  );
  // 5. Every call passes an origin. This is the slip that nearly shipped: a
  //    call site left on two arguments renders `curl … undefined/skill/…`.
  const calls = [...src.matchAll(/skillInstallCmd\(([^)]*)\)/g)].filter(
    (m) => !m[1].includes("=>"),
  );
  assert.equal(calls.length, 4, "all four call sites are still accounted for");
  for (const m of calls) {
    assert.equal(m[1].split(",").length, 3, `origin missing: ${m[0]}`);
  }
  // 6. renderIntegrations must pass location.origin, NOT its local `o`: there
  //    `o` is esc(location.origin), and installBlocks escapes the command
  //    again, so `o` would put a double-escaped URL in data-copy. In
  //    renderRulesets `o` IS location.origin, so passing it there is correct.
  //    Scoped to one function body each, or the other call sites answer for it.
  const bodyOf = (name) => {
    const i = src.indexOf(`async function ${name}(`);
    assert.ok(i >= 0, `${name} still exists`);
    const j = src.indexOf("\n      async function ", i + 1);
    return src.slice(i, j > 0 ? j : src.length);
  };
  const integrations = bodyOf("renderIntegrations");
  assert.match(integrations, /const o = esc\(location\.origin\)/, "premise of this check");
  assert.match(integrations, /skillInstallCmd\(skill, h, location\.origin\)/);
  assert.doesNotMatch(
    integrations,
    /skillInstallCmd\(skill, h, o\)/,
    "renderIntegrations's `o` is esc()'d — passing it double-escapes data-copy",
  );
  const rulesets = bodyOf("renderRulesets");
  assert.match(rulesets, /const o = location\.origin;/, "premise of this check");
  assert.match(rulesets, /skillInstallCmd\(skill, h, o\)/);
});

test("every error-bar call site passes a literal kind", async () => {
  // errorBarKind throws on anything outside its closed table, by design: a
  // fallback would let a mistyped kind emit another section's ids silently.
  // That trade is only safe while no call site computes the kind — a computed
  // one turns into an exception exactly when the bar is needed, which is when
  // nobody is watching. Scoped to build.mjs, where the two definitions do not
  // live, so `errorBarKind(kind)` inside them cannot answer for this.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  // The order is SOURCE order, and it is the point of the assertion: adding a
  // section is meant to be visible here. Reading down build.mjs: showJobsError,
  // showJob's catch (#detail, the open task's own panel — it sits between the
  // two because the jobs list and the task detail are both inside view-tasks
  // and the detail is rendered right after the list), showScanDetail's catch
  // (#scan-modal-body, one scheduled scan's own result — it comes third
  // because showScanDetail is defined with the #schedules rendering code,
  // which is above renderTokens), renderTokens, then
  // #rulesets' four (projectRulesSection builds the
  // project-rules bar; mineSection, pubSection and allSection each build their
  // own, all three defined just above the innerHTML write, and renderRulesets
  // writes all four wordings after it), then renderUsage's four, then
  // renderUsers, then showSchedulesError just above loadJobs.
  // No line numbers on purpose: the ones that used to be here were wrong by
  // the time anyone read them (fu_8b71c59b), and every round that adds a
  // section moves them again. Function names survive the shift.
  //
  // Both #rulesets and #usage contribute FOUR, and within each the order is
  // the order the sections are DEFINED in, not the order they are concatenated
  // in. For #rulesets that happens to be the same; for #usage it is not —
  // skillSection, projectSection and runsSection all sit above the tokenTables
  // ternary.
  assert.deepEqual(barCallArgs(src), BAR_CALL_ORDER);
  // NINE, and the seventh is not a literal kind: #usage's four bars write
  // their wording through one helper, so this roster sees `err, kind` once
  // instead of four literals. That is a real loss of cover here, and the
  // bindUsageBar roster below is what buys it back.
  //
  // #rulesets' four were deliberately NOT collapsed the same way. The helper
  // would have taken four literals down to one `err, kind` here too, and
  // "every kind is bound to its OWN err" would then have had to be bought back
  // a second time, with a second roster. Four inline blocks keep it paid for.
  assert.deepEqual(textCallArgs(src), TEXT_CALL_ORDER);

  // The cover the roster above gave up, taken back one level out: each of the
  // four usage kinds is bound EXACTLY once, to ITS OWN err variable. A missing
  // line, a duplicated line, or a kind wired to the neighbouring section's
  // error object all turn this red — and a crossed variable is invisible to
  // every other assertion in this file, because both sides still typecheck and
  // still render a bar.
  assert.deepEqual(
    [...src.matchAll(/bindUsageBar\("([a-z-]+)", (\w+)\)/g)].map((m) => m[1] + " <- " + m[2]),
    [
      "usage-skill <- skillErr",
      "usage-projects <- projectsErr",
      "usage-runs <- runsErr",
      "usage-tokens <- usageErr",
    ],
  );
  // And the helper itself. It is the ONE write point for all four bars now, so
  // the two properties that used to be visible four times over have to be
  // pinned once, here: the wording goes in as text, and the ids come from the
  // closed table rather than being spelled out at the call site.
  const bb = src.slice(
    src.indexOf("function bindUsageBar("),
    src.indexOf("async function renderUsage()"),
  );
  assert.ok(bb.length > 0 && bb.length < 2000, "bindUsageBar sits just above renderUsage");
  assert.equal(bb.split("jobsErrorText(err, kind)").length - 1, 1, "one wording write");
  assert.match(bb, /errorBarKind\(kind\)\.prefix/, "ids are derived, not spelled out");
  assert.doesNotMatch(bb, /innerHTML/, "textContent only: the 4xx branch is unescaped");
});

// ---------------------------------------------------------------------------
// The two ordered rosters above, cross-checked against the registry at SET
// level. The ordered lists stay hand-written — they are the only thing that
// notices a brand new call site reusing an existing kind, which no set
// comparison can see. These add the other direction: a call site naming a kind
// nobody registered, or a registered kind with no call site at all.
//
// Each negative control makes ONE edit, in memory, to the source string.
// scripts/build.mjs itself is never written to.
// ---------------------------------------------------------------------------

const readBuild = () => readFile(resolve(root, "scripts/build.mjs"), "utf8");

// ---------------------------------------------------------------------------
// 表脚那句「最多显示最近 N 条」和列表真的要了多少条,必须是同一个 N。
//
// 50 在生产代码里写了两份:loadJobs 请求串上的字面量(本文件上面那条盯着 dist
// 产物、带两侧引号的绝对值 assert.match 看着它),和 JOBS_LIMIT(表脚文案的来
// 源)。两份各自都对、彼此漂开时,页面会对用户说错话,而两边各自的绝对值断言谁
// 也发现不了 —— 下面这组守的是两份之间的**关系**,不是它们的值。
//
// 「关系」具体怎么守的:把 JOBS_LIMIT 的值从源码里读出来,再要求请求串上连着
// **两侧引号**恰好是这个值。引号不是装饰。以前写的是
// src.includes("/api/jobs?limit=" + n),没有右边界,于是把请求串改成 limit=500
// 而常量留 50 时,limit=50 作为前缀照样命中 —— 实测下来三个测试文件一条都不
// 红,页面却会对用户说「最近 50 条」而实际要了 500 条(fu_0179be99)。下面那条
// negative control: stretching the jobs URL alone breaks the request/footer match
// 走的就是这个方向,和只挪常量的那条互为反方向。
//
// 拆成独立用例而不是一条用例里放几条断言:node:test 在用例内遇到第一个失败断言
// 就终止,合在一条里就只有排在前面的那条能被单独证伪(r_5032e706)。
// ---------------------------------------------------------------------------

// 从源码里读出所有形如 `const JOBS_LIMIT = <整数>;` 的声明值。故意不在这里断言
// 「只有一处」:下面三条用例各自断言各自关心的那一件事,解析器一旦替它们中的
// 一条先抛出来,另外两条就失去了「我只为我自己的变异变红」的性质(r_5032e706)。
const JOBS_LIMIT_DECL = /^\s*const JOBS_LIMIT = (\d+);$/gm;
const jobsLimitValues = (src) => [...src.matchAll(JOBS_LIMIT_DECL)].map((m) => Number(m[1]));
// renderJobs 的调用点,整串:既钉住它传的是标识符而不是第二份数字,也钉住
// canWrite / now 两个既有键没在这一轮被顺手动过。
const JOBS_CALL =
  "jobsTableHtml(jobs, { canWrite: canWrite(), now: Date.now(), limit: JOBS_LIMIT })";
// 声明那一行的原文,按读出来的值拼。下面两条对照的变异锚点用它而不是写死 50:
// 哪天这个上限真的改成别的数,对照跟着走,而不是丢一句「变异锚点必须恰好出现
// 1 次」——那种失败读起来像设施坏了,不像「有人动了上限」。
const jobsLimitDecl = (v) => "const JOBS_LIMIT = " + v + ";";

// 请求串在源码里的原文,按值拼,**两侧引号是判据的一部分**:没有右边界的话,
// limit=50 会作为 limit=500 的前缀照样命中,常量留 50 而 URL 被拉长就成了假绿
// (fu_0179be99)。下面的关系断言和两条方向相反的对照共用这一个表达式,改判据
// 只改这一处。
const jobsUrl = (v) => '"/api/jobs?limit=' + v + '"';

test("JOBS_LIMIT is declared exactly once, as a bare integer", async () => {
  const src = stripLineComments(await readBuild());
  // 解析不到就是失败,不静默跳过(r_b2dd4c5f):这个数字是下面两条的前提,
  // 前提没了而断言照绿,比断言红更糟。
  assert.equal(jobsLimitValues(src).length, 1, "`const JOBS_LIMIT = <整数>;` 必须恰好一处");
});

test("the jobs request asks for exactly JOBS_LIMIT rows", async () => {
  const src = stripLineComments(await readBuild());
  const [n] = jobsLimitValues(src);
  assert.ok(n !== undefined, "读不出 JOBS_LIMIT,这一条无从判断");
  assert.ok(
    src.includes(jobsUrl(n)),
    `表脚会说「最多显示最近 ${n} 条」,请求串却不是 limit=${n}`,
  );
});

test("renderJobs hands the constant to the table, not a second copy of the number", async () => {
  const src = stripLineComments(await readBuild());
  assert.equal(
    src.split(JOBS_CALL).length - 1,
    1,
    "调用点必须传 limit: JOBS_LIMIT 这个标识符 —— 写成数字字面量就又多了一份要对齐的 50",
  );
});

// 三条常驻内存级阴性对照。它们不开浏览器、不建树,启动成本按毫秒计;守的是
// 「上面那三条源码断言本身有没有判别力」,正是本文件既有内存级对照在做的同一
// 件事。不常驻就等于把这组新断言的判别力只写在报告里,下一轮重构时没人拦得住
// 它退化成恒绿。每条只做一种编辑,断言写成正向等式(不用 notDeepEqual,避开
// r_a39133f0 的形状陷阱)。

test("negative control: a second JOBS_LIMIT declaration is counted, not ignored", async () => {
  const src = stripLineComments(await readBuild());
  const [n] = jobsLimitValues(src);
  const bad = subOnce(src, jobsLimitDecl(n), jobsLimitDecl(n) + "\n      " + jobsLimitDecl(n));
  assert.equal(jobsLimitValues(bad).length, 2, "多出来的一处声明必须被数到");
});

test("negative control: moving JOBS_LIMIT alone breaks the request/footer match", async () => {
  const src = stripLineComments(await readBuild());
  const [n] = jobsLimitValues(src);
  // 挪成 n + 1,保证这一步真的改了值(写死一个具体数字的话,哪天上限正好等于
  // 它,这条变异就成了 no-op 而照样全绿)。
  const bad = subOnce(src, jobsLimitDecl(n), jobsLimitDecl(n + 1));
  const [m] = jobsLimitValues(bad);
  assert.equal(m, n + 1, "前提:变异确实落在声明上");
  assert.equal(bad.includes(jobsUrl(m)), false, "一致性检查必须在这里判否");
});

test("negative control: stretching the jobs URL alone breaks the request/footer match", async () => {
  const src = stripLineComments(await readBuild());
  const [n] = jobsLimitValues(src);
  // 和上面那条方向相反:常量一个字不动,只把请求串后面再加一位数字。真发生过的
  // 改法就是这个方向 —— 把 limit=50 改成 limit=500 而忘了挪常量。
  const bad = subOnce(src, jobsUrl(n), jobsUrl(String(n) + "0"));
  assert.equal(jobsLimitValues(bad)[0], n, "前提:常量没被动过,这一编辑只落在 URL 上");
  assert.equal(
    bad.includes("/api/jobs?limit=" + n),
    true,
    "前提:没有右边界的老写法在这里会假绿 —— 这条对照存在的全部理由",
  );
  assert.equal(bad.includes(jobsUrl(n)), false, "带右边界的一致性检查必须在这里判否");
});

test("negative control: a number literal at the call site is not the constant", async () => {
  const src = stripLineComments(await readBuild());
  const bad = subOnce(src, "limit: JOBS_LIMIT", "limit: 50");
  assert.equal(bad.split(JOBS_CALL).length - 1, 0, "调用点改成数字字面量后必须判否");
});

test("every jobsErrorBarHtml call site names a registered kind, and every registered kind has one", async () => {
  const { kinds, unrecognised } = barCallKinds(await readBuild());
  assert.deepEqual(unrecognised, [], "every bar call site passes a plain literal kind");
  const d = diffSets(kinds, registryKinds(ERROR_BAR_KINDS));
  assert.deepEqual(d.onlyInFirst, [], "a bar is drawn for a kind nobody registered");
  assert.deepEqual(d.onlyInSecond, [], "a registered kind has no bar call site");
});

test("negative control: swapping one bar's literal for another existing kind turns the ordered list red", async () => {
  const bad = subOnce(await readBuild(), 'jobsErrorBarHtml("users")', 'jobsErrorBarHtml("jobs")');
  assert.notDeepEqual(barCallArgs(bad), BAR_CALL_ORDER, "the ordered roster noticed the swap");
});

test("negative control: one extra bar call site turns the ordered list red", async () => {
  // The case the whole "keep the ordered list hand-written" decision rests on.
  // A new call site that reuses an existing kind leaves the SET untouched, so
  // the cross-check above stays green; only the ordered roster sees it, and
  // seeing it is what forces a person to decide about the new section.
  const bad = subOnce(
    await readBuild(),
    'jobsErrorBarHtml("schedules")',
    'jobsErrorBarHtml("schedules") + jobsErrorBarHtml("jobs")',
  );
  assert.equal(barCallArgs(bad).length, 15, "there is one more call site than before");
  assert.notDeepEqual(barCallArgs(bad), BAR_CALL_ORDER, "the ordered roster noticed it");
  // ...and, for the record, the set check alone would not have:
  const d = diffSets(barCallKinds(bad).kinds, registryKinds(ERROR_BAR_KINDS));
  assert.deepEqual([d.onlyInFirst, d.onlyInSecond], [[], []], "the set is blind to this one");
});

test("jobsErrorText's call sites cover exactly the kinds the registry says go through it", async () => {
  const { kinds, unrecognised } = textCallKinds(await readBuild());
  assert.deepEqual(unrecognised, [], "the only non-literal argument is bindUsageBar's fan-out");
  const d = diffSets(kinds, viaErrorTextKinds(ERROR_BAR_KINDS));
  assert.deepEqual(d.onlyInFirst, [], "a kind gets its wording here that the registry routes elsewhere");
  assert.deepEqual(d.onlyInSecond, [], "a kind the registry routes here has no call site");
});

test("negative control: a second computed kind is not waved through", async () => {
  // The fan-out special case recognises ONE spelling and nothing else. Were it
  // loosened to "any non-literal is fine", a call site that started computing
  // its kind would be swallowed in silence — and a call site computing its kind
  // is precisely what the rosters exist to catch.
  const bad = subOnce(
    await readBuild(),
    'jobsErrorText(err, "users")',
    "jobsErrorText(err, someKind)",
  );
  assert.deepEqual(textCallKinds(bad).unrecognised, ["err, someKind"], "reported, not swallowed");
});

test("negative control: flipping viaJobsErrorText turns the jobsErrorText cross-check red", async () => {
  const flipped = ERROR_BAR_KINDS.map((r) =>
    r.kind === "job-detail" ? { ...r, viaJobsErrorText: true } : r,
  );
  const d = diffSets(textCallKinds(await readBuild()).kinds, viaErrorTextKinds(flipped));
  assert.deepEqual(d.onlyInSecond, ["job-detail"], "the registry now claims a route that is not there");
});

test("renderUsage has exactly three call sites, all of them a person", async () => {
  // The autoRetry:false in the closed table is a FACT about this function, and
  // this is the assertion that keeps it one. If a fourth call site appears —
  // a setInterval, a refresh() line — this turns red and whoever added it has
  // to re-decide the tail of the wording, instead of leaving a 点「重试」
  // promise on a section that retries itself.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const all = [...src.matchAll(/renderUsage\(\)/g)].length;
  const defs = [...src.matchAll(/function renderUsage\(\)/g)].length;
  assert.equal(defs, 1, "exactly one definition");
  // showView("usage"), the #usage-buckets range button, and the ONE retry
  // binding the four error bars share (bindUsageBar). refresh() is
  // loadSchedules / loadJobs / showJob and nothing else; a fourth site of ANY
  // kind must be looked at by a person, so this counts them rather than naming
  // the ones it will allow.
  //
  // #usage went from one bar to four this round and this number did NOT move,
  // which is the point of writing the retry target inside the helper instead
  // of passing it in: four callbacks of `() => renderUsage()` would have taken
  // this to 6 and the next new call site would have gone unread until the
  // seventh. The threshold still fires on the very next one.
  assert.equal(all - defs, 3, "three call sites");
});

test("showJob builds its request path with encodeURIComponent, and real ids survive it", async () => {
  // Source-level, because showJob lives inside build.mjs's template literal
  // and cannot be imported. The runtime judgement is s6 in
  // test/dom-job-detail.test.mjs, with M5 as its negative control.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.match(src, /api\("\/api\/jobs\/" \+ encodeURIComponent\(id\)\)/);
  // The id arrives off location.hash, where a "?" or a "#" would cut the
  // request path short and ask the server for a DIFFERENT task. That is what
  // this guards; escaping on the way out is esc()'s job and is untouched.
  assert.doesNotMatch(
    src,
    /api\("\/api\/jobs\/" \+ id\)/,
    "the raw concatenation on the detail path is gone",
  );
  // And it costs nothing for the ids the server actually issues: every one
  // of them comes back byte-identical. Not asserted with encodeURIComponent
  // on this side — a round trip through the function under discussion would
  // be green however it behaved (r_a145da0e). The expected value is the
  // input itself, which is the whole claim.
  const SHAPE = /^[A-Za-z0-9_-]+$/;
  for (const id of ["job_9", "job-9", "JOB9", "0", "a_b-C9", "job_01HXYZ_abc"]) {
    assert.match(id, SHAPE, "premise: this is a real-looking id");
    assert.equal(encodeURIComponent(id), id, `${id} would be rewritten on the way out`);
  }
  // The other half: the characters this is FOR really do change.
  for (const id of ["job#frag", "job?x=1", "job/9", "任务 9"]) {
    assert.doesNotMatch(id, SHAPE);
    assert.notEqual(encodeURIComponent(id), id, `${id} passed through unchanged`);
  }
});

test("#detail's bar is built once, and its wording goes in as text", async () => {
  // Three properties of showJob's catch, all source-level; the runtime
  // judgements are s1 / s2 / s7 in test/dom-job-detail.test.mjs with M1 / M3 /
  // M6 as controls.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function showJob(");
  assert.ok(i >= 0, "showJob still exists");
  const end = src.indexOf('document.getElementById("task-form")', i);
  assert.ok(end > i, "the end anchor must be found — a miss silently slices to EOF");
  const body = src.slice(i, end);

  // (1) Built once. showJob is on the refresh() tick, so a bar rebuilt every
  // five seconds takes the retry button out from under a finger.
  assert.match(body, /if \(!document\.getElementById\("job-detail-error"\)\) \{/);
  // (2) The wording is textContent, never innerHTML. jobDetailErrorText's
  // non-4xx branches delegate to jobsErrorText, whose 格式异常 and network
  // strings are ours — but the delegation is one edit away from carrying a
  // server's 4xx wording again, and this is the line that makes that
  // harmless either way.
  assert.match(
    body,
    /getElementById\("job-detail-error-text"\)\.textContent = jobDetailErrorText\(e\)/,
  );
  assert.doesNotMatch(body, /job-detail-error-text"\)\.innerHTML/);
  // (3) The handler is rewritten on EVERY failure, not just when the bar is
  // built: with the bar reused across two different tasks, a handler bound
  // inside the guard would keep the first task's id in its closure.
  assert.ok(
    body.indexOf('getElementById("job-detail-error-retry").onclick') >
      body.indexOf('jobsErrorBarHtml("job-detail")'),
    "the handler is written after the bar exists",
  );
  const guardOpen = body.indexOf('if (!document.getElementById("job-detail-error")) {');
  const guardClose = body.indexOf("\n          }", guardOpen);
  assert.ok(guardClose > guardOpen, "the guard block's closing brace must be found");
  assert.ok(
    body.indexOf('getElementById("job-detail-error-retry").onclick') > guardClose,
    "the handler must be OUTSIDE the build-once guard, or 重试 strands on the first task",
  );
  // (4) And the detail path no longer swallows its error into a fallback:
  // load() is what made a failure indistinguishable from an empty panel.
  assert.doesNotMatch(body, /load\("\/api\/jobs\//, "showJob must not go back through load()");
});

test("#scan-modal-body's wording goes in as text, and it is not built once", async () => {
  // showScanDetail's catch, source-level. The runtime judgements are s1 / s8 /
  // s9 in test/dom-scan-detail.test.mjs, with M1 / M2 / M3a / M5 as controls.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function showScanDetail(");
  assert.ok(i >= 0, "showScanDetail still exists");
  const end = src.indexOf('document.getElementById("schedule-form")', i);
  assert.ok(end > i, "the end anchor must be found — a miss silently slices to EOF");
  const body = src.slice(i, end);

  // (1) The wording is textContent, never innerHTML. As it stands today
  // scanDetailErrorText's 4xx branches carry no server bytes at all, so
  // switching this one write to innerHTML would change nothing a test could
  // SEE — which is exactly why it is pinned here as well as judged at
  // runtime: the delegation to jobsErrorText is one edit away (that edit is
  // control M3a), and this line is what keeps that edit harmless.
  assert.match(
    body,
    /getElementById\("scan-detail-error-text"\)\.textContent = scanDetailErrorText\(e\)/,
  );
  assert.doesNotMatch(body, /scan-detail-error-text"\)\.innerHTML/);
  // (2) NO build-once guard, unlike showJob's bar. showJob needs one because
  // it sits on refresh()'s tick; showScanDetail is driven by one click and
  // refresh() never calls it, so rebuilding takes no focus from anybody —
  // and the handler must be rewritten so 重试 follows the reader to scan B.
  assert.doesNotMatch(body, /if \(!document\.getElementById\("scan-detail-error"\)\)/);
  assert.ok(
    body.indexOf('getElementById("scan-detail-error-retry").onclick') >
      body.indexOf('jobsErrorBarHtml("scan-detail")'),
    "the handler is written after the bar exists",
  );
  // (3) And the scan detail path no longer swallows its error into a
  // fallback: load() is what made a failure indistinguishable from a scan
  // that has never run.
  assert.doesNotMatch(
    body,
    /load\("\/api\/schedules\//,
    "showScanDetail must not go back through load()",
  );
});

test("the 401 literal api() throws and its readers compare stays byte-identical", async () => {
  // The halves are coupled by a bare string; a typo on either side turns
  // "the login gate is already up" into "render an HTTP banner over it".
  //
  // 计数前先滤掉整行注释(r_9d038a56):把一处守卫注释掉而不删,计数照旧成立,
  // 下面这些断言就从「守卫有几处」退化成「这串字出现过几次」。这一步在今天的源
  // 码上不改变任何一个数字(滤前滤后都是 1 / 17 / 15 / 1 / 1),它的判别力由本文
  // 件下面那条插注释的反向对照给出。
  const src = stripLineComments(await readBuild());
  const thrown = 'throw new Error("unauthorized")';
  const compared = 'e.message === "unauthorized"';
  assert.equal(src.split(thrown).length - 1, 1, `exactly one ${thrown}`);
  // The THROW site is still one. The message is now CONSTRUCTED in two
  // places: api()'s 401 branch throws it directly, and staleSession() builds
  // the same sentence with a sessionStale flag on it for an answer made under
  // a session that is gone. Sharing the literal is deliberate — every reader
  // below has the same thing to do in both cases, and only init()'s boot loop
  // tells them apart, on the flag rather than on the wording. This count is
  // what keeps the construction sites from quietly becoming three.
  assert.equal(
    src.split('new Error("unauthorized")').length - 1,
    2,
    'the sentence is constructed in exactly two places: api()\'s 401 branch and staleSession()',
  );
  // Seventeen readers, in TWO classes with DIFFERENT reasons. They share this
  // one literal and this one count; they do not share an argument, and the
  // next person to touch a guard has to read their own class's half.
  //
  // --- READ PATH, fourteen (renderX / loadX / showX) ---
  // loadJobs, showJob, showScanDetail, renderTokens, renderUsers,
  // loadSchedules, FOUR inside renderRulesets — one per endpoint it reads
  // (/api/project-rules and the three /api/rulesets scopes) — and FOUR inside
  // renderUsage, one per endpoint it reads (/api/usage and the three
  // /api/usage/skill* loads). All fourteen return before painting a bar, for
  // the same reason — the login overlay is already covering the view, so an
  // HTTP banner under it would only be misleading, and its retry button could
  // earn nothing but another 401. In renderRulesets and renderUsage the return
  // also stops the requests that come AFTER the one that 401'd: more empty
  // states under a login gate would be more lies.
  //
  // TWO of the fourteen also CLEAR on the way out, and showScanDetail (the
  // newer one) has a reason the other thirteen do not share. #detail and
  // #scan-modal-body both hold one specific thing's findings and logs, so
  // leaving the previous session's on screen is what both guards prevent.
  // But #scan-modal-body has a state #detail does not: closeModal only takes
  // the `open` class off the overlay, it leaves the contents alone. So a scan
  // the reader opened, read and CLOSED is still in the DOM, with its name
  // still on #scan-modal-title, when the next click 401s. A bare `return;`
  // here would write nothing at all and carry that across the session
  // boundary. The two clear DIFFERENT things and therefore have different
  // literals — showJob empties `el`, showScanDetail empties `body` AND resets
  // the title — and each is counted on its own below.
  //
  // --- WRITE PATH, three (#schedules' inline [data-run] / [data-toggle] /
  // [data-del] buttons) --- Added later, and NOT for the reason above. Four
  // things make this class its own argument:
  //   1. These three used to be `alert(e.message)`, and a native alert does
  //      not take part in the page's stacking at all — it lands in the
  //      reader's face, in English, whatever is on screen. That was the
  //      symptom this guard's round removed; the read path never had it.
  //   2. Now that they write into an inline notice, that notice IS covered
  //      the way the read path's bars are: .auth-gate is z-index 200, inset:0,
  //      and its --bg-grad background ends on the opaque #0a0d13. Painting
  //      under it buys nobody anything.
  //   3. The REAL reason the write failed is that the session expired, and
  //      the login gate has already said so, in full. "定时扫描删除失败:
  //      unauthorized" is the same thing said twice, the second time in
  //      English.
  //   4. The read path's "its retry button could only earn another 401" does
  //      NOT apply here and must not be copied over: the write notice has no
  //      retry button. Re-sending a POST …/run or a DELETE is a decision the
  //      reader did not make, and the DELETE would go straight past its
  //      confirm dialog. The reader's retry path is the button in the table
  //      underneath, which still confirms.
  //
  // FIFTEEN of them are a bare `return;`. The other two are the clearing
  // variants described above, one each, and each is pinned separately so
  // neither can quietly spread to the fifteen (where blanking a section under
  // the login gate would be a regression) or quietly lose its clearing half.
  // Adding a reader does NOT automatically move the bare count: a new reader
  // that has to clear belongs to one of the variants instead, which is what
  // the scan-detail round did.
  assert.equal(src.split(compared).length - 1, 17, `exactly seventeen ${compared}`);
  const bare = 'if (e && e.message === "unauthorized") return;';
  const clearing = 'if (e && e.message === "unauthorized") { el.innerHTML = ""; return; }';
  const scanClearing =
    'if (e && e.message === "unauthorized") { body.innerHTML = ""; title.textContent = "扫描结果"; return; }';
  assert.equal(src.split(bare).length - 1, 15, `exactly fifteen bare ${bare}`);
  assert.equal(src.split(clearing).length - 1, 1, "exactly one clearing 401 guard");
  assert.equal(src.split(scanClearing).length - 1, 1, "exactly one scan-detail clearing 401 guard");
  // ...and it is showJob's, not somebody else's. Anchored between showJob and
  // the function that follows it, with the end anchor asserted found so a
  // rename can never silently widen this to the rest of the file.
  const sj = src.indexOf("async function showJob(");
  assert.ok(sj >= 0, "showJob still exists");
  const sjEnd = src.indexOf('document.getElementById("task-form")', sj);
  assert.ok(sjEnd > sj, "the end anchor must be found — a miss silently slices to EOF");
  const sjBody = src.slice(sj, sjEnd);
  assert.equal(sjBody.split(clearing).length - 1, 1, "the clearing guard is showJob's");
  assert.ok(
    sjBody.indexOf(clearing) < sjBody.indexOf('jobsErrorBarHtml("job-detail")'),
    "the 401 guard comes before the bar is built",
  );
  // Same for the scan-detail variant, anchored inside showScanDetail with its
  // end anchor asserted found — a miss would silently slice to EOF and the
  // "it is showScanDetail's" half would stop meaning anything.
  const ssd = src.indexOf("async function showScanDetail(");
  assert.ok(ssd >= 0, "showScanDetail still exists");
  const ssdEnd = src.indexOf('document.getElementById("schedule-form")', ssd);
  assert.ok(ssdEnd > ssd, "the end anchor must be found — a miss silently slices to EOF");
  const ssdBody = src.slice(ssd, ssdEnd);
  assert.equal(
    ssdBody.split(scanClearing).length - 1,
    1,
    "the scan-detail clearing guard is showScanDetail's",
  );
  assert.ok(
    ssdBody.indexOf(scanClearing) < ssdBody.indexOf('jobsErrorBarHtml("scan-detail")'),
    "the 401 guard comes before the bar is built",
  );
  // And api()'s new message channel must not have swallowed the 401 path: the
  // throw has to come before the !ok branch that calls httpErrorMessage.
  assert.ok(
    src.indexOf(thrown) < src.indexOf("httpErrorMessage(res.status"),
    "the 401 early throw still precedes the generic error message",
  );
});

// 上一条用例滤整行注释这一步的判别力证明。不滤的话,把一处守卫注释掉而不删,
// 上面那几个计数照旧成立 —— 断言就从「守卫有几处」退化成「这串字出现过几次」。
//
// 两条断言是前提 + 结论的一对:第一条证明变异真的落地了(不滤会多数一处),
// 第二条才是要说的话(滤掉之后回到真实的守卫数)。第二条没有属于它自己的单独
// 证伪变异,它和第一条说的是同一个事实的两面(r_5032e706)。
test("negative control: a commented-out 401 guard is not counted", async () => {
  const bare = 'if (e && e.message === "unauthorized") return;';
  const src = await readBuild();
  // 往一个与 401 无关的位置插一行形如守卫的注释。不写生产文件:整件事在内存里。
  const bad = subOnce(
    src,
    "function showJobsError(err) {",
    "function showJobsError(err) {\n        // " + bare,
  );
  assert.equal(bad.split(bare).length - 1, 16, "前提:注释确实插进去了,不滤就会多数一处");
  assert.equal(stripLineComments(bad).split(bare).length - 1, 15, "滤掉之后回到真实的守卫数");
});

// ---------------------------------------------------------------------------
// The four counts above, tied to the registry. The counts and their argument
// stay exactly as they are — this adds the relation that makes them mean
// something: the READ-path guards are one per registered kind, in the shapes
// the registry's authGuard column records. The three write-path guards are
// subtracted out first; they are classified by ACTION, not by data source, and
// belong to no kind.
//
// The four needles now live in measuredGuardShape, shared with the negative
// controls below. They are NOT shared with the pinned absolute-count test
// further up this file: that test's text is fixed and reaching into it would
// be a change to it.
// ---------------------------------------------------------------------------

// measuredGuardShape hands back six numbers: the four read-path ones that the
// registry has an opinion about, plus the two write-path clearing counts that
// only exist to pin the subtraction's premise. This takes the four.
const readShape = (m) => ({
  readTotal: m.readTotal,
  readBare: m.readBare,
  clearing: m.clearing,
  scanClearing: m.scanClearing,
});

test("the read-path 401 guards line up with the registry, shape by shape", async () => {
  // 计数前先滤掉整行注释(r_9d038a56):注释掉而没删的守卫不该算进来。这一步在
  // 今天的源码上不改变任何数字,它的判别力由下面第一条阴性对照给出。
  const m = measuredGuardShape(stripLineComments(await readBuild()));
  // The subtraction is only sound while the write path holds none of the two
  // clearing shapes. Pin that, or a clearing guard appearing among the write
  // buttons would quietly corrupt the read-path arithmetic. Two separate
  // assertions, not folded into the deepEqual below: the premise failing and
  // the shape failing are different news (r_5032e706).
  assert.equal(m.writeClearing, 0, "no clearing guard on the write path");
  assert.equal(m.writeScanClearing, 0, "no scan-detail clearing guard on the write path");
  assert.deepEqual(
    readShape(m),
    guardShape(ERROR_BAR_KINDS),
    "one read-path guard per registered kind, in the shape the registry records",
  );
});

test("negative control: mislabelling a guard shape in the registry turns the above red", async () => {
  const measured = readShape(measuredGuardShape(stripLineComments(await readBuild())));
  // Call job-detail's clearing guard a bare one: the totals still add up, but
  // the shapes no longer do, which is the thing worth catching. This flips the
  // REGISTRY side only — the source side is flipped by the test after next.
  const mislabelled = ERROR_BAR_KINDS.map((r) =>
    r.kind === "job-detail" ? { ...r, authGuard: "bare" } : r,
  );
  assert.equal(measured.readTotal, guardShape(mislabelled).readTotal, "the total is unmoved");
  assert.notDeepEqual(measured, guardShape(mislabelled), "the shape breakdown is not");
});

// Filtering whole-line comments out before counting is a no-op on today's
// build.mjs: not one of its 600-odd comment lines carries a guard needle. A
// no-op proves nothing (r_91be44ee), so the discriminating power is made here
// instead — insert a commented-out guard into the source string and the
// stripped count must not move while the unstripped one must. Without this
// test the strip would be unfalsifiable.
//
// The comment has to go on the READ path. Inserted inside renderSchedules'
// write-path slice it is subtracted back out again and the mutation degrades
// into a no-op.
test("negative control: a commented-out 401 guard is not counted — and would be without the strip", async () => {
  const src = await readBuild();
  const bare = 'if (e && e.message === "unauthorized") return;';
  const anchor = "async function loadJobs(";
  const bad = subOnce(src, anchor, "  // " + bare + "\n  " + anchor);
  assert.deepEqual(
    measuredGuardShape(stripLineComments(bad)),
    measuredGuardShape(stripLineComments(src)),
    "the strip keeps a commented-out guard out of the count",
  );
  assert.notDeepEqual(
    readShape(measuredGuardShape(bad)),
    guardShape(ERROR_BAR_KINDS),
    "without the strip the same comment would move the count — this is why the strip is there",
  );
});

// The control above this one flips the registry, so it only shows guardShape
// has teeth. This flips the other side: downgrade showJob's one clearing guard
// to a bare one in the SOURCE — precisely the regression r_d1439c3a is there to
// stop — and leave the registry alone. The total still adds up; the shape
// does not. Mirror image of the registry-side control.
test("negative control: downgrading showJob's clearing guard to a bare one turns the shape check red", async () => {
  const clearing = 'if (e && e.message === "unauthorized") { el.innerHTML = ""; return; }';
  const bare = 'if (e && e.message === "unauthorized") return;';
  const bad = measuredGuardShape(stripLineComments(subOnce(await readBuild(), clearing, bare)));
  const want = guardShape(ERROR_BAR_KINDS);
  assert.equal(bad.readTotal, want.readTotal, "the total is unmoved");
  assert.notDeepEqual(readShape(bad), want, "the shape breakdown is not");
});

test("api() routes every non-ok response through httpErrorMessage, raw text to console only", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.match(html, /throw new Error\(httpErrorMessage\(res\.status, detail, path\)\)/);
  assert.doesNotMatch(
    html,
    /throw new Error\("HTTP " \+ res\.status/,
    "the raw concatenation of the server's detail is gone",
  );
  assert.match(html, /console\.error\("api failed", path, res\.status, detail\)/);

  // A 2xx whose body is not JSON gets a fixed string too. The await is
  // INSIDE the try and not `return res.json()`: the latter hands the caller
  // the promise and the rejection sails straight past this try — the one way
  // to write this change so that it looks applied and is not. (The parsed
  // value goes into a local because a session-generation check runs between
  // the parse and the return; what this line pins is where the await sits.)
  // The runtime judgement is in test/dom-tokens.test.mjs ("a create that gets
  // a non-JSON 200...").
  assert.match(html, /try \{ data = await res\.json\(\); \}/);
  assert.doesNotMatch(html, /return res\.status === 204 \? null : res\.json\(\)/);
  // Nothing of the response, and not even the status, is interpolated: this
  // text lands verbatim on all 16 e.message sinks.
  const thrown = /catch \{ throw new Error\("([^"]*)"\); \}/.exec(html);
  assert.ok(thrown, "the parse-failure throw is still a single literal");
  assert.doesNotMatch(thrown[1], /\$\{|" \+|\+ "/, `interpolated: ${thrown[1]}`);
});

/*
 * bl_1d13f29c（16 处 e.message 直接上屏可能回显明文凭证）—— 关单记录
 *
 * 范围（口径 = 下面三条 grep。本条自 bl_57e2793e-dbb 的 #schedules 切片起
 * 由两条变成三条：#schedules 的三颗行内写按钮从 alert 换成了行内提示条，
 * **总数仍是 16，形态变成 6 + 7 + 3**。那三处仍然把 api() 抛出的 message
 * 送上屏幕，只是换了一条路；把它们从口径里划掉等于留下三个无人论证的
 * sink，本记录就不再覆盖现状了）：
 *   grep -n 'alert(e.message)' scripts/build.mjs                  → 6 处
 *   grep -n 'textContent = "✗ " + e.message' scripts/build.mjs    → 7 处
 *   grep -n 'showScheduleOpError(' scripts/build.mjs              → 3 处调用
 *                                                （另有 1 处是函数定义）
 *   合计 16，与 src/render-jobs.mjs 顶部 redactCreds 的 docstring 逐字一致
 *   （书面依据直接引用该注释，不另写论证）。下面那条用例按三条口径逐一钉住。
 *
 *   新增那三处的安全论证与另外十三处同源，没有新面：读的仍是 api() 的同四种
 *   message（401 固定串 / httpErrorMessage / 2xx 非 JSON 固定串 / fetch 自己的
 *   TypeError），4xx 仍经 redactJobError 脱敏首行截断 200，5xx 仍是不插 detail
 *   的固定串，写入仍是 textContent、这条链路一个 innerHTML 写入点都没有。
 *
 * 结论：在 redactJobError 现有脱敏规则覆盖范围内等价闭合。
 *   这 16 处显示的 e.message 全部由 api() 产出，而 api() 的三条出口都已收口：
 *     · 401 抛固定串 "unauthorized"；
 *     · !ok 抛 httpErrorMessage(...)：5xx 完全不插 detail，4xx 过 redactJobError；
 *     · 2xx 非 JSON 自本轮起抛固定串（api() 里 res.json() 外面那层 try）。
 *
 * 三条前提，任一变化即重开此条：
 *   1. 那 16 处只读 e.message、不读第二来源。已核：6 处是 alert(e.message)，
 *      7 处是 out.textContent = "✗ " + e.message，3 处把异常对象整个交给
 *      showScheduleOpError(e, <闭表里的字面量>)、由 scheduleOpText 只读
 *      err.message，没有第二个取值点。三种形态各有一条断言。
 *   2. e.message 里带着 api() 的 path。**设计稿说「只有一处 path 不是常量」，
 *      实测不成立** —— 16 处里有 8 处的 path 是拼出来的。按 r_161bb0ab 这张表
 *      的定位口径已从行号改为 data-* 属性名：行号每轮都漂，属性名不漂。
 *        /api/jobs/<id>/retry                   data-job
 *        /api/schedules/<id>/run                data-run      ← 本轮三处之一
 *        /api/schedules/<id>                    data-del      ← 本轮三处之一
 *        /api/tokens/<id>                       data-revoke
 *        /api/rulesets/<id>                     data-del-rs
 *        /api/rulesets/<id>/fork                data-fork-rs
 *        /api/users/<id>/role                   data-role-for
 *        /api/attest/policy?project=<proj>      row.dataset.proj（encodeURIComponent）
 *      （data-toggle 的 PUT /api/schedules/<id> 同样是拼的，与 data-del 同一条
 *      路径形状；它本轮也改成了行内提示条。）
 *      插进去的全是**页面自己刚渲染出来的服务端行标识**（任务 / 排期 / 令牌行 /
 *      规则集 / 用户 / 项目名），不是凭证——令牌那条拼的是 tok_ 行 id，不是
 *      令牌明文。前提因此改写为：这些 data-* 属性里只能是行标识；哪天有谁把
 *      凭证写进某个 data-* 并用它拼 path，这一条就得重开。
 *   3. 4xx 分支依赖 redactJobError 的规则覆盖面。短串、带点的 JWT、邮箱、
 *      百分号编码仍有缺口，这是已知残留、不是已闭合，见 bl_3f50dd6e-6d0。
 *      按 s_abfd696d，该正则与服务端 git-safety.ts 的 redactCreds 字面量同源，
 *      前端不得单方面扩充。
 *
 * 下面那条 fetch( 唯一性断言的局限（开发的保留意见，原样记录）：
 *   它只挡「页面里新开一条 fetch」。挡不住在 api() 的 try 里写 res.text()、
 *   挡不住 new Error(detail) 把服务端原文塞回 message，也挡不住
 *   globalThis.fetch。不得据此声称闸门被永久守住。
 *
 * 状态变更不由本流水线落槌：本轮只产出本记录与下面的锁定断言，是否正式关闭
 * 交监督员 / 人。
 */
test("the page opens exactly one fetch(), so api() is the only HTTP gate", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  const n = html.split("fetch(").length - 1;
  assert.equal(n, 1, `dist/index.html 里 fetch( 应恰好 1 处(api() 内),实际 ${n} 处`);
});

test("the 16 e.message sinks still read e.message and nothing else", async () => {
  // The count, not the line numbers: this is the premise the close-out record
  // above rests on, and it is the half that can be mechanically re-checked.
  //
  // Full-line comments are stripped first (r_9d038a56): the file's own prose
  // names these three shapes, and the count must move when the CODE moves,
  // not when somebody rewords a note about it.
  const raw = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const src = raw.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  // 6 + 7 + 3 = 16. The total did not move: #schedules' three inline write
  // buttons went from `alert(e.message)` to an inline notice built by
  // scheduleOpText, which reads err.message and puts it on screen just the
  // same. Striking them off this tally would leave three sinks nobody argues
  // about, and the close-out record above would stop covering the page.
  assert.equal(src.split("alert(e.message)").length - 1, 6);
  assert.equal(src.split('textContent = "✗ " + e.message').length - 1, 7);
  // The third shape, as a LIST and not just a count: the op each call site
  // passes is pinned too, in source order. All four are keys of
  // scheduleOpText's closed table, and the ternary's two branches are both
  // literals — nothing here is composed at the call site (r_a5edc6ee).
  // The lookbehind drops the definition line, which this regex would
  // otherwise report as a fourth "call site" passing (err, op).
  assert.deepEqual(
    [...src.matchAll(/(?<!function )showScheduleOpError\(([^)]*)\)/g)].map((m) => m[1]),
    ['e, "run"', 'e, turningOn ? "enable" : "disable"', 'e, "del"'],
  );
  assert.equal(src.split("function showScheduleOpError(err, op)").length - 1, 1,
    "defined exactly once, and the list above is of callers only");
  // And the companion that clears the notice at the start of each operation:
  // 3 call sites + 1 definition. Counting the definition in rather than
  // excluding it keeps the regex a plain string search — if somebody deletes
  // the function this goes to 3 and the test still goes red.
  assert.equal(src.split("clearScheduleOpError()").length - 1, 4,
    "3 call sites + 1 definition");
  // No sink reads a second property off the exception (e.stack, e.cause, …).
  assert.deepEqual(
    [...src.matchAll(/alert\(e\.(\w+)/g)].map((m) => m[1]).filter((k) => k !== "message"),
    [],
  );
  assert.deepEqual(
    [...src.matchAll(/textContent = "✗ " \+ e\.(\w+)/g)].map((m) => m[1]).filter((k) => k !== "message"),
    [],
  );
  // scheduleOpText's own 4xx branch reads err.message and nothing else; that
  // is asserted where the function lives (render-jobs.test.mjs). Here the
  // third sink's shape is pinned at the CALL SITE: the exception object is
  // handed over whole and nothing is picked off it first.
  assert.deepEqual(
    [...src.matchAll(/showScheduleOpError\(e\.(\w+)/g)].map((m) => m[1]),
    [],
  );
});

test("the three #schedules write buttons guard on 401 BEFORE they say anything", async () => {
  // Order matters and a count cannot see it: a guard written after the notice
  // leaves the English "unauthorized" on screen for the instant before the
  // return, and in the [data-toggle] / [data-del] cases never removes it.
  //
  // The file is sliced on the three selectors. Each end anchor is asserted
  // found: a missed anchor would silently slice to EOF, and every segment
  // would then contain every guard (c_e0a89c8f).
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const guard = 'if (e && e.message === "unauthorized") return;';
  const marks = [
    ["'#schedules [data-run]'", "'#schedules [data-toggle]'"],
    ["'#schedules [data-toggle]'", "'#schedules [data-del]'"],
    ["'#schedules [data-del]'", "'#schedules [data-view-id]'"],
  ];
  for (const [from, to] of marks) {
    const i = src.indexOf(from);
    assert.ok(i >= 0, `${from} still exists`);
    const j = src.indexOf(to, i);
    assert.ok(j > i, `${to} must be found — a miss silently slices to EOF`);
    const seg = src.slice(i, j);
    const g = seg.indexOf(guard);
    const n = seg.indexOf("showScheduleOpError(");
    assert.ok(g >= 0, `${from}: the 401 guard is gone`);
    assert.ok(n >= 0, `${from}: the inline notice is gone`);
    assert.ok(g < n, `${from}: the 401 guard must come before the notice`);
  }
  // [data-run] additionally rolls the button back, and that comes before the
  // guard: whichever way the request failed, the button must not be left
  // disabled on 「运行中…」. The guard's only job is deciding whether to speak.
  const i = src.indexOf("'#schedules [data-run]'");
  const j = src.indexOf("'#schedules [data-toggle]'", i);
  const runSeg = src.slice(i, j);
  const rollback = 'b.disabled = false; b.textContent = "立即运行";';
  assert.ok(runSeg.indexOf(rollback) >= 0, "the button-state rollback is gone");
  assert.ok(
    runSeg.indexOf(rollback) < runSeg.indexOf(guard),
    "the rollback has to run on the 401 path too",
  );
});

test("the write notice lives OUTSIDE #schedules, exactly once, and is only ever textContent", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  // Exactly one. This is the premise clearScheduleOpError / showScheduleOpError
  // rest on when they call getElementById without a null check: the node is
  // part of the static skeleton, not the output of any render.
  // Comment lines stripped first (r_9d038a56): the inline script's own notes
  // talk about this node, and a note that quotes the id would make the count
  // measure the prose instead of the page (c_e0a89c8f).
  const page = html.split("\n").filter((l) => !l.trim().startsWith("//")).join("\n");
  assert.equal(page.split('id="schedule-op-error"').length - 1, 1);
  // BEFORE <section id="schedules">, and therefore outside it. Inside, every
  // 5s poll would wipe it: renderSchedules assigns #schedules.innerHTML
  // unconditionally, which no "don't rebuild it" guard can survive. The
  // runtime proof is in dom-schedule-ops.test.mjs; this is the structural
  // half, and it is the one that would go red first if somebody moved the
  // node into the section.
  const notice = page.indexOf('id="schedule-op-error"');
  const section = page.indexOf('<section id="schedules">');
  assert.ok(notice >= 0 && section > notice, "the notice must sit before #schedules");
  // No innerHTML write anywhere on this path. The notice carries the server's
  // own 4xx wording on one branch, so this is the whole injection story for
  // the new channel: there is nothing to inject into.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.deepEqual(
    [...src.matchAll(/getElementById\("schedule-op-error"\)\.(\w+)/g)].map((m) => m[1]),
    ["textContent", "textContent"],
  );
});

test("the jobs backoff ladder is computed by the tested pure function", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.match(html, /const wait = jobsBackoffMs\(jobsFailStreak\)/);
  assert.match(html, /jobsSkipUntil = wait \? Date\.now\(\) \+ wait : 0/);
  assert.doesNotMatch(
    html,
    /jobsFailStreak >= 3 \? Date\.now\(\) \+ 60000/,
    "the untestable nested ternary is gone",
  );
});

// ---------------------------------------------------------------------------
// authRetryable and jobsErrorText classify on the same three message shapes.
// They are two functions on purpose — one decides an IDENTITY action, the
// other produces wording — which means the shared part can drift.
//
// This is the SOURCE half of that guard: the three regexes are literally the
// same three. The behavioural half lives in render-jobs.test.mjs and feeds
// one list of messages to both; it catches a regex that changed MEANING, this
// one catches a regex that changed in one body and not the other even where
// no message in that list happens to tell the difference.
//
// Full-line comments are stripped first (r_9d038a56): both bodies name these
// regexes in prose, and a reworded comment must not move this count.
// ---------------------------------------------------------------------------

test("authRetryable classifies on the same three regexes as jobsErrorText", async () => {
  const src = await readFile(resolve(root, "src/render-jobs.mjs"), "utf8");
  const body = (name) => {
    const start = src.indexOf(`function ${name}(`);
    assert.ok(start >= 0, `${name} is defined`);
    // To the next top-level `}` at column 0 — every function in this file is
    // written at the top level, so that is its closing brace.
    const end = src.indexOf("\n}\n", start);
    assert.ok(end > start, `${name} has a top-level close`);
    return src
      .slice(start, end)
      .split("\n")
      .filter((l) => !l.trim().startsWith("//"))
      .join("\n");
  };
  const tests = (text) => [...text.matchAll(/if \((\/[^\n]*?\/)\.test\(msg\)\)/g)].map((m) => m[1]);

  const inRetryable = tests(body("authRetryable"));
  const inWording = tests(body("jobsErrorText"));
  // Stated rather than assumed: a slice that came back empty would make the
  // comparison below pass by saying nothing.
  assert.equal(inRetryable.length, 3, `authRetryable: ${inRetryable.join(" ")}`);
  assert.equal(inWording.length, 3, `jobsErrorText: ${inWording.join(" ")}`);
  assert.deepEqual([...inRetryable].sort(), [...inWording].sort());
  // Every one of them anchored. An unanchored regex would let a server that
  // echoes one of these shapes back inside its own 4xx detail relabel its
  // refusal as a transport glitch and earn three more requests.
  for (const re of inRetryable) assert.ok(re.startsWith("/^"), `not anchored: ${re}`);
});

// ---------------------------------------------------------------------------
// How the two boot texts are written. They are the only thing in <main> while
// identity is unknown, and the failure they report on is an exception whose
// message carries the endpoint path (httpErrorMessage appends it) and, for a
// 4xx, the server's own words. Neither may reach the page.
//
// A source assertion, because no runtime input distinguishes "a fixed Chinese
// sentence" from "a fixed Chinese sentence that WOULD have interpolated
// something if the error had carried it". The runtime half — the right text in
// the right state — is dom-boot.test.mjs.
// ---------------------------------------------------------------------------

test("the boot texts are fixed strings written as textContent", async () => {
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("      async function init() {");
  assert.ok(i >= 0, "init() still exists");
  const end = src.indexOf("\n      }\n", i);
  assert.ok(end > i, "init() is still closed at its own indent");
  // Whole-line comments dropped (r_9d038a56): the body's own comments name
  // these identifiers in prose, and a reworded comment must not move a count.
  const body = src
    .slice(i, end)
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

  // Four writes, all of a plain double-quoted literal to .textContent: the
  // retrying notice, clearing it, and the two endings #boot-fail can have —
  // retries exhausted with the session kept, and a session replaced while the
  // attempt was in flight. A template literal, a concatenation or an
  // innerHTML would match none of these patterns and drop the count.
  const direct = [...body.matchAll(/getElementById\("boot-fail"\)[\s\S]{0,40}?\.textContent\s*=\s*\n?\s*("[^"]*")/g)];
  const viaLocal = [...body.matchAll(/\bboot\.(\w+)\s*=\s*("[^"]*")/g)];
  assert.equal(direct.length, 2, "two writes to #boot-fail, each of a literal");
  assert.equal(viaLocal.length, 2, "two writes through the #boot-status handle");
  for (const m of viaLocal) assert.equal(m[1], "textContent", "the handle writes textContent");

  // Neither id is addressed anywhere else in the file.
  assert.equal(src.split('getElementById("boot-status")').length - 1, 1);
  assert.equal(src.split('getElementById("boot-fail")').length - 1, 2);
  assert.equal(body.split("innerHTML").length - 1, 0, "init writes no HTML");

  // init() never reads the exception's own words: authRetryable takes the
  // whole error and answers a boolean, and nothing here unwraps it.
  assert.equal(body.split(".message").length - 1, 0, "the exception's text stays out of init");
  assert.equal(body.split("authRetryable(e)").length - 1, 1, "classification has one call site");

  // And the sentences are the fixed ones.
  assert.ok(body.includes('"正在连接服务,重试中…"'), "the retrying notice");
  assert.ok(body.includes('"连接服务失败,请稍后重试(登录状态仍然保留)"'), "the exhausted notice");
  assert.ok(body.includes('"登录状态已变化,请刷新页面后继续"'), "the replaced-session notice");
});

// ---------------------------------------------------------------------------
// 问题列表的严重度标记。两条路径(showJob / showScanDetail)本来各自拼一段
// `[critical]` 这样的英文方括号标记,现在都走 sevBadge。这里只是第三道:真正的
// 判定在 test/dom-job-detail.test.mjs 与 test/dom-scan-detail.test.mjs 的运行时
// 用例上,源码计数拦不住「调了 sevBadge 但 sevBadge 自己坏了」。
// ---------------------------------------------------------------------------

test("问题列表的严重度标记走 sevBadge,不再自己拼英文方括号", async () => {
  const src = stripLineComments(await readBuild());

  // 否定半边。String.raw 是必需的:needle 里有 ${,普通模板串会去插值。
  const oldForm = String.raw`[\${esc(f.severity)}]`;
  assert.equal(src.split(oldForm).length - 1, 0, `英文方括号形态应当一处不剩:${oldForm}`);
  // 连 class 那半也一起没了 —— 两个插值点都由 sevBadge 代劳。
  assert.equal(src.split("esc(f.severity)").length - 1, 0, "esc(f.severity) 应当一处不剩");

  // 正向互校。只写否定断言的话,needle 写错一个字符就是一条恒绿的假断言 ——
  // String.raw 用错是这类断言最常见的静默失效方式。
  // 三处:showJob 一处、showScanDetail 一处、renderUsage 的 runs 表一处。
  // 这是源码计数,证明不了「浏览器里这一行真跑过」—— 那一层的判定在 DOM 用例
  // 上,其中包括 test/dom-usage.test.mjs 里「运行明细:明细表的严重度列逐行渲染
  // 成中文徽章」那条,它读的正是 renderUsage 这一处渲染出来的单元格。
  assert.equal(src.split("sevBadge(f.severity)").length - 1, 3, "sevBadge(f.severity) 恰好三处");
});

// build.mjs 的页面脚本里,${inlineRenderFns} 注入的那一批函数与 build.mjs 自己
// 写的函数声明**同处一个顶层作用域**。页面上那段是普通 <script> 不是 module,
// 在浏览器里就是 sloppy 模式:顶层重复的 function 声明合法,排在后面的那一份
// 静默胜出。实测(在 HEAD 的临时副本里重加一份旧版定义):写在 ${inlineRenderFns}
// 之后时胜出的是 build.mjs 自带的那份,test/render-jobs.test.mjs 的全部 sevBadge
// 单测于是测的是一个浏览器根本不跑的函数;写在它之前则注入版仍然胜出,页面上
// 一点症状都没有,而源码里那份重复定义照样在。
//
// 别的用例并不是一条都拦不住。本文件那条「the embedded app script is
// syntactically valid JS」会红,报的是 SyntaxError: Identifier 'sevBadge' has
// already been declared —— 它拦得住,靠的是**检查口径比运行口径严**:它把抠出来
// 的脚本写成 .mjs 再 node --check,按 ES 模块也就是严格模式 parse,而严格模式下
// 顶层重复的 function 声明是语法错误。实测同一段源码存成 .js 时 node --check 退
// 出码是 0。哪天那个临时文件名改成 .js,这道拦截就无声没了。影子实现真的胜出时
// test/dom-scan-detail.test.mjs 那边也有用例会红,其中包括 control MS5 与 MS6。
//
// 这道守护仍然单列一条:为的是让首报直接说出「build.mjs 又自带了一份定义」,
// 而不是让人从一条语法错误、或几条讲的是别的事情的用例倒推回来。
test("sevBadge 只有 render-jobs.mjs 一份定义,build.mjs 不再自带", async () => {
  const src = stripLineComments(await readBuild());
  assert.equal(src.split("function sevBadge(").length - 1, 0, "build.mjs 里又出现了一份定义");
});

test("negative control: build.mjs 里重新冒出一份定义时,上一条翻红", async () => {
  const bad = stripLineComments(await readBuild()) + "\n      function sevBadge(sev) { return sev; }\n";
  assert.equal(bad.split("function sevBadge(").length - 1, 1, "对照没造出重复定义,它什么也证明不了");
});

test("SEV_LABEL 的键与服务端的严重度词表同进同退", async () => {
  // 闭表本轮随 sevBadge 一起搬进了 src/render-jobs.mjs(它在那里写在 sevBadge
  // 的函数体内),所以这里读的是那个文件,不再是 scripts/build.mjs。
  const src = stripLineComments(await readFile(resolve(root, "src/render-jobs.mjs"), "utf8"));
  // 测试侧**手写**一份,不从被测代码算(r_a145da0e)。这四个值的权威定义在
  // packages/server/src/api/rest-api.ts 里那个
  //   const SEVERITIES: readonly Severity[] = [...]
  // —— 点名是它,不是 config.ts 里那份(顺序不同),也不是 prompt.ts 开头那个
  // Set。仓里还有别的地方各自写死了这四个值,所以写「与服务端对齐」等于没写。
  //
  // 只读 web 侧,不跨包真去读 rest-api.ts:一条 web 包的单测去解析另一个包的
  // TypeScript,服务端挪个文件它就红,而且红得像 web 坏了。
  const EXPECT = ["critical", "major", "minor", "info"];

  const m = /const SEV_LABEL = \{([^}]*)\};/.exec(src);
  assert.ok(m, "SEV_LABEL 的定义还在");
  const keys = [...m[1].matchAll(/([A-Za-z_$][\w$]*)\s*:/g)].map((x) => x[1]);
  assert.deepEqual(keys.slice().sort(), EXPECT.slice().sort(), "SEV_LABEL 的键集合");
});
