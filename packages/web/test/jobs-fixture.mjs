/**
 * Jobs exactly as `GET /api/jobs` sends them: the `ReviewJob` fields from
 * `packages/server/src/domain/entities.ts` **minus `logs`** (the list stopped
 * shipping it on 2026-12-30; `GET /api/jobs/:id` still does), plus the two
 * derived fields `pullRequest` and `findingsCount`.
 *
 * Every entry in `JOBS` has `findingsCount > 0` on purpose, so "the output
 * never says `0 个问题`" is an assertion that can actually fail. `JOBS_EDGE`
 * below deliberately does the opposite: it is the only place zero counts and
 * a missing count field come from.
 */
export const NOW = Date.parse("2026-01-01T12:00:00.000Z");

export const JOBS = [
  {
    id: "job_9",
    pullRequestId: "pr_3",
    engine: "claude-code",
    status: "succeeded",
    attempts: 1,
    progress: 100,
    createdAt: "2026-01-01T11:57:00.000Z",
    startedAt: "2026-01-01T11:55:00.000Z",
    finishedAt: "2026-01-01T11:57:00.000Z",
    pullRequest: { number: 42, title: "Fix login redirect", url: "https://x/pr/42" },
    findingsCount: 3,
  },
  {
    id: "job_8",
    pullRequestId: "pr_2",
    engine: "codex",
    status: "failed",
    attempts: 2,
    progress: 40,
    createdAt: "2026-01-01T09:00:00.000Z",
    error: "clone failed: https://user:ghp_SECRETTOKEN@github.com/a/b.git not found",
    pullRequest: { number: 7, title: "Refactor parser", url: "https://x/pr/7" },
    findingsCount: 1,
  },
  // The PR row is gone — the list must fall back to the job id.
  {
    id: "job_7",
    pullRequestId: "pr_gone",
    engine: "mock",
    status: "pending",
    attempts: 0,
    progress: 0,
    createdAt: "2026-01-01T11:59:30.000Z",
    pullRequest: null,
    findingsCount: 2,
  },
];

/**
 * The rows `JOBS` deliberately does not have: a trustworthy zero on each of
 * the four statuses, a succeeded job whose `findingsCount` field never
 * arrived, and a running job that already has partial results.
 *
 * Separate from `JOBS` because `JOBS` is pinned by the "3/1/2 个问题" and "no
 * job has zero findings" tests; these six are what makes the findings cell's
 * zero branches reachable at all.
 */
export const JOBS_EDGE = [
  { id: "job_e0", pullRequestId: "pr_e0", engine: "mock", status: "succeeded", attempts: 1, progress: 100, createdAt: "2026-01-01T11:50:00.000Z", pullRequest: { number: 100, title: "clean run", url: "https://x/pr/100" }, findingsCount: 0 },
  { id: "job_e1", pullRequestId: "pr_e1", engine: "claude-code", status: "running", attempts: 1, progress: 50, createdAt: "2026-01-01T11:58:00.000Z", pullRequest: { number: 101, title: "in flight", url: "https://x/pr/101" }, findingsCount: 0 },
  { id: "job_e2", pullRequestId: "pr_e2", engine: "mock", status: "pending", attempts: 0, progress: 0, createdAt: "2026-01-01T11:59:00.000Z", pullRequest: { number: 102, title: "queued", url: "https://x/pr/102" }, findingsCount: 0 },
  { id: "job_e3", pullRequestId: "pr_e3", engine: "codex", status: "failed", attempts: 3, progress: 10, createdAt: "2026-01-01T08:00:00.000Z", pullRequest: { number: 103, title: "broke early", url: "https://x/pr/103" }, findingsCount: 0 },
  // No `findingsCount` key at all -- and succeeded, which is the combination
  // that used to print "已完成 / 0 个问题" about code nobody counted.
  { id: "job_e4", pullRequestId: "pr_e4", engine: "mock", status: "succeeded", attempts: 1, progress: 100, createdAt: "2026-01-01T07:00:00.000Z", pullRequest: { number: 104, title: "no count field", url: "https://x/pr/104" } },
  { id: "job_e5", pullRequestId: "pr_e5", engine: "claude-code", status: "running", attempts: 1, progress: 70, createdAt: "2026-01-01T11:30:00.000Z", pullRequest: { number: 105, title: "partial results", url: "https://x/pr/105" }, findingsCount: 2 },
];

/**
 * A failed job whose error AND logs both carry a tokenised clone URL — the
 * exact shape `git clone` leaves in stderr. Separate from `JOBS` on purpose:
 * `JOBS` is pinned by the "3/1/2 个问题" and "no job has zero findings" tests.
 *
 * Keeps its own `logs` on purpose even though the list no longer ships them:
 * it feeds the *detail* renderers (`jobLogsHtml` / `redactJobLogs`).
 */
export const JOB_WITH_CREDS = {
  ...JOBS[1],
  id: "job_creds",
  error:
    "fatal: could not read Username for 'https://u:ghp_SECRET@host/repo.git'\nsecond line",
  logs: [
    "cloning https://u:ghp_SECRET@host/repo.git",
    "fatal: Authentication failed for 'https://u:ghp_SECRET@host/repo.git'",
  ],
};

/** 150 chars, one line — for the 120-char truncation rule. */
export const LONG_ERROR = "e".repeat(150);

/** Two lines — for the "first line only" rule. */
export const MULTILINE_ERROR =
  "first line of the failure\nsecond line must never be shown in the list";

/**
 * A credential broken across two log lines. Known limitation: the `\s` in
 * `[^/@\s]+` excludes the newline, so this is NOT redacted. Locked in, not
 * fixed — see `redactCreds`'s "NOT covered" list.
 */
export const SPLIT_CRED_LOGS = ["cloning https://u:", "ghp_SPLIT@host/repo.git failed"];

/**
 * The redaction coverage corpus — one string per shape in the round's
 * "covered / not covered" table (bl_3f50dd6e-6d0). Inputs only: what
 * `redactCreds` currently does to each one is asserted in render-jobs.test.mjs,
 * next to the note saying whether that is a gap, a mis-fire, or the intended
 * behaviour.
 *
 * Kept here rather than inline in the tests so the NEXT round — the one that
 * widens the word list, and which must weigh mis-fires at the same time — has
 * one enumerable list to run both ways.
 */
export const REDACT_SHAPES = Object.freeze({
  // Untouched today: there is no `//<something>@` anywhere in the string.
  bareGhp: "fatal: authentication failed for ghp_AbC123xyz",
  bareRsk: "skill token rsk_live_9f8e7d6c rejected",
  // No "Bearer" in this one on purpose — see the test that uses it.
  bareJwt: "jwt eyJhbGciOi.eyJzdWIiOjF9.SflKxwRJSM rejected",
  pathToken: "GET /api/v1/repos/ghp_AbC123/status 403",
  queryToken: "GET /api/jobs?token=ghp_AbC123&x=1 401",
  bearerHeader: "Authorization: Bearer ghp_AbC123xyz",
  encodedUrl: "redirect=https%3A%2F%2Fuser%3Aghp_AbC%40host%2Fr",
  // Redacted today: there IS a `//<something>@` to match, whatever it holds.
  ghpInUrl: "clone https://ghp_AbC123@github.com/o/r.git failed",
  jwtInUrl: "https://eyJhbGciOi.eyJzdWIiOjF9.SflKx@git.example.com/r",
  encodedUser: "https://user:p%40ss@host/r.git",
  // Redacted today although nothing in it is a credential.
  emailAfterSlashes: "see https://ops@example.com/profile",
});
