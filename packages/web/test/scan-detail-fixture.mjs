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
      totalFindings: 1,
      branches: [
        {
          branch: BRANCH_OK,
          commitCount: 3,
          findings: [{
            severity: "major",
            filePath: "src/probe.ts",
            line: 12,
            title: "probe finding",
            detail: "probe detail",
            suggestion: "probe suggestion",
          }],
        },
        { branch: BRANCH_ERR, commitCount: 1, error: "probe engine blew up" },
      ],
    },
  });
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
        default: return withScan(id);   // stage 9:健康
      }
    },
  };
}
