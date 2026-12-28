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
 * Which of the three /api/rulesets scopes fail on a given stage, and with
 * what. A stage that is not listed here leaves all three healthy — which is
 * what keeps stages 1..8 behaving exactly as they did before these rows
 * existed, byte for byte, for the eleven resident project-rules cases.
 *
 *   11 我的规则集 alone · 12 社区规则集 alone · 13 全部用户规则集 alone —
 *      one failure at a time is what shows that a bar covers ITS OWN section
 *      and no other.
 *   14 all three at once: three bars on one screen, the only shape that can
 *      show the ids are not crossed.
 *   15 all three 403 with an injection payload (C4XX).
 *   16 all three a 2xx that is not JSON.
 *   17 all three 503 / 18 all three healthy — the retry pair.
 *   19 ONLY ?scope=all 403. An admin getting a 403 there means the server and
 *      the local `me` disagree; that is an HTTP failure worth saying out loud,
 *      not a login that expired, and it must not be mistaken for a 401.
 *   20 all three a 200 that really is empty (not a failure).
 *   21 / 22 / 23 a 401 on mine / public / all. Each has to be the LAST stage
 *      of its own run: api() clears the token and nulls `me` on a 401, so
 *      `admin` is false from then on and no later stage could issue the
 *      admin request at all. Hence three runs, not one.
 */
const RS_FAIL = {
  11: { mine: 500 },
  12: { pub: 500 },
  13: { all: 500 },
  14: { mine: 500, pub: 500, all: 500 },
  15: { mine: 403, pub: 403, all: 403 },
  16: { mine: "notjson", pub: "notjson", all: "notjson" },
  17: { mine: 503, pub: 503, all: 503 },
  19: { all: 403 },
  21: { mine: 401 },
  22: { pub: 401 },
  23: { all: 401 },
};

// Stages whose three scopes answer a 200 that really IS empty. Separate from
// RS_FAIL on purpose: "it failed" and "there is genuinely nothing" are the two
// shapes this round exists to keep apart, and a fixture that blurred them
// could not judge either.
const RS_EMPTY = new Set([20]);

/**
 * Stage numbers are stub selectors, sticky, and set by the probe out loud via
 * /__probe/stage?s=N — never advanced by counting requests (r_a8a24674).
 *
 *   1 healthy · 2 genuinely empty · 3 500 · 4 4xx with an injection payload
 *   5 a 2xx that is not JSON · 6/7 the retry pair (503, then healthy)
 *   8 401 — last, because api() clears the token and raises the login gate.
 *
 * Those eight fail /api/project-rules only. Stages 11 and up fail the three
 * /api/rulesets scopes instead; see RS_FAIL. They were APPENDED rather than
 * inserted on purpose: 1..8 keep their meaning byte for byte, so the eleven
 * resident cases and the two stages baseline-rulesets.mjs compares did not
 * have the ground moved under them.
 *
 * `seen` is an optional array the caller passes in to get a REQUEST LOG back.
 * `runProbe` answers no request trail, and `unmatched` has no discriminating
 * power here: every path the page asks for is registered, so a request it did
 * NOT make leaves no trace at all. The two judgements that turn on which
 * requests were issued — "a non-admin never asks ?scope=all" and "a 401 stops
 * the ones after it" — read this array instead. Entries carry the scope as
 * well as the pathname, because all three scopes share ONE pathname and
 * without it the three are indistinguishable.
 */
export function rulesetRoutes(seen) {
  const log = (state, url) => {
    if (!seen) return;
    const sc = url.searchParams.get("scope");
    seen.push(state.stage + " " + url.pathname + (sc ? "?scope=" + sc : ""));
  };
  return {
    // One key for three calls: route matching is by pathname, so ?scope=public
    // and ?scope=all arrive here and branch on the query.
    "/api/rulesets": (_req, state, url) => {
      log(state, url);
      const scope = url.searchParams.get("scope");
      const key = scope === "public" ? "pub" : scope === "all" ? "all" : "mine";
      if (RS_EMPTY.has(state.stage)) return [];
      const st = (RS_FAIL[state.stage] || {})[key];
      if (st === "notjson") return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
      if (st === 403) return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
      if (st === 401) return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
      if (st) return rawResponse(st, "application/json", JSON.stringify({ error: C500 }));
      if (key === "pub") return [FAKE_PUB];
      if (key === "all") return [FAKE_RS, FAKE_PUB];
      return [FAKE_RS];
    },
    "/api/project-rules": (_req, state, url) => {
      log(state, url);
      switch (state.stage) {
        case 1: return { rulesets: [FAKE_PR] };
        case 2: return { rulesets: [] };
        case 3: return rawResponse(500, "application/json", JSON.stringify({ error: C500 }));
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5: return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
        case 6: return rawResponse(503, "application/json", JSON.stringify({ error: C500 }));
        case 7: return { rulesets: [FAKE_PR] };
        case 8: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        // Spelled out rather than left to `default`, which answers an EMPTY
        // list: the non-admin byte-for-byte comparison runs across stages 1,
        // 13 and 19, and an empty project-rules section on two of the three
        // would make that comparison fail for a reason this round never
        // touched.
        case 11: case 12: case 13: case 14: case 15: case 16: case 17:
        case 18: case 19: case 20: case 21: case 22: case 23:
          return { rulesets: [FAKE_PR] };
        default: return { rulesets: [] };
      }
    },
  };
}
