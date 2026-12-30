/**
 * #schedules 三颗行内写按钮失败时的运行时判定 —— 真浏览器,真点击。
 *
 * 改的是什么:「立即运行」/「启用」「停用」/「删除」失败时原本各弹一个
 * 原生 alert(e.message) —— 模态打断操作,一句英文,不说是哪一次点击失败的,
 * 复制不了也重试不了。现在写进 #schedules 上面那条常驻的中文提示条。
 *
 * 为什么判定必须在这里而不是源码断言:
 *   · 「没弹过 alert」只有真浏览器数得出来;
 *   · 「每 5 秒一拍的轮询抹不掉提示」是这一轮的结构性决定(提示节点放在
 *     #schedules **外面**),而源码断言只看得见节点写在哪一行,看不见两拍
 *     轮询之后它还在不在;
 *   · 401 时「什么都不说」与「说了但被登录门盖住」在源码里长得一样。
 *
 * ⚠️ 原生对话框会让无头 Chrome 挂死,不是让用例变红(t_ee0f1c3c)。alert 与
 * confirm 的 stub 装在 SCHEDULE_OPS_PREAMBLE 里,排在页面自己的内联脚本之前。
 * 这个文件跑到一半不动、最后超时的话,第一反应不该是「环境跑不了」,先查
 * preamble 还在不在 —— 尤其是 W1 那条把写法换回 alert 的对照。
 *
 * 不覆盖什么:删除按钮的确认框本轮不在改动范围内,confirm 被 stub 成恒 true,
 * 所以「用户按了取消」这条路径这里一条都没验(s_76358bb0)。
 */
import test, { after } from "node:test";
import { strict as assert } from "node:assert";
import { readFile } from "node:fs/promises";

import { buildTree, domGate, makeTree, mutate, rawResponse, runProbe } from "./dom-harness.mjs";
import { SCHEDULE_OPS_PREAMBLE, SCHEDULE_OPS_PROBE } from "./dom-probes.mjs";

// 十个字符,放在响应体第 0 字节:V8 的 SyntaxError 只引用它解析失败的前十个
// 字符,放得再靠后就算真漏了也测不出来。
const C500 = "CANARY500X";

const sched = (id, name, enabled) => ({
  id, name, repoFullName: "acme/probe", branches: ["main"],
  timeOfDay: "03:00", timezone: "UTC", delivery: { type: "none" },
  enabled, running: false,
});
// enabled: true ⇒ 按钮写着「停用」⇒ turningOn 为 false ⇒ 文案走 disable 这一支。
const ONE = [sched("sch_fake_1", "probe-sched", true)];
const MANY = [
  sched("sch_fake_1", "probe-a", true),
  sched("sch_fake_2", "probe-b", false),
  Object.assign(sched("sch_fake_3", "probe-c", true), { running: true }),
];

const RUN_503 = "定时扫描立即运行失败:服务暂时不可用";
const DISABLE_503 = "定时扫描停用失败:服务暂时不可用";
const DEL_503 = "定时扫描删除失败:服务暂时不可用";

/**
 * 一个 key 同时兜住 GET 列表与三种写方法(runProbe 按前缀匹配),按 req.method
 * 分流。**列表永远健康**,失败只加在写操作上 —— 这样「表格还在、三颗按钮还
 * 能按」在每个 stage 都是前提而不是运气。
 *
 * stage 号是 stub 选择器不是顺序:服务端记住最后被告知的那个,顺序由探针显式
 * 驱动(r_a8a24674)。
 */
function scheduleOpRoutes() {
  return {
    "/api/schedules": (req, state) => {
      if (req.method === "GET") {
        if (state.stage === 10) return [];          // 健康的空列表
        if (state.stage === 11) return MANY;        // 健康的多行
        return ONE;
      }
      switch (state.stage) {
        // 503 是这条路径最像真的那种失败。
        case 1: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 2: return rawResponse(401, "application/json", '{"error":"nope"}');
        default: return {};                          // 成功
      }
    },
  };
}

const trees = [];
after(async () => {
  for (const tr of trees) await tr.cleanup().catch(() => {});
});

async function runOps(chrome, tag, mutation) {
  const tree = await makeTree(tag);
  trees.push(tree);
  if (mutation) await mutate(mutation.file(tree), mutation.needle, mutation.replacement);
  const html = await readFile(await buildTree(tree), "utf8");
  return runProbe({
    chrome,
    html,
    probe: SCHEDULE_OPS_PROBE,
    preamble: SCHEDULE_OPS_PREAMBLE,
    routes: scheduleOpRoutes(),
    hash: "#rp_session=TOKA",
    // 页面时间,不是墙钟:s3 要让真实的 5 秒 setInterval 跑满两拍,还要留出
    // 启动、四个 stage 和 401 那一段。Chrome 的虚拟时钟把这些压到一秒上下。
    budget: 60000,
  });
}

let mainRun = null;
const getRun = (chrome) => (mainRun ??= runOps(chrome, "schedops", null));

/** done + 没有漏配的路由 + 这一段自己没抛。每条用例都从它开头。 */
function stageOf(r, key) {
  assert.equal(r.done, true, `probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], "the page asked for a route the stub server does not serve");
  assert.equal(r.result.booted, true, "the page never finished booting");
  assert.equal(r.result.ready, true, `the three write buttons never rendered: ${r.result.ready}`);
  const s = r.result[key];
  assert.equal(s.error, undefined, `${key} threw in the browser: ${s.error}`);
  assert.equal(s.found, true, `${key} did not report`);
  return s;
}

// ---------------------------------------------------------------------------
// 判定。
// ---------------------------------------------------------------------------

test("V1: 非 401 的写失败走行内中文提示,一次 alert 都没弹", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  // 这一轮唯一的用户可见行为改变。alertTexts 一并带上,红的时候不用再跑一遍
  // 才知道弹的是什么。
  assert.equal(s.ops.alerts, 0, `原生 alert 仍然在弹:${JSON.stringify(s.ops.alertTexts)}`);

  // 三条文案逐字。期望值写在这一侧的字面量里,不拿 scheduleOpText 去算
  // (r_a145da0e)。
  assert.equal(s.runText, RUN_503);
  // 前提先说出来:fixture 的 enabled 是 true,所以按钮写着「停用」,
  // turningOn 为 false,文案该走 disable 这一支。前提不成立的话下面那条断言
  // 就不是在验它自己以为在验的东西。
  assert.equal(s.toggleEnabledAttr, "true", "前提:这一行是启用着的");
  assert.equal(s.toggleLabel, "停用", "前提:按钮写的是「停用」");
  assert.equal(s.toggleText, DISABLE_503, "用户按的是「停用」,提示就得说停用");
  assert.equal(s.delText, DEL_503);

  // 删除那次确实过了确认框,不是绕过去的。
  assert.equal(s.ops.confirms, 1, "删除没有经过确认框");

  // 503 响应体是服务端未分类异常的原文,可能带连接串口令、内网主机名。
  assert.ok(!s.view.includes(C500), "503 响应体漏进了可见文字");
});

test("V1b: 下一次操作开始时,上一条提示先被清掉", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  // 提示条在 #schedules 外面,轮询永远不会替它收走 —— 所以「什么时候消失」
  // 必须由写操作自己负责。两次读都发生在 onclick 返回的 promise 还没 settle
  // 之前,所以读到的是清提示那一句同步执行完的结果,不是碰巧。
  assert.equal(s.barBefore1, "", "第一次点之前本来就该是空的");
  assert.equal(s.barBefore2, "", "第二次操作没有清掉第一次的失败提示");
  assert.equal(s.barBefore3, "", "第三次操作没有清掉第二次的失败提示");
});

test("V4: 立即运行失败后,按钮回到可点的「立即运行」", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s1");

  // 本轮必须保留的既有行为:无论哪种失败,按钮都不能停在 disabled 的
  // 「运行中…」上。
  assert.equal(s.runDisabled, false, "按钮卡在 disabled 上了");
  assert.equal(s.runLabel, "立即运行");
});

test("V3: 两拍 5 秒轮询之后,提示还在,而且是同一个节点", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3");

  // 这一条守的是本轮的结构性决定:提示节点在 #schedules **外面**。
  // 放在里面的话,renderSchedules 对 #schedules.innerHTML 的无条件整块重写
  // 每 5 秒就会把它抹一次,而「已经有了就别重建」那种判断拦不住整块覆盖。
  assert.ok(s.pollsSeen >= 2, `轮询没跑满两拍:${s.pollsSeen}`);
  assert.equal(s.textAfter, s.textBefore, "轮询把提示文案改掉了");
  assert.equal(s.textAfter, DEL_503, "前提:进这一段时屏幕上挂着的是删除失败那条");
  // 「没被抹掉」与「没被重建」是两件事,两读分开:渲染出来的字节两种情形下
  // 一模一样,快照比不出来(照 dom-schedules.test.mjs 的 retryMark 范式)。
  assert.equal(s.sameNode, true, "提示条被换成了另一个节点");
  assert.equal(s.mark, "m1", "节点身上探针写的标记没了 —— 它被重建过");
  // 轮询真的跑过,不是卡住了:没有这两条,上面三条在一个什么都没发生的页面
  // 上同样全绿。
  assert.equal(s.tableBack, true, "表格没有重新渲染出来,轮询其实没跑");
  assert.equal(s.runBack, true, "表格回来了但写按钮没有");
});

test("V2: 401 时不弹框、不写英文串,话由登录门去说", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s2");

  // 401 真的发生过,不是请求根本没发出去。
  assert.equal(s.gateOpen, true, "登录门没升起来 —— 这一段压根没打到 401");
  assert.equal(s.btnsAlive, true, "前提:三颗按钮都还在,三处守卫才都被驱动到了");

  assert.equal(s.alertsDelta, 0, `401 弹框了:${JSON.stringify(s.ops.alertTexts)}`);
  // 守卫真正的守护,三处各一条:401 时这条提示条**一个字都不写**。
  assert.equal(s.afterRun, "", "立即运行的 401 写了提示");
  assert.equal(s.afterToggle, "", "停用的 401 写了提示");
  assert.equal(s.afterDel, "", "删除的 401 写了提示");
  // 下面这一条**不验证守卫在不在**,写明免得后人把它当成守卫的守护
  // (s_76358bb0)。实测:把 [data-del] 那处守卫删掉,屏幕上出现的是
  // 「定时扫描删除失败:网络连接失败」—— scheduleOpText 的 else 分支,一个字
  // 都不带 unauthorized。所以这条断言在当前代码下恒真,分辨不出守卫有没有。
  // (它恰恰说明守卫更该留着:没有它,用户看到的不只是多一条废话,而是一个
  // 说错了原因的句子 —— 会话过期被说成网络不通。)
  // 它锁住的是另一件事:api() 抛的那个固定串不会从某条别的路径漏进 DOM。
  // 读的是可见区域的文字而不是整页 dump —— dump 里有页面自己的内联脚本源码,
  // "unauthorized" 在里面必然出现,整页 includes 会无条件为假(t_9fcf608c)。
  assert.ok(!s.view.includes("unauthorized"), `英文串上屏了:${s.view.slice(0, 200)}`);
});

// --- V5 的常驻替代护栏(r_1f58c26c(3))。逐字节对拍脚本钉死一个 sha,不常驻;
// 这两条读的是成功路径上有名有姓的事实,是它在 npm test 里的替身。 ---

test("成功路径没动:健康的空数组仍然说「暂无定时扫描」", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3b");
  assert.equal(s.empty, true, "空列表的那句话没了");
  assert.equal(s.table, false);
});

test("成功路径没动:健康的多行仍走表格分支,每行三颗写按钮都在", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const s = stageOf(await getRun(gate.chrome), "s3c");
  assert.equal(s.rows, 3);
  assert.equal(s.runs, 3);
  assert.equal(s.toggles, 3);
  assert.equal(s.dels, 3);
  assert.equal(s.empty, false, "有三行却说「暂无定时扫描」");
});

// ---------------------------------------------------------------------------
// 变异对照。每条只做一种变异(r_042eb5ca),而且每条都**先断言 r.done**:
// 因为页面根本没启动而红的对照什么也证明不了。
// ---------------------------------------------------------------------------

const buildFile = (tree) => tree.buildMjs;

/**
 * W1:删除那处换回 alert(e.message)。
 *
 * 守的是本轮唯一的用户可见行为改变 —— 原生模态变成行内中文提示。
 * 没有 preamble 里的 alert stub,这条对照会表现为**挂死**而不是报红。
 */
test("负向对照:把删除失败换回 alert,V1 立刻变红", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runOps(gate.chrome, "schedops_w1", {
    file: buildFile,
    needle: '              showScheduleOpError(e, "del");',
    replacement: "              alert(e.message);",
  });
  assert.equal(r.done, true, `对照自己的运行也必须跑完 (title=${r.title}, error=${r.error})`);
  const s = r.result.s1;
  assert.equal(s.error, undefined, `s1 threw: ${s.error}`);
  assert.ok(s.ops.alerts > 0, "V1 的「一次都没弹过」没有被这条变异推翻");
  assert.equal(s.delText, "", "行内提示还是写出来了 —— 变异没落到实处");
});

/**
 * W2:删掉 [data-del] 那处的 401 守卫。needle 带上后一行做唯一锚 ——
 * 守卫那一行本身在文件里有十六处(t_1be6e66f)。
 *
 * 这条对照顺带纠正了设计稿的一个预设:它以为没有守卫就会在页面上看到英文串
 * "unauthorized"。实测不是 —— scheduleOpText 的四个分支都不认得这个 message,
 * 它落进 else,屏幕上出现的是「定时扫描删除失败:网络连接失败」。所以 V2 里
 * 「可见文字里查不到 unauthorized」那条断言对守卫**没有判别力**,真正有判别力
 * 的是「401 时提示条为空」。两件事在 V2 的注释里分开写了(s_76358bb0)。
 */
test("负向对照:拿掉 401 守卫,401 就被说成网络不通", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runOps(gate.chrome, "schedops_w2", {
    file: buildFile,
    needle:
      '              if (e && e.message === "unauthorized") return;\n'
      + '              showScheduleOpError(e, "del");',
    replacement: '              showScheduleOpError(e, "del");',
  });
  assert.equal(r.done, true, `对照自己的运行也必须跑完 (title=${r.title}, error=${r.error})`);
  const s = r.result.s2;
  assert.equal(s.error, undefined, `s2 threw: ${s.error}`);
  // 判定反转的是 V2 里「401 时提示条一个字都不写」那三条中的第三条。
  // 注意反转出来的**不是**一句英文:scheduleOpText 不认得 "unauthorized"
  // 这个 message,它掉进 else 分支,于是屏幕上多出来的是一句说错了原因的
  // 中文 —— 会话过期被说成「网络连接失败」。这比原本设想的「多一条英文废话」
  // 更糟,也正是守卫必须留着的理由。
  assert.notEqual(s.afterDel, "", "V2 的「401 时什么都不写」没有被这条变异推翻");
  assert.equal(s.afterDel, "定时扫描删除失败:网络连接失败",
    "没有守卫时用户读到的那句假话,逐字钉住");
  // 另外两处的守卫没动,所以它们那两条仍然是空的 —— 说明这条对照确实只动了
  // 一处,红的是 [data-del] 那一条判定。
  assert.equal(s.afterRun, "", "这条对照只动了 [data-del] 一处");
});

/**
 * W3:让 renderSchedules 在每次重渲染时顺手清掉提示 —— 也就是把「提示条会被
 * 轮询抹掉」这件事直接做出来。
 *
 * **本轮最容易漏的守护。** 它守的正是「提示节点放在 #schedules 外面」这个
 * 结构性决定:提示条一旦落在每 5 秒被整块重写的那个容器里,改动在真实轮询下
 * 就是失效的,而静态断言和只看一拍的用例都发现不了。
 *
 * 为什么不是直接把骨架里那个 div 挪进 <section id="schedules"> 里:挪进去
 * 之后,页面启动时的第一次 renderSchedules 就把节点整个删掉了,于是
 * showScheduleOpError 在第一次写入时就对着 null 抛,s1 报的是一个异常而不是
 * 一个判定,V1 / V2 / V4 跟着一起红。一条同时打掉四个判定的对照说不清到底
 * 是哪一个在承重。这里这条单编辑产生的是同一个可观察后果(重渲染一次,提示
 * 就没了),而且只反转 V3 那一条。
 */
test("负向对照:让重渲染顺手清掉提示,两拍轮询之后它就没了", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runOps(gate.chrome, "schedops_w3", {
    file: buildFile,
    needle: "      function renderSchedules(schedules) {\n",
    replacement: "      function renderSchedules(schedules) {\n        clearScheduleOpError();\n",
  });
  assert.equal(r.done, true, `对照自己的运行也必须跑完 (title=${r.title}, error=${r.error})`);
  const s = r.result.s3;
  assert.equal(s.error, undefined, `s3 threw: ${s.error}`);
  assert.ok(s.pollsSeen >= 2, `前提:对照里轮询也要跑满两拍,实际 ${s.pollsSeen}`);
  // 真实版本里这里是 DEL_503。
  assert.equal(s.textAfter, "", "V3 分辨不出提示被轮询抹掉 —— 这条判定没有判别力");
});

/**
 * W4:删掉 [data-run] catch 里的按钮态回滚两句。
 * 守的是本轮必须保留的既有行为。
 */
test("负向对照:拿掉按钮态回滚,按钮就卡在「运行中…」", async (t) => {
  const gate = domGate(t);
  if (!gate) return;
  const r = await runOps(gate.chrome, "schedops_w4", {
    file: buildFile,
    needle: '              b.disabled = false; b.textContent = "立即运行";\n',
    replacement: "",
  });
  assert.equal(r.done, true, `对照自己的运行也必须跑完 (title=${r.title}, error=${r.error})`);
  const s = r.result.s1;
  assert.equal(s.error, undefined, `s1 threw: ${s.error}`);
  assert.equal(s.runDisabled, true, "V4 没被推翻 —— 按钮居然自己好了");
  assert.equal(s.runLabel, "运行中…");
});
