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
 * 这一轮(严重度标签中文化)的口径 —— 两半都有:
 *
 *   必须不同,而且只能按本轮声明的那条变换不同
 *     scanned  200 且有 lastScan(一个正常分支 + 一个 b.error 分支,把
 *              scanBranchErrorHtml 那一支也渲染出来)。问题列表里的严重度标记
 *              从 [major] 这样的英文方括号形态变成「严重」这样的中文标签,
 *              class 一个字节不动。脚本不是简单地判「两边不一样」—— 那几乎没有
 *              判别力 —— 而是把基线串按下面那条变换推一遍,要求结果与 HEAD
 *              逐字节相等(r_8cfb81d3)。变换只认「class 是 sev sev-X、内容恰好
 *              是 [X]」的那种 span,所以 b.error 分支里那个借配色用的
 *              sev-major 标记不在它的射程内,脚本另配一条断言守住这一点。
 *
 *   必须一致
 *     never    200 且没有 lastScan(「尚无扫描结果」那句)。这条路径上没有
 *              findings,变换在它上面是恒等,两边仍须逐字节相同。
 *
 *   本轮没有改任何失败路径,失败态不在这个脚本的射程内(它只驱动两个成功态)。
 *
 * 脚本的性质因此变了:从「成功路径一个字节都不该变」的单向证明,变成「成功路径
 * 只按一条声明的变换变」的双向证明。下一轮再改这一段时,把变换函数一起换掉,
 * 不要在它上面叠加第二条规则。
 *
 * 标题也比:上一轮把它的写入点挪进了 try 之后,本轮没有碰它,两边必须仍然一致。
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
 * 画出两种分支)与 V2(空态那句逐字节钉死)。本脚本是架在它们之上的字节级
 * 确认:那两条读的是页面上有名有姓的事实,模板里多一个空格不是其中之一。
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
const BASELINE = process.env.RP_BASELINE || "874558a";

const sha = (s) => createHash("sha256").update(s, "utf8").digest("hex").slice(0, 16);

// 本轮声明的**唯一**变换:问题列表里的严重度标记从 [X] 变成中文标签,class 不
// 动。期望值由基线串程序化推出,不是照抄 HEAD 的输出 —— 照抄等于没有守护
// (r_8cfb81d3)。
//
// SEV_LABEL 在这里**手写一份**,不从 build.mjs 解析出来:解析出来就成了同源
// 期望(r_a145da0e)。它和生产侧那份的一致性,由 test/build.test.mjs 的四键对齐
// 断言与两个 dom-*.test.mjs 的逐值断言守,不由这里守。
const SEV_LABEL = { critical: "致命", major: "严重", minor: "次要", info: "提示" };
const SEV_SPAN = /<span class="sev sev-(critical|major|minor|info)">\[(critical|major|minor|info)\]<\/span>/g;

function applyRoundTransform(html) {
  let n = 0;
  const out = html.replace(SEV_SPAN, (m, a, b) => {
    assert.equal(a, b, `严重度标记的 class 与内容对不上: ${m}`);
    n += 1;
    return `<span class="sev sev-${a}">${SEV_LABEL[a]}</span>`;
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
    console.log(
      `scanned: baseline sha256=${sha(baseScan)} expected sha256=${sha(expected)} ` +
      `head sha256=${sha(headScan)} len=${baseScan.length}/${expected.length}/${headScan.length} ` +
      `transformed=${n}`,
    );

    // ---- 前提:配置确实渲染出了本轮改动的那段输出(r_17e1cd84)。fixture 喂了
    // 四个合法严重度,基线上它们就该是四个旧式方括号标记。
    assert.equal(n, 4, `前提:基线的 scanned 里应有四个旧式严重度标记,实际 ${n} 个`);

    // ---- 前提:本轮确实改了东西。两边相同说明补丁没进来,或者 fixture 没喂到。
    assert.notEqual(headScan, baseScan, "scanned: 两边逐字节相同 —— 本轮的改动没有落到这条路径上");

    // ---- 正题:HEAD 恰好等于「基线经过本轮声明的变换」,一个字节不多不少。
    assert.equal(headScan, expected, "scanned: HEAD 与「基线 + 本轮变换」不一致");

    // ---- 变换没有误伤:b.error 分支那个借色标记两边都原样在,而且变换规则
    // 根本够不着它(它的内容是「⚠️ 评审失败」,不是 [major])。
    const BORROWED = '<span class="sev sev-major">⚠️ 评审失败</span>';
    assert.ok(baseScan.includes(BORROWED), "前提:基线渲染了借色的评审失败标记");
    assert.ok(headScan.includes(BORROWED), "借色标记被本轮改动误伤了");
    assert.equal(applyRoundTransform(BORROWED).n, 0, "变换规则误伤了借色标记");

    // ---- never:没有 findings,变换是恒等,两边仍须逐字节一致。
    console.log(
      `never: baseline sha256=${sha(baseNever)} head sha256=${sha(headNever)} ` +
      `len=${baseNever.length}/${headNever.length}`,
    );
    assert.equal(applyRoundTransform(baseNever).n, 0, "前提:空态里本来就没有严重度标记");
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
