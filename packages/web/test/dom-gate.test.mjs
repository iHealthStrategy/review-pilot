/**
 * The DOM gate's own switches: `domForced()` and `domGate()`.
 *
 * These cases need no browser — they are about what happens when there isn't
 * one. They live in their own file because they write `process.env`, and
 * `node --test` runs each FILE in its own process: nothing here can leak into
 * `dom.test.mjs` or `dom-tokens.test.mjs`, which read the same three variables
 * for real.
 *
 * What is being pinned (fu_20ba5263): `RP_DOM_REQUIRED=true` used to skip all
 * five DOM cases without a word, while the comment above the switch claimed
 * the opposite. A mistyped value is now a loud failure, and an unset/empty one
 * is still the default (skip)档.
 */
import test from "node:test";
import { strict as assert } from "node:assert";

import { domForced, domGate } from "./dom-harness.mjs";

const KEYS = ["RP_DOM_REQUIRED", "CI", "CHROME_PATH"];

/**
 * Run `fn` with exactly these three variables set (a `null` value unsets),
 * then put all three back — including the ones that were absent, which have to
 * be DELETED again rather than set to "undefined".
 *
 * CI is taken over too, and that is not optional: case 2 and case 5 assert the
 * default档, and on a CI machine `CI=true` would turn them red for a reason
 * that has nothing to do with what they are judging.
 */
function withEnv(vars, fn) {
  const saved = KEYS.map((k) => [k, Object.prototype.hasOwnProperty.call(process.env, k) ? process.env[k] : null]);
  try {
    for (const k of KEYS) {
      const v = Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : null;
      if (v === null) delete process.env[k];
      else process.env[k] = v;
    }
    return fn();
  } finally {
    for (const [k, v] of saved) {
      if (v === null) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

/** A stand-in for node:test's `t`, which records whether `skip` was called. */
function fakeT() {
  const t = { skips: [], skip(msg) { t.skips.push(msg ?? ""); } };
  return t;
}

test("domForced: a value that is not \"1\" is a loud failure, not a silent skip", () => {
  withEnv({ RP_DOM_REQUIRED: "true" }, () => {
    assert.throws(() => domForced(), /无法识别的取值/);
  });
  // Same for the other near-misses someone might type.
  for (const v of ["yes", "0", "on", "1 ", "TRUE"]) {
    withEnv({ RP_DOM_REQUIRED: v }, () => {
      assert.throws(() => domForced(), /无法识别的取值/, `RP_DOM_REQUIRED=${v}`);
    });
  }
});

test("domForced: unset or empty is the default档, and CI=true is still its own signal", () => {
  withEnv({}, () => assert.equal(domForced(), false, "unset"));
  // `RP_DOM_REQUIRED=` is how a shell unsets a variable for one command; it
  // must not be the loud failure above.
  withEnv({ RP_DOM_REQUIRED: "" }, () => assert.equal(domForced(), false, "empty"));
  withEnv({ RP_DOM_REQUIRED: "1" }, () => assert.equal(domForced(), true));
  withEnv({ CI: "true" }, () => assert.equal(domForced(), true, "CI alone forces"));
  // CI is NOT validated — the platform sets it, and `CI=1` is a real thing in
  // the wild that must not blow up a developer's local run.
  withEnv({ CI: "1" }, () => assert.equal(domForced(), false, "CI=1 is not the forced档"));
});

test("domGate: forced + no browser fails the case, and never skips it", () => {
  // This is the end-to-end shape of fu_20ba5263: before the fix this exact
  // combination called t.skip() and the run was green.
  for (const v of ["true", "1"]) {
    const t = fakeT();
    withEnv({ RP_DOM_REQUIRED: v, CHROME_PATH: "/nonexistent/chrome" }, () => {
      assert.throws(() => domGate(t), (e) => {
        if (v === "1") assert.match(e.message, /未找到可用的 Chrome/);
        else assert.match(e.message, /无法识别的取值/);
        return true;
      }, `RP_DOM_REQUIRED=${v}`);
    });
    assert.deepEqual(t.skips, [], `RP_DOM_REQUIRED=${v} must not have skipped`);
  }
});

test("domGate: default档 + no browser still skips — so the case above is not 'always throws'", () => {
  const t = fakeT();
  const got = withEnv({ CHROME_PATH: "/nonexistent/chrome" }, () => domGate(t));
  assert.equal(got, null, "no gate handed back");
  assert.equal(t.skips.length, 1, "exactly one skip");
});
