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
 */

function escHtml(s) {
  return String(s).replace(
    /[&<>"']/g,
    (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c],
  );
}

/**
 * Same credential regex as the server's `review/git-safety.ts` `redactCreds`,
 * then first line only, then truncate. This is a belt-and-braces pass, not a
 * duplicate one: `worker/worker.ts` writes arbitrary downstream exception text
 * into `job.error` without redacting it, so the list is the last place it can
 * be caught before it reaches a screen.
 */
function redactJobError(s, max) {
  let t = String(s == null ? "" : s).replace(/\/\/[^/@\s]+@/g, "//***@");
  t = t.split("\n")[0];
  if (t.length > max) t = t.slice(0, max) + "…";
  return t;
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
 * 4xx: show the server's wording (ours, and redacted + truncated anyway).
 * Everything else (5xx, network failure, parse failure, no status at all):
 * a fixed string. The raw message never reaches the DOM — `rest-api.ts` hands
 * an unclassified exception's own text back to the client, which can carry a
 * connection string's password, an internal hostname or a filesystem path.
 */
function jobsErrorText(err) {
  const msg = err && err.message ? String(err.message) : "";
  if (/^HTTP 4\d\d/.test(msg)) return "任务列表加载失败:" + redactJobError(msg, 200);
  return "任务列表加载失败(HTTP 5xx),稍后自动重试";
}

/**
 * Inlining order = array order. `scripts/build.mjs` reads only this export, so
 * a new top-level function that is not added here becomes a ReferenceError in
 * the browser that `build.test.mjs`'s syntax check cannot see.
 */
export const INLINE_RENDER_FNS = [
  escHtml,
  redactJobError,
  relTime,
  jobsTableHtml,
  jobsErrorBarHtml,
  jobsErrorText,
];

export { escHtml, redactJobError, relTime, jobsTableHtml, jobsErrorBarHtml, jobsErrorText };
