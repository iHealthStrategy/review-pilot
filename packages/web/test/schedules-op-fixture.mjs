/**
 * #schedules 写操作用的 fixture 与 stub 路由表,给两个消费方共用:
 * test/dom-schedule-ops.test.mjs(常驻判定)和 test/baseline-schedules.mjs
 * (基线逐字节对拍,非 test 脚本)。
 *
 * 为什么是单独一个**非 test** 模块:对拍脚本要拿同一份 stub 去喂基线树和
 * 当前树,两边才看得到完全一样的响应(t_802e4916)。把它留在 *.test.mjs 里
 * 的话,import 它会把那一整套用例也跑起来。照 test/jobs-fixture.mjs 的形态。
 */

import { rawResponse } from "./dom-harness.mjs";

// 十个字符,放在响应体第 0 字节:V8 的 SyntaxError 只引用它解析失败的前十个
// 字符,放得再靠后就算真漏了也测不出来。
export const C500 = "CANARY500X";

// 4xx 分支的响应体。片段按 r_d72b9562 选：**变异前后都要能被稳定解析**——
// textContent 写入时它原样是一串文字、页面上查不到 #probe-x；innerHTML 写入
// 时 HTML 解析器必然把它变成一个带 id 的 <b> 元素。两种实现下结果都是确定
// 的，这条判定才有判别力。
export const HTML_400 = "<b id=probe-x>bad</b> cron";

const sched = (id, name, enabled) => ({
  id, name, repoFullName: "acme/probe", branches: ["main"],
  timeOfDay: "03:00", timezone: "UTC", delivery: { type: "none" },
  enabled, running: false,
});

// enabled: true ⇒ 按钮写着「停用」⇒ turningOn 为 false ⇒ 文案走 disable 这一支。
export const ONE = [sched("sch_fake_1", "probe-sched", true)];

// 多行:enabled 两种各一条,外加一条 running —— 把 writeActions 的三颗按钮
// 和 running 分支都渲染出来。对拍脚本靠它覆盖 renderSchedules 的表格分支。
export const MANY = [
  sched("sch_fake_1", "probe-a", true),
  sched("sch_fake_2", "probe-b", false),
  Object.assign(sched("sch_fake_3", "probe-c", true), { running: true }),
];

/**
 * 一个 key 同时兜住 GET 列表与三种写方法(runProbe 按前缀匹配),按 req.method
 * 分流。**列表永远健康**,失败只加在写操作上 —— 这样「表格还在、三颗按钮还
 * 能按」在每个 stage 都是前提而不是运气。
 *
 * stage 号是 stub 选择器不是顺序:服务端记住最后被告知的那个,顺序由探针显式
 * 驱动(r_a8a24674)。
 *
 *   1  写操作 503   2  写操作 401   3  写操作 400（体里带 HTML 片段）
 *   10 健康空列表   11 健康多行     其余 健康单行、写操作成功
 */
export function scheduleOpRoutes() {
  return {
    "/api/schedules": (req, state) => {
      if (req.method === "GET") {
        if (state.stage === 10) return [];
        if (state.stage === 11) return MANY;
        return ONE;
      }
      switch (state.stage) {
        // 503 是这条路径最像真的那种失败。
        case 1: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 2: return rawResponse(401, "application/json", '{"error":"nope"}');
        // 3：4xx —— scheduleOpText 四条分支里唯一把服务端文案放上屏的那条。
        case 3: return rawResponse(400, "application/json", JSON.stringify({ error: HTML_400 }));
        default: return {};
      }
    },
  };
}
