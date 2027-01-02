/**
 * `mutate()`'s own contract — the optional `{ scope, needle }` form that pins a
 * mutation to one function's body.
 *
 * Why these live in their own file, outside `dom.test.mjs`:
 *
 *   1. They need no browser, no build and no stub server. What they judge is
 *      the harness's own slicing rule, not anything the page does.
 *   2. So they do NOT go through `domGate(t)`. On a machine without Chrome
 *      every case in `dom*.test.mjs` skips, and a broken `mutate()` would ride
 *      along unnoticed; these still run there and can still go red. That is
 *      the main reason they are not in `dom.test.mjs`.
 *   3. Each case writes its own fixture file and deletes it in a `finally`,
 *      so no two cases share state.
 *
 * Two rules hold throughout:
 *
 *   - A success case asserts the WHOLE file against an expected whole file,
 *     once. One assertion is deliberate: `node --test` stops a case at its
 *     first failing assertion, so later ones in the same case prove nothing
 *     (r_5032e706). Comparing the whole text covers "edited the right place"
 *     and "edited nothing else" at the same time.
 *   - A failure case is one `assert.rejects` whose pattern matches only what
 *     that case is about — the function name, the count, the sibling named in
 *     an overshoot.
 *
 * The fixtures are deliberately NOT read out of `scripts/build.mjs` or
 * `src/render-jobs.mjs`: those two change every round, and a case anchored in
 * them would go red for reasons that have nothing to do with `mutate()`.
 * They are hand-written, one measured shape apiece.
 *
 * Fixtures are built from arrays of DOUBLE-QUOTED strings rather than template
 * literals: several of them contain backticks on purpose, and a backtick
 * inside a template literal ends it on the spot (t_79bb71ba).
 */
import test from "node:test";
import { strict as assert } from "node:assert";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { mutate } from "./dom-harness.mjs";

/** Write `text` to a throwaway file, hand its path to `fn`, then delete it. */
async function withFixture(text, fn) {
  const dir = await mkdtemp(join(tmpdir(), "rp-mutate-"));
  try {
    const file = join(dir, "fixture.mjs");
    await writeFile(file, text, "utf8");
    await fn(file);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

// Two sibling functions at the same indent, each with the same body line. The
// line is byte-identical in both on purpose: that is the shape the scope form
// exists for.
const FX_TWO_FNS = [
  "      async function alpha() {",
  "        bump();",
  "      }",
  "      function beta() {",
  "        bump();",
  "      }",
  "",
].join("\n");

// The needle exists in the file, but in the OTHER function.
const FX_ZERO_IN_SCOPE = [
  "      function alpha() {",
  "        bump();",
  "      }",
  "      function beta() {",
  "        gone();",
  "      }",
  "",
].join("\n");

const FX_TWICE_IN_SCOPE = [
  "      function alpha() {",
  "        bump();",
  "        bump();",
  "      }",
  "",
].join("\n");

const FX_DUP_NAME = [
  "      function dup() {",
  "        bump();",
  "      }",
  "      function dup() {",
  "        tail();",
  "      }",
  "",
].join("\n");

// `token()` in build.mjs is this shape: declaration and closing brace on one
// line. The next function's body repeats the needle, so a slice that ran on
// would rewrite the wrong one.
const FX_ONE_LINER = [
  "      function one() { return bump(); }",
  "      function alpha() {",
  "        bump();",
  "      }",
  "",
].join("\n");

// render-jobs.mjs's shape: top-level functions at column zero.
const FX_ZERO_INDENT = [
  "function alpha() {",
  "  bump();",
  "}",
  "function beta() {",
  "  bump();",
  "}",
  "",
].join("\n");

// build.mjs keeps `let` declarations between functions at the functions' own
// indent. They are not part of either function.
const FX_INTERLEAVED = [
  "      function alpha() {",
  "        bump();",
  "      }",
  "      let jam = sentinel();",
  "      function beta() {",
  "        tail();",
  "      }",
  "",
].join("\n");

// renderIntegrations's shape: a template literal whose text has to start in
// column zero, so the function body contains lines less indented than the
// declaration itself.
const FX_TEMPLATE_COL0 = [
  "      function alpha() {",
  "        const t = `",
  "col-zero line here",
  "        `;",
  "        tail();",
  "      }",
  "      function beta() {",
  "        bump();",
  "      }",
  "",
].join("\n");

// A closing brace inside a template literal, at an indent that is NOT the
// function's. Only its exact shape may end the slice.
const FX_TEMPLATE_BRACE = [
  "      function alpha() {",
  "        const t = `",
  "        }",
  "        `;",
  "        tail();",
  "      }",
  "      function beta() {",
  "        bump();",
  "      }",
  "",
].join("\n");

// alpha's closing line carries trailing whitespace, so it does not have the
// shape the slice looks for. Built by concatenation so the two spaces survive
// an editor, a formatter and a reader's good intentions.
const FX_SLOPPY_CLOSE = [
  "      function alpha() {",
  "        bump();",
  "      }" + "  ",
  "      function beta() {",
  "        tail();",
  "      }",
  "",
].join("\n");

const FX_NO_CLOSE = [
  "      function alpha() {",
  "        bump();",
  "",
].join("\n");

test("scope: the one occurrence inside the named function is the one rewritten", async () => {
  await withFixture(FX_TWO_FNS, async (file) => {
    await mutate(file, { scope: "alpha", needle: "        bump();\n" }, "        changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "      async function alpha() {",
      "        changed();",
      "      }",
      "      function beta() {",
      "        bump();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("scope: a needle that only exists in another function is an error, not a fallback", async () => {
  await withFixture(FX_ZERO_IN_SCOPE, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "alpha", needle: "        gone();\n" }, "        changed();\n"),
      { message: /函数 alpha（第 1–3 行）内必须恰好出现 1 次，实际 0 次/ },
    );
  });
});

test("scope: two occurrences inside the named function is an error", async () => {
  await withFixture(FX_TWICE_IN_SCOPE, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "alpha", needle: "        bump();\n" }, "        changed();\n"),
      { message: /函数 alpha（第 1–\d+ 行）内必须恰好出现 1 次，实际 2 次/ },
    );
  });
});

test("scope: naming the other sibling rewrites that one and leaves the first byte-identical", async () => {
  await withFixture(FX_TWO_FNS, async (file) => {
    await mutate(file, { scope: "beta", needle: "        bump();\n" }, "        changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "      async function alpha() {",
      "        bump();",
      "      }",
      "      function beta() {",
      "        changed();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("scope: an unknown function name is an error that names it", async () => {
  await withFixture(FX_TWO_FNS, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "nosuch", needle: "        bump();\n" }, "        changed();\n"),
      { message: /作用域函数 nosuch 的声明必须恰好出现 1 次，实际 0 次/ },
    );
  });
});

test("scope: a function name declared twice is an error that gives both lines", async () => {
  await withFixture(FX_DUP_NAME, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "dup", needle: "        bump();\n" }, "        changed();\n"),
      { message: /作用域函数 dup 的声明必须恰好出现 1 次，实际 2 次：第 1 行 \/ 第 4 行/ },
    );
  });
});

test("scope: a one-line function is sliced to its own line and does not swallow the next one", async () => {
  await withFixture(FX_ONE_LINER, async (file) => {
    await mutate(file, { scope: "one", needle: "bump()" }, "changed()");
    assert.equal(await readFile(file, "utf8"), [
      "      function one() { return changed(); }",
      "      function alpha() {",
      "        bump();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("scope: a function at column zero is sliced like any other", async () => {
  await withFixture(FX_ZERO_INDENT, async (file) => {
    await mutate(file, { scope: "alpha", needle: "  bump();\n" }, "  changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "function alpha() {",
      "  changed();",
      "}",
      "function beta() {",
      "  bump();",
      "}",
      "",
    ].join("\n"));
  });
});

test("scope: a declaration sitting between two functions is in neither slice", async () => {
  await withFixture(FX_INTERLEAVED, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "alpha", needle: "sentinel()" }, "changed()"),
      { message: /函数 alpha（第 1–3 行）内必须恰好出现 1 次，实际 0 次/ },
    );
  });
});

test("scope: a column-zero line inside a template literal does not end the slice", async () => {
  await withFixture(FX_TEMPLATE_COL0, async (file) => {
    await mutate(file, { scope: "alpha", needle: "        tail();\n" }, "        changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "      function alpha() {",
      "        const t = `",
      "col-zero line here",
      "        `;",
      "        changed();",
      "      }",
      "      function beta() {",
      "        bump();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("scope: a closing brace at the wrong indent does not end the slice", async () => {
  await withFixture(FX_TEMPLATE_BRACE, async (file) => {
    await mutate(file, { scope: "alpha", needle: "        tail();\n" }, "        changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "      function alpha() {",
      "        const t = `",
      "        }",
      "        `;",
      "        changed();",
      "      }",
      "      function beta() {",
      "        bump();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("scope: running past the end into a sibling is caught, not rewritten silently", async () => {
  await withFixture(FX_SLOPPY_CLOSE, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "alpha", needle: "        tail();\n" }, "        changed();\n"),
      { message: /切片越过了函数 alpha 的结尾：第 4 行是同级函数 beta 的声明/ },
    );
  });
});

test("scope: a function with no closing line at all is an error", async () => {
  await withFixture(FX_NO_CLOSE, async (file) => {
    await assert.rejects(
      mutate(file, { scope: "alpha", needle: "        bump();\n" }, "        changed();\n"),
      { message: /找不到函数 alpha 的结束行/ },
    );
  });
});

test("no scope: a whole-file needle that occurs once still works exactly as before", async () => {
  await withFixture(FX_ZERO_IN_SCOPE, async (file) => {
    await mutate(file, "        gone();\n", "        changed();\n");
    assert.equal(await readFile(file, "utf8"), [
      "      function alpha() {",
      "        bump();",
      "      }",
      "      function beta() {",
      "        changed();",
      "      }",
      "",
    ].join("\n"));
  });
});

test("no scope: a whole-file needle that occurs twice still raises the original message", async () => {
  await withFixture(FX_TWO_FNS, async (file) => {
    await assert.rejects(
      mutate(file, "        bump();\n", "        changed();\n"),
      { message: /^变异锚点必须恰好出现 1 次，实际 2 次：/ },
    );
  });
});
