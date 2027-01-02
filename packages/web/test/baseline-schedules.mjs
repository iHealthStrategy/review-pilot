/**
 * #schedules 的成功路径与基线提交逐字节对拍 —— 一个**手工工具**,每轮重新
 * 对准基线,不是某一轮结果的固定证明。
 *
 * 手动跑:   RP_BASELINE=<sha> node test/baseline-schedules.mjs
 *
 * 做什么:用 git archive 把基线提交抽出来,在那棵树里跑**真实的** build,再用
 * 当前这棵树的探针和当前这份 stub 路由表驱动两边(stub 放在 test/ 下的非 test
 * 模块里,两边看到的响应完全一样),然后比 #schedules 的 innerHTML。
 *
 * 每一轮的口径(当前这一轮:api() 的会话代际守卫):
 *
 *   必须一致 —— 两种 fixture 都要
 *     many   健康的多行(enabled true / false / running 各一条,把
 *            writeActions 的三颗按钮和 running 分支都渲染出来)
 *     empty  健康的空数组(「暂无定时扫描」那一支)
 *
 *   **这一轮没有「必须不同」的那一半。** 本轮一个字节都不该变:改的是 api()
 *   取数据的那一段和几处守卫注释,renderSchedules 的模板一个字符没动。
 *   「必须不同」在别的轮次里是防止对拍变成废话的那道保险;这一轮它的替代品
 *   是下面的版面判定和 test/dom-session-gen.test.mjs 里那六条变异对照 ——
 *   它们证明这一轮确实改了东西,只是没改在这里。
 *
 * 顺带量一次版面(V5b):提示条为空时 offsetHeight 必须是 0,而且 #schedules
 * 的顶边在基线与新版之间必须一样。防的是「空 div 撑出一条空隙」这种只有肉眼
 * 才发现得了的回归 —— 用的是 <div class="muted"> 而不是 <p>,正因为浏览器
 * 默认给 <p> 的 margin: 1em 0 会在空态下顶出一条空隙。那个节点是
 * bl_57e2793e-dbb 那一轮加进来的:基线早于它时两边不可比,基线晚于它时两边
 * 都该是 0。脚本因此只要求「新版侧为 0」,基线侧的值只打印出来。
 *
 * 版面那两条(schedTop / headTop)复跑曾经抖,成因**不是条目里记的亚像素
 * 噪声**,实测如下,改回去之前先读完:
 *
 *   抖成什么样 —— 条目里记的是 1–2px(196!==197、197!==195),按那个前提做的
 *   第一版修法(等 document.fonts.ready、等两帧 rAF、等测量连续三次一致,
 *   外加 ≤2px 容差)**没治住**:在它上面连跑 12 次,5 次红,顶边在 191 和 197
 *   之间跳,差 6px,基线侧新版侧都跳过,中途值 192 / 195 / 196 也都出现过。
 *
 *   真正的成因 —— scripts/build.mjs 的 .view 规则带 animation: fade .22s,
 *   keyframe 的起手式是 transform: translateY(6px)。transform 是绘制期的事,
 *   会算进 getBoundingClientRect()。无头 Chrome(--headless=new 加
 *   --virtual-time-budget)没有合成器,这条动画常常停在起手式上不往前走 ——
 *   实测 getComputedStyle(view-tasks).transform 一直是 matrix(1, 0, 0, 1, 0, 6),
 *   document.getAnimations().length 一直是 2。于是量到的顶边是「真实版面 +
 *   动画此刻走到哪」。所以 innerHTML 次次逐字节一致而版面数在跳:跳的从来
 *   不是版面,是绘制。等字体、等帧、等测量稳定都没用 —— 那几道等的是布局。
 *
 *   现在的修法 —— 探针(dom-probes.mjs 的 SCHEDULES_BASELINE_PROBE)在量之前
 *   往页面插一条 "*, *::before, *::after { animation: none !important;
 *   transition: none !important; }",把动画整页关掉再量。只动 opacity /
 *   transform / 颜色这些绘制期属性,一点布局都不动;两棵树跑同一份探针,
 *   这一刀两边完全一样。fonts.ready 和「连续三次一致」留着,它们防的是字体
 *   换上去改变文字度量那一类**真**布局变化。
 *
 *   为什么回到严格相等 —— 条目原本要求的 ≤2px 容差,在 6px 的偏差面前本来
 *   就不管用;根因切掉之后更不需要它了:关动画之后连跑 22 次,0 次红,
 *   88 个读数(22 次 × many/empty × 基线/新版)**全部**是 schedTop=191 /
 *   headTop=145,一个数都没动过。留着 ≤2px 反而会放过真正的 1–2px 版面回归
 *   (上面多一条 1px 边框、某个 margin 改了 2px),而那正是这两条断言要抓的
 *   东西。noticeHeight 那两条一直是严格相等,不变。
 *
 *   两个阴性对照 —— (1) 把探针里关动画那一刀去掉再跑 6 次,1 次红,顶边又
 *   回到 197,证明稳下来的是那一刀,不是运气;(2) 在 #schedules 上方临时插
 *   一个 <p>,顶边 191 → 235,断言照常变红,证明它还抓得住真的版面回归。
 *
 *   复跑还是红了怎么办 —— 先看报错里打出来的两个数差多少。差 6 的倍数,
 *   多半是动画那一刀没生效(探针被改了,或者 build.mjs 又加了带 transform
 *   的动画),去探针里查;差十几到几十 px,那是真的版面动了,按断言说的查。
 *
 * 故意**不是** *.test.mjs(r_1f58c26c (3)):
 *   - 它钉死一个字面 sha,那个提交被 gc 掉或历史被重写的那天它就恒红 ——
 *     一条因为与代码无关的理由而失败的常驻用例,比没有这条用例更糟;
 *   - 每跑一次 npm test 就多两棵树、两次 build、两次 Chrome 启动。
 * 成功路径的**常驻**护栏在 test/dom-schedule-ops.test.mjs 里:「健康的空数组
 * 仍然说『暂无定时扫描』」和「健康的多行仍走表格分支,每行三颗写按钮都在」。
 * 本脚本是架在它们之上的字节级确认:那两条读的是页面上有名有姓的事实,
 * 模板里多一个空格不是其中之一。
 */
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

import { findChrome, runProbe } from "./dom-harness.mjs";
import { SCHEDULES_BASELINE_PROBE } from "./dom-probes.mjs";
import { scheduleOpRoutes } from "./schedules-op-fixture.mjs";

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = dirname(HERE);
const REPO_ROOT = dirname(dirname(WEB_ROOT));

// 基线 sha 每轮都不一样,所以这里不内置默认值:缺 RP_BASELINE 就打印用法并以
// 退出码 2 退出,好和「对拍失败」区分开(r_a9937f6d)。焊一个默认值只是把过期
// 推后一轮,而过期之后的表现和真回归分不开。
const BASELINE = process.env.RP_BASELINE;
if (!BASELINE) {
  console.error("用法: RP_BASELINE=<sha> node %s", process.argv[1]);
  process.exit(2);
}

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

async function probeOf(chrome, webDir, label) {
  await execFileP(process.execPath, [join(webDir, "scripts", "build.mjs")]);
  const html = await readFile(join(webDir, "dist", "index.html"), "utf8");
  const r = await runProbe({
    chrome,
    html,
    probe: SCHEDULES_BASELINE_PROBE,
    routes: scheduleOpRoutes(),
    hash: "#rp_session=TOKA",
    budget: 20000,
  });
  assert.equal(r.done, true, `${label}: probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], `${label}: unserved routes`);
  assert.equal(r.result.booted, true, `${label}: never booted`);
  for (const k of ["many", "empty"]) {
    assert.equal(r.result[k].error, undefined, `${label}: ${k} threw: ${r.result[k].error}`);
    assert.equal(r.result[k].found, true, `${label}: ${k} did not report`);
  }
  return r;
}

async function main() {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome; set CHROME_PATH");

  const tmp = await mkdtemp(join(tmpdir(), "rp_baseline_schedules_"));
  try {
    // git archive,不是 git worktree:worktree 要往主仓库的 .git 里写,不是
    // 每个检出都写得动(m_11dad02f)。也不是 makeTree —— 它的源码根按构造就是
    // 当前工作副本。
    const tar = join(tmp, "base.tar");
    await execFileP("sh", ["-c", `git -C '${REPO_ROOT}' archive ${BASELINE} -o '${tar}'`]);
    const baseDir = join(tmp, "base");
    await execFileP("sh", ["-c", `mkdir -p '${baseDir}' && tar -x -f '${tar}' -C '${baseDir}'`]);
    const baseWeb = join(baseDir, "packages", "web");

    const base = await probeOf(chrome, baseWeb, `baseline ${BASELINE}`);
    const head = await probeOf(chrome, WEB_ROOT, "head");

    for (const stage of ["many", "empty"]) {
      const a = base.result[stage].html;
      const b = head.result[stage].html;
      console.log(
        `${stage}: baseline sha256=${sha(a)} head sha256=${sha(b)} len=${a.length}/${b.length}`,
      );
      assert.equal(b, a, `${stage}: #schedules innerHTML 与基线不一致`);
    }

    // V5b。空提示条不占版面,而且它没把 #schedules 往下顶。
    for (const stage of ["many", "empty"]) {
      const h = head.result[stage];
      const bs = base.result[stage];
      assert.equal(h.noticeHeight, 0, `${stage}: 空提示条占了 ${h.noticeHeight}px 版面`);
      // 严格相等,不留容差 —— 理由与实测见本文件头部那段。
      assert.equal(
        h.schedTop,
        bs.schedTop,
        `${stage}: #schedules 的顶边动了(${bs.schedTop} → ${h.schedTop})`,
      );
      assert.equal(
        h.headTop,
        bs.headTop,
        `${stage}: 上面那排小标题的位置动了(${bs.headTop} → ${h.headTop})`,
      );
      console.log(
        `${stage}: noticeHeight=${h.noticeHeight} schedTop=${h.schedTop}(base ${bs.schedTop}) ` +
        `headTop=${h.headTop}(base ${bs.headTop}) baseNoticeHeight=${bs.noticeHeight}`,
      );
    }

    console.log("OK: #schedules 的成功路径与 " + BASELINE + " 逐字节一致,版面也没动");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
