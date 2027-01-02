/**
 * Stub input for the #usage DOM judgements (the /api/usage token tables).
 *
 * A NON-test module on purpose (the `npm test` glob is `test/*.test.mjs`, and
 * `jobs-fixture.mjs` / `users-fixture.mjs` set the precedent): the baseline
 * comparison in `test/baseline-usage.mjs` runs this same routing table against
 * a build of an older commit, and importing a `*.test.mjs` would drag its
 * cases along.
 *
 * ALL FOUR usage endpoints are registered here, and that is load-bearing
 * rather than tidy. `runProbe` matches by the LONGEST registered key and falls
 * through to shorter ones (`dom-harness.mjs`: `p === k || p.startsWith(k+"/")`),
 * so registering only `/api/usage` would silently answer
 * `/api/usage/skill`, `/api/usage/skill/projects` and `/api/usage/skill/runs`
 * from the stage table too — a 500 stage would take all four sections down and
 * "the other three sections still render" could not be judged at all. Nothing
 * would land in `state.unmatched` to say so.
 */
import { rawResponse } from "./dom-harness.mjs";

// Two token rows, one per source, so the healthy case has BOTH tables non-empty
// — the "合计 0 tokens" this round removes is what an empty one prints.
export const ROW_SCHED = {
  bucket: "2026-12-01", source: "schedule", sourceLabel: "USAGEFAKE-夜扫",
  inputTokens: 1000, outputTokens: 200, totalTokens: 1200, runs: 3, estimated: false,
};
export const ROW_TASK = {
  bucket: "2026-12-02", source: "task", sourceLabel: "USAGEFAKE-临时",
  inputTokens: 500, outputTokens: 50, totalTokens: 550, runs: 1, estimated: true,
};

// The other three sections. Each carries a marker of its OWN, so that "this
// section rendered real data" is distinguishable from "this section rendered
// its empty state" — both shapes print the section's heading, and a judgement
// on the heading alone would be green either way.
export const SKILL_ROW = {
  userName: "USAGEFAKE-审", runs: 4, changesReviewed: 4, findings: 7,
  findingsPerRun: 1.75, critical: 0, major: 1, minor: 4, info: 2, cleanFirstPass: 3,
  fixesApplied: 2, fixesProposed: 5, p50ActiveMs: 42000, p90ActiveMs: 90000,
  timedRuns: 4, waitRatio: 0.2, scopeWorking: 2, scopeBranch: 1, scopeWhole: 1,
  projects: 2, activeDays: 3, rulesOwned: 6, rulesHit: 4, lastAt: "2026-12-02T09:30:00Z",
};
// 词表外的严重度。进默认导出的非法值必须过这条判据:
//
//     ({})[v] === undefined   为真
//
// 理由不是洁癖,是 test/baseline-usage.mjs 会拿这同一份 stub 去跑基线提交的
// 产物。基线那版 sevBadge 写的是 SEV_LABEL[sev] || sev,会摸到 Object.prototype;
// HEAD 这版先问 hasOwnProperty。两版对 Object.prototype 上有的键名输出不同,
// 那个脚本就会恒红 —— 红在一件与它无关的事情上。
// 本轮把基线与 HEAD 两版 sevBadge 都按函数签名从各自源码原文切出来跑了一遍:
// critical / major / minor / info / weird / <b>x</b> / blocker / Critical 两版
// 同值(判据为真);constructor / toString / __proto__ / valueOf /
// hasOwnProperty 两版不同值(判据为假)。判据与实测逐个吻合,所以下一个人加样本
// 照这条判据查就够,不必再跑一遍两版对拍。
//
// 选 <b>x</b> 而不是 weird:它同时验到 escHtml 的文本插值点 —— 没转义的话这一
// 格里会多出一个真的 <b> 元素,而徽章的 textContent 会从 <b>x</b> 塌成 x。对
// class 插值点那一半它是不敏感的(属性值在双引号里,尖括号不会让属性提前闭合),
// 那一半的守护在别处,见 dom-usage.test.mjs 里 SEV_ROWS 旁边的说明。
// 不带 data-probe 属性:#usage 的 DOM 用例里有一条在数整节的 [data-probe],
// 样本里带它会让那条假红。
export const BAD_SEV = "<b>x</b>";

export const PROJ_ROW = {
  project: "USAGEFAKE-proj", runs: 4, reviewers: 1, findings: 7,
  critical: 0, major: 1, minor: 4, info: 2,
  // 五行明细,把 projectSection 里 <td>${sevBadge(pr.severity)}</td> 这一格真正
  // 渲染出来 —— 在这之前它是空数组,这张表在每条 DOM 用例里都走空态分支,那个
  // <td> 根本不进 DOM。四个合法值各一行,外加一行词表外的值。
  // 这四个值的权威定义在 packages/server/src/api/rest-api.ts 的
  //     const SEVERITIES: readonly Severity[]
  // —— 点名是它,不是 config.ts 那份(顺序不同),也不是 prompt.ts 开头那个 Set。
  // 这里手写,不跨包去读那个文件(r_b1e2d2fa):一条 web 包的 fixture 去解析另一
  // 个包的 TypeScript,服务端挪个文件它就红,而且红得像 web 坏了。代价写明:服务
  // 端改了词表,这里不会自动变红。
  // 标题都避开了探针按整页子串找的那些标记(USAGEFAKE-*、项目问题汇总、运行明细、
  // 暂无项目数据、暂无运行、合计 0 tokens …) —— 撞上任何一个都会让一条与本轮
  // 无关的判定假绿或假红。
  problems: [
    { severity: "critical", title: "明细行-致命", count: 9, files: ["a/x.ts"] },
    { severity: "major", title: "明细行-严重", count: 7, files: ["a/y.ts", "a/z.ts"] },
    // files 空数组那一行顺带覆盖模板里 || "—" 的回落分支。
    { severity: "minor", title: "明细行-次要", count: 5, files: [] },
    { severity: "info", title: "明细行-提示", count: 3, files: ["b/w.ts"] },
    { severity: BAD_SEV, title: "明细行-词表外", count: 1, files: ["b/v.ts"] },
  ],
};
export const RUN_ROW = {
  // userName, not just project: the project name also appears on the project
  // cards, so it cannot tell the runs section apart from the project one.
  //
  // And the run's project is NOT the project row's project, which matters the
  // moment one of the two sections can fail on its own: with both named
  // "USAGEFAKE-proj", "项目问题汇总 still has its project" stayed true while that
  // section was showing nothing but an error bar — the runs cards were
  // printing the name. Two names, so each marker belongs to exactly one
  // section. (Not a prefix of the other, either: a substring search would put
  // the ambiguity straight back.)
  userName: "USAGEFAKE-运行人", project: "USAGEFAKE-runproj", scope: "working",
  at: "2026-12-02T10:00:00Z", critical: 0, major: 1, minor: 0, info: 0,
  activeMs: 42000, durationMs: 60000,
  // 同上,对的是 runsSection 里 <td>${sevBadge(f.severity)}</td> 那一格。两张表
  // 各有自己的五行,不共用一份:这两处是两个独立的渲染点,交叉验证(只回退其中
  // 一处)要求各自有完整的自有证据(r_a6b648c4)。
  // 标题写「运行项-」而不是「运行明细-」:后者含探针用来认区块标题的「运行明细」
  // 四个字(dom-probes.mjs 的 runsHead),而有两条用例断言它为 false。
  findings: [
    { severity: "critical", filePath: "a/x.ts", line: 12, title: "运行项-致命", detail: "明细说明一" },
    { severity: "major", filePath: "a/y.ts", title: "运行项-严重", suggestion: "建议一" },
    // filePath 空串那一行覆盖模板里 || "—" 的回落分支。
    { severity: "minor", filePath: "", title: "运行项-次要" },
    { severity: "info", filePath: "b/w.ts", line: 3, title: "运行项-提示" },
    { severity: BAD_SEV, filePath: "b/v.ts", title: "运行项-词表外" },
  ],
};

// The 4xx branch passes the server's own wording through. No double quote in
// the payload: the same text has to survive a textContent write and, under the
// mutation, an innerHTML one, and the judgement must not hinge on how the
// parser recovers from an attribute closed early (r_d72b9562).
export const C4XX = "<b data-probe=x>BOOM</b>";

// Canaries for the 5xx body: a made-up address and a made-up token, at byte 0
// (V8 quotes only the first ten characters of what it failed to parse).
export const CANARY_MAIL = "canary@example.invalid";
export const CANARY_TOK = "ghp_CANARYCANARYCANARYCANARY1234";
// The credential-bearing 4xx detail. 4xx is the ONLY branch that carries the
// server's detail into the wording, so it is the only one on which a redaction
// judgement can tell a redacting build from a non-redacting one.
export const SECRET_URL = "https://u:ghp_SECRET@host/repo.git";
export const NOT_JSON = CANARY_MAIL + " <!DOCTYPE html><html>proxy</html>";

// The page polls /api/jobs; an unanswered route would paint a different
// section's error bar over the DOM under judgement. `canaries` is how the
// probe learns what to look for — it cannot import this module.
export const USAGE_CFG = { jobs: [], canaries: [CANARY_MAIL, CANARY_TOK, "ghp_SECRET"] };

/**
 * `seen` is an optional array the caller passes in to get a REQUEST LOG back.
 *
 * `runProbe` answers `{...parseDump, rawHtml, unmatched, error}` and no request
 * trail, and `unmatched` has no discriminating power here: all four usage
 * paths are registered, so a request the page did NOT make leaves no trace at
 * all. The two judgements that turn on which requests were issued — "a 401
 * stops before the other three" and "a healthy render asks each endpoint
 * exactly once" — read this array instead. Entries are `"<stage> <pathname>"`,
 * because the stage is something only the probe knows.
 *
 * Kept in this closure rather than added to `dom-harness.mjs`: zero change to
 * the shared facility, zero regression surface for the other DOM suites.
 *
 * Stage numbers are stub selectors, sticky, and set by the probe out loud via
 * /__probe/stage?s=N — never advanced by counting requests (r_a8a24674).
 *
 *   1 healthy, both tables non-empty · 2 a 200 that really is empty
 *   3 500 with the canaries · 4 403 with an injection payload
 *   5 a 2xx that is not JSON · 6 400 with no detail at all
 *   7 403 whose detail carries a credential · 8/9 the retry pair (503, healthy)
 *   10 401 — last of the ROOT-only stages, because api() clears the token and
 *      raises the login gate.
 *
 * Stages 11 and up fail the three SUB endpoints instead; see SUB_FAIL. They
 * were appended rather than inserted on purpose: 1..10 keep their meaning byte
 * for byte, so the ten resident cases and the two stages baseline-usage.mjs
 * compares did not have the ground moved under them.
 *
 * Stage 30 is different again: nothing fails, two of the sub endpoints just
 * answer with prototype-key severities instead. See PROTO_AT, which also says
 * why the number is 30.
 */
// Which of the three sub endpoints fail, and with what, per stage. A stage
// that is not listed here leaves all three healthy — which is what keeps
// stages 1..10 behaving exactly as they did before these rows existed.
//
//   11 skill alone · 12 projects alone · 13 runs alone — one failure at a
//      time is what shows that a bar covers ITS OWN section and no other.
//   14 all three plus a 500 on the root: four bars at once, which is the only
//      shape that can show the ids are not crossed.
//   15 all four 503 · 16 all four healthy — the retry pair.
//   17 / 18 / 19 a 401 on skill / projects / runs. Each has to be the LAST
//      stage of its own run: api() clears the token and nulls `me` on a 401,
//      so isAdmin() is false from then on and no later stage could issue the
//      admin requests at all. Hence three runs, not one.
const SUB_FAIL = {
  11: { skill: 500 },
  12: { projects: 500 },
  13: { runs: 500 },
  14: { skill: 500, projects: 500, runs: 500 },
  15: { skill: 503, projects: 503, runs: 503 },
  17: { skill: 401 },
  18: { projects: 401 },
  19: { runs: 401 },
};

// 原型上的键名那一档。单独一个 stage,而且这两组替身行**不进默认导出** ——
// test/baseline-usage.mjs 拿同一份 stub 去驱动基线提交的产物,基线那版 sevBadge
// 对 Object.prototype 上有的键会回显函数源码,两版输出不同,那个脚本就会恒红。
// 判据见 BAD_SEV 旁边那段。
//
// 编号 30,不是待办条目写的 20:dom-rulesets.test.mjs 的 seed 运行以
// `{...rulesetRoutes(seen), ...usageRoutes()}` 复用本文件,而它的探针会把 stage
// 设到 20 和 13(RULESETS_SEED_PROBE 的两轮 target)。stage 是 runProbe 里的一份
// state,两张 stage 表共用它,所以 20 会在一次与本轮无关的运行里把这些行端上去。
// 那一轮眼下恰好不会在 stage 20 下重渲染 #usage,但那是靠「恰好」成立的。实测全
// 仓 fixture 用到的最大 stage 是 23(rulesets-fixture),30 留足余量。
//
// 挂在 USAGE_SECTIONS_PROBE 末尾,不挂 USAGE_PROBE:后者的 s10 是 401,api() 在
// 401 上清 token 并把 me 置空,isAdmin() 此后恒假,两个 admin-only 端点再也发不
// 出请求 —— 和 17/18/19 各自独占一次 run 是同一条理由。
const PROTO_PROBS = [
  { severity: "constructor", title: "词表外-原型一", count: 2, files: ["p/a.ts"] },
  { severity: "toString", title: "词表外-原型二", count: 1, files: ["p/b.ts"] },
];
const PROTO_FINDINGS = [
  { severity: "constructor", filePath: "p/a.ts", line: 1, title: "词表外-原型一" },
  { severity: "toString", filePath: "p/b.ts", line: 2, title: "词表外-原型二" },
];
// stage -> { 端点 key: 这一 stage 专属的 body }。表里没有的 stage 一律拿 sub()
// 原本那份 body,所以 1..19 的行为逐字节没动。两个 title 刻意不含 constructor /
// toString 字样:用例要断言整张卡片的 HTML 不含函数源码,title 里混进这两个词会
// 让后人读不清哪个断言在守什么。
const PROTO_AT = {
  30: {
    projects: { rows: [{ ...PROJ_ROW, problems: PROTO_PROBS }] },
    runs: { runs: [{ ...RUN_ROW, findings: PROTO_FINDINGS }] },
  },
};

/**
 * `opts.skillScope` picks what /api/usage/skill reports as its scope. It is an
 * option here rather than a route the caller overrides from the test, and that
 * is deliberate: an override would replace the function that writes to `seen`
 * AND the one that consults SUB_FAIL, so the non-admin run would silently stop
 * logging its requests and stop being able to fail that endpoint — both
 * failures look exactly like the thing under judgement ("the request was never
 * issued", "no bar was painted").
 */
export function usageRoutes(seen, opts) {
  const skillScope = (opts && opts.skillScope) || "all";
  const log = (state, url) => { if (seen) seen.push(state.stage + " " + url.pathname); };
  const sub = (key, body) => (_req, state, url) => {
    log(state, url);
    const st = (SUB_FAIL[state.stage] || {})[key];
    // 失败优先:PROTO_AT 只在这一 stage 没被 SUB_FAIL 判死时才有机会上场,
    // 所以 1..19 走的还是原来那条 return body。
    if (!st) return (PROTO_AT[state.stage] || {})[key] || body;
    return rawResponse(st, "application/json", JSON.stringify({ error: st === 401 ? "nope" : "down" }));
  };
  // Written longest-first to make the prefix matching visible to the next
  // reader; the harness sorts by length itself, so the order is not relied on.
  return {
    "/api/usage/skill/projects": sub("projects", { rows: [PROJ_ROW] }),
    "/api/usage/skill/runs": sub("runs", { runs: [RUN_ROW] }),
    "/api/usage/skill": sub("skill", { rows: [SKILL_ROW], scope: skillScope }),
    // scope defaults to "all" rather than "self": the probe user is an admin (the
    // harness's default /api/auth/me answers role "admin"), and the server
    // sets scope from exactly that — rest-api.ts's /api/usage/skill handler
    // reads `admin ? "all" : "self"`. A fixture that answered "self" to an
    // admin would put the success heading and the failure heading in
    // disagreement for a reason that exists nowhere but in this file.
    // The three above are healthy on every stage 1..10; from 11 on, SUB_FAIL
    // decides. The root endpoint's own switch is below.
    "/api/usage": (_req, state, url) => {
      log(state, url);
      switch (state.stage) {
        case 1: return { rows: [ROW_SCHED, ROW_TASK] };
        case 2: return { rows: [] };
        case 3:
          return rawResponse(
            500, "application/json",
            JSON.stringify({ error: CANARY_MAIL + " " + CANARY_TOK }),
          );
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5: return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
        case 6: return rawResponse(400, "application/json", JSON.stringify({}));
        case 7: return rawResponse(403, "application/json", JSON.stringify({ error: SECRET_URL }));
        case 8: return rawResponse(503, "application/json", JSON.stringify({ error: "down" }));
        case 9: return { rows: [ROW_SCHED, ROW_TASK] };
        case 10: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        // 11..13 keep the root healthy: exactly one section is down, and the
        // other three — token tables included — have to go on rendering.
        case 11: case 12: case 13: return { rows: [ROW_SCHED, ROW_TASK] };
        // 14: all four down at once, with the canaries on the root so the
        // existing redaction judgement still has something to read.
        case 14:
          return rawResponse(
            500, "application/json",
            JSON.stringify({ error: CANARY_MAIL + " " + CANARY_TOK }),
          );
        case 15: return rawResponse(503, "application/json", JSON.stringify({ error: "down" }));
        // 16 is the healthy half of the retry pair; 17..19 keep the root
        // healthy so the 401 under judgement is unambiguously the sub one.
        case 16: case 17: case 18: case 19: return { rows: [ROW_SCHED, ROW_TASK] };
        // 30: 三个 sub 全健康,其中两个端上原型键明细;root 照常有数据,这样
        // 这一档里唯一的变量就是那两张明细表的严重度列。
        case 30: return { rows: [ROW_SCHED, ROW_TASK] };
        default: return { rows: [] };
      }
    },
  };
}
