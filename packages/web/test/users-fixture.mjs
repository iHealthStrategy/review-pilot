/**
 * Stub input for the #users DOM judgements.
 *
 * A NON-test module on purpose (the `npm test` glob is `test/*.test.mjs`, and
 * `jobs-fixture.mjs` / `rulesets-fixture.mjs` set the precedent): the baseline
 * comparison in `test/baseline-users.mjs` runs this same routing table against
 * a build of an older commit, and importing a `*.test.mjs` would drag its
 * cases along.
 */
import { rawResponse } from "./dom-harness.mjs";

// Two real users. U2's email is the synthetic placeholder the IdP leaves
// behind when it has no address, which `emailOf` hides — kept so the healthy
// case can show that behaviour is untouched by this round.
export const U1 = {
  id: "u_1", name: "USERFAKE-A", email: "a@example.test", role: "admin", createdAt: "2026-01-01",
};
export const U2 = {
  id: "u_2", name: "USERFAKE-B", email: "b@users.noreply.local", role: "viewer", createdAt: "2026-01-02",
};

// The 4xx branch passes the server's own wording through. No double quote in
// the payload: the same text has to survive a textContent write and, under the
// mutation, an innerHTML one, and the judgement must not hinge on how the
// parser recovers from an attribute closed early (r_d72b9562).
export const C4XX = "<b data-probe=x>BOOM</b>";

// The canaries for the 5xx and non-JSON-2xx bodies: a made-up address and a
// made-up token, the two shapes a response body is most likely to be carrying
// when something upstream fails. At byte 0 — V8's SyntaxError quotes only the
// first ten characters of what it failed to parse, so a canary placed later
// could leak without the judgement seeing it.
export const CANARY_MAIL = "canary@example.invalid";
export const CANARY_TOK = "ghp_CANARYCANARYCANARYCANARY1234";
export const NOT_JSON = CANARY_MAIL + " <!DOCTYPE html><html>proxy</html>";

// The page polls /api/jobs; an unanswered route would paint a different
// section's error bar over the DOM under judgement. `canaries` is how the
// probe learns what to look for — it cannot import this module, and splicing
// the strings into the probe source would make them part of a static text.
export const USERS_CFG = { jobs: [], canaries: [CANARY_MAIL, CANARY_TOK] };

/**
 * Stage numbers are stub selectors, sticky, and set by the probe out loud via
 * /__probe/stage?s=N — never advanced by counting requests (r_a8a24674).
 *
 *   1 healthy, two rows · 2 genuinely empty · 3 500 with the canaries
 *   4 403 with an injection payload · 5 a 2xx that is not JSON, with canaries
 *   6/7 the retry pair (503, then healthy) · 8 the role-change pileup
 *   9 401 — last, because api() clears the token and raises the login gate.
 */
export function userRoutes() {
  return {
    // Registered separately from /api/users: the harness matches by the
    // LONGEST key first, and the PATCH target must not be answered by the
    // list route's stage table.
    "/api/users/u_1/role": (_req, state) =>
      state.stage === 8
        ? rawResponse(500, "application/json", JSON.stringify({ error: "role write failed" }))
        : rawResponse(204, "application/json", ""),
    "/api/users": (_req, state) => {
      switch (state.stage) {
        case 1: return [U1, U2];
        case 2: return [];
        case 3:
          return rawResponse(
            500, "application/json",
            JSON.stringify({ error: CANARY_MAIL + " " + CANARY_TOK }),
          );
        case 4: return rawResponse(403, "application/json", JSON.stringify({ error: C4XX }));
        case 5: return rawResponse(200, "text/html; charset=utf-8", NOT_JSON);
        case 6: return rawResponse(503, "application/json", JSON.stringify({ error: "down" }));
        case 7: return [U1, U2];
        case 8: return rawResponse(500, "application/json", JSON.stringify({ error: "also down" }));
        case 9: return rawResponse(401, "application/json", JSON.stringify({ error: "nope" }));
        default: return [];
      }
    },
  };
}
