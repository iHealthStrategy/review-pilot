/**
 * Pure HTML builders for the tasks (jobs) list.
 *
 * These functions are inlined verbatim into `dist/index.html` by
 * `scripts/build.mjs` (via `Function.prototype.toString()`), so the code the
 * browser runs and the code `test/render-jobs.test.mjs` imports are literally
 * the same function objects — there is no second copy to drift.
 *
 * Which means:
 *   1. declare everything with `function name(...)` (a declaration stringifies
 *      to a standalone statement, and hoists inside the inline script);
 *   2. never reference an identifier defined outside this file;
 *   3. never touch `document` / `window` / `fetch` — DOM writing and event
 *      binding stay in the inline `renderJobs`;
 *   4. never write the literal `</script`, which would cut the inline script
 *      short (the build asserts this).
 *
 * Since the credential-redaction round these also feed the task-detail panel
 * (`showJob`) and the scheduled-scan result modal (`showScanDetail`), not just
 * the list — see `jobErrorHtml`, `jobLogsHtml` and `scanBranchErrorHtml`.
 */

function escHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

/**
 * Replace inline `user:token@` credentials in free text.
 *
 * `worker/worker.ts` and `schedule/scan-service.ts` write arbitrary downstream
 * exception text into `job.error` / `lastScan.branches[].error` without
 * redacting it, and both run `git clone` — a clone failure echoes the remote
 * URL, token and all, straight into stderr.
 *
 * This covers THREE renderers of job/scan data, and only three: the jobs list
 * column (`jobsTableHtml` via `redactJobError`), the task-detail panel
 * (`jobErrorHtml`, `jobLogsHtml`) and the scheduled-scan result modal
 * (`scanBranchErrorHtml`). The same pass is reached a second way, by the 4xx
 * branches of `jobsErrorText`, `scheduleOpText` and `httpErrorMessage`, which
 * call `redactJobError` on the server's own wording.
 *
 * It does NOT cover the 16 places in build.mjs that put an exception's own
 * message on screen (6 `alert(e.message)`, 7 `out.textContent = "✗ " +
 * e.message`, and 3 through `scheduleOpText` — #schedules' inline write
 * buttons, which used to be `alert` too; the TOTAL is unchanged, only the
 * shape of three of them). That text is built by `api()`, not by this
 * function, and is handled on its own channel by `httpErrorMessage`: 5xx
 * never interpolates the server's detail at all, 4xx goes through
 * `redactJobError` — so on the 5xx path the gaps listed below are moot,
 * and on the 4xx path they are not.
 *
 * The regex and the replacement string are byte-identical to the server's
 * `packages/server/src/review/git-safety.ts` `redactCreds`, and
 * `render-jobs.test.mjs` asserts exactly that — the two cannot drift apart
 * silently. Keep `.replace(<regex>, "<replacement>")` on ONE line; the
 * assertion extracts it with a single-line pattern. (The bodies are NOT
 * identical on purpose: the server takes `string`, this one is handed an
 * optional DTO field and must normalise `null`/`undefined` to `""` rather than
 * to the text `"null"`.)
 *
 * NOT covered — deliberate, decided this round. Widening the pattern would also
 * change what the jobs list has always rendered, and would break the
 * byte-for-byte invariant with the server's `git-safety.ts` copy, which is out
 * of this round's scope:
 *   - `Authorization: Bearer <token>` echoed into an error message;
 *   - `?token=` / `?access_token=` query parameters;
 *   - bare token prefixes (`ghp_…`, `rsk_…`, `rpat_…`) with no `user:…@` URL
 *     around them — the pattern keys on the URL shape, never on the token;
 *   - a JWT (three dot-separated segments) sitting in free text: same reason,
 *     and the dot is not special to this pattern;
 *   - a token in a URL PATH segment (`…/repos/<token>/status`): the match
 *     needs an `@`, and a path segment has none;
 *   - a URL that is itself percent-encoded
 *     (`https%3A%2F%2Fuser%3A<token>%40host`): neither `//` nor `@` survives
 *     the encoding. The opposite case IS covered — percent-escapes inside the
 *     user part (`https://user:p%40ss@host`) still match, because `%` is not
 *     excluded by the character class;
 *   - a credential split across two lines within ONE string: the character
 *     class `[^/@\s]` excludes `\s`, so the match stops at the newline — a
 *     credential whose `user:pass` and `@host` straddle a line break is never
 *     seen as one token;
 *   - a credential split across two LOG lines: `redactJobLogs` maps over the
 *     array line by line, so each line is matched on its own and a credential
 *     spanning two array elements is invisible to the regex by construction.
 *     Both are locked in by known-limitation tests.
 *
 * A MIS-FIRE in the other direction, same cause: anything shaped `//<text>@`
 * is rewritten whether or not it is a credential, so a bare address in a URL
 * (`https://ops@example.com/profile`) comes back masked and the reader is told
 * a secret was there when none was. A plain email with no `//` in front is
 * untouched. Narrowing the pattern is the same cross-package change as
 * widening it, so this is locked in by a test rather than fixed; the backlog
 * entry that widens the word list carries this corpus with it.
 */
function redactCreds(s) {
  return String(s == null ? "" : s).replace(/\/\/[^/@\s]+@/g, "//***@");
}

/**
 * The jobs-list form: redact, then first line only, then truncate to `max`
 * with an ellipsis. Behaviour is unchanged from when these three steps were
 * one function — the list column and `jobsErrorText`'s 4xx branch both still
 * call it exactly as before.
 */
function redactJobError(s, max) {
  let t = redactCreds(s);
  t = t.split("\n")[0];
  if (t.length > max) t = t.slice(0, max) + "…";
  return t;
}

/**
 * The log-pane form: redact every line, keep all of them, truncate nothing —
 * in a log pane the whole text is the point, which is exactly why the list's
 * first-line-and-120-chars rule must NOT be reused here. `logs` is optional in
 * the DTO, so a non-array collapses to an empty list.
 */
function redactJobLogs(lines) {
  return Array.isArray(lines) ? lines.map(redactCreds) : [];
}

/** Relative time. `now` is passed in so tests are not clock-dependent. */
function relTime(iso, now) {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return String(iso == null ? "" : iso);
  const d = now - t;
  if (d < 60000) return "刚刚";
  if (d < 3600000) return Math.floor(d / 60000) + " 分钟前";
  if (d < 86400000) return Math.floor(d / 3600000) + " 小时前";
  if (d < 2592000000) return Math.floor(d / 86400000) + " 天前";
  return String(iso).slice(0, 10);
}

/**
 * The four JobStatus values as the page says them.
 *
 * The keys are exactly the four status badge rules in build.mjs's stylesheet
 * (`.succeeded` / `.running` / `.failed` / `.pending`, in the block under
 * "Badges: status / role / severity"); the CSS class is still the raw English
 * value, so this table only changes what the reader sees, never what is
 * styled.
 *
 * `running` is worded to the byte the way the #schedules table beside it
 * words the same state (renderSchedules, the `s.running ?` arm) -- the two
 * tables show the same `.status running` pill in one view, and said two
 * different things until this round. build.test.mjs holds the two literals
 * together.
 *
 * Unknown values fall through unchanged rather than throwing the way
 * errorBarKind does: `kind` there is this file's own closed vocabulary, while
 * `status` is whatever the server sent, and a task the page cannot name is
 * still a task the reader should see a row for. hasOwnProperty.call, not
 * `table[s] || s`: "constructor" and "toString" would otherwise pick a
 * function off the prototype, and escHtml(fn) puts a screenful of source on
 * the page rather than a word.
 */
function jobStatusLabel(s) {
  const table = {
    pending: "排队中",
    running: "⏳ 运行中",
    succeeded: "已完成",
    failed: "失败",
  };
  return Object.prototype.hasOwnProperty.call(table, s) ? table[s] : s;
}

/**
 * The findings cell, whole, tooltip included.
 *
 * This is the one cell on the row that says something about the reviewed CODE
 * rather than about the job, so it only says it when both inputs support it.
 * Before this round the cell read `Number(findingsCount) || 0` and printed
 * "0 个问题" unconditionally: a queued task, a running one, and a succeeded
 * one whose count field never arrived all claimed the code was clean.
 *
 * text and title come out of ONE table and are assembled at ONE place, so a
 * new status is a row here rather than a literal somewhere in the row
 * template.
 */
function jobFindingsCell(status, raw) {
  // The list's original coercion, verbatim, so every n > 0 cell renders the
  // bytes it rendered before this function existed.
  const n = Number(raw) || 0;
  // A zero is only worth a sentence when it is really a count. Number("") /
  // Number(null) / Number([]) are all a finite 0, so
  // Number.isFinite(Number(raw)) here would accept exactly what it is meant
  // to reject.
  const counted = typeof raw === "number" && Number.isFinite(raw);
  const zero = {
    pending: { text: "—", title: "任务尚未完成,问题数待统计" },
    running: { text: "—", title: "任务尚未完成,问题数待统计" },
    succeeded: { text: "无问题", title: "" },
    failed: { text: "—", title: "任务失败,未产出问题清单" },
  };
  // The default is the one that claims nothing, and both ways of not knowing
  // land on it: a count that is not a count, and a status this table has no
  // row for. "任务尚未完成" would be a guess in either case -- a missing
  // count field arrives on succeeded jobs too.
  let cell = { text: "—", title: "问题数未知" };
  if (n > 0) cell = { text: n + " 个问题", title: "" };
  else if (counted && Object.prototype.hasOwnProperty.call(zero, status)) cell = zero[status];
  // Both escHtml calls are identities TODAY and no test can see them: every
  // value `cell` can hold is either a literal out of the table above or
  // `n + " 个问题"`, and none of those carry <>&"'. They are here because the
  // table is the kind of thing a later round edits -- one apostrophe or one
  // quote in a tooltip and the attribute would close early. Do not "simplify"
  // them away, and do not try to write a test for them as they stand: the
  // judgement that has teeth is that nothing UNCONTROLLED reaches this td,
  // which is what "the raw field never reaches the cell" holds.
  return (
    "<td" + (cell.title ? ' title="' + escHtml(cell.title) + '"' : "") +
    ">" + escHtml(cell.text) + "</td>"
  );
}

/**
 * 问题清单里的严重度标记。任务详情(showJob)、扫描结果(showScanDetail)与用
 * 量统计(renderUsage)都用它。
 *
 * SEV_LABEL 写在**函数体内**,不是模块顶层:scripts/build.mjs 只把
 * INLINE_RENDER_FNS 里的函数逐个 toString 注入页面,模块级的 const 一个字都不
 * 会进产物,挪上去就是浏览器里的 ReferenceError —— 而源码断言一概看不见。
 * jobStatusLabel 的闭表同理。
 *
 * 查表只认自有属性。本文件里别处的查表(jobStatusLabel 等几处)早就是这个写
 * 法,sevBadge 是最后一个例外 —— 纵深防御,把红线补齐,不是因为眼下有谁在打
 * 它。
 *
 * 可达面说清楚:写入侧会校验 —— review/prompt.ts 的 SEVERITIES 集合把词表外的
 * 值回落成 info,api/rest-api.ts 的 sanitize 筛不中就把整条丢掉。读库那一侧则
 * **一律不校验**:sql / mongo / file 三个仓储把 severity 和整个 findings 数组
 * 都只做类型断言(写成 as Severity、as SkillFinding[] 那样),JSON 列与快照文
 * 件解析出来什么就是什么。所以这里的原型保护不是为某一条通路准备的,它对本函
 * 数的**全部**调用点一视同仁。
 */
function sevBadge(sev) {
  const SEV_LABEL = { critical: "致命", major: "严重", minor: "次要", info: "提示" };
  return `<span class="sev sev-${escHtml(sev)}">${escHtml(Object.prototype.hasOwnProperty.call(SEV_LABEL, sev) ? SEV_LABEL[sev] : sev)}</span>`;
}

/**
 * Render the jobs table from the real `GET /api/jobs` DTO:
 * `ReviewJob` minus `logs` (the list does not ship it) plus the derived
 * `pullRequest` ({number,title,url} | null) and `findingsCount`.
 * `opts` = { canWrite: boolean, now: number }.
 *
 * The status and findings cells get their wording from jobStatusLabel and
 * jobFindingsCell: the row template below holds no status or findings
 * literal of its own.
 */
function jobsTableHtml(jobs, opts) {
  const o = opts || {};
  const now = typeof o.now === "number" ? o.now : 0;
  // 表脚那句话要说的条数 —— 调用方(renderJobs)传进来的是列表这次真的向服务端
  // 要了多少条。Number.isInteger 一次挡掉非数字、NaN、Infinity 和小数,剩下只需
  // 要再看一眼正负。回落 0 的意思是「调用方没说」:表脚整段不渲染,输出与加这
  // 一段之前逐字节相同,所以老调用点一个都不必改。
  const limit = Number.isInteger(o.limit) && o.limit > 0 ? o.limit : 0;
  const list = Array.isArray(jobs) ? jobs : [];
  if (!list.length) {
    return (
      '<p class="muted">暂无评审任务。' +
      (o.canWrite ? "点上方 <b>+ 新建任务</b>,或 POST /api/tasks。" : "") +
      "</p>"
    );
  }
  const rows = list
    .map(function (j) {
      // The server sends `pullRequest: null` when the PR row is gone; fall back
      // to the job id rather than rendering "#undefined" / "#?".
      const pr = j.pullRequest;
      const prText = pr ? "#" + escHtml(pr.number) + " " + escHtml(pr.title) : escHtml(j.id);
      const created = escHtml(relTime(j.createdAt, now));
      const createdTitle = escHtml(j.createdAt == null ? "" : j.createdAt);
      const errText =
        j.status === "failed" && j.error ? escHtml(redactJobError(j.error, 120)) : "";
      return (
        '<tr class="clickable" data-job="' + escHtml(j.id) + '">' +
        '<td class="clip" title="' + prText + '">' + prText + "</td>" +
        "<td>" + escHtml(j.engine) + "</td>" +
        '<td><span class="status ' + escHtml(j.status) + '">' + escHtml(jobStatusLabel(j.status)) + "</span></td>" +
        '<td><div class="bar"><i style="width:' + (Number(j.progress) || 0) + '%"></i></div></td>' +
        jobFindingsCell(j.status, j.findingsCount) +
        '<td class="muted" title="' + createdTitle + '">' + created + "</td>" +
        '<td class="clip muted" title="' + errText + '">' + errText + "</td>" +
        "</tr>"
      );
    })
    .join("");
  // 表格下方那一句,是**表格外面的一个 <p class="muted">**,不是 <tfoot>:
  //   - tfoot 里的 td 同样吃到页面的 `td { border-bottom: … }`,而让末行不画线的
  //     `tbody tr:last-child td { border-bottom: none }` 管不到它 —— 末行与表脚之
  //     间会丢一条分隔线、表脚下面反而多一条,非得为它新写一条 CSS 规则才看得过
  //     去。表外的 p 直接用页面已有的 .muted,一行样式都不用加。
  //   - 它也不在 wrapTables 包出来的 .table-wrap 里(那个函数只包 table 本身),
  //     所以窄屏上表格横向滚动时,这句话始终留在视野内。
  //
  // 空列表走上面的早返回,到不了这里。这是有意的:屏幕上没有表格的时候,「最多
  // 显示最近 N 条」没有指代对象,说了就是一句悬空的话。
  //
  // escHtml(limit) 在今天一个字节都不改:limit 已被上面那行收窄成正整数,转成字
  // 符串只可能是数字,不可能带 HTML 元字符。留着它是为了和本文件其余每一处插值
  // 保持同一形态 —— 哪天有人放宽上面那道收窄,这里不会顺带变成一个新的写入点。
  return (
    "<table><thead><tr><th>Pull Request</th><th>引擎</th><th>状态</th>" +
    "<th>进度</th><th>问题数</th><th>创建时间</th><th>错误</th></tr></thead>" +
    "<tbody>" + rows + "</tbody></table>" +
    (limit > 0 ? '<p class="muted">最多显示最近 ' + escHtml(limit) + " 条</p>" : "")
  );
}

/**
 * The ` · 错误: …` tail of the task-detail status line (`showJob`).
 *
 * Redact first, escape second. Escaping first would turn `'` into `&#39;` —
 * harmless for this particular regex, but the order that does not depend on
 * what `escHtml` happens to rewrite is the one worth keeping.
 */
function jobErrorHtml(error) {
  return error ? " · 错误: " + escHtml(redactCreds(error)) : "";
}

/**
 * The body of the task-detail log pane (`showJob`), already escaped — it goes
 * inside a `<pre>`. Empty or absent logs render the same `(无)` as before.
 */
function jobLogsHtml(lines) {
  return redactJobLogs(lines).map(escHtml).join("\n") || "(无)";
}

/**
 * The `<pre>` holding one failed branch of a scheduled scan (`showScanDetail`).
 * Source of the text: `schedule/scan-service.ts` — same `git clone`, same
 * tokenised remote URL in stderr as the job path.
 */
function scanBranchErrorHtml(error) {
  return "<pre>" + escHtml(redactCreds(error)) + "</pre>";
}

/**
 * Everything that differs between one error bar and the next, looked up from
 * a CLOSED table by a single literal key — not handed in as three free
 * arguments.
 *
 *   prefix    -> the DOM ids (#<prefix>-error / -error-text / -error-retry).
 *                Two bars on one page sharing ids means getElementById binds
 *                the retry button to whichever rendered first, i.e. to the
 *                other section (showJobsError's
 *                `if (!document.getElementById("jobs-error"))` block).
 *   subject   -> whose load failed. Free text at the call site is how the
 *                account page ends up saying "任务列表加载失败:服务暂时不可用".
 *                It does NOT have to match the section's own heading, and for
 *                `usage-skill` it deliberately does not: on the failure path
 *                that h3 follows the caller's admin flag (用户评审效率 /
 *                我的评审用量) while the subject stays the constant 评审用量.
 *                The subject answers "whose LOAD failed", a name that does not
 *                move with permissions; the heading answers "whose numbers are
 *                you looking at". Turning this closed table into a dynamic one
 *                to align the two would hand back the thing it guards.
 *   autoRetry -> a FACT about the caller, not a matter of taste. `loadJobs`
 *                runs on a 5s setInterval with a backoff, so "稍后自动重试" is
 *                true there. `renderTokens` is called from showView("account"),
 *                after a revoke and after a create — `refresh()` never touches
 *                it, so promising a retry that never comes would be the same
 *                lie this round takes out of the empty state.
 *                A backoff is NOT what makes this true: `loadSchedules` runs
 *                on the same 5s `refresh()` and has none of its own (scoped
 *                out this round; the backoff is its own pool item). The
 *                promise holds either way — adding a backoff later only makes
 *                the retry slower, never absent.
 *                `renderRulesets` is the same case as `renderTokens`: all six
 *                of its call sites are user actions (a view switch, a delete,
 *                a fork, a demote), and `refresh()` never touches it — so
 *                `project-rules` is false for the reason `tokens` is.
 *                `renderUsers` is the same case again, and this one was
 *                counted rather than assumed: THREE call sites, all of them
 *                a person doing something — showView's `users` branch, this
 *                bar's own retry button (the onclick written right under
 *                renderUsers' innerHTML) and the re-render after a failed role
 *                change. `refresh()` never touches it and there is no interval
 *                behind it, so `users` is false for the reason `tokens` is.
 *                (Those three used to carry build.mjs line numbers. They were
 *                already wrong by the time anyone read them (fu_8b71c59b) and
 *                every round that touches that file moves them again, so they
 *                are named by statement instead.)
 *                `usage-tokens` is the same case once more, and it was
 *                counted too: THREE call sites of `renderUsage`, every one of
 *                them a person doing something — a view switch, a click on a
 *                range button, and this bar's own retry. `refresh()` does not
 *                touch it (its body is loadSchedules / loadJobs / showJob and
 *                nothing else) and there is no interval behind #usage, so
 *                "稍后自动重试" would be a promise nothing keeps.
 *                `usage-skill`, `usage-projects` and `usage-runs` share that
 *                caller, so they share that ONE count rather than repeating
 *                the argument three times: every call site of `renderUsage` is
 *                a person doing something (a view switch, a range button,
 *                these bars' own retries), `refresh()` does not touch it and
 *                #usage has no interval. Four rows, one reason — not four.
 *                The four retries all go through `bindUsageBar` in build.mjs,
 *                where "a retry re-runs the whole renderUsage" is written
 *                ONCE; that is why `renderUsage` still has exactly three call
 *                sites and the case counting them did not have its threshold
 *                diluted by four identical callbacks.
 *                `job-detail` is the THIRD true one (after `jobs` and
 *                `schedules`, and those three are all of them), and it is
 *                true for the same reason `jobs` is rather than by analogy
 *                with it: `refresh()` ends on
 *                `if (v === "tasks" && sub) showJob(sub)`, so an open task
 *                detail is re-fetched on the same 5s tick as the list. The
 *                same clock that keeps the promise for `jobs` keeps it here.
 *                Said out loud rather than discovered later: on a 404 that
 *                automatic retry can only 404 again, every five seconds,
 *                until the reader leaves the view. Giving one kind a
 *                different request rhythm is a behaviour change to a
 *                skeleton thirteen sections share, and is deliberately not
 *                made here.
 *                (Written down rather than left implicit: a bare `false` here
 *                reads as taste, and the next round would have no way to tell
 *                whether anybody had checked.)
 *
 * Shape check BEFORE the table lookup, and `hasOwnProperty` rather than a
 * truthiness test: the prefix is interpolated into HTML ids, and
 * `table["constructor"]` passes /^[a-z][a-z-]*$/ while answering Object's
 * constructor — truthy, with no `subject`, which renders "undefined加载失败".
 *
 * It throws rather than falling back to a safe default: a fallback means a
 * mistyped kind silently emits ANOTHER section's ids, which is the exact
 * failure this component exists to prevent. Both call sites pass a literal,
 * so nothing on the production path can reach either throw.
 *
 * Adding a section = one row here. Do not copy the two builders below.
 * (#rulesets is complete: four data sources, four rows. `project-rules`
 * covers 项目必选规则 (/api/project-rules); `rulesets-mine` 我的规则集
 * (/api/rulesets); `rulesets-public` 社区规则集 (?scope=public);
 * `rulesets-all` 全部用户规则集 (?scope=all, admin-only). The last three
 * share ONE pathname and differ only by `scope`, which is exactly why they
 * are three rows and not one: one of them failing must not take the other
 * two down with it. ONE BAR PER DATA SOURCE, not one per container — the
 * install card and whichever sections did load keep rendering (r_81b26342),
 * and that decision is not reopened here.)
 *
 * #usage is the same shape and is now complete: four loads, four rows, and
 * the four sections cannot cover for each other. `usage-tokens` covers the two
 * server-task token tables (/api/usage); `usage-skill` covers 我的评审用量 /
 * 用户评审效率 (/api/usage/skill); `usage-projects` covers 项目问题汇总
 * (/api/usage/skill/projects); `usage-runs` covers 运行明细
 * (/api/usage/skill/runs). Any one of them down leaves the other three
 * rendering their own data — ONE BAR PER DATA SOURCE, four times over, and
 * that decision is not reopened here. (#rulesets is the same shape and is
 * complete too: four loads, four rows, and no section can cover for another.)
 *
 * NOT every notice on the page comes through here, and one that does not is
 * deliberate rather than an omission from this table: #schedules' three
 * inline write buttons (立即运行 / 启用 / 停用 / 删除) report their failures
 * through `scheduleOpText` into a node the page skeleton carries permanently,
 * OUTSIDE #schedules. Two reasons it is not a row here. (1) This table cuts by
 * DATA SOURCE — which feed paints which section — and a write failure is cut
 * by ACTION: which button the reader just pressed. One kind cannot mean both.
 * (2) The skeleton it would hand back carries a 重试 button, and a write
 * notice must not have one — re-sending a POST …/run or a DELETE nobody
 * pressed again, the latter straight past its confirm dialog. So that notice
 * has no bar skeleton at all: an empty div in the page, written only through
 * textContent.
 */
function errorBarKind(kind) {
  if (typeof kind !== "string" || !/^[a-z][a-z-]*$/.test(kind)) {
    throw new Error("error bar kind must match /^[a-z][a-z-]*$/: " + String(kind));
  }
  const table = {
    jobs: { subject: "任务列表", autoRetry: true },
    // #detail, the open task's own panel. Its wording does NOT come from
    // jobsErrorText below — see jobDetailErrorText for why this one endpoint
    // keeps its 4xx detail off the screen.
    "job-detail": { subject: "任务详情", autoRetry: true },
    // #scan-modal-body, one scheduled scan's own result. Its wording does NOT
    // come from jobsErrorText either -- see scanDetailErrorText. autoRetry is
    // false here and true for job-detail above, and that is not an oversight:
    // refresh() really does re-run showJob, and it does NOT call
    // showScanDetail -- the only caller is the 查看 button in the #schedules
    // table, so "稍后自动重试" would be a promise nothing keeps.
    "scan-detail": { subject: "扫描结果", autoRetry: false },
    tokens: { subject: "个人访问令牌", autoRetry: false },
    "project-rules": { subject: "项目必选规则", autoRetry: false },
    users: { subject: "用户列表", autoRetry: false },
    schedules: { subject: "定时扫描列表", autoRetry: true },
    "usage-tokens": { subject: "服务端任务 Token 消耗", autoRetry: false },
    "usage-skill": { subject: "评审用量", autoRetry: false },
    "usage-projects": { subject: "项目问题汇总", autoRetry: false },
    "usage-runs": { subject: "运行明细", autoRetry: false },
    "rulesets-mine": { subject: "我的规则集", autoRetry: false },
    "rulesets-public": { subject: "社区规则集", autoRetry: false },
    "rulesets-all": { subject: "全部用户规则集", autoRetry: false },
  };
  // Built fresh on every call, deliberately. Fourteen literal properties are not
  // what this function costs, and hoisting it to module scope buys one shared
  // object every caller can rewrite -- the opposite of what a CLOSED table is
  // for. (A hoisted copy would have to be Object.freeze'd to stay closed, and
  // that is work in exchange for nothing. Do not "optimise" this.)
  if (!Object.prototype.hasOwnProperty.call(table, kind)) {
    throw new Error("unknown error bar kind: " + kind);
  }
  return { prefix: kind, subject: table[kind].subject, autoRetry: table[kind].autoRetry };
}

/**
 * The error bar skeleton. ONE interpolation point and one only: the id prefix
 * `errorBarKind` hands back, already matched against /^[a-z][a-z-]*$/ and
 * against the closed table of known sections — so what lands in these ids is
 * one of two literals and cannot be shaped by anyone.
 *
 * (This used to read "zero interpolation, all static". That stopped being
 * true the moment #tokens got a bar of its own, and a comment claiming a
 * property the code no longer has is worse than no comment.)
 *
 * The wording still comes from `jobsErrorText` and is still written into
 * `#<prefix>-error-text` with `textContent`, NEVER as HTML — the 4xx branch
 * carries the server's own wording and is not escaped.
 *
 * The `jobs` in both names is history: they serve #jobs, #tokens and
 * #schedules alike. A new section adds a row to `errorBarKind`, it does not
 * copy this function. Renaming them is a separate, behaviour-free round —
 * doing it here would bury this round's semantic diff and cut `git log -L`
 * exactly where the meaning changed.
 */
function jobsErrorBarHtml(kind) {
  const p = errorBarKind(kind).prefix;
  return (
    '<div id="' + p + '-error" role="status" aria-live="polite" class="muted">' +
    '<span id="' + p + '-error-text"></span> ' +
    '<button id="' + p + '-error-retry" type="button">重试</button></div>'
  );
}

/**
 * Four branches, because the old two lied:
 *   5xx  -> a fixed string. `rest-api.ts` hands an unclassified exception's own
 *          text back to the client, which can carry a connection string's
 *          password, an internal hostname or a filesystem path.
 *   4xx  -> the server's own wording (ours, and redacted + truncated anyway).
 *   格式异常 -> api()'s own fixed string for a 2xx whose body is not JSON.
 *          Before fu_60caad52 this fell through to `else`, which told the
 *          reader their NETWORK was down while the server was in fact up and
 *          answering with something that is not JSON (a proxy, a WAF, a
 *          captive portal). Neither half of that sentence was true.
 *   else -> network failure / a raw parse failure / no status at all. This used
 *          to be folded into the 5xx wording, which told an offline user the
 *          SERVER was broken (`TypeError: Failed to fetch` became "HTTP 5xx").
 *
 * `new Error("unauthorized")` never gets here: both callers return on it
 * before painting a bar, because the login gate is already covering the page
 * (`loadJobs`, asserted in `build.test.mjs`; `renderTokens` likewise).
 *
 * `kind` picks the subject and the tail out of `errorBarKind`'s closed table.
 *
 * The string api() throws for a non-JSON 2xx has a branch of its own now
 * (fu_60caad52) — that is the round the previous note here deferred. A RAW
 * SyntaxError, one that did NOT come through api(), still lands in `else` and
 * still reads as a network failure; it is a different thing from the fixed
 * string api() throws, and both are pinned by tests below.
 */
function jobsErrorText(err, kind) {
  const k = errorBarKind(kind);
  // The 4xx branch deliberately gets no tail: adding one would change the
  // #jobs 4xx wording byte for byte, and that text has already been cut to
  // 200 characters. #tokens loses a "press retry" hint there — the button
  // is right beside it.
  const tail = k.autoRetry ? ",稍后自动重试" : ",点「重试」重新加载";
  const msg = err && err.message ? String(err.message) : "";
  if (/^HTTP 5\d\d/.test(msg)) return k.subject + "加载失败:服务暂时不可用" + tail;
  if (/^HTTP 4\d\d/.test(msg)) return k.subject + "加载失败:" + redactJobError(msg, 200);
  // api() turns a 2xx whose body is not JSON into this ONE fixed string.
  // Anchored with ^, never `includes`: the 4xx branch above carries the
  // server's own wording, and a server that echoes this phrase back must not
  // be able to relabel its own failure as ours. This branch DOES take the
  // tail — it is a fixed string carrying no server data, so the reason the
  // 4xx branch goes without one does not apply here.
  if (/^响应格式异常:/.test(msg)) return k.subject + "加载失败:服务返回格式异常" + tail;
  return k.subject + "加载失败:网络连接失败" + tail;
}

/**
 * #schedules 行内写操作(立即运行 / 启用 / 停用 / 删除)失败时的文案。
 *
 * 和 jobsErrorText 分开,不是重复:那一支的 subject 全是数据对象名、句式固定
 * 为「<subject>加载失败」,errorBarKind 的闭表也是按「哪一个数据源喂的哪一节」
 * 切的。写操作失败说「定时扫描列表加载失败」是假话 —— 失败的是用户刚按下的
 * 那个动作,不是一次加载。两张表是两个维度,合成一张会让 errorBarKind 同时
 * 承担「数据源」与「动作」两种含义。
 *
 * 没有 tail。jobsErrorText 的「稍后自动重试」/「点「重试」重新加载」各自对应
 * 一个真实机制(轮询会再来、条上有按钮)。这里两个都不成立:提示条不带重试
 * 按钮,也没有任何东西会替用户重发一次写请求。用户的重试路径是表格里那颗
 * 按钮本身,它就在提示条下面 —— 删除那颗还会照常再弹一次确认框,语义完全
 * 正确。写一句「请重试」是废话,写「稍后自动重试」是假话。
 *
 * 四个分支与 jobsErrorText 同源同序(5xx / 4xx / 非 JSON 的 2xx / 其余),因为
 * 它们分的是 api() 抛出的同一组 message 形态;4xx 一样经 redactJobError 脱敏并
 * 截到 200,一样只由调用方以 textContent 写上屏,永远不作 HTML。
 *
 * `new Error("unauthorized")` 到不了这里:三个调用点都在守卫后面 return,理由
 * 与读路径那十三处不同,写在 build.test.mjs 的 401 计数用例注释里。
 */
function scheduleOpText(err, op) {
  if (typeof op !== "string" || !/^[a-z][a-z-]*$/.test(op)) {
    throw new Error("schedule op must match /^[a-z][a-z-]*$/: " + String(op));
  }
  const table = {
    run: { verb: "立即运行" },
    enable: { verb: "启用" },
    disable: { verb: "停用" },
    del: { verb: "删除" },
  };
  // 正则放得过 constructor 等原型键,所以成员校验不能省(同 errorBarKind)。
  if (!Object.prototype.hasOwnProperty.call(table, op)) {
    throw new Error("unknown schedule op: " + op);
  }
  const head = "定时扫描" + table[op].verb + "失败:";
  const msg = err && err.message ? String(err.message) : "";
  if (/^HTTP 5\d\d/.test(msg)) return head + "服务暂时不可用";
  if (/^HTTP 4\d\d/.test(msg)) return head + redactJobError(msg, 200);
  if (/^响应格式异常:/.test(msg)) return head + "服务返回格式异常";
  return head + "网络连接失败";
}

/**
 * #detail's wording, and the one place on this page that does NOT pass a 4xx
 * detail through to the reader.
 *
 * Why this endpoint and not the others: `GET /api/jobs/:id` answers a miss
 * with `job not found: <id>` (rest-api.ts), so its 4xx detail is the id out
 * of the reader's own URL, handed back. Measured against a real server, the
 * body is `{"error":"job not found: no_such_job_123"}`. Two things follow.
 * The reader learns nothing from it — the id is already in their address bar
 * — and it is the one 4xx detail here whose bytes an outsider can choose, by
 * sending someone a link. Neither is a hole on its own (the wording goes in
 * as textContent, and `redactJobError` truncates), but nothing is bought by
 * carrying it: for this endpoint the status code already says everything the
 * reader can act on.
 *
 * So the WHOLE 4xx range answers from fixed local strings, and `err.message`
 * is never interpolated. The only thing lifted out of it is the three-digit
 * code, and that comes from the regex CAPTURE `(4\d\d)` rather than from a
 * slice of the message — nothing but those three digits can reach the screen,
 * whatever the server put after them.
 *
 * Everything that is not a 4xx falls through to `jobsErrorText(err,
 * "job-detail")` unchanged: 5xx, a non-JSON 2xx and a network failure are
 * already fixed strings carrying no server text, so there is nothing to
 * improve on and one implementation keeps all thirteen sections saying the
 * same thing in the same words.
 *
 * `new Error("unauthorized")` never gets here: showJob returns on it before
 * painting a bar, as every section does.
 */
function jobDetailErrorText(err) {
  // Through the closed table, not a literal: the subject is "任务详情" in
  // exactly one place, and deleting the row makes this throw rather than
  // quietly print "undefined加载失败".
  const subject = errorBarKind("job-detail").subject;
  const msg = err && err.message ? String(err.message) : "";
  const m = /^HTTP (4\d\d)/.exec(msg);
  if (!m) return jobsErrorText(err, "job-detail");
  // 404 is the common one by far — a deleted task, or a mistyped id in a
  // pasted link — and it is the only 4xx a reader can do anything about, so
  // it gets the sentence that says what to try.
  if (m[1] === "404") {
    return subject + "加载失败:打不开这条任务,它可能已被删除,或链接里的任务 ID 不对";
  }
  return subject + "加载失败:请求被拒绝(HTTP " + m[1] + ")";
}

/**
 * #scan-modal-body's wording — the OTHER section that does not pass a 4xx
 * detail through to the reader.
 *
 * Two functions rather than one shared with `jobDetailErrorText`, because the
 * two things they say are different: the subject is "扫描结果" rather than
 * "任务详情", and the 404 sentence names a scheduled scan that is gone, not
 * a task whose id might have been mistyped into a link. Folding them together
 * would mean a `kind` parameter choosing between two 404 sentences, which is
 * the same function twice with a switch in front of it.
 *
 * Why this endpoint ALSO keeps the 4xx detail off screen. `GET
 * /api/schedules/:id` answers a miss with `schedule not found: <id>`
 * (rest-api.ts), so the detail is an internal `sch_…` id. Two of
 * `jobDetailErrorText`'s three reasons carry over and one does NOT:
 *
 *  - The reader learns nothing from it, MORE so than for #detail: there the
 *    echoed id is the one in the reader's own address bar, here it is a
 *    string they have never seen — they clicked a row listed by NAME. An
 *    unfamiliar internal id on screen is noise.
 *  - The status code says what the reader can act on, but by itself it does
 *    not say THIS SCAN IS GONE, and `jobsErrorText`'s 4xx branch would only
 *    manage "扫描结果加载失败:HTTP 404: schedule not found: sch_x". Hence
 *    the 404 sentence below, which says it in words.
 *  - NOT carried over: "an outsider can choose those bytes by handing someone
 *    a link". That is true of #detail, whose id comes off location.hash; it
 *    is NOT true here. This id comes from the `data-view-id` the page itself
 *    rendered into the #schedules table, so there is no outside entry point.
 *    Written down so nobody later repeats it as an established fact — the
 *    decision rests on the two reasons above, not on this one.
 *
 * So the WHOLE 4xx range answers from fixed local strings and `err.message` is
 * never interpolated; the only thing lifted out is the three-digit code, from
 * the regex CAPTURE rather than a slice of the message.
 *
 * Everything that is not a 4xx falls through to `jobsErrorText(err,
 * "scan-detail")` byte for byte: 5xx, a non-JSON 2xx and a network failure are
 * already fixed strings with no server text in them.
 *
 * `new Error("unauthorized")` never gets here: showScanDetail returns on it
 * before painting a bar, as every section does.
 */
function scanDetailErrorText(err) {
  // Through the closed table, not a literal: deleting the row makes this
  // throw rather than quietly print "undefined加载失败".
  const subject = errorBarKind("scan-detail").subject;
  const msg = err && err.message ? String(err.message) : "";
  // `code` rather than `m`, and deliberately not shared with
  // jobDetailErrorText's line above: that exact line is a mutation anchor in
  // dom-job-detail.test.mjs and has to stay unique in this file. The name is
  // also the better one here — what it captures IS the status code.
  const code = /^HTTP (4\d\d)/.exec(msg);
  if (!code) return jobsErrorText(err, "scan-detail");
  // No "或链接里的 ID 不对" half, unlike #detail: this id was never in a
  // link, so that advice would be a sentence the reader cannot act on.
  if (code[1] === "404") {
    return subject + "加载失败:这条定时扫描已经不在了,可能已被删除";
  }
  return subject + "加载失败:请求被拒绝(HTTP " + code[1] + ")";
}

/**
 * A once-per-session cache that does NOT cache failure.
 *
 * The bug it fixes: `getSkillToken` used to do `if (!_skillTok) _skillTok =
 * await load(...)`, and `load()` swallows the exception and hands back a
 * fallback object. That object is truthy, so ONE blip wrote it into the cache
 * and every page for the rest of the session built its install command from a
 * token that does not exist. Only a reload or a re-login cleared it.
 *
 * So: write the cache on success only; on failure return `null` and leave the
 * cache empty, which makes the next call try again. `null` is a sentinel the
 * caller must branch on — the point is that failure is DISTINGUISHABLE, not
 * just un-cached. `fetcher` is injected so this file keeps its no-free-variable
 * rule (and so the unit test can count how many times it ran).
 *
 * `has` rather than `value == null`: it separates "already cached" from "the
 * value happens to be falsy" without depending on the response's shape.
 * Nothing is logged from the `catch` — `api()` already console.errors the raw
 * text on the way past.
 */
function makeOnceCache(fetcher) {
  let has = false;
  let value;
  // Bumped by every invalidate(). A fetch that was already in flight when the
  // account changed comes back holding the PREVIOUS account's value, so it
  // compares the generation it started in against the current one and throws
  // its result away instead of caching it for the rest of the session.
  let gen = 0;
  return {
    async get() {
      if (has) return value;
      const myGen = gen;
      let v;
      try {
        v = await fetcher();
      } catch (e) {
        return null;
      }
      // Superseded: answer `null`, the same "didn't get one, try again next
      // page" channel a failure uses, and leave the cache empty. Every caller
      // already branches on null. Handing `v` back would render one account's
      // install command with the previous account's token.
      if (myGen !== gen) return null;
      value = v;
      has = true;
      return value;
    },
    invalidate() {
      has = false;
      value = undefined;
      gen += 1;
    },
  };
}

/**
 * An install command carries a full bearer token — 80+ characters that blow
 * the block past the viewport and read as noise. DISPLAY it abbreviated; the
 * copy button (data-copy) still carries the real command, the tooltip does
 * NOT — a tooltip is pure display, and it leaked the token on hover, in
 * screenshots and into the accessibility tree.
 */
function elideSecret(cmd) {
  return String(cmd).replace(
    /Bearer (\S{28,})/g,
    (_m, tok) => "Bearer " + tok.slice(0, 12) + "…" + tok.slice(-6),
  );
}

/**
 * One labelled install-command block: the host label, where the skill lands,
 * and the command itself. The grid around it stays in build.mjs — only the
 * single block moved here, so this function has no free variables.
 *
 * data-copy carries the REAL command; the block and the tooltip both show
 * the short form.
 */
function installBlockHtml(label, dir, cmd) {
  // One variable feeds both, so the tooltip cannot drift back to the full
  // command without the visible text drifting with it.
  const shown = elideSecret(cmd);
  return `<div class="inst"><label>${escHtml(label)}<span class="inst-dir">${escHtml(dir)}</span></label><pre data-copy="${escHtml(cmd)}" title="${escHtml(shown)}">${escHtml(shown)}</pre></div>`;
}

/**
 * The one-line install command for one agent host, or `null` when there is no
 * token to put in it.
 *
 * `origin` is a parameter, not `location.origin`, because this file must not
 * touch `window` (rule 3 in the header).
 *
 * There used to be a third branch returning `curl -fsSL <url> | sh` with no
 * auth header. The server answers that with 401 every time, and no real
 * response from `GET /api/auth/skill-token` can reach it: the DB-user branch is
 * always `configured:true` with a non-empty `rsk_` token, and an env admin with
 * no ADMIN_TOKEN comes back as `kind:"admin"` and takes the placeholder branch.
 * The only thing that ever reached it was a swallowed exception — i.e. it was a
 * disguise for failure, not a real state. It is gone; `null` now says so.
 */
function skillInstallCmd(skill, host, origin) {
  const url = String(origin == null ? "" : origin) + "/skill/" + (host || "claude") + "/install.sh";
  if (skill && skill.token) return 'curl -fsSL -H "Authorization: Bearer ' + skill.token + '" ' + url + ' | sh';
  if (skill && skill.kind === "admin") return 'curl -fsSL -H "Authorization: Bearer <ADMIN_TOKEN>" ' + url + ' | sh';
  return null;
}

/**
 * What goes where the install commands would have gone when the skill token
 * could not be fetched. Deliberately NOT a copyable command block: a command
 * the user can copy and that is guaranteed to fail is worse than no command.
 *
 * Static text, zero interpolation — no escaping question to get wrong. The
 * `data-skill-unavailable` hook is what the tests and the DOM probe look for.
 * It is heading-less and card-less so the same block fits all three call sites,
 * each of which supplies its own surrounding heading.
 */
function skillUnavailableHtml() {
  return '<p class="muted" data-skill-unavailable>⚠ 暂时取不到 skill 安装令牌,安装命令未生成。请刷新页面重试。</p>';
}

/**
 * The message `api()` throws for a non-ok response — the ONE channel the
 * server's error text takes into the page.
 *
 * `rest-api.ts`'s catch-all answers an unclassified exception with
 * `send(500, { error: err.message })`, i.e. a downstream exception's own words:
 * a tokenised clone URL, a connection string, an internal hostname. That text
 * used to be concatenated into this message verbatim, and the page shows this
 * message in 16 places (6 `alert`, 7 `textContent`, 3 through
 * `scheduleOpText`). Hence:
 *
 *   5xx -> a fixed string. The detail is NOT interpolated at all, so what is
 *          or is not in `redactCreds`'s pattern stops mattering on this path.
 *   4xx -> our own wording (the server's validation messages), redacted,
 *          first line only, truncated — same treatment the jobs list has
 *          always given it.
 *
 * `new Error("unauthorized")` never comes through here: `api()` raises it
 * before the !ok branch and `loadJobs` returns on it.
 *
 * The `HTTP <code>` prefix is load-bearing: `jobsErrorText` classifies on
 * /^HTTP 5\d\d/ and /^HTTP 4\d\d/. Change the prefix and its three branches
 * silently collapse into the network-failure one.
 */
function httpErrorMessage(status, detail, path) {
  const code = Number(status) || 0;
  const tail = " for " + String(path == null ? "" : path);
  if (code >= 500) return "HTTP " + code + ": 服务暂时不可用" + tail;
  const d = redactJobError(detail == null ? "" : detail, 200);
  return "HTTP " + code + (d ? ": " + d : "") + tail;
}

/**
 * How long `loadJobs` skips polling after `failStreak` consecutive failures:
 * 0/1 -> 0 (wait for the normal 5s tick), 2 -> 15s, 3+ -> 60s. Lifted out of
 * the inline script so the three steps are a real unit test rather than a
 * nested ternary nobody can call.
 */
function jobsBackoffMs(failStreak) {
  const n = Number(failStreak) || 0;
  if (n >= 3) return 60000;
  if (n === 2) return 15000;
  return 0;
}

/**
 * Does this failure of /api/auth/me mean "keep the token and try again", or
 * "clear it and go back to the login gate"? True = keep + retry.
 *
 * Deliberately NOT merged into jobsErrorText and deliberately not a flag on
 * it: this one decides an IDENTITY action, that one produces wording, and a
 * change made for the sake of one would silently change the other. What the
 * two DO share is the classification — the three anchored regexes below are
 * the same three jobsErrorText branches on. render-jobs.test.mjs pins that
 * with a behavioural cross-check, feeding one list of messages to both,
 * rather than by reading either body.
 *
 * The 401 branch is first for READABILITY, not for correctness: measured on
 * this checkout the literal "unauthorized" matches none of the three regexes
 * below it, so moving it changes no answer today. It is written first because
 * it is the one case where the caller must not retry at all, and because a
 * later regex loosened into an .includes would start reaching it.
 */
function authRetryable(err) {
  const msg = err && err.message ? String(err.message) : "";
  // api() throws this exact string on a 401, before its !ok branch, and has
  // already done setToken("") + me = null + applyMe() + showAuth(). Falling
  // through to the default `true` would put a 401 into the retry loop: three
  // more requests carrying a token the server just refused.
  //
  // api() now raises the same sentence for a second thing as well — an answer
  // made under a session that has since been replaced — but that one does not
  // arrive here: its error carries a sessionStale flag and init()'s loop reads
  // that flag and breaks before it ever calls this. The answer below would be
  // the right one anyway (re-sending cannot change a verdict about which
  // session the answer belongs to); it is simply not the path taken.
  if (msg === "unauthorized") return false;
  // 5xx. The server is up enough to answer and may well answer differently a
  // second from now. httpErrorMessage's "HTTP <code>" prefix is what makes
  // this readable; change the prefix there and this collapses into the
  // default below.
  if (/^HTTP 5\d\d/.test(msg)) return true;
  // 4xx that is not 401: the server read the request and refused it.
  //
  // Measured on this checkout, /api/auth/me cannot produce one. requiredRole
  // in packages/server/src/auth/authorize.ts names this pathname in its
  // "viewer" group, viewer is the lowest rank, and the RBAC block in
  // rest-api.ts answers "no principal" with 401 and "role too low" with 403 —
  // so 403 is unreachable for the lowest role, the route exists so 404 is
  // unreachable, and the server emits no 429 anywhere. A 403/404/429 arriving
  // here therefore came from a proxy, a gateway or a WAF, and this branch is
  // contract backstop only. A real 429 would need Retry-After handled along
  // with it; that is a separate pool item, not an exception carved out here.
  if (/^HTTP 4\d\d/.test(msg)) return false;
  // A 2xx whose body is not JSON. api() turns that into this ONE fixed
  // string. Anchored with ^, never `includes`, for jobsErrorText's reason: a
  // server that echoes the phrase back must not be able to relabel its own
  // refusal as a transport glitch and earn three more requests.
  if (/^响应格式异常:/.test(msg)) return true;
  // A rejected fetch, and anything unrecognised: keep the token, retry. The
  // asymmetry is the argument — keeping a token that turns out to be dead
  // costs one more login, clearing a live one costs a session the reader did
  // nothing to lose.
  return true;
}

/**
 * Inlining order = array order. `scripts/build.mjs` reads only this export, so
 * a new top-level function that is not added here becomes a ReferenceError in
 * the browser that `build.test.mjs`'s syntax check cannot see.
 */
export const INLINE_RENDER_FNS = [
  escHtml,
  redactCreds,
  redactJobError,
  redactJobLogs,
  relTime,
  jobStatusLabel,
  jobFindingsCell,
  sevBadge,
  jobsTableHtml,
  jobErrorHtml,
  jobLogsHtml,
  scanBranchErrorHtml,
  jobsErrorBarHtml,
  jobsErrorText,
  scheduleOpText,
  jobDetailErrorText,
  scanDetailErrorText,
  makeOnceCache,
  elideSecret,
  installBlockHtml,
  skillInstallCmd,
  skillUnavailableHtml,
  httpErrorMessage,
  jobsBackoffMs,
  errorBarKind,
  authRetryable,
];

export {
  escHtml,
  redactCreds,
  redactJobError,
  redactJobLogs,
  relTime,
  jobStatusLabel,
  jobFindingsCell,
  sevBadge,
  jobsTableHtml,
  jobErrorHtml,
  jobLogsHtml,
  scanBranchErrorHtml,
  jobsErrorBarHtml,
  jobsErrorText,
  scheduleOpText,
  jobDetailErrorText,
  scanDetailErrorText,
  makeOnceCache,
  elideSecret,
  installBlockHtml,
  skillInstallCmd,
  skillUnavailableHtml,
  httpErrorMessage,
  jobsBackoffMs,
  errorBarKind,
  authRetryable,
};
