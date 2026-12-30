import type { MemoryRepository } from "../src/persistence/memory-repository.js";

/**
 * Deterministic fixture for `GET /api/jobs`.
 *
 * Paired with `fixedClock()` + `seqIdGen()` the whole id/timestamp sequence is
 * reproducible, which is what makes the byte-for-byte baseline below usable.
 *
 * Repo urls deliberately live on a different host than the PR urls so a test
 * can assert the list response leaks neither `remoteUrl`/`cloneUrl` nor
 * `author`/`headSha` values — a shared host would make those assertions pass
 * for the wrong reason.
 */
export async function seedJobsList(repo: MemoryRepository): Promise<{
  pullRequestIds: { withTwoJobs: string; withOneJob: string };
  jobIds: { pending: string; failed: string; succeeded: string };
  secrets: { author: string; repoHost: string; headShas: string[] };
}> {
  const project = await repo.createProject({
    name: "jobs-list",
    platform: "github",
    defaultEngine: "mock",
    enabledEngines: ["mock"],
  });
  const gitRepo = await repo.createRepo({
    projectId: project.id,
    platform: "github",
    fullName: "acme/jobs",
    remoteUrl: "https://git-internal-xyz.example/acme/jobs",
    cloneUrl: "https://git-internal-xyz.example/acme/jobs.git",
    defaultBranch: "main",
  });
  const pr1 = await repo.upsertPullRequest({
    repoId: gitRepo.id,
    number: 101,
    title: "Fix login redirect",
    sourceBranch: "fix-login",
    targetBranch: "main",
    headSha: "headsha-aaa-xyz",
    author: "alice-xyz",
    url: "https://github.com/acme/jobs/pull/101",
    state: "open",
  });
  const pr2 = await repo.upsertPullRequest({
    repoId: gitRepo.id,
    number: 102,
    title: "Refactor parser",
    sourceBranch: "refactor-parser",
    targetBranch: "main",
    headSha: "headsha-bbb-xyz",
    author: "alice-xyz",
    url: "https://github.com/acme/jobs/pull/102",
    state: "open",
  });

  // Oldest first, so `?limit=N` ("most recent N") has something to reorder.
  const pending = await repo.createReviewJob({
    pullRequestId: pr1.id,
    engine: "mock",
  });
  const failed = await repo.createReviewJob({
    pullRequestId: pr1.id,
    engine: "codex",
  });
  await repo.transitionReviewJob(failed.id, "running");
  await repo.appendJobLog(failed.id, "cloning");
  await repo.transitionReviewJob(failed.id, "failed", {
    progress: 40,
    error: "clone failed: repository not found",
  });
  const succeeded = await repo.createReviewJob({
    pullRequestId: pr2.id,
    engine: "claude-code",
  });
  await repo.transitionReviewJob(succeeded.id, "running");
  await repo.addFindings(succeeded.id, [
    {
      filePath: "src/a.ts",
      line: 10,
      severity: "major",
      title: "unchecked input",
      detail: "validate it",
    },
    {
      filePath: "src/b.ts",
      line: 20,
      severity: "minor",
      title: "dead code",
      detail: "remove it",
    },
  ]);
  await repo.transitionReviewJob(succeeded.id, "succeeded", { progress: 100 });
  await repo.addFindings(pending.id, [
    {
      filePath: "src/c.ts",
      severity: "info",
      title: "nit",
      detail: "style",
    },
  ]);

  return {
    pullRequestIds: { withTwoJobs: pr1.id, withOneJob: pr2.id },
    jobIds: { pending: pending.id, failed: failed.id, succeeded: succeeded.id },
    secrets: {
      author: "alice-xyz",
      repoHost: "git-internal-xyz.example",
      headShas: ["headsha-aaa-xyz", "headsha-bbb-xyz"],
    },
  };
}

/**
 * Responses captured on the unmodified handler (baseline 06c7efc6) — before
 * `GET /api/jobs` gained `pullRequest` / `findingsCount`, and before `logs`
 * was dropped from the list.
 *
 * Kept verbatim, referenced by exactly one test: the one proving
 * `JOBS_LIST_BASELINE` below is this, minus `logs`, and nothing else. Do NOT
 * edit this to track handler changes — `JOBS_LIST_BASELINE` is for that. The
 * whole point is that one of the two strings is frozen.
 */
export const JOBS_LIST_BEFORE_LOGS_REMOVAL = {
  /** GET /api/jobs */
  plain: "[{\"id\":\"job_1\",\"pullRequestId\":\"pr_1\",\"engine\":\"mock\",\"status\":\"pending\",\"attempts\":0,\"progress\":0,\"logs\":[],\"createdAt\":\"2026-01-01T00:00:04.000Z\"},{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"logs\":[\"cloning\"],\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"},{\"id\":\"job_3\",\"pullRequestId\":\"pr_2\",\"engine\":\"claude-code\",\"status\":\"succeeded\",\"attempts\":1,\"progress\":100,\"logs\":[],\"createdAt\":\"2026-01-01T00:00:08.000Z\",\"startedAt\":\"2026-01-01T00:00:09.000Z\",\"finishedAt\":\"2026-01-01T00:00:10.000Z\"}]",
  /** GET /api/jobs?status=failed — a non-empty subset */
  byStatus: "[{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"logs\":[\"cloning\"],\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"}]",
  /** GET /api/jobs?pullRequestId=<pr with two jobs> */
  byPr: "[{\"id\":\"job_1\",\"pullRequestId\":\"pr_1\",\"engine\":\"mock\",\"status\":\"pending\",\"attempts\":0,\"progress\":0,\"logs\":[],\"createdAt\":\"2026-01-01T00:00:04.000Z\"},{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"logs\":[\"cloning\"],\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"}]",
  /** GET /api/jobs?status=running — a genuinely empty result */
  empty: "[]",
};

/**
 * What `GET /api/jobs` must return today, with `pullRequest` / `findingsCount`
 * stripped from each element: byte for byte, key order and array order
 * included.
 *
 * Derived from `JOBS_LIST_BEFORE_LOGS_REMOVAL` by deleting each element's
 * `logs` key and re-serialising — that is the only difference, and
 * `rest-api.test.ts` proves the equation rather than asking you to trust it.
 * `empty` is `"[]"` in both: nothing to strip.
 */
export const JOBS_LIST_BASELINE = {
  /** GET /api/jobs */
  plain: "[{\"id\":\"job_1\",\"pullRequestId\":\"pr_1\",\"engine\":\"mock\",\"status\":\"pending\",\"attempts\":0,\"progress\":0,\"createdAt\":\"2026-01-01T00:00:04.000Z\"},{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"},{\"id\":\"job_3\",\"pullRequestId\":\"pr_2\",\"engine\":\"claude-code\",\"status\":\"succeeded\",\"attempts\":1,\"progress\":100,\"createdAt\":\"2026-01-01T00:00:08.000Z\",\"startedAt\":\"2026-01-01T00:00:09.000Z\",\"finishedAt\":\"2026-01-01T00:00:10.000Z\"}]",
  /** GET /api/jobs?status=failed — a non-empty subset */
  byStatus: "[{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"}]",
  /** GET /api/jobs?pullRequestId=<pr with two jobs> */
  byPr: "[{\"id\":\"job_1\",\"pullRequestId\":\"pr_1\",\"engine\":\"mock\",\"status\":\"pending\",\"attempts\":0,\"progress\":0,\"createdAt\":\"2026-01-01T00:00:04.000Z\"},{\"id\":\"job_2\",\"pullRequestId\":\"pr_1\",\"engine\":\"codex\",\"status\":\"failed\",\"attempts\":1,\"progress\":40,\"createdAt\":\"2026-01-01T00:00:05.000Z\",\"error\":\"clone failed: repository not found\",\"startedAt\":\"2026-01-01T00:00:06.000Z\",\"finishedAt\":\"2026-01-01T00:00:07.000Z\"}]",
  /** GET /api/jobs?status=running — a genuinely empty result */
  empty: "[]",
};
