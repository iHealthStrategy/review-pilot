import assert from "node:assert/strict";
import type { AddressInfo } from "node:net";
import { test } from "node:test";
import { MemoryRepository } from "../src/persistence/memory-repository.js";
import { startApiServer } from "../src/api/rest-api.js";
import { fixedClock, seqIdGen } from "./repository-contract.js";
import { JOBS_LIST_BASELINE, seedJobsList } from "./jobs-list-baseline.js";

async function withApi(
  run: (base: string, repo: MemoryRepository) => Promise<void>,
): Promise<void> {
  const repo = new MemoryRepository({ clock: fixedClock(), idGen: seqIdGen() });
  await repo.init();
  const server = startApiServer(repo, 0);
  try {
    await new Promise<void>((r) => server.once("listening", () => r()));
    const port = (server.address() as AddressInfo).port;
    await run(`http://127.0.0.1:${port}`, repo);
  } finally {
    server.close();
  }
}

const json = (method: string, body?: unknown) => ({
  method,
  headers: { "content-type": "application/json" },
  ...(body ? { body: JSON.stringify(body) } : {}),
});

test("REST: an unclassified handler error answers a fixed string, detail stays server-side", async () => {
  // Written out literally, not computed by the code under test.
  const RAW =
    "git fetch https://ci-bot:ghp_AAAABBBBCCCCDDDD@github.com/acme/web.git failed: fatal: Authentication failed";
  const REDACTED =
    "git fetch https://***@github.com/acme/web.git failed: fatal: Authentication failed";
  await withApi(async (base, repo) => {
    (repo as unknown as { listProjects: () => Promise<never> }).listProjects = async () => {
      throw new Error(RAW);
    };
    const seen: unknown[][] = [];
    const real = console.error;
    // Captures the evidence and, incidentally, keeps the 500's stack out of the
    // test output. The swap itself is not an assertion.
    console.error = (...a: unknown[]) => {
      seen.push(a);
    };
    let text: string;
    try {
      const res = await fetch(`${base}/api/projects`);
      assert.equal(res.status, 500);
      text = await res.text();
    } finally {
      console.error = real;
    }
    // This round's equation: the body's `error` is always this fixed string.
    assert.equal((JSON.parse(text) as { error: string }).error, "internal server error");
    assert.ok(!text.includes("ghp_AAAABBBBCCCCDDDD"));
    assert.ok(!text.includes("ci-bot"));

    // Separate, weaker propositions \u2014 diagnosability and "no creds in the log".
    // They are NOT the redaction equation above; do not read the three together
    // as one "redaction verified".
    const logged = seen.map((a) => a.join(" ")).join("\n");
    assert.ok(logged.includes(REDACTED), "the redacted message should still be in the stack");
    assert.ok(!logged.includes("ghp_AAAABBBBCCCCDDDD"), "no credential should reach the log");
  });
});

test("REST: health check", async () => {
  await withApi(async (base) => {
    const res = await fetch(`${base}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(((await res.json()) as { status: string }).status, "ok");
  });
});

test("REST: project CRUD + repo creation", async () => {
  await withApi(async (base) => {
    // Create
    const created = await fetch(
      `${base}/api/projects`,
      json("POST", {
        name: "demo",
        platform: "github",
        defaultEngine: "mock",
        enabledEngines: ["mock"],
      }),
    );
    assert.equal(created.status, 201);
    const project = (await created.json()) as { id: string };
    assert.ok(project.id);

    // List
    const list = (await (await fetch(`${base}/api/projects`)).json()) as unknown[];
    assert.equal(list.length, 1);

    // Add repo
    const repoRes = await fetch(
      `${base}/api/projects/${project.id}/repos`,
      json("POST", {
        platform: "github",
        fullName: "acme/demo",
        remoteUrl: "https://github.com/acme/demo",
        cloneUrl: "https://github.com/acme/demo.git",
        defaultBranch: "main",
      }),
    );
    assert.equal(repoRes.status, 201);

    // Detail includes repos
    const detail = (await (await fetch(`${base}/api/projects/${project.id}`)).json()) as {
      repos: unknown[];
    };
    assert.equal(detail.repos.length, 1);
  });
});

test("REST: validation rejects bad input with 400", async () => {
  await withApi(async (base) => {
    const res = await fetch(
      `${base}/api/projects`,
      json("POST", { name: "x", platform: "bitbucket", defaultEngine: "mock" }),
    );
    assert.equal(res.status, 400);
    assert.match(((await res.json()) as { error: string }).error, /platform/);
  });
});

test("REST: unknown project returns 404", async () => {
  await withApi(async (base) => {
    const res = await fetch(`${base}/api/projects/nope`);
    assert.equal(res.status, 404);
  });
});

test("REST: job detail aggregates pull request and findings", async () => {
  await withApi(async (base, repo) => {
    const project = await repo.createProject({
      name: "demo",
      platform: "github",
      defaultEngine: "mock",
      enabledEngines: ["mock"],
    });
    const r = await repo.createRepo({
      projectId: project.id,
      platform: "github",
      fullName: "acme/demo",
      remoteUrl: "u",
      cloneUrl: "u.git",
      defaultBranch: "main",
    });
    const pr = await repo.upsertPullRequest({
      repoId: r.id,
      number: 7,
      title: "Add feature",
      sourceBranch: "feat",
      targetBranch: "main",
      headSha: "abc",
      author: "alice",
      url: "https://x/pr/7",
      state: "open",
    });
    const job = await repo.createReviewJob({ pullRequestId: pr.id, engine: "mock" });
    await repo.addFindings(job.id, [
      { filePath: "src/a.ts", line: 3, severity: "major", title: "Bug", detail: "d" },
    ]);

    const jobs = (await (await fetch(`${base}/api/jobs`)).json()) as unknown[];
    assert.equal(jobs.length, 1);

    const detail = (await (await fetch(`${base}/api/jobs/${job.id}`)).json()) as {
      pullRequest: { number: number };
      findings: unknown[];
    };
    assert.equal(detail.pullRequest.number, 7);
    assert.equal(detail.findings.length, 1);

    const findings = (await (
      await fetch(`${base}/api/jobs/${job.id}/findings`)
    ).json()) as unknown[];
    assert.equal(findings.length, 1);
  });
});

test("REST: jobs filter by status", async () => {
  await withApi(async (base, repo) => {
    const project = await repo.createProject({
      name: "d",
      platform: "github",
      defaultEngine: "mock",
      enabledEngines: ["mock"],
    });
    const r = await repo.createRepo({
      projectId: project.id,
      platform: "github",
      fullName: "a/b",
      remoteUrl: "u",
      cloneUrl: "u.git",
      defaultBranch: "main",
    });
    const pr = await repo.upsertPullRequest({
      repoId: r.id,
      number: 1,
      title: "t",
      sourceBranch: "f",
      targetBranch: "main",
      headSha: "s",
      author: "a",
      url: "u",
      state: "open",
    });
    const job = await repo.createReviewJob({ pullRequestId: pr.id, engine: "mock" });
    await repo.transitionReviewJob(job.id, "running");

    const running = (await (
      await fetch(`${base}/api/jobs?status=running`)
    ).json()) as unknown[];
    assert.equal(running.length, 1);
    const pending = (await (
      await fetch(`${base}/api/jobs?status=pending`)
    ).json()) as unknown[];
    assert.equal(pending.length, 0);
  });
});

// --- GET /api/jobs: derived fields, `?limit`, and the unchanged baseline ---

type ListedJob = Record<string, unknown> & {
  id: string;
  pullRequest: { number: number; title: string; url: string } | null;
  findingsCount: number;
};

const listJobs = async (base: string, qs = ""): Promise<ListedJob[]> =>
  (await (await fetch(`${base}/api/jobs${qs}`)).json()) as ListedJob[];

test("REST: jobs list carries pullRequest + findingsCount, matching the detail view", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    const jobs = await listJobs(base, "?limit=50");
    assert.equal(jobs.length, 3);

    for (const job of jobs) {
      const detail = (await (await fetch(`${base}/api/jobs/${job.id}`)).json()) as {
        pullRequest: { number: number; title: string; url: string } | null;
        findings: unknown[];
      };
      assert.equal(job.pullRequest?.number, detail.pullRequest?.number);
      assert.equal(job.pullRequest?.title, detail.pullRequest?.title);
      assert.equal(job.pullRequest?.url, detail.pullRequest?.url);
      assert.equal(
        job.findingsCount,
        detail.findings.length,
        `findingsCount matches the detail view for ${job.id}`,
      );
    }
    // A count that is actually non-zero somewhere, so the equality above is
    // not satisfied by 0 === 0 three times over.
    assert.ok(jobs.some((j) => j.findingsCount > 0));
    assert.deepEqual(
      [...new Set(jobs.map((j) => j.findingsCount))].sort(),
      [0, 1, 2],
      "the fixture spans zero, one and many findings",
    );
    void seeded;
  });
});

test("REST: jobs list exposes exactly the whitelisted keys", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    const jobs = await listJobs(base, "?limit=50");
    const byId = new Map(jobs.map((j) => [j.id, j]));

    // A pending job never acquired error/startedAt/finishedAt.
    assert.deepEqual(Object.keys(byId.get(seeded.jobIds.pending)!).sort(), [
      "attempts",
      "createdAt",
      "engine",
      "findingsCount",
      "id",
      "logs",
      "progress",
      "pullRequest",
      "pullRequestId",
      "status",
    ]);
    // A failed job carries the three lifecycle extras and nothing more.
    assert.deepEqual(Object.keys(byId.get(seeded.jobIds.failed)!).sort(), [
      "attempts",
      "createdAt",
      "engine",
      "error",
      "findingsCount",
      "finishedAt",
      "id",
      "logs",
      "progress",
      "pullRequest",
      "pullRequestId",
      "startedAt",
      "status",
    ]);
    // The nested PR object is a three-field subset, not the whole entity.
    for (const job of jobs) {
      assert.deepEqual(Object.keys(job.pullRequest!).sort(), ["number", "title", "url"]);
      assert.ok(!("findings" in job), "the list never ships the findings array");
    }
  });
});

test("REST: jobs list leaks no repo or PR internals", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    const text = await (await fetch(`${base}/api/jobs?limit=50`)).text();
    for (const key of ["cloneUrl", "remoteUrl", "author", "headSha", "repoId", "sourceBranch"]) {
      assert.ok(!text.includes(key), `key ${key} is not in the response`);
    }
    assert.ok(!text.includes(seeded.secrets.author), "author value absent");
    assert.ok(!text.includes(seeded.secrets.repoHost), "repo host absent");
    for (const sha of seeded.secrets.headShas) {
      assert.ok(!text.includes(sha), `headSha ${sha} absent`);
    }
  });
});

test("REST: jobs list leaves every pre-existing ReviewJob field untouched", async () => {
  await withApi(async (base, repo) => {
    await seedJobsList(repo);
    for (const job of await listJobs(base, "?limit=50")) {
      const stored = (await repo.getReviewJob(job.id))!;
      const { pullRequest, findingsCount, ...rest } = job;
      void pullRequest;
      void findingsCount;
      // `stored` round-tripped through JSON drops its undefined-valued keys,
      // which is exactly what the wire format does too.
      assert.deepEqual(rest, JSON.parse(JSON.stringify(stored)));
    }
  });
});

test("REST: a job whose PR row is gone lists with pullRequest null, not an error", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    // Point a job at a PR id that was never stored.
    const orphan = await repo.createReviewJob({
      pullRequestId: seeded.pullRequestIds.withOneJob,
      engine: "mock",
    });
    (repo as unknown as { data: { reviewJobs: Record<string, { pullRequestId: string }> } })
      .data.reviewJobs[orphan.id]!.pullRequestId = "pr_does_not_exist";

    const res = await fetch(`${base}/api/jobs?limit=50`);
    assert.equal(res.status, 200);
    const jobs = (await res.json()) as ListedJob[];
    const found = jobs.find((j) => j.id === orphan.id)!;
    assert.equal(found.pullRequest, null);
    assert.equal(found.findingsCount, 0);
  });
});

test("REST: ?limit returns the most recent N, newest first", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    const two = await listJobs(base, "?limit=2");
    assert.deepEqual(
      two.map((j) => j.id),
      [seeded.jobIds.succeeded, seeded.jobIds.failed],
      "the two newest by createdAt, newest first",
    );
    const one = await listJobs(base, "?limit=1");
    assert.deepEqual(one.map((j) => j.id), [seeded.jobIds.succeeded]);
  });
});

test("REST: without ?limit the response is byte-identical to the pre-change baseline", async () => {
  await withApi(async (base, repo) => {
    const seeded = await seedJobsList(repo);
    const cases: Array<[string, string]> = [
      ["/api/jobs", JOBS_LIST_BASELINE.plain],
      ["/api/jobs?status=failed", JOBS_LIST_BASELINE.byStatus],
      [`/api/jobs?pullRequestId=${seeded.pullRequestIds.withTwoJobs}`, JOBS_LIST_BASELINE.byPr],
      ["/api/jobs?status=running", JOBS_LIST_BASELINE.empty],
    ];
    for (const [path, expected] of cases) {
      const body = (await (await fetch(`${base}${path}`)).json()) as Record<string, unknown>[];
      for (const job of body) {
        // Deleting the keys cannot by itself show *where* they were, so pin
        // that separately: they are appended, never interleaved.
        assert.deepEqual(
          Object.keys(job).slice(-2),
          ["pullRequest", "findingsCount"],
          `${path}: the new keys come last`,
        );
        delete job.pullRequest;
        delete job.findingsCount;
      }
      assert.equal(JSON.stringify(body), expected, `${path} unchanged apart from the new keys`);
    }
  });
});

test("REST: an empty ?status or ?limit is treated as absent", async () => {
  await withApi(async (base, repo) => {
    await seedJobsList(repo);
    const plain = await (await fetch(`${base}/api/jobs`)).text();
    assert.equal(await (await fetch(`${base}/api/jobs?limit=`)).text(), plain);
    assert.equal(await (await fetch(`${base}/api/jobs?status=`)).text(), plain);
  });
});

test("REST: an unusable ?limit is a 400, never a silent fallback", async () => {
  await withApi(async (base, repo) => {
    await seedJobsList(repo);
    // Each value is rejected by a different part of the check: a letter, a
    // decimal point, a sign, exponent notation, the lower bound, the upper one.
    for (const bad of ["abc", "1.5", "-1", "1e9", "+5", "0x10", " 2", "0", "201"]) {
      const res = await fetch(`${base}/api/jobs?limit=${encodeURIComponent(bad)}`);
      assert.equal(res.status, 400, `limit=${bad} rejected`);
      const body = (await res.json()) as { error: string };
      assert.match(body.error, /limit/);
    }
    // And the bounds themselves are allowed, so the check is not simply too tight.
    for (const good of ["1", "200"]) {
      const res = await fetch(`${base}/api/jobs?limit=${good}`);
      assert.equal(res.status, 200, `limit=${good} accepted`);
    }
  });
});

test("REST: jobs list timing at limit=50 (recorded, not asserted)", async () => {
  await withApi(async (base, repo) => {
    const project = await repo.createProject({
      name: "perf",
      platform: "github",
      defaultEngine: "mock",
      enabledEngines: ["mock"],
    });
    const gitRepo = await repo.createRepo({
      projectId: project.id,
      platform: "github",
      fullName: "acme/perf",
      remoteUrl: "https://perf.example/acme/perf",
      cloneUrl: "https://perf.example/acme/perf.git",
      defaultBranch: "main",
    });
    for (let i = 0; i < 50; i += 1) {
      const pr = await repo.upsertPullRequest({
        repoId: gitRepo.id,
        number: 1000 + i,
        title: `PR ${i}`,
        sourceBranch: `b${i}`,
        targetBranch: "main",
        headSha: `sha${i}`,
        author: "perf-author",
        url: `https://perf.example/pull/${1000 + i}`,
        state: "open",
      });
      const job = await repo.createReviewJob({ pullRequestId: pr.id, engine: "mock" });
      await repo.addFindings(
        job.id,
        Array.from({ length: 20 }, (_, k) => ({
          filePath: `src/f${k}.ts`,
          severity: "minor" as const,
          title: `t${k}`,
          detail: "d",
        })),
      );
    }
    const started = Date.now();
    const res = await fetch(`${base}/api/jobs?limit=50`);
    const elapsed = Date.now() - started;
    assert.equal(res.status, 200);
    const jobs = (await res.json()) as ListedJob[];
    assert.equal(jobs.length, 50);
    assert.ok(jobs.every((j) => j.findingsCount === 20));
    console.log(`[perf] GET /api/jobs?limit=50 over 50 jobs x 20 findings: ${elapsed}ms`);
  });
});
