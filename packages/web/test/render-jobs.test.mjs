import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  jobErrorHtml,
  jobLogsHtml,
  jobsErrorBarHtml,
  jobsErrorText,
  jobsTableHtml,
  redactCreds,
  redactJobError,
  redactJobLogs,
  scanBranchErrorHtml,
} from "../src/render-jobs.mjs";
import {
  JOBS,
  JOB_WITH_CREDS,
  LONG_ERROR,
  MULTILINE_ERROR,
  NOW,
  SPLIT_CRED_LOGS,
} from "./jobs-fixture.mjs";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const count = (h, c) => h.split(c).length - 1;

const render = (jobs = JOBS, opts = {}) =>
  jobsTableHtml(jobs, { canWrite: true, now: NOW, ...opts });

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
    { canWrite: true, now: NOW },
  );
  const count = (h, c) => h.split(c).length - 1;
  assert.equal(count(html, "<"), count(benign, "<"), "no extra tag opener");
  assert.equal(count(html, '"'), count(benign, '"'), "no extra attribute quote");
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
  );
  assert.equal(text, "任务列表加载失败:服务暂时不可用,稍后自动重试");
  assert.doesNotMatch(text, /mongodb/);
  assert.doesNotMatch(text, /10\.0\.0\.1/);
});

test("jobsErrorText: a network failure no longer claims the server is broken", () => {
  // Was: "a network failure uses the same fixed wording" — that test guarded
  // exactly the behaviour fu_d41d7138 reports, so it is replaced, not kept.
  const offline = jobsErrorText(new Error("Failed to fetch"));
  const server = jobsErrorText(new Error("HTTP 503: upstream gone"));
  assert.doesNotMatch(offline, /5xx/, "offline is not an HTTP status");
  // The distinguishing assertion: without it, collapsing the two branches back
  // into one would still pass everything above.
  assert.notEqual(offline, server, "the two causes must read differently");
  // A JSON parse failure and a message-less error take the same branch.
  assert.equal(jobsErrorText(new Error("Unexpected token < in JSON")), offline);
  assert.equal(jobsErrorText(new Error("")), offline);
  assert.equal(jobsErrorText(undefined), offline);
});

test("jobsErrorText: 4xx shows the server's own wording", () => {
  const text = jobsErrorText(
    new Error("HTTP 403: forbidden for /api/jobs?limit=50"),
  );
  assert.ok(text.includes("403"));
  assert.ok(text.includes("forbidden"));
});

test("the error bar skeleton is static and accessible", () => {
  const bar = jobsErrorBarHtml();
  assert.ok(bar.includes('id="jobs-error"'));
  assert.ok(bar.includes('aria-live="polite"'));
  assert.ok(bar.includes('id="jobs-error-retry"'));
  assert.ok(bar.includes("重试"));
  assert.doesNotMatch(bar, /\$\{/, "zero interpolation: nothing to inject into");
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
  const text = jobsErrorText(new Error("HTTP 400: " + "x".repeat(300)));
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
