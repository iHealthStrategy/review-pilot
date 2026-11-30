import assert from "node:assert/strict";
import { test } from "node:test";
import {
  jobsErrorBarHtml,
  jobsErrorText,
  jobsTableHtml,
} from "../src/render-jobs.mjs";
import { JOBS, NOW } from "./jobs-fixture.mjs";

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
  assert.equal(text, "任务列表加载失败(HTTP 5xx),稍后自动重试");
  assert.doesNotMatch(text, /mongodb/);
  assert.doesNotMatch(text, /10\.0\.0\.1/);
});

test("jobsErrorText: a network failure uses the same fixed wording", () => {
  assert.equal(
    jobsErrorText(new Error("Failed to fetch")),
    "任务列表加载失败(HTTP 5xx),稍后自动重试",
  );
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
