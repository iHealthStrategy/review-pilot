/**
 * #schedules 的成功路径与基线提交逐字节对拍 —— 一个**手工工具**,每轮重新
 * 对准基线,不是某一轮结果的固定证明。
 *
 * 手动跑:   node test/baseline-schedules.mjs
 *     或:   RP_BASELINE=<sha> node test/baseline-schedules.mjs
 *
 * 做什么:用 git archive 把基线提交抽出来,在那棵树里跑**真实的** build,再用
 * 当前这棵树的探针和当前这份 stub 路由表驱动两边(stub 放在 test/ 下的非 test
 * 模块里,两边看到的响应完全一样),然后比 #schedules 的 innerHTML。
 *
 * 这一轮(bl_57e2793e-dbb 的 #schedules 切片)的口径:
 *
 *   必须一致 —— 两种 fixture 都要
 *     many   健康的多行(enabled true / false / running 各一条,把
 *            writeActions 的三颗按钮和 running 分支都渲染出来)
 *     empty  健康的空数组(「暂无定时扫描」那一支)
 *
 *   **这一轮没有「必须不同」的那一半。** 本轮一个字节都不该变:改的全在失败
 *   路径上,提示节点在 #schedules 外面,renderSchedules 的模板一个字符没动。
 *   「必须不同」在别的轮次里是防止对拍变成废话的那道保险;这一轮它的替代品
 *   是下面的版面判定和 dom-schedule-ops.test.mjs 里那四条变异对照 —— 它们
 *   证明这一轮确实改了东西,只是没改在这里。
 *
 * 顺带量一次版面(V5b):提示条为空时 offsetHeight 必须是 0,而且 #schedules
 * 的顶边在基线与新版之间必须一样。防的是「空 div 撑出一条空隙」这种只有肉眼
 * 才发现得了的回归 —— 用的是 <div class="muted"> 而不是 <p>,正因为浏览器
 * 默认给 <p> 的 margin: 1em 0 会在空态下顶出一条空隙。基线树上没有这个节点,
 * 所以高度那一项只在新版侧判。
 *
 * 版面那两条(schedTop / headTop)复跑曾经抖,修法主要在探针那边,这边
 * 另给 ≤2px 的容差兜底;noticeHeight 那两条维持严格相等。实测与理由:
 *
 *   抖动有多大 —— 条目里记的是 1–2px(196!==197、197!==195)。本轮重测,
 *   幅度比那个大得多,形态也不同:schedTop 在 **191 和 197 两个值之间跳**
 *   (差 6px),五次跑里两次跳到 191,跳的是基线侧;同一批次里 innerHTML
 *   次次逐字节一致,headTop 始终 151。所以这不是亚像素噪声,是整整一行
 *   文字的度量在字体换上去前后差了一次 —— 也就是说,单靠放宽容差根本
 *   治不了它:要放到 6px 以上才不红,而那已经大到能放过真正的版面回归。
 *
 *   真正的修法在探针里 —— dom-probes.mjs 的 SCHEDULES_BASELINE_PROBE 量之前
 *   先 await document.fonts.ready、再等两帧 rAF(跟超时赛跑,详见那边注释),
 *   最后**量到连续三次一致为止**。加了第三道之后连跑 6 次,12 个 stage
 *   全部是 schedTop=197 / headTop=151,两棵树逐次完全相等,一次没红。
 *
 *   那为什么还留 2px 容差 —— 对稳定等待兜底。它不是主力,也不应当被
 *   当成主力读:真实的版面错位(多出一个空 <p> 的 margin: 1em 0、容器塌陷、
 *   小节顺序颠倒)量级在十几到几十 px,远在 2px 之上,照样会红。
 *   noticeHeight 量的是「有没有多出一条空隙」,不是亚像素定位,所以不放宽 ——
 *   放宽反而会把 1–2px 的真空隙放过去。
 *
 *   不再守什么 —— 1–2px 的亚像素差。真有谁引入了恰好 ≤2px 的版面回归,
 *   这条断言看不出来;那一类只能靠上面那段 innerHTML 逐字节对拍和
 *   dom-schedule-ops.test.mjs 的常驻用例。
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

// 本轮开工前的 HEAD。
const BASELINE = process.env.RP_BASELINE || "7547919";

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
      assert.equal(bs.noticeHeight, null, `前提:基线树上本来就没有这个节点(${stage})`);
      assert.equal(h.noticeHeight, 0, `${stage}: 空提示条占了 ${h.noticeHeight}px 版面`);
      // 亚像素定位允许 2px 容差,理由见本文件头部的说明。
      const near = (a, b) => Math.abs(a - b) <= 2;
      assert.ok(
        near(h.schedTop, bs.schedTop),
        `${stage}: #schedules 的顶边动了(${bs.schedTop} → ${h.schedTop},容差 2px)`,
      );
      assert.ok(
        near(h.headTop, bs.headTop),
        `${stage}: 上面那排小标题的位置动了(${bs.headTop} → ${h.headTop},容差 2px)`,
      );
      console.log(
        `${stage}: noticeHeight=${h.noticeHeight} schedTop=${h.schedTop}(base ${bs.schedTop}) ` +
        `headTop=${h.headTop}(base ${bs.headTop})`,
      );
    }

    console.log("OK: #schedules 的成功路径与 " + BASELINE + " 逐字节一致,版面也没动");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
