import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  authRetryable,
  elideSecret,
  httpErrorMessage,
  installBlockHtml,
  jobErrorHtml,
  jobLogsHtml,
  jobsBackoffMs,
  errorBarKind,
  jobDetailErrorText,
  jobFindingsCell,
  jobStatusLabel,
  jobsErrorBarHtml,
  jobsErrorText,
  jobsTableHtml,
  makeOnceCache,
  scheduleOpText,
  redactCreds,
  redactJobError,
  redactJobLogs,
  scanBranchErrorHtml,
  scanDetailErrorText,
  sevBadge,
  skillInstallCmd,
  skillUnavailableHtml,
} from "../src/render-jobs.mjs";
import { ERROR_BAR_KINDS, diffSets, parseClosedTable, registryKinds, subOnce, viaErrorTextKinds } from "./error-bar-registry.mjs";
import {
  JOBS,
  JOBS_EDGE,
  JOB_WITH_CREDS,
  LONG_ERROR,
  MULTILINE_ERROR,
  NOW,
  REDACT_SHAPES,
  SPLIT_CRED_LOGS,
} from "./jobs-fixture.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const count = (h, c) => h.split(c).length - 1;

const render = (jobs = JOBS, opts = {}) =>
  jobsTableHtml(jobs, { canWrite: true, now: NOW, limit: 50, ...opts });

test("jobs table renders the real ReviewJob DTO: PR summary and true finding counts", () => {
  const html = render();
  // PR column: "#<number> <title>" straight off `pullRequest`.
  assert.ok(html.includes("#42 Fix login redirect"), "PR 42 summary");
  assert.ok(html.includes("#7 Refactor parser"), "PR 7 summary");
  // Finding counts come from `findingsCount`, not from a `findings` array that
  // the list endpoint does not send.
  assert.ok(html.includes("3 个问题"));
  assert.ok(html.includes("1 个问题"));
  assert.ok(html.includes("2 个问题"));
  assert.doesNotMatch(html, /0 个问题/, "no job in the fixture has zero findings");
  assert.doesNotMatch(html, /#\?/, "never renders the '#?' placeholder");
  assert.doesNotMatch(html, /#undefined/, "never renders '#undefined'");
});

// ---------------------------------------------------------------------------
// jobStatusLabel / jobFindingsCell — the two cells this round reworded.
// ---------------------------------------------------------------------------

test("jobStatusLabel: the four JobStatus values, and the class stays English", () => {
  // Hand-written, not derived from the table under test.
  assert.equal(jobStatusLabel("pending"), "排队中");
  assert.equal(jobStatusLabel("running"), "⏳ 运行中");
  assert.equal(jobStatusLabel("succeeded"), "已完成");
  assert.equal(jobStatusLabel("failed"), "失败");

  // Only `running` carries an icon: it is worded to the byte the way the
  // #schedules table beside it words the same state. The other three do not.
  assert.ok(jobStatusLabel("running").startsWith("⏳"));
  for (const s of ["pending", "succeeded", "failed"]) {
    assert.doesNotMatch(jobStatusLabel(s), /⏳/, s + " carries no icon");
  }

  // The pill's class is what the stylesheet selects on, so it must stay the
  // raw English value; only the text the reader sees is translated.
  const html = render();
  assert.ok(html.includes('<span class="status succeeded">已完成</span>'));
  assert.ok(html.includes('<span class="status failed">失败</span>'));
  assert.ok(html.includes('<span class="status pending">排队中</span>'));
  assert.doesNotMatch(html, /class="status 已完成"/, "the class is never translated");
});

test("jobStatusLabel: a prototype key is a value, not a function off the prototype", () => {
  // hasOwnProperty.call, not `table[s] || s`: with a bare subscript these two
  // would pick Object.prototype.constructor / .toString, and escHtml(fn) puts
  // a screenful of source in the cell. Swap the lookup for `table[s] || s`
  // and this test goes red.
  assert.equal(jobStatusLabel("constructor"), "constructor");
  assert.equal(jobStatusLabel("toString"), "toString");
  assert.equal(jobStatusLabel("queued"), "queued", "an unknown status falls through");
  const html = render([{ ...JOBS[0], status: "constructor" }]);
  assert.ok(html.includes('<span class="status constructor">constructor</span>'));
  assert.doesNotMatch(html, /native code/);
  assert.doesNotMatch(html, /Object\.prototype/);
});

test("jobFindingsCell: the whole matrix, four statuses plus an unknown one", () => {
  // One deepEqual rather than fourteen assert.equal: node:test stops a test at
  // its first failing assertion, so a sequence of fourteen would only ever
  // prove the first one discriminates. Here every cell is evaluated and every
  // mismatch shows up in the diff. Expectations are hand-written.
  const cases = [
    ["pending", 2],
    ["pending", 0],
    ["pending", undefined],
    ["running", 2],
    ["running", 0],
    ["running", undefined],
    ["succeeded", 2],
    ["succeeded", 0],
    ["succeeded", undefined],
    ["failed", 2],
    ["failed", 0],
    ["failed", undefined],
    // A status the table has no row for: a trustworthy zero still claims
    // nothing, and a real count still wins over the unknown status.
    ["queued", 0],
    ["queued", 2],
  ];
  const want = [
    ["pending", 2, "<td>2 个问题</td>"],
    ["pending", 0, '<td title="任务尚未完成,问题数待统计">—</td>'],
    ["pending", undefined, '<td title="问题数未知">—</td>'],
    ["running", 2, "<td>2 个问题</td>"],
    ["running", 0, '<td title="任务尚未完成,问题数待统计">—</td>'],
    ["running", undefined, '<td title="问题数未知">—</td>'],
    ["succeeded", 2, "<td>2 个问题</td>"],
    ["succeeded", 0, "<td>无问题</td>"],
    ["succeeded", undefined, '<td title="问题数未知">—</td>'],
    ["failed", 2, "<td>2 个问题</td>"],
    ["failed", 0, '<td title="任务失败,未产出问题清单">—</td>'],
    ["failed", undefined, '<td title="问题数未知">—</td>'],
    ["queued", 0, '<td title="问题数未知">—</td>'],
    ["queued", 2, "<td>2 个问题</td>"],
  ];
  assert.deepEqual(
    cases.map(([st, raw]) => [st, raw, jobFindingsCell(st, raw)]),
    want,
  );
});

test("jobFindingsCell: a prototype key is not a row in the zero table", () => {
  // The membership check is hasOwnProperty.call, not a bare `zero[status]`.
  // With a bare subscript these four answer TRUTHY off the prototype chain,
  // the cell becomes Object.prototype (or a function), and `escHtml(undefined)`
  // prints `<td>undefined</td>` — a word no status table ever held. The matrix
  // above cannot see this: its unknown status is "queued", which is undefined
  // on the prototype as well and so falls through either way. Swap the lookup
  // for a bare subscript and this test goes red while every other one stays
  // green.
  const protoKeys = ["constructor", "toString", "__proto__", "hasOwnProperty"];
  assert.deepEqual(
    protoKeys.map((st) => jobFindingsCell(st, 0)),
    protoKeys.map(() => '<td title="问题数未知">—</td>'),
  );
  // And the count still wins over the key, exactly as it does for "queued".
  assert.equal(jobFindingsCell("constructor", 2), "<td>2 个问题</td>");
});

test("jobFindingsCell: a failed job with real findings still shows them", () => {
  // The red line. The branch is `n > 0`, never `status !== "succeeded"`:
  // job_8 in the fixture is a failed job that did produce one finding, and
  // the status-based version would swallow it.
  assert.equal(JOBS[1].status, "failed", "premise: the fixture's job_8 failed");
  assert.equal(JOBS[1].findingsCount, 1, "premise: and it still found one thing");
  const html = render([JOBS[1]]);
  assert.ok(html.includes("<td>1 个问题</td>"), "the partial result survives");
  assert.doesNotMatch(html, /—/);
});

test("jobFindingsCell: every way of not being a count lands on 问题数未知", () => {
  // Number("") / Number(null) / Number([]) / Number(false) are all a finite 0,
  // so `Number.isFinite(Number(raw))` would accept exactly what this is meant
  // to reject — swap the check for that and this test goes red.
  const notCounts = ["0", null, NaN, [], false, "", undefined];
  assert.deepEqual(
    notCounts.map((raw) => jobFindingsCell("succeeded", raw)),
    notCounts.map(() => '<td title="问题数未知">—</td>'),
  );
  // A real zero on the same status is a different sentence — this is what
  // makes the line above an assertion about trust, not about the status.
  assert.equal(jobFindingsCell("succeeded", 0), "<td>无问题</td>");
});

test("jobFindingsCell: the raw field never reaches the cell", () => {
  const html = render([{ ...JOBS[0], findingsCount: '<img src=x onerror=alert(1)>' }]);
  assert.ok(html.includes('<td title="问题数未知">—</td>'));
  assert.doesNotMatch(html, /<img/, "the raw value is not what gets printed");
  assert.doesNotMatch(html, /onerror/);
});

test("the jobs row wires jobFindingsCell's two arguments the right way round", () => {
  // Calling it as (findingsCount, status) would read a count off the status
  // string and a status off the number; both land on 问题数未知, so the direct
  // tests above cannot see it. Only a render can.
  const html = render([{ ...JOBS[0], status: "succeeded", findingsCount: 0 }]);
  assert.ok(html.includes("<td>无问题</td>"), "succeeded + a real zero reads 无问题");
});

test("the rewording is byte-for-byte invertible back to the pre-change table", async () => {
  // 这条对拍是 A 的守护,不是 B 的。
  //
  // A 这一侧是双射:S1-S4 每条 needle 都把 class 和可见文本绑在一起,label 换了
  // 或 class 跟着中文化了,needle 就一次都命不中,计数断言当场红。
  //
  // B 这一侧不是:F1/F2/F3/F4 四条都还原成同一个 <td>0 个问题</td>,所以把 B 的
  // 四个零计数分支互相对调,逆变换之后的字节完全相同,这条用例一声不吭。B 的守护
  // 是上面那条 14 格矩阵用例,别把这一条读成 B 的。
  //
  // (F2=2 而 F3=F4=1,所以某些对调碰巧会让计数对不上——那是这批语料的巧合,不是
  //  这条检查的性质,换一批语料就没了。不要依赖它。)
  const before = await readFile(resolve(root, "test/fixtures/jobs-table-before.html"), "utf8");
  const opts = { canWrite: true, now: NOW };
  const after =
    jobsTableHtml([], opts) + "\n" + jobsTableHtml([...JOBS, ...JOBS_EDGE], opts) + "\n";
  // [needle in the new output, what it was before, how many times it occurs]
  const rules = [
    ['<td><span class="status pending">排队中</span></td>', '<td><span class="status pending">pending</span></td>', 2],
    ['<td><span class="status running">⏳ 运行中</span></td>', '<td><span class="status running">running</span></td>', 2],
    ['<td><span class="status succeeded">已完成</span></td>', '<td><span class="status succeeded">succeeded</span></td>', 3],
    ['<td><span class="status failed">失败</span></td>', '<td><span class="status failed">failed</span></td>', 2],
    ["<td>无问题</td>", "<td>0 个问题</td>", 1],
    ['<td title="任务尚未完成,问题数待统计">—</td>', "<td>0 个问题</td>", 2],
    ['<td title="任务失败,未产出问题清单">—</td>', "<td>0 个问题</td>", 1],
    ['<td title="问题数未知">—</td>', "<td>0 个问题</td>", 1],
  ];
  let inverted = after;
  for (const [needle, was, times] of rules) {
    assert.equal(count(inverted, needle), times, "occurrences of " + needle);
    inverted = inverted.replaceAll(needle, was);
  }
  assert.equal(inverted, before, "everything outside the two cells is untouched");
});

test("a job whose PR is gone falls back to the job id", () => {
  const html = render();
  const row = html.split("<tr").find((r) => r.includes('data-job="job_7"'));
  assert.ok(row, "job_7 row present");
  // Look at the PR cell itself, not at the whole row: the row also carries
  // `data-job="job_7"`, so "the row mentions job_7" passes even when the cell
  // renders something fabricated like "#null". The cell must BE the job id.
  const cell = row.match(/<td\b([^>]*)>([^<]*)<\/td>/);
  assert.ok(cell, "the PR cell is the first <td> of the row");
  const [, attrs, text] = cell;
  assert.equal(text, "job_7", "the PR cell is exactly the job id");
  assert.match(attrs, /title="job_7"/, "and so is its tooltip");
  assert.doesNotMatch(text, /^#/, "no '#' prefix when there is no PR");
  assert.doesNotMatch(row, /#\d/, "no fabricated PR number");
});

test("created-at column shows relative text with the ISO timestamp as a tooltip", () => {
  const html = render();
  assert.ok(html.includes("3 分钟前"), "job_9 created 3 minutes before NOW");
  assert.ok(html.includes("3 小时前"), "job_8 created 3 hours before NOW");
  assert.ok(html.includes('title="2026-01-01T11:57:00.000Z"'), "ISO in the tooltip");
});

test("the error column redacts inline credentials before rendering", () => {
  const html = render();
  assert.doesNotMatch(html, /ghp_SECRETTOKEN/, "token must not reach the DOM");
  assert.ok(html.includes("//***@"), "credentials replaced in place");
});

test("an error is only shown for failed jobs", () => {
  const jobs = JOBS.map((j) =>
    j.id === "job_9" ? { ...j, error: "stale-error-xyz" } : j,
  );
  const html = render(jobs);
  assert.doesNotMatch(html, /stale-error-xyz/, "succeeded job shows no error");
});

test("the list renders no outbound links", () => {
  const html = render();
  assert.doesNotMatch(html, /href=/, "pullRequest.url is data, not a link");
});

test("PR titles are HTML-escaped", () => {
  const payload = '<img src=x onerror=alert(1)>"';
  const jobs = [{ ...JOBS[0], pullRequest: { number: 1, title: payload, url: "#" } }];
  const html = render(jobs);
  assert.ok(html.includes("&lt;img"), "angle brackets escaped");
  assert.ok(html.includes("&quot;"), "double quote escaped");
  // `onerror=` does survive as inert text inside the escaped title, which is
  // fine; what must not survive is a live tag or an unescaped payload — i.e.
  // the attacker never gets a `<` of their own.
  assert.ok(!html.includes(payload), "the raw payload never appears unescaped");
  assert.doesNotMatch(html, /<img/, "no live tag");
  // Strongest form of the same property: the payload contributes no tag
  // opener and no quote of its own, so the markup shape is byte-identical to
  // rendering a harmless title of the same length.
  const benign = jobsTableHtml(
    [{ ...JOBS[0], pullRequest: { number: 1, title: "x".repeat(payload.length), url: "#" } }],
    // 与 render() 同 opts:表脚给两侧各贡献同样的 2 个 `<` 和 2 个 `"`,下面两条
    // 计数差值仍然只反映 payload 本身。
    { canWrite: true, now: NOW, limit: 50 },
  );
  const count = (h, c) => h.split(c).length - 1;
  assert.equal(count(html, "<"), count(benign, "<"), "no extra tag opener");
  assert.equal(count(html, '"'), count(benign, '"'), "no extra attribute quote");
});

test("the footer says how many rows the list asked for, and adds nothing else", () => {
  const bare = jobsTableHtml(JOBS, { canWrite: true, now: NOW });
  // 一条等式把两件事一起钉住:表脚逐字节就是这一段,而它之前的每一个字节与
  // 「调用方没说 limit」时完全相同 —— 老调用点一个都不必改。
  assert.equal(render(), bare + '<p class="muted">最多显示最近 50 条</p>');
});

test("an empty list is byte-identical with or without a limit", () => {
  // 没有表格的时候,「最多显示最近 N 条」没有指代对象。这条和上一条合起来说明:
  // 表脚只跟着表格走,不是跟着 opts 走。
  assert.equal(
    jobsTableHtml([], { canWrite: true, now: NOW, limit: 50 }),
    jobsTableHtml([], { canWrite: true, now: NOW }),
  );
});

test("a limit that is not a positive integer renders no footer at all", () => {
  const bare = jobsTableHtml(JOBS, { canWrite: true, now: NOW });
  // 每一种都必须逐字节退回「调用方没说」的输出。注意断言的是「表脚整段不出现」
  // 而不是「输出里没有注入」:收窄这一步才是真正起作用的那道门,escHtml 在它后
  // 面一个字节都改不了(见 render-jobs.mjs 里 jobsTableHtml 返回值上方的注释)。
  const bad = [
    "50", 0, -1, 50.5, Infinity, NaN, null, undefined,
    { valueOf: () => 50 },
    '5"><img src=x onerror=alert(1)>',
  ];
  for (const limit of bad) {
    assert.equal(
      jobsTableHtml(JOBS, { canWrite: true, now: NOW, limit }),
      bare,
      `limit=${String(limit)} 应当整段不渲染表脚`,
    );
  }
});

test("the error column is HTML-escaped", () => {
  // `job.error` is attacker-influenced text: worker.ts writes any downstream
  // exception verbatim, and a git failure echoes the branch and repo names —
  // and a git ref may contain `<`, `>` and `"`. The payload below would break
  // out of the `title="…"` attribute and open a live tag if the column were
  // not escaped. The existing "PR titles are HTML-escaped" test only covers
  // `pullRequest.title` and does not reach this column.
  const payload = '<img src=x onerror=alert(1)> on branch "</td><td>pwned"';
  const jobs = [{ ...JOBS[1], error: payload }];
  const html = render(jobs);
  assert.doesNotMatch(html, /<img/, "no live tag out of the error column");
  assert.ok(!html.includes(payload), "the raw payload never appears unescaped");
  assert.ok(html.includes("&lt;img"), "angle brackets escaped");
  assert.ok(html.includes("&quot;"), "double quotes escaped");
  // Strongest form: the payload contributes no tag opener and no attribute
  // quote of its own, so the markup shape matches a harmless error of equal
  // length byte for byte.
  const benign = render([{ ...JOBS[1], error: "x".repeat(payload.length) }]);
  const count = (h, c) => h.split(c).length - 1;
  assert.equal(count(html, "<"), count(benign, "<"), "no extra tag opener");
  assert.equal(count(html, '"'), count(benign, '"'), "no extra attribute quote");
});

test("empty list: the create hint depends on write permission", () => {
  assert.ok(render([], { canWrite: true }).includes("+ 新建任务"));
  assert.doesNotMatch(render([], { canWrite: false }), /\+ 新建任务/);
});

test("jobsErrorText: 5xx detail never reaches the DOM", () => {
  const text = jobsErrorText(
    new Error("HTTP 500: connect ECONNREFUSED mongodb://u:p@10.0.0.1"),
    "jobs",
  );
  assert.equal(text, "任务列表加载失败:服务暂时不可用,稍后自动重试");
  assert.doesNotMatch(text, /mongodb/);
  assert.doesNotMatch(text, /10\.0\.0\.1/);
});

test("jobsErrorText: a network failure no longer claims the server is broken", () => {
  // Was: "a network failure uses the same fixed wording" — that test guarded
  // exactly the behaviour fu_d41d7138 reports, so it is replaced, not kept.
  const offline = jobsErrorText(new Error("Failed to fetch"), "jobs");
  const server = jobsErrorText(new Error("HTTP 503: upstream gone"), "jobs");
  assert.doesNotMatch(offline, /5xx/, "offline is not an HTTP status");
  // The distinguishing assertion: without it, collapsing the two branches back
  // into one would still pass everything above.
  assert.notEqual(offline, server, "the two causes must read differently");
  // A RAW parse failure and a message-less error take the same branch. Raw is
  // the operative word since fu_60caad52: this is V8's own SyntaxError text,
  // which is NOT what api() throws — api() replaces it with a fixed
  // "响应格式异常:…" string that now has a branch of its own. The two are
  // different inputs landing in different branches, and this assertion is
  // still about the untouched one.
  assert.equal(jobsErrorText(new Error("Unexpected token < in JSON"), "jobs"), offline);
  assert.equal(jobsErrorText(new Error(""), "jobs"), offline);
  assert.equal(jobsErrorText(undefined, "jobs"), offline);
});

test("jobsErrorText: 4xx shows the server's own wording", () => {
  const text = jobsErrorText(
    new Error("HTTP 403: forbidden for /api/jobs?limit=50"),
    "jobs",
  );
  assert.ok(text.includes("403"));
  assert.ok(text.includes("forbidden"));
});

test("the error bar skeleton is static and accessible", () => {
  const bar = jobsErrorBarHtml("jobs");
  assert.ok(bar.includes('id="jobs-error"'));
  assert.ok(bar.includes('aria-live="polite"'));
  assert.ok(bar.includes('id="jobs-error-retry"'));
  assert.ok(bar.includes("重试"));
  assert.doesNotMatch(bar, /\$\{/, "no template interpolation to inject into");
});

// V13: the #jobs bar byte for byte, and the #tokens one it now also builds.
// The expected string is written out here rather than built from the function
// under test, so a change to any of the three ids is a red line, not a green
// tautology.
test("errorBarKind: each kind gets its own three ids, and they never cross", () => {
  assert.equal(
    jobsErrorBarHtml("jobs"),
    '<div id="jobs-error" role="status" aria-live="polite" class="muted">' +
      '<span id="jobs-error-text"></span> ' +
      '<button id="jobs-error-retry" type="button">重试</button></div>',
  );
  const tok = jobsErrorBarHtml("tokens");
  for (const frag of [
    'id="tokens-error"',
    'id="tokens-error-text"',
    'id="tokens-error-retry"',
    'aria-live="polite"',
    'role="status"',
  ]) {
    assert.ok(tok.includes(frag), frag);
  }
  // Shared ids are the bug this component was parameterised to avoid:
  // getElementById would hand the account page the jobs bar's retry button.
  assert.doesNotMatch(tok, /jobs-/, "the tokens bar must carry no jobs ids");
  assert.doesNotMatch(jobsErrorBarHtml("jobs"), /tokens-/, "and vice versa");
});

// V11: the three branches, both kinds. Every expectation is a literal written
// on this side — calling jobsErrorText to compute what jobsErrorText should
// say would stay green through any rewrite of it.
test("jobsErrorText: the #jobs wording is byte-for-byte what it has always been", () => {
  assert.equal(
    jobsErrorText(new Error("HTTP 500: x"), "jobs"),
    "任务列表加载失败:服务暂时不可用,稍后自动重试",
  );
  assert.equal(
    jobsErrorText(new Error("Failed to fetch"), "jobs"),
    "任务列表加载失败:网络连接失败,稍后自动重试",
  );
  assert.equal(
    jobsErrorText(new Error("HTTP 403: forbidden for /api/jobs?limit=50"), "jobs"),
    "任务列表加载失败:HTTP 403: forbidden for /api/jobs?limit=50",
  );
});

test("jobsErrorText recognises the exact string api() throws, cut from its source", async () => {
  // fu_60caad52. Deliberately NOT a literal comparison: the string lives in
  // build.mjs's template literal, so a copy here could drift out of step with
  // the thrower and this case would keep passing while the branch went dead.
  // Cutting it out of the source means the two can only ever be judged
  // together.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const m = [...src.matchAll(/throw new Error\("(响应格式异常:[^"]*)"\)/g)];
  assert.equal(m.length, 1, "build.mjs must throw 响应格式异常 from exactly one place");
  const thrown = m[0][1];

  // Both halves are needed. The first says it reached the new branch; the
  // second names the failure mode — a silent fall-through to `else` — and
  // would be the one to go red if the branch were deleted or reordered below
  // a regex that swallows it.
  assert.equal(
    jobsErrorText(new Error(thrown), "jobs"),
    "任务列表加载失败:服务返回格式异常,稍后自动重试",
  );
  assert.notEqual(
    jobsErrorText(new Error(thrown), "jobs"),
    "任务列表加载失败:网络连接失败,稍后自动重试",
    "falling back to the network wording is the regression this guards",
  );
});

test("jobsErrorText: the non-JSON-2xx wording, both sections, before and after", () => {
  // The contrast table from fu_60caad52, as assertions. Expected values are
  // written out by hand on this side: computing them with jobsErrorText would
  // pass no matter what the function did.
  const thrown = "响应格式异常:服务返回的内容不是合法 JSON";
  // Before this round both of these read "…加载失败:网络连接失败…" — the server
  // was up and answering, and we blamed the reader's network.
  assert.equal(
    jobsErrorText(new Error(thrown), "jobs"),
    "任务列表加载失败:服务返回格式异常,稍后自动重试",
  );
  assert.equal(
    jobsErrorText(new Error(thrown), "tokens"),
    "个人访问令牌加载失败:服务返回格式异常,点「重试」重新加载",
  );
});

// ---------------------------------------------------------------------------
// scheduleOpText — #schedules 三颗行内写按钮失败时的文案。
//
// 期望值全部写在这一侧的字面量里,不拿 scheduleOpText 自己算:同源断言在被测
// 函数整个重写之后照样全绿(r_a145da0e)。
// ---------------------------------------------------------------------------

test("scheduleOpText: 四个动作 × 四个分支,十六条文案逐字钉住", () => {
  // 一张表,不是四次复制:谁改了 head 的拼法、改了某个动词、或者把某条分支的
  // 固定串换了说法,红的是那一格,不是整段。
  const want = {
    run: "立即运行",
    enable: "启用",
    disable: "停用",
    del: "删除",
  };
  for (const op of ["run", "enable", "disable", "del"]) {
    const head = "定时扫描" + want[op] + "失败:";
    // 5xx:服务端未分类异常的原文可能带连接串口令、内网主机名,一个字都不进。
    assert.equal(scheduleOpText(new Error("HTTP 500: connect ECONNREFUSED mongodb://u:p@10.0.0.1"), op),
      head + "服务暂时不可用");
    assert.equal(scheduleOpText(new Error("HTTP 503: x"), op), head + "服务暂时不可用");
    // 2xx 但不是 JSON(代理 / WAF / 门户劫持)。锚在 ^,理由同 jobsErrorText:
    // 服务端把这句话回显在自己的 4xx 文案里,不能因此把自己的拒绝改写成我们的
    // 格式问题。
    assert.equal(scheduleOpText(new Error("响应格式异常:服务返回的内容不是合法 JSON"), op),
      head + "服务返回格式异常");
    // 其余:网络失败、裸 SyntaxError、没有 message 的错、根本没有 err。
    assert.equal(scheduleOpText(new Error("Failed to fetch"), op), head + "网络连接失败");
    assert.equal(scheduleOpText(new Error("Unexpected token < in JSON"), op), head + "网络连接失败");
    assert.equal(scheduleOpText(new Error(""), op), head + "网络连接失败");
    assert.equal(scheduleOpText(undefined, op), head + "网络连接失败");
  }
});

test("scheduleOpText: 5xx 与网络失败必须读起来不一样", () => {
  // 没有这一条,把四个分支塌回一个固定串仍然能让上面那条里的两格同时绿 ——
  // 因为它们各自只断了自己那一格等于什么,没断彼此不等。
  assert.notEqual(
    scheduleOpText(new Error("HTTP 503: upstream gone"), "del"),
    scheduleOpText(new Error("Failed to fetch"), "del"),
  );
});

test("scheduleOpText: 4xx 带着服务端自己的文案,并且确实过了 redactJobError", () => {
  const err = new Error("HTTP 403: clone failed https://u:ghp_realtokenvalue@github.com/a/b for /api/schedules/s1");
  const text = scheduleOpText(err, "del");
  assert.ok(text.startsWith("定时扫描删除失败:"), text);
  assert.ok(text.includes("403"), text);
  // 原串不在、替换串在:两半都要,只断前者的话一个什么都不做的截断函数也能过。
  assert.doesNotMatch(text, /ghp_realtokenvalue/, "凭证原样上屏了");
  assert.ok(text.includes("//***@"), text);
  // 截到 200:与 jobsErrorText 的 4xx 分支同一个上限。
  const long = new Error("HTTP 400: " + "x".repeat(500));
  assert.ok(scheduleOpText(long, "run").length < "定时扫描立即运行失败:".length + 210,
    "4xx 分支没有截断");
});

test("scheduleOpText: 闭表以外的 op 一律抛错,形状与原型键分别拦下", () => {
  // 形状不合:正则这一道。
  // toString / valueOf 带大写,正则这一道就拦住了 —— 它们进不到成员校验,所以
  // 列在这里而不是下面那组。
  for (const bad of ["Run", "", "run_now", "1run", "删除", "toString", "valueOf", null, undefined, 0, {}]) {
    assert.throws(() => scheduleOpText(new Error("x"), bad), /schedule op must match/,
      "形状校验放过了 " + String(bad));
  }
  // 形状合法但不在表里:成员校验这一道。constructor 是关键的一条 —— 它过得了
  // 正则,而 table["constructor"] 答的是 Object 的构造函数,truthy、没有 verb,
  // 真拼出来是「定时扫描undefined失败:」。errorBarKind 的同一道防线。
  for (const bad of ["constructor", "hasownproperty", "toggle", "create", "enabled"]) {
    assert.throws(() => scheduleOpText(new Error("x"), bad), /unknown schedule op/,
      "成员校验放过了 " + bad);
  }
});

test("scheduleOpText: 没有 tail,四个分支一个「重试」字样都不带", () => {
  // jobsErrorText 的两种 tail 各自对应一个真实机制(轮询会再来 / 条上有按钮),
  // 写操作条两个都没有。照抄一个过来就是一句假话,这条拦的是那次照抄。
  for (const op of ["run", "enable", "disable", "del"]) {
    for (const m of ["HTTP 500: x", "HTTP 403: x", "响应格式异常:服务返回的内容不是合法 JSON", "Failed to fetch"]) {
      const t = scheduleOpText(new Error(m), op);
      assert.doesNotMatch(t, /重试/, t);
      assert.doesNotMatch(t, /稍后/, t);
      assert.doesNotMatch(t, /加载失败/, t);
    }
  }
});

test("jobsErrorText: the 格式异常 branch is anchored, so a server cannot borrow it", () => {
  // The one input that tells /^响应格式异常:/ apart from .includes("响应格式异常:").
  // A 4xx body is echoed back verbatim by the branch above, so a server that
  // repeated this phrase could otherwise relabel its own failure as ours.
  assert.equal(
    jobsErrorText(new Error("Failed to fetch 响应格式异常:x"), "jobs"),
    "任务列表加载失败:网络连接失败,稍后自动重试",
  );
  // ...and the anchored form still matches when it really is at the front.
  assert.equal(
    jobsErrorText(new Error("响应格式异常:x"), "jobs"),
    "任务列表加载失败:服务返回格式异常,稍后自动重试",
  );
});

test("jobsErrorText: the 4xx branch is still tried before the 格式异常 one", async () => {
  // A SOURCE-LEVEL assertion, and deliberately labelled as the weak kind: it
  // does NOT verify the branch order at runtime, and nothing here can.
  //
  // Both regexes are ^-anchored at the front of the message, so no string
  // matches both and swapping the two lines changes no output for any input.
  // That is why this order has no runtime case of its own — the judgement
  // with teeth next door is the ANCHORING one ("...so a server cannot borrow
  // it"), which a real input does tell apart.
  //
  // Kept anyway, as a latch: the day /^HTTP 4\d\d/ is loosened — an
  // .includes, a dropped ^, a 4xx body allowed to lead with other text — the
  // order starts deciding real cases, and a server could relabel its own
  // failure as ours. Pinning it costs one line and makes that change arrive
  // as a red test instead of silently.
  // Scoped to jobsErrorText's OWN body, which is what this case is named
  // after. It used to count across the whole file; authRetryable now carries
  // these same two lines by design (it classifies on the same three shapes),
  // so a file-wide count answers 2 and says nothing about either function.
  // That the two stay in step is a separate judgement, pinned twice: by the
  // behavioural cross-check at the bottom of this file, and by a source
  // parity assertion in build.test.mjs.
  //
  // toString() also disposes of the hazard the old comment here flagged — a
  // docstring further down the file carrying the bare regex — because a
  // function body has no docstring in it. The anchor stays the whole `if`
  // anyway: it costs nothing and keeps the assertion about a BRANCH.
  const src = jobsErrorText.toString();
  const fourxx = "if (/^HTTP 4\\d\\d/.test(msg))";
  const fmt = "if (/^响应格式异常:/.test(msg))";
  assert.equal(src.split(fourxx).length - 1, 1, "exactly one 4xx branch");
  assert.equal(src.split(fmt).length - 1, 1, "exactly one 格式异常 branch");
  assert.ok(
    src.indexOf(fourxx) < src.indexOf(fmt),
    "the 4xx branch must stay above the 格式异常 one",
  );
});

test("jobsErrorText: the 格式异常 branch carries each kind's own tail", () => {
  // The reverse check for autoRetry on this branch. 4xx cannot be used for it
  // — that branch has no tail by design — so the corpus is the fixed string.
  const e = new Error("响应格式异常:服务返回的内容不是合法 JSON");
  assert.match(jobsErrorText(e, "jobs"), /,稍后自动重试$/);
  assert.match(jobsErrorText(e, "tokens"), /,点「重试」重新加载$/);
  assert.notEqual(jobsErrorText(e, "jobs"), jobsErrorText(e, "tokens"));
});

test("jobsErrorText: #tokens names its own subject and promises no auto-retry", () => {
  const SUBJ = "个人访问令牌加载失败:";
  const fivexx = jobsErrorText(new Error("HTTP 500: x"), "tokens");
  const offline = jobsErrorText(new Error("Failed to fetch"), "tokens");
  for (const t of [fivexx, offline]) {
    assert.ok(t.startsWith(SUBJ), t);
    // renderTokens has no interval behind it: showView("account"), a revoke
    // and a create are the only things that call it. "we will retry shortly"
    // would be a promise nothing keeps.
    assert.doesNotMatch(t, /自动重试/, "no auto-retry is promised here");
    assert.match(t, /点「重试」重新加载$/, "it points at the button instead");
  }
  assert.notEqual(fivexx, offline, "the two causes still read differently");
  // 4xx keeps the server's own wording, with no tail on either kind.
  const four = jobsErrorText(new Error("HTTP 403: forbidden for /api/tokens"), "tokens");
  assert.equal(four, SUBJ + "HTTP 403: forbidden for /api/tokens");
  // And the subject really is per-kind, not a shared constant.
  assert.doesNotMatch(four, /任务列表/);
});

test("jobsErrorText: #users names its own subject and promises no auto-retry", () => {
  const SUBJ = "用户列表加载失败:";
  const fivexx = jobsErrorText(new Error("HTTP 500: x"), "users");
  const offline = jobsErrorText(new Error("Failed to fetch"), "users");
  for (const t of [fivexx, offline]) {
    assert.ok(t.startsWith(SUBJ), t);
    // renderUsers has no interval behind it: showView("users"), this bar's
    // own retry button and the re-render after a failed role change are its
    // only three call sites, and refresh() never touches it. "稍后自动重试"
    // would be a promise nothing keeps — the same lie the empty table was.
    assert.doesNotMatch(t, /自动重试/, "no auto-retry is promised here");
    assert.match(t, /点「重试」重新加载$/, "it points at the button instead");
  }
  assert.notEqual(fivexx, offline, "the two causes still read differently");
  // 4xx keeps the server's own wording, with no tail on either kind.
  const four = jobsErrorText(new Error("HTTP 403: forbidden for /api/users"), "users");
  assert.equal(four, SUBJ + "HTTP 403: forbidden for /api/users");
  // And the subject really is per-kind, not a shared constant.
  assert.doesNotMatch(four, /任务列表/);
  // Nothing in any of the four branches may make a positive claim about the
  // user list. An empty table was the old lie; "暂无用户" would be a new one.
  for (const t of [fivexx, offline, four]) {
    for (const lie of ["没有用户", "暂无用户", "一个都没有", "还没有"]) {
      assert.ok(t.indexOf(lie) < 0, `${t} must not claim ${lie}`);
    }
  }
});

test("jobsErrorText: all four #usage kinds name their own subject, none promises auto-retry", () => {
  // One case for four kinds, because they share ONE reason rather than four:
  // every bar on #usage is fed by renderUsage, whose three call sites are all
  // a person doing something (a view switch, a range button, these bars' own
  // retries). refresh() does not touch it and #usage has no interval behind
  // it, so "稍后自动重试" would be a promise nothing keeps on any of them.
  //
  // This is the cheap half of the guard: it pins autoRetry:false for all four
  // in the unit suite, at zero browser cost. The expensive half — that the
  // right bar lands under the right heading — is in test/dom-usage.test.mjs.
  const SUBJECTS = {
    "usage-tokens": "服务端任务 Token 消耗加载失败:",
    "usage-skill": "评审用量加载失败:",
    "usage-projects": "项目问题汇总加载失败:",
    "usage-runs": "运行明细加载失败:",
  };
  const seen = [];
  for (const kind of Object.keys(SUBJECTS)) {
    const SUBJ = SUBJECTS[kind];
    const fivexx = jobsErrorText(new Error("HTTP 500: x"), kind);
    const offline = jobsErrorText(new Error("Failed to fetch"), kind);
    for (const t of [fivexx, offline]) {
      assert.ok(t.startsWith(SUBJ), `${kind}: ${t}`);
      assert.doesNotMatch(t, /自动重试/, `${kind}: no auto-retry is promised here`);
      assert.match(t, /点「重试」重新加载$/, `${kind}: it points at the button instead`);
    }
    assert.notEqual(fivexx, offline, `${kind}: the two causes still read differently`);
    // 4xx keeps the server's own wording, with no tail on either kind.
    const four = jobsErrorText(new Error("HTTP 403: forbidden for /api/usage"), kind);
    assert.equal(four, SUBJ + "HTTP 403: forbidden for /api/usage");
    // Nothing in any branch may make a positive claim about this section's
    // data — those sentences ("暂无项目数据" and its two siblings) are the
    // exact thing the round that added these rows took off the failure path.
    for (const t of [fivexx, offline, four]) {
      for (const lie of ["合计 0 tokens", "暂无项目数据", "暂无运行", "暂无 skill 评审记录"]) {
        assert.ok(t.indexOf(lie) < 0, `${kind}: ${t} must not claim ${lie}`);
      }
    }
    seen.push(SUBJ);
  }
  // And the four subjects really are four, not one constant reused: a copied
  // table row that kept its neighbour's subject would otherwise pass every
  // assertion above.
  assert.equal(new Set(seen).size, 4, "four distinct subjects");
});

// V12: the guard. A kind that is not in the table must throw, not fall back —
// a fallback is how a mistyped call site silently emits another section's ids.
test("errorBarKind: anything outside the closed table throws, and emits no HTML", () => {
  const bad = [
    undefined,
    null,
    "",
    "Jobs",            // wrong case
    'jobs"',           // would break out of the id attribute
    "a>b",             // would break out of the tag
    "job_s",           // underscore is not in the shape
    "jobs-",           // trailing hyphen is in the shape but not in the table
    "unknown",         // shape-legal, simply not a section
    "constructor",     // shape-legal AND truthy on the prototype chain
    "toString",
    7,
    {},
  ];
  for (const k of bad) {
    assert.throws(() => errorBarKind(k), Error, `errorBarKind(${String(k)})`);
    assert.throws(() => jobsErrorBarHtml(k), Error, `jobsErrorBarHtml(${String(k)})`);
    assert.throws(
      () => jobsErrorText(new Error("HTTP 500: x"), k),
      Error,
      `jobsErrorText(_, ${String(k)})`,
    );
    // The rejected value must never have been turned into markup on the way
    // out: the thrown message is allowed to quote it, an id attribute is not.
    try {
      jobsErrorBarHtml(k);
      assert.fail("should have thrown");
    } catch (e) {
      assert.doesNotMatch(String(e.message), /<div id=/, `${String(k)} leaked a built bar`);
    }
  }
  // ...while every REGISTERED section is accepted. The list is no longer spelled
  // out here: it comes from ERROR_BAR_KINDS, so this loop can no longer drift
  // out of step with the registry the way a hand-copied one did.
  //
  // What this loop does NOT cover, and must not be read as covering: whether
  // the registry is COMPLETE. Drop a row from ERROR_BAR_KINDS and this case
  // simply iterates one time less, still green. That half is held by the
  // two-way cross-check below ("the registry and errorBarKind's closed table
  // agree, both ways"), which reads the closed table out of the source text
  // precisely so a row added to, or dropped from, one side only has nowhere to
  // hide.
  for (const { kind: k } of ERROR_BAR_KINDS) {
    assert.equal(errorBarKind(k).prefix, k);
    assert.ok(errorBarKind(k).subject.length > 0);
  }
});

// ---------------------------------------------------------------------------
// The registry (test-side, hand-written) against errorBarKind's closed table
// (production). Neither side is computed from the other — that is the whole
// point — so an edit to one alone shows up as a difference.
//
// Reading the closed table needs the SOURCE TEXT, not the function: errorBarKind
// only answers "do you know this kind", which can never enumerate the table. Ask
// it the registry's fourteen and a fifteenth row nobody registered sails through.
//
// The six negative controls below each make ONE single edit, in memory, to a
// string — the real render-jobs.mjs is never written to, and these cases are
// therefore permanent residents rather than a one-off run somebody has to
// remember to repeat.
// ---------------------------------------------------------------------------

// Two rows of the closed table, verbatim, used as mutation anchors. subOnce
// throws if either stops matching exactly once, so a reshuffle upstream is a
// loud failure here rather than a silently skipped mutation.
const CLOSED_ROW_USERS = '    users: { subject: "用户列表", autoRetry: false },\n';

const readRenderJobs = () => readFile(resolve(root, "src/render-jobs.mjs"), "utf8");

test("the registry and errorBarKind's closed table agree, both ways", async () => {
  const { keys, unparsed } = parseClosedTable(await readRenderJobs());
  // Exhaustive, not best-effort: any row shape the parser does not recognise
  // lands here instead of being skipped. A skipped row is a new kind hidden.
  assert.deepEqual(unparsed, [], "every line of the closed table was parsed");
  // Guard against the anchors matching but slicing something empty.
  assert.ok(keys.length >= 1, "the closed table is not empty");
  const d = diffSets(keys, registryKinds(ERROR_BAR_KINDS));
  assert.deepEqual(d.onlyInFirst, [], "closed table has a kind the registry never registered");
  assert.deepEqual(d.onlyInSecond, [], "registry has a kind the closed table does not define");
});

test("negative control: dropping a row from the closed table turns the cross-check red", async () => {
  const bad = subOnce(await readRenderJobs(), CLOSED_ROW_USERS, "");
  const { keys, unparsed } = parseClosedTable(bad);
  assert.deepEqual(unparsed, [], "the edit left the rest of the table parseable");
  const d = diffSets(keys, registryKinds(ERROR_BAR_KINDS));
  assert.deepEqual(d.onlyInSecond, ["users"], "the registry side now has a row with no table row");
});

test("negative control: a new closed-table row nobody registered turns the cross-check red", async () => {
  const bad = subOnce(
    await readRenderJobs(),
    CLOSED_ROW_USERS,
    CLOSED_ROW_USERS + '    "brand-new": { subject: "新区块", autoRetry: false },\n',
  );
  const { keys, unparsed } = parseClosedTable(bad);
  assert.deepEqual(unparsed, [], "the added row is a shape the parser reads");
  const d = diffSets(keys, registryKinds(ERROR_BAR_KINDS));
  assert.deepEqual(d.onlyInFirst, ["brand-new"], "the table side now has an unregistered kind");
});

test("negative control: a closed-table row the parser cannot read is not skipped", async () => {
  // The discriminating case for the "exhaustive" claim above. A parser that
  // scooped up what it recognised and walked past the rest would report the
  // same fourteen keys here and stay green while the table grew.
  const bad = subOnce(
    await readRenderJobs(),
    CLOSED_ROW_USERS,
    CLOSED_ROW_USERS + "    ...extraRows,\n",
  );
  assert.deepEqual(parseClosedTable(bad).unparsed, ["...extraRows,"], "the odd row was reported");
});

test("negative control: dropping a row from the registry turns the cross-check red", async () => {
  const { keys } = parseClosedTable(await readRenderJobs());
  const shrunk = ERROR_BAR_KINDS.filter((r) => r.kind !== "users");
  const d = diffSets(keys, registryKinds(shrunk));
  assert.deepEqual(d.onlyInFirst, ["users"], "the table side now has an unregistered kind");
});

test("negative control: a registry row with no closed-table row turns the cross-check red", async () => {
  const { keys } = parseClosedTable(await readRenderJobs());
  const grown = ERROR_BAR_KINDS.concat([
    { kind: "ghost", viaJobsErrorText: true, authGuard: "bare" },
  ]);
  const d = diffSets(keys, registryKinds(grown));
  assert.deepEqual(d.onlyInSecond, ["ghost"], "the registry side now has a row with no table row");
});

test("negative control: flipping viaJobsErrorText moves the wording roster", () => {
  // The other half of what the registry's second column buys. job-detail does
  // NOT go through jobsErrorText; say that it does and the wording table's
  // roster and its computed length both stop matching.
  const flipped = ERROR_BAR_KINDS.map((r) =>
    r.kind === "job-detail" ? { ...r, viaJobsErrorText: true } : r,
  );
  const moved = viaErrorTextKinds(flipped);
  assert.notDeepEqual(moved, viaErrorTextKinds(ERROR_BAR_KINDS), "the roster changed");
  assert.notEqual(moved.length * 4, 48, "the computed branch count no longer matches the table");
});

// ---------------------------------------------------------------------------
// jobDetailErrorText — #detail's wording. The one section that does NOT pass
// a 4xx detail through, because GET /api/jobs/:id answers a miss by echoing
// the id back.
// ---------------------------------------------------------------------------

// What a real server actually sends, measured rather than imagined: booting
// createApiHandler(new MemoryRepository()) and asking for a job that is not
// there answers 404 with body {"error":"job not found: no_such_job_123"}.
// The message below is what api() builds out of that, via httpErrorMessage.
const MISS_DETAIL = "job not found: no_such_job_123";
const MISS_PATH = "/api/jobs/no_such_job_123";
const SUBJ_DETAIL = "任务详情加载失败:";

test("jobDetailErrorText: a 404 says the task is gone, and does not echo the id", () => {
  // The input is built by httpErrorMessage on purpose — that is the real
  // producer, so this breaks if api()'s message shape ever drifts. The
  // EXPECTED value is written out by hand; computing it with the function
  // under test would be green however badly that function broke (r_a145da0e).
  const err = new Error(httpErrorMessage(404, MISS_DETAIL, MISS_PATH));
  assert.equal(
    jobDetailErrorText(err),
    SUBJ_DETAIL + "打不开这条任务,它可能已被删除,或链接里的任务 ID 不对",
  );
  // The three things the server put in the message, none of which reach the
  // screen: its own wording, the id out of the reader's URL, and the path.
  // Checked as substrings of the OUTPUT, so this stays true however the
  // sentence above is later reworded.
  const out = jobDetailErrorText(err);
  assert.ok(!out.includes("job not found"), out);
  assert.ok(!out.includes("no_such_job_123"), out);
  assert.ok(!out.includes("/api/jobs"), out);
});

test("jobDetailErrorText: a 404 detail an outsider chose cannot reach the bar", () => {
  // The attacker-controlled channel is the id in a link someone is sent:
  // rest-api.ts interpolates it straight into the 404 message. Markup, a
  // credential-shaped string and a full-width payload all go in; nothing but
  // our own fixed sentence comes out.
  const nasty = '<img src=x onerror=alert(1)> rpat_SECRETTOKEN123 任务<b>删了</b>';
  const err = new Error(httpErrorMessage(404, "job not found: " + nasty, "/api/jobs/" + nasty));
  const out = jobDetailErrorText(err);
  assert.equal(out, SUBJ_DETAIL + "打不开这条任务,它可能已被删除,或链接里的任务 ID 不对");
  // Spelled out rather than left to the equality above: equality alone would
  // still pass if the sentence were later changed to append the detail.
  for (const piece of ["<img", "onerror", "SECRETTOKEN123", "<b>", "任务<"]) {
    assert.ok(!out.includes(piece), `${piece} reached the bar: ${out}`);
  }
});

test("jobDetailErrorText: every other 4xx names only the code, from the capture", () => {
  for (const code of [400, 401, 403, 409, 418, 429, 499]) {
    const err = new Error(httpErrorMessage(code, "secret-detail-" + code, MISS_PATH));
    const out = jobDetailErrorText(err);
    assert.equal(out, SUBJ_DETAIL + "请求被拒绝(HTTP " + code + ")");
    assert.ok(!out.includes("secret-detail"), out);
  }
  // The code comes off the regex CAPTURE (4\d\d), not a slice of the
  // message: a server that writes more digits straight after the code cannot
  // make the bar say them.
  assert.equal(
    jobDetailErrorText(new Error("HTTP 403999: x for /p")),
    SUBJ_DETAIL + "请求被拒绝(HTTP 403)",
  );
  // And /^…/ is anchored: a 4xx-looking phrase in the MIDDLE of some other
  // failure's message must not be promoted to a status code.
  assert.equal(
    jobDetailErrorText(new Error("Failed to fetch HTTP 404")),
    jobsErrorText(new Error("Failed to fetch HTTP 404"), "job-detail"),
  );
});

test("jobDetailErrorText: everything that is not a 4xx is jobsErrorText, byte for byte", () => {
  // The delegation is the point: 5xx / non-JSON-2xx / network carry no server
  // text to improve on, and thirteen sections saying the same words in the
  // same order is worth more than a local variant. Expectations are written
  // out by hand as well as compared, so "both sides broke together" cannot
  // pass this.
  const cases = [
    [new Error("HTTP 500: boom for /api/jobs/x"), SUBJ_DETAIL + "服务暂时不可用,稍后自动重试"],
    [new Error("HTTP 503: boom for /api/jobs/x"), SUBJ_DETAIL + "服务暂时不可用,稍后自动重试"],
    [new Error("响应格式异常:不是 JSON"), SUBJ_DETAIL + "服务返回格式异常,稍后自动重试"],
    [new Error("Failed to fetch"), SUBJ_DETAIL + "网络连接失败,稍后自动重试"],
    [new Error(""), SUBJ_DETAIL + "网络连接失败,稍后自动重试"],
    [undefined, SUBJ_DETAIL + "网络连接失败,稍后自动重试"],
    [null, SUBJ_DETAIL + "网络连接失败,稍后自动重试"],
  ];
  for (const [err, want] of cases) {
    assert.equal(jobDetailErrorText(err), want, String(err && err.message));
    assert.equal(jobDetailErrorText(err), jobsErrorText(err, "job-detail"));
  }
  // The 5xx detail specifically: rest-api.ts hands an unclassified exception's
  // own text back, which can carry a connection string's password.
  assert.ok(!jobDetailErrorText(new Error("HTTP 500: pg://u:pw@h/db")).includes("pw@h"));
});

test("job-detail promises an automatic retry, because refresh() really re-runs showJob", () => {
  // The tail is not taste: build.mjs's refresh() ends on
  // `if (v === "tasks" && sub) showJob(sub)`, so the row's autoRetry:true is a
  // fact about the caller. Pinned on both sides — the table's flag and the
  // sentence a reader sees.
  assert.equal(errorBarKind("job-detail").autoRetry, true);
  assert.equal(errorBarKind("job-detail").subject, "任务详情");
  assert.match(jobDetailErrorText(new Error("Failed to fetch")), /,稍后自动重试$/);
  // ...and the 4xx wordings deliberately carry no tail, like every other 4xx
  // on the page: the button is right beside the words.
  assert.doesNotMatch(jobDetailErrorText(new Error("HTTP 404: x for /p")), /重试$/);
  assert.doesNotMatch(jobDetailErrorText(new Error("HTTP 403: x for /p")), /重试$/);
});

// ---------------------------------------------------------------------------
// scanDetailErrorText — #scan-modal-body's wording. The SECOND section that
// does not pass a 4xx detail through, and not for all the same reasons as
// #detail: GET /api/schedules/:id echoes an internal sch_ id the reader has
// never seen, but — unlike #detail's — that id is not one an outsider can
// choose, because it comes from the page's own data-view-id rather than from
// location.hash. The runtime half is test/dom-scan-detail.test.mjs.
// ---------------------------------------------------------------------------

// What a real server sends: rest-api.ts answers a miss on GET
// /api/schedules/:id with `schedule not found: ${params.id}`. The message
// below is what api() builds out of that, via httpErrorMessage.
const MISS_SCHED = "schedule not found: sch_no_such_1";
const MISS_SCHED_PATH = "/api/schedules/sch_no_such_1";
const SUBJ_SCAN = "扫描结果加载失败:";
const TEXT_SCAN_404 = SUBJ_SCAN + "这条定时扫描已经不在了,可能已被删除";

test("scanDetailErrorText: a 404 says the scan is gone, and does not echo the id", () => {
  // Built by the real producer; the EXPECTED value is written out by hand,
  // because computing it with the function under test would be green however
  // badly that function broke (r_a145da0e).
  const err = new Error(httpErrorMessage(404, MISS_SCHED, MISS_SCHED_PATH));
  assert.equal(scanDetailErrorText(err), TEXT_SCAN_404);
  const out = scanDetailErrorText(err);
  assert.ok(!out.includes("schedule not found"), out);
  assert.ok(!out.includes("sch_no_such_1"), out);
  assert.ok(!out.includes("/api/schedules"), out);
  // And it does NOT borrow #detail's second half. The id was never in a link
  // here, so "或链接里的任务 ID 不对" would be advice the reader cannot act
  // on — a sentence true of one endpoint pasted onto another.
  assert.ok(!out.includes("链接"), out);
  assert.notEqual(out, jobDetailErrorText(err), "the two sections say different things");
});

test("scanDetailErrorText: a 4xx detail of the server's own making stops here", () => {
  // Not attacker-chosen on this endpoint — see the note above — but still
  // bytes the responder picked: a proxy, a WAF, a validation message.
  const nasty = '<img src=x onerror=alert(1)> rpat_SECRETTOKEN123 扫描<b>没了</b>';
  const err = new Error(httpErrorMessage(400, nasty, MISS_SCHED_PATH));
  const out = scanDetailErrorText(err);
  assert.equal(out, SUBJ_SCAN + "请求被拒绝(HTTP 400)");
  // Spelled out as well as compared: equality alone would still pass if the
  // sentence were later changed to append the detail.
  for (const piece of ["<img", "onerror", "SECRETTOKEN123", "<b>", "扫描<"]) {
    assert.ok(!out.includes(piece), `${piece} reached the bar: ${out}`);
  }
});

test("scanDetailErrorText: every other 4xx names only the code, from the capture", () => {
  for (const code of [400, 401, 403, 409, 418, 429, 499]) {
    const err = new Error(httpErrorMessage(code, "secret-detail-" + code, MISS_SCHED_PATH));
    const out = scanDetailErrorText(err);
    assert.equal(out, SUBJ_SCAN + "请求被拒绝(HTTP " + code + ")");
    assert.ok(!out.includes("secret-detail"), out);
  }
  // The code comes off the regex CAPTURE (4\d\d), not a slice: a server that
  // writes more digits straight after the code cannot make the bar say them.
  assert.equal(
    scanDetailErrorText(new Error("HTTP 403999: x for /p")),
    SUBJ_SCAN + "请求被拒绝(HTTP 403)",
  );
  // And /^…/ is anchored: a 4xx-looking phrase in the MIDDLE of some other
  // failure's message must not be promoted to a status code.
  assert.equal(
    scanDetailErrorText(new Error("Failed to fetch HTTP 404")),
    jobsErrorText(new Error("Failed to fetch HTTP 404"), "scan-detail"),
  );
});

test("scanDetailErrorText: everything that is not a 4xx is jobsErrorText, byte for byte", () => {
  // Expectations written out by hand as well as compared, so "both sides
  // broke together" cannot pass this.
  const cases = [
    [new Error("HTTP 500: boom for /api/schedules/x"), SUBJ_SCAN + "服务暂时不可用,点「重试」重新加载"],
    [new Error("HTTP 503: boom for /api/schedules/x"), SUBJ_SCAN + "服务暂时不可用,点「重试」重新加载"],
    [new Error("响应格式异常:不是 JSON"), SUBJ_SCAN + "服务返回格式异常,点「重试」重新加载"],
    [new Error("Failed to fetch"), SUBJ_SCAN + "网络连接失败,点「重试」重新加载"],
    [new Error(""), SUBJ_SCAN + "网络连接失败,点「重试」重新加载"],
    [undefined, SUBJ_SCAN + "网络连接失败,点「重试」重新加载"],
    [null, SUBJ_SCAN + "网络连接失败,点「重试」重新加载"],
  ];
  for (const [err, want] of cases) {
    assert.equal(scanDetailErrorText(err), want, String(err && err.message));
    assert.equal(scanDetailErrorText(err), jobsErrorText(err, "scan-detail"));
  }
  // The 5xx detail specifically: rest-api.ts hands an unclassified
  // exception's own text back, which can carry a password.
  assert.ok(!scanDetailErrorText(new Error("HTTP 500: pg://u:pw@h/db")).includes("pw@h"));
});

test("scan-detail promises NO automatic retry, because refresh() never re-runs it", () => {
  // Not taste, and the one place this differs from job-detail: build.mjs's
  // refresh() ends on loadSchedules() / loadJobs() / showJob(sub) and never
  // calls showScanDetail — its only caller is the 查看 button in the
  // #schedules table. So "稍后自动重试" would be a promise nothing keeps.
  assert.equal(errorBarKind("scan-detail").autoRetry, false);
  assert.equal(errorBarKind("scan-detail").subject, "扫描结果");
  assert.notEqual(errorBarKind("scan-detail").autoRetry, errorBarKind("job-detail").autoRetry);
  assert.match(scanDetailErrorText(new Error("Failed to fetch")), /,点「重试」重新加载$/);
  // ...and the 4xx wordings deliberately carry no tail, like every other 4xx
  // on the page: the button is right beside the words.
  assert.doesNotMatch(scanDetailErrorText(new Error("HTTP 404: x for /p")), /重试$/);
  assert.doesNotMatch(scanDetailErrorText(new Error("HTTP 403: x for /p")), /重试$/);
});

/**
 * The 48 wordings and the four error shapes that produce them.
 *
 * Measured against the previous commit rather than asserted from memory: the
 * same 48 pairs were produced by that commit's render-jobs.mjs and by this
 * one in a single node process, and all 48 matched. That comparison cannot
 * live in the suite (it needs a git archive), so its RESULT is pinned here as
 * a literal table. Hand-written values, not computed ones — jobsErrorText
 * computing its own expectations would be green whatever it did.
 *
 * At module scope, not inside the case below, so the negative control after
 * it can take the table apart without re-typing all 48 rows. The literals and
 * their order are exactly what that case used to hold inline; `table` was too
 * generic a name to live out here.
 */
const ERR_TEXT_ERRS = {
  "5xx": new Error("HTTP 503: x for /api/p"),
  "4xx": new Error("HTTP 403: forbidden for /api/p"),
  fmt: new Error("响应格式异常:服务返回的不是 JSON"),
  net: new Error("Failed to fetch"),
};
const ERR_TEXT_TABLE = [
  ["jobs", "5xx", "任务列表加载失败:服务暂时不可用,稍后自动重试"],
  ["jobs", "4xx", "任务列表加载失败:HTTP 403: forbidden for /api/p"],
  ["jobs", "fmt", "任务列表加载失败:服务返回格式异常,稍后自动重试"],
  ["jobs", "net", "任务列表加载失败:网络连接失败,稍后自动重试"],
  ["tokens", "5xx", "个人访问令牌加载失败:服务暂时不可用,点「重试」重新加载"],
  ["tokens", "4xx", "个人访问令牌加载失败:HTTP 403: forbidden for /api/p"],
  ["tokens", "fmt", "个人访问令牌加载失败:服务返回格式异常,点「重试」重新加载"],
  ["tokens", "net", "个人访问令牌加载失败:网络连接失败,点「重试」重新加载"],
  ["project-rules", "5xx", "项目必选规则加载失败:服务暂时不可用,点「重试」重新加载"],
  ["project-rules", "4xx", "项目必选规则加载失败:HTTP 403: forbidden for /api/p"],
  ["project-rules", "fmt", "项目必选规则加载失败:服务返回格式异常,点「重试」重新加载"],
  ["project-rules", "net", "项目必选规则加载失败:网络连接失败,点「重试」重新加载"],
  ["users", "5xx", "用户列表加载失败:服务暂时不可用,点「重试」重新加载"],
  ["users", "4xx", "用户列表加载失败:HTTP 403: forbidden for /api/p"],
  ["users", "fmt", "用户列表加载失败:服务返回格式异常,点「重试」重新加载"],
  ["users", "net", "用户列表加载失败:网络连接失败,点「重试」重新加载"],
  ["schedules", "5xx", "定时扫描列表加载失败:服务暂时不可用,稍后自动重试"],
  ["schedules", "4xx", "定时扫描列表加载失败:HTTP 403: forbidden for /api/p"],
  ["schedules", "fmt", "定时扫描列表加载失败:服务返回格式异常,稍后自动重试"],
  ["schedules", "net", "定时扫描列表加载失败:网络连接失败,稍后自动重试"],
  ["usage-tokens", "5xx", "服务端任务 Token 消耗加载失败:服务暂时不可用,点「重试」重新加载"],
  ["usage-tokens", "4xx", "服务端任务 Token 消耗加载失败:HTTP 403: forbidden for /api/p"],
  ["usage-tokens", "fmt", "服务端任务 Token 消耗加载失败:服务返回格式异常,点「重试」重新加载"],
  ["usage-tokens", "net", "服务端任务 Token 消耗加载失败:网络连接失败,点「重试」重新加载"],
  ["usage-skill", "5xx", "评审用量加载失败:服务暂时不可用,点「重试」重新加载"],
  ["usage-skill", "4xx", "评审用量加载失败:HTTP 403: forbidden for /api/p"],
  ["usage-skill", "fmt", "评审用量加载失败:服务返回格式异常,点「重试」重新加载"],
  ["usage-skill", "net", "评审用量加载失败:网络连接失败,点「重试」重新加载"],
  ["usage-projects", "5xx", "项目问题汇总加载失败:服务暂时不可用,点「重试」重新加载"],
  ["usage-projects", "4xx", "项目问题汇总加载失败:HTTP 403: forbidden for /api/p"],
  ["usage-projects", "fmt", "项目问题汇总加载失败:服务返回格式异常,点「重试」重新加载"],
  ["usage-projects", "net", "项目问题汇总加载失败:网络连接失败,点「重试」重新加载"],
  ["usage-runs", "5xx", "运行明细加载失败:服务暂时不可用,点「重试」重新加载"],
  ["usage-runs", "4xx", "运行明细加载失败:HTTP 403: forbidden for /api/p"],
  ["usage-runs", "fmt", "运行明细加载失败:服务返回格式异常,点「重试」重新加载"],
  ["usage-runs", "net", "运行明细加载失败:网络连接失败,点「重试」重新加载"],
  ["rulesets-mine", "5xx", "我的规则集加载失败:服务暂时不可用,点「重试」重新加载"],
  ["rulesets-mine", "4xx", "我的规则集加载失败:HTTP 403: forbidden for /api/p"],
  ["rulesets-mine", "fmt", "我的规则集加载失败:服务返回格式异常,点「重试」重新加载"],
  ["rulesets-mine", "net", "我的规则集加载失败:网络连接失败,点「重试」重新加载"],
  ["rulesets-public", "5xx", "社区规则集加载失败:服务暂时不可用,点「重试」重新加载"],
  ["rulesets-public", "4xx", "社区规则集加载失败:HTTP 403: forbidden for /api/p"],
  ["rulesets-public", "fmt", "社区规则集加载失败:服务返回格式异常,点「重试」重新加载"],
  ["rulesets-public", "net", "社区规则集加载失败:网络连接失败,点「重试」重新加载"],
  ["rulesets-all", "5xx", "全部用户规则集加载失败:服务暂时不可用,点「重试」重新加载"],
  ["rulesets-all", "4xx", "全部用户规则集加载失败:HTTP 403: forbidden for /api/p"],
  ["rulesets-all", "fmt", "全部用户规则集加载失败:服务返回格式异常,点「重试」重新加载"],
  ["rulesets-all", "net", "全部用户规则集加载失败:网络连接失败,点「重试」重新加载"],
];

test("adding job-detail changed no other section's wording, all twelve, all four branches", () => {
  // ERR_TEXT_TABLE above is where the 48 wordings live and where their
  // provenance is written down.
  //
  // job-detail and scan-detail are absent from it for one and the
  // same reason: each answers the whole 4xx range from its own fixed strings
  // (see jobDetailErrorText and scanDetailErrorText), so neither is a kind
  // whose wording this table describes.
  //
  // The roster is no longer a second hand-written copy of that fact: it comes
  // from the registry's viaJobsErrorText column, and the count below is
  // computed from it. No number is spelled out in this block any more — a
  // literal count here was exactly the kind of snapshot that goes stale
  // quietly. The forty-eight wordings themselves stay hand-written and are the
  // only independent expectation for subject and the autoRetry tail; deriving
  // THOSE from the code under test would leave nothing guarded.
  const roster = viaErrorTextKinds(ERROR_BAR_KINDS);
  assert.equal(
    ERR_TEXT_TABLE.length,
    roster.length * 4,
    "every kind the registry routes through jobsErrorText, four branches each",
  );
  for (const [kind, branch, want] of ERR_TEXT_TABLE) {
    assert.equal(jobsErrorText(ERR_TEXT_ERRS[branch], kind), want, `${kind}/${branch}`);
  }
  // What this assertion catches: the table's kind set drifting away from the
  // registry's viaJobsErrorText column while the length and all forty-eight
  // wordings still line up — swap one kind's four rows for a duplicate of
  // another kind's and this is the only assertion in this file that moves.
  //
  // What it does NOT catch: a kind dropped from the table AND from the
  // registry in one edit. Both sides shrink together and all three assertions
  // in this test stay green. That edit is caught outside this test, by the
  // cross-checks that hold the registry against the production source, which
  // the same edit does not touch — among them "the registry and
  // errorBarKind's closed table agree, both ways" in this file, and
  // "jobsErrorText's call sites cover exactly the kinds the registry says go
  // through it" in build.test.mjs.
  assert.deepEqual(
    [...new Set(ERR_TEXT_TABLE.map((r) => r[0]))].sort(),
    roster,
    "the table covers exactly the kinds the registry routes through jobsErrorText",
  );
});

test("negative control: only the roster assertion sees a kind swapped for a duplicate", () => {
  // fu_ebafa962. The deepEqual above claims to be the one assertion in this
  // file that moves when the table's kind set drifts. That was measured once
  // by hand (swap users' four rows for a second copy of schedules' four ->
  // 151 pass, 1 fail) and then had no resident control. This is it, done in
  // memory on a copy: the real table is never touched.
  const sched = ERR_TEXT_TABLE.filter((r) => r[0] === "schedules");
  assert.equal(sched.length, 4, "premise: schedules has four rows");
  assert.equal(
    ERR_TEXT_TABLE.filter((r) => r[0] === "users").length,
    4,
    "premise: users has four rows",
  );
  let i = 0;
  const swapped = ERR_TEXT_TABLE.map((r) => (r[0] === "users" ? sched[i++] : r));

  // The two checks that do NOT move: same length, and every row still agrees
  // with jobsErrorText. That is the whole point — this edit is invisible to
  // both of them, which is why the third one has to exist.
  assert.equal(swapped.length, ERR_TEXT_TABLE.length, "the length is unchanged");
  for (const [kind, branch, want] of swapped) {
    assert.equal(jobsErrorText(ERR_TEXT_ERRS[branch], kind), want, `${kind}/${branch}`);
  }

  // The one that does move, said as a same-shaped difference rather than a
  // bare notDeepEqual (r_a39133f0): exactly "users" goes missing from the
  // table's kind set, and nothing new appears.
  assert.deepEqual(diffSets(viaErrorTextKinds(ERROR_BAR_KINDS), [...new Set(swapped.map((r) => r[0]))]), {
    onlyInFirst: ["users"],
    onlyInSecond: [],
  });
});

// ---------------------------------------------------------------------------
// redactCreds — the one credential pass, shared by the list and both detail
// panels. The four tests below are mis-fire probes: each pins one piece of the
// regex, so widening it is caught rather than silently accepted.
// ---------------------------------------------------------------------------

test("redactCreds replaces every credential on a line, not just the first", () => {
  const out = redactCreds("from https://u1:p1@a.com/x to https://u2:p2@b.com/y");
  // Counted, not `includes`: a non-global regex would still contain "//***@".
  assert.equal(count(out, "//***@"), 2, "both credentials replaced");
  assert.doesNotMatch(out, /p1/, "first secret gone");
  assert.doesNotMatch(out, /p2/, "second secret gone");
});

test("redactCreds does not reach across whitespace", () => {
  // Widening `[^/@\s]+` to `[^/@]+` would swallow " b" and rewrite this line.
  const input = "check //a b@c now";
  assert.equal(redactCreds(input), input);
});

test("redactCreds leaves an empty user part alone", () => {
  // `+` not `*`: there is no credential here, so there is nothing to redact.
  const input = "https://@host/x";
  assert.equal(redactCreds(input), input);
});

test("redactCreds does not hit plain emails or scoped package paths", () => {
  for (const input of ["contact a@b.com", "/pkg/@scope/name"]) {
    assert.equal(redactCreds(input), input, input);
  }
});

test("redactCreds uses the same regex literal as the server's git-safety.ts", async () => {
  // Only the regex literal and the replacement string are compared, not the
  // bodies: the server takes `string`, this one normalises a missing optional
  // DTO field to "" instead of the text "null". That difference is deliberate.
  // The pattern is single-line, which is why `redactCreds` keeps its
  // `.replace(...)` call on one line; reflowing it fails here, by design.
  const LITERAL = /\.replace\((\/[^\n]*?\/g),\s*("(?:[^"\\]|\\.)*")\)/;
  const credLiteral = (src, where) => {
    const m = src.match(LITERAL);
    assert.ok(m, `no single-line .replace(<regex>, "<repl>") found in ${where}`);
    return [m[1], m[2]];
  };
  const text = await readFile(
    resolve(root, "../server/src/review/git-safety.ts"),
    "utf8",
  );
  // Slice from the function so a `.replace` added elsewhere in that file later
  // cannot be picked up instead.
  const i = text.indexOf("export function redactCreds");
  assert.ok(i >= 0, "server redactCreds still exists");
  assert.deepEqual(
    credLiteral(redactCreds.toString(), "web redactCreds"),
    credLiteral(text.slice(i), "server redactCreds"),
    "the two copies have drifted apart",
  );
});

// ---------------------------------------------------------------------------
// The coverage surface of that one pattern — bl_3f50dd6e-6d0.
//
// Three things hold for EVERY test below, stated once here rather than ten
// times over:
//
//  1. They are green on the UNCHANGED code. They lock in what the single
//     `//user@` pattern does and does not reach today; none of them is a pass
//     mark, and none of them is evidence that this round changed anything
//     (r_4f282970). The round's evidence is the mutation run in its report:
//     every test here was reddened by one single-edit widening or narrowing
//     of the regex, and each one went red on its own.
//  2. None of them says whether a shape ever reaches a screen. The jobs list
//     column and the 4xx wording keep the FIRST LINE only (`redactJobError`);
//     the task-detail status line, the log pane and the scan modal render the
//     whole text. "Not redacted" and "shown to a user" are different
//     questions and only the first is asked here.
//  3. Closing a gap — or narrowing the mis-fire — means editing the regex
//     literal, which is byte-identical to the server's `git-safety.ts` copy
//     and may not be changed from the front end alone (s_abfd696d). That is
//     why these are locked in rather than fixed.
//
// The inputs live in jobs-fixture.mjs (`REDACT_SHAPES`).
// ---------------------------------------------------------------------------

test("known limitation: a bare ghp_ token with no //…@ around it is NOT redacted", () => {
  // The residue of this shape is also pinned one level up, on the 4xx wording
  // path, by "httpErrorMessage: which credential shapes 5xx and 4xx actually
  // stop" (its corpus carries a bare rpat_ token). That one asks what survives
  // httpErrorMessage; this one asks what the pass itself does. Neither
  // replaces the other — do not delete one for the other's sake.
  const s = REDACT_SHAPES.bareGhp;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: a bare rsk_ skill token is NOT redacted either", () => {
  const s = REDACT_SHAPES.bareRsk;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: a bare JWT — three dot-separated segments — is NOT redacted", () => {
  // The sample deliberately does not carry the word "Bearer": that keeps this
  // test and the Authorization-header one below separately mutatable.
  const s = REDACT_SHAPES.bareJwt;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: a token in a URL PATH segment is NOT redacted", () => {
  // A path segment carries no `@`, so the pattern has nothing to anchor on.
  const s = REDACT_SHAPES.pathToken;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: a token in a query string is NOT redacted", () => {
  // Also pinned one level up by the httpErrorMessage shapes test; see the
  // first test in this block for why both are kept.
  const s = REDACT_SHAPES.queryToken;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: an echoed Authorization: Bearer header is NOT redacted", () => {
  const s = REDACT_SHAPES.bearerHeader;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("known limitation: a wholly percent-encoded URL is NOT redacted", () => {
  // `//` and `@` are both encoded away (`%2F%2F`, `%40`), so no match is left
  // to make. Contrast with the escaped-user-part test below, which IS covered:
  // the two halves of "percent-encoding" answer differently, which is why this
  // round reports them as two rows and not one.
  const s = REDACT_SHAPES.encodedUrl;
  assert.equal(redactCreds(s), s, "documented gap, see redactCreds's NOT-covered list");
});

test("a token or a JWT in the user position IS redacted — the prefix is irrelevant", () => {
  // The counterpart to the gaps above: what the pattern keys on is `//…@`, not
  // what the secret looks like. Locked in so a later round cannot justify
  // widening the word list with "these were not covered either" — they are.
  assert.equal(
    redactCreds(REDACT_SHAPES.ghpInUrl),
    "clone https://***@github.com/o/r.git failed",
  );
  assert.equal(
    redactCreds(REDACT_SHAPES.jwtInUrl),
    "https://***@git.example.com/r",
  );
});

test("percent-escapes INSIDE the user part do not stop the redaction", () => {
  // `%` is not excluded by `[^/@\s]`, so an escaped `@` in the password still
  // matches. This is the half of "percent-encoding" that IS covered.
  assert.equal(redactCreds(REDACT_SHAPES.encodedUser), "https://***@host/r.git");
});

test("known mis-fire: a bare address after // IS rewritten, credential or not", () => {
  // Current behaviour, locked in, NOT endorsed: the pattern cannot tell a
  // credential from an address, so a harmless profile URL comes back masked
  // and whoever is reading the error is told a secret was there when none was.
  // Not fixed this round — narrowing the literal is the same cross-package
  // change as widening it; the backlog entry pairs the two. The plain-email
  // case (no `//` in front) is untouched and stays pinned by "redactCreds does
  // not hit plain emails or scoped package paths".
  assert.equal(
    redactCreds(REDACT_SHAPES.emailAfterSlashes),
    "see https://***@example.com/profile",
  );
});

// ---------------------------------------------------------------------------
// redactJobError — the list form: redact, first line, truncate. fu_e8cf8777.
// ---------------------------------------------------------------------------

test("redactJobError keeps the first line only", () => {
  assert.equal(redactJobError(MULTILINE_ERROR, 120), "first line of the failure");
  assert.doesNotMatch(redactJobError(MULTILINE_ERROR, 120), /second line/);
});

test("redactJobError truncates past max and marks it with an ellipsis", () => {
  const out = redactJobError(LONG_ERROR, 120);
  assert.equal(out.length, 121, "120 kept plus the ellipsis");
  assert.ok(out.endsWith("…"), "truncation is visible");
  assert.equal(out.slice(0, 120), LONG_ERROR.slice(0, 120), "the kept part is the head");
});

test("jobsErrorText truncates a 4xx body at 200", () => {
  const text = jobsErrorText(new Error("HTTP 400: " + "x".repeat(300)), "jobs");
  const body = text.slice(text.indexOf(":") + 1);
  assert.equal(body.length, 201, "200 kept plus the ellipsis");
  assert.ok(body.endsWith("…"));
});

// ---------------------------------------------------------------------------
// The three detail renderers. Each owns one of the three sites this round
// fixes, so removing redaction from one reddens only its own tests.
// ---------------------------------------------------------------------------

test("jobErrorHtml keeps credentials out of the task-detail status line", () => {
  const out = jobErrorHtml(JOB_WITH_CREDS.error);
  assert.doesNotMatch(out, /ghp_SECRET/, "token must not reach the DOM");
  assert.ok(out.includes("//***@"), "credentials replaced in place");
  assert.ok(out.startsWith(" · 错误: "), "same prefix as before the split");
});

test("jobErrorHtml renders nothing when there is no error", () => {
  for (const empty of ["", undefined, null]) {
    assert.equal(jobErrorHtml(empty), "", String(empty));
  }
});

test("jobLogsHtml redacts every log line, and the joined pane too", () => {
  // Two stages on purpose: asserting only the joined text would pass even if
  // just the first element were redacted.
  const lines = redactJobLogs(JOB_WITH_CREDS.logs);
  assert.equal(lines.length, 2, "no line dropped");
  for (const line of lines) {
    assert.doesNotMatch(line, /ghp_SECRET/, line);
    assert.ok(line.includes("//***@"), line);
  }
  const pane = jobLogsHtml(JOB_WITH_CREDS.logs);
  assert.doesNotMatch(pane, /ghp_SECRET/, "token must not reach the DOM");
  assert.equal(count(pane, "//***@"), 2, "both lines redacted in the pane");
});

test("jobLogsHtml keeps every line in full — no first-line, no truncation", () => {
  const pane = jobLogsHtml([LONG_ERROR, "second", "third"]);
  assert.equal(pane.split("\n").length, 3, "line count preserved");
  assert.ok(pane.includes(LONG_ERROR), "a 150-char log line is not cut at 120");
  assert.doesNotMatch(pane, /…/, "the list's ellipsis rule does not apply here");
});

test("jobLogsHtml renders (无) for empty or absent logs", () => {
  for (const empty of [[], undefined, null, "not an array"]) {
    assert.equal(jobLogsHtml(empty), "(无)", String(empty));
  }
});

test("scanBranchErrorHtml redacts a failed scheduled-scan branch", () => {
  const out = scanBranchErrorHtml(JOB_WITH_CREDS.error);
  assert.doesNotMatch(out, /ghp_SECRET/, "token must not reach the DOM");
  assert.ok(out.includes("//***@"), "credentials replaced in place");
  assert.ok(out.startsWith("<pre>") && out.endsWith("</pre>"), "same wrapper as before");
});

test("the same job.error is redacted in the list AND in the detail panel", () => {
  // The defect this round fixes: the list redacted, the detail panel did not.
  const list = jobsTableHtml([JOB_WITH_CREDS], { canWrite: true, now: NOW });
  const detail = jobErrorHtml(JOB_WITH_CREDS.error);
  for (const [where, html] of [["list", list], ["detail", detail]]) {
    assert.doesNotMatch(html, /ghp_SECRET/, `${where} leaks the token`);
    assert.ok(html.includes("//***@"), `${where} does not redact`);
  }
});

test("the jobs list never renders a job's logs, even if the server sends them", () => {
  // Locks in the premise the server-side change rests on: jobsTableHtml reads
  // pullRequest / id / findingsCount / createdAt / engine / status / progress /
  // error and nothing else.
  //
  // This is green on the pre-change code too — it is NOT evidence that the
  // server stopped sending `logs` (A1 and the whitelist test in
  // packages/server/test/rest-api.test.ts are). It is what stops the table
  // from starting to read them.
  const SENTINEL = "LOGS_ONLY_SENTINEL_7F3A";
  const html = jobsTableHtml([{ ...JOBS[0], logs: [SENTINEL] }], { canWrite: true, now: NOW });
  assert.ok(html.includes("<table>"), "the table did render");
  assert.ok(!html.includes(SENTINEL), "a log line reached the list table");
});

test("the three detail renderers still HTML-escape", () => {
  const payload = '<img src=x onerror=alert(1)>"';
  const outs = {
    jobErrorHtml: jobErrorHtml(payload),
    jobLogsHtml: jobLogsHtml([payload]),
    scanBranchErrorHtml: scanBranchErrorHtml(payload),
  };
  for (const [name, out] of Object.entries(outs)) {
    assert.ok(out.includes("&lt;img"), `${name}: angle brackets escaped`);
    assert.ok(out.includes("&quot;"), `${name}: double quote escaped`);
    assert.ok(!out.includes(payload), `${name}: raw payload never appears`);
    assert.doesNotMatch(out, /<img/, `${name}: no live tag`);
  }
});

test("known limitation: a credential split across two log lines is NOT redacted", () => {
  // This locks in current behaviour; it is not a pass mark. `[^/@\s]+` excludes
  // the newline, so a credential broken over a line boundary never matches.
  // Covering it would mean redacting across log-line boundaries, which widens
  // the mis-fire surface a long way — deliberately out of scope this round.
  const pane = jobLogsHtml(SPLIT_CRED_LOGS);
  assert.match(pane, /ghp_SPLIT/, "documented gap, see redactCreds's NOT-covered list");
});

// ---------------------------------------------------------------------------
// The skill-install path: a once-per-session cache that does NOT cache
// failure, and a command builder that says "no command" out loud.
// ---------------------------------------------------------------------------

test("makeOnceCache: a success is fetched once and reused", async () => {
  let calls = 0;
  const c = makeOnceCache(async () => { calls += 1; return { token: "rsk_x" }; });
  assert.deepEqual(await c.get(), { token: "rsk_x" });
  assert.deepEqual(await c.get(), { token: "rsk_x" });
  assert.equal(calls, 1, "the second get must not re-fetch");
});

test("makeOnceCache: a failure returns null and is NOT cached", async () => {
  // The whole point of the round: one blip used to poison the session.
  let calls = 0;
  const c = makeOnceCache(async () => { calls += 1; throw new Error("HTTP 500"); });
  assert.equal(await c.get(), null);
  assert.equal(calls, 1);
  assert.equal(await c.get(), null);
  assert.equal(calls, 2, "a failed fetch must be retried on the next call");
});

test("makeOnceCache: recovers without a reload once the server comes back", async () => {
  let calls = 0;
  const c = makeOnceCache(async () => {
    calls += 1;
    if (calls <= 2) throw new Error("HTTP 500");
    return { token: "rsk_live" };
  });
  assert.equal(await c.get(), null);
  assert.equal(await c.get(), null);
  assert.deepEqual(await c.get(), { token: "rsk_live" }, "third call succeeds");
  assert.equal(calls, 3);
  assert.deepEqual(await c.get(), { token: "rsk_live" });
  assert.equal(calls, 3, "and the success IS cached");
});

test("makeOnceCache: invalidate() drops a cached success (sign-out / sign-in)", async () => {
  let calls = 0;
  const c = makeOnceCache(async () => { calls += 1; return { token: "t" + calls }; });
  assert.deepEqual(await c.get(), { token: "t1" });
  c.invalidate();
  assert.deepEqual(await c.get(), { token: "t2" });
  assert.equal(calls, 2);
});

test("makeOnceCache: a cached falsy value still counts as cached", async () => {
  // `has` rather than `value == null`: no real response is falsy today, but the
  // cache must not depend on the response's shape to know it has run.
  let calls = 0;
  const c = makeOnceCache(async () => { calls += 1; return 0; });
  assert.equal(await c.get(), 0);
  assert.equal(await c.get(), 0);
  assert.equal(calls, 1);
});

test("makeOnceCache: a fetch in flight when invalidate() lands is discarded, not cached", async () => {
  // Change account or sign out and the old token's request may still be in
  // the air. However late it lands, it must not write the previous account's
  // value back, or every page after it renders an install command carrying
  // the old account's token.
  const defer = () => { let r; const p = new Promise((res) => (r = res)); return { p, r }; };
  let calls = 0; const pending = [];
  const c = makeOnceCache(() => { calls += 1; const d = defer(); pending.push(d); return d.p; });
  const inFlight = c.get();
  c.invalidate();                       // account changed
  pending[0].r({ token: "OLD" });       // only now does the old request land
  assert.equal(await inFlight, null, "a superseded fetch must not hand back the old value");
  const next = c.get();
  assert.equal(calls, 2, "the cache must be empty, so the next get() refetches");
  pending[1].r({ token: "NEW" });
  assert.deepEqual(await next, { token: "NEW" });
  assert.deepEqual(await c.get(), { token: "NEW" });
  assert.equal(calls, 2, "the new value is cached normally");
});

test("makeOnceCache: without an invalidate in between, a slow fetch still caches", async () => {
  // The guard keys on invalidate(), not on how long the fetch took: slowness
  // alone must not stop a result being cached.
  let calls = 0;
  const c = makeOnceCache(async () => { calls += 1; await new Promise((r) => setTimeout(r, 5)); return { token: "t" }; });
  assert.deepEqual(await c.get(), { token: "t" });
  assert.deepEqual(await c.get(), { token: "t" });
  assert.equal(calls, 1);
});

test("skillInstallCmd: a real token becomes an Authorization header", () => {
  const cmd = skillInstallCmd({ kind: "user", token: "rsk_abc", configured: true }, "codex", "https://rp.example");
  assert.ok(cmd.includes('-H "Authorization: Bearer rsk_abc"'));
  assert.ok(cmd.startsWith("curl -fsSL "));
  assert.ok(cmd.includes("https://rp.example/skill/codex/install.sh"));
});

test("skillInstallCmd: an env admin with no ADMIN_TOKEN gets the placeholder", () => {
  const cmd = skillInstallCmd({ kind: "admin", token: "", configured: false }, "claude", "https://rp.example");
  assert.ok(cmd.includes('-H "Authorization: Bearer <ADMIN_TOKEN>"'));
});

test("skillInstallCmd: no skill -> null, never a command that is sure to 401", () => {
  assert.equal(skillInstallCmd(null, "claude", "https://rp.example"), null);
  assert.equal(skillInstallCmd(undefined, "claude", "https://rp.example"), null);
  // The old fallback DTO shape, which the server in fact never sends.
  assert.equal(skillInstallCmd({ kind: "user", token: "", configured: false }, "claude", "https://o"), null);
});

test("skillInstallCmd: every reachable return is either null or carries auth", () => {
  // Exhaustive over the inputs the call sites can produce: there is no third
  // state any more — the un-authenticated `curl … | sh` branch is gone.
  const inputs = [
    null,
    undefined,
    {},
    { kind: "user", token: "", configured: false },
    { kind: "admin", token: "", configured: false },
    { kind: "admin", token: "AT" },
    { kind: "user", token: "rsk_x", configured: true },
    { token: "rpat_y" },
  ];
  for (const skill of inputs) {
    for (const host of ["claude", "codex", "cursor"]) {
      const r = skillInstallCmd(skill, host, "https://rp.example");
      assert.ok(
        r === null || /Authorization: Bearer/.test(r),
        `${JSON.stringify(skill)} / ${host} -> ${r}`,
      );
    }
  }
});

test("skillInstallCmd: a missing origin degrades to a relative URL, never 'undefined'", () => {
  // Locks the slip this round nearly shipped: a call site that forgot to pass
  // location.origin used to render `curl … undefined/skill/…`.
  for (const origin of [undefined, null]) {
    const cmd = skillInstallCmd({ token: "rsk_x" }, "claude", origin);
    assert.ok(cmd.includes(" /skill/claude/install.sh "), cmd);
    assert.doesNotMatch(cmd, /undefined/, cmd);
    assert.doesNotMatch(cmd, /\bnull\b/, cmd);
  }
});

test("skillUnavailableHtml: a notice, not a command the user can copy and fail with", () => {
  const h = skillUnavailableHtml();
  assert.doesNotMatch(h, /curl/, "no command at all");
  assert.doesNotMatch(h, /data-copy/, "nothing for addCopyButtons to pick up");
  assert.match(h, /data-skill-unavailable/, "the hook tests and the DOM probe look for");
  assert.match(h, /刷新/, "tells the user the one thing that helps");
});

// ---------------------------------------------------------------------------
// api()'s message channel: what the server's error text is allowed to become.
// ---------------------------------------------------------------------------

const CREDS = "https://u:ghp_SECRETTOKEN123@github.com/o/r.git";

test("httpErrorMessage: a 5xx never interpolates the server's detail at all", () => {
  const msg = httpErrorMessage(500, "clone failed: " + CREDS, "/api/jobs");
  assert.doesNotMatch(msg, /SECRETTOKEN123/);
  assert.doesNotMatch(msg, /ghp_/);
  assert.doesNotMatch(msg, /github\.com/, "not just the token: the whole detail is dropped");
  assert.equal(msg, "HTTP 500: 服务暂时不可用 for /api/jobs");
});

test("httpErrorMessage: a 4xx keeps the server's wording but redacts it", () => {
  const msg = httpErrorMessage(404, "clone failed: " + CREDS, "/api/jobs");
  assert.doesNotMatch(msg, /SECRETTOKEN123/);
  assert.ok(msg.includes("//***@"), "the credential is replaced in place");
  assert.ok(msg.includes("clone failed"), "the useful part survives");
});

test("httpErrorMessage: which credential shapes 5xx and 4xx actually stop", () => {
  // Written as assertions so the residue cannot change unnoticed. 5xx stops
  // everything because it drops the detail; 4xx only catches `user:pass@`,
  // which is the whole of redactCreds's pattern this round.
  const corpus = [
    [CREDS, false],
    ["Authorization: Bearer ghp_SECRETTOKEN123", true],
    ["GET /x?token=ghp_SECRETTOKEN123", true],
    ["bad token rpat_SECRETTOKEN123", true],
  ];
  for (const [detail, leaksOn4xx] of corpus) {
    assert.doesNotMatch(
      httpErrorMessage(503, detail, "/api/x"),
      /SECRETTOKEN123/,
      `5xx must not leak: ${detail}`,
    );
    const m4 = httpErrorMessage(400, detail, "/api/x");
    assert.equal(
      /SECRETTOKEN123/.test(m4),
      leaksOn4xx,
      `4xx residue changed for: ${detail}`,
    );
  }
});

test("httpErrorMessage: the HTTP <code> prefix jobsErrorText classifies on survives", () => {
  for (const s of [500, 502, 503]) {
    assert.match(httpErrorMessage(s, "x", "/p"), /^HTTP 5\d\d/);
    assert.equal(
      jobsErrorText(new Error(httpErrorMessage(s, "x", "/p")), "jobs"),
      "任务列表加载失败:服务暂时不可用,稍后自动重试",
      `status ${s} must land in the 5xx branch`,
    );
  }
  for (const s of [400, 401, 403, 404, 429]) {
    assert.match(httpErrorMessage(s, "x", "/p"), /^HTTP 4\d\d/);
    assert.match(
      jobsErrorText(new Error(httpErrorMessage(s, "x", "/p")), "jobs"),
      /^任务列表加载失败:HTTP 4\d\d/,
      `status ${s} must land in the 4xx branch`,
    );
  }
});

test("httpErrorMessage: the 4xx list wording is byte-for-byte what it used to be", () => {
  // The message api() built before this round. The 4xx branch now redacts and
  // truncates before jobsErrorText does it again; the concern was that the
  // double truncation would shorten the text. It does not — the two cuts land
  // in the same 200-char window and redactCreds is idempotent.
  const oldMessage = (status, detail, path) =>
    "HTTP " + status + (detail ? ": " + detail : "") + " for " + path;
  for (const len of [10, 100, 200, 400]) {
    const detail = "boom ".repeat(Math.ceil(len / 5)).slice(0, len);
    assert.equal(
      jobsErrorText(new Error(httpErrorMessage(404, detail, "/api/jobs?limit=50")), "jobs"),
      jobsErrorText(new Error(oldMessage(404, detail, "/api/jobs?limit=50")), "jobs"),
      `detail length ${len}`,
    );
  }
  // The one difference, and it is an improvement: a multi-line detail used to
  // take the " for <path>" tail down with it when the first line was cut.
  const multi = "boom\nstack frame 1\nstack frame 2";
  assert.equal(
    jobsErrorText(new Error(httpErrorMessage(404, multi, "/api/jobs?limit=50")), "jobs"),
    "任务列表加载失败:HTTP 404: boom for /api/jobs?limit=50",
  );
  assert.equal(
    jobsErrorText(new Error(oldMessage(404, multi, "/api/jobs?limit=50")), "jobs"),
    "任务列表加载失败:HTTP 404: boom",
  );
});

test("httpErrorMessage: a missing detail or path does not render 'undefined'", () => {
  for (const msg of [
    httpErrorMessage(404, "", "/api/x"),
    httpErrorMessage(404, null, "/api/x"),
    httpErrorMessage(404, "nope", null),
  ]) {
    assert.doesNotMatch(msg, /undefined/, msg);
    assert.doesNotMatch(msg, /\bnull\b/, msg);
  }
});

test("elideSecret: the DISPLAYED command abbreviates the token it carries", () => {
  // build.mjs renders <pre data-copy="<real cmd>" title="<elided cmd>">elideSecret(cmd)</pre>:
  // the copy button must keep the working command, the visible text must not
  // run 80 characters off the edge of the block.
  const tok = "rsk_" + "a".repeat(40);
  const out = elideSecret('curl -fsSL -H "Authorization: Bearer ' + tok + '" https://o/skill/claude/install.sh | sh');
  assert.ok(!out.includes(tok), "the full token must not survive in the visible text");
  assert.ok(out.startsWith("curl -fsSL "), "the rest of the command is untouched");
  assert.ok(out.endsWith("/skill/claude/install.sh | sh"));
  // Note the closing quote inside the tail: `\S{28,}` is greedy and the token
  // is followed by `"`, so the quote is part of the match and comes back as
  // the last of the six trailing characters. Pinned because it looks like a
  // bug and is not one — the command still reads as balanced, and tightening
  // the class would change what every install block has always displayed.
  assert.equal(
    out,
    'curl -fsSL -H "Authorization: Bearer rsk_aaaaaaaa\u2026aaaaa" https://o/skill/claude/install.sh | sh',
  );
});

test("elideSecret: a short token is left alone, so the placeholder stays readable", () => {
  // "<ADMIN_TOKEN>" is 13 chars, under the 28-char floor — eliding it would
  // turn the one branch that asks the user to substitute by hand into noise.
  const cmd = 'curl -fsSL -H "Authorization: Bearer <ADMIN_TOKEN>" https://o/skill/claude/install.sh | sh';
  assert.equal(elideSecret(cmd), cmd);
});

test("elideSecret: coerces instead of throwing, and elides every occurrence", () => {
  assert.equal(elideSecret(null), "null");
  assert.equal(elideSecret(undefined), "undefined");
  const t1 = "rsk_" + "b".repeat(40), t2 = "rpat_" + "c".repeat(40);
  const out = elideSecret("Bearer " + t1 + " then Bearer " + t2);
  assert.ok(!out.includes(t1) && !out.includes(t2), out);
});

test("jobsBackoffMs: the three steps loadJobs actually uses", () => {
  assert.equal(jobsBackoffMs(0), 0);
  assert.equal(jobsBackoffMs(1), 0, "the first failure waits for the normal 5s tick");
  assert.equal(jobsBackoffMs(2), 15000);
  assert.equal(jobsBackoffMs(3), 60000);
  assert.equal(jobsBackoffMs(4), 60000);
  assert.equal(jobsBackoffMs(99), 60000, "60s is the ceiling");
});

// ---- installBlockHtml ----
const INST_TOK = "rsk_" + "a".repeat(40);
const INST_CMD = 'curl -fsSL -H "Authorization: Bearer ' + INST_TOK + '" https://o/skill/claude/install.sh | sh';
// Attribute values come back HTML-escaped, so decode them: what the browser
// hands code back from `el.title` / `el.dataset.copy` is the decoded value,
// and that is the thing these tests are about. `&amp;` is reversed last so a
// literal "&quot;" in the command is not decoded twice.
const instUnesc = (v) => v
  .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"')
  .replace(/&#39;/g, "'").replace(/&amp;/g, "&");
const instAttrs = (html) =>
  Object.fromEntries([...html.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], instUnesc(m[2])]));
const instRawAttrs = (html) =>
  Object.fromEntries([...html.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const instVisible = (html) => instUnesc(html.split("</pre>")[0].split(">").pop());

test("installBlockHtml: the tooltip carries the elided command, never the full token", () => {
  const html = installBlockHtml("Claude Code", "~/.claude/skills/", INST_CMD);
  const a = instAttrs(html);
  // One rule, no alternatives: title === visible text === elideSecret(cmd).
  assert.equal(a.title, elideSecret(INST_CMD));
  assert.equal(a.title, instVisible(html));
  assert.ok(!a.title.includes(INST_TOK));
  // Structural, not a substring check: every title attribute in the returned
  // string has to pass, however many the block grows.
  for (const m of html.matchAll(/title="([^"]*)"/g)) {
    assert.doesNotMatch(instUnesc(m[1]), /Bearer \S{28,}/, `tooltip still carries a full token: ${m[1]}`);
  }
});

// At build.mjs:1050 (the card shown right after minting a personal token) the
// tooltip is shorter than something already on screen: build.mjs:1048 prints
// the whole token in a <code>. That is deliberate, not an oversight — the
// full token comes from that <code>, the full command from the copy button,
// and the tooltip was never either. Pinned so it is not "fixed" back later.
test("installBlockHtml: a freshly minted rpat_ token is elided in the tooltip too", () => {
  const tok = "rpat_" + "b".repeat(40);
  const cmd = 'curl -H "Authorization: Bearer ' + tok + '" https://o/x';
  const a = instAttrs(installBlockHtml("Codex", "~/.codex/skills/", cmd));
  assert.ok(!a.title.includes(tok));
  assert.ok(a["data-copy"].includes(tok)); // required by copy; accepted residual exposure
});

test("installBlockHtml: data-copy keeps the working command, the body is elided", () => {
  const html = installBlockHtml("Claude Code", "~/.claude/skills/", INST_CMD);
  assert.equal(instAttrs(html)["data-copy"], INST_CMD);
  assert.equal(instVisible(html), elideSecret(INST_CMD));
  assert.ok(!instVisible(html).includes(INST_TOK));
});

test("installBlockHtml: label, dir and cmd are all escaped", () => {
  const html = installBlockHtml('A&B<c>"d"', "~/'x'/&y/", `echo '<&">' && curl -H "Authorization: Bearer ${INST_TOK}" x`);
  // No attribute was cut short by a quote: none of the five controlled
  // characters may reach an attribute value as itself.
  for (const [k, v] of Object.entries(instRawAttrs(html))) {
    if (k === "class") continue;
    assert.doesNotMatch(v, /[<>"']/, `${k} is not escaped: ${v}`);
  }
  assert.match(html, /<label>A&amp;B&lt;c&gt;&quot;d&quot;</);
});

// Existing behaviour, not a bug: skillInstallCmd may return null, and this
// renders it as the literal "null". Whether that is reachable, and whether it
// should change, is a separate round — this only pins what happens today.
test('installBlockHtml: a null command renders the literal "null" (existing behaviour)', () => {
  const a = instAttrs(installBlockHtml("x", "y", null));
  assert.equal(a["data-copy"], "null");
  assert.equal(instVisible(installBlockHtml("x", "y", null)), "null");
});


// ---------------------------------------------------------------------------
// authRetryable — "keep the token and try again" vs "clear it and go back to
// the login gate". init() is its only caller.
// ---------------------------------------------------------------------------

test("authRetryable: a 401 never gets a retry", () => {
  // api() throws this exact string and has already cleared the token. Three
  // more requests carrying a token the server just refused is the thing this
  // first branch exists to stop, and it has to beat every regex below it.
  assert.equal(authRetryable(new Error("unauthorized")), false);
});

test("authRetryable: 5xx and a non-JSON 2xx are retried, other 4xx are not", () => {
  for (const m of ["HTTP 500: 服务暂时不可用 for /api/auth/me", "HTTP 503: x", "HTTP 599: x"]) {
    assert.equal(authRetryable(new Error(m)), true, m);
  }
  assert.equal(authRetryable(new Error("响应格式异常:服务返回的内容不是合法 JSON")), true);
  for (const m of ["HTTP 400: x", "HTTP 403: forbidden", "HTTP 404: x", "HTTP 429: x", "HTTP 499: x"]) {
    assert.equal(authRetryable(new Error(m)), false, m);
  }
});

test("authRetryable: a rejected fetch and anything unrecognised keep the token", () => {
  // The asymmetry is the whole argument: keeping a dead token costs one more
  // login, clearing a live one costs a session the reader did nothing to lose.
  assert.equal(authRetryable(new TypeError("Failed to fetch")), true);
  assert.equal(authRetryable(new Error("NetworkError when attempting to fetch resource.")), true);
  assert.equal(authRetryable(new Error("something nobody has seen")), true);
});

test("authRetryable: no message at all is still an answer, not a crash", () => {
  // init() hands it whatever came out of the catch. A thrown string, a thrown
  // null and a thrown object with no message all reach here.
  for (const e of [undefined, null, {}, "unauthorized", new Error("")]) {
    assert.equal(authRetryable(e), true, String(e));
  }
});

test("authRetryable: the three classifying regexes are anchored at the start", () => {
  // Not `includes`: a 4xx whose server detail quotes one of the other two
  // shapes must stay a 4xx. httpErrorMessage puts the server's own text into
  // the message, so this is reachable without anyone being malicious.
  assert.equal(authRetryable(new Error("HTTP 400: upstream said HTTP 503")), false);
  assert.equal(authRetryable(new Error("HTTP 400: 响应格式异常:上游这么说的")), false);
  // And the reverse: a transport failure whose text merely mentions a 4xx is
  // not a refusal by the server.
  assert.equal(authRetryable(new Error("Failed to fetch, server was at HTTP 403 earlier")), true);
});

/**
 * The cross-check the two functions' own comments promise, done by BEHAVIOUR
 * rather than by reading either body: one list of messages goes into both,
 * and jobsErrorText's wording says which of its four branches took it. If
 * either function's regexes move — an anchor dropped, 5\d\d widened, a
 * branch reordered — some message in the list changes bucket in one and not
 * the other and this goes red.
 *
 * The agreed table, and the one place the two legitimately differ:
 *   5xx       → retry      badjson → retry
 *   4xx       → clear      network → retry
 *   "unauthorized" is authRetryable's own first branch; jobsErrorText has no
 *   reason to know about it and buckets it as network. Listed explicitly so
 *   that the divergence is a stated fact rather than a gap in the list.
 */
test("authRetryable and jobsErrorText classify the same message the same way", () => {
  const bucket = (msg) => {
    const t = jobsErrorText(new Error(msg), "jobs");
    if (t.includes("服务暂时不可用")) return "5xx";
    if (t.includes("服务返回格式异常")) return "badjson";
    if (t.includes("网络连接失败")) return "network";
    return "4xx";
  };
  const retryForBucket = { "5xx": true, badjson: true, network: true, "4xx": false };

  const messages = [
    "HTTP 500: 服务暂时不可用 for /api/auth/me",
    "HTTP 503: x",
    "HTTP 599: x",
    "HTTP 400: bad request",
    "HTTP 403: forbidden: requires 'admin'",
    "HTTP 404: job not found: j1",
    "HTTP 429: slow down",
    "HTTP 499: x",
    "响应格式异常:服务返回的内容不是合法 JSON",
    "Failed to fetch",
    "NetworkError when attempting to fetch resource.",
    "",
    "something nobody has seen",
    // Anchor probes: the shapes appear, but not at the start.
    "upstream returned HTTP 500 to us",
    "proxy says 响应格式异常:x",
    "HTTP 400: upstream said HTTP 503",
    // Codes just outside both classes.
    "HTTP 302: x",
    "HTTP 200: x",
    "HTTP 600: x",
  ];
  // The list has to actually reach all four buckets, or agreement is cheap.
  const seen = new Set(messages.map(bucket));
  assert.deepEqual([...seen].sort(), ["4xx", "5xx", "badjson", "network"]);

  for (const m of messages) {
    assert.equal(
      authRetryable(new Error(m)),
      retryForBucket[bucket(m)],
      `${JSON.stringify(m)} is ${bucket(m)} to jobsErrorText`,
    );
  }
  // The stated divergence.
  assert.equal(bucket("unauthorized"), "network");
  assert.equal(authRetryable(new Error("unauthorized")), false);
});

// ---------------------------------------------------------------------------
// sevBadge —— 问题清单的严重度标记。本轮它从 scripts/build.mjs 的内联页面模板
// 搬进 src/render-jobs.mjs,于是第一次可以被 import 直接调。在此之前它只有
// test/dom-job-detail.test.mjs 与 test/dom-scan-detail.test.mjs 的无头 Chrome
// 用例能验,那两套仍然是登记有没有漏的终审(漏登记是 ReferenceError,源码断言
// 一概看不见),这里补的是函数本体的表驱动判定。
// ---------------------------------------------------------------------------

// 与 test/scan-detail-fixture.mjs 的 SEV_* 是同一套值,两边各自手写一份,改一
// 边要同时改另一边。期望文案一律测试侧手写,不从被测代码算(r_a145da0e)。
// 两条注入样本各只带它要守的那一个特征(r_d4fe4328):SEV_TEXT 只带 < >,守文本
// 插值点;SEV_ATTR 只带双引号,守 class 插值点。
const SEV_TEXT = "<img src=x onerror=1>";
const SEV_TEXT_ESC = "&lt;img src=x onerror=1&gt;";
const SEV_ATTR = 'x" data-probe=y "z';
const SEV_ATTR_ESC = "x&quot; data-probe=y &quot;z";

const SEV_PRE = '<span class="sev sev-';
const SEV_MID = '">';
const SEV_SUF = "</span>";

/**
 * 把 sevBadge 的输出切成 class 那半和文本那半。sevBadge 只有一个入参,同一个值
 * 同时落到两个插值点,整串逐字节比会让两侧的变异互相顶替、归属不清
 * (r_5032e706),所以判据按插值点切半边。
 *
 * 分隔点取**最后**一个 `">`:去掉某一半的转义之后,另一半里可能冒出 `">`,从
 * 左边找会切错位置。测试侧自己实现,不用被测代码的任何函数算期望值。
 */
function sevParts(out) {
  assert.ok(out.startsWith(SEV_PRE) && out.endsWith(SEV_SUF), `形状不对: ${out}`);
  const rest = out.slice(SEV_PRE.length, -SEV_SUF.length);
  const i = rest.lastIndexOf(SEV_MID);
  assert.notEqual(i, -1, `找不到属性与文本的分界: ${out}`);
  return { cls: rest.slice(0, i), text: rest.slice(i + SEV_MID.length) };
}

// 四个合法值的整串期望。这张表同时钉住中文文案**和** class 永远是英文原值,所
// 以不再另写一条「class 没被翻译」的断言 —— 在整串相等面前它恒真(r_8a2781e2)。
const SEV_BADGE_EXPECT = [
  ["critical", '<span class="sev sev-critical">致命</span>'],
  ["major", '<span class="sev sev-major">严重</span>'],
  ["minor", '<span class="sev sev-minor">次要</span>'],
  ["info", '<span class="sev sev-info">提示</span>'],
];

// 词表外的值与原型上的键名:一律原样回显,不翻译、不摸原型。四个样本都不含
// < > " &,所以整串相等不会跟转义类变异串味。
const SEV_PASSTHROUGH = [
  ["constructor", '<span class="sev sev-constructor">constructor</span>'],
  ["toString", '<span class="sev sev-toString">toString</span>'],
  ["__proto__", '<span class="sev sev-__proto__">__proto__</span>'],
  ["weird", '<span class="sev sev-weird">weird</span>'],
];

test("sevBadge: 四个合法值的标记整串逐字节钉死", () => {
  for (const [sev, want] of SEV_BADGE_EXPECT) assert.equal(sevBadge(sev), want, sev);
});

test("sevBadge: 原型上的键名与词表外的值都原样回显", () => {
  // 不写 doesNotMatch(/native code/) 这类辅助断言 —— 整串相等更强;「函数源码
  // 真会上屏」的正面凭据在下面 MU1 那条对照里给。
  for (const [sev, want] of SEV_PASSTHROUGH) assert.equal(sevBadge(sev), want, sev);
});

test("sevBadge: 文本插值点的注入只是文字", () => {
  // 本条只判**文本**那一半。同一个样本落进 class 那半不是本条的守护对象,那一
  // 半由下一条用它自己的样本守(r_14a7b250)。
  assert.equal(sevParts(sevBadge(SEV_TEXT)).text, SEV_TEXT_ESC);
});

test("sevBadge: class 插值点的注入不会把属性提前闭合", () => {
  // 同样只判 class 那一半,文本那半由上一条守。
  assert.equal(sevParts(sevBadge(SEV_ATTR)).cls, SEV_ATTR_ESC);
});

// --- sevBadge 的四条变异对照 -----------------------------------------------
// 做法照本文件上面那几条闭表对照:readRenderJobs() → subOnce() 单点替换 →
// 以 data: URL 把副本当模块加载,真模块一个字节不写。subOnce 自带「锚点恰好命
// 中一次」检查,上游重排会响亮地红,而不是静默跳过。
//
// **不滤注释**(r_9d038a56(2)):这是语义类变异,要的是除那一处外与真模块逐字
// 节相同的副本;本文件里有大量 HTML 模板串,滤注释会删掉模板里 trim 后以 //
// 开头的行,语法照样合法而输出悄悄变了。
//
// 四条与上面四条用例一一对应,无一条顶替另一条。
const SEV_GUARD_EXPR = "Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev";

async function loadMutatedSevBadge(needle, replacement) {
  const bad = subOnce(await readRenderJobs(), needle, replacement);
  const mod = await import("data:text/javascript," + encodeURIComponent(bad));
  return mod.sevBadge;
}

test("negative control MU1: 拆掉原型保护,原型上的键名就把函数源码带上屏", async () => {
  const bad = await loadMutatedSevBadge(SEV_GUARD_EXPR, "SEV_LABEL[sev] || sev");
  // 前提:变异确实落地了。没有这一句,下面任何「仍绿」都可能只是因为什么都没改。
  assert.match(bad("constructor"), /native code/, "MU1 没让原型键摸到原型");
  assert.match(bad("__proto__"), /\[object Object\]/, "MU1 没让 __proto__ 摸到原型");
  // 另外三条用例的样本零行为变化,所以 MU1 只打红「原样回显」那一条。
  for (const [sev, want] of SEV_BADGE_EXPECT) assert.equal(bad(sev), want, `合法值 ${sev} 不该变`);
  assert.equal(bad("weird"), '<span class="sev sev-weird">weird</span>', "普通词表外值不该变");
  assert.equal(sevParts(bad(SEV_TEXT)).text, SEV_TEXT_ESC, "文本那半不该变");
  assert.equal(sevParts(bad(SEV_ATTR)).cls, SEV_ATTR_ESC, "class 那半不该变");
});

test("negative control MU2: 文本那半的 escHtml 没了,注入就原样进了文本", async () => {
  const bad = await loadMutatedSevBadge(`>${"$"}{escHtml(${SEV_GUARD_EXPR})}<`, `>${"$"}{${SEV_GUARD_EXPR}}<`);
  assert.equal(sevParts(bad(SEV_TEXT)).text, SEV_TEXT, "MU2 没让文本那半漏掉转义");
  // class 那半仍然转义 —— 这正是 MU2 与 MU3 不互相顶替的地方。
  assert.equal(sevParts(bad(SEV_ATTR)).cls, SEV_ATTR_ESC, "class 那半不该变");
  for (const [sev, want] of SEV_BADGE_EXPECT) assert.equal(bad(sev), want, `合法值 ${sev} 不该变`);
  for (const [sev, want] of SEV_PASSTHROUGH) assert.equal(bad(sev), want, `回显值 ${sev} 不该变`);
});

test("negative control MU3: class 那半的 escHtml 没了,带引号的值就把属性提前闭合", async () => {
  const bad = await loadMutatedSevBadge(`sev-${"$"}{escHtml(sev)}`, `sev-${"$"}{sev}`);
  assert.equal(sevParts(bad(SEV_ATTR)).cls, SEV_ATTR, "MU3 没让 class 那半漏掉转义");
  assert.equal(sevParts(bad(SEV_TEXT)).text, SEV_TEXT_ESC, "文本那半不该变");
  for (const [sev, want] of SEV_BADGE_EXPECT) assert.equal(bad(sev), want, `合法值 ${sev} 不该变`);
  for (const [sev, want] of SEV_PASSTHROUGH) assert.equal(bad(sev), want, `回显值 ${sev} 不该变`);
});

test("negative control MU4: 闭表里的文案改一个字,整串逐字节那条就抓得到", async () => {
  const bad = await loadMutatedSevBadge('major: "严重"', 'major: "严正"');
  assert.equal(bad("major"), '<span class="sev sev-major">严正</span>', "MU4 没改到那个文案");
  // 另外三个合法值没动,两条注入样本与原型键也没动。
  for (const [sev, want] of SEV_BADGE_EXPECT) {
    if (sev !== "major") assert.equal(bad(sev), want, `合法值 ${sev} 不该变`);
  }
  for (const [sev, want] of SEV_PASSTHROUGH) assert.equal(bad(sev), want, `回显值 ${sev} 不该变`);
  assert.equal(sevParts(bad(SEV_TEXT)).text, SEV_TEXT_ESC, "文本那半不该变");
  assert.equal(sevParts(bad(SEV_ATTR)).cls, SEV_ATTR_ESC, "class 那半不该变");
});
