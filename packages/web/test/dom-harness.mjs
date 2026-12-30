/**
 * A repo-local DOM harness: it drives the REAL `dist/index.html` in a headless
 * Chrome and reads the DOM back, so the renderers in `scripts/build.mjs` and
 * `src/render-jobs.mjs` can be asserted on at RUNTIME instead of by grepping
 * their source.
 *
 * Why this exists: most of the page is an inline `<script>` inside a template
 * literal. A source-string assertion there can only catch "this line is gone";
 * it cannot catch "this line moved somewhere that no longer runs". The two
 * judgements this harness was built for (`test/dom.test.mjs`) are exactly that
 * kind: HTML escaping at one call site, and a cache invalidation on account
 * switch. Both have a mutation that leaves every existing assertion green.
 *
 * Shape of a run:
 *   1. copy `scripts/` + `src/` into a temp tree (never the repo's own `dist/`,
 *      which `build.test.mjs` deletes and rebuilds concurrently),
 *   2. optionally mutate the copy (negative controls),
 *   3. run the real build in the copy,
 *   4. serve the build output plus stub `/api/*` from `node:http` on 127.0.0.1,
 *   5. open it in headless Chrome with a probe `<script>` appended,
 *   6. read the probe's result back out of `--dump-dom`.
 *
 * Zero npm dependencies: everything here is a node builtin plus a Chrome that
 * may or may not be installed. No browser → the tests skip loudly, unless
 * RP_DOM_REQUIRED=1 or CI=true, which turns "no browser" into a failure.
 *
 * This file is deliberately NOT named `*.test.mjs`: `npm test` globs
 * `test/*.test.mjs`, and this one holds no tests (same trick as
 * `test/jobs-fixture.mjs`).
 */
import { strict as assert } from "node:assert";
import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileP = promisify(execFile);
const HERE = dirname(fileURLToPath(import.meta.url));
const WEB_ROOT = dirname(HERE); // packages/web

/** Where a Chrome/Chromium usually lives, in the order we try them. */
export const CHROME_CANDIDATES = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/google-chrome-stable",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
];

/**
 * The browser to drive, or `null` when there is none.
 *
 * `CHROME_PATH` (the name puppeteer and lighthouse use) overrides the search.
 * Once it is set it is the ONLY thing consulted: pointing it at a file that
 * does not exist must yield `null`, because that is how the skip/force
 * behaviour is demonstrated without editing code. An empty value reads as
 * "not set".
 */
export function findChrome() {
  const override = process.env.CHROME_PATH;
  if (override) return existsSync(override) ? override : null;
  for (const c of CHROME_CANDIDATES) if (existsSync(c)) return c;
  return null;
}

/** Is the harness in "a missing browser is a failure" mode? */
export function domForced() {
  // RP_DOM_REQUIRED has exactly ONE "on" value: "1". Anything else non-empty
  // is a mistake and fails loudly, right here.
  //
  // The comment this replaces claimed the strict compare stopped a mistyped
  // value from "silently falling back to skip". It did the opposite: measured
  // on 37256da, `RP_DOM_REQUIRED=true` skipped all five cases in dom.test.mjs
  // without a word (fu_20ba5263). An empty value still reads as "not set" —
  // `RP_DOM_REQUIRED=` is how a shell unsets it, the same rule CHROME_PATH
  // uses. `CI=true` stays a separate, standard signal and is NOT validated
  // here: the platform sets it, a person does not type it.
  const raw = process.env.RP_DOM_REQUIRED;
  if (raw !== undefined && raw !== "" && raw !== "1") {
    assert.fail(
      `RP_DOM_REQUIRED 无法识别的取值 ${JSON.stringify(raw)}:只接受 "1"(强制执行) 或不设置/空(默认档)。` +
        `不按「未设置」处理 —— 那正是 fu_20ba5263 要消掉的静默回落。`,
    );
  }
  return raw === "1" || process.env.CI === "true";
}

const SKIPPED_JUDGEMENTS =
  "J1 错误列转义 / J3 PR 标题转义 / J2 换账号令牌失效 / " +
  "#tokens 分段错误态(8 个阶段) / #tokens 重试按钮真点击 / " +
  "#rulesets 项目必选规则失败态(8 个阶段:正常 / 真空 / 500 / 4xx 注入 / " +
  "非 JSON / 重试真点击 / 401) / #rulesets 两条阴性对照 / " +
  "#users 用户列表失败态(9 个阶段:正常 / 真空 / 500 / 403 注入 / 非 JSON / " +
  "重试真点击 / 改角色失败叠加 / 401) / #users IdP 托管与 viewer 两次独立 boot / " +
  "#users 响应体 canary / #users 六条阴性对照 / " +
  "#schedules 加载失败态(12 个阶段:503 / 4xx / 4xx 空 detail / 非法 JSON / " +
  "断网 / 恢复 / 空列表阴性对照 / 不推进 jobs 退避 / 双错误条同屏 / 401) / " +
  "#schedules 重试按钮真点击 / 十六条阴性对照 / " +
  "#detail 任务详情失败态(12 个阶段:正常渲染 / 500 / 连续失败不重建 / 404 恶意 id / " +
  "403 注入 / 非 JSON / 断网 / 含 # 的 id 不被截断 / 恢复 / 换任务后重试改绑 / " +
  "重试真点击 / 401 清空面板) / #detail 不推进 jobs 退避 / #detail 六条阴性对照 / " +
  "探针完成标记自检 / raw 响应哨兵自检";

function searchedPaths() {
  const override = process.env.CHROME_PATH;
  if (override) return [`CHROME_PATH=${override}`];
  return ["CHROME_PATH=(未设置)", ...CHROME_CANDIDATES];
}

/**
 * The one gate every DOM case opens with:
 *
 *   const gate = domGate(t); if (!gate) return;
 *
 * Returns `{ chrome }` when there is a browser. Otherwise it fails the test in
 * forced mode, or skips it — loudly — in the default mode. The notice goes to
 * stderr: `node --test` writes TAP on stdout and a reporter can swallow
 * anything mixed into it.
 */
export function domGate(t) {
  const chrome = findChrome();
  if (chrome) return { chrome };
  const where = searchedPaths().map((p) => `  ${p}`).join("\n");
  if (domForced()) {
    assert.fail(
      `RP_DOM_REQUIRED=1 / CI=true 要求 DOM 判定必须实跑，但未找到可用的 Chrome/Chromium。已查找：\n${where}\n` +
        `本应执行的判定：${SKIPPED_JUDGEMENTS}\n` +
        `用 CHROME_PATH=/path/to/chrome 指定浏览器，或在没有浏览器的环境里不要设 RP_DOM_REQUIRED / CI。`,
    );
  }
  console.error(
    `\n================= DOM 判定已跳过 =================\n` +
      `未找到可用的 Chrome/Chromium。已查找：\n${where}\n` +
      `本次跳过的判定：${SKIPPED_JUDGEMENTS}\n` +
      `要强制执行请设 RP_DOM_REQUIRED=1（找不到 Chrome 将直接失败），或用 CHROME_PATH 指定浏览器。\n` +
      `单独跑：npm run test-dom\n` +
      `==================================================\n`,
  );
  t.skip("no Chrome/Chromium — see the notice on stderr");
  return null;
}

/**
 * A throwaway copy of the buildable source tree.
 *
 * The layout has to be `<dir>/scripts/build.mjs` + `<dir>/src/render-jobs.mjs`:
 * build.mjs derives its root as `dirname(dirname(import.meta.url))`, so one
 * directory level short and the output lands somewhere else entirely.
 *
 * `tag` goes into the directory name — `$TMPDIR` can be shared with other
 * sessions on the same machine, so generic names are a hazard.
 */
export async function makeTree(tag) {
  const dir = await mkdtemp(join(tmpdir(), `rp_dom_${tag}_`));
  const scripts = join(dir, "scripts");
  const src = join(dir, "src");
  await cp(join(WEB_ROOT, "scripts"), scripts, { recursive: true });
  await cp(join(WEB_ROOT, "src"), src, { recursive: true });
  return {
    dir,
    scripts,
    src,
    dist: join(dir, "dist"),
    buildMjs: join(scripts, "build.mjs"),
    renderJobs: join(src, "render-jobs.mjs"),
    cleanup: () => rm(dir, { recursive: true, force: true }),
  };
}

/** `function NAME(` / `async function NAME(` at the head of a line. */
const FN_DECL = /^([ \t]*)(?:async[ \t]+)?function[ \t]+([A-Za-z0-9_$]+)[ \t]*\(/;

/**
 * Where the named function's text starts and ends inside `src`.
 *
 * This is NOT a parser, and it does not try to be one: build.mjs's page script
 * is a template literal full of other template literals, regexes and HTML, so
 * counting braces goes wrong on the first `<pre>`. It is a line-shaped rule,
 * and the two facts it rests on were measured on this checkout rather than
 * assumed: every declaration sits at its own indent with nothing nested deeper
 * (build.mjs 54, render-jobs.mjs 23, zero nested), and every multi-line
 * function closes with a line that is exactly that indent plus `}`
 * (46/46 and 23/23).
 *
 * The obvious alternative — stop at the first line whose indent is <= the
 * declaration's — is NOT equivalent and is wrong here: renderIntegrations
 * prints a <pre> whose lines have to start in column zero, and that rule cuts
 * the function off a third of the way in. Matching the closing line's SHAPE
 * walks straight past them.
 *
 * The two ways this can be wrong are not equally bad. Stopping short can only
 * ever produce a loud "0 occurrences" from the caller below. Running long is
 * the dangerous one — a needle that lives in the NEXT function would be
 * rewritten while the caller believes it named this one — so it is checked for
 * explicitly instead of being left to luck.
 */
function locateFunction(src, name) {
  const lines = src.split("\n");
  const hits = [];
  for (let i = 0; i < lines.length; i++) {
    const m = FN_DECL.exec(lines[i]);
    // Compare the captured name instead of building a regex out of `name`:
    // `$` is a legal identifier character and a regex metacharacter, and a
    // prefix like `load` must not match `loadSchedules`.
    if (m && m[2] === name) hits.push({ i, pad: m[1] });
  }
  assert.equal(
    hits.length,
    1,
    `作用域函数 ${name} 的声明必须恰好出现 1 次，实际 ${hits.length} 次`
      + (hits.length ? `：${hits.map((h) => `第 ${h.i + 1} 行`).join(" / ")}` : ""),
  );

  const { i: start, pad } = hits[0];
  const head = lines[start];
  const close = pad + "}";
  let end = start;

  // A one-liner (`function token() { return …; }`) closes on its own line.
  if (!(/\}[ \t]*$/.test(head) && !/\{[ \t]*$/.test(head))) {
    end = -1;
    for (let j = start + 1; j < lines.length; j++) {
      if (lines[j] === close) { end = j; break; }
    }
    assert.notEqual(end, -1, `找不到函数 ${name} 的结束行（期望一行恰为 ${JSON.stringify(close)}）`);
    for (let j = start + 1; j < end; j++) {
      const m = FN_DECL.exec(lines[j]);
      if (m && m[1].length <= pad.length) {
        assert.fail(
          `切片越过了函数 ${name} 的结尾：第 ${j + 1} 行是同级函数 ${m[2]} 的声明，`
            + `说明 ${name} 的结束行不是 ${JSON.stringify(close)}`,
        );
      }
    }
  }

  const offs = [];
  let acc = 0;
  for (const l of lines) { offs.push(acc); acc += l.length + 1; }
  // `to` stops before the closing line's newline, so a needle that ends in \n
  // still matches anywhere except on that last line itself.
  return { from: offs[start], to: offs[end] + lines[end].length, firstLine: start + 1, lastLine: end + 1 };
}

/**
 * Edit one exact string in a copied file (negative controls only — never the
 * repo's own sources).
 *
 * The occurrence count is asserted rather than assumed: a mutation that landed
 * on a different line than intended, or on none at all, would make the control
 * prove nothing while still looking like it ran.
 *
 * `needle` may be a plain string (the whole file has to contain it exactly
 * once) or `{ scope, needle }`, which narrows both the count and the rewrite to
 * the body of the named function. The second form exists because the page
 * script repeats itself on purpose: the 401 guard
 * `if (e && e.message === "unauthorized") return;` is byte-identical in fifteen
 * places, so without a scope every control that wants it has to drag the next
 * line or two along just to be unique — and then a new section that copies the
 * same catch silently breaks an unrelated control's anchor (r_ad8f9627).
 */
export async function mutate(file, needle, replacement) {
  const spec = typeof needle === "string" ? { scope: "", needle } : needle;
  assert.equal(typeof spec.needle, "string", "mutate() 的锚点必须是字符串或 { scope, needle } 对象");
  const src = await readFile(file, "utf8");

  if (!spec.scope) {
    const n = src.split(spec.needle).length - 1;
    assert.equal(n, 1, `变异锚点必须恰好出现 1 次，实际 ${n} 次：${spec.needle}`);
    await writeFile(file, src.replace(spec.needle, replacement), "utf8");
    return;
  }

  const at = locateFunction(src, spec.scope);
  const body = src.slice(at.from, at.to);
  const n = body.split(spec.needle).length - 1;
  assert.equal(
    n,
    1,
    `变异锚点在函数 ${spec.scope}（第 ${at.firstLine}–${at.lastLine} 行）内必须恰好出现 1 次，`
      + `实际 ${n} 次：${spec.needle}`,
  );
  await writeFile(file, src.slice(0, at.from) + body.replace(spec.needle, replacement) + src.slice(at.to), "utf8");
}

/** Run the real build inside a tree; answers the path of its index.html. */
export async function buildTree(tree) {
  await execFileP(process.execPath, [tree.buildMjs]);
  return join(tree.dist, "index.html");
}

const NO_CONTENT = Symbol("204");
const RAW = Symbol("raw");

/**
 * A route that answers with a raw HTTP response instead of a JSON value:
 *
 *   "/api/tokens": () => rawResponse(500, "application/json", '{"error":"…"}')
 *
 * This is "the backend failed", which is a thing the page has to survive. It
 * is NOT "the stub broke" — that is the catch in the server below, which
 * records the path in `state.unmatched`, and every DOM case asserts
 * `unmatched` is empty. Borrowing that 500 would make any backend-failure
 * case red by construction, so the two have separate branches on purpose.
 */
export function rawResponse(status, contentType, body) {
  return { [RAW]: true, status, contentType, body };
}

/**
 * What each `cfg.mePlan` entry makes /api/auth/me answer.
 *
 * "net" is listed but never served: a rejected fetch cannot be produced from
 * this side (t_f2ce8e98 — Chrome retries a reset idempotent GET by itself, so
 * socket.destroy() may never reach the page's JS at all), so BOOT_PREAMBLE
 * intercepts those attempts in the browser and this entry only exists so that
 * a plan reads as a whole sequence. Reaching it means the interception missed,
 * which is worth a loud failure rather than a quiet 200.
 */
const ME_STEPS = {
  ok: () => ({
    user: { id: "u_probe", handle: "probe-admin", name: "Probe Admin", role: "admin" },
    rolesManagedExternally: false,
  }),
  401: () => rawResponse(401, "application/json", JSON.stringify({ error: "unauthorized" })),
  403: () => rawResponse(403, "application/json", JSON.stringify({ error: "forbidden: requires 'viewer'" })),
  404: () => rawResponse(404, "application/json", JSON.stringify({ error: "not found" })),
  429: () => rawResponse(429, "application/json", JSON.stringify({ error: "slow down" })),
  500: () => rawResponse(500, "application/json", JSON.stringify({ error: "down" })),
  503: () => rawResponse(503, "application/json", JSON.stringify({ error: "down" })),
  // A 2xx whose body is not JSON: a captive portal, a WAF, a proxy error page.
  html: () => rawResponse(200, "text/html; charset=utf-8", "<!doctype html><title>proxy</title>"),
  net: () => {
    throw new Error("mePlan 的 net 必须由 BOOT_PREAMBLE 在页面侧截下,不该到达服务端");
  },
};

/**
 * The stub API the page boots against. Every request the page can make needs
 * an answer: a missing one takes `api()` down its failure branch and paints an
 * error bar over the very DOM being judged.
 *
 * `/__probe/stage?s=N` is the harness's own channel, not something the page
 * ever calls. It moves the skill-token stub onto the next token, which is how
 * "the account just changed" is said out loud in the probe instead of being
 * hidden in a request counter on this side.
 */
function defaultRoutes(cfg) {
  const skillTokens = cfg.skillTokens || [""];
  return {
    "/api/auth/me": (_req, state) => {
      // A per-attempt script, written out by the CASE (cfg.mePlan) and
      // consumed in order. This is NOT "advance a stage when the page asks
      // again": what r_a8a24674 rules out is a server that INFERS the page's
      // progress from a counter it keeps to itself, so that the test's intent
      // lives in the stub and a slipped sequence passes quietly. Here the
      // sequence is written beside the assertions that read it, /api/auth/me
      // has exactly one consumer in the page (init(), measured), and how many
      // times it asked is itself one of this round's assertions — so a
      // sequence that slips turns a case RED rather than green.
      //
      // Past the end of the plan the last entry repeats, so a case that wants
      // "503 forever" writes one entry rather than three.
      const plan = cfg.mePlan || ["ok"];
      const step = plan[Math.min(state.meSeen, plan.length - 1)];
      state.meSeen++;
      // A closed table with a membership check, not a free-form switch: an
      // unknown step must be refused loudly rather than fall through to a
      // default that silently makes the case test something else. The regex
      // alone would let `constructor` and the other prototype keys through.
      assert.ok(/^[a-z0-9]+$/.test(step), `mePlan step 形状非法: ${step}`);
      assert.ok(
        Object.prototype.hasOwnProperty.call(ME_STEPS, step),
        `mePlan 里有不认识的 step: ${step}`,
      );
      return ME_STEPS[step]();
    },
    "/api/jobs": () => cfg.jobs || [],
    "/api/schedules": () => [],
    "/api/auth/skill-token": (_req, state) => ({
      kind: "admin",
      token: skillTokens[state.stage - 1] ?? "",
      configured: true,
    }),
    "/__probe/stage": (_req, state, url) => {
      state.stage = Number(url.searchParams.get("s")) || 1;
      return NO_CONTENT;
    },
  };
}

/**
 * Serve a page, open it in Chrome, read the probe's answer back.
 *
 * Returns `{ done, title, result, rawHtml, unmatched, error }`.
 *
 * `done` is the ONLY thing that says a run finished: the probe sets
 * `document.title = "PROBE_DONE"` after its last await settles. `--dump-dom`
 * dumps whatever the DOM looks like when the virtual clock runs out, which may
 * be before the probe got anywhere — and a probe that never ran reports no
 * failures at all. Assert `done` first, always, including in negative controls
 * (see `test/dom.test.mjs`).
 *
 * `result` is parsed out of the `<pre id="rp-probe">` ELEMENT, not grepped out
 * of the dump: the dump also contains the probe's own source text, so any
 * substring search for `rp-probe` matches unconditionally.
 */
export async function runProbe(opts) {
  const { chrome, html, probe } = opts;
  const cfg = opts.cfg || {};
  const budget = opts.budget || 8000;

  // The same check build.mjs makes on the inlined render functions: '</script'
  // anywhere in here would cut the script short and the probe would never run.
  assert.ok(!/<\/script/i.test(probe), "探针源码不得含 '</script'");
  const cfgJson = JSON.stringify(cfg);
  assert.ok(!/<\/script/i.test(cfgJson), "探针配置 JSON 不得含 '</script'");

  // Config travels through `window.__RP_PROBE_CFG__` rather than being spliced
  // into the probe text, so the probe source stays a static string.
  let page =
    html +
    `\n<script>window.__RP_PROBE_CFG__ = ${cfgJson};</script>\n` +
    `<script>\n${probe}\n</script>\n`;

  // `opts.preamble`: browser code that runs BEFORE the page's own inline
  // script, with `opts.bootCfg` on window ahead of it.
  //
  // The probe <script> is appended after the page, which means init() has
  // already fired its first /api/auth/me by the time a probe gets to run: a
  // probe cannot wrap window.fetch in time and cannot watch a boot that is
  // already under way, and /__probe/stage cannot move a stage for a request
  // that has gone. A preamble goes in before </head>, ahead of everything the
  // page does, which is the only place boot itself can be set up from.
  //
  // Seeding the SESSION does not need one: `hash: "#rp_session=…"` is read by
  // consumeAuthFragment inside init(), which is how every other case here
  // arrives logged in, and it keeps r_7b2f33ca's rule that the page's own load
  // path is what reads the state.
  if (opts.preamble) {
    assert.ok(!/<\/script/i.test(opts.preamble), "preamble 源码不得含 '</script'");
    const bootJson = JSON.stringify(opts.bootCfg || {});
    assert.ok(!/<\/script/i.test(bootJson), "bootCfg JSON 不得含 '</script'");
    const n = page.split("</head>").length - 1;
    assert.equal(n, 1, `产物里 </head> 必须恰好 1 处,实际 ${n} 处`);
    page = page.replace(
      "</head>",
      `<script>window.__RP_BOOT_CFG__ = ${bootJson};</script>\n` +
        `<script>\n${opts.preamble}\n</script>\n</head>`,
    );
  }

  const state = { stage: 1, meSeen: 0, unmatched: [] };
  const routes = { ...defaultRoutes(cfg), ...(opts.routes || {}) };
  const prefixes = Object.keys(routes).sort((a, b) => b.length - a.length);

  const srv = createServer((req, res) => {
    const url = new URL(req.url, "http://127.0.0.1");
    const p = url.pathname;
    if (!p.startsWith("/api") && !p.startsWith("/__probe")) {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(page);
      return;
    }
    const key = prefixes.find((k) => p === k || p.startsWith(k + "/") || p.startsWith(k + "?"));
    if (!key) {
      state.unmatched.push(p);
      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "no stub" }));
      return;
    }
    let out;
    try {
      out = routes[key](req, state, url);
    } catch (e) {
      state.unmatched.push(`${p} (stub threw: ${e && e.message})`);
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "stub failed" }));
      return;
    }
    if (out === NO_CONTENT) {
      res.writeHead(204);
      res.end();
      return;
    }
    if (out && out[RAW]) {
      // Nothing here touches state.unmatched: a backend that answered 500 is
      // the scenario, not a hole in the stub.
      res.writeHead(out.status, { "content-type": out.contentType });
      res.end(out.body);
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify(out));
  });

  let profile = null;
  try {
    await new Promise((resolve, reject) => {
      srv.once("error", reject);
      srv.listen(0, "127.0.0.1", resolve);
    });
    const { port } = srv.address();
    profile = await mkdtemp(join(tmpdir(), "rp_dom_profile_"));
    const url = `http://127.0.0.1:${port}/${opts.hash || ""}`;
    let rawHtml = "";
    let error = null;
    try {
      const { stdout } = await execFileP(
        chrome,
        [
          "--headless=new",
          "--disable-gpu",
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-extensions",
          `--user-data-dir=${profile}`,
          // Bigger is NOT better: this budget also decides how many times the
          // page's own `setInterval(refresh, 5000)` fires mid-probe. 8000 lets
          // it fire once, which is what a real page does too.
          `--virtual-time-budget=${budget}`,
          "--dump-dom",
          url,
        ],
        // A wall-clock guard against a browser that hung, not a budget:
        // how much PAGE time elapses is --virtual-time-budget's job. 60s
        // was not enough headroom once this suite grew past a handful of
        // launches — a cold start on a loaded machine crossed it and
        // reported as 'the probe never finished', which is a false red for
        // a judgement that is fine. Raising it costs nothing when Chrome
        // behaves (a warm run here is well under a second).
        { maxBuffer: 64 * 1024 * 1024, timeout: 180_000 },
      );
      rawHtml = stdout;
    } catch (e) {
      error = String((e && e.message) || e);
      rawHtml = (e && e.stdout) || "";
    }
    return { ...parseDump(rawHtml), rawHtml, unmatched: state.unmatched, error };
  } finally {
    await new Promise((resolve) => srv.close(resolve));
    if (profile) await rm(profile, { recursive: true, force: true });
  }
}

/** Pull `<title>` and the `<pre id="rp-probe">` payload out of a DOM dump. */
export function parseDump(rawHtml) {
  const tm = /<title>([^<]*)<\/title>/.exec(rawHtml);
  const title = tm ? tm[1] : null;
  const pm = /<pre id="rp-probe">([\s\S]*?)<\/pre>/.exec(rawHtml);
  let result = null;
  if (pm) {
    // The probe percent-encodes its JSON. Writing raw JSON into a text node
    // would come back HTML-escaped (`<b` → `&lt;b`), and J1 has to read the
    // literal `<b` — re-decoding entities on this side is exactly the kind of
    // guesswork this harness exists to remove.
    try {
      result = JSON.parse(decodeURIComponent(pm[1]));
    } catch {
      result = null;
    }
  }
  return { title, done: title === "PROBE_DONE", result };
}
