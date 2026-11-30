/**
 * Jobs exactly as `GET /api/jobs` sends them: the `ReviewJob` fields from
 * `packages/server/src/domain/entities.ts` (and only those) plus the two
 * derived fields this round adds — `pullRequest` and `findingsCount`.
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
    logs: ["ok"],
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
    logs: [],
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
    logs: [],
    createdAt: "2026-01-01T11:59:30.000Z",
    pullRequest: null,
    findingsCount: 2,
  },
];
