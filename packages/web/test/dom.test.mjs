/**
 * Runtime DOM judgements for the built page.
 *
 * Everything here needs a real browser. Without one the cases skip (and say
 * so, loudly, on stderr); with RP_DOM_REQUIRED=1 or CI=true they fail instead.
 * See `test/dom-harness.mjs`.
 */
import test from "node:test";
import { strict as assert } from "node:assert";

import { domGate, runProbe } from "./dom-harness.mjs";
import { STUCK_PROBE } from "./dom-probes.mjs";

/**
 * The harness's own self-check, and it goes first on purpose.
 *
 * Chrome dumps the DOM when the virtual clock runs out, finished or not, and
 * exits 0 regardless. So "the dump contains no bad markup" is worthless on its
 * own — a probe that never got started produces exactly that. Every other case
 * in this file asserts `done` before it asserts anything else, and this case
 * is what proves `done` can actually be false.
 *
 * No build needed: a minimal inline page is enough and keeps it fast.
 */
test("a run that never finished is not reported as done", async (t) => {
  const gate = domGate(t);
  if (!gate) return;

  const html =
    "<!doctype html><html><head><title>boot</title></head><body><p>hi</p></body></html>";
  const r = await runProbe({ chrome: gate.chrome, html, probe: STUCK_PROBE, cfg: {} });

  assert.equal(r.done, false, "a probe stuck on a promise that never settles must not read as done");
  assert.notEqual(r.title, "PROBE_DONE", "the title must still be the page's own");
  assert.equal(r.title, "boot");
  assert.equal(r.result, null, "and no result payload should have been parsed");
});
