/**
 * Jobs exactly as `GET /api/jobs` sends them: the `ReviewJob` fields from
 * `packages/server/src/domain/entities.ts` **minus `logs`** (the list stopped
 * shipping it on 2026-12-30; `GET /api/jobs/:id` still does), plus the two
 * derived fields `pullRequest` and `findingsCount`.
 *
 * Every entry has `findingsCount > 0` on purpose, so "the output never says
 * `0 个问题`" is an assertion that can actually fail.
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
