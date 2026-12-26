/**
 * Stub input for the #rulesets DOM judgements.
 *
 * A NON-test module on purpose (the `npm test` glob is `test/*.test.mjs`, and
 * `jobs-fixture.mjs` sets the precedent): the baseline comparison runs the
 * same routing table against a build of an older commit from a throwaway
 * script, and importing a `*.test.mjs` would drag its cases along.
 */
import { rawResponse } from "./dom-harness.mjs";

// One real project-rules entry. `project` gets a concrete value rather than
// null: the demote button renders esc(rs.project), and a null would come out
// as the string "null" and make a selector look like it matched something.
export const FAKE_PR = {
  project: "probe/proj",
  projectLabel: "Probe Proj",
  rules: [
    {
      title: "PRFAKE-TITLE",
      instruction: "probe rule",
      hits: 0,
      promotedFrom: { ownerName: "Probe Owner" },
    },
  ],
};

export const FAKE_RS = {
  id: "rs_fake_1", name: "FAKERS-MINE", project: "p", visibility: "private", rules: [],
};
export const FAKE_PUB = {
  id: "rs_fake_2", name: "FAKERS-PUB", project: "p", visibility: "public", rules: [],
};

// The 4xx branch passes the server's own wording through. No double quote in
// the payload: the same text has to survive a textContent write and, under the
// mutation, an innerHTML one, and the judgement must not hinge on how the
// parser recovers from an attribute closed early (s_a3c66ba5 / t_b1b59da1).
export const C4XX = "<b data-probe=x>BOOM</b>";

// Ten characters at byte 0: V8's SyntaxError quotes only the first ten
// characters of what it failed to parse, so a canary placed later could leak
// without this being able to see it.
export const C500 = "CANARY500X";
export const NOT_JSON = "CANARYPRX <!DOCTYPE html><html>proxy</html>";

// The page polls /api/jobs; an unanswered route would paint a different
// section's error bar over the DOM under judgement.
export const RULESETS_CFG = { jobs: [] };

/**
 * Stage numbers are stub selectors, sticky, and set by the probe out loud via
 * /__probe/stage?s=N — never advanced by counting requests (s_4cd9b1a8).
 *
 *   1 healthy · 2 genuinely empty · 3 500 · 4 4xx with an injection payload
 *   5 a 2xx that is not JSON · 6/7 the retry pair (503, then healthy)
 *   8 401 — last, because api() clears the token and raises the login gate.
 */
export function rulesetRoutes() {
  return {
    // One key for three calls: route matching is by pathname, so ?scope=public
    // and ?scope=all arrive here and branch on the query.
    "/api/rulesets": (_req, _state, url) => {
      const scope = url.searchParams.get("scope");
      if (scope === "public") return [FAKE_PUB];
      if (scope === "all") return [FAKE_RS, FAKE_PUB];
      return [FAKE_RS];
    },
    "/api/project-rules": (_req, state) => {
      switch (state.stage) {
        case 1: return { rulesets: [FAKE_PR] };
        case 2: return { rulesets: [] };
        case 3: return rawResponse(500, "application/json", JSON.stringify({ error: C500 }));
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5: return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
        case 6: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 7: return { rulesets: [FAKE_PR] };
        case 8: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        default: return { rulesets: [] };
      }
    },
  };
}
