/**
 * #scan-modal-body(一条定时扫描的扫描结果)用的 fixture 与 stub 路由表,给两个
 * 消费方共用:test/dom-scan-detail.test.mjs(常驻判定)和
 * test/baseline-scan-detail.mjs(基线逐字节对拍,非 test 脚本)。
 *
 * 为什么是单独一个**非 test** 模块:对拍脚本要拿同一份 stub 去喂基线树和当前
 * 树,两边才看得到完全一样的响应(t_802e4916)。放在 *.test.mjs 里的话,import
 * 它会把那一整套用例也跑起来。照 test/schedules-op-fixture.mjs 的形态。
 *
 * **不复用 schedules-op-fixture.mjs**:那一份被 dom-schedule-ops.test.mjs 与
 * baseline-schedules.mjs 共用,它的列表端点是整条链路的前提,改它会把那两个
 * 一起拖下水。
 */

import { rawResponse } from "./dom-harness.mjs";

// 十个字符,放在响应体第 0 字节:V8 的 SyntaxError 只引用它解析失败的前十个
// 字符,放得再靠后就算真漏了也测不出来。
export const C500 = "CANARY500X";
export const C200 = "CANARY200X";

// 4xx detail 是**服务端自己造**的那一种(反向代理、WAF、校验信息)。片段按
// r_d72b9562 选:变异前后都要能被稳定解析 —— textContent 写入时它原样是一串
// 文字、页面上查不到 [data-probe];innerHTML 写入时 HTML 解析器必然把它变成一
// 个带 data-probe 的 <b>。不带双引号,否则变异下会把属性提前闭合。
export const C4XX = "<b data-probe=x>BOOM403</b> cron";

// --- 严重度样本 -------------------------------------------------------------
// 同一套样本在 test/dom-job-detail.test.mjs 里另手写了一份(那份 fixture 住在
// 测试文件内、不被本模块的 baseline 消费方牵连)。两边的值必须逐字相同,改一边
// 要同时改另一边。
//
// 四个合法值,逐值验中文标签。顺序固定,用例按下标取。
export const SEV_OK = ["critical", "major", "minor", "info"];
// 期望文案由测试侧手写,不从被测代码算(r_a145da0e)。
export const SEV_LABEL_EXPECT = ["致命", "严重", "次要", "提示"];

// 服务端词表之外的一个普通值:页面把它原样回显,这是回落路径。
export const SEV_WEIRD = "weird";
// 文本插值点的转义。sevBadge 有两个 esc 插值点,一条样本只守一个(r_d4fe4328)。
// 这条不带双引号 —— 它守的是**文本**那一半,提前闭合属性对它只是噪声,和上面
// C4XX 那句「不带双引号」讲的是同一件事。
export const SEV_TEXT = "<img src=x onerror=1>";
// class **属性**插值点的转义。和 C4XX 相反,这条**故意带双引号**:属性位置正是
// 被测对象,提前闭合就是判据本身。不带双引号的话,把 class 那半的 esc 去掉也产
// 生不了任何新元素(< > 落在带引号的属性值里,解析器不当标签),这条对照就成了
// no-op(r_91be44ee)。
export const SEV_ATTR = 'x" data-probe=y "z';
// Object.prototype 上本来就有的两个键名。裸属性访问下查表会摸到原型、把函数
// 源码回显上屏;走 hasOwnProperty 查表才会当成词表外的值原样回显。
export const SEV_CTOR = "constructor";
export const SEV_TOSTR = "toString";

/** 异常样本的全集,顺序不是判据(用例一律按 class 反查);只有条数是。 */
export const SEV_ODD = [SEV_WEIRD, SEV_TEXT, SEV_ATTR, SEV_CTOR, SEV_TOSTR];

// 这条扫描的 404 文案是服务端按 rest-api.ts 的 `schedule not found: ${id}`
// 拼的。id 在这里**不是**外人能选的(它来自页面自己渲染的 data-view-id),所以
// 不需要像 #detail 那样拿一个带标记的 id 去试;真正要守的是服务端那串文案和
// 这个读者没见过的内部 id 都不上屏。
export const ID_A = "sch_probe_aaa";
export const ID_B = "sch_probe_bbb";

export const REPO = "acme/scan-probe";
export const BRANCH_OK = "probe-main";
export const BRANCH_ERR = "probe-broken";

const row = (id, name) => ({
  id, name, repoFullName: REPO, branches: [BRANCH_OK, BRANCH_ERR],
  timeOfDay: "03:00", timezone: "UTC", delivery: { type: "none" },
  enabled: true, running: false,
});

/** 列表恒定健康:两行,两颗「查看」按钮。 */
export const LIST = [row(ID_A, "probe-scan-a"), row(ID_B, "probe-scan-b")];

/** 跑过一次的那种:一个正常分支 + 一个 b.error 分支(走 scanBranchErrorHtml)。 */
export function withScan(id) {
  return Object.assign(row(id, "probe-scan-a"), {
    lastScan: {
      repoFullName: REPO,
      date: "2026-01-01",
      totalFindings: 4,
      branches: [
        {
          branch: BRANCH_OK,
          commitCount: 3,
          // 四条,顺序**就是** SEV_OK 的顺序 —— 用例按下标逐值对,所以这个顺序
          // 是判据的一部分,别重排。原来那一条(major / probe finding /
          // src/probe.ts)原样留着,只是挪到了它该在的位置:401 清空那条判定按
          // "probe finding" 与 "src/probe.ts" 两个片段判「上一会话的内容没留
          // 下」,它要的是这两个串在场,不是它排第几。
          findings: [{
            severity: "critical",
            filePath: "src/probe-crit.ts",
            line: 3,
            title: "probe crit",
            detail: "probe crit detail",
          }, {
            severity: "major",
            filePath: "src/probe.ts",
            line: 12,
            title: "probe finding",
            detail: "probe detail",
            suggestion: "probe suggestion",
          }, {
            severity: "minor",
            filePath: "src/probe-min.ts",
            line: 7,
            title: "probe min",
            detail: "probe min detail",
          }, {
            severity: "info",
            filePath: "src/probe-info.ts",
            line: 9,
            title: "probe info",
            detail: "probe info detail",
          }],
        },
        { branch: BRANCH_ERR, commitCount: 1, error: "probe engine blew up" },
      ],
    },
  });
}

/**
 * 只含异常严重度样本的那一份:回落值与两个插值点各一条。
 *
 * 为什么另起一个函数、不塞进 withScan:withScan 是 test/baseline-scan-detail.mjs
 * 的 scanned 场景驱动的那一个,那个脚本要求 HEAD 的输出恰好等于「基线输出经过本
 * 轮声明的那一条变换」。异常样本(尤其是后面那一提交加进来的原型键)在基线树与
 * HEAD 上回显不同,推不出那条简洁的变换规则,对拍脚本会变成一堆特例。
 *
 * findings 的**顺序不是判据**:用例一律按 class 反查,不按下标取。
 */
export function oddScan(id) {
  const f = (severity, n) => ({
    severity,
    filePath: "src/odd-" + n + ".ts",
    line: n,
    title: "odd finding " + n,
    detail: "odd detail " + n,
  });
  return Object.assign(row(id, "probe-scan-a"), {
    lastScan: {
      repoFullName: REPO,
      date: "2026-01-01",
      totalFindings: SEV_ODD.length,
      branches: [
        {
          branch: BRANCH_OK,
          commitCount: 3,
          findings: SEV_ODD.map((sev, i) => f(sev, i + 1)),
        },
        { branch: BRANCH_ERR, commitCount: 1, error: "probe engine blew up" },
      ],
    },
  });
}

/**
 * 代际丢弃那条判定用的独有标记串。
 *
 * 与 CANARY500X / CANARY200X 同一风格,但刻意**不**复用 probe-scan-a 这类既有
 * 名字:dom-session-gen 的判定是整块 innerHTML 上的子串查找,拿一个别处也会出
 * 现的串当判据,「上一会话的数据没留下」就可能靠别的东西恒真或恒假
 * (r_b32d42fe)。落在扫描名与仓库全名两处 —— 面板上读者真能看到的两个串。
 */
export const STALE_CANARY = "STALEGEN9Q";

/** 与 withScan 同形、走同一条成功渲染路径,只把那两个串换成独有标记。 */
export function staleScan(id) {
  const base = withScan(id);
  base.name = STALE_CANARY + "-name";
  base.repoFullName = "acme/" + STALE_CANARY;
  base.lastScan.repoFullName = "acme/" + STALE_CANARY;
  return base;
}

/** 合法对象、确实还没跑过:空态那句的唯一正当场合。 */
export function withoutScan(id) {
  return Object.assign(row(id, "probe-scan-a"), { lastScan: null });
}

/**
 * 一个 key 同时兜住 GET 列表与 GET 详情(runProbe 按前缀匹配),按 url.pathname
 * 分流。**列表永远健康** —— 这样「表格在、查看按钮在」在每个 stage 都是前提而
 * 不是运气,「详情失败不拖垮列表」那条判定才有意义。
 *
 * stage 号是 stub 选择器不是顺序:服务端记住最后被告知的那个,顺序由探针显式
 * 驱动(r_a8a24674)。
 *
 *   9  200,有 lastScan(健康)     1  503,体以 C500 开头
 *   2  200,合法对象、无 lastScan   3  404,体是服务端那句 schedule not found
 *   4  403,体里是服务端自造的 HTML 片段
 *   5  200 但 text/html,体以 C200 开头
 *   6  401
 *  10  200,有 lastScan,findings 是异常严重度样本(不进 baseline 对拍)
 *  11  200,有 lastScan,名字与仓库全名换成 STALE_CANARY(代际丢弃那条判定)
 *
 * 健康那一档是 **9 不是 0**:dom-harness 的 /__probe/stage 读的是
 * Number(s) || 1,s=0 会静静地落回 1（503）——「健康前提」那条判定会因此变红
 * 得让人找不到北。
 */
export function scanDetailRoutes() {
  return {
    "/api/schedules": (_req, state, url) => {
      if (url.pathname === "/api/schedules") return LIST;
      const id = url.pathname.slice("/api/schedules/".length);
      switch (state.stage) {
        case 1: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 2: return withoutScan(id);
        case 3:
          return rawResponse(
            404, "application/json",
            JSON.stringify({ error: "schedule not found: " + id }),
          );
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5:
          return rawResponse(200, "text/html; charset=utf-8", C200 + " <!DOCTYPE html><html>proxy</html>");
        case 6: return rawResponse(401, "application/json", '{"error":"nope"}');
        case 10: return oddScan(id);
        case 11: return staleScan(id);
        default: return withScan(id);   // stage 9:健康
      }
    },
  };
}
