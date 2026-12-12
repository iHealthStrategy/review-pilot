/**
 * Browser-side probes, as source strings. `test/dom-harness.mjs` appends one
 * of these to the built page in a `<script>` tag, so the code below runs in
 * the SAME global scope as the page's own inline script and can call its
 * functions (`setToken`, `renderTokens`) and read its variables (`me`)
 * directly — no module boundary, no stubbing.
 *
 * They live in their own file because they are browser code: mixed into the
 * harness, two runtimes' worth of code would be interleaved on one screen.
 *
 * Config arrives as `window.__RP_PROBE_CFG__` (the harness writes it just
 * before this script). Nothing is interpolated into these strings.
 */

/**
 * The real-page probe. Three judgements, `out.j1`, `out.j3` and `out.j2`.
 *
 * Three rules this probe must keep:
 *
 *  1. Each judgement gets its OWN try/catch. If one throws, the others still
 *     have to report, or one red judgement hides the others' true state.
 *  2. The completion marker is written LAST and in a fixed order: the `<pre>`
 *     first, `document.title` after it. The other way round would leave a run
 *     that says "finished" while carrying no result.
 *  3. The payload is percent-encoded. J1 needs to read a literal `<b` back;
 *     raw JSON in a text node comes out of `--dump-dom` HTML-escaped.
 *     `encodeURIComponent` output contains no `&`, `<` or `>`, so it survives
 *     the dump byte for byte.
 */
export const MAIN_PROBE = `
(async () => {
  const CFG = window.__RP_PROBE_CFG__;
  const out = { j1: {}, j2: {}, j3: {} };
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const rowSel = '#jobs tr[data-job="' + CFG.jobId + '"]';

  // ---- J1: a failed job's error text is rendered as text, not as markup ----
  try {
    await until(() => document.querySelector(rowSel), 8000, "jobs row");
    const cell = document.querySelector(rowSel + " td:last-child");
    if (!cell) throw new Error("no error cell in the jobs row");
    // Scoped to the cell, never the document: the probe's own payload string
    // appears elsewhere in the page (in this script's source, for one).
    out.j1.probeEls = cell.querySelectorAll("[data-probe]").length;
    out.j1.text = cell.textContent;
    out.j1.titleAttr = cell.getAttribute("title");
    out.j1.found = true;
  } catch (e) { out.j1.error = String((e && e.message) || e); }

  // ---- J3: a PR title that is markup lands in the PR cell as text ----
  // Its own try/catch and its own fields: J1 reads the error column, J3 the
  // PR column, and the two escape call sites are different lines.
  try {
    await until(() => document.querySelector(rowSel), 8000, "jobs row");
    const cell = document.querySelector(rowSel + " td:first-child");
    if (!cell) throw new Error("no PR cell in the jobs row");
    out.j3.probeEls = cell.querySelectorAll("[data-probe]").length;
    out.j3.text = cell.textContent;
    out.j3.titleAttr = cell.getAttribute("title");
    out.j3.found = true;
  } catch (e) { out.j3.error = String((e && e.message) || e); }

  // ---- J2: switching accounts drops the cached skill token ----
  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.j2.tokenA = localStorage.getItem("rp_session");

    // Awaited, not fire-and-forget: makeOnceCache counts generations, so a
    // setToken() landing while the first fetch is still in flight makes that
    // fetch answer null and renderTokens paint the "unavailable" block — no
    // [data-copy] at all, and the judgement turns into a TypeError instead of
    // a clear result.
    await renderTokens();
    const c1 = document.querySelector('#tokens [data-copy]');
    out.j2.copy1 = c1 ? c1.getAttribute("data-copy") : null;

    await fetch("/__probe/stage?s=2");   // the server now hands out token B
    setToken(CFG.tokenB);                // the line under test runs here
    out.j2.tokenB = localStorage.getItem("rp_session");

    await renderTokens();
    const c2 = document.querySelector('#tokens [data-copy]');
    out.j2.copy2 = c2 ? c2.getAttribute("data-copy") : null;
    out.j2.found = true;
  } catch (e) { out.j2.error = String((e && e.message) || e); }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * A probe that never finishes, for the harness's own self-check.
 *
 * Chrome dumps the DOM when the virtual time budget runs out whether or not
 * the page is done, and exits 0 either way. This probe makes that happen on
 * purpose: if the harness ever reported such a run as complete, every other
 * judgement here could pass without running.
 */
export const STUCK_PROBE = `
(async () => {
  const out = { reached: true };
  await new Promise(() => {});          // never settles
  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The raw-response sentinel's own self-check, on a minimal inline page (no
 * build, no app code — this judges the harness, not the product).
 *
 * `/api/raw500` is configured with `rawResponse`, `/api/plain` is not. Both
 * are fetched, each in its own try/catch and into its own field, so one
 * failing cannot report as the other's result.
 */
export const RAW_PROBE = `
(async () => {
  const out = { raw: {}, plain: {} };

  try {
    const res = await fetch("/api/raw500");
    out.raw.status = res.status;
    out.raw.contentType = res.headers.get("content-type");
    out.raw.body = await res.text();
    out.raw.found = true;
  } catch (e) { out.raw.error = String((e && e.message) || e); }

  try {
    const res = await fetch("/api/plain");
    out.plain.status = res.status;
    out.plain.json = await res.json();
    out.plain.found = true;
  } catch (e) { out.plain.error = String((e && e.message) || e); }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #tokens probe: one boot, eight explicitly driven stages.
 *
 * Stages advance because the probe asks for them (`/__probe/stage?s=N`), never
 * because the page happened to make its Nth request. Counting requests couples
 * the scenario to the implementation: one extra poll and every stage is off by
 * one, and the intent lives in a counter on the server where no reader of this
 * file would find it.
 *
 * Each stage has its OWN try/catch and its own field (`out.s1` … `out.s8`), so
 * a throw in one is reported as that stage's failure and cannot be mistaken
 * for, or hide, another's. That is the condition for sharing one browser start
 * between this many judgements, not an optimisation on top of it.
 *
 * Stage order is load-bearing:
 *   - stage 8 (401) is LAST: api() clears the token, drops `me` and raises the
 *     login gate, so the page is signed out afterwards.
 *   - the stage before it must leave #tokens in a NON-error state (hence 6).
 *     On 401 renderTokens returns early and does not rewrite #tokens at all —
 *     if stage 7 had left a bar there, stage 8 would read that stale bar and
 *     the judgement would be red for the wrong reason.
 *   - stage 7 (create a token) comes before the logout, for the same reason.
 */
export const TOKENS_PROBE = `
(async () => {
  const out = {};
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  const snap = () => {
    const root = document.querySelector("#tokens");
    const bar = root.querySelector("#tokens-error");
    const txt = root.querySelector("#tokens-error-text");
    return {
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!root.querySelector("#tokens-error-retry"),
      // The ① install card's own marker: skillInstallCard renders three
      // <pre data-copy=…> blocks and nothing else on this view does.
      card: !!root.querySelector("[data-copy]"),
      h3: Array.prototype.map.call(root.querySelectorAll("h3"), (e) => e.textContent),
      empty: root.textContent.indexOf("的额外令牌,供脚本") >= 0,
      table: !!root.querySelector("table"),
      probeEls: root.querySelectorAll("[data-probe]").length,
      // Scoped to #tokens, never document.body: the dump carries the page's
      // own inline script source, so a whole-page search is always a hit.
      html: root.innerHTML,
      found: true,
    };
  };

  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    await renderTokens();
    return snap();
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  for (const n of [1, 2, 3, 4, 5, 6]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- stage 7: create a token, and the server answers 200 with a body
  // that is not JSON. This is the one sink where api()'s parse failure is
  // actually visible: #token-result is written with out.textContent =
  // "\u2717 " + e.message, one of the 16 places in build.mjs that put an
  // exception's own message on screen.
  try {
    await fetch("/__probe/stage?s=7");
    const f = document.getElementById("token-form");
    f.name.value = "probe-fake";
    const outEl = document.getElementById("token-result");
    outEl.textContent = "";
    // dispatchEvent, NOT requestSubmit(): #token-form sits in a modal that is
    // display:none, and requestSubmit runs HTML validation, which throws on a
    // required field that cannot be focused.
    f.dispatchEvent(new Event("submit", { cancelable: true, bubbles: true }));
    await until(
      () => document.getElementById("token-result").textContent !== "",
      8000,
      "#token-result",
    );
    out.s7 = { resultText: document.getElementById("token-result").textContent, found: true };
  } catch (e) { out.s7 = { error: String((e && e.message) || e) }; }

  try { out.s8 = await stage(8); }
  catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;
