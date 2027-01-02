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
  const out = { j1: {}, j2: {}, j3: {}, j4: {}, j5: {} };
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const rowSel = '#jobs tr[data-job="' + CFG.jobId + '"]';
  const nastyRowSel = '#jobs tr[data-job="' + CFG.nastyJobId + '"]';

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

  // ---- J4: the two cells this round reworded, in a real browser ----
  // Scoped to the row, never the document: "个问题" also appears in the scan
  // result modal and in two places under #usage. This is also the only place
  // that can show jobStatusLabel / jobFindingsCell really are inlined: miss
  // either registration and jobsTableHtml throws a ReferenceError here, the
  // table never renders, and the wait below times out.
  try {
    await until(() => document.querySelector(rowSel), 8000, "jobs row");
    const st = document.querySelector(rowSel + " td:nth-child(3)");
    const fi = document.querySelector(rowSel + " td:nth-child(5)");
    if (!st || !fi) throw new Error("no status/findings cell in the jobs row");
    out.j4.statusText = st.textContent;
    out.j4.statusClass = st.firstElementChild ? st.firstElementChild.className : null;
    out.j4.findingsText = fi.textContent;
    out.j4.findingsTitle = fi.getAttribute("title");
    out.j4.found = true;
  } catch (e) { out.j4.error = String((e && e.message) || e); }

  // ---- J5: a status the label table has no row for still arrives as TEXT ----
  // jobStatusLabel falls an unknown status through unchanged, by design: the
  // server owns that vocabulary and a task the page cannot name is still a
  // task worth a row. That makes the raw value reach the cell body, so the
  // escaping at the call site is what stands between the server's bytes and
  // the DOM. The class half is escaped at its own call site; this reads the
  // BODY, which is the half this round added.
  //
  // Scoped to the one row: the same payload is in this script's own source.
  try {
    await until(() => document.querySelector(nastyRowSel), 8000, "unknown-status jobs row");
    const st = document.querySelector(nastyRowSel + " td:nth-child(3)");
    if (!st) throw new Error("no status cell in the unknown-status jobs row");
    out.j5.probeEls = st.querySelectorAll("[data-probe]").length;
    out.j5.text = st.textContent;
    out.j5.statusClass = st.firstElementChild ? st.firstElementChild.className : null;
    out.j5.found = true;
  } catch (e) { out.j5.error = String((e && e.message) || e); }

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

  // ---- stage 9: the retry button is PRESSED, not merely counted. Until
  // fu_595a6a4d this probe only checked that #tokens-error-retry existed;
  // deleting the line that binds its onclick left the whole forced suite
  // green, so the button could have been decorative and nothing would have
  // said so.
  //
  // The bar goes up on 9 (503), the stub is flipped to a healthy list on 10,
  // and only the click can turn one into the other. Nothing polls #tokens —
  // renderTokens runs on showView("account"), on a revoke and on a create,
  // never on a timer — so unlike #schedules the DOM outcome here really is
  // caused by the click and can be asserted directly.
  //
  // The wait is bounded and does NOT throw: with the onclick deleted (the
  // negative control) this still has to produce a clean snapshot of "it
  // stayed broken", not a stage that reports as an exception.
  try {
    await fetch("/__probe/stage?s=9");
    await renderTokens();
    const before = snap();
    const btn = document.getElementById("tokens-error-retry");
    out.s9 = { before: before, hadButton: !!btn };
    await fetch("/__probe/stage?s=10");
    if (btn) btn.click();
    try { await until(() => !document.getElementById("tokens-error"), 2000, "the retry to land"); }
    catch (e) { out.s9.timedOut = true; }
    out.s9.after = snap();
    out.s9.found = true;
  } catch (e) { out.s9 = { error: String((e && e.message) || e) }; }

  try { out.s8 = await stage(8); }
  catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #schedules probe. Twelve stages behind ONE boot, each with its own
 * try/catch writing its own field, because a stage that throws must not take
 * the others' verdicts down with it.
 *
 * Stage ORDER is load-bearing and is not the same thing as the stage NUMBERS
 * (those are just stub selectors, server-side and sticky):
 *   - s8 (401) runs LAST: api() clears the token and raises the login gate on
 *     a 401, which stops refresh() for good. Anything after it would be
 *     judging a page that no longer polls.
 *   - s6b (a healthy empty list) runs immediately before s7/s8 so the section
 *     is in a NON-error state before the stages that cannot clean up after
 *     themselves.
 *   - the backoff reading (jobsFailStreak) is taken BEFORE s7, which is the
 *     only stage that fails /api/jobs and therefore the only one that moves
 *     it. Read it after and it says nothing.
 *
 * No backtick and no dollar-brace anywhere in here: this whole file is a
 * template literal, and either one would end it early and report the syntax
 * error somewhere else entirely.
 */
export const SCHEDULES_PROBE = `
(async () => {
  const out = { timeline: [] };
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  // What the section is showing, as one word. "empty" is the state this whole
  // round exists to keep out of a failure.
  const kindOf = (root) => {
    if (!root) return "gone";
    if (root.querySelector("#schedules-error")) return "bar";
    if (root.querySelector("table")) return "table";
    if (root.querySelector("[data-loading]")) return "loading";
    if (root.textContent.indexOf("暂无定时扫描") >= 0) return "empty";
    return "other";
  };

  // Installed before the first render lands: the page's inline script ends on
  // init(), which is async and parks on await api("/api/auth/me"), so this
  // script runs while #schedules still holds its static loading div. The
  // section element itself is never replaced (only its innerHTML), so one
  // observer on it sees every repaint.
  const root0 = document.querySelector("#schedules");
  out.timeline.push(kindOf(root0));
  if (root0) {
    new MutationObserver(() => {
      const k = kindOf(document.querySelector("#schedules"));
      if (out.timeline[out.timeline.length - 1] !== k) out.timeline.push(k);
    }).observe(root0, { childList: true, subtree: true, characterData: true });
  }

  const snap = () => {
    const root = document.querySelector("#schedules");
    const bar = root.querySelector("#schedules-error");
    const txt = root.querySelector("#schedules-error-text");
    const btn = root.querySelector("#schedules-error-retry");
    return {
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!btn,
      // Marks this probe wrote onto the live nodes. They are how "the bar was
      // not rebuilt" is judged: the rendered bytes are identical either way,
      // so a DOM snapshot comparison would be green for both.
      retryMark: btn ? (btn.dataset.probeMark || null) : null,
      barMark: bar ? (bar.dataset.probeMark || null) : null,
      empty: root.textContent.indexOf("暂无定时扫描") >= 0,
      table: !!root.querySelector("table"),
      loading: !!root.querySelector("[data-loading]"),
      probeEls: root.querySelectorAll("[data-probe]").length,
      // OUTSIDE the section: the sub-head and its + button are not fed by
      // /api/schedules and must come through a failure untouched.
      headAlive: !!document.getElementById("open-schedule-modal"),
      jobsBar: !!document.querySelector("#jobs-error"),
      activeId: document.activeElement ? document.activeElement.id : null,
      // The backoff belongs to loadJobs alone; a failing #schedules must not
      // move it.
      failStreak: jobsFailStreak,
      skipUntil: jobsSkipUntil,
      stageSeen: null,
      // Scoped to #schedules, never document.body: the dump carries the
      // page's own inline script source, so a whole-page search always hits.
      html: root.innerHTML,
      found: true,
    };
  };

  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    await loadSchedules();
    const s = snap();
    s.stageSeen = n;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  // ---- s1: the main corpus. 503 is the only failure GET /api/schedules
  // produces naturally (rest-api.ts:1714, "schedule store not available").
  try { out.s1 = await stage(1); }
  catch (e) { out.s1 = { error: String((e && e.message) || e) }; }

  // ---- s2: the SAME failure twice more. Node identity plus a mark put on
  // the node itself, because the bar's bytes do not change between a rewrite
  // and a rebuild.
  try {
    const btn1 = document.getElementById("schedules-error-retry");
    btn1.dataset.probeMark = "m1";
    btn1.focus();
    const focusedFirst = document.activeElement === btn1;
    await stage(2);
    const s2 = await stage(2);
    const btn2 = document.getElementById("schedules-error-retry");
    out.s2 = Object.assign({}, s2, {
      sameNode: btn2 === btn1,
      focusedFirst: focusedFirst,
      found: true,
    });
  } catch (e) { out.s2 = { error: String((e && e.message) || e) }; }

  // ---- s2b: focus is somewhere else when the next failure lands. The bar
  // must not reach out and take it.
  try {
    const other = document.getElementById("open-schedule-modal");
    other.focus();
    const focusedOther = document.activeElement === other;
    const s = await stage(2);
    out.s2b = Object.assign({}, s, { focusedOther: focusedOther, found: true });
  } catch (e) { out.s2b = { error: String((e && e.message) || e) }; }

  // ---- s3: a 4xx carries the server's own wording. It has to reach the
  // screen as TEXT.
  try { out.s3 = await stage(3); }
  catch (e) { out.s3 = { error: String((e && e.message) || e) }; }

  // ---- s4: a 4xx with no detail at all, which is the shape httpErrorMessage
  // falls back on.
  try { out.s4 = await stage(4); }
  catch (e) { out.s4 = { error: String((e && e.message) || e) }; }

  // ---- s5: 200, body is not JSON (a proxy, a WAF, a captive portal).
  try { out.s5 = await stage(5); }
  catch (e) { out.s5 = { error: String((e && e.message) || e) }; }

  // ---- s5b: the network itself fails. The stub server cannot produce this
  // (its route functions return a response; they cannot drop a connection,
  // and an unrouted path lands in state.unmatched, which every case asserts
  // is empty), so window.fetch is replaced for this one stage, narrowed to
  // /api/schedules, and restored in a finally.
  try {
    const real = window.fetch;
    window.fetch = (u, o) => (String(u).indexOf("/api/schedules") >= 0
      ? Promise.reject(new TypeError("Failed to fetch"))
      : real(u, o));
    try { await loadSchedules(); } finally { window.fetch = real; }
    out.s5b = Object.assign({}, snap(), { found: true });
  } catch (e) { out.s5b = { error: String((e && e.message) || e) }; }

  // ---- s6: it comes back. The bar is replaced, not stacked under.
  try { out.s6 = await stage(6); }
  catch (e) { out.s6 = { error: String((e && e.message) || e) }; }

  // ---- s6b: a healthy EMPTY list. The linchpin negative control: "暂无定时
  // 扫描" is correct here and must still be said.
  try { out.s6b = await stage(9); }
  catch (e) { out.s6b = { error: String((e && e.message) || e) }; }

  // ---- s7: both sections down at once. First time two bars share a page.
  try {
    await fetch("/__probe/stage?s=7");
    await loadSchedules();
    await loadJobs();
    const s = snap();
    const sb = document.getElementById("schedules-error");
    const jb = document.getElementById("jobs-error");
    const sr = document.getElementById("schedules-error-retry");
    const jr = document.getElementById("jobs-error-retry");
    if (sb) sb.dataset.probeMark = "s7bar";
    out.s7 = Object.assign({}, s, {
      bothBars: !!sb && !!jb,
      // The documented hazard: two bars sharing ids would make
      // getElementById hand back whichever rendered first, binding one
      // section's retry button to the other's loader.
      idUnique: document.querySelectorAll("#schedules-error-retry").length === 1
        && document.querySelectorAll("#jobs-error-retry").length === 1,
      schedRetryInSched: !!sr && document.querySelector("#schedules").contains(sr),
      jobsRetryInJobs: !!jr && document.querySelector("#jobs").contains(jr),
      crossed: !!sr && !!jr && sr === jr,
      found: true,
    });
  } catch (e) { out.s7 = { error: String((e && e.message) || e) }; }

  // ---- s8: 401, and it runs LAST. loadSchedules returns before touching
  // #schedules, so what is read here is whatever s7 left — which is why the
  // judgement is "this tick did not repaint it" (same node, same wording),
  // not "there is no bar".
  try { out.s8 = await stage(8); }
  catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The retry button, PRESSED.
 *
 * How the click is told apart from the page's own 5s poll: NOT by a short
 * virtual-time budget. That was tried and does not hold — Chrome runs the
 * page in real time once the virtual budget is spent and before --dump-dom
 * fires, and an extra refresh() tick was observed inside a 4500 budget. A
 * server-side request count is therefore a race, not a judgement.
 *
 * What does hold: api() calls fetch() synchronously, and loadSchedules calls
 * api() synchronously, so the click's request is issued INSIDE click()
 * itself. Counting on the page's own fetch and reading the counter either
 * side of click() with no await in between leaves no suspension point for a
 * timer to slip through. The delta is caused by the click or by nothing.
 */
export const SCHEDULES_RETRY_PROBE = `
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

  // Count the page's own requests for /api/schedules. Installed before
  // anything is clicked; "/__probe/stage" does not contain that path, so the
  // stage flip is not counted.
  let schedFetches = 0;
  const realFetch = window.fetch;
  window.fetch = (u, o) => {
    if (String(u).indexOf("/api/schedules") >= 0) schedFetches += 1;
    return realFetch(u, o);
  };

  try {
    await until(() => document.getElementById("schedules-error"), 4000, "the error bar");
    const btn = document.getElementById("schedules-error-retry");
    out.hadButton = !!btn;
    out.before = {
      bar: !!document.getElementById("schedules-error"),
      table: !!document.querySelector("#schedules table"),
    };
    await fetch("/__probe/stage?s=6");
    // The three lines below run as ONE synchronous block: no await, so no
    // timer and no poll can run between the two readings.
    const n0 = schedFetches;
    if (btn) btn.click();
    out.clickIssued = schedFetches - n0;
    // Bounded, and it must NOT throw: with the onclick removed (the negative
    // control) this has to report a clean "it stayed broken", not an
    // exception that reads like the stage never ran.
    try { await until(() => !document.getElementById("schedules-error"), 2000, "recovery"); }
    catch (e) { out.timedOut = true; }
    out.after = {
      bar: !!document.getElementById("schedules-error"),
      table: !!document.querySelector("#schedules table"),
    };
    out.found = true;
  } catch (e) { out.error = String((e && e.message) || e); }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #rulesets probe: the 项目必选规则 section's failure state.
 *
 * Eight stages behind ONE boot, each with its own try/catch writing its own
 * field, because a stage that throws must not take the others' verdicts down
 * with it.
 *
 * Stage ORDER is load-bearing:
 *   - s8 (401) runs LAST. api() clears the token and raises the login gate on
 *     a 401, and renderRulesets returns without rewriting #rulesets at all —
 *     so what the PREVIOUS stage left is what that case reads. The stage just
 *     before it therefore has to leave the section in a NON-error state, and
 *     the retry pair does: it ends on stage 7's healthy render.
 *   - s6/s7 are the retry pair: the bar goes up on 503, the stub is flipped to
 *     a healthy body, and only the click can turn one into the other. Nothing
 *     polls #rulesets — renderRulesets runs on showView("rulesets"), on a
 *     delete, a fork and a demote, never on a timer — so the DOM outcome
 *     really is caused by the click.
 *
 * Stage numbers are set out loud with /__probe/stage?s=N, never by counting
 * requests on the server side.
 *
 * Everything is scoped to #rulesets, never document.body: the dump carries the
 * page's own inline script source, so a whole-page search always hits.
 *
 * No backtick and no dollar-brace anywhere in here: this whole file is a
 * template literal, and either one would end it early and report the syntax
 * error somewhere else entirely.
 */
export const RULESETS_PROBE = `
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

  // Count the calls the page makes to the endpoint under judgement, so the
  // retry case can say "it really asked again" rather than inferring it from
  // what happens to be on screen afterwards.
  let prCalls = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = typeof input === "string" ? input : (input && input.url) || "";
    if (String(u).indexOf("/api/project-rules") >= 0) prCalls++;
    return realFetch(input, init);
  };

  const snap = () => {
    const root = document.querySelector("#rulesets");
    const bar = root.querySelector("#project-rules-error");
    const txt = root.querySelector("#project-rules-error-text");
    return {
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!root.querySelector("#project-rules-error-retry"),
      // The positive falsehood this round exists to take out.
      emptyLie: root.textContent.indexOf("还没有项目必选规则") >= 0,
      h3: Array.prototype.map.call(root.querySelectorAll("h3"), (e) => e.textContent),
      // The institution paragraph, which stays up in the failure state.
      intro: root.textContent.indexOf("管理员从个人规则中") >= 0,
      // The invented count, which does not.
      tally: root.textContent.indexOf("个项目") >= 0,
      demote: root.querySelectorAll("[data-demote-project]").length,
      // The install card: its own request, its own fallback, and it has to go
      // on rendering while project-rules is down.
      card: root.querySelectorAll(".inst pre[data-copy]").length > 0,
      mine: root.textContent.indexOf("FAKERS-MINE") >= 0,
      pub: root.textContent.indexOf("FAKERS-PUB") >= 0,
      pr: root.textContent.indexOf("PRFAKE-TITLE") >= 0,
      probeEls: root.querySelectorAll("[data-probe]").length,
      html: root.innerHTML,
      found: true,
    };
  };

  // A render that THROWS is recorded as a field, not raised: a mutated page
  // can paint the DOM and then die on the next line (dropping the bar leaves
  // the wording write with nothing to write into), and the negative control
  // has to be able to read what was painted. Every healthy stage asserts
  // renderThrew is absent, so this does not quietly accept a broken render.
  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderRulesets(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  for (const n of [1, 2, 3, 4, 5]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the retry pair. The wait is bounded and does NOT throw: with the
  // onclick binding deleted (the negative control) this still has to produce a
  // clean snapshot of "it stayed broken", not a stage reported as an
  // exception.
  try {
    const before = await stage(6);
    const btn = document.getElementById("project-rules-error-retry");
    out.s6 = { before: before, hadButton: !!btn };
    await fetch("/__probe/stage?s=7");
    const callsBefore = prCalls;
    if (btn) btn.click();
    try {
      await until(() => !document.getElementById("project-rules-error"), 2000, "the retry to land");
    } catch (e) { out.s6.timedOut = true; }
    out.s6.after = snap();
    out.s6.calls = prCalls - callsBefore;
    out.s6.found = true;
  } catch (e) { out.s6 = { error: String((e && e.message) || e) }; }

  try { out.s8 = await stage(8); }
  catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #rulesets SECTION probe. bl_9e610ae3-478.
 *
 * A second probe rather than an extension of RULESETS_PROBE, for the reason
 * USAGE_SECTIONS_PROBE was a second probe too: that snapshot's every field is
 * hard-wired to `project-rules-*` and cannot answer "which of three bars, under
 * which heading", and widening it would move the ground under the eleven cases
 * that already read its run.
 *
 * Two things in here are not stylistic and must not be simplified away.
 *
 * (1) `sectionOf` SLICES the section before it looks for anything. #rulesets'
 *     top-level children are a flat run of h3 / p / table / div, and a section
 *     is its h3 plus every sibling up to the next top-level h3. A whole-page
 *     substring search cannot work here: ?scope=all answers with FAKERS-MINE
 *     and FAKERS-PUB in it, so renderAdminRulesets paints both names a second
 *     time, and "FAKERS-MINE is not on the page while 我的规则集 is down" is
 *     false for an admin whether the code is right or wrong (t_9fcf608c).
 * (2) `allTally` is a REGEX on that one heading's own text, not a search for
 *     「个规则集」. Those three characters also occur in 每个规则集含「通用规则
 *     (始终生效)」…, a fixed paragraph that is present in every state, so the
 *     naive check is true always and green always.
 *
 * Stage numbers are set out loud with /__probe/stage?s=N, never by counting
 * requests on the server side (r_a8a24674).
 *
 * No backtick and no dollar-brace anywhere in here: this whole file is a
 * template literal, and either one would end it early and report the syntax
 * error somewhere else entirely (t_79bb71ba).
 */
export const RULESETS_SECTIONS_PROBE = `
(async () => {
  const out = {};
  const until = async (pred, ms) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  // One section = its h3, plus every top-level sibling up to the next h3.
  const sectionOf = (head) => {
    const root = document.querySelector("#rulesets");
    const kids = Array.prototype.slice.call(root.children);
    let i = -1;
    for (let k = 0; k < kids.length; k++) {
      const el = kids[k];
      if (el.tagName === "H3" && el.textContent.indexOf(head) === 0) { i = k; break; }
    }
    if (i < 0) return { head: false, bars: [], text: "", headText: null, introText: null, tables: 0, probeEls: 0 };
    const els = [kids[i]];
    for (let k = i + 1; k < kids.length && kids[k].tagName !== "H3"; k++) els.push(kids[k]);
    let text = "";
    const bars = [];
    let tables = 0;
    let probeEls = 0;
    els.forEach(function (e) {
      text += e.textContent;
      if (e.id && e.id.indexOf("-error") === e.id.length - 6) bars.push(e.id);
      Array.prototype.forEach.call(e.querySelectorAll("[id$='-error']"), function (b) {
        bars.push(b.id);
      });
      if (e.tagName === "TABLE" || e.querySelector("table")) tables++;
      probeEls += e.querySelectorAll("[data-probe]").length;
    });
    // 这一节的说明段 = 这一片里第一个 <p>。三态都取得到:失败态是
    // [h3, p(intro), div#...-error],真空态是 [h3, p(intro), p(空态句)],成功态是
    // [h3, p(intro), input, div]。单独取出来,是因为「说明段里不许出现肯定句」
    // 这条只管说明段:整节的 text 在真空态里本来就含那句空态句,对整节下词表
    // 断言必然误报。
    let introEl = null;
    for (let k = 0; k < els.length; k++) {
      if (els[k].tagName === "P") { introEl = els[k]; break; }
    }
    const txtEl = bars.length ? document.getElementById(bars[0] + "-text") : null;
    return {
      head: true,
      headText: kids[i].textContent,
      text: text,
      introText: introEl ? introEl.textContent : null,
      bars: bars,
      barText: txtEl ? txtEl.textContent : null,
      retry: bars.length ? !!document.getElementById(bars[0] + "-retry") : false,
      tables: tables,
      probeEls: probeEls
    };
  };

  const snap = () => {
    const root = document.querySelector("#rulesets");
    const m = sectionOf("我的规则集");
    const p = sectionOf("社区规则集");
    const a = sectionOf("全部用户规则集");
    const adminList = document.getElementById("rs-admin-list");
    return {
      found: true,
      mine: m, pub: p, all: a,
      // The three positive sentences a failure must never print. Each is
      // looked for inside ITS OWN slice, never across the whole section.
      mineLie: m.head ? m.text.indexOf("还没有规则集") >= 0 : false,
      pubLie: p.head ? p.text.indexOf("社区暂无公开规则集") >= 0 : false,
      // \\d, not \d: this whole file is a template literal and an unknown
      // escape in one collapses to the bare letter, which would quietly turn
      // the pattern into /· d+ 个规则集/ and read false in every state.
      allTally: a.head ? /· \\d+ 个规则集/.test(a.headText) : false,
      // Whether the admin section has REAL data: not by name (both names also
      // appear in 我的 / 社区), but by whether renderAdminRulesets wrote
      // anything into the list at all.
      adminFilter: !!document.getElementById("rs-admin-filter"),
      adminList: !!adminList,
      adminListFilled: !!adminList && adminList.children.length > 0,
      // Every bar under #rulesets, to catch a section painting one too many.
      totalBars: root.querySelectorAll("[id$='-error']").length,
      barIds: Array.prototype.map.call(
        root.querySelectorAll("[id$='-error']"), function (e) { return e.id; }),
      // The neighbours this round does not touch.
      card: root.querySelectorAll(".inst pre[data-copy]").length > 0,
      prBar: !!document.getElementById("project-rules-error"),
      prData: root.textContent.indexOf("PRFAKE-TITLE") >= 0,
      probeEls: root.querySelectorAll("[data-probe]").length,
      html: root.innerHTML
    };
  };

  // A throwing render is recorded as a field, not raised: a mutated page can
  // paint and then die on the next line, and the negative controls have to be
  // able to read what was painted.
  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderRulesets(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try { out.booted = await until(() => me !== null, 8000); }
  catch (e) { out.boot = String((e && e.message) || e); }

  // Stage 1 first, and it is not decoration: every "exactly N bars" reading
  // below is only meaningful against a run that started with none.
  for (const n of [1, 11, 12, 13, 14, 15, 16, 19, 20]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the retry trio. Each round starts over from stage 17 (all three bars
  // up), flips the stub healthy, and presses ONE button. Three rounds rather
  // than three clicks in one: a click re-runs the WHOLE renderRulesets and
  // clears all three bars, so a single round can only ever prove that one
  // button is wired.
  for (const kind of ["rulesets-mine", "rulesets-public", "rulesets-all"]) {
    const o = { found: true };
    try {
      o.before = await stage(17);
      const btn = document.getElementById(kind + "-error-retry");
      o.hadButton = !!btn;
      await fetch("/__probe/stage?s=18");
      if (btn) btn.click();
      // Bounded and NON-throwing: with the binding deleted this still has to
      // produce a clean "nothing moved" snapshot rather than an exception.
      const ok = await until(() => !document.getElementById(kind + "-error"), 2000);
      if (!ok) o.timedOut = true;
      o.after = snap();
    } catch (e) { o.error = String((e && e.message) || e); }
    out["retry_" + kind] = o;
  }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * One 401, on ONE of the three /api/rulesets scopes, per run.
 *
 * It cannot be folded into RULESETS_SECTIONS_PROBE: api() clears the token and
 * nulls `me` on a 401, so the local `admin` is false from then on and no stage
 * after it could issue the ?scope=all request at all. Putting the token and
 * `me` back from in here is not an option either — that is the test reaching
 * around the code under judgement to arrange the state it then judges
 * (r_7b2f33ca). So: three cheap runs, one failing stage each, selected by
 * `failStage` in the probe config.
 *
 * Stage 1 is read first and asserted healthy, so that "no bar" on the failing
 * stage means "this stage painted none" rather than "a previous bar is still
 * up" — on a 401 renderRulesets returns without rewriting #rulesets at all,
 * which is also why `mine` below is still expected to be TRUE afterwards.
 *
 * Which requests were and were not issued is counted by the FIXTURE's `seen`
 * log, not in here: from inside the page a request that was never made and a
 * request answered by a shorter route prefix look identical.
 *
 * No backtick and no dollar-brace anywhere in here (t_79bb71ba).
 */
export const RULESETS_401_PROBE = `
(async () => {
  const out = {};
  const cfg = window.__RP_PROBE_CFG__ || {};
  const until = async (pred, ms) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  const snap = () => {
    const root = document.querySelector("#rulesets");
    const t = root.textContent;
    return {
      found: true,
      totalBars: root.querySelectorAll("[id$='-error']").length,
      mine: t.indexOf("FAKERS-MINE") >= 0,
      pub: t.indexOf("FAKERS-PUB") >= 0,
      pr: t.indexOf("PRFAKE-TITLE") >= 0,
      mineLie: t.indexOf("还没有规则集") >= 0,
      pubLie: t.indexOf("社区暂无公开规则集") >= 0
    };
  };

  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderRulesets(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try { out.booted = await until(() => me !== null, 8000); }
  catch (e) { out.boot = String((e && e.message) || e); }

  try { out.healthy = await stage(1); }
  catch (e) { out.healthy = { error: String((e && e.message) || e) }; }

  try { out.failed = await stage(cfg.failStage); }
  catch (e) { out.failed = { error: String((e && e.message) || e) }; }

  out.failStage = cfg.failStage;

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #users probe. Nine stages behind ONE boot, all of them driving the real
 * `renderUsers` and reading #users back.
 *
 * Modelled on RULESETS_PROBE: #users is view-switch driven, not polled, so the
 * same shape applies — the stub is flipped out loud with /__probe/stage?s=N,
 * never by counting requests on the server side (r_a8a24674).
 *
 * Stage order, and why it is this order:
 *   - s1..s5 are independent renders: healthy, genuinely empty, 500, 403 with
 *     an injection payload, and a 2xx that is not JSON.
 *   - s6/s7 are the retry pair: the bar goes up on 503, the stub is flipped to
 *     a healthy body, and only the CLICK can turn one into the other. Nothing
 *     polls #users — renderUsers runs on showView("users") and on the
 *     re-render after a failed role change, never on a timer — so the DOM
 *     outcome really is caused by the click.
 *   - s8 is the known pile-up: a role PATCH fails, build.mjs alerts and
 *     re-renders, and that re-render's GET fails too. Both the alert and the
 *     bar are expected; this stage FIXES that as the current behaviour, it
 *     does not improve it (the alert is bl_57e2793e-dbb, out of scope).
 *   - s7 is then replayed to put the section back into a NON-error state
 *     before s9. This matters: on a 401 renderUsers returns without rewriting
 *     #users at all, so what s9 reads is whatever the stage before it left.
 *     Going into s9 straight from s8's error bar would make "no bar under the
 *     login gate" unreadable — the bar on screen would be s8's, not s9's.
 *   - s9 (401) runs LAST, because api() clears the token and raises the login
 *     gate, and every request after it goes out unauthenticated.
 *
 * The unhandledrejection listener is not decoration: build.mjs's role-change
 * catch calls renderUsers() WITHOUT awaiting it, so on that one path a
 * throwing render is a genuinely unhandled rejection that `stage()`'s own
 * try/catch cannot see. Everywhere else a throwing render is recorded as
 * `renderThrew` (t_150e331b).
 *
 * Everything is scoped to #users, never document.body: the dump carries the
 * page's own inline script source. Where the whole body does have to be read
 * (the canary check, which has to catch content painted into the WRONG
 * container) the text is walked with script/style nodes skipped — the probe
 * config itself travels through a script tag and carries the canaries.
 *
 * No backtick and no dollar-brace anywhere in here: this whole file is a
 * template literal, and either one would end it early and report the syntax
 * error somewhere else entirely.
 */
export const USERS_PROBE = `
(async () => {
  const out = {};
  const cfg = window.__RP_PROBE_CFG__ || {};
  const canaries = cfg.canaries || [];
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  // The role-change path alerts. Count it instead of letting the browser
  // decide what to do with a modal in headless mode.
  out.alerts = 0;
  window.alert = () => { out.alerts++; };

  // A render that is never awaited can reject with nobody listening. Collect
  // those; every healthy case asserts the list is empty.
  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  // Count the calls the page makes to the endpoint under judgement, so the
  // retry case can say "it really asked again" and the viewer case can say
  // "it never asked at all". The role PATCH shares the prefix and is excluded:
  // it is a different request with a different meaning.
  let userCalls = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = String(typeof input === "string" ? input : (input && input.url) || "");
    if (u.indexOf("/api/users") >= 0 && u.indexOf("/role") < 0) userCalls++;
    return realFetch(input, init);
  };

  // Body text with script and style contents skipped. document.body.textContent
  // would include the page's inline script AND the probe config, and the config
  // is where the canaries come from — a plain substring search over the body
  // would report a leak on every run.
  const visibleText = () => {
    let t = "";
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const p = n.parentElement;
      if (!p) continue;
      if (p.tagName === "SCRIPT" || p.tagName === "STYLE" || p.id === "rp-probe") continue;
      t += n.nodeValue;
    }
    return t;
  };
  const hasCanary = (text) => {
    for (let i = 0; i < canaries.length; i++) {
      if (String(text).indexOf(canaries[i]) >= 0) return true;
    }
    return false;
  };

  const snap = () => {
    const root = document.querySelector("#users");
    const bar = root.querySelector("#users-error");
    const txt = root.querySelector("#users-error-text");
    let note = null;
    const ps = root.querySelectorAll("p");
    for (let i = 0; i < ps.length; i++) {
      if (ps[i].textContent.indexOf("角色由身份提供方") >= 0) { note = ps[i]; break; }
    }
    let noteFirst = null;
    if (note && bar) {
      noteFirst = !!(note.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    return {
      // "is there a TABLE element", not "are there zero rows": a header-only
      // table is exactly the lie this round takes out, and it has zero rows.
      table: !!root.querySelector("table"),
      rows: root.querySelectorAll("tbody tr").length,
      selects: root.querySelectorAll("[data-role-for]").length,
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!root.querySelector("#users-error-retry"),
      note: !!note,
      // textContent, not innerHTML: the two tiers of the first sentence are
      // plain literals and the judgement is about which one got rendered, not
      // about markup. note stays as the boolean the existing cases read.
      noteText: note ? note.textContent : null,
      noteFirst: noteFirst,
      adminOnly: root.textContent.indexOf("仅管理员可见") >= 0,
      userA: root.textContent.indexOf("USERFAKE-A") >= 0,
      placeholderMail: root.textContent.indexOf("users.noreply.local") >= 0,
      probeEls: root.querySelectorAll("[data-probe]").length,
      canaryIn: hasCanary(root.textContent),
      bodyCanary: hasCanary(visibleText()),
      calls: userCalls,
      html: root.innerHTML,
      found: true,
    };
  };

  // A render that THROWS is recorded as a field, not raised: a mutated page
  // can paint the DOM and then die on the next line, and the negative control
  // has to be able to read what was painted. Every healthy stage asserts
  // renderThrew is absent, so this does not quietly accept a broken render.
  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderUsers(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  for (const n of [1, 2, 3, 4, 5]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the retry pair. The wait is bounded and does NOT throw: with the
  // onclick binding deleted (a negative control) this still has to produce a
  // clean snapshot of "it stayed broken", not a stage reported as an exception.
  try {
    const before = await stage(6);
    const btn = document.getElementById("users-error-retry");
    out.s6 = { before: before, hadButton: !!btn };
    await fetch("/__probe/stage?s=7");
    const callsBefore = userCalls;
    if (btn) btn.click();
    try {
      await until(() => !document.getElementById("users-error"), 2000, "the retry to land");
    } catch (e) { out.s6.timedOut = true; }
    out.s6.after = snap();
    out.s6.calls = userCalls - callsBefore;
    out.s6.found = true;
  } catch (e) { out.s6 = { error: String((e && e.message) || e) }; }

  // ---- the known pile-up: the role PATCH fails, build.mjs alerts and
  // re-renders, and the re-render's GET fails too. Its renderUsers() is not
  // awaited, so the bar is waited for rather than assumed.
  try {
    const sel = document.querySelector("#users [data-role-for]");
    out.s8 = { hadSelect: !!sel, alertsBefore: out.alerts };
    await fetch("/__probe/stage?s=8");
    if (sel) {
      sel.value = "member";
      await sel.onchange();
      try {
        await until(() => document.getElementById("users-error"), 2000, "the pile-up bar");
      } catch (e) { out.s8.timedOut = true; }
    }
    const after = snap();
    for (const k in after) out.s8[k] = after[k];
    out.s8.alertsAfter = out.alerts;
    out.s8.found = true;
  } catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  // Put the section back into a NON-error state before the 401 stage: on 401
  // renderUsers returns without rewriting #users, so s9 reads whatever is left
  // here. Replaying the healthy stage is what makes "no bar" in s9 mean "s9
  // painted none" rather than "s8's bar is still up".
  try { out.s7again = await stage(7); }
  catch (e) { out.s7again = { error: String((e && e.message) || e) }; }

  try { out.s9 = await stage(9); }
  catch (e) { out.s9 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * #usage, the /api/usage token tables. Drives renderUsage through the stage
 * table in `test/usage-fixture.mjs` and reads #usage back after each one.
 *
 * Two things it deliberately does NOT copy from USERS_PROBE: there is no
 * alert path on this section, and the per-endpoint request counting that
 * answers "which of the four did it ask for" lives on the node side (the
 * fixture's `seen` array) — from in here, a request the page never made and a
 * request answered by a shorter route prefix look exactly alike.
 */
export const USAGE_PROBE = `
(async () => {
  const out = {};
  const cfg = window.__RP_PROBE_CFG__ || {};
  const canaries = cfg.canaries || [];
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  // A render that is never awaited can reject with nobody listening — the
  // retry button's onclick calls renderUsage() without awaiting it. Collect
  // those; every healthy case asserts the list is empty.
  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  // Count calls to the ROOT usage endpoint only, so the retry case can say
  // "the click really went back to the server". The "?" is what keeps the
  // three sub-endpoints out of the count: the page always builds a query
  // (q = "?range=" + usageRange), so the root request is always /api/usage?…
  let usageCalls = 0;
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = String(typeof input === "string" ? input : (input && input.url) || "");
    if (u.indexOf("/api/usage?") >= 0) usageCalls++;
    return realFetch(input, init);
  };

  // Body text with script and style contents skipped. document.body.textContent
  // would include the page's inline script AND the probe config, and the config
  // is where the canaries come from — a plain substring search over the body
  // would report a leak on every run.
  const visibleText = () => {
    let t = "";
    const w = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      const p = n.parentElement;
      if (!p) continue;
      if (p.tagName === "SCRIPT" || p.tagName === "STYLE" || p.id === "rp-probe") continue;
      t += n.nodeValue;
    }
    return t;
  };
  const hasCanary = (text) => {
    for (let i = 0; i < canaries.length; i++) {
      if (String(text).indexOf(canaries[i]) >= 0) return true;
    }
    return false;
  };

  const snap = () => {
    const root = document.querySelector("#usage");
    const bar = root.querySelector("#usage-tokens-error");
    const txt = root.querySelector("#usage-tokens-error-text");
    // The big heading is found by its TEXT, not by nth-child: how many
    // headings precede it changes with the admin flag and with empty states.
    let bigH3 = null;
    const hs = root.querySelectorAll("h3");
    for (let i = 0; i < hs.length; i++) {
      if (hs[i].textContent.indexOf("服务端任务 Token 消耗") >= 0) { bigH3 = hs[i]; break; }
    }
    let bigH3First = null;
    if (bigH3 && bar) {
      bigH3First = !!(bigH3.compareDocumentPosition(bar) & Node.DOCUMENT_POSITION_FOLLOWING);
    }
    const t = root.textContent;
    return {
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!root.querySelector("#usage-tokens-error-retry"),
      bigH3: !!bigH3,
      bigH3First: bigH3First,
      // The sentence this round exists to remove, counted rather than tested
      // for presence: it is printed once per empty table, so a genuinely
      // empty load must show exactly two.
      zeroTokens: t.split("合计 0 tokens").length - 1,
      noUsageData: t.indexOf("暂无用量数据") >= 0,
      subSched: t.indexOf("定时扫描 (schedules)") >= 0,
      subTask: t.indexOf("临时任务 (tasks)") >= 0,
      // The other three sections. LIVE and EMPTY are read separately: both
      // shapes print the heading, so "the heading is there" proves nothing.
      skillLive: t.indexOf("USAGEFAKE-审") >= 0,
      skillEmpty: t.indexOf("暂无 skill 评审记录") >= 0,
      projLive: t.indexOf("USAGEFAKE-proj") >= 0,
      projEmpty: t.indexOf("暂无项目数据") >= 0,
      runsLive: t.indexOf("USAGEFAKE-运行人") >= 0,
      runsEmpty: t.indexOf("暂无运行") >= 0,
      // The two token tables, by a value only their rows carry: "is there a
      // table" cannot work here, the other three sections have tables too.
      schedTable: t.indexOf("USAGEFAKE-夜扫") >= 0,
      taskTable: t.indexOf("USAGEFAKE-临时") >= 0,
      probeEls: root.querySelectorAll("[data-probe]").length,
      canaryIn: hasCanary(root.textContent),
      canaryInHtml: hasCanary(root.innerHTML),
      bodyCanary: hasCanary(visibleText()),
      secretRaw: root.innerHTML.indexOf("ghp_SECRET") >= 0,
      masked: root.textContent.indexOf("//***@") >= 0,
      calls: usageCalls,
      html: root.innerHTML,
      found: true,
    };
  };

  // A render that THROWS is recorded as a field, not raised: a mutated page
  // can paint the DOM and then die on the next line, and the negative control
  // has to be able to read what was painted. Every healthy stage asserts
  // renderThrew is absent, so this does not quietly accept a broken render.
  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderUsage(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  for (const n of [1, 2, 3, 4, 5]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the dropped connection. The stub server cannot produce one (its route
  // functions always return a response), so window.fetch is replaced for this
  // ONE stage and restored in a finally. Narrowed with the "?" ON PURPOSE:
  // "/api/usage" alone would match /api/usage/skill as well and take the other
  // three sections down with it, and then this stage could not show that they
  // are unaffected. What is being staged is the TRANSPORT, not the page's own
  // state — api() -> fetch -> catch -> jobsErrorText is walked in full.
  try {
    const real = window.fetch;
    window.fetch = (u, o) => (String(u).indexOf("/api/usage?") >= 0
      ? Promise.reject(new TypeError("Failed to fetch"))
      : real(u, o));
    let threw;
    try { await renderUsage(); }
    catch (e) { threw = String((e && e.message) || e); }
    finally { window.fetch = real; }
    out.s5b = snap();
    if (threw !== undefined) out.s5b.renderThrew = threw;
  } catch (e) { out.s5b = { error: String((e && e.message) || e) }; }

  for (const n of [6, 7]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the retry pair. The wait is bounded and does NOT throw: with the
  // onclick binding deleted (a negative control) this still has to produce a
  // clean snapshot of "it stayed broken", not a stage reported as an exception.
  try {
    const before = await stage(8);
    const btn = document.getElementById("usage-tokens-error-retry");
    out.s8 = { before: before, hadButton: !!btn };
    await fetch("/__probe/stage?s=9");
    const callsBefore = usageCalls;
    if (btn) btn.click();
    try {
      await until(() => !document.getElementById("usage-tokens-error"), 2000, "the retry to land");
    } catch (e) { out.s8.timedOut = true; }
    out.s8.after = snap();
    out.s8.calls = usageCalls - callsBefore;
    out.s8.found = true;
  } catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  // Put the section back into a NON-error state before the 401 stage: on 401
  // renderUsage returns without rewriting #usage, so s10 reads whatever is
  // left here. Replaying the healthy stage is what makes "no bar" in s10 mean
  // "s10 painted none" rather than "s8's bar is still up".
  try { out.s9again = await stage(9); }
  catch (e) { out.s9again = { error: String((e && e.message) || e) }; }

  try { out.s10 = await stage(10); }
  catch (e) { out.s10 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * #usage again, but for the OTHER three loads: /api/usage/skill and the two
 * admin-only breakdowns. Drives stages 11..16 of `test/usage-fixture.mjs` and
 * reads all FOUR bars back after each one.
 *
 * Three things it does differently from USAGE_PROBE, each for a reason:
 *
 *  - the snapshot is parameterised by kind instead of hard-coding
 *    #usage-tokens-*. With four bars on one page, "a bar exists" is no longer
 *    the question; "which bar, under which heading, with which wording" is.
 *  - requests are counted PER PATHNAME. USAGE_PROBE counts "/api/usage?" only,
 *    and that cannot judge these retries at all: every retry re-runs the whole
 *    renderUsage, so the root request goes out again whether the click reached
 *    the right section or not. The count that discriminates is the one on the
 *    sub endpoint the clicked bar belongs to.
 *  - on the all-failed stage the bars do NOT disappear after a retry, so
 *    "wait for the bar to go" cannot be the settling signal the way it is in
 *    USAGE_PROBE's s8. The per-path counter is.
 *
 * Which requests were ISSUED is still judged on the node side (the fixture's
 * `seen` array): from in here, a request that was never made and a request
 * answered by a shorter route prefix look identical.
 */
export const USAGE_SECTIONS_PROBE = `
(async () => {
  const out = {};
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  // Per-pathname counts. The query string is cut off so that the root and the
  // three sub endpoints land in four separate buckets.
  const calls = {};
  const realFetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = String(typeof input === "string" ? input : (input && input.url) || "");
    const path = u.split("?")[0];
    if (path.indexOf("/api/usage") >= 0) calls[path] = (calls[path] || 0) + 1;
    return realFetch(input, init);
  };

  const KINDS = ["usage-skill", "usage-projects", "usage-runs", "usage-tokens"];

  // Which heading this bar sits under. Walked BACKWARDS from the bar rather
  // than read off a fixed index: how many headings precede it changes with the
  // admin flag and with which sections are in their empty state. A bar built
  // into the wrong section shows up here and nowhere else.
  const sectionOf = (el) => {
    for (let n = el.previousElementSibling; n; n = n.previousElementSibling) {
      if (n.tagName === "H3") return n.textContent;
      const h = n.querySelector && n.querySelector("h3");
      if (h) return h.textContent;
    }
    return null;
  };

  // Two detail tables, one per admin section, read ELEMENT BY ELEMENT.
  //
  // One querySelectorAll(".sev") over the section cannot do it: the project
  // cards carry four hard-coded badges in their summary, and the two tables
  // are byte-identical in structure — a page-wide substring or a section-wide
  // count cannot say which column belongs to which table, and would be green
  // either way. So: find the card by the marker on it, then take the first
  // column of that card's own tbody.
  //
  // The marker is escaped the same way the readings below are: this whole
  // probe is a template literal and cannot import the fixture. (A bare
  // backslash-u in a comment in here is a syntax error, hex digits or not.)
  const detailOf = (marker) => {
    const cards = document.querySelectorAll("#usage details.stats-proj");
    for (let i = 0; i < cards.length; i++) {
      const nm = cards[i].querySelector(".stats-proj-name");
      if (!nm || nm.textContent !== marker) continue;
      const tds = cards[i].querySelectorAll("table tbody tr > td:first-child");
      const cells = [];
      let kids = 0;
      for (let j = 0; j < tds.length; j++) {
        const sv = tds[j].querySelector(".sev");
        cells.push(sv ? { cls: sv.getAttribute("class"), text: sv.textContent } : null);
        // That cell should hold exactly the one span. Lose the escaping on the
        // TEXT interpolation and the injected sample grows a real element here.
        kids += tds[j].querySelectorAll("*").length;
      }
      // hasTable separates "rendered real data" from "took the empty branch":
      // the empty branch prints a single <p class="muted"> and no table, so
      // cells comes back []. Without it a row-by-row comparison degenerates
      // into 0 === 0 whenever the table did not render at all — which is
      // precisely the state these two cells were in before this round.
      return {
        found: true,
        hasTable: !!cards[i].querySelector("table"),
        cells: cells,
        kids: kids,
        html: cards[i].innerHTML,
      };
    }
    return { found: false, hasTable: false, cells: [], kids: 0, html: "" };
  };

  const snap = () => {
    const root = document.querySelector("#usage");
    const bars = {};
    for (let i = 0; i < KINDS.length; i++) {
      const k = KINDS[i];
      const all = root.querySelectorAll("#" + k + "-error");
      const txt = root.querySelector("#" + k + "-error-text");
      bars[k] = {
        n: all.length,
        text: txt ? txt.textContent : null,
        retry: !!root.querySelector("#" + k + "-error-retry"),
        under: all.length ? sectionOf(all[0]) : null,
      };
    }
    const t = root.textContent;
    return {
      bars: bars,
      totalBars: root.querySelectorAll('[id$="-error"]').length,
      // LIVE and EMPTY read separately for each section: both shapes print the
      // heading, so a heading check would be green either way.
      skillLive: t.indexOf("USAGEFAKE-\u5ba1") >= 0,
      skillEmpty: t.indexOf("\u6682\u65e0 skill \u8bc4\u5ba1\u8bb0\u5f55") >= 0,
      projLive: t.indexOf("USAGEFAKE-proj") >= 0,
      projEmpty: t.indexOf("\u6682\u65e0\u9879\u76ee\u6570\u636e") >= 0,
      runsLive: t.indexOf("USAGEFAKE-\u8fd0\u884c\u4eba") >= 0,
      runsEmpty: t.indexOf("\u6682\u65e0\u8fd0\u884c") >= 0,
      schedTable: t.indexOf("USAGEFAKE-\u591c\u626b") >= 0,
      taskTable: t.indexOf("USAGEFAKE-\u4e34\u65f6") >= 0,
      zeroTokens: t.split("\u5408\u8ba1 0 tokens").length - 1,
      titleAll: t.indexOf("\u7528\u6237\u8bc4\u5ba1\u6548\u7387") >= 0,
      titleSelf: t.indexOf("\u6211\u7684\u8bc4\u5ba1\u7528\u91cf") >= 0,
      projHead: t.indexOf("\u9879\u76ee\u95ee\u9898\u6c47\u603b") >= 0,
      runsHead: t.indexOf("\u8fd0\u884c\u660e\u7ec6") >= 0,
      projDetail: detailOf("USAGEFAKE-proj"),
      runsDetail: detailOf("USAGEFAKE-\u8fd0\u884c\u4eba"),
      probeEls: root.querySelectorAll("[data-probe]").length,
      calls: Object.assign({}, calls),
      html: root.innerHTML,
      found: true,
    };
  };

  // A throwing render is recorded as a field, not raised: a mutated page can
  // paint and then die on the next line, and the negative controls have to be
  // able to read what was painted.
  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderUsage(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  // One retry click. The button is re-fetched by id every time because the
  // previous render replaced it, and the settling signal is a new request on
  // THAT section's own endpoint. Bounded and non-throwing: with the binding
  // deleted this still has to produce a clean "nothing moved" snapshot rather
  // than an exception.
  const clickRetry = async (kind, path) => {
    const btn = document.getElementById(kind + "-error-retry");
    const before = calls[path] || 0;
    const o = { hadButton: !!btn, before: before };
    if (btn) btn.click();
    o.landed = await until(() => (calls[path] || 0) > before, 2000, kind);
    if (!o.landed) o.timedOut = true;
    o.delta = (calls[path] || 0) - before;
    o.found = true;
    return o;
  };

  // until() here RETURNS false on timeout rather than throwing, so the flag
  // has to be the result — writing a bare true would make "the page never
  // finished booting" unfalsifiable, and one run below is specifically about
  // a page whose /api/auth/me failed.
  try { out.booted = await until(() => me !== null, 8000, "boot (me)"); }
  catch (e) { out.boot = String((e && e.message) || e); }

  // Stage 1 first, and it is not decoration: every "exactly N bars" reading
  // below is only meaningful against a run that started with none, and the
  // non-admin run judges its whole negative control on this stage.
  for (const n of [1, 11, 12, 13, 14]) {
    try { out["s" + n] = await stage(n); }
    catch (e) { out["s" + n] = { error: String((e && e.message) || e) }; }
  }

  // ---- the retry trio. Stage 15 has all four down; the first two clicks are
  // judged by the request they send (the bars stay up, so their disappearance
  // cannot be the signal). Then the stub turns healthy and the third click has
  // to clear the whole section.
  try {
    out.s15 = await stage(15);
    // After a click, wait for the render's LAST request to go out before
    // touching the page again: renderUsage issues four in sequence and the
    // innerHTML write comes after all of them, so clicking the next bar
    // mid-flight would be reading a button that is about to be replaced.
    const settle = async () => {
      const n = calls["/api/usage/skill/runs"] || 0;
      await until(() => (calls["/api/usage/skill/runs"] || 0) > n, 2000, "the render to finish");
      await new Promise((r) => setTimeout(r, 60));
    };
    out.retrySkill = await clickRetry("usage-skill", "/api/usage/skill");
    await settle();
    out.retryProjects = await clickRetry("usage-projects", "/api/usage/skill/projects");
    await settle();
    await fetch("/__probe/stage?s=16");
    out.retryRuns = await clickRetry("usage-runs", "/api/usage/skill/runs");
    await until(() => !document.getElementById("usage-runs-error"), 2000, "the bars to clear");
    out.retryRuns.after = snap();
    out.retries = { found: true };
  } catch (e) { out.retries = { error: String((e && e.message) || e) }; }

  // The prototype-key stage, last. It has to issue the two admin-only
  // requests, so it must come after every 401 in the run — this run has none,
  // so the condition holds by itself. Its own try: if the retry block above
  // threw, this stage still has to run, and stage() switches the stub itself
  // rather than depending on where the previous one stopped.
  try { out.s30 = await stage(30); }
  catch (e) { out.s30 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * One 401, on ONE of the three sub endpoints, per run.
 *
 * It cannot be folded into USAGE_SECTIONS_PROBE: api() clears the token and
 * nulls `me` on a 401, so isAdmin() answers false from then on and no stage
 * after it could issue the admin requests at all. Putting the token and `me`
 * back from in here is not an option either \u2014 that is the test reaching
 * around the code under judgement to arrange the state it then judges
 * (r_7b2f33ca). So: three cheap runs, one failing stage each, selected by
 * `failStage` in the probe config.
 *
 * Stage 1 is read first and asserted healthy, so that "no bar" on the failing
 * stage means "this stage painted none" rather than "a previous bar is still
 * up" \u2014 on a 401 renderUsage returns without rewriting #usage at all.
 */
export const USAGE_401_PROBE = `
(async () => {
  const out = {};
  const cfg = window.__RP_PROBE_CFG__ || {};
  const until = async (pred, ms) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  const snap = () => {
    const root = document.querySelector("#usage");
    const t = root.textContent;
    return {
      totalBars: root.querySelectorAll('[id$="-error"]').length,
      skillLive: t.indexOf("USAGEFAKE-\u5ba1") >= 0,
      projLive: t.indexOf("USAGEFAKE-proj") >= 0,
      runsLive: t.indexOf("USAGEFAKE-\u8fd0\u884c\u4eba") >= 0,
      schedTable: t.indexOf("USAGEFAKE-\u591c\u626b") >= 0,
      skillEmpty: t.indexOf("\u6682\u65e0 skill \u8bc4\u5ba1\u8bb0\u5f55") >= 0,
      projEmpty: t.indexOf("\u6682\u65e0\u9879\u76ee\u6570\u636e") >= 0,
      runsEmpty: t.indexOf("\u6682\u65e0\u8fd0\u884c") >= 0,
      zeroTokens: t.split("\u5408\u8ba1 0 tokens").length - 1,
      found: true,
    };
  };

  const stage = async (n) => {
    await fetch("/__probe/stage?s=" + n);
    let threw;
    try { await renderUsage(); } catch (e) { threw = String((e && e.message) || e); }
    const s = snap();
    if (threw !== undefined) s.renderThrew = threw;
    return s;
  };

  try { out.booted = await until(() => me !== null, 8000); }
  catch (e) { out.boot = String((e && e.message) || e); }

  try { out.healthy = await stage(1); }
  catch (e) { out.healthy = { error: String((e && e.message) || e) }; }

  try { out.failed = await stage(cfg.failStage); }
  catch (e) { out.failed = { error: String((e && e.message) || e) }; }

  out.failStage = cfg.failStage;

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * rulesOwnerSeed, all three of its states, driven from the usage table.
 *
 * A third probe rather than two more fields on RULESETS_SECTIONS_PROBE: that
 * run is reused by M_A2B / M_A3 / M_A4, so widening it drags three negative
 * controls along for a reading none of them is about (same reason the 401 one
 * is separate).
 *
 * The seed is written by the 规则贡献 link's onclick in #usage and consumed at
 * the very end of renderRulesets. Telling "cleared", "cleared unconditionally"
 * and "never cleared" apart needs all three of:
 *
 *  (1) The jump has to be a REAL click. The anchor's href is "#rulesets", so
 *      the click itself already triggers exactly one render (onclick writes
 *      the seed, hashchange reaches showView, showView calls renderRulesets).
 *      This probe must NOT call renderRulesets of its own here: that first
 *      render already consumes the seed, and the "" a second one would read
 *      is the same "" under all three implementations (t_4d67622e).
 *  (2) Two rounds, a vacant one and a failed one. Only the vacant half can see
 *      "never cleared"; only the failed half can see "cleared unconditionally".
 *  (3) An observation round AFTER each: stage back to healthy, render once by
 *      hand (the seed has settled by then, so there is nothing left to
 *      pollute) and read the value a user would actually find in the filter
 *      box. That reading is about behaviour; seedAfter, read straight off the
 *      variable, is the weaker cross-check.
 *
 * Every premise is reported as DATA (linkFound / navHash / navFailed /
 * timedOut), so a premise that stops holding shows up as a named red rather
 * than as a timeout nobody can read (r_14890292).
 *
 * Stages are set out loud with /__probe/stage?s=N (r_a8a24674), and each round
 * goes back to stage 1 before touching #usage: the usage fixture fails its own
 * endpoints on stage 13, and stage 20 empties the root one, neither of which
 * belongs in this judgement.
 *
 * Nothing in here assigns to a page variable — rulesOwnerSeed is only ever
 * READ (r_7b2f33ca).
 *
 * No backtick and no dollar-brace anywhere in here (t_79bb71ba).
 */
export const RULESETS_SEED_PROBE = `
(async () => {
  const out = { rounds: {} };
  const until = async (pred, ms) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  // The 全部用户规则集 slice only, same rule as the sections probe: a
  // whole-page search cannot tell this section's wording from a neighbour's.
  const allText = () => {
    const root = document.querySelector("#rulesets");
    const kids = Array.prototype.slice.call(root.children);
    let i = -1;
    for (let k = 0; k < kids.length; k++) {
      const el = kids[k];
      if (el.tagName === "H3" && el.textContent.indexOf("全部用户规则集") === 0) { i = k; break; }
    }
    if (i < 0) return "";
    let text = kids[i].textContent;
    for (let k = i + 1; k < kids.length && kids[k].tagName !== "H3"; k++) text += kids[k].textContent;
    return text;
  };

  const round = async (name, target, settled) => {
    const o = {};
    try {
      // Healthy stage first, so the usage table itself is never the variable.
      await fetch("/__probe/stage?s=1");
      location.hash = "usage";
      o.linkFound = await until(() => !!document.querySelector("#usage [data-rules-of]"), 8000);
      if (!o.linkFound) { out.rounds[name] = o; return; }
      // Only now does #rulesets become the stage under judgement.
      await fetch("/__probe/stage?s=" + target);
      const a = document.querySelector("#usage [data-rules-of]");
      o.clicked = a.getAttribute("data-rules-of");
      a.click();
      const navOk = await until(() => location.hash.indexOf("rulesets") >= 0, 4000);
      o.navHash = location.hash;
      if (!navOk) { o.navFailed = true; out.rounds[name] = o; return; }
      // Waited on a terminal state of the page, never on a guessed delay. The
      // seed block is the last thing renderRulesets does and it is synchronous
      // after the innerHTML, so once the predicate holds it has already run.
      if (!(await until(settled, 8000))) o.timedOut = true;
      o.seedAfter = rulesOwnerSeed;
      // The observation round.
      await fetch("/__probe/stage?s=1");
      await renderRulesets();
      const f = document.getElementById("rs-admin-filter");
      o.filterValue = f ? f.value : null;
    } catch (e) { o.error = String((e && e.message) || e); }
    out.rounds[name] = o;
  };

  try { out.booted = await until(() => me !== null, 8000); }
  catch (e) { out.boot = String((e && e.message) || e); }

  await round("vacant", 20, () =>
    !document.getElementById("rs-admin-filter")
    && allText().indexOf("还没有任何用户的规则集") >= 0);
  await round("failed", 13, () => !!document.getElementById("rulesets-all-error"));

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #detail probe: what the open task's panel does when its load fails.
 *
 * The bug it is for: showJob did `await load("/api/jobs/" + id, null)` and
 * `load()` hands back its fallback on ANY failure, so the catch-all below it
 * emptied the panel — the SAME blank showView leaves on a view switch. On the
 * 5s refresh() tick an open task therefore vanished mid-read, with nothing on
 * screen to say why. Blank and blank are byte-identical, which is why this
 * judgement has to run in a browser rather than read the source.
 *
 * Stage ORDER is load-bearing:
 *   - s9 (401) runs LAST. api() clears the token and raises the login gate,
 *     and nothing after it could reach the server.
 *   - s7 (the retry rebinding) needs TWO different ids to fail in a row, so
 *     it drives showJob itself rather than going through `stage`.
 *
 * Stage numbers are set out loud with /__probe/stage?s=N, never by counting
 * requests server-side (r_a8a24674).
 *
 * Everything is scoped to #detail, never document.body: the dump carries the
 * page's own inline script source, so a whole-page search always hits.
 *
 * No backtick and no dollar-brace anywhere in here: this file is itself a
 * template literal and either one would end it early (t_79bb71ba).
 */
export const JOB_DETAIL_PROBE = `
(async () => {
  const out = { timeline: [] };
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };

  const CFG = window.__RP_PROBE_CFG__;
  const ID_OK = CFG.idOk;
  const ID_NASTY = CFG.idNasty;
  const ID_HASH = CFG.idHash;
  const ID_A = CFG.idA;
  const ID_B = CFG.idB;

  // What the panel is showing, as one word. "blank" is the state this whole
  // round exists to keep out of a failure — and it is also the legitimate
  // state of a panel with nothing open, which is exactly the confusion.
  const kindOf = (root) => {
    if (!root) return "gone";
    if (root.querySelector("#job-detail-error")) return "bar";
    if (root.querySelector("h2")) return "detail";
    if (root.innerHTML === "") return "blank";
    return "other";
  };

  const root0 = document.getElementById("detail");
  out.timeline.push(kindOf(root0));
  if (root0) {
    new MutationObserver(() => {
      const k = kindOf(document.getElementById("detail"));
      if (out.timeline[out.timeline.length - 1] !== k) out.timeline.push(k);
    }).observe(root0, { childList: true, subtree: true, characterData: true });
  }

  // Count the page's own detail requests and remember the last URL it built.
  // Installed before anything is driven; "/api/jobs?limit=50" (the list) does
  // not contain "/api/jobs/", so the poll is not counted.
  let detailFetches = 0;
  let lastUrl = null;
  const realFetch = window.fetch;
  window.fetch = (u, o) => {
    if (String(u).indexOf("/api/jobs/") >= 0) { detailFetches += 1; lastUrl = String(u); }
    return realFetch(u, o);
  };

  const snap = () => {
    const root = document.getElementById("detail");
    const bar = root.querySelector("#job-detail-error");
    const txt = root.querySelector("#job-detail-error-text");
    const btn = root.querySelector("#job-detail-error-retry");
    return {
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!btn,
      // Marks this probe wrote onto the live nodes: the bar renders the same
      // bytes whether it was rewritten or rebuilt, so a DOM comparison would
      // be green either way and only node identity can tell them apart.
      retryMark: btn ? (btn.dataset.probeMark || null) : null,
      barMark: bar ? (bar.dataset.probeMark || null) : null,
      blank: root.innerHTML === "",
      detail: !!root.querySelector("h2"),
      probeEls: root.querySelectorAll("[data-probe]").length,
      // The severity markers inside the findings list, narrowed to "li .sev"
      // rather than taken by class across the container: the scan panel always
      // carries the b.error branch's BORROWED sev-major marker (it lives in an
      // h3, not in any li), and the usage page has hard-coded sev-* cells of
      // its own. A container-wide query would turn those into failures that
      // read like an implementation bug.
      sevCells: Array.prototype.map.call(
        root.querySelectorAll("li .sev"),
        (el) => ({ cls: el.getAttribute("class"), text: el.textContent }),
      ),
      // Did an injected value become a real element rather than text.
      imgs: root.querySelectorAll("img").length,
      // OUTSIDE #detail: the jobs list is fed by a different request and must
      // come through a detail failure untouched.
      jobsTable: !!document.querySelector("#jobs table"),
      jobsBar: !!document.getElementById("jobs-error"),
      activeId: document.activeElement ? document.activeElement.id : null,
      // The backoff belongs to loadJobs alone; a failing #detail must not
      // move it, or one dead task would throttle the whole list.
      failStreak: jobsFailStreak,
      skipUntil: jobsSkipUntil,
      lastUrl: lastUrl,
      html: root.innerHTML,
      stageSeen: null,
      found: true,
    };
  };

  const stage = async (n, id) => {
    await fetch("/__probe/stage?s=" + n);
    await showJob(id === undefined ? ID_OK : id);
    const s = snap();
    s.stageSeen = n;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  // ---- s0: the premise. A healthy load really does paint a panel, so
  // "blank" below means something went wrong rather than "showJob does
  // nothing in here".
  try { out.s0 = await stage(6); }
  catch (e) { out.s0 = { error: String((e && e.message) || e) }; }

  // ---- s0b: a status the page cannot name. jobStatusLabel hands an unknown
  // status back unchanged (the server owns that vocabulary), so the raw value
  // reaches the summary line and esc() at that call site is the only thing
  // between the server's bytes and the DOM. A healthy 200, not an error: this
  // is the success path, which no error-bar case can reach.
  try { out.s0b = await stage(8); }
  catch (e) { out.s0b = { error: String((e && e.message) || e) }; }

  // ---- sevOk / sevOdd: the findings list's severity markers. Both are
  // healthy 200s -- no error-bar stage renders a findings list at all, so
  // this is the only way in. They sit here rather than at the end because
  // s9 (the 401) has to stay the LAST thing that happens: a stage wedged
  // after it would stop being "nothing from the previous session survives".
  try { out.sevOk = await stage(9); }
  catch (e) { out.sevOk = { error: String((e && e.message) || e) }; }
  try { out.sevOdd = await stage(10); }
  catch (e) { out.sevOdd = { error: String((e && e.message) || e) }; }

  // ---- s1: 500. The bar goes up and the panel is NOT blanked.
  try { out.s1 = await stage(1); }
  catch (e) { out.s1 = { error: String((e && e.message) || e) }; }

  // ---- s2: the SAME failure twice more. Node identity plus a mark on the
  // node, because the bar's bytes do not change between rewrite and rebuild.
  try {
    const btn1 = document.getElementById("job-detail-error-retry");
    btn1.dataset.probeMark = "m1";
    btn1.focus();
    const focusedFirst = document.activeElement === btn1;
    await stage(1);
    const s2 = await stage(1);
    const btn2 = document.getElementById("job-detail-error-retry");
    out.s2 = Object.assign({}, s2, {
      sameNode: btn2 === btn1,
      focusedFirst: focusedFirst,
      found: true,
    });
  } catch (e) { out.s2 = { error: String((e && e.message) || e) }; }

  // ---- s3: 404 for an id built out of markup. Two separate things: the
  // fixed local sentence is what shows, and the id is nowhere in the panel —
  // neither raw nor percent-encoded, which is the form the server echoes it
  // in once encodeURIComponent has done its job.
  try { out.s3 = await stage(2, ID_NASTY); }
  catch (e) { out.s3 = { error: String((e && e.message) || e) }; }

  // ---- s4: 403 whose detail is markup of the server's own making (a proxy,
  // a WAF, a validation message). This is the channel a 404 cannot test: the
  // bytes are chosen by the responder, not derived from the id.
  try { out.s4 = await stage(3); }
  catch (e) { out.s4 = { error: String((e && e.message) || e) }; }

  // ---- s5: 200, body is not JSON.
  try { out.s5 = await stage(4); }
  catch (e) { out.s5 = { error: String((e && e.message) || e) }; }

  // ---- s5b: the network itself fails. The stub cannot produce this (its
  // routes return responses), so window.fetch is replaced for this one stage,
  // narrowed to the detail path, and restored in a finally.
  try {
    const prev = window.fetch;
    window.fetch = (u, o) => (String(u).indexOf("/api/jobs/") >= 0
      ? Promise.reject(new TypeError("Failed to fetch"))
      : prev(u, o));
    try { await showJob(ID_OK); } finally { window.fetch = prev; }
    out.s5b = Object.assign({}, snap(), { found: true });
  } catch (e) { out.s5b = { error: String((e && e.message) || e) }; }

  // ---- s6: an id carrying "#". Unencoded, the path is cut at the hash and
  // the server is asked for a DIFFERENT task; encoded, it arrives whole. The
  // stub answers 404 for the truncated id and 200 for the encoded one, so the
  // judgement is a rendered panel rather than a string comparison.
  try { out.s6 = await stage(7, ID_HASH); }
  catch (e) { out.s6 = { error: String((e && e.message) || e) }; }

  // ---- s6b: it comes back. The bar is replaced by the panel, not stacked.
  try {
    await stage(1);                       // make sure a bar is up first
    out.s6b = await stage(6);
  } catch (e) { out.s6b = { error: String((e && e.message) || e) }; }

  // ---- s7: task A fails, then task B fails. The guard keeps A's bar on
  // screen, so the handler is the only thing that can have been rewritten —
  // and pressing 重试 has to ask for B, the task the reader is looking at.
  try {
    await fetch("/__probe/stage?s=1");
    await showJob(ID_A);
    const bar1 = document.getElementById("job-detail-error");
    if (bar1) bar1.dataset.probeMark = "s7bar";
    await showJob(ID_B);
    const bar2 = document.getElementById("job-detail-error");
    const btn = document.getElementById("job-detail-error-retry");
    // One synchronous block: api() calls fetch synchronously and showJob
    // calls api() synchronously, so the click's request is issued inside
    // click() itself and no timer can slip between the two readings.
    const n0 = detailFetches;
    if (btn) btn.click();
    out.s7 = Object.assign({}, snap(), {
      sameBar: bar2 === bar1,
      barMarkKept: bar2 ? (bar2.dataset.probeMark || null) : null,
      clickIssued: detailFetches - n0,
      clickedUrl: lastUrl,
      found: true,
    });
  } catch (e) { out.s7 = { error: String((e && e.message) || e) }; }

  // ---- s8: the retry really brings the panel back. Separate from s7 so a
  // red one names which half stopped holding.
  try {
    await fetch("/__probe/stage?s=1");
    await showJob(ID_OK);
    const before = snap();
    await fetch("/__probe/stage?s=6");
    const btn = document.getElementById("job-detail-error-retry");
    const n0 = detailFetches;
    if (btn) btn.click();
    const issued = detailFetches - n0;
    // Bounded, and it must NOT throw: with the onclick gone this has to
    // report a clean "it stayed broken", not an exception.
    try { await until(() => !document.getElementById("job-detail-error"), 2000, "recovery"); }
    catch (e) { out.s8timedOut = true; }
    out.s8 = Object.assign({}, snap(), {
      hadButton: !!btn,
      beforeBar: before.bar,
      clickIssued: issued,
      found: true,
    });
  } catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  // ---- s9: 401, and it runs LAST. The login gate is already covering the
  // page, so no bar — but unlike every other section the panel IS emptied:
  // what was on it is the previous session's task.
  try { out.s9 = await stage(5); }
  catch (e) { out.s9 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

// ---------------------------------------------------------------------------
// Boot. Unlike every probe above, these two run around init() rather than
// after it, so the setup half has to be a PREAMBLE (dom-harness `opts.
// preamble`), which the harness puts before the page's own inline script.
// ---------------------------------------------------------------------------

/**
 * Runs before anything the page does. Three jobs, none of which a probe could
 * still do by the time it runs:
 *
 *  1. Count /api/auth/me at the PAGE's fetch, not at the server. The two are
 *     not the same number — Chrome retries a reset idempotent GET inside its
 *     own HTTP stack (t_f2ce8e98) — and "how many times did the page ask" is
 *     what this round asserts.
 *  2. Produce the one failure the stub server cannot: a rejected fetch. The
 *     plan entry "net" is served from here and never reaches the server.
 *  3. Collect frames of the boot elements. init() has finished, or nearly, by
 *     the time a probe's first line runs, so the mid-boot states have to be
 *     recorded as they happen rather than sampled afterwards. Frames are
 *     de-duplicated by value, so the body being parsed does not bury them.
 *
 * Job five, and also optional: replacing the stored session WHILE the first
 * attempt is in flight (`CFG.swapTo`), which is the only way to reach init()'s
 * generation check from outside the page.
 *
 * Seeding localStorage is job four, and optional: most cases arrive logged in
 * through `hash: "#rp_session=…"`, which init() itself consumes. The seed is
 * for the one shape that hash cannot make — a session already in storage WITH
 * an #oidc_error fragment, since consumeAuthFragment reads one or the other.
 * Either way the page's own load path is what reads the session (r_7b2f33ca);
 * nothing here assigns to a page variable.
 *
 * Config arrives as `window.__RP_BOOT_CFG__`. Nothing is interpolated.
 */
export const BOOT_PREAMBLE = `
(() => {
  const CFG = window.__RP_BOOT_CFG__ || {};
  const rec = { meCalls: 0, skillCalls: 0, frames: [], swappedTo: null };
  window.__RP_BOOT = rec;

  if (CFG.token) localStorage.setItem("rp_session", CFG.token);

  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = String(typeof input === "string" ? input : (input && input.url) || "");
    const path = u.split("?")[0];
    if (path.indexOf("/api/auth/me") >= 0) {
      const plan = CFG.mePlan || [];
      const step = plan.length ? plan[Math.min(rec.meCalls, plan.length - 1)] : null;
      rec.meCalls++;
      if (step === "net") return Promise.reject(new TypeError("Failed to fetch"));
      // Job five: a second session arrives while the FIRST attempt is still in
      // the air. The request is handed to the real fetch first, and its promise
      // cannot settle before the synchronous line after it, so the replacement
      // genuinely happens mid-flight — after init() captured the old token,
      // before the answer comes back.
      //
      // setToken is the page's own door, the one the login and logout paths
      // both go through, and it invalidates the skill-token cache exactly as
      // they do (r_7b2f33ca); nothing here assigns to a page variable. If it
      // were missing the call would throw inside this wrapper and the attempt
      // would fail, which the case's count of attempts turns red — a quiet
      // no-swap is not a way this can end.
      if (CFG.swapTo && rec.meCalls === 1) {
        const inFlight = real(input, init);
        rec.swappedTo = CFG.swapTo;
        window.setToken(CFG.swapTo);
        return inFlight;
      }
    } else if (path.indexOf("/api/usage/skill") >= 0) {
      rec.skillCalls++;
    }
    return real(input, init);
  };

  const read = () => {
    const txt = (id) => { const el = document.getElementById(id); return el ? el.textContent : null; };
    const g = document.getElementById("auth-gate");
    return {
      status: txt("boot-status"),
      fail: txt("boot-fail"),
      gateOpen: g ? g.classList.contains("open") : null,
    };
  };
  const push = () => {
    const f = read();
    const last = rec.frames[rec.frames.length - 1];
    if (!last || last.status !== f.status || last.fail !== f.fail || last.gateOpen !== f.gateOpen) {
      rec.frames.push(f);
    }
  };
  new MutationObserver(push).observe(document, { subtree: true, childList: true, characterData: true });
  document.addEventListener("DOMContentLoaded", push);
})();
`;

/**
 * Reads boot back once it has settled, then optionally does ONE follow-up and
 * reads again. The follow-ups are a closed table keyed by `CFG.after`, so a
 * case names a literal and an unknown one is refused rather than silently
 * doing nothing (r_a5edc6ee).
 *
 * "Settled" is init() having REACHED one of its two endings — the gate up, or
 * a view made active — with the notice cleared. Not a sleep, and not "the
 * notice was seen": whether the notice appeared is one of the things being
 * judged (a boot with no token must never write it), so it is reported as
 * `sawNotice` and asserted per case rather than waited on.
 */
export const BOOT_PROBE = `
(async () => {
  const CFG = window.__RP_PROBE_CFG__ || {};
  const REC = window.__RP_BOOT;
  const NOTICE = "正在连接服务,重试中…";
  const out = {};
  const until = async (pred, ms) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return true; } catch (e) {}
      if (Date.now() - t0 > ms) return false;
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const txt = (id) => { const el = document.getElementById(id); return el ? el.textContent : null; };
  const snap = () => ({
    bootStatus: txt("boot-status"),
    bootFail: txt("boot-fail"),
    authResult: txt("auth-result"),
    gateOpen: document.getElementById("auth-gate").classList.contains("open"),
    tokenKept: !!localStorage.getItem("rp_session"),
    // True only where the case asked the preamble to replace the session mid
    // flight AND the token now in storage is that new one. Reported as a
    // comparison rather than as the value, so no session string of any kind
    // travels out through the probe's output.
    tokenIsSwapped: !!REC.swappedTo && localStorage.getItem("rp_session") === REC.swappedTo,
    meCalls: REC.meCalls,
    skillCalls: REC.skillCalls,
    rpView: localStorage.getItem("rp_view"),
    activeView: (() => {
      const el = document.querySelector(".view.active");
      return el ? el.id : null;
    })(),
    usageTitle: (() => {
      const el = document.querySelector("#usage h3");
      return el ? el.textContent : null;
    })(),
    navUsers: document.getElementById("nav-users").style.display,
  });

  out.rejections = [];
  window.addEventListener("unhandledrejection", (e) => {
    out.rejections.push(String((e && e.reason && e.reason.message) || (e && e.reason) || e));
  });

  try {
    out.settled = await until(
      () =>
        txt("boot-status") === "" &&
        (document.getElementById("auth-gate").classList.contains("open") ||
          !!document.querySelector(".view.active")),
      20000,
    );
    out.sawNotice = REC.frames.some((f) => f.status === NOTICE);
    // The notice was never shown WITH the gate up: not opening the gate while
    // retries are in flight is the judgement, and a frame is the only place it
    // can be seen, since by the end the gate may legitimately be open.
    out.noticeWithGate = REC.frames.some((f) => f.status === NOTICE && f.gateOpen === true);
    out.frames = REC.frames;
    out.boot = snap();
  } catch (e) { out.boot = { error: String((e && e.message) || e) }; }

  const ACTIONS = {
    none: async () => null,
    // Navigate to an admin-only view. With no identity, showView must return
    // before any renderX, so #usage stays untouched and nothing is requested.
    hashUsage: async () => {
      location.hash = "#usage";
      await new Promise((r) => setTimeout(r, 500));
      return snap();
    },
    // Log out through the real control, then navigate. The gate is up and the
    // view that was active must stay as it was.
    logoutThenHash: async () => {
      const before = snap();
      document.getElementById("logout").click();
      location.hash = "#usage";
      await new Promise((r) => setTimeout(r, 500));
      const after = snap();
      return { before, after };
    },
  };
  try {
    const key = CFG.after || "none";
    if (!Object.prototype.hasOwnProperty.call(ACTIONS, key)) throw new Error("unknown after: " + key);
    out.after = await ACTIONS[key]();
  } catch (e) { out.after = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * #schedules 的三颗行内写按钮:失败时说什么、401 时说不说、轮询会不会把话
 * 抹掉。
 *
 * 为什么必须有 preamble(这是本文件里第二个,与 BOOT_PREAMBLE 不同的理由):
 * --headless=new 的 Chrome 碰到原生 alert / confirm 会**同步阻塞**,--dump-dom
 * 永不返回(本机实测:只写一个 pre 的对照页 2 秒内返回,带 confirm 的页 120
 * 秒被杀,带 alert 的 45 秒被杀;--virtual-time-budget 推不过去)。所以这两个
 * stub 不是便利,是这一轮运行能不能结束的前提。探针脚本是追加在页面之后的,
 * 装得上装不上要看它有没有先在别处抛掉;preamble 排在页面自己的内联脚本之前,
 * 覆盖整个生命周期。
 *
 * 更要紧的是变异对照:把新写法换回 alert(e.message) 的那条对照,没有 alert
 * stub 会**挂死而不是报红** —— 一条不能变红的对照什么也证明不了。所以 alert
 * 被计到数里,不是被忽略掉。
 */
export const SCHEDULE_OPS_PREAMBLE = `
(() => {
  const rec = { alerts: 0, alertTexts: [], confirms: 0, schedGets: 0 };
  window.__RP_OPS = rec;
  window.alert = (m) => { rec.alerts++; rec.alertTexts.push(String(m)); };
  // 恒 true。删除那颗按钮的确认框本轮不在改动范围内,「用户按取消」这条路径
  // 因此**不被本探针覆盖** —— 写在这里而不是留给读者猜。
  window.confirm = () => { rec.confirms++; return true; };

  // GET /api/schedules 的次数,记在页面侧。服务端命中数 ≠ 页面 fetch 调用数
  // (t_f2ce8e98:destroy 连接时 Chrome 会对幂等 GET 自动重试,服务端看见 4 次
  // 而页面只失败 1 次),所以凡是要断言「页面问了几拍」的判定,计数必须在这
  // 一侧。只数 GET:写操作走的是同一个路径前缀。
  const real = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const u = String(typeof input === "string" ? input : (input && input.url) || "");
    const method = (init && init.method) || "GET";
    if (u.indexOf("/api/schedules") >= 0 && method === "GET") rec.schedGets++;
    return real(input, init);
  };
})();
`;

/**
 * 判定在哪一段:
 *
 *   s1  非 401 失败(503)走行内条,三颗按钮各一次,连着做 —— 顺带证明第二次
 *       开始前旧提示被清掉了(barBefore2 / barBefore3)。
 *   s1b run 那次之后的按钮态:必须已经回滚成可点的「立即运行」。
 *   s3  轮询两拍之后提示条还在、还是同一个节点、表格也确实重渲染过。
 *   s2  401,排在最后 —— 401 之后再要成功响应的 stage 全废。
 *
 * 两种驱动方式混用,各有理由:
 *   第一颗用 b.click() + until(文案非空),这样「按钮真的能被点」也被覆盖一次;
 *   其余用 await b.onclick(),精确等到 catch 跑完,不靠轮询猜什么时候算完。
 *
 * 读文案一律从 #schedule-op-error 这个节点读,不对整页 dump 做 includes:
 * dump 里含页面自己的内联脚本源码,"unauthorized" 这个串在里面必然出现,整页
 * 搜索的断言会无条件为假(t_9fcf608c 的同型陷阱)。
 */
export const SCHEDULE_OPS_PROBE = `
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
  const ops = () => {
    const r = window.__RP_OPS || {};
    return { alerts: r.alerts, alertTexts: (r.alertTexts || []).slice(), confirms: r.confirms };
  };
  const barEl = () => document.getElementById("schedule-op-error");
  const barText = () => { const b = barEl(); return b ? b.textContent : null; };
  const btn = (sel) => document.querySelector("#schedules " + sel);
  // 可见区域的文字,不是整页 dump。
  const viewText = () => {
    const v = document.getElementById("view-tasks");
    return v ? v.textContent : "";
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  // 先等表格渲染出来:三颗按钮是后面每一段的前提,不是运气。
  try {
    await until(() => !!btn("[data-run]") && !!btn("[data-toggle]") && !!btn("[data-del]"),
      12000, "the three write buttons");
    out.ready = true;
  } catch (e) { out.ready = String((e && e.message) || e); }

  // ---- s1:stage 1 下三颗按钮依次失败(503)。
  try {
    await fetch("/__probe/stage?s=1");
    const s = { found: true };

    const run = btn("[data-run]");
    s.barBefore1 = barText();
    run.click();                                   // 真的点一下
    await until(() => barText() !== "", 8000, "the run notice");
    s.runText = barText();
    // 按钮态回滚:V4。读在同一段里,因为它说的是同一次点击的后果。
    s.runDisabled = run.disabled;
    s.runLabel = run.textContent;

    const tog = btn("[data-toggle]");
    s.toggleEnabledAttr = tog.getAttribute("data-enabled");
    s.toggleLabel = tog.textContent;
    const p2 = tog.onclick();                      // 清提示是同步的第一句
    s.barBefore2 = barText();                      // ……所以这里读到的必须是 ""
    await p2;
    s.toggleText = barText();

    const del = btn("[data-del]");
    const p3 = del.onclick();
    s.barBefore3 = barText();
    await p3;
    s.delText = barText();

    s.ops = ops();
    // 503 响应体里的 canary 不该出现在可见文字里。
    s.view = viewText();
    out.s1 = s;
  } catch (e) { out.s1 = { error: String((e && e.message) || e) }; }

  // ---- s3:提示在屏的状态下,让真实的 5 秒 setInterval 跑满两拍。
  // 不在生产代码里开测试注入口(r_963cbef6);Chrome 的虚拟时钟替我们快进。
  try {
    const before = barEl();
    before.dataset.probeMark = "m1";
    const s = { found: true, textBefore: barText() };
    await fetch("/__probe/stage?s=9");             // 切回健康
    const base = window.__RP_OPS.schedGets;
    await until(() => window.__RP_OPS.schedGets >= base + 2, 30000, "two more polls");
    const after = barEl();
    s.pollsSeen = window.__RP_OPS.schedGets - base;
    s.textAfter = barText();
    // 「是同一个节点」的两读:节点身份,和探针写在它自己身上的标记。渲染出来
    // 的字节两种情形下一模一样,快照比不出来(照 SCHEDULES_PROBE 的 retryMark)。
    s.sameNode = after === before;
    s.mark = after ? (after.dataset.probeMark || null) : null;
    // 轮询真的跑过:表格重渲染出来了,不是卡住了。
    s.tableBack = !!document.querySelector("#schedules table");
    s.runBack = !!btn("[data-run]");
    out.s3 = s;
  } catch (e) { out.s3 = { error: String((e && e.message) || e) }; }

  // ---- s3b:健康的空数组仍然说「暂无定时扫描」。V5 的常驻替代护栏之一。
  try {
    await fetch("/__probe/stage?s=10");
    await loadSchedules();
    out.s3b = {
      found: true,
      empty: document.querySelector("#schedules").textContent.indexOf("暂无定时扫描") >= 0,
      table: !!document.querySelector("#schedules table"),
    };
  } catch (e) { out.s3b = { error: String((e && e.message) || e) }; }

  // ---- s3c:健康的多行仍走表格分支,三颗写按钮都在。另一条常驻护栏。
  try {
    await fetch("/__probe/stage?s=11");
    await loadSchedules();
    const rows = document.querySelectorAll("#schedules tbody tr").length;
    out.s3c = {
      found: true,
      rows: rows,
      runs: document.querySelectorAll("#schedules [data-run]").length,
      toggles: document.querySelectorAll("#schedules [data-toggle]").length,
      dels: document.querySelectorAll("#schedules [data-del]").length,
      empty: document.querySelector("#schedules").textContent.indexOf("暂无定时扫描") >= 0,
    };
  } catch (e) { out.s3c = { error: String((e && e.message) || e) }; }

  // ---- s4：4xx。scheduleOpText 四条分支里唯一把服务端文案放上屏的那条，
  // 在这之前只有源码断言守着（fu_644eb18a）。顺带让这条分支第一次在运行时
  // 被真正驱动到。
  try {
    await fetch("/__probe/stage?s=3");
    await loadSchedules();                       // 回到单行，行 id 固定
    const s = { found: true };
    const run = btn("[data-run]");
    await run.onclick();                         // onclick 返回 promise，等它落定
    s.text = barText();
    const bar = barEl();
    // 写入方式的判别。textContent 写的话片段还是一串文字，解析不出元素；
    // innerHTML 写的话这里必然大于 0。三读分开：提示条内部、它有没有长出
    // 子元素、以及整页（万一哪天提示挪了地方）。
    s.probeEls = bar ? bar.querySelectorAll("#probe-x").length : -1;
    s.barChildEls = bar ? bar.children.length : -1;
    s.pageProbeEls = document.querySelectorAll("#probe-x").length;
    s.ops = ops();
    out.s4 = s;
  } catch (e) { out.s4 = { error: String((e && e.message) || e) }; }

  // ---- s2:401,最后做。api() 清令牌、升登录门之后才 throw;applyMe 在 me
  // 为空时只藏 #userbar,loadSchedules 401 时直接 return 不重写 #schedules ——
  // 所以表格和三颗按钮原样留在页面上,第二、三颗照样驱动得了。
  try {
    await fetch("/__probe/stage?s=2");
    const s = { found: true };
    const a0 = window.__RP_OPS.alerts;

    const run = btn("[data-run]");
    await run.onclick();
    s.afterRun = barText();
    const tog = btn("[data-toggle]");
    await tog.onclick();
    s.afterToggle = barText();
    const del = btn("[data-del]");
    await del.onclick();
    s.afterDel = barText();

    s.alertsDelta = window.__RP_OPS.alerts - a0;
    s.ops = ops();
    s.view = viewText();
    // 登录门确实升起来了:401 真的发生过,不是请求根本没发出去。
    const g = document.getElementById("auth-gate");
    s.gateOpen = !!g && g.classList.contains("open");
    // 三颗按钮都还在(前提,不是结论):驱动得了才谈得上判定。
    s.btnsAlive = !!btn("[data-run]") && !!btn("[data-toggle]") && !!btn("[data-del]");
    out.s2 = s;
  } catch (e) { out.s2 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * #schedules 的成功路径快照,给 test/baseline-schedules.mjs 的逐字节对拍用。
 *
 * 只走健康响应:本轮改的是失败路径,成功路径的产出应当一个字节都不变。
 * 两种 fixture 各取一次(空列表 / 多行),因为 renderSchedules 的两个分支
 * (表格 / 「暂无定时扫描」)是两段不同的模板。
 *
 * 另外量一次版面:提示条为空时它的 offsetHeight 必须是 0,#schedules 的
 * 顶边位置在基线与新版之间必须一致 —— 防的是「空 div 撑出一条空隙」这种
 * 只有肉眼才发现得了的回归。基线树上没有这个节点,所以高度那一项在基线侧
 * 报 null,脚本按「新版必须是 0」判,不做两侧对比。
 */
export const SCHEDULES_BASELINE_PROBE = `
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
  // 量版面之前,先把整页的 CSS 动画与过渡关掉。这是真正管用的那一刀,
  // 不要图省事去掉 —— 成因实测如下:
  //   scripts/build.mjs 的 .view 规则带 animation: fade .22s,那条 keyframe
  //   的起手式是 transform: translateY(6px)。transform 是绘制期的事,会算进
  //   getBoundingClientRect()。而 --headless=new 加 --virtual-time-budget
  //   没有合成器,这条动画**常常停在起手式上不往前走**(实测
  //   getComputedStyle(view-tasks).transform 一直是 matrix(1, 0, 0, 1, 0, 6),
  //   document.getAnimations().length 一直是 2),于是顶边时而 191(动画已
  //   归位)、时而 197(停在 +6)、时而 192 / 195 / 196(正落在中途)。同一批次里
  //   innerHTML 次次逐字节一致 —— 跳的从来不是版面,是绘制。
  //   6px 的偏差小容差挡不住;等字体、等帧、等「连续三次测量一致」同样挡不住,
  //   因为那几道等的是布局,而布局本来就没动。
  //   也试过改量 offsetParent 链累加的 offsetTop(它对 transform 免疫):
  //   仍然自己跳 1px —— 带 transform 的祖先在 Blink 里**会**当 offsetParent,
  //   动画在与不在时链长不同(SECTION=108 < DIV#view-tasks=83 < BODY,对
  //   SECTION=191 < BODY),每一节各自取整,两节之和比一节多 1。
  //   也别改成等 document.getAnimations() 的 finished:这里它永远不会兑现。
  //   关掉动画才是切到根上:它只动 opacity / transform / 颜色这些绘制期属性,
  //   一点布局都不动,量到的就是版面停稳之后的样子。两棵树跑的是同一份探针,
  //   所以这一刀对基线侧和新版侧完全一样。
  const freezeAnimations = () => {
    if (document.getElementById("rp-probe-no-anim")) return;
    const st = document.createElement("style");
    st.id = "rp-probe-no-anim";
    st.textContent =
      "*, *::before, *::after { animation: none !important; transition: none !important; }";
    document.head.appendChild(st);
  };
  const measure = () => [
    Math.round(
      document.querySelector("#schedules").getBoundingClientRect().top + window.scrollY,
    ),
    Math.round(
      document.getElementById("open-schedule-modal").getBoundingClientRect().top + window.scrollY,
    ),
  ];
  // 关掉动画之后仍然等一道版面稳定:字体换上去会改变文字度量,那是真能动
  // 布局的。document.fonts.ready 外面包 try 是因为这条探针也在**基线树**上跑,
  // 不要因为一个环境差异把整条探针废掉。然后轮询到连续三次测量一致为止。
  const settle = async () => {
    freezeAnimations();
    try { await document.fonts.ready; } catch (e) {}
    let last = String(measure());
    let same = 1;
    const t0 = Date.now();
    while (same < 3 && Date.now() - t0 < 3000) {
      await new Promise((r) => setTimeout(r, 50));
      const now = String(measure());
      same = now === last ? same + 1 : 1;
      last = now;
    }
  };
  const snap = async () => {
    await settle();
    const root = document.querySelector("#schedules");
    const notice = document.getElementById("schedule-op-error");
    const m = measure();
    return {
      found: true,
      html: root.innerHTML,
      // 版面:基线树上没有这个节点,noticeHeight 会是 null。
      noticeHeight: notice ? notice.offsetHeight : null,
      schedTop: m[0],
      headTop: m[1],
    };
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  // 多行:enabled true / false 各一条,外加一条 running —— 把 writeActions
  // 的三颗按钮和 running 分支都渲染出来。
  try {
    await fetch("/__probe/stage?s=11");
    await loadSchedules();
    out.many = await snap();
  } catch (e) { out.many = { error: String((e && e.message) || e) }; }

  // 空列表。
  try {
    await fetch("/__probe/stage?s=10");
    await loadSchedules();
    out.empty = await snap();
  } catch (e) { out.empty = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The #scan-modal-body probe: what one scheduled scan's result modal does
 * when its load fails.
 *
 * The bug it is for: showScanDetail did await load("/api/schedules/" + id,
 * null), and load() hands its fallback back on ANY failure -- a 401, a 5xx, a
 * body that is not JSON, the network being down. The guard under it then said
 * "尚无扫描结果(还没成功跑过一次)", a positive sentence, and a false one for a
 * scan that has in fact been running every day. The failure state and the
 * genuine never-ran state were byte-identical, which is why this judgement
 * has to run in a browser rather than read the source.
 *
 * Stage ORDER is load-bearing in three places:
 *   - s9 (401) runs LAST. api() clears the token and raises the login gate,
 *     and nothing after it could reach the server.
 *   - s8 is a HEALTHY load placed immediately before it, on purpose. What the
 *     401 has to make disappear is a real rendered scan result -- a repo
 *     name, a branch name, a finding -- and "innerHTML is an empty string"
 *     alone would be green even if nothing had ever been painted.
 *   - s6 / s7 drive showScanDetail themselves rather than through stage(),
 *     because each needs two calls in a row.
 *
 * Every stage calls closeModal first and records whether the modal was open
 * BEFORE the call. The modal never closes by itself, so without that reset
 * "a 401 does not open the modal" would be satisfied by a leftover open state
 * from the stage before and would be green forever (r_14890292).
 *
 * Stage numbers are set out loud with /__probe/stage?s=N, never by counting
 * requests server-side (r_a8a24674). s=9 is the healthy one, not s=0: the
 * harness reads Number(s) || 1, so 0 would fall back to the 503.
 *
 * Everything is scoped to #scan-modal, never document.body: the dump carries
 * the page's own inline script source, so a whole-page search always hits.
 *
 * No backtick and no dollar-brace anywhere in here: this file is itself a
 * template literal and either one would end it early (t_79bb71ba).
 */
export const SCAN_DETAIL_PROBE = `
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

  const CFG = window.__RP_PROBE_CFG__;
  const ID_A = CFG.idA;
  const ID_B = CFG.idB;

  // Count the page's own detail requests and remember the last URL it built.
  // Page-side, not server-side: Chrome retries a reset idempotent GET inside
  // its own HTTP stack, so the two numbers are not the same (r_e5a863ac).
  // The list poll asks for "/api/schedules", which does not contain
  // "/api/schedules/", so it is not counted.
  let detailFetches = 0;
  let lastUrl = null;
  const realFetch = window.fetch;
  window.fetch = (u, o) => {
    if (String(u).indexOf("/api/schedules/") >= 0) { detailFetches += 1; lastUrl = String(u); }
    return realFetch(u, o);
  };

  const snap = () => {
    const modal = document.getElementById("scan-modal");
    const body = document.getElementById("scan-modal-body");
    const title = document.getElementById("scan-modal-title");
    const bar = body.querySelector("#scan-detail-error");
    const txt = body.querySelector("#scan-detail-error-text");
    const btn = body.querySelector("#scan-detail-error-retry");
    const bodyText = body.textContent || "";
    return {
      open: modal.classList.contains("open"),
      bar: !!bar,
      barText: txt ? txt.textContent : null,
      barAria: bar ? bar.getAttribute("aria-live") : null,
      retry: !!btn,
      // The sentence this whole round exists to keep off the failure path.
      empty: bodyText.indexOf("尚无扫描结果") >= 0,
      panel: !!body.querySelector("h3"),
      title: title.textContent,
      html: body.innerHTML,
      blank: body.innerHTML === "",
      probeEls: body.querySelectorAll("[data-probe]").length,
      // The severity markers inside the findings list, narrowed to "li .sev"
      // rather than taken by class across the container: the scan panel always
      // carries the b.error branch's BORROWED sev-major marker (it lives in an
      // h3, not in any li), and the usage page has hard-coded sev-* cells of
      // its own. A container-wide query would turn those into failures that
      // read like an implementation bug.
      sevCells: Array.prototype.map.call(
        body.querySelectorAll("li .sev"),
        (el) => ({ cls: el.getAttribute("class"), text: el.textContent }),
      ),
      // Did an injected value become a real element rather than text.
      imgs: body.querySelectorAll("img").length,
      // OUTSIDE the modal: the #schedules list is fed by a different request
      // and must come through a detail failure untouched.
      schedTable: !!document.querySelector("#schedules table"),
      schedBar: !!document.getElementById("schedules-error"),
      gateOpen: !!document.querySelector(".auth-gate.open"),
      lastUrl: lastUrl,
      stageSeen: null,
      found: true,
    };
  };

  const stage = async (n, id) => {
    closeModal("scan-modal");
    const modalBefore = document.getElementById("scan-modal").classList.contains("open");
    await fetch("/__probe/stage?s=" + n);
    await showScanDetail(id === undefined ? ID_A : id);
    const s = snap();
    s.stageSeen = n;
    s.modalBefore = modalBefore;
    return s;
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  // ---- s0: the premise. A healthy load really does paint the panel, so
  // every "this is not the panel" judgement below means something rather
  // than being satisfied by a showScanDetail that does nothing in here.
  try { out.s0 = await stage(9); }
  catch (e) { out.s0 = { error: String((e && e.message) || e) }; }

  // ---- sevOk / sevOdd: the findings list's severity markers. Both are
  // healthy 200s -- no failure stage renders a findings list at all, so this
  // is the only way in. They sit here rather than at the end because s8/s9
  // are a pair: s8 is the scan s9 has to make disappear, and a stage wedged
  // between them would quietly retarget that judgement.
  try { out.sevOk = await stage(9); }
  catch (e) { out.sevOk = { error: String((e && e.message) || e) }; }
  try { out.sevOdd = await stage(10); }
  catch (e) { out.sevOdd = { error: String((e && e.message) || e) }; }

  // ---- s1: 503. The bar goes up and the false sentence is NOT what shows.
  try { out.s1 = await stage(1); }
  catch (e) { out.s1 = { error: String((e && e.message) || e) }; }

  // ---- s2: 200 with no lastScan -- the one case where that sentence is
  // true. It has to be unchanged, and it must NOT come with an error bar.
  try { out.s2 = await stage(2); }
  catch (e) { out.s2 = { error: String((e && e.message) || e) }; }

  // ---- s3: 404. rest-api.ts answers a miss by echoing the id back, so the
  // judgement is that neither the id nor the server's own wording arrives.
  try { out.s3 = await stage(3); }
  catch (e) { out.s3 = { error: String((e && e.message) || e) }; }

  // ---- s4: 403 whose detail is markup of the SERVER's own making (a proxy,
  // a WAF, a validation message). Bytes the responder picked, not ones
  // derived from the id.
  try { out.s4 = await stage(4); }
  catch (e) { out.s4 = { error: String((e && e.message) || e) }; }

  // ---- s5: 200, body is not JSON.
  try { out.s5 = await stage(5); }
  catch (e) { out.s5 = { error: String((e && e.message) || e) }; }

  // ---- s6: the retry really re-sends, and brings the panel back.
  try {
    closeModal("scan-modal");
    await fetch("/__probe/stage?s=1");
    await showScanDetail(ID_A);
    const before = snap();
    await fetch("/__probe/stage?s=9");
    const btn = document.getElementById("scan-detail-error-retry");
    // One synchronous block: api() calls fetch before its first await and
    // showScanDetail calls api() before its own, so the click's request is
    // issued inside click() itself and no timer can slip between the two
    // readings.
    const n0 = detailFetches;
    if (btn) btn.click();
    const issued = detailFetches - n0;
    // Bounded, and it must NOT throw: with the onclick gone this has to
    // report a clean "it stayed broken", not an exception.
    try { await until(() => !document.getElementById("scan-detail-error"), 2000, "recovery"); }
    catch (e) { out.s6timedOut = true; }
    out.s6 = Object.assign({}, snap(), {
      hadButton: !!btn,
      beforeBar: before.bar,
      clickIssued: issued,
      found: true,
    });
  } catch (e) { out.s6 = { error: String((e && e.message) || e) }; }

  // ---- s7: scan A fails, then scan B fails. There is no build-once guard
  // here, so the bar is rebuilt -- but the handler still has to follow the
  // reader: pressing 重试 must ask for B, the scan they are looking at.
  try {
    closeModal("scan-modal");
    await fetch("/__probe/stage?s=1");
    await showScanDetail(ID_A);
    await showScanDetail(ID_B);
    const btn = document.getElementById("scan-detail-error-retry");
    const n0 = detailFetches;
    if (btn) btn.click();
    out.s7 = Object.assign({}, snap(), {
      hadButton: !!btn,
      clickIssued: detailFetches - n0,
      clickedUrl: lastUrl,
      found: true,
    });
  } catch (e) { out.s7 = { error: String((e && e.message) || e) }; }

  // ---- s8: a healthy load again, and this one is a PREMISE rather than a
  // judgement of its own: it is the scan result s9 has to make disappear.
  try { out.s8 = await stage(9); }
  catch (e) { out.s8 = { error: String((e && e.message) || e) }; }

  // ---- s9: 401, and it runs LAST. The login gate is already covering the
  // page, so no bar and no modal -- but unlike thirteen of the fourteen read
  // guards this one EMPTIES, because closeModal only takes the open class
  // off and what is inside is the previous session's scan.
  try { out.s9 = await stage(6); }
  catch (e) { out.s9 = { error: String((e && e.message) || e) }; }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * The baseline-comparison twin of SCAN_DETAIL_PROBE, for
 * test/baseline-scan-detail.mjs.
 *
 * SEPARATE from the resident probe on purpose: that one drives the FAILURE
 * stages, and on the baseline tree the failure states are supposed to differ
 * — comparing them would make the whole script red for the very reason the
 * round exists. This one drives only the two SUCCESS shapes, which must come
 * out byte for byte identical on both trees.
 *
 *   scanned  200 with lastScan: one normal branch and one b.error branch, so
 *            scanBranchErrorHtml is rendered too
 *   never    200 with no lastScan: the empty sentence
 *
 * Both the body's innerHTML AND the title's textContent are reported. Which
 * of the two shapes must MATCH the baseline and which must differ is not
 * decided here — it changes from round to round, and the current answer is
 * written down in test/baseline-scan-detail.mjs's header. This probe only
 * takes the readings.
 *
 * No backtick and no dollar-brace anywhere in here (t_79bb71ba).
 */
export const SCAN_DETAIL_BASELINE_PROBE = `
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

  const CFG = window.__RP_PROBE_CFG__;

  const shot = async (key, n) => {
    try {
      closeModal("scan-modal");
      await fetch("/__probe/stage?s=" + n);
      await showScanDetail(CFG.idA);
      const body = document.getElementById("scan-modal-body");
      out[key] = {
        html: body.innerHTML,
        title: document.getElementById("scan-modal-title").textContent,
        open: document.getElementById("scan-modal").classList.contains("open"),
        found: true,
      };
    } catch (e) { out[key] = { error: String((e && e.message) || e) }; }
  };

  try {
    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;
  } catch (e) { out.boot = String((e && e.message) || e); }

  await shot("scanned", 9);
  await shot("never", 2);

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * 任务表下方那句「最多显示最近 50 条」。
 *
 * 两件事只有真浏览器说得清,所以必须在这里判,不能只靠单测:
 *   1. wrapTables 会把每个 table 包进 .table-wrap(横向滚动容器)。这句话是表格
 *      的**兄弟**而不是它的一部分,所以不该被包进去 —— 窄屏滚动时它要一直在。
 *   2. 它是 jobsTableHtml 拼出来的 innerHTML 的一部分,真正上没上屏、以什么标签
 *      上屏,只有解析完的 DOM 知道。
 *
 * f2 把 stub 切到空列表再走一次真实的 loadJobs(r_7b2f33ca:驱动走页面自己的
 * 路径,不直接改页面变量),判的是反面:没有表格时这句话不该出现。
 */
export const JOBS_FOOTER_PROBE = `
(async () => {
  const out = { f1: {}, f2: {} };
  const until = async (pred, ms, what) => {
    const t0 = Date.now();
    for (;;) {
      try { if (pred()) return; } catch (e) {}
      if (Date.now() - t0 > ms) throw new Error("timeout waiting for " + what);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const FOOT = "最多显示最近 50 条";

  // ---- f1: 非空列表 —— 这句话在表格下面、滚动容器外面 ----
  try {
    await until(() => document.querySelector("#jobs table"), 8000, "jobs table");
    const host = document.querySelector("#jobs");
    const table = host.querySelector("table");
    // 按文本找,不按选择器找:选择器会把「我要找的形状」写进判定,于是换成
    // <tfoot><td> 之后它只会报「找不到」,说不出「跑到表格里面去了」。
    const hit = Array.prototype.slice.call(host.querySelectorAll("*"))
      .filter((el) => el.children.length === 0 && el.textContent === FOOT);
    const p = hit[0] || null;
    out.f1.hits = hit.length;
    out.f1.tag = p ? p.tagName : null;
    out.f1.cls = p ? p.className : null;
    out.f1.parentIsHost = !!p && p.parentElement === host;
    out.f1.inWrap = !!p && !!p.closest(".table-wrap");
    out.f1.afterTable = !!p && !!(table.compareDocumentPosition(p) & 4);
    out.f1.rows = host.querySelectorAll("tr[data-job]").length;
    out.f1.found = true;
  } catch (e) { out.f1.error = String((e && e.message) || e); }

  // ---- f2: 空列表 —— 照旧说「暂无评审任务。」,不提条数上限 ----
  try {
    await fetch("/__probe/stage?s=2");   // stub 从这里起答 []
    await loadJobs();
    const host = document.querySelector("#jobs");
    out.f2.table = !!host.querySelector("table");
    out.f2.hasEmptyLine = host.textContent.indexOf("暂无评审任务。") >= 0;
    out.f2.mentionsLimit = host.textContent.indexOf("最多显示最近") >= 0;
    out.f2.found = true;
  } catch (e) { out.f2.error = String((e && e.message) || e); }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;

/**
 * A preamble whose whole job is to make the native dialogs harmless.
 *
 * --headless=new BLOCKS on alert() and confirm() and --dump-dom never
 * returns, so a probe that reaches one of them does not fail an assertion —
 * the whole run hangs and reads like a broken environment (t_ee0f1c3c). The
 * paths SESSION_GEN_PROBE drives all have an unauthorized guard and none of
 * them should get near a dialog; this is here so that a mutation which breaks
 * that comes back as a red assertion rather than as a timeout.
 *
 * It has to be a PREAMBLE rather than part of the probe: the probe script is
 * appended after the page, and a write button bound during the page's own
 * inline script would already hold the real alert by then.
 */
export const NO_DIALOG_PREAMBLE = `
(() => {
  const rec = { alerts: [], confirms: 0 };
  window.__RP_DIALOGS = rec;
  window.alert = (m) => { rec.alerts.push(String(m)); };
  window.confirm = () => { rec.confirms += 1; return true; };
})();
`;

/**
 * Session generation: an answer that comes back after the page has changed
 * sessions must not be applied.
 *
 * One probe, four modes, chosen by CFG.mode out of a closed table — an
 * unknown mode is refused loudly rather than quietly doing nothing
 * (r_a5edc6ee). The skeleton is the same in all four:
 *
 *   1. wait for boot;
 *   2. PRIME: render scan B successfully, so #scan-modal-title holds a name
 *      and #scan-modal-body holds a panel. Without this step the judgements
 *      below are satisfied by a showScanDetail that does nothing at all: the
 *      markup's own initial title is 扫描结果, which is exactly what the
 *      guard puts back, and an untouched body is already empty;
 *   3. wrap window.fetch and HOLD the first detail request;
 *   4. change the session through the page's own door (r_7b2f33ca) — the
 *      退出登录 button, or setToken for the swap;
 *   5. release the held request and wait for showScanDetail to settle;
 *   6. read the DOM back.
 *
 * Two places a request can be held, and they are not the same test:
 *
 *   header  the real request goes out, and the promise fetch() hands back is
 *           held. The session changes while the RESPONSE HEADERS are in the
 *           air. This is what the check in front of api()'s 401 branch sees.
 *   body    the headers are let through and the session changes while the
 *           BODY is still being read. res.json() is where a JSON response
 *           actually arrives, so this is the only way to get past the first
 *           check and be stopped by the second one.
 *
 * The body mode hands api() a stand-in for Response carrying the three faces
 * api() actually reads on a JSON 200 — status, ok, json(). If api() ever
 * reads a fourth, this stand-in has to grow it.
 *
 * No backtick and no dollar-brace anywhere in here (t_79bb71ba).
 */
export const SESSION_GEN_PROBE = `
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

  const CFG = window.__RP_PROBE_CFG__ || {};
  const ID_A = CFG.idA;
  const ID_B = CFG.idB;
  // Closed table: stage to ask the stub for, and how the session changes.
  // Membership is checked with hasOwnProperty, not with a regex, so the
  // prototype keys cannot walk in.
  const MODES = {
    logout:  { stage: 11, hold: "header", act: "logout" },
    keep:    { stage: 11, hold: "header", act: "none"   },
    body:    { stage: 11, hold: "body",   act: "logout" },
    swap401: { stage: 6,  hold: "header", act: "swap"   },
  };

  const snap = () => {
    const body = document.getElementById("scan-modal-body");
    const title = document.getElementById("scan-modal-title");
    return {
      title: title.textContent,
      html: body.innerHTML,
      blank: body.innerHTML === "",
      bar: !!body.querySelector("#scan-detail-error"),
      gateOpen: !!document.querySelector(".auth-gate.open"),
      tokenNow: localStorage.getItem("rp_session"),
      alerts: (window.__RP_DIALOGS || { alerts: [] }).alerts.slice(),
      found: true,
    };
  };

  try {
    if (!Object.prototype.hasOwnProperty.call(MODES, String(CFG.mode))) {
      throw new Error("unknown probe mode: " + CFG.mode);
    }
    const M = MODES[CFG.mode];

    await until(() => me !== null, 8000, "boot (me)");
    out.booted = true;

    // --- 2. prime -----------------------------------------------------------
    await fetch("/__probe/stage?s=9");
    await showScanDetail(ID_B);
    const primed = snap();
    out.primedTitle = primed.title;
    out.primedBlank = primed.blank;

    // --- 3. hold ------------------------------------------------------------
    await fetch("/__probe/stage?s=" + M.stage);
    let intercepted = false, jsonCalled = false, released = false;
    let release = null;
    const realFetch = window.fetch;
    window.fetch = (u, o) => {
      const us = String(typeof u === "string" ? u : (u && u.url) || "");
      // The list poll asks for "/api/schedules", which does not contain the
      // trailing slash, so refresh()'s 5s tick is not what gets held.
      if (!intercepted && us.indexOf("/api/schedules/") >= 0) {
        intercepted = true;
        const inFlight = realFetch(u, o);
        if (M.hold === "header") {
          return new Promise((res, rej) => { release = () => inFlight.then(res, rej); });
        }
        return inFlight.then((r) => ({
          status: r.status,
          ok: r.ok,
          json: () => {
            jsonCalled = true;
            return new Promise((res, rej) => { release = () => r.json().then(res, rej); });
          },
        }));
      }
      return realFetch(u, o);
    };

    const pending = showScanDetail(ID_A);
    await until(() => release !== null, 6000, "the detail request to be held");

    // --- 4. change the session, through the page's own door ------------------
    if (M.act === "logout") document.getElementById("logout").click();
    else if (M.act === "swap") window.setToken("TOKB");

    // --- 5. release ----------------------------------------------------------
    released = true;
    release();
    await pending;

    out.s = Object.assign(snap(), {
      intercepted: intercepted,
      released: released,
      jsonCalled: jsonCalled,
    });
  } catch (e) {
    out.s = { error: String((e && e.message) || e) };
  }

  const pre = document.createElement("pre");
  pre.id = "rp-probe";
  pre.textContent = encodeURIComponent(JSON.stringify(out));
  document.body.appendChild(pre);
  document.title = "PROBE_DONE";
})();
`;
