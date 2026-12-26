/**
 * Stub input for the #usage DOM judgements (the /api/usage token tables).
 *
 * A NON-test module on purpose (the `npm test` glob is `test/*.test.mjs`, and
 * `jobs-fixture.mjs` / `users-fixture.mjs` set the precedent): the baseline
 * comparison in `test/baseline-usage.mjs` runs this same routing table against
 * a build of an older commit, and importing a `*.test.mjs` would drag its
 * cases along.
 *
 * ALL FOUR usage endpoints are registered here, and that is load-bearing
 * rather than tidy. `runProbe` matches by the LONGEST registered key and falls
 * through to shorter ones (`dom-harness.mjs`: `p === k || p.startsWith(k+"/")`),
 * so registering only `/api/usage` would silently answer
 * `/api/usage/skill`, `/api/usage/skill/projects` and `/api/usage/skill/runs`
 * from the stage table too — a 500 stage would take all four sections down and
 * "the other three sections still render" could not be judged at all. Nothing
 * would land in `state.unmatched` to say so.
 */
import { rawResponse } from "./dom-harness.mjs";

// Two token rows, one per source, so the healthy case has BOTH tables non-empty
// — the "合计 0 tokens" this round removes is what an empty one prints.
export const ROW_SCHED = {
  bucket: "2026-12-01", source: "schedule", sourceLabel: "USAGEFAKE-夜扫",
  inputTokens: 1000, outputTokens: 200, totalTokens: 1200, runs: 3, estimated: false,
};
export const ROW_TASK = {
  bucket: "2026-12-02", source: "task", sourceLabel: "USAGEFAKE-临时",
  inputTokens: 500, outputTokens: 50, totalTokens: 550, runs: 1, estimated: true,
};

// The other three sections. Each carries a marker of its OWN, so that "this
// section rendered real data" is distinguishable from "this section rendered
// its empty state" — both shapes print the section's heading, and a judgement
// on the heading alone would be green either way.
export const SKILL_ROW = {
  userName: "USAGEFAKE-审", runs: 4, changesReviewed: 4, findings: 7,
  findingsPerRun: 1.75, critical: 0, major: 1, minor: 4, info: 2, cleanFirstPass: 3,
  fixesApplied: 2, fixesProposed: 5, p50ActiveMs: 42000, p90ActiveMs: 90000,
  timedRuns: 4, waitRatio: 0.2, scopeWorking: 2, scopeBranch: 1, scopeWhole: 1,
  projects: 2, activeDays: 3, rulesOwned: 6, rulesHit: 4, lastAt: "2026-12-02T09:30:00Z",
};
export const PROJ_ROW = {
  project: "USAGEFAKE-proj", runs: 4, reviewers: 1, findings: 7,
  critical: 0, major: 1, minor: 4, info: 2, problems: [],
};
export const RUN_ROW = {
  // userName, not just project: the project name also appears on the project
  // cards, so it cannot tell the runs section apart from the project one.
  //
  // And the run's project is NOT the project row's project, which matters the
  // moment one of the two sections can fail on its own: with both named
  // "USAGEFAKE-proj", "项目问题汇总 still has its project" stayed true while that
  // section was showing nothing but an error bar — the runs cards were
  // printing the name. Two names, so each marker belongs to exactly one
  // section. (Not a prefix of the other, either: a substring search would put
  // the ambiguity straight back.)
  userName: "USAGEFAKE-运行人", project: "USAGEFAKE-runproj", scope: "working",
  at: "2026-12-02T10:00:00Z", critical: 0, major: 1, minor: 0, info: 0,
  activeMs: 42000, durationMs: 60000, findings: [],
};

// The 4xx branch passes the server's own wording through. No double quote in
// the payload: the same text has to survive a textContent write and, under the
// mutation, an innerHTML one, and the judgement must not hinge on how the
// parser recovers from an attribute closed early (r_d72b9562).
export const C4XX = "<b data-probe=x>BOOM</b>";

// Canaries for the 5xx body: a made-up address and a made-up token, at byte 0
// (V8 quotes only the first ten characters of what it failed to parse).
export const CANARY_MAIL = "canary@example.invalid";
export const CANARY_TOK = "ghp_CANARYCANARYCANARYCANARY1234";
// The credential-bearing 4xx detail. 4xx is the ONLY branch that carries the
// server's detail into the wording, so it is the only one on which a redaction
// judgement can tell a redacting build from a non-redacting one.
export const SECRET_URL = "https://u:ghp_SECRET@host/repo.git";
export const NOT_JSON = CANARY_MAIL + " <!DOCTYPE html><html>proxy</html>";

// The page polls /api/jobs; an unanswered route would paint a different
// section's error bar over the DOM under judgement. `canaries` is how the
// probe learns what to look for — it cannot import this module.
export const USAGE_CFG = { jobs: [], canaries: [CANARY_MAIL, CANARY_TOK, "ghp_SECRET"] };

/**
 * `seen` is an optional array the caller passes in to get a REQUEST LOG back.
 *
 * `runProbe` answers `{...parseDump, rawHtml, unmatched, error}` and no request
 * trail, and `unmatched` has no discriminating power here: all four usage
 * paths are registered, so a request the page did NOT make leaves no trace at
 * all. The two judgements that turn on which requests were issued — "a 401
 * stops before the other three" and "a healthy render asks each endpoint
 * exactly once" — read this array instead. Entries are `"<stage> <pathname>"`,
 * because the stage is something only the probe knows.
 *
 * Kept in this closure rather than added to `dom-harness.mjs`: zero change to
 * the shared facility, zero regression surface for the other DOM suites.
 *
 * Stage numbers are stub selectors, sticky, and set by the probe out loud via
 * /__probe/stage?s=N — never advanced by counting requests (r_a8a24674).
 *
 *   1 healthy, both tables non-empty · 2 a 200 that really is empty
 *   3 500 with the canaries · 4 403 with an injection payload
 *   5 a 2xx that is not JSON · 6 400 with no detail at all
 *   7 403 whose detail carries a credential · 8/9 the retry pair (503, healthy)
 *   10 401 — last of the ROOT-only stages, because api() clears the token and
 *      raises the login gate.
 *
 * Stages 11 and up fail the three SUB endpoints instead; see SUB_FAIL. They
 * were appended rather than inserted on purpose: 1..10 keep their meaning byte
 * for byte, so the ten resident cases and the two stages baseline-usage.mjs
 * compares did not have the ground moved under them.
 */
// Which of the three sub endpoints fail, and with what, per stage. A stage
// that is not listed here leaves all three healthy — which is what keeps
// stages 1..10 behaving exactly as they did before these rows existed.
//
//   11 skill alone · 12 projects alone · 13 runs alone — one failure at a
//      time is what shows that a bar covers ITS OWN section and no other.
//   14 all three plus a 500 on the root: four bars at once, which is the only
//      shape that can show the ids are not crossed.
//   15 all four 503 · 16 all four healthy — the retry pair.
//   17 / 18 / 19 a 401 on skill / projects / runs. Each has to be the LAST
//      stage of its own run: api() clears the token and nulls `me` on a 401,
//      so isAdmin() is false from then on and no later stage could issue the
//      admin requests at all. Hence three runs, not one.
const SUB_FAIL = {
  11: { skill: 500 },
  12: { projects: 500 },
  13: { runs: 500 },
  14: { skill: 500, projects: 500, runs: 500 },
  15: { skill: 503, projects: 503, runs: 503 },
  17: { skill: 401 },
  18: { projects: 401 },
  19: { runs: 401 },
};

/**
 * `opts.skillScope` picks what /api/usage/skill reports as its scope. It is an
 * option here rather than a route the caller overrides from the test, and that
 * is deliberate: an override would replace the function that writes to `seen`
 * AND the one that consults SUB_FAIL, so the non-admin run would silently stop
 * logging its requests and stop being able to fail that endpoint — both
 * failures look exactly like the thing under judgement ("the request was never
 * issued", "no bar was painted").
 */
export function usageRoutes(seen, opts) {
  const skillScope = (opts && opts.skillScope) || "all";
  const log = (state, url) => { if (seen) seen.push(state.stage + " " + url.pathname); };
  const sub = (key, body) => (_req, state, url) => {
    log(state, url);
    const st = (SUB_FAIL[state.stage] || {})[key];
    if (!st) return body;
    return rawResponse(st, "application/json", JSON.stringify({ error: st === 401 ? "nope" : "down" }));
  };
  // Written longest-first to make the prefix matching visible to the next
  // reader; the harness sorts by length itself, so the order is not relied on.
  return {
    "/api/usage/skill/projects": sub("projects", { rows: [PROJ_ROW] }),
    "/api/usage/skill/runs": sub("runs", { runs: [RUN_ROW] }),
    "/api/usage/skill": sub("skill", { rows: [SKILL_ROW], scope: skillScope }),
    // scope defaults to "all" rather than "self": the probe user is an admin (the
    // harness's default /api/auth/me answers role "admin"), and the server
    // sets scope from exactly that — rest-api.ts's /api/usage/skill handler
    // reads `admin ? "all" : "self"`. A fixture that answered "self" to an
    // admin would put the success heading and the failure heading in
    // disagreement for a reason that exists nowhere but in this file.
    // The three above are healthy on every stage 1..10; from 11 on, SUB_FAIL
    // decides. The root endpoint's own switch is below.
    "/api/usage": (_req, state, url) => {
      log(state, url);
      switch (state.stage) {
        case 1: return { rows: [ROW_SCHED, ROW_TASK] };
        case 2: return { rows: [] };
        case 3:
          return rawResponse(
            500, "application/json",
            JSON.stringify({ error: CANARY_MAIL + " " + CANARY_TOK }),
          );
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5: return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
        case 6: return rawResponse(400, "application/json", JSON.stringify({}));
        case 7: return rawResponse(403, "application/json", JSON.stringify({ error: SECRET_URL }));
        case 8: return rawResponse(503, "application/json", JSON.stringify({ error: "down" }));
        case 9: return { rows: [ROW_SCHED, ROW_TASK] };
        case 10: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        // 11..13 keep the root healthy: exactly one section is down, and the
        // other three — token tables included — have to go on rendering.
        case 11: case 12: case 13: return { rows: [ROW_SCHED, ROW_TASK] };
        // 14: all four down at once, with the canaries on the root so the
        // existing redaction judgement still has something to read.
        case 14:
          return rawResponse(
            500, "application/json",
            JSON.stringify({ error: CANARY_MAIL + " " + CANARY_TOK }),
          );
        case 15: return rawResponse(503, "application/json", JSON.stringify({ error: "down" }));
        // 16 is the healthy half of the retry pair; 17..19 keep the root
        // healthy so the 401 under judgement is unambiguously the sub one.
        case 16: case 17: case 18: case 19: return { rows: [ROW_SCHED, ROW_TASK] };
        default: return { rows: [] };
      }
    },
  };
}
