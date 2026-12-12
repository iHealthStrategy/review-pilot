import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { readFile, rm, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
// The namespace, not named imports: the two loops below walk every exported
// function, so nothing here needs updating when one is added.
import * as RJ from "../src/render-jobs.mjs";
// Only the tree helpers — no browser is involved in this file.
import { buildTree, makeTree, mutate } from "./dom-harness.mjs";

const run = promisify(execFile);
const root = dirname(dirname(fileURLToPath(import.meta.url)));

test("web build emits a static index.html artifact", async () => {
  const dist = resolve(root, "dist");
  await rm(dist, { recursive: true, force: true });
  await run(process.execPath, [resolve(root, "scripts/build.mjs")]);
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  assert.match(html, /ReviewPilot/);
  // Sidebar "任务" view holds both scheduled (定时任务) + one-time (一次性任务) tasks.
  assert.match(html, /data-view="tasks"/);
  assert.match(html, /id="view-tasks"/);
  assert.match(html, /定时任务/);
  assert.match(html, /一次性任务/);
  // Both creation forms live in modal dialogs opened by "+ New" buttons.
  assert.match(html, /id="open-schedule-modal"/);
  assert.match(html, /id="open-task-modal"/);
  assert.match(html, /id="schedule-modal"[^>]*data-modal/);
  assert.match(html, /id="task-modal"[^>]*data-modal/);
  assert.match(html, /id="schedule-form"/);
  assert.match(html, /id="task-form"/);
  // Task + schedule lists.
  assert.match(html, /id="jobs"/);
  assert.match(html, /id="schedules"/);
  // Scheduled-scan detail viewer (per-branch findings from lastScan).
  assert.match(html, /id="scan-modal"/);
  assert.match(html, /data-view-id/);
  assert.match(html, /lastScan/);
  // The page is fed only by the REST API; there is no built-in demo data to
  // stand in for it when a call fails.
  assert.doesNotMatch(html, /id="mock-data"/, "the build-time demo payload is gone");
  assert.doesNotMatch(html, /Add feature/, "no demo PR title survives");
  assert.doesNotMatch(html, /job_1/, "no demo job id survives");
  assert.doesNotMatch(html, /MOCK\.jobs/, "no demo fallback at the call site");
  assert.doesNotMatch(html, /\bMOCK\b/, "all three MOCK sites removed together");
  assert.match(html, /\/api\/tasks/);
  assert.match(html, /\/api\/jobs/);
  assert.match(html, /\/api\/schedules/);
  // The jobs list asks for the most recent 50 rather than the whole table.
  assert.match(html, /\/api\/jobs\?limit=50/);
  // The jobs table and the error bar in the page are the very functions
  // `render-jobs.test.mjs` exercises — inlined verbatim, not re-typed.
  // Every registered function, not a hand-picked three: a function added to
  // src/render-jobs.mjs and to INLINE_RENDER_FNS is covered here automatically.
  for (const fn of RJ.INLINE_RENDER_FNS) {
    assert.ok(
      html.includes(fn.toString()),
      `${fn.name} is inlined from src/render-jobs.mjs verbatim`,
    );
  }
  // A failing jobs load shows an accessible error bar with a retry. The three
  // ids are composed from errorBarKind's prefix now that #tokens has a bar of
  // its own, so the literal `id="jobs-error"` no longer appears in dist; the
  // exact markup for kind "jobs" is pinned byte for byte in
  // render-jobs.test.mjs. What dist answers for is the call site that picks
  // the prefix, and the wiring that looks those same ids back up.
  assert.match(html, /jobsErrorBarHtml\("jobs"\)/);
  assert.match(html, /getElementById\("jobs-error"\)/);
  assert.match(html, /getElementById\("jobs-error-retry"\)/);
  assert.match(html, /getElementById\("jobs-error-text"\)/);
  assert.match(html, /aria-live="polite"/);
  // The list gained a created-at and an error column.
  assert.match(html, /<th>创建时间<\/th><th>错误<\/th>/);
  // State survives refresh: view restored from hash (with localStorage fallback),
  // open job detail encoded as #tasks/<id>, usage time range persisted.
  assert.match(html, /localStorage.getItem\("rp_view"\)/);
  assert.match(html, /location.hash = "tasks\/"/);
  assert.match(html, /rp_range/);
  // The usage control is a time RANGE, and every label states the window it
  // actually scans — the old day/week/month buttons scanned 30/84/366 days.
  for (const range of ["7d", "30d", "90d", "365d"]) {
    assert.match(html, new RegExp(`data-range="${range}"`));
  }
  assert.match(html, /近 7 天/);
  assert.doesNotMatch(html, /data-bucket=/, "the granularity control is gone");
  // Admin overview of everyone's rulesets (private ones included), grouped by
  // user, with a filter — and the usage table's 规则贡献 cell links into it.
  assert.match(html, /\/api\/rulesets\?scope=all/);
  assert.match(html, /全部用户规则集/);
  assert.match(html, /id="rs-admin-filter"/);
  assert.match(html, /id="rs-admin-list"/);
  assert.match(html, /data-rules-of=/);
  // Project-level mandatory rules: a section everyone can read, plus the admin
  // promote/demote flow that fills it.
  assert.match(html, /\/api\/project-rules/);
  assert.match(html, /项目必选规则/);
  assert.match(html, /id="promote-modal"/);
  assert.match(html, /id="promote-form"/);
  assert.match(html, /data-promote-rs=/);
  assert.match(html, /data-demote-project=/);
  assert.match(html, /project-rules\/promote/);
  assert.match(html, /project-rules\/demote/);
});

test("layout: one line per cell, and nothing but a scroll container scrolls sideways", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  // Cells never wrap; long values clip with the full text in a tooltip, and an
  // over-wide table scrolls inside .table-wrap.
  assert.match(html, /th, td \{ white-space: nowrap; \}/);
  assert.match(html, /td\.clip \{[^}]*text-overflow: ellipsis/);
  assert.match(html, /\.table-wrap > table \{ width: max-content; min-width: 100%; \}/);
  // Action buttons: one inline-block group per cell, so the column is sized to
  // the buttons and rows align.
  assert.match(html, /\.btn-row \{ display: inline-block; white-space: nowrap; \}/);
  assert.match(html, /<td class="actions"><span class="btn-row">/);
  // min-width:0 on every flex/grid ancestor of wide content — without it the
  // PAGE scrolls sideways instead of the container.
  assert.match(html, /main \{[^}]*min-width: 0/);
  assert.match(html, /\.inst-grid \{ display: grid; grid-template-columns: minmax\(0, 1fr\)/);
  // Install commands: one line with the token abbreviated for display, while
  // the copy button carries the real command.
  assert.match(html, /function elideSecret/);
  assert.match(html, /<pre data-copy="/);
  assert.match(html, /pre\.dataset\.copy \|\| pre\.innerText/);
  // ...and the tooltip no longer carries the raw command. Both the baseline
  // form title="${esc(cmd)}" (back when the block was inline in build.mjs)
  // and the un-fixed extracted form title="${escHtml(cmd)}" must be gone;
  // only the elided value may remain. Exact forms, never a prefix like
  // title="${esc( — 22 other title="${esc(...)}" in the page are none of
  // this round's business (author, branches, call, project, v, r.name,
  // pr.title, ...): not one of them carries a token. Count with
  //   grep -o 'title="${esc([^)]*)}"' dist/index.html | wc -l
  assert.ok(!html.includes('title="${esc(cmd)}"'), "the tooltip must not carry the raw command");
  assert.ok(!html.includes('title="${escHtml(cmd)}"'), "the tooltip must not carry the raw command");
  assert.match(html, /title="\$\{escHtml\(shown\)\}"/);
  assert.match(html, /function installBlockHtml\(/);
  assert.match(html, /pre code \{[^}]*word-break: normal/);
});

test("the install block template lives in installBlockHtml only", async () => {
  // Source assertions, DELIBERATELY WEAKER than the unit tests in
  // render-jobs.test.mjs: they stop the template being pasted back inline
  // (which would route around the fix), but not a version that is wired up
  // wrongly and still renders the token. The runtime proof is the one-off
  // headless probe in the report.
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.ok(
    !buildSrc.includes('<div class="inst"><label>'),
    "the inst template must live in installBlockHtml only",
  );
  assert.match(buildSrc, /return installBlockHtml\(h\.label, h\.dir, cmd\);/);
});

test("the embedded app script is syntactically valid JS", async () => {
  const dist = resolve(root, "dist");
  await run(process.execPath, [resolve(root, "scripts/build.mjs")]);
  const html = await readFile(resolve(dist, "index.html"), "utf8");
  // Grab the last <script>…</script> (the app, not the JSON mock-data block).
  const parts = html.split(/<script[^>]*>/);
  const appJs = parts[parts.length - 1].split("</script>")[0];
  const tmp = resolve(dist, "__app.check.mjs");
  await writeFile(tmp, appJs);
  // `node --check` parses without executing; a syntax error rejects (non-zero).
  await run(process.execPath, ["--check", tmp]);
  await rm(tmp, { force: true });
});

/**
 * Which exported render-jobs functions the page reaches but dist does not
 * define — i.e. which ones are missing from INLINE_RENDER_FNS.
 *
 * t_2c073f8b: the inline script gets only what INLINE_RENDER_FNS lists. A
 * function left off it is a ReferenceError in the browser that neither the
 * `node --check` syntax test nor the verbatim-inlining loop above can see
 * (that loop only walks the registered ones — it cannot miss what is missing).
 *
 * Two rules, and both are needed. Rule one alone would not catch the most
 * likely slip: build.mjs names jobsTableHtml / jobsErrorBarHtml /
 * jobsErrorText and nothing else, so escHtml, redactCreds, redactJobError,
 * redactJobLogs, relTime and errorBarKind are reached only indirectly —
 * errorBarKind does not appear in build.mjs at all, it is called from the
 * bodies of the two builders.
 *
 * Lifted out of the case below so a mutated copy of the tree can be put
 * through the SAME scan; see the two controls after it. Test-side only — no
 * production code moved.
 */
function scanMissingRegistrations(mod, buildSrc, html) {
  const names = Object.entries(mod)
    .filter(([, v]) => typeof v === "function")
    .map(([k]) => k);
  const referenced = new Set();
  for (const n of names) {
    const re = new RegExp(`\\b${n}\\b`);
    // Rule one: named directly in the inline script.
    if (re.test(buildSrc)) referenced.add(n);
    // Rule two: called from the body of something already inlined.
    for (const fn of mod.INLINE_RENDER_FNS) {
      if (fn.name !== n && re.test(fn.toString())) referenced.add(n);
    }
  }
  // Guard against the scan itself silently finding nothing and passing.
  assert.ok(referenced.size >= 6, `the reference scan found only ${referenced.size}`);
  return [...referenced].filter((n) => !html.includes(`function ${n}(`));
}

test("every render-jobs function the page reaches has a definition in dist", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.deepEqual(
    scanMissingRegistrations(RJ, buildSrc, html),
    [],
    "referenced but undefined in dist/index.html — missing from INLINE_RENDER_FNS?",
  );
});

// ---------------------------------------------------------------------------
// The scan's own negative controls, one per rule. Until now it had none, and
// t_2115e5a5 is why they have to go through a real build: deleting an entry
// from INLINE_RENDER_FNS in memory changes nothing, because dist was built
// from the complete list. So each control copies the tree, edits the copy's
// registration array, runs the real build there, and scans THAT.
//
// The anchors are at the end of the array on purpose. INLINE_RENDER_FNS and
// the `export {}` block below it hold the same names in the same order, so a
// name in the middle has no unique anchor; the array ends with `];` and the
// export block with `};`, which makes the last two entries addressable.
// ---------------------------------------------------------------------------

const scanTrees = [];
after(async () => {
  for (const tr of scanTrees) await tr.cleanup().catch(() => {});
});

async function scanMutatedTree(tag, needle, replacement) {
  const tree = await makeTree(tag);
  scanTrees.push(tree);
  await mutate(tree.renderJobs, needle, replacement);
  const indexHtml = await buildTree(tree);
  const html = await readFile(indexHtml, "utf8");
  const buildSrc = await readFile(tree.buildMjs, "utf8");
  const mod = await import(pathToFileURL(tree.renderJobs).href);
  return scanMissingRegistrations(mod, buildSrc, html);
}

test("negative control: rule one catches a name build.mjs calls directly", async () => {
  // jobsBackoffMs is written out in loadJobs (`const wait = jobsBackoffMs(…)`),
  // so rule one alone is enough to mark it referenced.
  assert.deepEqual(
    await scanMutatedTree("scan_r1", "  jobsBackoffMs,\n  errorBarKind,\n];", "  errorBarKind,\n];"),
    ["jobsBackoffMs"],
  );
});

test("negative control: rule two catches a name only another inlined body calls", async () => {
  // errorBarKind appears nowhere in build.mjs — jobsErrorBarHtml and
  // jobsErrorText call it. Rule one cannot see it; this is the slip the
  // second rule exists for.
  const buildSrc = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.equal(buildSrc.split("errorBarKind").length - 1, 0, "premise: build.mjs never names it");
  assert.deepEqual(
    await scanMutatedTree("scan_r2", "  errorBarKind,\n];", "];"),
    ["errorBarKind"],
  );
});

test("no second, unredacted rendering path survives in dist", async () => {
  // Guards the other half of the fix: adding the redacting helper but leaving
  // the old raw interpolation in place would pass every unit test.
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.doesNotMatch(html, /esc\(job\.error\)/, "task detail must go through jobErrorHtml");
  assert.doesNotMatch(html, /esc\(b\.error\)/, "scan detail must go through scanBranchErrorHtml");
  assert.doesNotMatch(
    html,
    /job\.logs\s*\|\|\s*\[\]\)\.map\(esc\)/,
    "the log pane must go through jobLogsHtml",
  );
});

test("renderTokens keeps the install card up when the token list fails", async () => {
  // bl_1f29c2b2-ebb: the section used to be `load("/api/tokens", [])`, and
  // load() hands the fallback back on ANY failure — so a 500 rendered the
  // "you have none, make one if you like" paragraph. The page could not tell
  // "you have no tokens" from "this did not load", on the one view whose
  // whole job is telling you which credentials exist.
  //
  // These are source assertions and they are weak by construction: they catch
  // a line being deleted, not a line wired somewhere that no longer runs. The
  // judgement with teeth is in test/dom-tokens.test.mjs, which drives this
  // function in a browser and reads the DOM back.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const i = src.indexOf("async function renderTokens(");
  assert.ok(i >= 0, "renderTokens still exists");
  const body = src.slice(i, src.indexOf("\n      document.getElementById(\"token-form\")", i));
  assert.doesNotMatch(body, /load\("\/api\/tokens"/, "the swallowing fallback is gone");
  assert.match(body, /let tokens = null, err = null;/);
  assert.match(body, /try \{ tokens = await api\("\/api\/tokens"\); \}/);
  // The table/empty-state is built in the else branch only: on failure
  // `tokens` is null, so a stray `tokens.map` outside it would throw rather
  // than quietly render a lie.
  assert.equal(body.split("tokens.map(").length - 1, 1, "one tokens.map, and it is guarded");
  assert.ok(
    body.indexOf("} else {") < body.indexOf("tokens.map("),
    "tokens.map must sit inside the else branch",
  );
  // card and the ② heading are concatenated unconditionally — the bar replaces
  // the section its failed request feeds, not the whole container.
  // build.mjs is itself a template literal, so an inner backtick reads `\``.
  const paint = body.slice(body.indexOf('document.querySelector("#tokens").innerHTML =\n          card'));
  assert.match(
    paint,
    /^document\.querySelector\("#tokens"\)\.innerHTML =\n {10}card\n {10}\+ \\`<h3>② /,
    "card and the ② heading are concatenated unconditionally",
  );
  assert.match(paint, /\+ section;/);
  // The 401 guard is renderTokens's own, and it precedes everything that
  // paints: same reason as loadJobs's, which has its own case below.
  assert.match(body, /if \(e && e\.message === "unauthorized"\) return;/);
  assert.ok(
    body.indexOf('e.message === "unauthorized"') < body.indexOf('jobsErrorBarHtml("tokens")'),
    "the guard comes before the bar is built",
  );
  // And the wording goes in as text. innerHTML here would be an XSS: the 4xx
  // branch of jobsErrorText carries the server's own, unescaped wording.
  assert.match(body, /getElementById\("tokens-error-text"\)\.textContent = jobsErrorText\(err, "tokens"\)/);
  assert.doesNotMatch(body, /tokens-error-text"\)\.innerHTML/);
});

test("loadJobs returns on 401 before it ever renders an error bar", async () => {
  // Source-level assertion, deliberately weaker than the runtime ones above:
  // loadJobs lives inside build.mjs's template literal, so it cannot be
  // imported and called. It pins settled decision 7 — api() already cleared
  // the token and raised the login gate, so an HTTP banner on top of the
  // overlay would only mislead, and advancing the backoff would swallow the
  // first refresh after signing back in.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const guard = 'if (e && e.message === "unauthorized") return;';
  // Scoped to loadJobs. renderTokens carries the same guard now, for the same
  // reason, and has its own case; counting across the whole file would make
  // this one answer for both and stop being about loadJobs at all.
  const i = src.indexOf("async function loadJobs(");
  assert.ok(i >= 0, "loadJobs still exists");
  const body = src.slice(i, src.indexOf("\n      // Replace the list with an error bar", i));
  assert.equal(body.split(guard).length - 1, 1, "exactly one 401 early-return guard in loadJobs");
  assert.ok(
    body.indexOf("showJobsError(e)") > body.indexOf(guard),
    "the guard comes before the error bar is rendered",
  );
});

test("the failure path of getSkillToken cannot regress to the old write-through cache", async () => {
  // Source/artifact assertions, DELIBERATELY WEAKER than the unit tests in
  // render-jobs.test.mjs: getSkillToken and its four call sites live inside
  // build.mjs's template literal, so they cannot be imported and called. These
  // pin the shape of the fix; the runtime proof that the branches are wired to
  // the right containers is the one-off headless probe in the report.
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");

  // 1. The old "cache whatever load() returned, fallback included" line is gone.
  assert.doesNotMatch(
    html,
    /if \(!_skillTok\) _skillTok = await load\(/,
    "the fallback-caching getSkillToken must not survive",
  );
  // 2. ...and the cache is fed by api(), not load(): load() swallows the
  //    exception, so a cache built on it would store failure as success.
  assert.match(html, /makeOnceCache\(\(\) => api\("\/api\/auth\/skill-token"\)\)/);
  //    Changing account or logging out must invalidate it first, or the new
  //    account keeps serving the previous account's skill token. Same weak
  //    class as the rest of this test: it catches the line being deleted, not
  //    a version wired to the wrong place. To become a runtime case once the
  //    DOM harness exists.
  assert.match(src, /function setToken\(t\) \{ _skillTokCache\.invalidate\(\)/);
  // 3. The third skillInstallCmd branch — a copyable curl with no auth header,
  //    which the server answers with 401 every time — must not come back.
  assert.doesNotMatch(html, /'curl -fsSL ' \+ url/, "the un-authenticated branch is gone");
  // 4. All three failure branches render the notice block.
  assert.equal(
    src.split("skillUnavailableHtml()").length - 1,
    3,
    "renderTokens / renderRulesets / renderIntegrations each branch on null",
  );
  // 5. Every call passes an origin. This is the slip that nearly shipped: a
  //    call site left on two arguments renders `curl … undefined/skill/…`.
  const calls = [...src.matchAll(/skillInstallCmd\(([^)]*)\)/g)].filter(
    (m) => !m[1].includes("=>"),
  );
  assert.equal(calls.length, 4, "all four call sites are still accounted for");
  for (const m of calls) {
    assert.equal(m[1].split(",").length, 3, `origin missing: ${m[0]}`);
  }
  // 6. renderIntegrations must pass location.origin, NOT its local `o`: there
  //    `o` is esc(location.origin), and installBlocks escapes the command
  //    again, so `o` would put a double-escaped URL in data-copy. In
  //    renderRulesets `o` IS location.origin, so passing it there is correct.
  //    Scoped to one function body each, or the other call sites answer for it.
  const bodyOf = (name) => {
    const i = src.indexOf(`async function ${name}(`);
    assert.ok(i >= 0, `${name} still exists`);
    const j = src.indexOf("\n      async function ", i + 1);
    return src.slice(i, j > 0 ? j : src.length);
  };
  const integrations = bodyOf("renderIntegrations");
  assert.match(integrations, /const o = esc\(location\.origin\)/, "premise of this check");
  assert.match(integrations, /skillInstallCmd\(skill, h, location\.origin\)/);
  assert.doesNotMatch(
    integrations,
    /skillInstallCmd\(skill, h, o\)/,
    "renderIntegrations's `o` is esc()'d — passing it double-escapes data-copy",
  );
  const rulesets = bodyOf("renderRulesets");
  assert.match(rulesets, /const o = location\.origin;/, "premise of this check");
  assert.match(rulesets, /skillInstallCmd\(skill, h, o\)/);
});

test("every error-bar call site passes a literal kind", async () => {
  // errorBarKind throws on anything outside its closed table, by design: a
  // fallback would let a mistyped kind emit another section's ids silently.
  // That trade is only safe while no call site computes the kind — a computed
  // one turns into an exception exactly when the bar is needed, which is when
  // nobody is watching. Scoped to build.mjs, where the two definitions do not
  // live, so `errorBarKind(kind)` inside them cannot answer for this.
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  assert.deepEqual(
    [...src.matchAll(/jobsErrorBarHtml\(([^)]*)\)/g)].map((m) => m[1]),
    ['"jobs"', '"tokens"'],
  );
  assert.deepEqual(
    [...src.matchAll(/jobsErrorText\(([^)]*)\)/g)].map((m) => m[1]),
    ['err, "jobs"', 'err, "tokens"'],
  );
});

test("the 401 literal api() throws and its readers compare stays byte-identical", async () => {
  // The halves are coupled by a bare string; a typo on either side turns
  // "the login gate is already up" into "render an HTTP banner over it".
  const src = await readFile(resolve(root, "scripts/build.mjs"), "utf8");
  const thrown = 'throw new Error("unauthorized")';
  const compared = 'e.message === "unauthorized"';
  assert.equal(src.split(thrown).length - 1, 1, `exactly one ${thrown}`);
  // Two readers now: loadJobs and renderTokens. Both return before painting a
  // bar, for the same reason — the login overlay is already covering the view,
  // so an HTTP banner under it would only be misleading, and its retry button
  // could earn nothing but another 401.
  assert.equal(src.split(compared).length - 1, 2, `exactly two ${compared}`);
  // And api()'s new message channel must not have swallowed the 401 path: the
  // throw has to come before the !ok branch that calls httpErrorMessage.
  assert.ok(
    src.indexOf(thrown) < src.indexOf("httpErrorMessage(res.status"),
    "the 401 early throw still precedes the generic error message",
  );
});

test("api() routes every non-ok response through httpErrorMessage, raw text to console only", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.match(html, /throw new Error\(httpErrorMessage\(res\.status, detail, path\)\)/);
  assert.doesNotMatch(
    html,
    /throw new Error\("HTTP " \+ res\.status/,
    "the raw concatenation of the server's detail is gone",
  );
  assert.match(html, /console\.error\("api failed", path, res\.status, detail\)/);

  // A 2xx whose body is not JSON gets a fixed string too. `return await` and
  // not `return res.json()`: the latter hands the caller the promise and the
  // rejection sails straight past this try — the one way to write this change
  // so that it looks applied and is not. The runtime judgement is in
  // test/dom-tokens.test.mjs ("a create that gets a non-JSON 200...").
  assert.match(html, /try \{ return await res\.json\(\); \}/);
  assert.doesNotMatch(html, /return res\.status === 204 \? null : res\.json\(\)/);
  // Nothing of the response, and not even the status, is interpolated: this
  // text lands verbatim on all 16 e.message sinks.
  const thrown = /catch \{ throw new Error\("([^"]*)"\); \}/.exec(html);
  assert.ok(thrown, "the parse-failure throw is still a single literal");
  assert.doesNotMatch(thrown[1], /\$\{|" \+|\+ "/, `interpolated: ${thrown[1]}`);
});

test("the jobs backoff ladder is computed by the tested pure function", async () => {
  const html = await readFile(resolve(root, "dist", "index.html"), "utf8");
  assert.match(html, /const wait = jobsBackoffMs\(jobsFailStreak\)/);
  assert.match(html, /jobsSkipUntil = wait \? Date\.now\(\) \+ wait : 0/);
  assert.doesNotMatch(
    html,
    /jobsFailStreak >= 3 \? Date\.now\(\) \+ 60000/,
    "the untestable nested ternary is gone",
  );
});
