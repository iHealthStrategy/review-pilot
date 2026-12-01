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
 * URL, token and all, straight into stderr. So every place this text reaches a
 * screen redacts it, not just the list: see `jobErrorHtml`, `jobLogsHtml` and
 * `scanBranchErrorHtml`.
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
 * same-source invariant above (the server copy is out of this round's scope):
 *   - `Authorization: Bearer <token>` echoed into an error message;
 *   - `?token=` / `?access_token=` query parameters;
 *   - bare token prefixes (`ghp_…`, `rsk_…`) with no `user:…@` URL around them;
 *   - a credential split across two lines — `\s` in the character class stops
 *     the match at the newline. Locked in by a known-limitation test.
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
 * Render the jobs table from the real `GET /api/jobs` DTO:
 * `ReviewJob` + the derived `pullRequest` ({number,title,url} | null) and
 * `findingsCount`. `opts` = { canWrite: boolean, now: number }.
 */
function jobsTableHtml(jobs, opts) {
  const o = opts || {};
  const now = typeof o.now === "number" ? o.now : 0;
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
      const n = Number(j.findingsCount) || 0;
      const created = escHtml(relTime(j.createdAt, now));
      const createdTitle = escHtml(j.createdAt == null ? "" : j.createdAt);
      const errText =
        j.status === "failed" && j.error ? escHtml(redactJobError(j.error, 120)) : "";
      return (
        '<tr class="clickable" data-job="' + escHtml(j.id) + '">' +
        '<td class="clip" title="' + prText + '">' + prText + "</td>" +
        "<td>" + escHtml(j.engine) + "</td>" +
        '<td><span class="status ' + escHtml(j.status) + '">' + escHtml(j.status) + "</span></td>" +
        '<td><div class="bar"><i style="width:' + (Number(j.progress) || 0) + '%"></i></div></td>' +
        "<td>" + n + " 个问题</td>" +
        '<td class="muted" title="' + createdTitle + '">' + created + "</td>" +
        '<td class="clip muted" title="' + errText + '">' + errText + "</td>" +
        "</tr>"
      );
    })
    .join("");
  return (
    "<table><thead><tr><th>Pull Request</th><th>引擎</th><th>状态</th>" +
    "<th>进度</th><th>问题数</th><th>创建时间</th><th>错误</th></tr></thead>" +
    "<tbody>" + rows + "</tbody></table>"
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
 * The error bar skeleton: zero interpolation, all static — no injection
 * surface at all. The wording comes from `jobsErrorText` and is written into
 * `#jobs-error-text` with `textContent`, never as HTML.
 */
function jobsErrorBarHtml() {
  return (
    '<div id="jobs-error" role="status" aria-live="polite" class="muted">' +
    '<span id="jobs-error-text"></span> ' +
    '<button id="jobs-error-retry" type="button">重试</button></div>'
  );
}

/**
 * Three branches, because the old two lied:
 *   5xx  -> a fixed string. `rest-api.ts` hands an unclassified exception's own
 *          text back to the client, which can carry a connection string's
 *          password, an internal hostname or a filesystem path.
 *   4xx  -> the server's own wording (ours, and redacted + truncated anyway).
 *   else -> network failure / JSON parse failure / no status at all. This used
 *          to be folded into the 5xx wording, which told an offline user the
 *          SERVER was broken (`TypeError: Failed to fetch` became "HTTP 5xx").
 *
 * `new Error("unauthorized")` never gets here: `loadJobs` returns on it before
 * calling `showJobsError`, because the login gate is already covering the page
 * (asserted in `build.test.mjs`).
 */
function jobsErrorText(err) {
  const msg = err && err.message ? String(err.message) : "";
  if (/^HTTP 5\d\d/.test(msg)) return "任务列表加载失败:服务暂时不可用,稍后自动重试";
  if (/^HTTP 4\d\d/.test(msg)) return "任务列表加载失败:" + redactJobError(msg, 200);
  return "任务列表加载失败:网络连接失败,稍后自动重试";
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
  jobsTableHtml,
  jobErrorHtml,
  jobLogsHtml,
  scanBranchErrorHtml,
  jobsErrorBarHtml,
  jobsErrorText,
];

export {
  escHtml,
  redactCreds,
  redactJobError,
  redactJobLogs,
  relTime,
  jobsTableHtml,
  jobErrorHtml,
  jobLogsHtml,
  scanBranchErrorHtml,
  jobsErrorBarHtml,
  jobsErrorText,
};
