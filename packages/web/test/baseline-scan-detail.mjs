/**
 * #scan-modal-body 的成功路径与基线提交逐字节对拍 —— 一个**手工工具**,每轮
 * 重新对准基线,不是某一轮结果的固定证明。
 *
 * 手动跑:   node test/baseline-scan-detail.mjs
 *     或:   RP_BASELINE=<sha> node test/baseline-scan-detail.mjs
 *
 * 做什么:用 git archive 把基线提交抽出来,在那棵树里跑**真实的** build,再用
 * 当前这棵树的探针和当前这份 stub 路由表驱动两边(stub 放在 test/ 下的非 test
 * 模块里,两边看到的响应完全一样),然后比 #scan-modal-body 的 innerHTML 与
 * #scan-modal-title 的 textContent。
 *
 * 这一轮(api() 的会话代际守卫)的口径:**两个场景都必须一致**。
 *
 *   必须一致 —— 两种 fixture 都要
 *     scanned  200 且有 lastScan(一个正常分支 + 一个 b.error 分支,把
 *              scanBranchErrorHtml 那一支也渲染出来)
 *     never    200 且没有 lastScan(「尚无扫描结果」那句)
 *
 *   **这一轮没有「必须不同」的那一半。** 改的是 api() 取数据的那一段和几处
 *   守卫注释,渲染模板一个字符没动,成功路径上一个字节都不该变。「必须不同」
 *   在别的轮次里是防止对拍变成废话的那道保险;这一轮它的替代品是
 *   test/dom-session-gen.test.mjs 里那六条变异对照 —— 它们证明这一轮确实改了
 *   东西,只是没改在这里。
 *
 *   本轮没有改任何失败路径,失败态不在这个脚本的射程内(它只驱动两个成功态)。
 *
 * 上一轮(扫描详情的提交数量词中文化)脚本里那条「基线 + 声明的变换 = HEAD」的
 * 双向判定已经拆掉:那条变换的基线早已不是今天的基线,对着新基线跑它只会在
 * 「基线里应有两处英文量词」这条前提上恒红。下一轮若又要改这一段渲染,把变换
 * 函数重新装回来,不要在恒等口径上叠加第二条规则。
 *
 * 标题也比:本轮没有碰标题的写入点,两边必须仍然一致。
 *
 * 用**单独的** SCAN_DETAIL_BASELINE_PROBE,不复用常驻那条:后者会驱动失败
 * stage,而失败态在基线树上本来就该不同,拿它对拍等于让这个脚本为本轮的目的
 * 本身而恒红。
 *
 * 故意**不是** *.test.mjs(r_1f58c26c (3)):
 *   - 它钉死一个字面 sha,那个提交被 gc 掉或历史被重写的那天它就恒红 ——
 *     一条因为与代码无关的理由而失败的常驻用例,比没有这条用例更糟;
 *   - 每跑一次 npm test 就多两棵树、两次 build、两次 Chrome 启动。
 * 成功路径的**常驻**护栏在 test/dom-scan-detail.test.mjs 里:V0(健康加载真的
 * 画出两种分支)、V2(空态那句逐字节钉死),以及本轮新加的「扫描详情:正常分支
 * 的提交数是中文量词」与「扫描详情:评审失败分支的提交数是中文量词」两条。本脚
 * 本是架在它们之上的字节级确认:那几条读的是页面上有名有姓的事实,模板里多一个
 * 空格不是其中之一。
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
import { SCAN_DETAIL_BASELINE_PROBE } from "./dom-probes.mjs";
import { BRANCH_ERR, BRANCH_OK, ID_A, ID_B, REPO, scanDetailRoutes } from "./scan-detail-fixture.mjs";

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
    probe: SCAN_DETAIL_BASELINE_PROBE,
    routes: scanDetailRoutes(),
    cfg: { idA: ID_A, idB: ID_B },
    hash: "#rp_session=TOKA",
    budget: 20000,
  });
  assert.equal(r.done, true, `${label}: probe did not finish (title=${r.title}, error=${r.error})`);
  assert.deepEqual(r.unmatched, [], `${label}: unserved routes`);
  assert.equal(r.result.booted, true, `${label}: never booted`);
  for (const k of ["scanned", "never"]) {
    assert.equal(r.result[k].error, undefined, `${label}: ${k} threw: ${r.result[k].error}`);
    assert.equal(r.result[k].found, true, `${label}: ${k} did not report`);
    assert.equal(r.result[k].open, true, `${label}: ${k} did not open the modal`);
  }
  return r;
}

async function main() {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome; set CHROME_PATH");

  const tmp = await mkdtemp(join(tmpdir(), "rp_baseline_scan_detail_"));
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

    // 前提:这两个快照真的画出了东西。没有它,两边都空也会「一致」。
    assert.ok(base.result.scanned.html.includes(REPO), "前提:基线真的渲染了扫描结果");
    assert.ok(base.result.scanned.html.includes(BRANCH_OK), "前提:正常分支渲染了");
    assert.ok(base.result.scanned.html.includes(BRANCH_ERR), "前提:b.error 分支渲染了");
    assert.ok(base.result.never.html.includes("尚无扫描结果"), "前提:空态那句渲染了");

    const baseScan = base.result.scanned.html;
    const headScan = head.result.scanned.html;
    const baseNever = base.result.never.html;
    const headNever = head.result.never.html;

    const BORROWED = '<span class="sev sev-major">⚠️ 评审失败</span>';
    console.log(
      `scanned: baseline sha256=${sha(baseScan)} head sha256=${sha(headScan)} ` +
      `len=${baseScan.length}/${headScan.length}`,
    );

    // ---- 正题:成功路径逐字节一致。
    assert.equal(headScan, baseScan, "scanned: #scan-modal-body innerHTML 与基线不一致");

    // ---- 借色标记两边都原样在。本轮恰好在改它所在的那一行,所以这两条比上一轮
    // 更有意义:它们守住那一行被改动时没把这个 span 一起碰掉。
    assert.ok(baseScan.includes(BORROWED), "前提:基线渲染了借色的评审失败标记");
    assert.ok(headScan.includes(BORROWED), "借色标记被本轮改动误伤了");

    // ---- never:没有 findings,变换是恒等,两边仍须逐字节一致。
    console.log(
      `never: baseline sha256=${sha(baseNever)} head sha256=${sha(headNever)} ` +
      `len=${baseNever.length}/${headNever.length}`,
    );
    assert.equal(headNever, baseNever, "never: #scan-modal-body innerHTML 与基线不一致");

    // ---- 标题两边都不该动。
    for (const k of ["scanned", "never"]) {
      const a = base.result[k];
      const b = head.result[k];
      console.log(`${k}: title baseline=${JSON.stringify(a.title)} head=${JSON.stringify(b.title)}`);
      assert.equal(b.title, a.title, `${k}: #scan-modal-title textContent 与基线不一致`);
    }

    console.log("OK: scanned 与 never 都与 " + BASELINE + " 逐字节一致,标题也一致");
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
