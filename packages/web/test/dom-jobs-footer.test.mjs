/**
 * 任务表下方那句「最多显示最近 50 条」的运行时判定。
 *
 * 单测(render-jobs.test.mjs)只能说「jobsTableHtml 返回的字符串里有这一段」。
 * 屏幕上的两件事它说不了:这一段解析出来是什么标签、挂在哪个父节点下,以及它
 * 有没有被 wrapTables 卷进 .table-wrap 那个横向滚动容器 —— 后者决定窄屏上横向
 * 滚表格时这句话还在不在视野里。所以这两件事判在真浏览器里。
 *
 * 为什么单开一个文件而不是挂进 dom.test.mjs 的 MAIN_PROBE:MAIN_PROBE 的 J2 已
 * 经用 /__probe/stage?s=2 切 skill token,本文件要用 stage 2 喂空 jobs 列表,两
 * 件事会在同一个 stage 号上打架;而且页面 5 秒一次的 refresh() 在虚拟时钟下会
 * 真的跑,stage 一翻就可能把 J1/J3/J4/J5 依赖的表格刷空。
 *
 * 另外三条是常驻阴性对照,各一次 Chrome,每条只做一种编辑(r_042eb5ca)。
 *
 * 需要真浏览器;没有 Chrome 时的门禁见 test/dom-harness.mjs。
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, runProbe } from "./dom-harness.mjs";
import { JOBS_FOOTER_PROBE } from "./dom-probes.mjs";

// 两行,都很无聊:本文件判的是表脚,别的 payload 只会让失败指错地方。
const JOBS = [
  {
    id: "job_f1",
    pullRequestId: null,
    engine: "mock",
    status: "succeeded",
    attempts: 1,
    progress: 100,
    logs: [],
    createdAt: "2026-01-01T11:57:00.000Z",
    pullRequest: { number: 11, title: "plain one", url: "https://example.invalid/pr/11" },
    findingsCount: 2,
    error: null,
  },
  {
    id: "job_f2",
    pullRequestId: null,
    engine: "mock",
    status: "pending",
    attempts: 0,
    progress: 0,
    logs: [],
    createdAt: "2026-01-01T11:56:00.000Z",
    pullRequest: { number: 12, title: "plain two", url: "https://example.invalid/pr/12" },
    findingsCount: 0,
    error: null,
  },
];

// stage 1 给两行,stage 2 起给空列表。探针在 f2 里自己把 stage 推到 2
// (r_a8a24674:阶段由探针显式驱动,不按请求次数推进)。
const ROUTES = { "/api/jobs": (_req, state) => (state.stage >= 2 ? [] : JOBS) };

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
    probe: JOBS_FOOTER_PROBE,
    cfg: {},
    routes: ROUTES,
    hash: "#rp_session=TOKA",
    // 一次 boot 两个阶段,外加页面自己 5 秒一次的轮询。默认 8000 是按一次渲染
    // 定的,不够走完第二阶段。
    budget: 16000,
  });
}

let mainRun = null;
const getMainRun = (chrome) => (mainRun ??= runScenario(chrome, "jobs_footer", null));

/** done + stub 没漏路由 + 这一段没在浏览器里抛。每条用例都以它开头。 */
function stageOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "页面问了 stub 答不上来的路由");
  const s = r.result[key];
  assert.equal(s.error, undefined, `${key} 在浏览器里抛了: ${s.error}`);
  assert.equal(s.found, true, `${key} 没报告`);
  return s;
}

test("the footer is a sibling of the table, outside the scroll wrapper", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const f1 = stageOf(await getMainRun(gate.chrome), "f1");

  assert.equal(f1.rows, 2, "前提:表格真的渲染出来了");
  assert.equal(f1.hits, 1, "「最多显示最近 50 条」上屏了,且只有一处");
  assert.equal(f1.tag, "P");
  assert.equal(f1.cls, "muted");
  assert.equal(f1.parentIsHost, true, "它是 #jobs 的直接子节点");
  assert.equal(f1.inWrap, false, "不在 wrapTables 包出来的横向滚动容器里");
  assert.equal(f1.afterTable, true, "在表格之后");
});

test("an empty list says 暂无评审任务 and never mentions a row cap", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const f2 = stageOf(await getMainRun(gate.chrome), "f2");

  assert.equal(f2.table, false, "前提:空列表不渲染表格");
  assert.equal(f2.hasEmptyLine, true, "「暂无评审任务。」照旧要说");
  assert.equal(f2.mentionsLimit, false, "屏幕上没有表格时,不提条数上限");
});

// ---------------------------------------------------------------------------
// 常驻阴性对照。三条都是单编辑,断言写成「变异后那个值是多少」的正向等式,而不
// 是「某条会失败」。
//
// NC-1 与 NC-3 守的是本轮新增的用户可见行为本身(这句话出现在该出现的地方、不
// 出现在不该出现的地方),属于 r_53f00ac8(B)(1) 点名必须常驻的一类。NC-4 守的是
// 本轮选定的 DOM 形态:换回 <tfoot><td> 会让末行丢一条分隔线、表脚下面反而多一
// 条(页面有 td 的 border-bottom,而让末行不画线的那条规则只管 tbody tr:last-
// child),那是一条看得见的退化。
//
// 本轮另有两条变异**不做**,因为在本形态下是 no-op(r_91be44ee),在此写明免得
// 后人以为漏了:
//   (a) 把表脚的 limit > 0 三元改成无条件渲染,期待空态判定变红 —— 空列表走
//       if (!list.length) 的早返回,根本到不了那个三元,空态输出逐字节不变。它
//       的替身就是下面的 NC-3。
//   (b) 把 escHtml(limit) 换成 limit —— limit 到这里已被收窄成正整数,两种写法
//       输出逐字节相同。这条命题(这处插值带不进 HTML 元字符)的判别力由
//       render-jobs.test.mjs 的「a limit that is not a positive integer renders
//       no footer at all」承担:真正起作用的门是收窄,不是转义。
// ---------------------------------------------------------------------------

test("negative control: dropping the footer takes it off the screen", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "jf_nc1", {
    file: (tree) => tree.renderJobs,
    needle: '(limit > 0 ? \'<p class="muted">最多显示最近 \' + escHtml(limit) + " 条</p>" : "")',
    replacement: '("")',
  });
  const f1 = stageOf(r, "f1");
  assert.equal(f1.rows, 2, "前提:表格照样渲染,变的只是表脚");
  assert.equal(f1.hits, 0, "删掉表脚后屏幕上就没有这句话了");
});

test("negative control: a footer on the empty branch shows up in the empty state", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "jf_nc3", {
    file: (tree) => tree.renderJobs,
    needle: '      "</p>"',
    replacement:
      '      "</p>" + \'<p class="muted">最多显示最近 \' + escHtml(limit) + " 条</p>"',
  });
  const f2 = stageOf(r, "f2");
  assert.equal(f2.hasEmptyLine, true, "前提:空态那句话还在,所以红的不是它");
  assert.equal(f2.mentionsLimit, true, "把表脚接进空分支后,空态就会提条数上限");
});

test("negative control: a tfoot footer lands inside the table", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runScenario(gate.chrome, "jf_nc4", {
    file: (tree) => tree.renderJobs,
    needle:
      '    "<tbody>" + rows + "</tbody></table>" +\n' +
      '    (limit > 0 ? \'<p class="muted">最多显示最近 \' + escHtml(limit) + " 条</p>" : "")',
    replacement:
      '    "<tbody>" + rows + "</tbody>" +\n' +
      '    (limit > 0 ? \'<tfoot><tr><td colspan="7" class="muted">最多显示最近 \' + escHtml(limit) + " 条</td></tr></tfoot>" : "") +\n' +
      '    "</table>"',
  });
  const f1 = stageOf(r, "f1");
  assert.equal(f1.rows, 2, "前提:表格照样渲染");
  assert.equal(f1.hits, 1, "这句话还在屏幕上,变的只是它落在哪里");
  // 这一条是判定:同一句话换成 tfoot 就跑进了表格里面。
  assert.equal(f1.tag, "TD");
  // inWrap / afterTable 说的是同一件事的两面(「它不在表格里面」),做不出只翻转
  // 其中一条的单编辑;它们由本条对照作为一组被证伪,不是各自单独被证伪
  // (r_5032e706 的出口)。
  assert.equal(f1.inWrap, true, "跑进 table 就等于跑进了 .table-wrap");
  assert.equal(f1.parentIsHost, false, "也不再是 #jobs 的直接子节点");
});
