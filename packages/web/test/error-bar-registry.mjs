/**
 * 错误条 kind 的测试侧登记表,以及从源码文本里把事实提取出来的几个纯函数。
 *
 * 这个文件不以 .test.mjs 结尾,所以 package.json 的 test 脚本不会把它当测试
 * 跑起来;build.test.mjs 与 render-jobs.test.mjs 都 import 它。先例见
 * dom-harness.mjs、jobs-fixture.mjs。
 *
 * 所有函数一律 (源码字符串 -> 结果),不做任何文件 IO。调用方自己 readFile 真
 * 源码传进来;变异对照把改过的源码字符串喂给同一个函数,于是变异能常驻为仓库
 * 内用例,而真检出的生产文件一个字节不动。
 *
 * 注释里指向别处时一律用函数名加语句特征片段,不写行号(r_161bb0ab)。
 */

/**
 * 错误条 kind 的测试侧登记表 —— 本页面「当前有哪些错误条区块、各自什么归类」
 * 的一份 手写 陈述。
 *
 * 它不是 errorBarKind 那张闭表的副本,也不由它算出来。两边各自独立写下同一件
 * 事,再互相对账:哪一边单独增删,对账就红。拿被测代码去算期望值,等于两边同
 * 时变、永远相等(r_a145da0e)。
 *
 * 三列,一列不多:
 *   kind              —— 区块标识,与 errorBarKind 表里的 key 一字不差
 *   viaJobsErrorText  —— 这个 kind 的失败文案走不走 jobsErrorText。false 的两
 *                        个各有自己的文案函数(jobDetailErrorText /
 *                        scanDetailErrorText),不吃 4xx 透传那一套
 *   authGuard         —— 这个 kind 的读路径 401 守卫是哪一种写法:
 *                        bare / clearing(showJob 清空 el)/
 *                        scanClearing(showScanDetail 清空 body 并复位标题)
 *
 * 刻意 不 带 subject 与 autoRetry。那两样闭表里有一份,render-jobs.test.mjs 的
 * 四分支文案表里还有一份独立手写的期望;这里再抄第三份,维护成本回来了而守护
 * 一点没多。
 *
 * 行的顺序写成闭表的定义序,纯粹为人读着方便:所有对账一律在集合层面做,不依
 * 赖这个顺序。唯一有序的是 build.test.mjs 里 jobsErrorBarHtml 与 jobsErrorText
 * 那两条清单,它们按源码出现序手写,留在原地。
 *
 * 新增一个错误条区块时,这里加一行,别处的对账会告诉你还差哪几处没改。
 */
export const ERROR_BAR_KINDS = [
  { kind: "jobs", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "job-detail", viaJobsErrorText: false, authGuard: "clearing" },
  { kind: "scan-detail", viaJobsErrorText: false, authGuard: "scanClearing" },
  { kind: "tokens", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "project-rules", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "users", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "schedules", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "usage-tokens", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "usage-skill", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "usage-projects", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "usage-runs", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "rulesets-mine", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "rulesets-public", viaJobsErrorText: true, authGuard: "bare" },
  { kind: "rulesets-all", viaJobsErrorText: true, authGuard: "bare" },
];

/** 在 src 里切出 [from, to) 之间那一段;两个锚点任一找不到就抛,不静默返回空串。 */
function sliceBetween(src, from, to, what) {
  const a = src.indexOf(from);
  if (a < 0) throw new Error("anchor gone (" + what + "): " + from);
  const b = src.indexOf(to, a + from.length);
  if (b < 0) throw new Error("end anchor gone (" + what + "): " + to);
  return src.slice(a, b);
}

/**
 * errorBarKind 那张闭表的 key 全集,从 render-jobs.mjs 的 源码文本 读出来。
 *
 * 为什么不调函数问它:errorBarKind 只答「这个 kind 认不认」,答不出「一共有哪
 * 些」。拿登记表里的 kind 逐个去试,闭表偷偷多一行时十四个照样全过 —— 而「闭
 * 表多了一行没人登记」正是双向核对里较难、也较值钱的那一边。
 *
 * 解析是 穷尽式 的,不是「用正则把认得出的捞走」:表体里每一行要么空、要么整
 * 行注释、要么长得正好像一条 kind 冒号大括号的条目,否则原样进 unparsed,由调
 * 用方断言它为空。于是闭表里冒出任何一种这里认不得的写法(展开运算符、跨行的
 * 条目、计算出来的 key)都会变红,而不是被悄悄跳过 —— 跳过就等于把「新增了什
 * 么」这件事瞒下来,整条对账也就白做了。
 *
 * 起点锚点取的是 errorBarKind 的函数签名行,不是 const table 那一行:后者在
 * render-jobs.mjs 里出现两次(另一处是 scheduleOpText 的写操作动词表),拿它当
 * 锚会切错一张表。
 *
 * 已知盲区:如果有人在 const table 这个对象字面量 外面 再往 table 上挂 key,
 * 解析看不见。那样写的一刻闭表就不再是闭表了,而 errorBarKind 自己的
 * hasOwnProperty 成员校验仍然在生产侧守着行为。
 */
export function parseClosedTable(renderJobsSrc) {
  const fn = sliceBetween(
    renderJobsSrc,
    "function errorBarKind(kind) {",
    "\n  };\n",
    "errorBarKind",
  );
  const opener = "\n  const table = {\n";
  const at = fn.indexOf(opener);
  if (at < 0) throw new Error("errorBarKind table opener gone");
  const ROW = /^(?:([a-z][a-z-]*)|"([a-z][a-z-]*)"):\s*\{.*\},$/;
  const keys = [];
  const unparsed = [];
  for (const raw of fn.slice(at + opener.length).split("\n")) {
    const line = raw.trim();
    if (line === "" || line.startsWith("//")) continue;
    const m = ROW.exec(line);
    if (m) keys.push(m[1] || m[2]);
    else unparsed.push(line);
  }
  return { keys, unparsed };
}

/** jobsErrorBarHtml 各调用点的实参原文,按源码出现序。 */
export const barCallArgs = (buildSrc) =>
  [...buildSrc.matchAll(/jobsErrorBarHtml\(([^)]*)\)/g)].map((m) => m[1]);

/** jobsErrorText 各调用点的实参原文,按源码出现序。 */
export const textCallArgs = (buildSrc) =>
  [...buildSrc.matchAll(/jobsErrorText\(([^)]*)\)/g)].map((m) => m[1]);

/** bindUsageBar 的四个绑定:每个 usage kind 配的是哪个 err 变量。 */
export const usageBindings = (buildSrc) =>
  [...buildSrc.matchAll(/bindUsageBar\("([a-z-]+)", (\w+)\)/g)].map((m) => ({
    kind: m[1],
    err: m[2],
  }));

/** jobsErrorBarHtml 各调用点传的 kind;非字面量的原样进 unrecognised。 */
export function barCallKinds(buildSrc) {
  const kinds = [];
  const unrecognised = [];
  for (const a of barCallArgs(buildSrc)) {
    const m = /^"([a-z][a-z-]*)"$/.exec(a);
    if (m) kinds.push(m[1]);
    else unrecognised.push(a);
  }
  return { kinds, unrecognised };
}

/**
 * jobsErrorText 的调用点里出现的 kind 全集。
 *
 * 九个调用点,八个传字面量,还有一个传的是 bindUsageBar 的形参 —— 那一个写点
 * 顶四个 usage 区块。所以这里把它展开成 bindUsageBar 实际绑了哪四个 kind(同
 * 样从源码读,不是手写补上去的)。
 *
 * 特判 只认 USAGE_FANOUT 这一个写法,一个字都不放宽。不写成「非字面量就放过」
 * 是有道理的:真有一天冒出第二个算出来的 kind,放宽版会把它一声不响地吞掉,而
 * 「调用点开始自己算 kind 了」恰恰是那两条有序清单当初要拦的那件事。认不得的
 * 原样进 unrecognised,由调用方断言它为空。
 */
const USAGE_FANOUT = "err, kind";

export function textCallKinds(buildSrc) {
  const fanout = usageBindings(buildSrc).map((b) => b.kind);
  const kinds = [];
  const unrecognised = [];
  for (const a of textCallArgs(buildSrc)) {
    const m = /^\w+, "([a-z][a-z-]*)"$/.exec(a);
    if (m) {
      kinds.push(m[1]);
      continue;
    }
    if (a === USAGE_FANOUT) {
      kinds.push(...fanout);
      continue;
    }
    unrecognised.push(a);
  }
  return { kinds, unrecognised };
}

/**
 * renderSchedules 里那三个行内写按钮(data-run / data-toggle / data-del)那一段。
 *
 * 它们的 401 守卫按 ACTION 分,不按数据源分,跟 kind 无关 —— 读路径的守卫数要
 * 跟登记表对账,就得先把这三个从总数里摘掉。两个锚点各出现一次,任一消失就抛
 * (见 sliceBetween),绝不静默切空。
 */
export const writePathSlice = (buildSrc) =>
  sliceBetween(
    buildSrc,
    "function renderSchedules(schedules) {",
    "async function showScanDetail(id) {",
    "write path",
  );

/** 两个集合的双向差。两边都空 = 相符。 */
export function diffSets(first, second) {
  const A = new Set(first);
  const B = new Set(second);
  return {
    onlyInFirst: [...A].filter((x) => !B.has(x)).sort(),
    onlyInSecond: [...B].filter((x) => !A.has(x)).sort(),
  };
}

/** 登记表里的全部 kind,排好序。 */
export const registryKinds = (registry) => registry.map((r) => r.kind).sort();

/** 登记表里走 jobsErrorText 的那些 kind,排好序。 */
export const viaErrorTextKinds = (registry) =>
  registry.filter((r) => r.viaJobsErrorText).map((r) => r.kind).sort();

/** 登记表说读路径的 401 守卫应当长什么样:总数,以及三种写法各几处。 */
export function guardShape(registry) {
  const n = (g) => registry.filter((r) => r.authGuard === g).length;
  return {
    readTotal: registry.length,
    readBare: n("bare"),
    clearing: n("clearing"),
    scanClearing: n("scanClearing"),
  };
}

/**
 * 变异对照专用:在源码文本里替换恰好出现一次的 needle,不写盘。口径同
 * dom-harness 的 mutate —— 命中次数不是 1 就抛,绝不静默 no-op。
 */
export function subOnce(src, needle, replacement) {
  const n = src.split(needle).length - 1;
  if (n !== 1) throw new Error("变异锚点必须恰好出现 1 次,实际 " + n + " 次:" + needle);
  return src.replace(needle, replacement);
}

/**
 * 把整行注释滤掉,其余逐字不动。口径同 build.test.mjs 的 sliceArrow:行 trim 之
 * 后以 // 开头的整行丢弃,行内尾注释一概不动(那种要真解析词法,本仓至今不需
 * 要)。
 *
 * 为什么源码计数断言都要先过它(r_9d038a56):期望值只该反映代码里的真实定义点
 * 和读者数。有人把一处守卫注释掉而不删,计数照旧成立,断言就从「守卫有几处」退
 * 化成「这串字出现过几次」。
 *
 * 删掉整行后上下两行仍由 join("\n") 隔开,不会拼出新的匹配。
 */
export const stripLineComments = (src) =>
  src
    .split("\n")
    .filter((l) => !l.trim().startsWith("//"))
    .join("\n");

/**
 * 从 build.mjs 源码文本里量出读路径 401 守卫的实际形状,与 guardShape 对账。
 *
 * guardShape 读手写的登记表,这里读源码文本 —— 对账的两边数据来源互相独立,同
 * 住一个文件不改变这一点,别把这个函数读成登记表的一部分(r_a145da0e)。
 *
 * 三个写路径守卫先减掉:它们在 renderSchedules 的行内写按钮里,按 ACTION 分类
 * 而不按数据源分类,不属于任何 kind。
 *
 * 入参要先过 stripLineComments。不在函数内部替调用方滤,是为了让变异对照能用
 * 「滤 / 不滤」同一份计算跑两次,证明滤这一步真的在起作用。
 */
export function measuredGuardShape(src) {
  const compared = 'e.message === "unauthorized"';
  const bare = 'if (e && e.message === "unauthorized") return;';
  const clearing = 'if (e && e.message === "unauthorized") { el.innerHTML = ""; return; }';
  const scanClearing =
    'if (e && e.message === "unauthorized") { body.innerHTML = ""; title.textContent = "扫描结果"; return; }';
  const n = (hay, needle) => hay.split(needle).length - 1;
  const write = writePathSlice(src);
  return {
    readTotal: n(src, compared) - n(write, compared),
    readBare: n(src, bare) - n(write, bare),
    clearing: n(src, clearing),
    scanClearing: n(src, scanClearing),
    // 减法只在写路径里一个 clearing 形态都没有时成立。两个 0 是前提本身,由调用
    // 方断言;混进 writePath 的 clearing 守卫会悄悄改掉上面的算术。
    writeClearing: n(write, clearing),
    writeScanClearing: n(write, scanClearing),
  };
}
