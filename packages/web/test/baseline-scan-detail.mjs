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
 * 这一轮(扫描详情的提交数量词中文化)的口径 —— 两半都有:
 *
 *   必须不同,而且只能按本轮声明的那条变换不同
 *     scanned  200 且有 lastScan(一个正常分支 + 一个 b.error 分支,把
 *              scanBranchErrorHtml 那一支也渲染出来)。两个分支 <h3> 上的提交数
 *              量词从 (N commits) 变成 (N 个提交),别处一个字节不动。脚本不是
 *              简单地判「两边不一样」—— 那几乎没有判别力 —— 而是把基线串按下面
 *              那条变换推一遍,要求结果与 HEAD 逐字节相等(r_8cfb81d3)。变换锚
 *              在那个 muted 量词 span 的整体形态上,不是裸的 commits,所以
 *              b.error 分支里那个借配色用的 sev-major 标记不在它的射程内,脚本
 *              另配一条诊断断言守住这一点。
 *
 *   必须一致
 *     never    200 且没有 lastScan(「尚无扫描结果」那句)。这条路径上不渲染任何
 *              分支,变换在它上面是恒等,两边仍须逐字节相同。
 *
 *   本轮没有改任何失败路径,失败态不在这个脚本的射程内(它只驱动两个成功态)。
 *
 * 脚本的性质因此变了:从「成功路径一个字节都不该变」的单向证明,变成「成功路径
 * 只按一条声明的变换变」的双向证明。下一轮再改这一段时,把变换函数一起换掉,
 * 不要在它上面叠加第二条规则。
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

// 本轮开工前的 HEAD。
const BASELINE = process.env.RP_BASELINE || "41311ac";

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

// 本轮声明的**唯一**变换:两个分支 <h3> 里的提交数量词从英文 commits 变成中文
// 「个提交」,别处一个字节不动。期望值由基线串程序化推出,不是照抄 HEAD 的输出
// —— 照抄等于没有守护(r_8cfb81d3)。
//
// 正则锚在那个 muted span 的整体形态上,不是裸的 commits:锚得紧,才谈得上下面
// 那条「变换没吃进借色标记」的判定。
const COMMIT_COUNT_SPAN = /<span class="muted">\((\d+) commits\)<\/span>/g;

function applyRoundTransform(html) {
  let n = 0;
  const out = html.replace(COMMIT_COUNT_SPAN, (m, count) => {
    n += 1;
    return `<span class="muted">(${count} 个提交)</span>`;
  });
  return { out, n };
}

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

    const { out: expected, n } = applyRoundTransform(baseScan);
    const BORROWED = '<span class="sev sev-major">⚠️ 评审失败</span>';
    console.log(
      `scanned: baseline sha256=${sha(baseScan)} expected sha256=${sha(expected)} ` +
      `head sha256=${sha(headScan)} len=${baseScan.length}/${expected.length}/${headScan.length} ` +
      `transformed=${n}`,
    );

    // ---- 前提:配置确实渲染出了本轮改动的那段输出(r_17e1cd84)。fixture 喂了两个
    // 分支(一个正常、一个 b.error),基线上它们各有一处英文量词。
    assert.equal(n, 2, `前提:基线的 scanned 里应有两处英文提交数,实际 ${n} 处`);

    // ---- 前提:本轮确实改了东西。两边相同说明补丁没进来,或者 fixture 没喂到。
    assert.notEqual(headScan, baseScan, "scanned: 两边逐字节相同 —— 本轮的改动没有落到这条路径上");

    // ---- 诊断前置:变换规则自己没有吃进借色标记。
    //
    // 说实话:全绿时这一条由下面那条逐字节断言蕴含(headScan === expected 且
    // headScan 含 BORROWED),它**不是**独立覆盖。留着是为了让「正则写贪了」这类
    // 错先以它自己的名义报出来,而不是伪装成「HEAD 和基线对不上」,把读者引到
    // build.mjs 上去找根本不存在的问题。
    //
    // 上一轮那条 applyRoundTransform(BORROWED).n === 0 在本轮的变换下是结构性恒真
    // (BORROWED 串里没有那个 muted 量词 span),已按 r_91be44ee 删掉 —— 「变换没有
    // 误伤借色标记」这件事现在由下面逐字节的 headScan === expected 承担。
    assert.ok(expected.includes(BORROWED), "变换规则把借色标记一起吃进去了");

    // ---- 正题:HEAD 恰好等于「基线经过本轮声明的变换」,一个字节不多不少。
    assert.equal(headScan, expected, "scanned: HEAD 与「基线 + 本轮变换」不一致");

    // ---- 借色标记两边都原样在。本轮恰好在改它所在的那一行,所以这两条比上一轮
    // 更有意义:它们守住那一行被改动时没把这个 span 一起碰掉。
    assert.ok(baseScan.includes(BORROWED), "前提:基线渲染了借色的评审失败标记");
    assert.ok(headScan.includes(BORROWED), "借色标记被本轮改动误伤了");

    // ---- never:没有 findings,变换是恒等,两边仍须逐字节一致。
    console.log(
      `never: baseline sha256=${sha(baseNever)} head sha256=${sha(headNever)} ` +
      `len=${baseNever.length}/${headNever.length}`,
    );
    assert.equal(applyRoundTransform(baseNever).n, 0, "前提:空态里本来就没有分支行,也就没有提交数");
    assert.equal(headNever, baseNever, "never: #scan-modal-body innerHTML 与基线不一致");

    // ---- 标题两边都不该动。
    for (const k of ["scanned", "never"]) {
      const a = base.result[k];
      const b = head.result[k];
      console.log(`${k}: title baseline=${JSON.stringify(a.title)} head=${JSON.stringify(b.title)}`);
      assert.equal(b.title, a.title, `${k}: #scan-modal-title textContent 与基线不一致`);
    }

    console.log(
      "OK: scanned 恰好等于「" + BASELINE + " + 本轮声明的变换」(" + n + " 处),"
      + "never 与基线逐字节一致,标题也一致",
    );
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
}

await main();
