import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { INLINE_RENDER_FNS } from "../src/render-jobs.mjs";

/**
 * Build the task-driven Web UI. Emits a single static `dist/index.html` with a
 * login/register gate, then a left sidebar switching views:
 *   - Scheduled scans (default): the daily-scan schedules list; "+ New scheduled
 *     scan" opens a modal form.
 *   - Dashboard: the review tasks (jobs) list + detail.
 *   - Account: the signed-in user's personal access tokens (for API/automation).
 *   - Users (admins only): list users and change their role.
 * It hydrates from the server REST API at runtime, authenticating with a session
 * token obtained at login (sent as `Authorization: Bearer <jwt>`). Write actions
 * are hidden for read-only (viewer) accounts.
 */
const root = dirname(dirname(fileURLToPath(import.meta.url)));
const distDir = resolve(root, "dist");
const outFile = resolve(distDir, "index.html");

// The jobs list renderers run in the browser and are imported by
// `test/render-jobs.test.mjs` — the very same function objects, inlined here as
// source, so there is no second copy that could drift from the tested one.
const inlineRenderFns = INLINE_RENDER_FNS.map((f) => f.toString()).join("\n      ");
if (/<\/script/i.test(inlineRenderFns)) {
  throw new Error("render-jobs.mjs must not contain '</script': it would cut the inline script short");
}

const ENGINES = ["mock", "cursor", "claude-code", "claude-agent", "codex"];
const PLATFORMS = ["github", "gitlab"];

const html = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>ReviewPilot</title>
    <style>
      /* ── Design tokens ─────────────────────────────────────────── */
      :root {
        --bg: #0a0d13;
        --bg-grad: radial-gradient(1200px 600px at 80% -10%, #16203a 0%, rgba(10,13,19,0) 55%), #0a0d13;
        --surface: #121724;
        --surface-2: #161c2b;
        --surface-3: #1c2435;
        --border: #232b3c;
        --border-strong: #2f3a52;
        --text: #e8ebf2;
        --text-dim: #97a1b4;
        --muted: #6c7689;
        --accent: #4c8bf5;
        --accent-2: #6aa3ff;
        --accent-strong: #1f6feb;
        --accent-soft: rgba(76,139,245,0.14);
        --green: #6ee787; --green-bg: rgba(110,231,135,0.12);
        --amber: #e7b06e; --amber-bg: rgba(231,176,110,0.13);
        --red: #f0857d; --red-bg: rgba(240,133,125,0.13);
        --yellow: #e7d56e;
        --r-sm: 7px; --r: 10px; --r-lg: 14px;
        --shadow: 0 1px 2px rgba(0,0,0,.3), 0 8px 24px -12px rgba(0,0,0,.6);
        --shadow-lg: 0 24px 60px -20px rgba(0,0,0,.7);
        --ring: 0 0 0 3px var(--accent-soft);
      }
      * { box-sizing: border-box; }
      body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; margin: 0; background: var(--bg-grad); background-attachment: fixed; color: var(--text); -webkit-font-smoothing: antialiased; line-height: 1.5; }
      ::selection { background: var(--accent-soft); }
      a { color: var(--accent-2); }
      /* slim scrollbars */
      * { scrollbar-width: thin; scrollbar-color: var(--border-strong) transparent; }
      ::-webkit-scrollbar { width: 10px; height: 10px; }
      ::-webkit-scrollbar-thumb { background: var(--border-strong); border-radius: 8px; border: 2px solid transparent; background-clip: padding-box; }
      ::-webkit-scrollbar-thumb:hover { background: #3a445c; }

      /* ── Header ────────────────────────────────────────────────── */
      header { position: sticky; top: 0; z-index: 50; background: rgba(15,19,29,.72); backdrop-filter: saturate(140%) blur(12px); -webkit-backdrop-filter: saturate(140%) blur(12px); padding: 13px 24px; border-bottom: 1px solid var(--border); display: flex; justify-content: space-between; align-items: center; gap: 16px; }
      h1 { font-size: 16px; font-weight: 650; margin: 0; letter-spacing: .2px; display: flex; align-items: center; gap: 9px; }
      h1 .brand-badge { width: 26px; height: 26px; border-radius: 8px; background: linear-gradient(135deg, var(--accent-2), var(--accent-strong)); display: inline-flex; align-items: center; justify-content: center; font-size: 15px; box-shadow: 0 4px 12px -2px rgba(31,111,235,.5); }
      h1 .brand-sub { color: var(--text-dim); font-weight: 400; font-size: 13px; }

      /* ── Layout / sidebar ──────────────────────────────────────── */
      .layout { display: flex; min-height: calc(100vh - 53px); }
      nav { width: 210px; background: linear-gradient(180deg, var(--surface) 0%, rgba(18,23,36,.5) 100%); border-right: 1px solid var(--border); padding: 16px 12px; flex-shrink: 0; }
      .nav-group { font-size: 11px; text-transform: uppercase; letter-spacing: .09em; color: var(--muted); padding: 14px 12px 6px; font-weight: 600; }
      .nav-group:first-child { padding-top: 2px; }
      nav a { display: flex; align-items: center; gap: 10px; padding: 9px 12px; margin: 1px 0; color: var(--text-dim); text-decoration: none; font-size: 13.5px; font-weight: 500; border-radius: var(--r-sm); transition: background .15s, color .15s, transform .05s; }
      nav a::before { font-size: 15px; width: 18px; text-align: center; opacity: .92; }
      nav a[data-view="tasks"]::before { content: "🗂️"; }
      nav a[data-view="rulesets"]::before { content: "📐"; }
      nav a[data-view="account"]::before { content: "🔑"; }
      nav a[data-view="usage"]::before { content: "📈"; }
      nav a[data-view="gate"]::before { content: "🛡️"; }
      nav a[data-view="users"]::before { content: "👥"; }
      nav a:hover { background: var(--surface-2); color: var(--text); }
      nav a:active { transform: translateY(1px); }
      nav a.active { color: #fff; background: linear-gradient(90deg, var(--accent-soft), rgba(76,139,245,.04)); box-shadow: inset 2px 0 0 var(--accent); }
      /* min-width:0 is load-bearing: a flex item defaults to min-width:auto, so a
         table wider than the viewport would stretch <main> and scroll the whole
         page sideways instead of scrolling inside its own .table-wrap. */
      main { padding: 26px 30px; flex: 1; min-width: 0; max-width: 1160px; width: 100%; }

      /* ── Views / sections / headings ───────────────────────────── */
      .view { display: none; animation: fade .22s ease; }
      .view.active { display: block; }
      @keyframes fade { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
      section { margin-bottom: 30px; }
      h2 { font-size: 12px; text-transform: uppercase; letter-spacing: .08em; color: var(--text-dim); font-weight: 650; }
      h3 { font-size: 14px; font-weight: 620; margin: 22px 0 10px; color: var(--text); }
      .view-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 16px; padding-bottom: 14px; border-bottom: 1px solid var(--border); }
      .view-head h2 { margin: 0; font-size: 17px; text-transform: none; letter-spacing: 0; color: var(--text); font-weight: 650; }
      .sub-head { display: flex; align-items: center; justify-content: space-between; margin: 22px 0 12px; }
      .sub-head h3 { margin: 0; }

      /* ── Tables ────────────────────────────────────────────────── */
      table { width: 100%; border-collapse: separate; border-spacing: 0; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); overflow: hidden; box-shadow: var(--shadow); }
      /* Header tint on the ROW, not the cell: the last column's header cell is
         laid out narrower than the column when a row's action buttons decide the
         width, which left a gap of untinted header beside it. A row background
         always spans the full width. */
      thead tr { background: var(--surface-2); }
      th { text-align: left; padding: 10px 14px; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-dim); font-weight: 600; border-bottom: 1px solid var(--border); }
      td { text-align: left; padding: 11px 14px; border-bottom: 1px solid var(--border); font-size: 13.5px; vertical-align: middle; }
      tbody tr:last-child td { border-bottom: none; }
      tbody tr { transition: background .12s; }
      tbody tr:hover { background: var(--surface-2); }
      tr.clickable { cursor: pointer; }
      /* ONE LINE PER CELL. Wrapping turned every list into tall ragged rows and
         split button groups across two lines. Long values are clipped with the
         full text in a title tooltip; a table too wide for the viewport scrolls
         inside its own .table-wrap rather than reflowing. */
      th, td { white-space: nowrap; }
      /* Long text (names, titles, paths): clip with an ellipsis, full value in
         the tooltip. Needs an explicit max-width — a table cell ignores
         text-overflow without one. */
      td.clip { max-width: 420px; overflow: hidden; text-overflow: ellipsis; }
      td.clip > code { max-width: 100%; overflow: hidden; text-overflow: ellipsis; display: inline-block; vertical-align: bottom; }
      /* The rare cell whose value is genuinely multi-line (a finding's detail
         and suggestion) opts back into wrapping. */
      td.wrap { white-space: normal; max-width: 560px; }
      /* Action cells: the button group stays on one line, flush right, aligned
         across rows however many buttons a row has. The buttons are wrapped in
         one inline-block box on purpose — loose inline buttons did not
         contribute their width to the column, so the column was sized to the
         header text and the buttons overflowed it. */
      td.actions, th.actions { text-align: right; }
      td.actions { white-space: nowrap; }
      .btn-row { display: inline-block; white-space: nowrap; }
      /* Wide tables scroll inside their own container so a narrow viewport never pushes the whole page sideways. */
      .table-wrap { overflow-x: auto; }
      /* width:max-content, not width:100%: the global rule pins a table to its
         container, so nowrap content had nowhere to go and OVERFLOWED its column
         — a header cell and the buttons under it ended up 200px out of line.
         max-content lets the table grow to fit and the wrapper scroll, while
         min-width keeps a narrow table full-width. */
      .table-wrap > table { width: max-content; min-width: 100%; }

      /* ── Badges: status / role / severity ──────────────────────── */
      .status { display: inline-block; padding: 3px 10px; border-radius: 999px; font-size: 11.5px; font-weight: 600; line-height: 1.4; border: 1px solid transparent; }
      .succeeded { background: var(--green-bg); color: var(--green); border-color: rgba(110,231,135,.25); }
      .running { background: var(--amber-bg); color: var(--amber); border-color: rgba(231,176,110,.25); }
      .failed { background: var(--red-bg); color: var(--red); border-color: rgba(240,133,125,.25); }
      .pending { background: var(--surface-3); color: var(--text-dim); border-color: var(--border-strong); }
      .role-admin { background: var(--amber-bg); color: var(--amber); }
      .role-member { background: var(--green-bg); color: var(--green); }
      .role-viewer { background: var(--surface-3); color: var(--text-dim); }
      .active-bucket { background: linear-gradient(135deg, var(--accent-2), var(--accent-strong)) !important; border-color: var(--accent-strong) !important; color: #fff !important; }

      /* ── Progress bar ──────────────────────────────────────────── */
      .bar { background: var(--surface-3); border-radius: 999px; height: 7px; width: 120px; overflow: hidden; }
      .bar > i { display: block; height: 100%; background: linear-gradient(90deg, var(--accent), var(--accent-2)); border-radius: 999px; transition: width .4s ease; }

      /* ── Form controls ─────────────────────────────────────────── */
      input, select, button, textarea { background: var(--surface-2); color: var(--text); border: 1px solid var(--border-strong); border-radius: var(--r-sm); padding: 8px 11px; font-size: 13px; font-family: inherit; outline: none; transition: border-color .15s, box-shadow .15s, background .15s; }
      input::placeholder, textarea::placeholder { color: var(--muted); }
      input:focus, select:focus, textarea:focus { border-color: var(--accent); box-shadow: var(--ring); }
      /* Buttons — one coherent size system: primary (default) · secondary (ghost) · compact (in tables) */
      button { cursor: pointer; display: inline-flex; align-items: center; justify-content: center; gap: 6px; line-height: 1.2; white-space: nowrap; background: linear-gradient(135deg, var(--accent-2), var(--accent-strong)); border: 1px solid var(--accent-strong); color: #fff; font-weight: 600; box-shadow: 0 1px 0 rgba(255,255,255,.06) inset, 0 6px 16px -8px rgba(31,111,235,.6); }
      button:hover { filter: brightness(1.07); transform: translateY(-1px); }
      button:active { transform: translateY(0); filter: brightness(.97); }
      button:focus-visible { box-shadow: var(--ring); }
      button.secondary { background: var(--surface-3); border-color: var(--border-strong); color: var(--text); box-shadow: none; font-weight: 500; padding: 6px 13px; }
      button.secondary:hover { background: var(--surface-2); border-color: var(--accent); color: #fff; filter: none; }
      button:disabled { opacity: .55; cursor: not-allowed; transform: none; filter: none; }
      /* Multiple buttons on one row: consistent spacing + compact size in table cells */
      td button { padding: 4px 12px; font-size: 12px; }
      td button + button, .actions button + button { margin-left: 8px; }
      .actions { display: inline-flex; flex-wrap: wrap; gap: 8px; align-items: center; }
      /* Segmented control (日/周/月) */
      #usage-buckets { display: inline-flex; gap: 6px; }
      #usage-buckets button { padding: 6px 14px; }
      /* "+ New" header buttons sit flush-right, never stretched */
      .view-head button, .sub-head button { flex: 0 0 auto; padding: 8px 14px; }

      /* ── Code / severity / misc ────────────────────────────────── */
      .sev { font-weight: 600; }
      .sev-critical { color: var(--red); } .sev-major { color: var(--amber); }
      .sev-minor { color: var(--yellow); } .sev-info { color: var(--text-dim); }
      pre { background: #0c1019; border: 1px solid var(--border); border-radius: var(--r-sm); padding: 12px 14px; overflow: auto; font-size: 12px; line-height: 1.55; font-family: "SF Mono", "JetBrains Mono", ui-monospace, Menlo, Consolas, monospace; }
      code { word-break: break-all; font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace; font-size: .92em; background: var(--surface-3); border: 1px solid var(--border); border-radius: 5px; padding: 1px 6px; }
      /* A shell command is one line. break-all (fine for inline code) turned an
         80-char token into a six-line block; keep it on one line and let the
         <pre> scroll. */
      pre code { background: none; border: none; padding: 0; word-break: normal; white-space: pre; }
      #detail { margin-top: 16px; }
      .muted { color: var(--text-dim); font-size: 12.5px; }
      /* Boot status. Visibility is driven by CONTENT, not by a style write:
         the text is the single source of truth, so clearing it is the only
         way to hide it and the two can never disagree. :empty is literal —
         the element must be authored with nothing between its tags, not even
         a space. */
      #boot-status { display: none; margin: 0 0 18px; }
      #boot-status:not(:empty) { display: block; }
      #boot-fail { display: none; }
      #boot-fail:not(:empty) { display: block; margin: 10px 0 0; }
      .token { display: flex; gap: 12px; align-items: center; }
      #user-handle { color: var(--accent-2); font-weight: 500; }

      /* ── Modal dialog ──────────────────────────────────────────── */
      .modal-overlay { position: fixed; inset: 0; background: rgba(5,8,14,.62); backdrop-filter: blur(4px); -webkit-backdrop-filter: blur(4px); display: none; align-items: flex-start; justify-content: center; z-index: 100; overflow-y: auto; padding: 56px 16px; box-sizing: border-box; }
      .modal-overlay.open { display: flex; }
      .modal { background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--r-lg); padding: 22px 24px; width: 640px; max-width: 100%; box-shadow: var(--shadow-lg); animation: pop .2s ease; }
      @keyframes pop { from { opacity: 0; transform: translateY(-10px) scale(.985); } to { opacity: 1; transform: none; } }
      .modal-head { display: flex; align-items: center; justify-content: space-between; margin-bottom: 18px; }
      .modal-head h2 { margin: 0; font-size: 17px; text-transform: none; letter-spacing: 0; color: var(--text); font-weight: 650; }
      .modal .close { background: transparent; border: none; color: var(--text-dim); font-size: 22px; line-height: 1; cursor: pointer; padding: 2px 8px; border-radius: 6px; box-shadow: none; }
      .modal .close:hover { background: var(--surface-3); color: var(--text); transform: none; filter: none; }
      .modal form { display: flex; flex-direction: column; align-items: stretch; gap: 0; }
      .modal label { font-size: 12px; color: var(--text-dim); display: block; margin-bottom: 5px; font-weight: 500; }
      .modal .field { margin-bottom: 14px; }
      .modal input, .modal select, .modal textarea { width: 100%; box-sizing: border-box; }
      .modal .result { margin: 10px 0 0; }
      .modal form > button[type="submit"] { margin-top: 4px; padding: 10px; }

      /* ── Structured conditional-rule editor ────────────────────── */
      .rule-row { border: 1px solid var(--border-strong); border-radius: var(--r); padding: 12px; margin-bottom: 10px; background: var(--surface-2); }
      .rule-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-bottom: 7px; }
      .rule-grid2 { display: flex; gap: 8px; align-items: flex-start; }
      .rule-grid2 textarea { flex: 1; }
      .rule-grid2 button { white-space: nowrap; }
      .rule-head { min-height: 0; margin-bottom: 8px; }
      .rule-head:empty { display: none; }
      .rule-pending { border-color: var(--amber); background: var(--amber-bg); }
      .badge-pending { display: inline-block; font-size: 11px; font-weight: 600; color: var(--amber); background: var(--amber-bg); border: 1px solid rgba(231,176,110,.35); border-radius: 999px; padding: 2px 9px; margin-right: 8px; }
      /* Hit count — the ranking signal, so it reads as earned status. */
      .badge-hits { display: inline-block; font-size: 11px; font-weight: 600; color: var(--green); background: var(--green-bg); border: 1px solid rgba(110,231,135,.3); border-radius: 999px; padding: 2px 9px; }
      .badge-hits-none { color: var(--muted); background: var(--surface-3); border-color: var(--border); font-weight: 500; }
      .row-has-pending td { background: var(--amber-bg); }

      /* ── Ruleset cards (community list) ────────────────────────────
         Community entries carry a few unavoidably long values: 64-char
         owner handles, a one-liner invocation command and prose
         descriptions. In a table each column stretches to its widest cell
         and the rest wrap into very tall rows, so they render as a card
         grid instead — every long value gets its own line and is clamped
         or ellipsised, with the full text in a title tooltip + a copy button. */
      .rs-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(310px, 1fr)); gap: 14px; }
      .rs-card { display: flex; flex-direction: column; gap: 10px; padding: 15px 16px; background: var(--surface); border: 1px solid var(--border); border-radius: var(--r); box-shadow: var(--shadow); transition: border-color .12s, transform .12s; }
      .rs-card:hover { border-color: var(--border-strong); transform: translateY(-1px); }
      .rs-card h4 { margin: 0; font-size: 14px; font-weight: 620; line-height: 1.35; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
      .rs-tags { display: flex; flex-wrap: wrap; gap: 6px; }
      .rs-tag { display: inline-flex; align-items: baseline; gap: 5px; max-width: 100%; font-size: 11.5px; color: var(--text-dim); background: var(--surface-3); border: 1px solid var(--border); border-radius: 999px; padding: 2px 10px; }
      .rs-tag > b { font-weight: 500; color: var(--text); max-width: 200px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .rs-desc { margin: 0; font-size: 12.5px; line-height: 1.55; color: var(--text-dim); display: -webkit-box; -webkit-line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
      .rs-call { margin-top: auto; }
      .rs-call > label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-dim); font-weight: 600; margin-bottom: 5px; }
      .rs-call-row { display: flex; gap: 8px; align-items: center; }
      .rs-call-row code { flex: 1; min-width: 0; padding: 5px 9px; font-size: 11.5px; white-space: nowrap; word-break: normal; overflow: hidden; text-overflow: ellipsis; }
      .rs-card button { padding: 5px 12px; font-size: 12px; }
      .rs-copy { flex: 0 0 auto; }
      .rs-copy.copied { color: var(--green); border-color: rgba(110,231,135,.4); }
      .rs-foot { display: flex; flex-wrap: nowrap; gap: 8px; justify-content: flex-end; border-top: 1px solid var(--border); padding-top: 11px; overflow-x: auto; }

      /* Editing someone else's ruleset as an admin — say so up front */
      .rs-admin-note { margin: 0 0 15px; padding: 9px 12px; border-radius: var(--r-sm); font-size: 12.5px; line-height: 1.55; color: var(--amber); background: var(--amber-bg); border: 1px solid rgba(231,176,110,.35); }

      /* Read-only ruleset detail (community inspect) */
      .rs-view-sec { margin-top: 16px; }
      .rs-view-sec > label { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: .05em; color: var(--text-dim); font-weight: 600; margin-bottom: 6px; }
      .rs-view-sec > p { margin: 0; font-size: 13px; line-height: 1.6; white-space: pre-wrap; }
      .rs-view-sec > pre { margin: 0; }
      .rule-view { border: 1px solid var(--border-strong); border-radius: var(--r); padding: 11px 13px; margin-bottom: 9px; background: var(--surface-2); }
      .rule-view:last-child { margin-bottom: 0; }
      .rule-view.off { border-color: rgba(231,176,110,.35); background: var(--amber-bg); }
      .rule-view h5 { margin: 0 0 7px; font-size: 13px; font-weight: 620; }
      .rule-view p { margin: 8px 0 0; font-size: 12.5px; line-height: 1.6; color: var(--text-dim); white-space: pre-wrap; }

      /* ── Info card (orchestrator install) ──────────────────────── */
      .card { border: 1px solid var(--border); border-radius: var(--r-lg); padding: 18px 20px; margin-bottom: 18px; background: linear-gradient(180deg, var(--surface-2), var(--surface)); box-shadow: var(--shadow); }
      .card h3 { margin: 14px 0 6px; font-size: 13.5px; }
      .card h3:first-child { margin-top: 0; }
      .card pre { margin: 6px 0; }
      /* One-click copy on command blocks */
      .codeblock { position: relative; }
      .codeblock > pre { padding-right: 64px; }
      .codeblock > .copy { position: absolute; top: 8px; right: 8px; padding: 3px 10px; font-size: 11px; font-weight: 600; background: var(--surface-3); border: 1px solid var(--border-strong); color: var(--text-dim); border-radius: 6px; box-shadow: none; }
      .codeblock > .copy:hover { background: var(--surface-2); color: #fff; border-color: var(--accent); filter: none; transform: none; }
      .codeblock > .copy.copied { color: var(--green); border-color: rgba(110,231,135,.4); }

      /* ── Per-host install commands (Claude Code / Codex / Cursor) ──
         All three are shown at once — the command differs per host (different
         skills directory, different MCP registration), so a user should copy
         the one matching the agent they actually run. */
      /* minmax(0,1fr) + min-width:0, for the same reason <main> needs it: a grid
         item defaults to min-width:auto, so a one-line command wider than the
         column stretched the grid — and with it the page — instead of scrolling
         inside its own <pre>. */
      .inst-grid { display: grid; grid-template-columns: minmax(0, 1fr); gap: 12px; margin: 8px 0 4px; }
      .inst, .inst > .codeblock, .codeblock { min-width: 0; }
      .inst > label { display: flex; align-items: baseline; flex-wrap: wrap; gap: 8px; font-size: 12.5px; font-weight: 600; color: var(--text); margin-bottom: 5px; }
      .inst > label .inst-dir { font-weight: 400; font-size: 11px; color: var(--muted); font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace; }
      .inst pre { margin: 0; }
      /* Compact per-host copy buttons, for table cells where a full command block
         would blow out the column width. */
      .inst-copy { display: inline-flex; flex-wrap: nowrap; gap: 6px; }
      .inst-copy button { padding: 3px 10px; font-size: 11.5px; }

      /* ── Review stats (admin) ──────────────────────────────────────
         Projects and runs are collapsible: the summary line carries the
         totals, the body holds the per-finding table. */
      .stats-proj { border: 1px solid var(--border); border-radius: var(--r); background: var(--surface); margin-bottom: 10px; box-shadow: var(--shadow); }
      .stats-proj > summary { cursor: pointer; padding: 11px 14px; display: flex; flex-wrap: wrap; align-items: baseline; gap: 6px 14px; font-size: 13px; border-radius: var(--r); }
      .stats-proj > summary:hover { background: var(--surface-2); }
      .stats-proj[open] > summary { border-bottom: 1px solid var(--border); border-radius: var(--r) var(--r) 0 0; }
      .stats-proj > summary::marker { color: var(--muted); }
      .stats-proj-name { font-weight: 620; font-family: "SF Mono", ui-monospace, Menlo, Consolas, monospace; font-size: 12.5px; }
      .stats-sevs { margin-left: auto; font-size: 12px; color: var(--text-dim); white-space: nowrap; }
      .stats-proj > table, .stats-proj > .table-wrap { border: none; border-radius: 0 0 var(--r) var(--r); box-shadow: none; }
      .stats-proj > p { margin: 0; padding: 11px 14px; }
      /* Promote picker: a checkbox per rule, title above its instruction. */
      .promote-row { display: flex; gap: 10px; align-items: flex-start; padding: 8px 10px;
        border: 1px solid var(--border); border-radius: var(--r-sm); margin-bottom: 6px;
        background: var(--surface-2); cursor: pointer; font-weight: 400; }
      .promote-row:hover { border-color: var(--border-strong); }
      .promote-row input { margin-top: 3px; width: auto; }
      /* Rule text can be long and unbroken (a path, a URL): wrap it rather than
         letting it stretch the dialog. */
      .promote-row > span { min-width: 0; overflow-wrap: anywhere; }
      /* A whole collapsible section, so a long drill-down can't bury what follows. */
      .stats-group > summary { cursor: pointer; list-style-position: outside; }
      .stats-group > summary::marker { color: var(--muted); }
      .stats-group > summary > h3 { display: inline; }
      .stats-group > summary:hover > h3 { color: var(--accent-2); }
      /* Compact metric cells: keep combined values on one line, and tint a rate
         so the outliers are findable without reading every number. */
      td.nowrap, th.nowrap { white-space: nowrap; }
      .rate-good { color: var(--green); }
      .rate-mid { color: var(--amber); }
      .rate-low { color: var(--red); }

      /* ── Auth gate ─────────────────────────────────────────────── */
      .auth-gate { position: fixed; inset: 0; background: var(--bg-grad); display: none; align-items: center; justify-content: center; z-index: 200; padding: 20px; }
      .auth-gate.open { display: flex; }
      .auth-card { width: 380px; max-width: 100%; background: var(--surface); border: 1px solid var(--border-strong); border-radius: var(--r-lg); padding: 30px 28px; box-shadow: var(--shadow-lg); }
      .auth-card .auth-brand { display: flex; align-items: center; gap: 10px; margin-bottom: 4px; font-size: 15px; font-weight: 650; }
      .auth-card .auth-brand .brand-badge { width: 30px; height: 30px; border-radius: 9px; background: linear-gradient(135deg, var(--accent-2), var(--accent-strong)); display: inline-flex; align-items: center; justify-content: center; font-size: 17px; box-shadow: 0 4px 12px -2px rgba(31,111,235,.5); }
      .auth-card h2 { text-transform: none; color: var(--text); font-size: 21px; font-weight: 680; margin: 14px 0 18px; letter-spacing: 0; }
      .auth-card .field { margin-bottom: 14px; }
      .auth-card label { font-size: 12px; color: var(--text-dim); display: block; margin-bottom: 5px; font-weight: 500; }
      .auth-card input { width: 100%; box-sizing: border-box; padding: 9px 11px; }
      .auth-card button { width: 100%; margin-top: 6px; padding: 10px; }
    </style>
  </head>
  <body>
    <header>
      <h1><span class="brand-badge">🤖</span>ReviewPilot <span class="brand-sub">持续代码评审</span></h1>
      <div class="token" id="userbar" style="display:none">
        <span class="muted" id="user-email"></span>
        <span class="muted" id="user-handle" title="你的公开用户名(handle)"></span>
        <span class="status" id="user-role"></span>
        <button class="secondary" id="logout">退出登录</button>
      </div>
    </header>
    <div class="layout">
      <nav>
        <div class="nav-group">工作区</div>
        <a href="#tasks" data-view="tasks">任务</a>
        <a href="#rulesets" data-view="rulesets">评审规则集</a>
        <div class="nav-group">账户与接入</div>
        <a href="#account" data-view="account">API Key</a>
        <a href="#usage" data-view="usage">用量统计</a>
        <a href="#gate" data-view="gate" id="nav-gate" style="display:none">评审门禁</a>
        <a href="#users" data-view="users" id="nav-users" style="display:none">用户管理</a>
      </nav>
      <main>
        <p class="muted" id="boot-status"></p>
        <div class="view" id="view-tasks">
          <div class="view-head"><h2>任务</h2></div>
          <div class="sub-head">
            <h3>定时任务</h3>
            <button id="open-schedule-modal">+ 新建定时扫描</button>
          </div>
          <div class="muted" id="schedule-op-error" role="status" aria-live="polite"></div>
          <section id="schedules"><div data-loading>加载中…</div></section>
          <div class="sub-head">
            <h3>一次性任务</h3>
            <button id="open-task-modal">+ 新建任务</button>
          </div>
          <section id="jobs"><div data-loading>加载中…</div></section>
          <section id="detail"></section>
        </div>
        <div class="view" id="view-account">
          <div class="view-head">
            <h2>API Key</h2>
            <button id="open-token-modal">+ 新建令牌</button>
          </div>
          <section id="tokens"><div data-loading>加载中…</div></section>
          <h3>API 与 MCP 接入说明</h3>
          <section id="integrations"></section>
        </div>
        <div class="view" id="view-rulesets">
          <div class="view-head">
            <h2>评审规则集</h2>
            <button id="open-ruleset-modal">+ 新建规则集</button>
          </div>
          <section id="rulesets"><div data-loading>加载中…</div></section>
        </div>
        <div class="view" id="view-usage">
          <div class="view-head">
            <h2>用量统计</h2>
            <div id="usage-buckets">
              <button class="secondary" data-range="7d">近 7 天</button>
              <button class="secondary" data-range="30d">近 30 天</button>
              <button class="secondary" data-range="90d">近 90 天</button>
              <button class="secondary" data-range="365d">近一年</button>
            </div>
          </div>
          <section id="usage"><div data-loading>加载中…</div></section>
        </div>
        <div class="view" id="view-gate">
          <div class="view-head"><h2>评审门禁策略</h2></div>
          <section id="gate"><div data-loading>加载中…</div></section>
        </div>
        <div class="view" id="view-users">
          <div class="view-head"><h2>用户管理</h2></div>
          <section id="users"><div data-loading>加载中…</div></section>
        </div>
      </main>
    </div>

    <!-- Login gate — authentication is delegated to the identity provider -->
    <div class="auth-gate" id="auth-gate">
      <div class="auth-card">
        <div class="auth-brand"><span class="brand-badge">🤖</span>ReviewPilot</div>
        <h2>登录</h2>
        <p class="muted" style="margin:0 0 18px">使用统一身份认证登录。账号与密码由身份提供方(authentik)管理,本平台只负责评审与权限。</p>
        <button type="button" id="auth-login">使用 authentik 登录</button>
        <p class="muted result" id="auth-result"></p>
        <p class="muted result" id="boot-fail"></p>
      </div>
    </div>

    <!-- New scheduled scan modal -->
    <div class="modal-overlay" id="schedule-modal" data-modal>
      <div class="modal">
        <div class="modal-head"><h2>新建定时扫描</h2><button class="close" data-close>×</button></div>
        <form id="schedule-form">
          <div class="field"><label>名称</label><input name="name" placeholder="每日评审" required /></div>
          <div class="field"><label>平台</label><select name="platform">${PLATFORMS.map((p) => `<option>${p}</option>`).join("")}</select></div>
          <div class="field"><label>仓库(owner/repo)</label><input name="repoFullName" placeholder="owner/repo" required /></div>
          <div class="field"><label>分支(逗号分隔;留空 = 全部分支)</label><input name="branches" placeholder="main, develop" /></div>
          <div class="field"><label>执行时间(HH:MM,24 小时制)</label><input name="timeOfDay" placeholder="02:00" required /></div>
          <div class="field"><label>时区(IANA)</label><input name="timezone" value="Asia/Shanghai" /></div>
          <div class="field"><label>回溯小时数(扫描多久以前的提交;默认 24)</label><input name="lookbackHours" type="number" min="1" placeholder="24" /></div>
          <div class="field"><label>评审重点 / 备注(可选 —— 希望评审重点关注什么)</label><textarea name="reviewFocus" rows="3" placeholder="例如：重点关注并发安全、SQL 注入、接口兼容性"></textarea></div>
          <div class="field"><label>引擎(可选)</label><select name="engine"><option value="">(服务端默认)</option>${ENGINES.map((e) => `<option>${e}</option>`).join("")}</select></div>
          <div class="field"><label>飞书 Webhook URL(留空 = 用服务端默认 FEISHU_WEBHOOK_URL)</label><input name="webhookUrl" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/…" /></div>
          <button type="submit">创建定时扫描</button>
          <p class="muted result" id="schedule-result"></p>
        </form>
      </div>
    </div>

    <!-- New review task modal -->
    <div class="modal-overlay" id="task-modal" data-modal>
      <div class="modal">
        <div class="modal-head"><h2>新建评审任务</h2><button class="close" data-close>×</button></div>
        <form id="task-form">
          <div class="field"><label>平台</label><select name="platform">${PLATFORMS.map((p) => `<option>${p}</option>`).join("")}</select></div>
          <div class="field"><label>仓库(owner/repo)</label><input name="repoFullName" placeholder="owner/repo" required /></div>
          <div class="field"><label>Clone URL(可选 —— 留空则由仓库推导)</label><input name="cloneUrl" placeholder="https://github.com/owner/repo.git" /></div>
          <div class="field"><label>Pull Request 编号</label><input name="prNumber" type="number" min="1" placeholder="123" required /></div>
          <div class="field"><label>引擎(可选)</label><select name="engine"><option value="">(服务端默认)</option>${ENGINES.map((e) => `<option>${e}</option>`).join("")}</select></div>
          <button type="submit">开始评审</button>
          <p class="muted result" id="task-result"></p>
        </form>
      </div>
    </div>

    <!-- New personal access token modal -->
    <div class="modal-overlay" id="token-modal" data-modal>
      <div class="modal">
        <div class="modal-head"><h2>新建个人访问令牌</h2><button class="close" data-close>×</button></div>
        <form id="token-form">
          <div class="field"><label>名称</label><input name="name" placeholder="ci / my-laptop" required /></div>
          <button type="submit">创建令牌</button>
          <p class="muted result" id="token-result"></p>
        </form>
      </div>
    </div>

    <!-- Create / edit review ruleset modal -->
    <div class="modal-overlay" id="ruleset-modal" data-modal>
      <div class="modal">
        <div class="modal-head"><h2 id="ruleset-modal-title">新建规则集</h2><button class="close" data-close>×</button></div>
        <form id="ruleset-form">
          <p class="rs-admin-note" id="ruleset-owner-note" hidden></p>
          <input type="hidden" name="id" />
          <input type="hidden" name="project" />
          <div class="field"><label>名称</label><input name="name" placeholder="我的严格规则" required /></div>
          <div class="field"><label>项目(git 仓库地址或 host/owner/repo,留空 = 适用所有项目)</label><input name="projectLabel" placeholder="github.com/acme/app" /></div>
          <div class="field"><label>描述</label><input name="description" placeholder="一句话说明这套规则" /></div>
          <div class="field"><label>可见性</label><select name="visibility"><option value="private">私有(仅自己,安装需令牌)</option><option value="public">公开(社区可见可安装)</option></select></div>
          <div class="field"><label>评审语言(留空 = 跟随使用者)</label><input name="language" placeholder="中文" /></div>
          <div class="field"><label>评审重点</label><input name="focus" placeholder="例如:并发安全、SQL 注入、接口兼容性" /></div>
          <div class="field"><label>通用规则 / 始终生效(markdown,逐条写)</label><textarea name="instructions" rows="5" placeholder="- 禁止提交 console.log&#10;- DB 写操作必须有索引佐证&#10;- 公共 API 变更需向后兼容"></textarea></div>
          <div class="field">
            <label>按需规则(仅当改动命中选择器时加载)</label>
            <p class="muted" style="margin:.2rem 0 .4rem">选择器留空 = 始终生效。匹配在本地完成,代码不会上传。多个值用逗号分隔。</p>
            <p class="muted" style="margin:.2rem 0 .4rem">规则多了不会拖慢评审:每次评审加载<b>排名靠前的 40 条</b>,这是<b>三层共享</b>的总预算 —— <b>项目必选规则</b>、<b>你自己的</b>(含私有)、<b>同项目其他同事的</b>(以及你点名借用的他人公开规则)。每层各有<b>保底名额</b>(约 1/3),所以谁的规则都挤不掉另一层;层内按<b>命中数</b>排序,<b>新规则</b>与<b>命中多的</b>(真抓到过问题)优先,命中数由评审自动累计。长期不命中的会沉底但<b>不会被删除、也不会被永久跳过</b>:每天轮换一批进入试用名额,所以每条规则都有机会重新证明自己(存量老规则同理)。</p>
            <div id="rs-rules"></div>
            <button type="button" id="rs-add-rule" class="secondary">+ 添加规则</button>
          </div>
          <button type="submit">保存</button>
          <p class="muted result" id="ruleset-result"></p>
        </form>
      </div>
    </div>

    <!-- Read-only ruleset detail: anyone may inspect a community ruleset in full -->
    <div class="modal-overlay" id="rs-view-modal" data-modal>
      <div class="modal" style="width:720px">
        <div class="modal-head"><h2 id="rs-view-title">规则集详情</h2><button class="close" data-close>×</button></div>
        <div id="rs-view-body"></div>
      </div>
    </div>

    <!-- Promote personal rules into a project's mandatory ruleset (admins) -->
    <div class="modal-overlay" id="promote-modal" data-modal>
      <div class="modal" style="width:720px">
        <div class="modal-head"><h2 id="promote-title">提升为项目必选规则</h2><button class="close" data-close>×</button></div>
        <p class="muted" id="promote-note"></p>
        <form id="promote-form">
          <div class="field">
            <label>目标项目</label>
            <input name="project" placeholder="github.com/acme/app" />
            <label style="display:flex;gap:.4rem;align-items:center;margin-top:.4rem"><input type="checkbox" name="global" style="width:auto" />提升为<b>全局必选</b>(所有项目的每次 review 都检查,无需填项目)</label>
          </div>
          <div class="field">
            <label>选择要提升的规则</label>
            <p class="muted" style="margin:.2rem 0 .4rem">被提升的规则会<b>复制</b>一份进该项目的必选规则集:此后对该项目的<b>每个人</b>生效,且不再受原作者的编辑或停用影响。原作者会记录在这条规则上。已停用的规则不能提升。</p>
            <div id="promote-rules"></div>
          </div>
          <button type="submit">提升所选规则</button>
          <p class="muted result" id="promote-result"></p>
        </form>
      </div>
    </div>

    <!-- Scheduled-scan result detail modal -->
    <div class="modal-overlay" id="scan-modal" data-modal>
      <div class="modal" style="width:780px">
        <div class="modal-head"><h2 id="scan-modal-title">扫描结果</h2><button class="close" data-close>×</button></div>
        <div id="scan-modal-body"></div>
      </div>
    </div>

    <script>
      const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
      ${inlineRenderFns}

      // Copy arbitrary text, falling back to a throwaway textarea where the
      // async clipboard API is unavailable (non-secure origins, old Safari).
      async function copyPlain(text) {
        try { await navigator.clipboard.writeText(text); return; } catch {}
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.cssText = "position:fixed;top:0;left:0;opacity:0";
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand("copy"); } catch {}
        ta.remove();
      }
      // Flash "已复制" on a copy button, then restore its label.
      function flashCopied(btn) {
        const label = btn.textContent;
        btn.textContent = "已复制"; btn.classList.add("copied");
        setTimeout(() => { btn.textContent = label; btn.classList.remove("copied"); }, 1500);
      }
      // Wire every [data-copy] button under \`root\` to copy its attribute value.
      function bindCopyButtons(root) {
        if (!root) return;
        root.querySelectorAll("[data-copy]").forEach((b) => {
          b.onclick = async () => { await copyPlain(b.getAttribute("data-copy")); flashCopied(b); };
        });
      }

      // Wrap every <pre> under \`root\` with a one-click "复制" button (idempotent).
      function addCopyButtons(root) {
        if (!root) return;
        root.querySelectorAll("pre").forEach((pre) => {
          if (pre.parentElement && pre.parentElement.classList.contains("codeblock")) return;
          const wrap = document.createElement("div");
          wrap.className = "codeblock";
          pre.parentNode.insertBefore(wrap, pre);
          wrap.appendChild(pre);
          const btn = document.createElement("button");
          btn.type = "button"; btn.className = "copy"; btn.textContent = "复制";
          btn.onclick = async () => {
            // data-copy wins: a command block displays an abbreviated token
            // but must copy the real one.
            const text = pre.dataset.copy || pre.innerText;
            try { await navigator.clipboard.writeText(text); }
            catch {
              const r = document.createRange(); r.selectNodeContents(pre);
              const s = getSelection(); s.removeAllRanges(); s.addRange(r);
              try { document.execCommand("copy"); } catch {}
              s.removeAllRanges();
            }
            btn.textContent = "已复制"; btn.classList.add("copied");
            setTimeout(() => { btn.textContent = "复制"; btn.classList.remove("copied"); }, 1500);
          };
          wrap.appendChild(btn);
        });
      }

      // Wrap every bare <table> under \`root\` in a horizontal-scroll container so
      // wide tables never push the whole page sideways on narrow viewports (idempotent).
      function wrapTables(root) {
        if (!root) return;
        root.querySelectorAll("table").forEach((t) => {
          if (t.parentElement && t.parentElement.classList.contains("table-wrap")) return;
          const w = document.createElement("div");
          w.className = "table-wrap";
          t.parentNode.insertBefore(w, t);
          w.appendChild(t);
        });
      }

      // --- session auth: JWT in localStorage, sent as Bearer header ---
      let me = null;
      // When true, roles are managed by the identity provider (OIDC group sync);
      // the local role editor is hidden and roles are shown read-only.
      let rolesManagedExt = false;
      const ROLE_LABEL = { viewer: "游客(只读)", member: "成员(可写)", admin: "管理员" };
      // 会话代际。只由 setToken 自增 —— 它是这个页面换会话的唯一一道门
      // (OIDC 回跳落地、登出、api() 吃到 401、init() 被明确拒绝,四处都走它),
      // 所以自增写在那个函数体里而不是写在调用点上:以后多一个调用点也不会漏。
      //
      // 它只认本页自己换会话。另一个标签页直接改 rp_session 不会让它动,那一种
      // 由 init() 重试循环里的 token() !== sent 接着管 —— 两者覆盖集不同,见该
      // 处注释。
      let _sessionGen = 0;
      function token() { return localStorage.getItem("rp_session") || ""; }
      function setToken(t) { _skillTokCache.invalidate(); _sessionGen += 1; if (t) localStorage.setItem("rp_session", t); else localStorage.removeItem("rp_session"); }
      function canWrite() { return me && (me.role === "member" || me.role === "admin"); }
      function isAdmin() { return me && me.role === "admin"; }
      function headers(extra) {
        const h = Object.assign({}, extra || {});
        const t = token();
        if (t) h["Authorization"] = "Bearer " + t;
        return h;
      }
      function sessionAlive(g) { return g === _sessionGen; }
      // 代际丢弃用的错误。message 故意和 api() 的 401 用同一个字:这个页面里的
      // 守卫比的就是它,而它们在两种情形下要做的事完全一样 —— 什么都别说,直接
      // 返回。真正要把两者分开的只有 init() 的引导循环,它比的是 sessionStale
      // 这个自有属性,不是字面。
      //
      // 沿着这条路到达那些守卫时,登录门已经盖住页面 —— 但这是一段**论证**,不
      // 是结构保证:把代际顶上去的 setToken 调用,除了换成新令牌的那一处(OIDC
      // 回跳落地,在 init() 的第一句,那时页面还没有任何在途请求),其余都同时
      // 升起了登录门。哪天有人在别处新增一处换成新令牌的 setToken,这段论证就
      // 不再成立,十几处没有守卫的写路径 sink 会在门还没盖上时显示出来。
      function staleSession() {
        const e = new Error("unauthorized");
        e.sessionStale = true;
        return e;
      }
      async function api(path, opts) {
        const o = Object.assign({}, opts || {});
        o.headers = headers(o.headers);
        // 这次请求属于哪一代会话。o.headers 里的 Bearer 此刻已经定死,下面两个
        // await 期间页面要是换了会话,回来的答案就属于一个已经不在的会话。
        const g = _sessionGen;
        const res = await fetch(path, o);
        // 检查点一,必须排在 401 分支**之前**:一个迟到的 401 走进下面那一行,
        // 会把 storage 里那个**更新**的会话 setToken("") 掉,顺带升起登录门 ——
        // 丢掉的是读者刚刚拿到的登录状态。
        if (!sessionAlive(g)) throw staleSession();
        if (res.status === 401) { setToken(""); me = null; applyMe(); showAuth(); throw new Error("unauthorized"); }
        if (!res.ok) {
          let detail = "";
          try { detail = (await res.json()).error || ""; } catch {}
          console.error("api failed", path, res.status, detail); // raw text: console only
          throw new Error(httpErrorMessage(res.status, detail, path));
        }
        if (res.status === 204) return null;
        // A 2xx whose body is not JSON: a reverse proxy, a WAF, a captive
        // portal. V8 puts the first ten characters of that body into the
        // SyntaxError's message, and 16 places in this file put e.message
        // straight on screen (6 alert, 7 out.textContent, and 3 through
        // scheduleOpText — #schedules' inline write buttons) — so the parse
        // failure, not just the HTTP failure, is a channel the response body
        // can travel out on. A fixed string carrying no fragment of it, the
        // same discipline httpErrorMessage's 5xx branch follows. No status is
        // interpolated either: this text reaches all 16 sinks verbatim.
        // The await has to be INSIDE the try, or the rejection escapes it:
        // returning the promise would hand the caller an un-caught rejection.
        // The parsed value is held in a local and handed back below rather
        // than returned from here, which changes nothing about that.
        let data;
        try { data = await res.json(); }
        catch { throw new Error("响应格式异常:服务返回的内容不是合法 JSON"); }
        // 检查点二。fetch 落定只说明响应头到了,正文是在 res.json() 里读完的 ——
        // 那一段才是数据真正到手的时刻,所以交给调用方之前最后再比一次。
        if (!sessionAlive(g)) throw staleSession();
        return data;
      }
      async function load(path, fallback) {
        try { return await api(path); } catch { return fallback; }
      }

      // --- auth gate (login delegated to the OIDC provider) ---
      const gate = document.getElementById("auth-gate");
      function showAuth() { gate.classList.add("open"); }
      function hideAuth() { gate.classList.remove("open"); }
      // The server (app.ts) drives the OIDC handshake and redirects back with the
      // session token in the URL fragment; clicking just leaves to /api/auth/oidc/login.
      document.getElementById("auth-login").onclick = () => {
        window.location.href = "/api/auth/oidc/login";
      };
      // Consume an OIDC redirect result delivered in the URL fragment:
      //   #rp_session=<jwt>  → store + clean URL;  #oidc_error=<msg> → show it.
      function consumeAuthFragment() {
        const h = location.hash.slice(1);
        if (!h) return;
        const p = new URLSearchParams(h);
        const tok = p.get("rp_session");
        const err = p.get("oidc_error");
        if (tok) {
          setToken(tok);
          history.replaceState(null, "", location.pathname + location.search);
        } else if (err) {
          document.getElementById("auth-result").textContent = "✗ " + err;
          history.replaceState(null, "", location.pathname + location.search);
        }
      }
      document.getElementById("logout").onclick = () => {
        setToken(""); me = null; applyMe(); showAuth();
      };

      // Reflect the signed-in user: header badge, admin-only nav, write controls.
      function applyMe() {
        const bar = document.getElementById("userbar");
        if (me) {
          bar.style.display = "";
          // Prefer the IdP display name; fall back to a real email, else the handle.
          const realEmail = me.email && !me.email.endsWith("@users.noreply.local") ? me.email : "";
          document.getElementById("user-email").textContent = me.name || realEmail || ("@" + me.handle);
          document.getElementById("user-handle").textContent = me.handle ? "@" + me.handle : "";
          const rb = document.getElementById("user-role");
          rb.textContent = ROLE_LABEL[me.role] || me.role;
          rb.className = "status role-" + me.role;
          document.getElementById("nav-users").style.display = isAdmin() ? "" : "none";
          document.getElementById("nav-gate").style.display = isAdmin() ? "" : "none";
          document.getElementById("open-schedule-modal").style.display = canWrite() ? "" : "none";
          document.getElementById("open-task-modal").style.display = canWrite() ? "" : "none";
        } else {
          bar.style.display = "none";
        }
      }

      // --- modal helpers ---
      function openModal(id) {
        const m = document.getElementById(id);
        m.classList.add("open");
        m.querySelector("input, select, textarea")?.focus(); // keyboard users land in the form
      }
      function closeModal(id) { document.getElementById(id).classList.remove("open"); }
      document.getElementById("open-schedule-modal").onclick = () => openModal("schedule-modal");
      document.getElementById("open-task-modal").onclick = () => openModal("task-modal");
      document.getElementById("open-token-modal").onclick = () => {
        document.getElementById("token-result").textContent = "";
        openModal("token-modal");
      };
      document.querySelectorAll("[data-modal]").forEach((ov) => {
        ov.addEventListener("click", (e) => { if (e.target === ov) ov.classList.remove("open"); });
        ov.querySelectorAll("[data-close]").forEach((b) => (b.onclick = () => ov.classList.remove("open")));
      });
      // Esc closes any open modal.
      document.addEventListener("keydown", (e) => {
        if (e.key === "Escape")
          document.querySelectorAll(".modal-overlay.open").forEach((o) => o.classList.remove("open"));
      });

      // --- view routing (sidebar + hash) ---
      function showView(name) {
        // No identity, no protected view. Two states reach here that way: boot
        // has not finished (or failed) and the gate is up, or the reader just
        // logged out. In both, every renderX below would paint a NON-ADMIN
        // version of an admin's page — #usage headed with the per-user wording
        // at an administrator is the symptom this guard was opened on — and
        // would fire its requests carrying a token the page has no identity
        // for. The early return also stops rp_view from being overwritten, so
        // a half-booted session cannot rewrite where the NEXT one opens.
        //
        // One gate here rather than a flag at each call site: the renderX
        // calls below and the hashchange listener are all downstream of it.
        // Nothing is undone — whichever view was active stays active under the
        // gate, and init() replays location.hash once an identity arrives.
        if (!me) return;
        // The hash is the source of truth so refresh restores the page. Form:
        //   "<view>" or "<view>/<sub>" (tasks/<jobId> keeps an open job detail).
        // Merged views keep old hashes working via aliases:
        //   schedules/dashboard → tasks · integrations → account
        const [rawView, sub] = String(name || "").split("/");
        // "stats" merged into "usage": the two pages showed the same per-user
        // table, so the old hash now lands on the combined page.
        const alias = { schedules: "tasks", dashboard: "tasks", integrations: "account", stats: "usage" };
        const mapped = alias[rawView] || rawView;
        const valid = ["tasks", "account", "rulesets", "usage", "users", "gate"];
        const view = valid.includes(mapped) ? mapped : "tasks";
        localStorage.setItem("rp_view", view); // fallback for a bare URL (no hash)
        document.querySelectorAll(".view").forEach((v) => v.classList.remove("active"));
        document.getElementById("view-" + view)?.classList.add("active");
        document.querySelectorAll("nav a").forEach((a) =>
          a.classList.toggle("active", a.getAttribute("data-view") === view));
        if (view === "account") { renderTokens(); renderIntegrations(); }
        if (view === "users") renderUsers();
        if (view === "usage") renderUsage();
        if (view === "rulesets") renderRulesets();
        if (view === "gate") renderGate();
        if (view === "tasks") {
          if (sub) showJob(sub);                       // restore the open job detail
          else { const d = document.getElementById("detail"); if (d) d.innerHTML = ""; }
        }
      }
      window.addEventListener("hashchange", () => showView(location.hash.slice(1)));

      // 任务列表一次最多取多少条。表脚那句「最多显示最近 N 条」说的就是它,所以
      // 它必须和 loadJobs 里那条请求串上的数字一字不差。两处对不上,不靠人记得 ——
      // build.test.mjs 里有一组断言专门盯着这两处的一致性。
      const JOBS_LIMIT = 50;

      function renderJobs(jobs) {
        const host = document.querySelector("#jobs");
        host.innerHTML = jobsTableHtml(jobs, { canWrite: canWrite(), now: Date.now(), limit: JOBS_LIMIT });
        wrapTables(host);
        document.querySelectorAll('#jobs tr[data-job]').forEach((tr) => {
          // Drive the hash so an open job detail is restored on refresh.
          tr.onclick = () => { location.hash = "tasks/" + tr.getAttribute("data-job"); };
        });
      }

      // Replace the list with an error bar. When the bar is already up, only
      // its wording changes — no DOM rebuild, so repeated failures neither
      // flicker nor steal focus. The wording goes in as textContent, never as
      // HTML. A later successful render replaces the whole block.
      function showJobsError(err) {
        if (!document.getElementById("jobs-error")) {
          document.querySelector("#jobs").innerHTML = jobsErrorBarHtml("jobs");
          document.getElementById("jobs-error-retry").onclick = () => {
            jobsFailStreak = 0; jobsSkipUntil = 0; loadJobs();
          };
        }
        document.getElementById("jobs-error-text").textContent = jobsErrorText(err, "jobs");
      }

      // #detail's failure used to be indistinguishable from "nothing is open":
      // load() swallowed the error, handed back null, and the panel was emptied
      // -- the very same blank showView leaves on a view switch. On the 5s
      // refresh() tick that meant an open task quietly vanished mid-read.
      //
      // The bar replaces the panel whole. Keeping the last good detail on
      // screen under the bar for a 5xx (and replacing it only for a 4xx) is a
      // real improvement and a larger change than this one -- it needs an
      // ownership marker on the rendered detail so a bar from task A is not
      // left over task B. It is its own pool item, not something skipped here.
      async function showJob(id) {
        const el = document.getElementById("detail");
        let job;
        try {
          // encodeURIComponent because the id comes off location.hash: a "?" or
          // "#" in it would cut the request path short, and a space or a
          // non-ASCII character would be left for the browser to guess at. It
          // stops the request being built WRONG; it is not an injection guard
          // (escaping on the way out is esc()'s job and is untouched). Server
          // ids are [A-Za-z0-9_-] and pass through byte for byte.
          // (Spelled without parentheses on purpose: build.test.mjs counts the
          // literal f-e-t-c-h-( in the built page to keep api() the only HTTP
          // gate, and that count does not strip comments.)
          job = await api("/api/jobs/" + encodeURIComponent(id));
        } catch (e) {
          // An "unauthorized" reaching here means the session this request was
          // made under is over — api() took a 401 itself, or it refused an
          // answer whose session had already been replaced (the argument for
          // why the login gate is up on that route too is at staleSession).
          // Either way a banner would sit under the overlay saying nothing
          // useful. The
          // panel is also EMPTIED here, which the other sections do not do:
          // what is on screen is the previous session's task -- its findings,
          // its logs, its repo -- and whoever reaches this browser next must
          // not be left reading it.
          if (e && e.message === "unauthorized") { el.innerHTML = ""; return; }
          console.error(e);                        // already redacted; see api()
          // Built once, then only rewritten. showJob sits on the refresh()
          // tick, so rebuilding the bar every 5s would take the retry button
          // out from under a finger and put it out of a keyboard's reach.
          if (!document.getElementById("job-detail-error")) {
            el.innerHTML = jobsErrorBarHtml("job-detail");
          }
          // Wording AND handler are rewritten on every failure, including the
          // ones that found the bar already up: open task A, fail, open task B,
          // fail -- the guard above keeps A's bar, so A's id would stay captured
          // in the old handler and "重试" would fetch the task the reader left.
          // Retrying calls showJob(id) rather than refresh(): refresh() would
          // also re-run the schedules and jobs loads, which did not fail.
          document.getElementById("job-detail-error-text").textContent = jobDetailErrorText(e);
          document.getElementById("job-detail-error-retry").onclick = () => showJob(id);
          return;
        }
        const findings = (job.findings || []).map((f) =>
          \`<li>\${sevBadge(f.severity)} <code>\${esc(f.filePath)}\${f.line ? ":" + esc(f.line) : ""}</code> — <b>\${esc(f.title)}</b><br/><span class="muted">\${esc(f.detail || "")}</span>\${f.suggestion ? "<br/>💡 " + esc(f.suggestion) : ""}</li>\`
        ).join("");
        const retry = (job.status === "failed" && canWrite()) ? \`<button id="retry">重试任务</button>\` : "";
        el.innerHTML =
          \`<h2>任务 \${esc(job.id)} \${retry}</h2>\` +
          \`<p class="muted">引擎 \${esc(job.engine)} · 状态 \${esc(jobStatusLabel(job.status))} · 进度 \${Number(job.progress)||0}%\${jobErrorHtml(job.error)}</p>\` +
          \`<h3>问题(\${(job.findings||[]).length})</h3><ul>\${findings || "<li class='muted'>无</li>"}</ul>\` +
          \`<h3>日志</h3><pre>\${jobLogsHtml(job.logs)}</pre>\`;
        const rb = document.getElementById("retry");
        if (rb) rb.onclick = async () => {
          try { await api("/api/jobs/" + id + "/retry", { method: "POST" }); refresh(); }
          catch (e) { alert(e.message); }
        };
      }

      document.getElementById("task-form").onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        const out = document.getElementById("task-result");
        const btn = f.querySelector('button[type="submit"]');
        const label = btn.textContent;
        btn.disabled = true; btn.textContent = "提交中…"; out.textContent = "";
        try {
          const payload = {
            platform: f.platform.value,
            repoFullName: f.repoFullName.value,
            prNumber: Number(f.prNumber.value),
          };
          if (f.cloneUrl.value) payload.cloneUrl = f.cloneUrl.value;
          if (f.engine.value) payload.engine = f.engine.value;
          await api("/api/tasks", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          f.reset();
          closeModal("task-modal");
          await refresh();
        } catch (e) { out.textContent = "✗ " + e.message; }
        finally { btn.disabled = false; btn.textContent = label; }
      };

      // #schedules 行内写操作(立即运行 / 启用 / 停用 / 删除)失败时的提示。
      //
      // 节点在页面骨架里常驻,而且就在 #schedules 外面,所以 loadSchedules 每
      // 5 秒整块重写 #schedules.innerHTML 碰不到它 ——「提示扛得住轮询」在这里
      // 是结构上成立的,不靠任何「已经有了就别重建」的判断。那种判断(showJobsError
      // 与 showSchedulesError 用的那种)只拦得住重建,拦不住被整块覆盖,放在
      // #schedules 里面救不回来。
      //
      // 不判空、直接用:这个节点是静态骨架的一部分,不是任何一次渲染的产物;
      // build.test.mjs 有一条断言钉住产物里这个 id 恰好出现一处(那条断言
      // 按字面量搜,所以这里只提它、不复述那个字面量)。
      //
      // 写入一律 textContent:4xx 分支带的是服务端自己的文案。这条链路没有任何
      // innerHTML 写入点 —— 提示条不带重试按钮,所以连骨架 HTML 都不需要。
      function clearScheduleOpError() {
        document.getElementById("schedule-op-error").textContent = "";
      }
      function showScheduleOpError(err, op) {
        document.getElementById("schedule-op-error").textContent = scheduleOpText(err, op);
      }

      function renderSchedules(schedules) {
        const rows = schedules.map((s) => {
          const branches = (s.branches && s.branches.length) ? s.branches.join(", ") : "(全部)";
          const status = s.running
            ? '<span class="status running">⏳ 运行中</span>'
            : esc(s.lastResult || "—");
          const writeActions = canWrite() ? \`
              <button class="secondary" data-run="\${esc(s.id)}"\${s.running ? " disabled" : ""}>\${s.running ? "运行中…" : "立即运行"}</button>
              <button class="secondary" data-toggle="\${esc(s.id)}" data-enabled="\${s.enabled}">\${s.enabled ? "停用" : "启用"}</button>
              <button class="secondary" data-del="\${esc(s.id)}">删除</button>\` : "";
          return \`<tr>
            <td class="clip" title="\${esc(s.name)}">\${esc(s.name)}\${s.enabled ? "" : ' <span class="muted">(已停用)</span>'}</td>
            <td class="clip"><code title="\${esc(s.repoFullName)}">\${esc(s.repoFullName)}</code></td>
            <td class="clip" title="\${esc(branches)}">\${esc(branches)}</td>
            <td>\${esc(s.timeOfDay)} \${esc(s.timezone)}</td>
            <td>\${esc(s.delivery && s.delivery.type || "")}</td>
            <td class="muted">\${status}</td>
            <td class="actions">
              <span class="btn-row"><button class="secondary" data-view-id="\${esc(s.id)}">查看</button>\${writeActions}</span>
            </td>
          </tr>\`;
        }).join("");
        document.querySelector("#schedules").innerHTML =
          schedules.length
            ? \`<table><thead><tr><th>名称</th><th>仓库</th><th>分支</th><th>时间</th><th>推送</th><th>上次结果</th><th class="actions">操作</th></tr></thead><tbody>\${rows}</tbody></table>\`
            : \`<p class="muted">暂无定时扫描。\${canWrite() ? "点上方 <b>+ 新建定时扫描</b>。" : ""}至少配置一个后,每日调度才会运行。</p>\`;
        wrapTables(document.querySelector("#schedules"));
        document.querySelectorAll('#schedules [data-run]').forEach((b) => {
          b.onclick = async () => {
            // 每次操作开头清掉上一次的提示。必须有:提示条在 #schedules 外面,
            // 轮询永远不会替它收走,第一次失败、第二次成功之后它会一直挂着
            // 「…失败」。这是把节点放到 #schedules 外面换来的代价。
            clearScheduleOpError();
            b.disabled = true; b.textContent = "运行中…";
            try { await api("/api/schedules/" + b.getAttribute("data-run") + "/run", { method: "POST" }); await refresh(); }
            catch (e) {
              // 按钮态先回滚,再决定说不说话:无论哪种失败,按钮都不能停在
              // disabled 的「运行中…」上。守卫只负责决定说不说话。
              b.disabled = false; b.textContent = "立即运行";
              if (e && e.message === "unauthorized") return;
              showScheduleOpError(e, "run");
            }
          };
        });
        document.querySelectorAll('#schedules [data-toggle]').forEach((b) => {
          b.onclick = async () => {
            clearScheduleOpError();
            // 一个具名常量,两处读:请求体里送的目标状态,和失败时说「启用」
            // 还是「停用」,必须是同一个判断(r_a732985b)。各自内联一份
            // getAttribute 的话,哪天有人改了其中一处,提示会说反。
            const turningOn = b.getAttribute("data-enabled") !== "true";
            try {
              await api("/api/schedules/" + b.getAttribute("data-toggle"), {
                method: "PUT", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ enabled: turningOn }),
              });
              await refresh();
            } catch (e) {
              if (e && e.message === "unauthorized") return;
              showScheduleOpError(e, turningOn ? "enable" : "disable");
            }
          };
        });
        document.querySelectorAll('#schedules [data-del]').forEach((b) => {
          b.onclick = async () => {
            // 清提示排在确认框之后:按了「取消」什么都没发生,上一条失败提示
            // 描述的仍是事实,不该被一次取消掉的操作抹掉。
            if (!confirm("确定删除该定时扫描?")) return;
            clearScheduleOpError();
            try { await api("/api/schedules/" + b.getAttribute("data-del"), { method: "DELETE" }); await refresh(); }
            catch (e) {
              if (e && e.message === "unauthorized") return;
              showScheduleOpError(e, "del");
            }
          };
        });
        document.querySelectorAll('#schedules [data-view-id]').forEach((b) => {
          b.onclick = () => showScanDetail(b.getAttribute("data-view-id"));
        });
      }

      // #scan-modal-body, one scheduled scan's own result.
      //
      // What this used to do: await load("/api/schedules/" + id, null), and
      // load() hands its fallback back on ANY failure -- a 401, a 5xx, a body
      // that is not JSON, the network being down. The guard below it then read
      // "if (!s || !s.lastScan)" and said "尚无扫描结果（还没成功跑过
      // 一次）" -- a positive, confident statement, and for a scan that has in
      // fact been running every day it is a statement that is simply false.
      // "the load failed" and "this scan really has never run" were one
      // branch; telling them apart needs the exception object itself.
      async function showScanDetail(id) {
        const body = document.getElementById("scan-modal-body");
        const title = document.getElementById("scan-modal-title");
        let s;
        try {
          // No encodeURIComponent here, unlike showJob: that id comes off
          // location.hash, this one comes from the data-view-id the page
          // itself rendered into the #schedules table. If that source ever
          // changes, this line has to be thought through again.
          s = await api("/api/schedules/" + id);
        } catch (e) {
          // No bar on an "unauthorized", and there are two routes to one now:
          // api() took a 401 itself, or it refused an answer whose session had
          // already been replaced (staleSession carries the argument for why
          // the login gate is up on that route too). Under either, .auth-gate
          // is z-index 200, inset:0 and opaque while .modal-overlay is only
          // 100 -- a banner painted under it is one the reader cannot see,
          // and its 重试 could earn nothing but a second refusal.
          //
          // But this branch MUST clear, which a bare "return;" would not do:
          // closeModal only removes the "open" class, it does not touch what
          // is inside. So the previous scan's repo, its branches and every
          // finding are still sitting in #scan-modal-body, with that scan's
          // name still on the title -- and the session that was allowed to
          // read them has just ended.
          if (e && e.message === "unauthorized") { body.innerHTML = ""; title.textContent = "扫描结果"; return; }
          // The name was not fetched this time, and the id is an internal
          // string the reader has never seen; the bar below says which
          // section failed.
          title.textContent = "扫描结果";
          body.innerHTML = jobsErrorBarHtml("scan-detail");
          document.getElementById("scan-detail-error-text").textContent = scanDetailErrorText(e);
          // Rebound on EVERY failure, because the id is this call's own: open
          // A, fail, open B, fail -- 重试 has to ask for B, the scan the
          // reader is looking at.
          //
          // No build-once "if (!document.getElementById(...))" guard like
          // showJob's, and NOT because that guard is harmless here: showJob
          // needs it because showJob sits on refresh()'s 5s tick, where
          // rebuilding the bar every beat takes 重试 out from under a finger
          // and out of a keyboard's reach. showScanDetail is driven by one
          // click on the 查看 button in #schedules and refresh() never calls
          // it, so two failures always have a human action between them and
          // there is no focus to take away. Copying showJob's reasoning over
          // would be writing down a reason that does not hold here.
          document.getElementById("scan-detail-error-retry").onclick = () => showScanDetail(id);
          openModal("scan-modal");
          return;
        }
        title.textContent = "扫描结果 · " + s.name;
        // One thing only now, and it is true: the load succeeded and this
        // scan really has not run yet.
        if (!s.lastScan) {
          body.innerHTML = '<p class="muted">尚无扫描结果（还没成功跑过一次）。</p>';
          openModal("scan-modal");
          return;
        }
        const r = s.lastScan;
        const head = \`<p class="muted">\${esc(r.repoFullName)} · \${esc(r.date)} · 共 \${r.totalFindings} 个问题，\${r.branches.length} 个分支</p>\`;
        const sections = (r.branches || []).map((b) => {
          if (b.error) {
            // sev-major 在这里借的是 --amber 那个配色,不是严重度:走到这一支的分支根本没有 findings,也就没有 severity。和 sevBadge 产出的同名 class 只是撞了色,别把它读成「这个分支是严重级」。本轮已拍板:维持现状,不换类名。它已有逐字守护 —— 其中包括 test/dom-scan-detail.test.mjs 里「扫描详情的严重度标签是中文,class 没变」那条用例对这整个 span 的断言,以及 test/baseline-scan-detail.mjs 里 BORROWED 的那几条。
            return \`<h3>\${esc(b.branch)} <span class="muted">(\${b.commitCount} 个提交)</span> — <span class="sev sev-major">⚠️ 评审失败</span></h3>\${scanBranchErrorHtml(b.error)}\`;
          }
          const items = (b.findings || []).map((f) =>
            \`<li>\${sevBadge(f.severity)} <code>\${esc(f.filePath)}\${f.line ? ":" + esc(f.line) : ""}</code> — <b>\${esc(f.title)}</b><br/><span class="muted">\${esc(f.detail || "")}</span>\${f.suggestion ? "<br/>💡 " + esc(f.suggestion) : ""}</li>\`
          ).join("");
          return \`<h3>\${esc(b.branch)} <span class="muted">(\${b.commitCount} 个提交)</span> — \${(b.findings||[]).length} 个问题</h3><ul>\${items || "<li class='muted'>无</li>"}</ul>\`;
        }).join("");
        body.innerHTML = head + (sections || '<p class="muted">今日无改动。</p>');
        openModal("scan-modal");
      }

      document.getElementById("schedule-form").onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        const out = document.getElementById("schedule-result");
        const btn = f.querySelector('button[type="submit"]');
        const label = btn.textContent;
        btn.disabled = true; btn.textContent = "创建中…"; out.textContent = "";
        try {
          const payload = {
            name: f.name.value,
            platform: f.platform.value,
            repoFullName: f.repoFullName.value,
            branches: f.branches.value.split(",").map((s) => s.trim()).filter(Boolean),
            timeOfDay: f.timeOfDay.value,
            timezone: f.timezone.value || "UTC",
            delivery: { type: "feishu", webhookUrl: f.webhookUrl.value },
          };
          if (f.lookbackHours.value) payload.lookbackHours = Number(f.lookbackHours.value);
          if (f.reviewFocus.value.trim()) payload.reviewFocus = f.reviewFocus.value.trim();
          if (f.engine.value) payload.engine = f.engine.value;
          await api("/api/schedules", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          f.reset(); f.timezone.value = "Asia/Shanghai";
          closeModal("schedule-modal");
          await refresh();
        } catch (e) { out.textContent = "✗ " + e.message; }
        finally { btn.disabled = false; btn.textContent = label; }
      };

      // --- Account: skill-access token + personal access tokens ---
      // The caller's always-available skill token (env admin → configured
      // ADMIN_TOKEN; DB user → derived rsk_ token). Cached for the session on
      // SUCCESS ONLY: a failure returns null and leaves the cache empty, so the
      // next page tries again instead of serving a token that does not exist
      // for the rest of the session. Note api(), not load() — load() swallows
      // the exception and hands back a fallback, which the cache would happily
      // store as a success.
      const _skillTokCache = makeOnceCache(() => api("/api/auth/skill-token"));
      async function getSkillToken() { return _skillTokCache.get(); }
      // The agent hosts we ship a skill build for. Each gets its own installer
      // route because the skills directory and the MCP registration differ.
      const SKILL_HOSTS = [
        { id: "claude", label: "Claude Code", dir: "~/.claude/skills/" },
        { id: "codex", label: "Codex", dir: "~/.codex/skills/ + ~/.agents/skills/" },
        { id: "cursor", label: "Cursor", dir: "~/.cursor/skills/" },
      ];
      // elideSecret and skillInstallCmd now live in src/render-jobs.mjs and are
      // inlined from there, so they are unit-tested rather than trapped in this
      // template literal. skillInstallCmd returns null when there is no token
      // to put in the command, and every caller below branches on that.

      // One labelled command block per host. cmdFor(hostId) builds the command,
      // so the same layout serves the orchestrator skill and a single ruleset.
      function installBlocks(cmdFor) {
        return '<div class="inst-grid">' + SKILL_HOSTS.map((h) => {
          const cmd = cmdFor(h.id);
          return installBlockHtml(h.label, h.dir, cmd);
        }).join("") + "</div>";
      }
      // The same three commands as compact copy-only buttons (for table cells).
      function installCopyButtons(cmdFor) {
        return '<span class="inst-copy">' + SKILL_HOSTS.map((h) =>
          \`<button type="button" class="secondary" data-copy="\${esc(cmdFor(h.id))}">\${esc(h.label)}</button>\`
        ).join("") + "</span>";
      }
      function skillInstallCard(skill) {
        const blocks = installBlocks((h) => skillInstallCmd(skill, h, location.origin));
        if (skill.kind === "admin" && !skill.configured) {
          return \`<div class="card"><h3>① 安装本地 Skill</h3>
            <p class="muted">内置管理员账户的 skill 令牌来自服务端环境变量 <code>ADMIN_TOKEN</code>,但目前<b>未配置</b>。请在部署环境设置 <code>ADMIN_TOKEN</code> 并重启,这里就会自动填好命令;或用占位符手动替换。按你使用的 Agent 选一条:</p>
            \${blocks}</div>\`;
        }
        const who = skill.kind === "admin"
          ? "已为你填入服务端配置的 <code>ADMIN_TOKEN</code>。"
          : "已内置你的专属 skill 访问令牌(随账户存在、<b>不可删除</b>)。";
        return \`<div class="card"><h3>① 安装本地 Skill(命令已内置 token)</h3>
          <p class="muted">\${who}<b>按你使用的 Agent 选一条</b>复制到终端运行即可,装好即用、无需再配置 token。三条装的是<b>同一套评审内核</b>,只是安装目录与 MCP 注册方式随宿主不同;同时用多个 Agent 就都装一遍。</p>
          \${blocks}
          <p class="muted">然后在任意项目里说「评审一下我的改动」;Claude Code 也可用 <code>/reviewpilot-review</code>,Codex 可用 <code>$reviewpilot-review</code>。</p></div>\`;
      }

      async function renderTokens() {
        const skill = await getSkillToken();
        // null = the token could not be fetched. Replace the install card only;
        // the personal-token table below is a separate concern and still works.
        const card = skill
          ? skillInstallCard(skill)
          : '<div class="card"><h3>① 安装本地 Skill</h3>' + skillUnavailableHtml() + "</div>";
        // Env admin has no DB row → no personal-token table, just the install card.
        if (skill && skill.kind === "admin") {
          document.querySelector("#tokens").innerHTML = card;
          addCopyButtons(document.querySelector("#tokens"));
          return;
        }
        // Not load(path, []): load() hands the fallback back on ANY failure, and
        // an empty array renders the "you can make one if you like" paragraph
        // below — a page that cannot tell "you have none" from "this did not
        // load". The modal on this very view then invites the reader to mint a
        // credential they already hold, or to conclude theirs was revoked.
        // null rather than [] also makes a 200 that really returned [] structurally
        // impossible to confuse with a failure — the same reasoning as
        // getSkillTokenOnce: failure has to be DISTINGUISHABLE, not merely uncached.
        let tokens = null, err = null;
        try { tokens = await api("/api/tokens"); }
        catch (e) {
          // The session this request was made under is over — a 401, or an
          // answer refused because the session had already been replaced; the
          // login gate is up either way (staleSession). The section is behind
          // an overlay, and a retry button under it would only earn another
          // refusal. Same precedent as loadJobs.
          if (e && e.message === "unauthorized") return;
          err = e;
        }
        // The bar replaces the TABLE / EMPTY STATE and nothing else. The install
        // card above comes from a different request and has its own fallback; it
        // still works, and blanking it too would be the #rulesets admin-403 bug
        // in a new place. The error bar's scope is the section its failed data
        // source feeds, not the innerHTML container it happens to share.
        let section;
        if (err) {
          section = jobsErrorBarHtml("tokens");
        } else {
          const rows = tokens.map((t) =>
            \`<tr><td class="clip" title="\${esc(t.name)}">\${esc(t.name)}</td><td><code>\${esc(t.prefix)}…</code></td><td class="muted">\${esc(t.lastUsedAt || "从未使用")}</td><td class="actions"><span class="btn-row"><button class="secondary" data-revoke="\${esc(t.id)}">吊销</button></span></td></tr>\`
          ).join("");
          section = tokens.length
            ? \`<table><thead><tr><th>名称</th><th>前缀</th><th>上次使用</th><th class="actions">操作</th></tr></thead><tbody>\${rows}</tbody></table>\`
            : \`<p class="muted">这些是<b>可吊销</b>的额外令牌,供脚本 / CI / MCP 调用 API。skill 安装用上面那条即可,不必在此创建。</p>\`;
        }
        document.querySelector("#tokens").innerHTML =
          card
          + \`<h3>② 个人访问令牌(可选,用于 API / MCP)</h3>\`
          + section;
        if (err) {
          // textContent, never innerHTML: jobsErrorText's 4xx branch carries the
          // server's own wording and is not html-escaped.
          document.getElementById("tokens-error-text").textContent = jobsErrorText(err, "tokens");
          // Re-run the whole render, and set no timer: #tokens is not polled, and
          // jobsSkipUntil / jobsFailStreak are the jobs list's state, not this one's.
          document.getElementById("tokens-error-retry").onclick = () => { renderTokens(); };
        }
        document.querySelectorAll('#tokens [data-revoke]').forEach((b) => {
          b.onclick = async () => {
            if (!confirm("确定吊销该令牌?使用它的调用将立即失效。")) return;
            try { await api("/api/tokens/" + b.getAttribute("data-revoke"), { method: "DELETE" }); renderTokens(); }
            catch (e) { alert(e.message); }
          };
        });
        wrapTables(document.querySelector("#tokens"));
        addCopyButtons(document.querySelector("#tokens"));
      }

      document.getElementById("token-form").onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        const out = document.getElementById("token-result");
        const btn = f.querySelector('button[type="submit"]');
        btn.disabled = true; out.textContent = "";
        try {
          const r = await api("/api/tokens", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name: f.name.value }),
          });
          out.innerHTML =
            "✓ 令牌仅显示这一次,立即复制:<br/><code>" + esc(r.token) + "</code>"
            + "<br/><br/><b>一键安装已配置好的本地 Skill</b>(已内置此 token,装好即用、无需再配置)—— 按你使用的 Agent 选一条:"
            + installBlocks((h) => skillInstallCmd({ token: r.token }, h, location.origin));
          addCopyButtons(out);
          f.reset();
          renderTokens();
        } catch (e) { out.textContent = "✗ " + e.message; }
        finally { btn.disabled = false; }
      };

      // --- Review rulesets (community) ---
      // A structured "conditional rule" editor: each row carries an instruction
      // plus selectors (globs / languages / topics). Empty selectors = always on.
      const csv = (a) => (Array.isArray(a) ? a : []).join(", ");
      const parseCsv = (s) => (s || "").split(",").map((x) => x.trim()).filter(Boolean);
      function addRuleRow(rule) {
        const r = rule || { title: "", instruction: "", globs: [], languages: [], topics: [], pending: false, disabled: false };
        const row = document.createElement("div");
        row.dataset.pending = r.pending ? "1" : "0";
        row.dataset.disabled = r.disabled ? "1" : "0";
        // Ranking state is NOT editable here, but it must survive a save: the
        // form resends the whole rules array, so dropping these would reset
        // every rule's earned hit count on each edit.
        row.dataset.hits = String(Number(r.hits) || 0);
        if (r.createdAt) row.dataset.createdAt = r.createdAt;
        if (r.lastHitAt) row.dataset.lastHitAt = r.lastHitAt;
        // One unified 启用/停用 switch. A rule is IN EFFECT unless it is a legacy
        // pending candidate OR has been disabled; both read as "已停用" here.
        // Enabling clears BOTH flags (promotes a legacy pending rule); disabling
        // sets the disabled flag and leaves any legacy pending flag untouched.
        const syncHead = () => {
          const off = row.dataset.pending === "1" || row.dataset.disabled === "1";
          row.className = "rule-row" + (off ? " rule-pending" : "");
          const head = row.querySelector(".rule-head");
          // Hit count is the ranking signal — show it so the owner can see which
          // rules earn their slot and which never fire.
          const hits = Number(row.dataset.hits) || 0;
          const hitTag = hits
            ? \`<span class="badge-hits" title="累计命中次数(该规则真的抓到过问题)">命中 \${hits}</span>\`
            : '<span class="badge-hits badge-hits-none" title="还没抓到过问题;新规则会先获得几次机会">未命中</span>';
          head.innerHTML = (off
            ? '<span class="badge-pending">已停用</span> <button type="button" class="secondary" data-toggle-rule>启用</button>'
            : '<button type="button" class="secondary" data-toggle-rule>停用</button>') + " " + hitTag;
          head.querySelector("[data-toggle-rule]").onclick = () => {
            if (row.dataset.pending === "1" || row.dataset.disabled === "1") {
              row.dataset.pending = "0"; row.dataset.disabled = "0";
            } else {
              row.dataset.disabled = "1";
            }
            syncHead();
          };
        };
        row.innerHTML =
          \`<div class="rule-head"></div>
           <div class="rule-grid">
             <input data-rk="title" placeholder="规则标题(如:SQL 注入)" value="\${esc(r.title || "")}" />
             <input data-rk="globs" placeholder="路径 globs,如 src/db/**, **/*.sql" value="\${esc(csv(r.globs))}" />
             <input data-rk="languages" placeholder="语言,如 ts, sql" value="\${esc(csv(r.languages))}" />
             <input data-rk="topics" placeholder="主题,如 security, performance" value="\${esc(csv(r.topics))}" />
           </div>
           <div class="rule-grid2">
             <textarea data-rk="instruction" rows="2" placeholder="规则正文(命中时应用)">\${esc(r.instruction || "")}</textarea>
             <button type="button" class="secondary" data-rm-rule>移除</button>
           </div>\`;
        row.querySelector("[data-rm-rule]").onclick = () => row.remove();
        syncHead();
        document.getElementById("rs-rules").appendChild(row);
      }
      function collectRules() {
        const rules = [];
        document.querySelectorAll("#rs-rules .rule-row").forEach((row) => {
          const get = (k) => row.querySelector('[data-rk="' + k + '"]').value;
          const instruction = get("instruction").trim();
          if (!instruction) return; // skip empty rows
          rules.push({
            title: get("title").trim() || "Rule",
            instruction,
            globs: parseCsv(get("globs")),
            languages: parseCsv(get("languages")),
            topics: parseCsv(get("topics")),
            pending: row.dataset.pending === "1",
            disabled: row.dataset.disabled === "1",
            // Carry the ranking state through unchanged (see addRuleRow).
            ...(Number(row.dataset.hits) ? { hits: Number(row.dataset.hits) } : {}),
            ...(row.dataset.createdAt ? { createdAt: row.dataset.createdAt } : {}),
            ...(row.dataset.lastHitAt ? { lastHitAt: row.dataset.lastHitAt } : {}),
          });
        });
        return rules;
      }
      function openRulesetModal(rs) {
        const f = document.getElementById("ruleset-form");
        f.reset();
        document.getElementById("ruleset-result").textContent = "";
        document.getElementById("rs-rules").innerHTML = "";
        // Admins may edit rulesets they don't own — say so, so a moderation edit
        // is never mistaken for editing one's own copy.
        const foreign = !!(rs && me && rs.ownerId !== me.id);
        document.getElementById("ruleset-modal-title").textContent =
          rs ? (foreign ? "编辑规则集(管理员)" : "编辑规则集") : "新建规则集";
        const note = document.getElementById("ruleset-owner-note");
        note.hidden = !foreign;
        note.textContent = foreign
          ? "⚠ 你正在以管理员身份修改 " + (rs.ownerName || rs.ownerHandle || rs.ownerEmail || "他人") + " 的规则集,保存后对其所有使用者立即生效。"
          : "";
        f.id.value = rs ? rs.id : "";
        f.project.value = rs ? (rs.project || "") : "";
        if (rs) {
          f.name.value = rs.name; f.description.value = rs.description || "";
          f.projectLabel.value = rs.projectLabel || rs.project || "";
          f.visibility.value = rs.visibility; f.language.value = rs.language || "";
          f.focus.value = rs.focus || ""; f.instructions.value = rs.instructions || "";
          (rs.rules || []).forEach(addRuleRow);
        }
        openModal("ruleset-modal");
      }
      // Read-only detail for a community ruleset: the full rule text is public
      // information (the skill installs it verbatim), so any signed-in user may
      // inspect it — only the owner and admins get the editor.
      function openRulesetView(rs) {
        if (!rs) return;
        const tag = (k, v) => \`<span class="rs-tag">\${esc(k)} <b title="\${esc(v)}">\${esc(v)}</b></span>\`;
        const sec = (label, html) => \`<div class="rs-view-sec"><label>\${esc(label)}</label>\${html}</div>\`;
        const rules = rs.rules || [];
        const selectors = (r) => [
          r.globs && r.globs.length ? tag("路径", r.globs.join(", ")) : "",
          r.languages && r.languages.length ? tag("语言", r.languages.join(", ")) : "",
          r.topics && r.topics.length ? tag("主题", r.topics.join(", ")) : "",
        ].join("") || '<span class="rs-tag">始终生效</span>';
        const ruleHtml = rules.length
          ? rules.map((r) => {
              const off = r.pending || r.disabled;
              const hits = Number(r.hits) || 0;
              const from = r.promotedFrom || null;
              return \`<div class="rule-view\${off ? " off" : ""}">
                <h5>\${off ? '<span class="badge-pending">已停用</span>' : ""}\${esc(r.title || "Rule")} \${hits ? \`<span class="badge-hits">命中 \${hits}</span>\` : ""}\${from ? \` <span class="muted">原作者 \${esc(from.ownerName || from.ownerId)}</span>\` : ""}</h5>
                <div class="rs-tags">\${selectors(r)}</div>
                <p>\${esc(r.instruction || "")}</p>
              </div>\`;
            }).join("")
          : '<p class="muted">(无按需规则)</p>';
        document.getElementById("rs-view-title").textContent = rs.name || "规则集详情";
        document.getElementById("rs-view-body").innerHTML =
          \`<div class="rs-tags">
             \${tag("作者", rs.ownerName || rs.ownerHandle || rs.ownerEmail || "—")}
             \${tag("项目", rs.projectLabel || rs.project || "所有项目")}
             \${tag("可见性", rs.visibility === "public" ? "公开" : "私有")}
             \${tag("规则数", String(rules.length))}
           </div>\`
          + (rs.description ? sec("描述", \`<p>\${esc(rs.description)}</p>\`) : "")
          + (rs.language ? sec("评审语言", \`<p>\${esc(rs.language)}</p>\`) : "")
          + (rs.focus ? sec("评审重点", \`<p>\${esc(rs.focus)}</p>\`) : "")
          + sec("通用规则(始终生效)", rs.instructions
              ? \`<pre>\${esc(rs.instructions)}</pre>\`
              : '<p class="muted">(无)</p>')
          + sec("按需规则(命中选择器时加载)", ruleHtml);
        openModal("rs-view-modal");
      }
      document.getElementById("open-ruleset-modal").onclick = () => openRulesetModal(null);
      document.getElementById("rs-add-rule").onclick = () => addRuleRow(null);

      document.getElementById("ruleset-form").onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        const out = document.getElementById("ruleset-result");
        const btn = f.querySelector('button[type="submit"]');
        btn.disabled = true; out.textContent = "";
        const id = f.id.value;
        const payload = {
          name: f.name.value, description: f.description.value,
          visibility: f.visibility.value, language: f.language.value,
          focus: f.focus.value, instructions: f.instructions.value,
          projectLabel: f.projectLabel.value,
          rules: collectRules(),
        };
        // Project key is set at creation only (immutable afterwards); the server
        // normalizes whatever the user typed into the canonical key.
        if (!id) payload.project = f.projectLabel.value;
        try {
          await api(id ? "/api/rulesets/" + id : "/api/rulesets", {
            method: id ? "PUT" : "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(payload),
          });
          closeModal("ruleset-modal");
          renderRulesets();
        } catch (e) { out.textContent = "✗ " + e.message; }
        finally { btn.disabled = false; }
      };

      // --- Admin overview: which rules each person has grown ---
      // Filled from /api/rulesets?scope=all (admin-only; PRIVATE rulesets are
      // included, so this is the one place a non-owner reads them in bulk).
      // Seeded by the usage table's 规则贡献 cell so that "9/27" is clickable and
      // lands on that person's rules instead of the whole list.
      let rulesOwnerSeed = "";
      // Wire 查看 / 编辑 inside \`root\` to the rulesets in \`byId\`. Shared, because
      // the admin block re-renders on every filter keystroke and must rebind.
      function bindRulesetActions(root, byId) {
        if (!root) return;
        root.querySelectorAll("[data-view-rs]").forEach((b) =>
          (b.onclick = () => openRulesetView(byId[b.getAttribute("data-view-rs")])));
        root.querySelectorAll("[data-edit-rs]").forEach((b) =>
          (b.onclick = () => openRulesetModal(byId[b.getAttribute("data-edit-rs")])));
        root.querySelectorAll("[data-promote-rs]").forEach((b) =>
          (b.onclick = () => openPromoteModal(byId[b.getAttribute("data-promote-rs")])));
      }
      function renderAdminRulesets(all, q, byId) {
        const box = document.getElementById("rs-admin-list");
        if (!box) return;
        const live = (r) => (r.rules || []).filter((x) => !x.pending && !x.disabled);
        // Same definition as the server's rule-contribution metric: a rule counts
        // as hit if it EVER caught something, not once per catch.
        const hitCount = (rules) => rules.filter((x) => Number(x.hits) > 0).length;
        const ownerOf = (r) => r.ownerName || r.ownerHandle || r.ownerEmail || "—";
        const needle = (q || "").trim().toLowerCase();
        const matches = (r) =>
          !needle ||
          [ownerOf(r), r.name, r.projectLabel, r.project].some((v) =>
            String(v || "").toLowerCase().includes(needle));
        const shown = all.filter(matches);
        // 这一句只服务一种语义:筛选确实没筛着。all 为空在交互期到不了这里 ——
        // 那时 allReady 为假,#rs-admin-list 根本不渲染,上面那句 if (!box) return
        // 先返回了。宁可让一条路结构上不可达,也不要先造一条可达路径再写代码挡
        // 它(理由与 projectRulesSection 上方那段同源):后者会留一支谁读都得重
        // 推一遍的死码。
        if (!shown.length) {
          box.innerHTML = \`<p class="muted">没有匹配「\${esc(q)}」的规则集。</p>\`;
          return;
        }
        const groups = new Map();
        shown.forEach((r) => {
          const key = r.ownerId || ownerOf(r);
          if (!groups.has(key)) groups.set(key, []);
          groups.get(key).push(r);
        });
        const liveTotal = (list) => list.reduce((n, r) => n + live(r).length, 0);
        // Most rules in effect first — that is where the team's rules come from.
        const ordered = [...groups.values()].sort((a, b) => liveTotal(b) - liveTotal(a));
        box.innerHTML = ordered.map((list) => {
          const rules = list.flatMap(live);
          const rows = list.map((r) => {
            const off = (r.rules || []).length - live(r).length;
            return \`<tr>
              <td class="clip" title="\${esc(r.name)}">\${esc(r.name)}</td>
              <td class="clip muted" title="\${esc(r.projectLabel || r.project || "所有项目")}">\${esc(r.projectLabel || r.project || "所有项目")}</td>
              <td>\${r.visibility === "public" ? "公开" : "私有"}</td>
              <td class="muted">生效 \${live(r).length} · 命中 \${hitCount(live(r))}\${off ? \` · <span class="badge-pending">\${off} 条已停用</span>\` : ""}</td>
              <td class="muted">\${esc(String(r.updatedAt || "").slice(0, 16).replace("T", " "))}</td>
              <td class="actions"><span class="btn-row"><button class="secondary" data-view-rs="\${esc(r.id)}">查看规则</button> <button class="secondary" data-promote-rs="\${esc(r.id)}">提升规则</button> <button class="secondary" data-edit-rs="\${esc(r.id)}">编辑</button></span></td>
            </tr>\`;
          }).join("");
          // Expanded while filtering (or when one person is all there is), so a
          // jump from the usage table lands straight on their rules.
          const open = needle || ordered.length === 1 ? " open" : "";
          return \`<details class="stats-proj"\${open}>
            <summary><span class="stats-proj-name">\${esc(ownerOf(list[0]))}</span>
              <span class="muted">\${list.length} 个规则集 · 生效 \${rules.length} 条 · 已命中 \${hitCount(rules)} 条</span></summary>
            <table><thead><tr><th>规则集</th><th>项目</th><th>可见性</th><th>规则</th><th>最近更新</th><th class="actions">操作</th></tr></thead><tbody>\${rows}</tbody></table>
          </details>\`;
        }).join("");
        bindRulesetActions(box, byId);
        wrapTables(box);
      }

      // --- Project-level mandatory rules ---
      // Everyone is held to these, so everyone reads them the same way — one
      // call, every project. Deriving the list from your own rulesets would hide
      // them from exactly the person who has grown none yet.
      // api(), not load(path, fallback): this one THROWS, because its caller
      // has to tell a failed load apart from a project with no mandatory
      // rules. Kept as a function of its own even at one line — the note above
      // is about it, and inlining it would cut git log -L exactly where the
      // meaning changed.
      async function loadProjectRules() {
        return (await api("/api/project-rules")).rulesets || [];
      }
      // rulesets and err: exactly one of them is meaningful. Success passes an
      // array and null; failure passes null and an Error. Leaving the list null
      // on failure is what makes the empty state structurally unreachable down
      // the failure path, rather than something an assertion has to catch.
      function projectRulesSection(rulesets, err) {
        // The count comes off in the failure state: with no data in hand any
        // number here is invented. The heading and the paragraph stay — every
        // sentence in them is about the institution itself (who promotes, whom
        // it binds, what share of the budget it takes, that the original author
        // is kept), and all of it is still true, and still worth reading, when
        // the list did not load. Case (1) of r_81b26342.
        // A ternary, not a compute-then-branch: on the failure path rulesets is
        // null and .length must not be read at all.
        const tally = err ? "" : \` <span class="muted">\${rulesets.length} 个项目</span>\`;
        const intro =
          \`<h3 style="margin-top:26px">项目必选规则\${tally}</h3>
           <p class="muted">管理员从个人规则中<b>提升</b>上来的规则,对该项目的<b>每个人</b>生效 —— 不需要谁去安装或借用,评审时自动加载,并占用每次预算里约 <b>1/3</b> 的保底名额。每条规则保留<b>原作者</b>,提升后不再受原作者编辑或停用的影响。</p>\`;
        // The bar replaces the BODY of this section — the cards, or the empty
        // state. Not the container: everything else under #rulesets comes from
        // other requests and still works. Order is fixed, explanation above and
        // bar below. Ahead of the empty-state branch, which must never be the
        // thing a failure renders.
        if (err) return intro + jobsErrorBarHtml("project-rules");
        if (!rulesets.length) {
          return intro + \`<p class="muted">还没有项目必选规则。\${isAdmin()
            ? "在下方「全部用户规则集」里点某个规则集的「提升规则」,把好用的个人规则变成全项目必选。"
            : "由管理员从大家的个人规则中提升产生。"}</p>\`;
        }
        const cards = rulesets.map((rs) => {
          const rules = rs.rules || [];
          const live = rules.filter((r) => !r.pending && !r.disabled);
          const rows = rules.map((r) => {
            const off = r.pending || r.disabled;
            const from = r.promotedFrom || null;
            const hits = Number(r.hits) || 0;
            return \`<tr\${off ? ' class="row-has-pending"' : ""}>
              <td class="clip" title="\${esc(r.title || "Rule")}">\${off ? '<span class="badge-pending">已停用</span> ' : ""}\${esc(r.title || "Rule")}</td>
              <td class="clip muted" title="\${esc(r.instruction || "")}">\${esc(r.instruction || "")}</td>
              <td class="muted">\${from ? esc(from.ownerName || from.ownerId) : "—"}</td>
              <td class="muted">\${hits ? "命中 " + hits : "未命中"}</td>
              \${isAdmin()
                ? \`<td class="actions"><span class="btn-row"><button class="secondary" data-demote-project="\${esc(rs.project)}" data-demote-title="\${esc(r.title || "")}">移出</button></span></td>\`
                : ""}
            </tr>\`;
          }).join("");
          return \`<details class="stats-proj" open>
            <summary><span class="stats-proj-name">\${esc(rs.projectLabel || rs.project || "所有项目")}</span>
              <span class="muted">必选 \${live.length} 条\${rules.length !== live.length ? \` · \${rules.length - live.length} 条已停用\` : ""}</span></summary>
            <table><thead><tr><th>规则</th><th>说明</th><th>原作者</th><th>命中</th>\${isAdmin() ? '<th class="actions">操作</th>' : ""}</tr></thead><tbody>\${rows}</tbody></table>
          </details>\`;
        }).join("");
        return intro + cards;
      }
      // Promote: pick which of a personal ruleset's live rules become mandatory.
      function openPromoteModal(rs) {
        if (!rs) return;
        const box = document.getElementById("promote-rules");
        const f = document.getElementById("promote-form");
        document.getElementById("promote-result").textContent = "";
        f.dataset.rulesetId = rs.id;
        f.project.value = rs.project || "";
        f.global.checked = false;
        document.getElementById("promote-note").innerHTML =
          \`来源规则集:<b>\${esc(rs.name)}</b> · 作者 \${esc(rs.ownerName || rs.ownerHandle || "—")}\` +
          (rs.project ? "" : " · 该规则集适用所有项目,请填写要提升到哪个项目,或勾选全局必选");
        const live = (rs.rules || []).filter((r) => !r.pending && !r.disabled);
        box.innerHTML = live.length
          ? live.map((r, i) => \`<label class="promote-row">
              <input type="checkbox" data-promote-title="\${esc(r.title || "")}"\${i === 0 ? " checked" : ""} />
              <span><b>\${esc(r.title || "Rule")}</b>\${Number(r.hits) ? \` <span class="badge-hits">命中 \${Number(r.hits)}</span>\` : ""}
                <br/><span class="muted">\${esc(r.instruction || "")}</span></span>
            </label>\`).join("")
          : '<p class="muted">该规则集没有生效中的规则可提升。</p>';
        openModal("promote-modal");
      }
      document.getElementById("promote-form").onsubmit = async (ev) => {
        ev.preventDefault();
        const f = ev.target;
        const out = document.getElementById("promote-result");
        const titles = [...document.querySelectorAll("#promote-rules [data-promote-title]")]
          .filter((c) => c.checked)
          .map((c) => c.getAttribute("data-promote-title"));
        if (!titles.length) { out.textContent = "✗ 请至少勾选一条规则"; return; }
        const isGlobal = f.global.checked;
        if (!isGlobal && !f.project.value.trim()) { out.textContent = "✗ 请填写目标项目,或勾选全局必选"; return; }
        const btn = f.querySelector('button[type="submit"]');
        btn.disabled = true; out.textContent = "";
        try {
          const res = await api("/api/project-rules/promote", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(isGlobal
              ? { rulesetId: f.dataset.rulesetId, global: true, titles }
              : { rulesetId: f.dataset.rulesetId, project: f.project.value, titles }),
          });
          closeModal("promote-modal");
          // Say what was skipped: re-promoting an existing rule is a no-op, and
          // silently reporting success would look like a duplicate was added.
          if (res.skipped) alert(\`已提升 \${res.added} 条,\${res.skipped} 条已存在(未重复添加)。\`);
          renderRulesets();
        } catch (e) { out.textContent = "✗ " + e.message; }
        finally { btn.disabled = false; }
      };

      async function renderRulesets() {
        const o = location.origin;
        // 一次读定,之后全函数共用:下面有四个 await,而 api() 在 401 时会把 me
        // 清成 null —— 判据读两次就可能在同一次渲染里得到两个答案。renderUsage
        // 顶部同形。
        const admin = isAdmin();
        const skill = await getSkillToken(); // token baked into the install commands
        // The whole of section ① swaps out on failure, heading included: leaving
        // "命令已内置你的 token" standing above "取不到令牌" contradicts itself.
        const installSection = skill
          ? \`<h3>① 安装编排型 skill(只需一次,命令已内置你的 token)</h3>
             <p class="muted">装一个本地 skill,之后就能让任意用户的公开规则集来 review 你的改动 —— 规则<strong>按项目</strong>管理、按改动文件<strong>本地按需</strong>加载,代码不外传。<b>按你使用的 Agent 选一条</b>,已内置你的 token,复制即用、装好即可自动沉淀规则:</p>
             \${installBlocks((h) => skillInstallCmd(skill, h, o))}\`
          : '<h3>① 安装编排型 skill</h3>' + skillUnavailableHtml();
        // 失败不是空:本节留住自己的 err,数组仍是 []。为什么这里是 [] 而下面
        // projectRulesets 是 null,见 byId 那一段的注释。
        let mine = [], mineErr = null;
        try { mine = await api("/api/rulesets"); }
        catch (e) {
          // api() 已经清了 token、升起了登录罩。在罩子下面画一条 HTTP 错误条
          // 只会误导,它的「重试」也只能再换回一个 401。与 renderTokens /
          // renderUsage 同一个理由。
          //
          // 这个 return 还顺带掐掉了后面三个请求(社区、全部用户、项目必选),
          // 这是故意的:登录罩已经盖住整个视图,在罩子下面再画三条空态就是三句
          // 谎话。串行 await、第一个 401 即短路,与 renderUsage 同形。
          if (e && e.message === "unauthorized") return;
          mineErr = e;
        }
        let pub = [], pubErr = null;
        try { pub = await api("/api/rulesets?scope=public"); }
        catch (e) {
          if (e && e.message === "unauthorized") return;
          pubErr = e;
        }
        // Everyone's rulesets, private included — admin-only on the server (403
        // otherwise), so only ask when the caller actually is one. 「不是管理员」
        // 看 admin 这个本地变量,「加载失败」看 allErr,两副面孔,不再共用一个
        // [] 当证据。
        let all = [], allErr = null;
        if (admin) {
          try { all = await api("/api/rulesets?scope=all"); }
          catch (e) {
            // 403 不是 401:服务端对非管理员的 scope=all 回 403
            // (packages/server/test/rulesets-api.test.ts 有成文断言)。管理员
            // 自己收到 403 说明服务端与本地的 me 对不上 —— 那是一次该说出来的
            // HTTP 失败,走 jobsErrorText 的 4xx 分支,不是登录失效。
            if (e && e.message === "unauthorized") return;
            allErr = e;
          }
        }
        // Not load(path, {rulesets:[]}): load() hands its fallback back on ANY
        // failure, and an empty array renders 还没有项目必选规则 — a positive
        // claim that nobody on this project is bound by a mandatory rule. That
        // is the one sentence this section must never say while it does not
        // know. Keeping the error and leaving the list null makes "it failed"
        // and "it is genuinely empty" two different shapes.
        let projectRulesets = null, projectRulesErr = null;
        try { projectRulesets = await loadProjectRules(); }
        catch (e) {
          // api() has already cleared the token and raised the login gate: a
          // banner under that overlay would only mislead, and its retry button
          // could earn nothing but another 401. Same precedent as renderTokens.
          if (e && e.message === "unauthorized") return;
          projectRulesErr = e;
        }
        // What to tell colleagues to type. The display name is what people know
        // each other by; the handle is a fallback for accounts the IdP gave no
        // name. The server resolves either, so both work.
        const myHandle = (me && me.handle) || "";
        const myRef = (me && (me.name || me.handle)) || "";
        // A single ruleset installs as its own skill — same per-host routes.
        const cmd = (r, host) => {
          const url = \`\${o}/skill/ruleset/\${r.id}/\${host}/install.sh\`;
          return r.visibility === "public"
            ? \`curl -fsSL \${url} | sh\`
            : \`curl -fsSL -H "Authorization: Bearer rpat_…" \${url} | sh\`;
        };
        const ruleCount = (r) => (r.rules ? r.rules.length : 0);
        const offCount = (r) => (r.rules ? r.rules.filter((x) => x.pending || x.disabled).length : 0);
        // Rules in effect, and how many of them a single review actually loads —
        // mirrors RULE_LOAD_POLICY.defaultLimit on the server.
        const RULE_LOAD_LIMIT = 40;
        const liveCount = (r) => (r.rules ? r.rules.filter((x) => !x.pending && !x.disabled).length : 0);

        const mineRows = mine.map((r) => {
          const off = offCount(r);
          const offTag = off ? \` <span class="badge-pending">\${off} 条已停用</span>\` : "";
          const live = liveCount(r);
          const capTag = live > RULE_LOAD_LIMIT
            ? \` <span class="muted" title="每次评审最多加载 \${RULE_LOAD_LIMIT} 条,且这是所有生效规则集共享的总预算(命中多的和新规则优先)">· 每次最多加载 \${RULE_LOAD_LIMIT}</span>\`
            : "";
          return \`<tr\${off ? ' class="row-has-pending"' : ""}>
          <td class="clip" title="\${esc(r.name)}">\${esc(r.name)}</td>
          <td class="clip muted" title="\${esc(r.projectLabel || r.project || "所有项目")}">\${esc(r.projectLabel || r.project || "所有项目")}</td>
          <td>\${r.visibility === "public" ? "公开" : "私有"}</td>
          <td class="muted">\${ruleCount(r)} 条规则\${offTag}\${capTag}</td>
          <td>\${installCopyButtons((h) => cmd(r, h))}</td>
          <td class="actions"><span class="btn-row"><button class="secondary" data-edit-rs="\${esc(r.id)}">编辑</button> <button class="secondary" data-del-rs="\${esc(r.id)}">删除</button></span></td>
        </tr>\`;
        }).join("");
        // Handles are opaque 64-char ids; shorten for display and keep the full
        // value in the tooltip + the copy button so the command stays usable.
        const shortId = (s) => (s.length > 18 ? s.slice(0, 10) + "…" : s);
        const pubCards = pub.map((r) => {
          // Prefer the identity provider's display name everywhere a human has
          // to read or type it: a provisioned handle can be a 64-char subject.
          const author = r.ownerName || r.ownerHandle || r.ownerEmail || "—";
          const project = r.projectLabel || r.project || "所有项目";
          const ref = r.ownerName || r.ownerHandle;
          const call = ref ? \`让 \${ref} 帮我 review 我的改动\` : "";
          const callShort = ref ? \`让 \${shortId(ref)} 帮我 review 我的改动\` : "";
          return \`<article class="rs-card">
          <h4 title="\${esc(r.name)}">\${esc(r.name)}</h4>
          <div class="rs-tags">
            <span class="rs-tag">作者 <b title="\${esc(author)}">\${esc(shortId(author))}</b></span>
            <span class="rs-tag">项目 <b title="\${esc(project)}">\${esc(project)}</b></span>
          </div>
          \${r.description ? \`<p class="rs-desc" title="\${esc(r.description)}">\${esc(r.description)}</p>\` : ""}
          <div class="rs-call">
            <label>一句话调用</label>
            \${call
              ? \`<div class="rs-call-row"><code title="\${esc(call)}">\${esc(callShort)}</code><button type="button" class="secondary rs-copy" data-copy="\${esc(call)}">复制</button></div>\`
              : '<span class="muted">—</span>'}
          </div>
          <footer class="rs-foot">
            <button class="secondary" data-view-rs="\${esc(r.id)}">详情</button>
            \${admin ? \`<button class="secondary" data-edit-rs="\${esc(r.id)}">编辑</button>\` : ""}
            <button class="secondary" data-fork-rs="\${esc(r.id)}">Fork</button>
          </footer>
        </article>\`;
        }).join("");

        // The orchestrator skill: install once, then call anyone's public rules by handle.
        const orchestrator =
          \`<div class="card">
             \${installSection}
             <h3>② 在 Claude Code / Codex / Cursor 里直接说</h3>
             <pre><code>让 \${esc(myRef || "<名字>")} 帮我 review 我的改动</code></pre>
             <p class="muted">直接用<b>认证系统里的名字</b>即可(你的是 <code>\${esc(myRef || "(登录后可见)")}</code>)—— 把它告诉别人,他们就能用你的公开规则集来 review。姓名、handle、邮箱前缀都能识别,不必去记那串 id\${myHandle && myHandle !== myRef ? \`(你的 handle 是 <code>\${esc(shortId(myHandle))}</code>,也仍然可用)\` : ""}。</p>
             <h3>③ 自动沉淀规则</h3>
             <p class="muted">用上面「已内置 token」的安装命令装好后即自动开启:每次 review 会把发现的关键点<strong>自动采纳</strong>为当前项目规则集的规则、立即生效;若某条不合适,可在下方规则集「编辑」里把它<strong>停用</strong>。</p>
           </div>\`;

        // 这个前导换行加 13 个空格是「输出」的一部分,不是本文件的缩进:它原来
        // 就在 </p> 与这条 <h3> 之间。写成转义而不是真换行,是为了让以后给这个
        // 函数重新缩进时不会悄悄改掉页面 —— test/baseline-rulesets.mjs 是唯一
        // 能发现那种改动的东西,而它不常驻。
        const MINE_HEAD = "\\n             <h3>我的规则集</h3>";
        const mineSection = () => {
          // err-first:排在任何读 .length 的代码之前。[] 形态下「忘了写这一行」
          // 在源码层和类型层都看不见,只有运行时用例和 build.test.mjs 的位置
          // 断言能抓 —— 这是取 [] 换来的那份代价,两边都买了。
          if (mineErr) return MINE_HEAD + jobsErrorBarHtml("rulesets-mine");
          return MINE_HEAD + (mine.length
            ? \`<table><thead><tr><th>名称</th><th>项目</th><th>可见性</th><th>规则</th><th>单独安装命令(点按钮复制)</th><th class="actions">操作</th></tr></thead><tbody>\${mineRows}</tbody></table>\`
            : \`<p class="muted">还没有规则集,点上方「+ 新建规则集」创建。</p>\`);
        };
        // 这条 h3 前后在原来的拼接里都没有空白,所以它不需要 MINE_HEAD 那样的
        // 转义前缀。
        const pubSection = () => {
          if (pubErr) return \`<h3>社区规则集</h3>\` + jobsErrorBarHtml("rulesets-public");
          return \`<h3>社区规则集</h3>\` + (pub.length
            ? \`<div class="rs-grid">\${pubCards}</div>\`
            : \`<p class="muted">社区暂无公开规则集。</p>\`);
        };
        // 管理员才看得到的整张图:每个人名下的规则集,私有也在内。社区那一格只
        // 显示公开的,没有这一节,一个私有规则集 —— auto-grow 默认就建私有 ——
        // 除了作者谁也看不见。
        //
        // 这一段说明三态共用一个 <p>,但尾段分两档。恒定段讲这一节是什么、怎么
        // 分组,三态都成立。尾段的成功态版本是给屏幕上那张表写的图注:「生效 /
        // 命中」说的是 renderAdminRulesets 写进 #rs-admin-list 的那一格,「查看
        // 规则」「编辑」是那一格旁边两个按钮的字面名字。失败态与真空态都不渲染
        // ALL_BODY,那一格和那两个按钮一个都不在,图注没有指代对象 —— 这两档
        // 因此换成 IDLE 版:同样的事实,主语从「屏幕上那一格」换成「规则集本身」
        // 和「管理员在这一节里有什么权限」,不带时态,也不对当前有几条规则集表
        // 态(r_81b26342 的情形三:部分句子在失败时不成立,就把那部分改写掉)。
        //
        // ALL_INTRO_HEAD 与 ALL_BODY 里的前导换行加 17 个空格同样是输出的一部
        // 分,理由见 MINE_HEAD。READY 与 IDLE 都不带前导空白 —— 它们接在 HEAD
        // 后面,不另起一行。
        const ALL_INTRO_HEAD = "\\n                 " + \`<p class="muted">每个人名下的规则集(含<b>私有</b>),按用户分组。\`;
        const ALL_INTRO_READY = \`<b>生效</b>=评审真正会加载的条数,<b>命中</b>=其中真的抓到过问题的条数(与「用量统计」里的「规则贡献」同一口径)。「查看规则」看全文;「编辑」以管理员身份修改,保存后对该规则集的所有使用者立即生效。</p>\`;
        const ALL_INTRO_IDLE = \`每个规则集都带两个数:<b>生效</b>是评审真正会加载的条数,<b>命中</b>是其中真的抓到过问题的条数,与「用量统计」里的「规则贡献」同一口径。管理员能读到任意一个规则集的全文,也能直接改,改动对该规则集的所有使用者立即生效。</p>\`;
        const ALL_BODY =
          "\\n                 " + \`<input id="rs-admin-filter" style="max-width:320px;margin-bottom:10px" placeholder="按用户 / 规则集 / 项目筛选" />\`
          + "\\n                 " + \`<div id="rs-admin-list"></div>\`;
        // 真空态的那一句。前导换行加 17 个空格与 ALL_INTRO / ALL_BODY 同源,
        // 同样是「输出」而不是本文件的缩进(写成转义常量的理由见 MINE_HEAD)。
        const ALL_EMPTY =
          "\\n                 " + \`<p class="muted">还没有任何用户的规则集。大家用 skill 跑过评审后会自动沉淀出第一个(默认私有),这里会按用户分组列出。</p>\`;
        // 失败态的标题:仍然说这一节是什么、给谁看,只是没有了那个数。
        const ALL_HEAD_ERR =
          \`<h3 style="margin-top:26px">全部用户规则集 <span class="muted">仅管理员</span></h3>\`;
        // 这一节到底有没有「可以筛的东西」。定义一处,读两处:allSection 用它
        // 决定渲不渲染筛选框与列表容器,renderRulesets 末尾用它决定去不去取那
        // 个 #rs-admin-filter。两处隔着一百行,共用一个名字是它们唯一的联系 ——
        // 各写一份表达式的话,末尾那个 getElementById 不炸就只是巧合。实测过:
        // 收成一个名字之前,请求闸与渲染闸一失配,末尾那句 filter.value 当场抛
        // TypeError;收成一个名字之后,那条路结构上不存在了。
        const allReady = admin && !allErr && all.length > 0;
        // 第三个读它的地方。说明段的档位必须和渲染档位走同一个闸,理由同上面
        // 那一段:各写一份表达式的话,会出现「筛选框画出来了、图注却说没有按钮」
        // 这种自相矛盾的半截页面,而且没有任何断言拦得住。放在这里而不是放在
        // 上面那三个常量旁边,是因为它要读这个闸,必须排在定义之后。
        const ALL_INTRO = ALL_INTRO_HEAD + (allReady ? ALL_INTRO_READY : ALL_INTRO_IDLE);
        const allSection = () => {
          // 非管理员走这里,输出零字节。err 分支一律排在它后面:把「你不是管理
          // 员」画成一条 403 错误条,是本轮最不该出现的写法。
          if (!admin) return "";
          // 标题和那段制度说明在失败态与真空态下都留着:它们讲的是这一节
          // 是什么、给谁看、怎么用,列表没载到、或者全库真的一个都没有的时候,
          // 每一句仍然成立、仍然值得读(r_81b26342 的情形一)。差别只在那个数:
          // 失败态里掉的是「· N 个规则集」—— 手上没有数据时任何数字都是编的;
          // 真空态把它留着,0 是真数,不是编的。顺序固定:说明在上,错误条在下。
          // 两档都不渲染 #rs-admin-filter 与 #rs-admin-list,但理由不是同一条:
          // 失败态是筛不出东西 —— 数据没到,筛选器对着空气;真空态是没有可筛的
          // 集合 —— 「从一堆里挑出几个」这个动作在零条上根本不成立。正面判据只
          // 有一条,就是上面那个 allReady:真的有东西可筛才给筛选器,失败与真空
          // 都是它的补集。
          // 这两档拿到的 ALL_INTRO 是 IDLE 版:尾段讲的是规则集本身带哪两个数、
          // 管理员对它们有什么权限,不是屏幕上那一格和那两个按钮。见 ALL_INTRO
          // 的定义。
          if (allErr) return ALL_HEAD_ERR + ALL_INTRO + jobsErrorBarHtml("rulesets-all");
          // !admin 与 allErr 都已经在上面返回过了,剩下的两档由 allReady 分:真
          // 的有东西可筛 → 筛选框加列表容器;没有 → 那一句空态文案。空态句归这
          // 里而不是 renderAdminRulesets,是为了让 #rulesets 四节收敛成同一条规
          // 则:标题 + 制度说明 + (错误条 | 空态句 | 数据)。projectRulesSection /
          // mineSection / pubSection 今天已经是这个形状;renderAdminRulesets 只
          // 管「筛选确实无结果」那一种空。
          return \`<h3 style="margin-top:26px">全部用户规则集 <span class="muted">仅管理员 · \${all.length} 个规则集</span></h3>\`
            + ALL_INTRO + (allReady ? ALL_BODY : ALL_EMPTY);
        };
        document.querySelector("#rulesets").innerHTML =
          orchestrator
          + projectRulesSection(projectRulesets, projectRulesErr)
          + \`<p class="muted" style="margin-top:26px">规则<strong>按项目</strong>独立管理。每个规则集含「通用规则(始终生效)」+「按需规则(命中改动文件的选择器时才加载)」。skill 自动沉淀的规则<strong>默认采纳生效</strong>,可在「编辑」里随时<strong>停用</strong>某条(停用的既不应用、也不对外公开)。</p>\`
          + mineSection()
          + pubSection()
          + allSection();

        if (projectRulesErr) {
          // textContent, never innerHTML: jobsErrorText's 4xx branch carries
          // the server's own wording and is not html-escaped.
          document.getElementById("project-rules-error-text").textContent =
            jobsErrorText(projectRulesErr, "project-rules");
          // Re-run the whole render and set no timer: #rulesets is not polled,
          // so there is no backoff to reset and the button carries no data.
          document.getElementById("project-rules-error-retry").onclick = () => { renderRulesets(); };
        }
        // 四段写法一样,仍然各写各的,不抽成一个 bindRulesetsBar(kind, err):
        // build.test.mjs 的 jobsErrorText 调用参数清单是靠调用点的字面量买覆盖
        // 的,收口之后四项会塌成一句 err, kind,「每个 kind 绑的是它自己那个
        // err」就没人守了 —— #usage 为此另花了一条 bindUsageBar 清单断言把它买
        // 回来。这里四项内联,那份覆盖不用再买第二次。
        if (mineErr) {
          // textContent,永远不是 innerHTML:jobsErrorText 的 4xx 分支带的是
          // 服务端自己的措辞,没有转义过。
          document.getElementById("rulesets-mine-error-text").textContent =
            jobsErrorText(mineErr, "rulesets-mine");
          // 重跑整个 renderRulesets,不设定时器:#rulesets 不被轮询,没有退避可
          // 复位;四个请求是串行的一串,单独重发其中一个没有意义。
          document.getElementById("rulesets-mine-error-retry").onclick = () => { renderRulesets(); };
        }
        if (pubErr) {
          document.getElementById("rulesets-public-error-text").textContent =
            jobsErrorText(pubErr, "rulesets-public");
          document.getElementById("rulesets-public-error-retry").onclick = () => { renderRulesets(); };
        }
        if (allErr) {
          document.getElementById("rulesets-all-error-text").textContent =
            jobsErrorText(allErr, "rulesets-all");
          document.getElementById("rulesets-all-error-retry").onclick = () => { renderRulesets(); };
        }

        // 这三节失败时是 [],上面的 projectRulesets 失败时是 null —— 同一个函数里
        // 两种失败表示法,是有意的,别去「统一」。
        //
        // projectRulesets 是 null,因为它作为参数交给 projectRulesSection,一个
        // null 在那里会当场炸,而那正是唯一可能读错它的地方。
        // 这三个是 [],因为真正靠 [] 本身工作的下游只剩一个:下面这行展开 ——
        // 展开出零个,正是对的值。换成 null,这一行就得加一道判空,而今天不
        // 需要。另一个下游(管理员那节渲不渲染筛选器与列表容器)已经换成
        // allReady:它不再把 [] 当证据,而是分别读 admin、allErr、all.length
        // 三个量 —— 就是上面「两副面孔,不再共用一个 [] 当证据」那条判决本来
        // 就该覆盖、先前漏掉的那一处。
        // 让这件事安全的不是 [] 本身,是每个 section 函数都在读 .length 之前先
        // 返回错误条 —— 空数组到不了任何一个会把它误读成「真的一个都没有」的
        // 读者手里。build.test.mjs 有一条位置断言钉住这个顺序。
        //
        // 另:mine 失败而 pub 成功时,一个人自己的公开规则集只会以社区视角进到
        // byId 里,点「编辑」拿到的是社区那份对象。失败态下可接受的降级,不另
        // 设用例。
        //
        // Community entries are indexed too: everyone can open their read-only
        // detail, and an admin's 编辑 button reuses the same editor.
        const byId = {};
        [...mine, ...pub, ...all].forEach((r) => (byId[r.id] = r));
        bindRulesetActions(document.querySelector("#rulesets"), byId);
        document.querySelectorAll('#rulesets [data-del-rs]').forEach((b) =>
          (b.onclick = async () => {
            if (!confirm("确定删除该规则集?")) return;
            try { await api("/api/rulesets/" + b.getAttribute("data-del-rs"), { method: "DELETE" }); renderRulesets(); }
            catch (e) { alert(e.message); }
          }));
        document.querySelectorAll('#rulesets [data-fork-rs]').forEach((b) =>
          (b.onclick = async () => {
            try { await api("/api/rulesets/" + b.getAttribute("data-fork-rs") + "/fork", { method: "POST" }); renderRulesets(); }
            catch (e) { alert(e.message); }
          }));
        // Taking a rule back out is the one destructive action here, and it hits
        // everyone on the project — so it confirms first.
        document.querySelectorAll("#rulesets [data-demote-project]").forEach((b) =>
          (b.onclick = async () => {
            const title = b.getAttribute("data-demote-title");
            const projectKey = b.getAttribute("data-demote-project");
            if (!confirm(projectKey
              ? \`把「\${title}」移出该项目的必选规则?此后该项目的评审不再强制加载它。\`
              : \`把「\${title}」移出全局必选规则?此后所有项目的评审都不再强制加载它。\`)) return;
            try {
              await api("/api/project-rules/demote", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(projectKey
                  ? { project: projectKey, titles: [title] }
                  : { global: true, titles: [title] }),
              });
              renderRulesets();
            } catch (e) { alert(e.message); }
          }));
        wrapTables(document.querySelector("#rulesets"));
        addCopyButtons(document.querySelector("#rulesets"));
        bindCopyButtons(document.querySelector("#rulesets"));
        // 判据是「这次渲染有没有把答案交出去」,不是「列表里有没有东西」。
        // 失败态一个答案都没给出来,seed 留着:从用量表跳过来的那个筛选意图不该
        // 被一次加载失败吃掉,它会穿过这次失败、到下一次成功渲染才生效。成功态
        // 即使是 0 条也已经把话说全了 ——「全库一个都没有」同时回答了「那个人名
        // 下有哪些」—— 所以照清。
        // 清除只写这一句。「失败时保留」是它的补集,不另写一句:补集不写出来,
        // 下一个人才不会去「补全」它。
        if (admin && !allErr) {
          const seed = rulesOwnerSeed; // set by a jump from the usage table
          rulesOwnerSeed = "";
          // filter 不判空:它在不在 DOM 里,跟进不进这个 if,读的是同一个
          // allReady。判空只会把一条已经不存在的路再挡一遍。
          if (allReady) {
            const filter = document.getElementById("rs-admin-filter");
            filter.value = seed;
            filter.oninput = () => renderAdminRulesets(all, filter.value, byId);
            renderAdminRulesets(all, filter.value, byId);
          }
        }
      }

      // --- Token usage (per configured task; day/week/month) ---
      // A time RANGE, not an aggregation granularity: the label and the window
      // agree, and the token table picks its own grouping from the range.
      const USAGE_RANGES = { "7d": "近 7 天", "30d": "近 30 天", "90d": "近 90 天", "365d": "近一年" };
      let usageRange = localStorage.getItem("rp_range");
      if (!USAGE_RANGES[usageRange]) usageRange = "30d";
      document.querySelectorAll('#usage-buckets [data-range]').forEach((b) => {
        b.onclick = () => {
          usageRange = b.getAttribute("data-range");
          localStorage.setItem("rp_range", usageRange); // survive refresh
          renderUsage();
        };
      });
      // #usage 的四条 bar 共用这一处绑定。写文案 + 绑重试这两件事,四节逐字相同,
      // 唯一不同的是 kind —— 抄四遍就要手写八个 DOM id 字符串,而 id 由谁决定正是
      // errorBarKind 那张闭表存在的理由:调用点只给一个字面量 key,前缀从表里取。
      //
      // err 为 null 就什么都不做:非 admin 时 projects / runs 根本没发请求,
      // 它们的 err 恒为 null,对应的小节也没有渲染任何 bar。
      //
      // getElementById 判空不是因为「非 admin 时那两个 id 不存在」—— 有上面那行
      // return,这条路走不到。判空挡的是另一件事:万一哪天某节设了 err 却忘了渲染
      // 自己的 bar,这里会在 innerHTML 之后抛,把 wrapTables 和它后面的「规则贡献」
      // 绑定一起带走 —— 一条 bar 缺失会变成半个 #usage 失灵。
      //
      // textContent,永远不是 innerHTML:jobsErrorText 的 4xx 分支带的是服务端
      // 自己的措辞,没有转义过。
      //
      // 重试一律重跑整个 renderUsage:四个请求是串行的一串,单独重发其中一个没有
      // 意义。写死在这里而不是当参数传进来,是为了让「renderUsage 一共有几个调用
      // 点」这件事不被四个一模一样的回调冲淡(build.test.mjs 里数它的那条用例)。
      function bindUsageBar(kind, err) {
        if (!err) return;
        const p = errorBarKind(kind).prefix;
        const txt = document.getElementById(p + "-error-text");
        const btn = document.getElementById(p + "-error-retry");
        if (txt) txt.textContent = jobsErrorText(err, kind);
        if (btn) btn.onclick = () => { renderUsage(); };
      }
      async function renderUsage() {
        document.querySelectorAll('#usage-buckets [data-range]').forEach((b) =>
          b.classList.toggle("active-bucket", b.getAttribute("data-range") === usageRange));
        const q = "?range=" + usageRange;
        const admin = isAdmin();
        // Skill review stats and LLM token usage share this page: both answer
        // "what did this cost / who is reviewing", and split across two pages
        // they duplicated the per-user table. The project/run breakdowns stay
        // admin-only (the server enforces it too).
        // /api/usage is the ONE load on this page whose fallback was a
        // SPECIFIC NUMBER: {rows:[]} fed section(), which printed 合计 0
        // tokens over two tables. An empty list says "nothing here"; a 0 is a
        // claim somebody can screenshot and take to a cost review. So this
        // one reads through api() and keeps the error, the same shape
        // loadProjectRules and renderUsers use.
        // The other three loads below now read through api() too, for the
        // reason above one step removed: their fallbacks were not a number but
        // they were still a POSITIVE sentence -- 期内暂无 skill 评审记录 /
        // 暂无项目数据 / 暂无运行 -- printed on a failure nobody was told
        // about. One bar per DATA SOURCE, so each keeps its own err.
        let usageData = null, usageErr = null;
        try { usageData = await api("/api/usage" + q); }
        catch (e) {
          // api() has already cleared the token and raised the login gate.
          // Returning here also means the three requests below are never
          // issued — deliberate: painting 期内暂无 skill 评审记录 / 暂无项目数据 /
          // 暂无运行 under a login overlay is three more empty states that
          // are not true. Same precedent as renderTokens / renderUsers.
          if (e && e.message === "unauthorized") return;
          usageErr = e;
        }
        // 三个子请求的失败各自是一个数据源的失败,各画各的 bar。
        // 串行 await,不合成 Promise.all:四节的顺序就是读者从上往下读的顺序,
        // 而且合并之后一条失败的堆栈分不清是哪一条。
        // null,不是 {rows:[]}:失败与「真的是空的」必须在类型层面分得开,否则
        // 空结果被当成加载失败(或反过来)只能靠断言去兜。
        // 非 admin 时 byProject / runsRes 也是 null,但那是因为压根没发请求 ——
        // 「非 admin」看 admin 这个本地变量,「加载失败」看 xxxErr,两副面孔,
        // 不再共用一个 {rows:[]} 当证据。
        let skill = null, skillErr = null;
        try { skill = await api("/api/usage/skill" + q); }
        catch (e) {
          // 这次请求所属的会话已经结束 —— 吃到 401,或者答案属于一个已经被换掉
          // 的会话(见 staleSession);两种情形下登录罩都已经盖上,后面两个请求
          // 不再发出 —— 与上面 /api/usage 的 return 同一个理由。
          if (e && e.message === "unauthorized") return;
          skillErr = e;
        }
        let byProject = null, projectsErr = null;
        if (admin) {
          try { byProject = await api("/api/usage/skill/projects" + q); }
          catch (e) {
            if (e && e.message === "unauthorized") return;
            projectsErr = e;
          }
        }
        let runsRes = null, runsErr = null;
        if (admin) {
          try { runsRes = await api("/api/usage/skill/runs" + q + "&limit=100"); }
          catch (e) {
            if (e && e.message === "unauthorized") return;
            runsErr = e;
          }
        }
        // usageErr && usageData === null: the ternary is what keeps this line
        // from reading a property off null. Not a cosmetic guard — without it
        // the whole render throws on the failure path and #usage keeps
        // whatever was on it before, which is worse than the 0 this round is
        // removing. (Same shape as projectRulesSection's tally.)
        const rows = usageErr ? [] : (usageData.rows || []);
        const fmt = (n) => Number(n || 0).toLocaleString();
        const period = USAGE_RANGES[usageRange];
        // Prefer the identity provider's display name: a provisioned handle is
        // often a 64-char opaque subject, which makes the column unreadable.
        const who = (r) => r.userName || r.userLabel || r.userId || "—";

        // 1) Per-user review effort + efficiency. Admins see everyone.
        const skillSection = () => {
          if (skillErr) {
            // 标题在这里只能从本地 admin 推:带 scope 的那个响应正是失败的那个。
            // 服务端契约(rest-api.ts 的 /api/usage/skill handler:scope = admin
            // ? "all" : "self",由 packages/server/test/usage-api.test.ts 的两条
            // scope 断言锁住;那份服务端测试本轮未单独运行)保证两者同义。
            // 旧写法把这件事交给 fallback 里的 scope:"self" 决定 —— 管理员
            // 请求失败时看到的是「我的评审用量」,一个 fallback 值反过来定义了
            // 页面在说谁的数。
            // 成功态那一行一个字节都没动:它读 skill.scope,仍以服务端为准。
            // 这里的 h3 随 admin 变,而这条 bar 的 subject 是闭表里的常量
            // 「评审用量」—— 两者不一致是故意的。闭表是常量表,不为了跟标题
            // 对齐而变成动态表。
            return \`<h3>\${admin ? "用户评审效率" : "我的评审用量"}</h3>\` + jobsErrorBarHtml("usage-skill");
          }
          const list = skill.rows || [];
          const title = skill.scope === "all" ? "用户评审效率" : "我的评审用量";
          if (!list.length) {
            return \`<h3>\${title}</h3><p class="muted">\${period}内暂无 skill 评审记录。用本地评审 skill 跑一次评审后会自动上报:次数、问题明细与耗时(不含源码,也没有 token 计数)。</p>\`;
          }
          const trs = list.map((r) => \`<tr>
            <td class="clip" title="\${esc(who(r))}">\${esc(who(r))}</td>
            <td>\${rateCell(r.cleanFirstPass, r.changesReviewed, "改动")}</td>
            <td><b>\${fmt(r.runs)}</b>\${r.changesReviewed && r.changesReviewed !== r.runs ? \` <span class="muted">/ \${fmt(r.changesReviewed)} 改动</span>\` : ""}</td>
            <td>\${fmt(r.findings)} <span class="muted">/ 次 \${(Number(r.findingsPerRun) || 0).toFixed(1)}</span></td>
            <td class="nowrap"><span class="sev sev-critical">\${fmt(r.critical)}</span> / <span class="sev sev-major">\${fmt(r.major)}</span> / <span class="sev sev-minor">\${fmt(r.minor)}</span> / <span class="sev sev-info">\${fmt(r.info)}</span></td>
            <td>\${rateCell(r.fixesApplied, r.fixesProposed, "条")}</td>
            <td class="nowrap">\${fmtDur(r.p50ActiveMs)} <span class="muted">/ \${fmtDur(r.p90ActiveMs)}</span></td>
            <td class="muted">\${r.timedRuns ? Math.round(Number(r.waitRatio || 0) * 100) + "%" : "—"}</td>
            <td class="muted nowrap">\${fmt(r.scopeWorking)} / \${fmt(r.scopeBranch)} / \${fmt(r.scopeWhole)}</td>
            <td class="muted nowrap">\${fmt(r.projects)} 项目 · \${fmt(r.activeDays)} 天</td>
            <td class="muted">\${!r.rulesOwned
              ? "—"
              : admin
                // Admins can go from the number to the rules behind it: the cell
                // jumps to 规则集 filtered to this person.
                ? \`<a href="#rulesets" data-rules-of="\${esc(who(r))}" title="查看 \${esc(who(r))} 名下的全部规则">\${fmt(r.rulesHit)}/\${fmt(r.rulesOwned)}</a>\`
                : \`\${fmt(r.rulesHit)}/\${fmt(r.rulesOwned)}\`}</td>
            <td class="muted nowrap">\${esc(String(r.lastAt || "").slice(0, 16).replace("T", " "))}</td>
          </tr>\`).join("");
          const count = skill.scope === "all" ? \` <span class="muted">\${list.length} 位用户 · \${period}</span>\` : \` <span class="muted">\${period}</span>\`;
          return \`<h3>\${title}\${count}</h3>
            <p class="muted">
              <b>一次过审</b>:该改动<b>第一次</b>评审就没有 major/critical(与门禁的拦截线一致)。按<b>改动</b>而非运行计数 —— 改完再审会产生额外运行,按运行算会把同一次失败重复计入。<br/>
              <b>净耗时</b>已扣除等待用户输入的时间,取<b>中位数 / P90</b>而非均值(一次超长评审就能把均值带偏)。<b>等待占比</b>是等人时间占墙钟的比例。<br/>
              <b>评审时机</b>=工作区/分支/全项目的次数:工作区占比高说明边写边审,只有分支说明等到提 PR 才审、问题发现得晚。<b>规则贡献</b>=你沉淀的规则中已命中/生效总数\${admin ? "(点数字可看该用户名下的全部规则)" : ""}。<br/>
              耗时与问题数只有结合<b>改动规模</b>才可比,均值仅统计上报了对应字段的运行(旧版 skill 不上报)。
            </p>
            <table><thead><tr><th>用户</th><th>一次过审</th><th>运行</th><th>问题</th><th class="nowrap">致命/严重/次要/提示</th><th>修复采纳</th><th class="nowrap">净耗时 中位/P90</th><th>等待占比</th><th class="nowrap">评审时机</th><th>覆盖</th><th>规则贡献</th><th>最近</th></tr></thead><tbody>\${trs}</tbody></table>\`;
        };

        // 2) Per-project problem summary (admin) — what a project keeps getting wrong.
        const projectSection = () => {
          if (!admin) return "";
          // 标题留着,bar 在下面(r_81b26342 的顺序:说明/标题在上,错误条在下)。
          // 「项目问题汇总」是这一节的名字,不是对数据的断言,失败时照样成立;
          // 被换掉的是「<period>内暂无项目数据。」—— 那是一句能被截图当证据的
          // 肯定句。失败态不套 <details>:折叠起来的错误条等于没有。
          if (projectsErr) return \`<h3>项目问题汇总</h3>\` + jobsErrorBarHtml("usage-projects");
          const projects = byProject.rows || [];
          if (!projects.length) {
            return \`<h3>项目问题汇总</h3><p class="muted">\${period}内暂无项目数据。</p>\`;
          }
          const cards = projects.map((p, i) => {
            const probs = p.problems || [];
            const rs = probs.map((pr) => \`<tr>
              <td>\${sevBadge(pr.severity)}</td>
              <td class="clip" title="\${esc(pr.title)}">\${esc(pr.title)}</td>
              <td><b>\${fmt(pr.count)}</b></td>
              <td class="clip muted" title="\${esc((pr.files || []).join(" "))}">\${(pr.files || []).map((f) => \`<code>\${esc(f)}</code>\`).join(" ") || "—"}</td>
            </tr>\`).join("");
            const body = probs.length
              ? \`<table><thead><tr><th>严重度</th><th>问题</th><th>出现次数</th><th>涉及文件</th></tr></thead><tbody>\${rs}</tbody></table>\`
              : '<p class="muted">这些运行只上报了问题数量,没有明细(旧版 skill)。</p>';
            return \`<details class="stats-proj"\${i === 0 ? " open" : ""}>
              <summary>
                <span class="stats-proj-name">\${esc(p.project || "(未知项目)")}</span>
                <span class="muted">\${fmt(p.runs)} 次评审 · \${fmt(p.reviewers)} 人 · \${fmt(p.findings)} 个问题</span>
                <span class="stats-sevs">\${sevBadge("critical")} \${fmt(p.critical)} · \${sevBadge("major")} \${fmt(p.major)} · \${sevBadge("minor")} \${fmt(p.minor)} · \${sevBadge("info")} \${fmt(p.info)}</span>
              </summary>
              \${body}
            </details>\`;
          }).join("");
          return \`<details class="stats-group" open><summary><h3>项目问题汇总 <span class="muted">\${projects.length} 个项目 · \${period}</span></h3></summary>
            <p class="muted">同一「严重度 + 标题」的问题跨运行合并计数,出现次数最多的排在前面 —— 反复出现的才值得沉淀成规则。</p>\${cards}</details>\`;
        };

        // 3) Raw runs (admin), each expandable into its findings.
        const runsSection = () => {
          if (!admin) return "";
          if (runsErr) return \`<h3>运行明细</h3>\` + jobsErrorBarHtml("usage-runs");
          const runs = runsRes.runs || [];
          if (!runs.length) return \`<h3>运行明细</h3><p class="muted">\${period}内暂无运行。</p>\`;
          // Collapsed by default: this can be a hundred cards, and left expanded
          // it buries everything below it (the token tables used to end up ~87
          // blocks down the page).
          const items = runs.map((r) => {
            const fs = r.findings || [];
            const rs = fs.map((f) => \`<tr>
              <td>\${sevBadge(f.severity)}</td>
              <td class="clip"><code title="\${esc(f.filePath || "—")}">\${esc(f.filePath || "—")}\${f.line ? ":" + esc(f.line) : ""}</code></td>
              <td class="wrap">\${esc(f.title)}\${f.detail ? \`<br/><span class="muted">\${esc(f.detail)}</span>\` : ""}\${f.suggestion ? \`<br/>💡 <span class="muted">\${esc(f.suggestion)}</span>\` : ""}</td>
            </tr>\`).join("");
            const body = fs.length
              ? \`<table><thead><tr><th>严重度</th><th>位置</th><th>问题</th></tr></thead><tbody>\${rs}</tbody></table>\`
              : '<p class="muted">该运行没有上报问题明细。</p>';
            const total = Number(r.critical||0)+Number(r.major||0)+Number(r.minor||0)+Number(r.info||0);
            return \`<details class="stats-proj">
              <summary>
                <span class="muted">\${esc(String(r.at || "").slice(0, 16).replace("T", " "))}</span>
                <span class="stats-proj-name">\${esc(who(r))}</span>
                <span class="muted">\${esc(r.project || "(未知项目)")} · \${esc(r.scope)} · \${total} 个问题</span>
                <span class="muted">净 \${fmtDur(r.activeMs)} / 总 \${fmtDur(r.durationMs)}</span>
              </summary>
              \${body}
            </details>\`;
          }).join("");
          return \`<details class="stats-group"><summary><h3>运行明细 <span class="muted">最近 \${runs.length} 次 · \${period}</span></h3></summary>\${items}</details>\`;
        };

        const section = (title, src) => {
          const list = rows.filter((r) => r.source === src);
          const total = list.reduce((s, r) => s + (r.totalTokens || 0), 0);
          if (!list.length) {
            return \`<h3>\${title} <span class="muted">合计 0 tokens</span></h3><p class="muted">暂无用量数据。</p>\`;
          }
          const trs = list.map((r) =>
            \`<tr><td>\${esc(r.bucket)}</td><td>\${esc(r.sourceLabel)}</td><td>\${fmt(r.inputTokens)}</td><td>\${fmt(r.outputTokens)}</td><td><b>\${fmt(r.totalTokens)}</b></td><td>\${r.runs}</td><td>\${r.estimated ? '<span class="muted">估算</span>' : "实际"}</td></tr>\`
          ).join("");
          return \`<h3>\${title} <span class="muted">合计 \${fmt(total)} tokens</span></h3>
            <table><thead><tr><th>周期</th><th>任务</th><th>输入</th><th>输出</th><th>合计</th><th>次数</th><th>类型</th></tr></thead><tbody>\${trs}</tbody></table>\`;
        };
        // ONE bar, not two: both tables are fed by the SAME request, and the
        // closed table splits by data source, not by container. The two sub
        // headings 定时扫描 (schedules) / 临时任务 (tasks) go WITH the tables —
        // they are data labels, and the 合计 0 tokens that this round exists
        // to remove was printed inside them. The big heading above them stays:
        // its period comes from the range whitelist, not from the response
        // that failed, so it is still true and it gives the bar its context
        // (r_81b26342 case 3).
        const tokenTables = usageErr
          ? jobsErrorBarHtml("usage-tokens")
          : section("定时扫描 (schedules)", "schedule") + section("临时任务 (tasks)", "task");
        document.querySelector("#usage").innerHTML =
          \`<p class="muted">统计范围:<b>\${esc(period)}</b>(所有区块都按这个范围过滤)。Token 消耗的行按日/周/月汇总,粒度随范围自动选择;"估算"为按文本长度近似(引擎未上报真实用量时)。</p>\`
          // Order matters: the two summary tables first, then the drill-downs.
          // Token usage sat last behind ~87 expandable cards and read as missing.
          + skillSection()
          + \`<h3 style="margin-top:26px">服务端任务 Token 消耗 <span class="muted">\${esc(period)}</span></h3>\`
          + tokenTables
          + projectSection()
          + runsSection();
        // 四条 bar 的文案与重试,全部经同一个绑定口;谁失败了谁才有 bar。
        // 顺序与它们在 DOM 里的顺序无关 —— 每一条按自己的 id 找自己的元素。
        bindUsageBar("usage-skill", skillErr);
        bindUsageBar("usage-projects", projectsErr);
        bindUsageBar("usage-runs", runsErr);
        bindUsageBar("usage-tokens", usageErr);
        wrapTables(document.querySelector("#usage"));
        // 规则贡献 → that person's rulesets. The hash change switches the view;
        // this only leaves the name behind for renderRulesets to filter by.
        document.querySelectorAll("#usage [data-rules-of]").forEach((a) =>
          (a.onclick = () => { rulesOwnerSeed = a.getAttribute("data-rules-of"); }));
      }

      // --- Integrations: API & MCP docs ---
      async function renderIntegrations() {
        const o = esc(location.origin);
        const skill = await getSkillToken(); // token baked into the install commands
        // location.origin, NOT o: o is already esc()'d here, and installBlocks
        // esc()s the command again — that would double-escape data-copy.
        const installSection = skill
          ? installBlocks((h) => skillInstallCmd(skill, h, location.origin))
          : skillUnavailableHtml();
        document.querySelector("#integrations").innerHTML = \`
          <p class="muted">用上方创建的个人访问令牌(<code>rpat_…</code>)调用 REST API 或接入 MCP。令牌继承你的角色:viewer 只读,写操作(新建任务、触发扫描)需 member+(由管理员升级)。令牌只在创建时显示一次。</p>

          <h3>REST API</h3>
          <p class="muted">Base URL <code>\${o}</code> · 认证头 <code>Authorization: Bearer rpat_…</code> · 健康检查 <code>GET /api/health</code> 免鉴权。</p>
          <pre># 触发一次 PR 评审(member+)
curl -X POST \${o}/api/tasks -H "Authorization: Bearer rpat_…" -H "Content-Type: application/json" -d '{"platform":"github","repoFullName":"owner/repo","prNumber":123}'

# 列出定时扫描 / 评审任务(任意已登录用户)
curl \${o}/api/schedules -H "Authorization: Bearer rpat_…"
curl \${o}/api/jobs      -H "Authorization: Bearer rpat_…"</pre>

          <h3>MCP(Model Context Protocol)</h3>
          <p class="muted">Streamable HTTP 端点:<code>POST \${o}/mcp</code>(JSON-RPC 2.0,用同一个 <code>rpat_…</code> 鉴权)。在支持远程 MCP 的客户端(Claude Code、Cursor 等)里配置:</p>
          <pre>{
  "mcpServers": {
    "reviewpilot": {
      "type": "http",
      "url": "\${o}/mcp",
      "headers": { "Authorization": "Bearer rpat_…" }
    }
  }
}</pre>
          <p class="muted">可用工具(按你的角色过滤):<code>whoami</code>、<code>list_schedules</code>、<code>list_jobs</code>、<code>get_job</code>(只读);<code>create_review_task</code>、<code>run_schedule</code>(member+)。</p>

          <h3>本地评审 Skill(Claude Code / Codex / Cursor)</h3>
          <p class="muted">在你本机的 Agent 里装一个本地评审 skill —— 与本服务<b>同一评审内核</b>,但完全在本地运行(由你本机的 Agent 执行,代码不出本机)。三条命令装的是同一套内核,只是安装目录与 MCP 注册方式随宿主不同,<b>按你使用的 Agent 选一条</b>;都<strong>已内置你的 token</strong>,复制运行即可、无需再配置:</p>
          \${installSection}
          <p class="muted">安装后在 Agent 里说「评审一下我的改动」即可:自动按工作区改动 / 分支差异 / 全项目评审;若本机装了 code-review-graph,会带上风险排序与测试缺口。也可直接查看各平台版本的原文:<code>\${o}/skill/claude/SKILL.md</code>、<code>\${o}/skill/codex/SKILL.md</code>、<code>\${o}/skill/cursor/SKILL.md</code>。</p>
          <p class="muted">这是<b>编排型</b> skill:还可以说「让 &lt;用户名&gt; 帮我 review 我的改动」—— 它会拉取该用户的公开规则集,并按改动文件<b>本地按需</b>加载相关规则(代码不出本机)。规则集的创建与发现见左侧「评审规则集」。</p>
        \`;
        addCopyButtons(document.querySelector("#integrations"));
      }

      // Durations are stored in ms; show whichever unit stays readable.
      function fmtDur(ms) {
        const n = Number(ms || 0);
        if (!n) return "—";
        if (n < 1000) return n + "ms";
        if (n < 60000) return (n / 1000).toFixed(1) + "s";
        const m = Math.floor(n / 60000);
        const s = Math.round((n % 60000) / 1000);
        return m + "m" + (s ? " " + s + "s" : "");
      }
      // A rate as "83% (5/6 改动)" — always show the denominator, so a 100% built
      // on a single sample can't be mistaken for a track record.
      function rateCell(num, den, unit) {
        const n = Number(num) || 0, d = Number(den) || 0;
        if (!d) return '<span class="muted">—</span>';
        const pct = Math.round((n / d) * 100);
        const tone = pct >= 80 ? "rate-good" : pct >= 50 ? "rate-mid" : "rate-low";
        return \`<span class="\${tone}"><b>\${pct}%</b></span> <span class="muted">\${n}/\${d} \${unit}</span>\`;
      }

      // --- Users (admin only) ---
      // --- Review gate: per-project attestation enforcement policy (admin) ---
      async function renderGate() {
        const host = document.getElementById("gate");
        let data;
        try { data = await api("/api/attest/policies"); }
        catch (e) {
          host.innerHTML = '<p class="muted">评审门禁不可用:服务器未配置签名密钥(ATTEST_SIGNING_KEY),或你不是管理员。</p>';
          return;
        }
        const ENF = ["off", "warn", "block"];
        const SEV = ["info", "minor", "major", "critical"];
        const opt = (list, v) => list.map((o) => \`<option\${o === v ? " selected" : ""}>\${o}</option>\`).join("");
        const g = data.global || { enforce: "warn", blockSeverity: "major" };
        const ovs = data.overrides || [];
        const ovRows = ovs.map((o) => \`
          <tr data-proj="\${esc(o.project)}">
            <td class="clip muted" title="\${esc(o.project)}">\${esc(o.project)}</td>
            <td><select data-ok="enforce">\${opt(ENF, o.enforce)}</select></td>
            <td><select data-ok="blockSeverity">\${opt(SEV, o.blockSeverity)}</select></td>
            <td class="actions"><span class="btn-row"><button class="secondary" data-save-ov>保存</button> <button class="secondary" data-del-ov>删除</button></span></td>
          </tr>\`).join("");
        host.innerHTML =
          \`<p class="muted">门禁强度<strong>按项目独立</strong>配置。<strong>全局默认</strong>适用于未单独设置的项目;<strong>项目覆盖</strong>只影响该项目。<code>enforce</code>:off/warn 不拦截,block 时在 <code>blockSeverity</code> 及以上严重度拦截合并。</p>
           <h3>全局默认</h3>
           <div class="rule-row" id="gate-global">
             <div class="rule-grid2" style="align-items:center;gap:10px;flex-wrap:wrap">
               <span class="muted">enforce</span><select data-gk="enforce">\${opt(ENF, g.enforce)}</select>
               <span class="muted">blockSeverity</span><select data-gk="blockSeverity">\${opt(SEV, g.blockSeverity)}</select>
               <button data-save-global>保存全局</button>
             </div>
           </div>
           <h3>项目覆盖</h3>
           \${ovs.length
             ? \`<table><thead><tr><th>项目</th><th>enforce</th><th>blockSeverity</th><th class="actions">操作</th></tr></thead><tbody>\${ovRows}</tbody></table>\`
             : '<p class="muted">暂无项目覆盖 —— 所有项目都用全局默认。</p>'}
           <h3>新增项目覆盖</h3>
           <div class="rule-row">
             <div class="rule-grid2" style="align-items:center;gap:10px;flex-wrap:wrap">
               <input id="ov-project" placeholder="项目 key,如 github.com/acme/app" style="min-width:280px" />
               <select id="ov-enforce">\${opt(ENF, "block")}</select>
               <select id="ov-sev">\${opt(SEV, "major")}</select>
               <button id="ov-add">添加覆盖</button>
             </div>
           </div>
           <p class="muted result" id="gate-result"></p>\`;

        const out = document.getElementById("gate-result");
        const put = async (payload) => {
          out.textContent = "";
          try {
            await api("/api/attest/policy", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });
            renderGate();
          } catch (e) { out.textContent = "✗ " + e.message; }
        };
        document.querySelector("[data-save-global]").onclick = () => {
          const box = document.getElementById("gate-global");
          put({ enforce: box.querySelector('[data-gk="enforce"]').value, blockSeverity: box.querySelector('[data-gk="blockSeverity"]').value });
        };
        document.querySelectorAll("[data-save-ov]").forEach((b) => (b.onclick = () => {
          const row = b.closest("tr");
          put({ project: row.dataset.proj, enforce: row.querySelector('[data-ok="enforce"]').value, blockSeverity: row.querySelector('[data-ok="blockSeverity"]').value });
        }));
        document.querySelectorAll("[data-del-ov]").forEach((b) => (b.onclick = async () => {
          const row = b.closest("tr");
          if (!confirm("删除该项目覆盖?该项目将回退到全局默认。")) return;
          try { await api("/api/attest/policy?project=" + encodeURIComponent(row.dataset.proj), { method: "DELETE" }); renderGate(); }
          catch (e) { out.textContent = "✗ " + e.message; }
        }));
        document.getElementById("ov-add").onclick = () => {
          const proj = document.getElementById("ov-project").value.trim();
          if (!proj) { out.textContent = "✗ 请填写项目 key"; return; }
          put({ project: proj, enforce: document.getElementById("ov-enforce").value, blockSeverity: document.getElementById("ov-sev").value });
        };
      }

      async function renderUsers() {
        if (!isAdmin()) { document.querySelector("#users").innerHTML = '<p class="muted">仅管理员可见。</p>'; return; }
        // The user list used to come through load() with an empty-array
        // fallback, and load() hands its fallback back on ANY failure — so a
        // 500, a 403 or a 2xx that is not JSON all painted a table with nothing
        // but a header, and, when roles are IdP-managed, a note above it saying
        // the roles come from authentik. On the one section that answers "who
        // is on this deployment", those two read together as "the IdP synced
        // nobody" — to the one reader who would then go digging through
        // authentik groups for users that were never missing.
        // null rather than [] on purpose: a 200 that really returned [] has to
        // stay structurally distinguishable from a failure (same reasoning as
        // renderTokens).
        let users = null, err = null;
        try { users = await api("/api/users"); }
        catch (e) {
          // The session this request was made under is over — a 401, or an
          // answer refused because the session had already been replaced; the
          // login gate is up either way (staleSession). The section is behind
          // an overlay, and a retry button under it would only earn another
          // refusal. Same precedent as renderTokens.
          if (e && e.message === "unauthorized") return;
          err = e;
        }
        const roleOpts = (sel) => ["viewer", "member", "admin"]
          .map((r) => \`<option value="\${r}"\${r === sel ? " selected" : ""}>\${ROLE_LABEL[r]}</option>\`).join("");
        // When roles are IdP-managed, show them read-only; otherwise an editable select.
        const roleCell = (u) => rolesManagedExt
          ? \`<td><span class="status role-\${esc(u.role)}">\${esc(ROLE_LABEL[u.role] || u.role)}</span></td>\`
          : \`<td><select data-role-for="\${esc(u.id)}">\${roleOpts(u.role)}</select></td>\`;
        // Hide the synthetic placeholder email for accounts the IdP gave no email.
        const emailOf = (u) => (u.email && !u.email.endsWith("@users.noreply.local") ? u.email : "—");
        // The bar replaces the TABLE and nothing else. The note below comes from
        // /api/auth/me — a different request, one that succeeded — and its second
        // sentence ("请在 authentik 中调整用户所属的组") is still something the
        // reader can act on with the table missing, so it stays, and stays ABOVE
        // the bar (r_81b26342 case 3). Its FIRST sentence is the half of case 3
        // that does not survive, and it now has two tiers — see NOTE_HEAD_OK /
        // NOTE_HEAD_ERR below.
        let section;
        if (err) {
          section = jobsErrorBarHtml("users");
        } else {
          const rows = users.map((u) =>
            \`<tr><td class="clip" title="\${esc(u.name || "—")}">\${esc(u.name || "—")}</td><td class="clip muted" title="\${esc(emailOf(u))}">\${esc(emailOf(u))}</td>\${roleCell(u)}<td class="muted">\${esc(u.createdAt)}</td></tr>\`
          ).join("");
          section = \`<table><thead><tr><th>名称</th><th>邮箱</th><th>角色</th><th>创建时间</th></tr></thead><tbody>\${rows}</tbody></table>\`;
        }
        // 「此处只读」指的是表里那一列只读的角色单元格(roleCell)。表被错误条
        // 整条替换掉之后它没有指代对象,所以失败态换成一句讲这个页面本身的话:
        // 这个页面不接受改角色,这件事和表在不在无关,而且它和第 2 句接得上 ——
        // 不在这改,去 authentik 改。第 2 句两态都成立,原文一个字不动。
        // 两档的开头逐字相同,既因为那半句本来就是部署事实、与表无关,也因为
        // dom-probes 的 USERS_PROBE 靠这个前缀在 #users 里认出这一段。
        const NOTE_HEAD_OK = "角色由身份提供方(authentik)按用户组统一管理,此处只读。";
        const NOTE_HEAD_ERR = "角色由身份提供方(authentik)按用户组统一管理,不在这个页面上改。";
        const note = rolesManagedExt
          ? '<p class="muted">' + (err ? NOTE_HEAD_ERR : NOTE_HEAD_OK) + '请在 authentik 中调整用户所属的组。</p>'
          : "";
        document.querySelector("#users").innerHTML = note + section;
        if (err) {
          // textContent, never innerHTML: jobsErrorText's 4xx branch carries the
          // server's own wording and is not html-escaped.
          document.getElementById("users-error-text").textContent = jobsErrorText(err, "users");
          // Re-run the whole render, and set no timer: #users is not polled.
          document.getElementById("users-error-retry").onclick = () => { renderUsers(); };
        }
        wrapTables(document.querySelector("#users"));
        document.querySelectorAll('#users [data-role-for]').forEach((sel) => {
          sel.onchange = async () => {
            try {
              await api("/api/users/" + sel.getAttribute("data-role-for") + "/role", {
                method: "PATCH", headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ role: sel.value }),
              });
            } catch (e) { alert(e.message); renderUsers(); }
          };
        });
      }

      // #schedules is the same shape as #jobs: one section fed by exactly one
      // request, repainted by the same 5s refresh(). So it gets the same bar
      // and the same no-rebuild rule — see showJobsError above for why that
      // rule is load-bearing rather than cosmetic (a rebuilt bar swaps the
      // retry button out from under a finger every 5 seconds).
      //
      // It does NOT get a backoff, and that is scoped out on purpose rather
      // than forgotten: the request rhythm stays byte-identical to what it is
      // today. jobsBackoffMs(1) is 0 anyway, so even over in loadJobs one
      // failure already means "try again on the next 5s tick".
      function showSchedulesError(err) {
        if (!document.getElementById("schedules-error")) {
          document.querySelector("#schedules").innerHTML = jobsErrorBarHtml("schedules");
          document.getElementById("schedules-error-retry").onclick = () => { loadSchedules(); };
        }
        document.getElementById("schedules-error-text").textContent = jobsErrorText(err, "schedules");
      }

      // Not load("/api/schedules", []): that swallowed every failure into the
      // fallback, and renderSchedules turns [] into "暂无定时扫描。点上方 +
      // 新建定时扫描" — telling a reader with ten live scans that they have
      // none, every 5 seconds, and inviting them to make another.
      async function loadSchedules() {
        let schedules;
        try {
          schedules = await api("/api/schedules");
        } catch (e) {
          // The session this request was made under is over — a 401, or an
          // answer refused because the session had already been replaced; the
          // login gate is up either way (staleSession), so the section sits
          // behind an overlay and a banner under it would only mislead.
          // Same guard, same reason, as loadJobs and renderTokens.
          if (e && e.message === "unauthorized") return;
          console.error(e);                        // already redacted; see api()
          showSchedulesError(e);
          return;
        }
        renderSchedules(schedules);
      }

      // The jobs list deliberately does not go through load(): when it fails the
      // user has to see that it failed, not demo rows standing in for real ones.
      // The backoff is scoped to this one call — the 5s setInterval below and
      // the other loaders are untouched (loadSchedules just above deliberately
      // has none this round: same request rhythm as before).
      let jobsSkipUntil = 0;
      let jobsFailStreak = 0;
      async function loadJobs() {
        if (Date.now() < jobsSkipUntil) return;   // still backing off; skip this tick
        let jobs;
        try {
          // 这里的 50 必须和 JOBS_LIMIT 相同:页面表脚把它当成「最多显示最近多少
          // 条」讲给用户听。保留成字面量是有意的 —— 测试里有一条绝对值断言直接盯
          // 着这条请求串本身;双写之间的漂移由那组一致性断言守住。
          jobs = await api("/api/jobs?limit=50");
        } catch (e) {
          // The session this request was made under is over — a 401, or an
          // answer refused because the session had already been replaced; the
          // login gate is up either way (staleSession), so the list sits
          // behind an overlay and a load-failure banner on top of that
          // would only mislead. Nor does it advance the backoff, which would
          // otherwise swallow the first refresh after signing back in.
          if (e && e.message === "unauthorized") return;
          console.error(e);                        // the raw message stays in the console
          jobsFailStreak += 1;
          // First failure waits for the normal 5s tick; then 15s, then 60s.
          const wait = jobsBackoffMs(jobsFailStreak);
          // Keep the 0 as a literal 0: jobsSkipUntil = 0 means "do not skip",
          // while Date.now() + 0 would put the next tick right on the boundary.
          jobsSkipUntil = wait ? Date.now() + wait : 0;
          showJobsError(e);
          return;
        }
        jobsFailStreak = 0; jobsSkipUntil = 0;
        renderJobs(jobs);
      }

      async function refresh() {
        if (!me) return;
        await loadSchedules();
        await loadJobs();
        // Keep an open task detail's progress/logs fresh while polling.
        const [v, sub] = (location.hash.slice(1) || "").split("/");
        if (v === "tasks" && sub) showJob(sub);
      }

      // Boot retry schedule: three attempts, sleeping between them.
      //
      // Why its own ladder and not one of the page's existing timers:
      //   setInterval(refresh, 5000) drives several blocks at once and
      //   refresh() opens with its own identity guard, so making it carry boot
      //   retries would be a second job inside one timer.
      //   jobsBackoffMs's ladder exists to take LOAD OFF a background poll.
      //   This is the opposite job: it blocks the first screen and wants a
      //   definite answer fast. loadJobs already says as much where it reads
      //   jobsSkipUntil.
      // Not injectable on purpose: the DOM harness drives these with Chrome's
      // virtual clock, so four seconds of page time cost well under a second
      // of wall clock and no test seam has to exist in shipped code.
      const BOOT_RETRY_DELAYS_MS = [1000, 3000];

      async function init() {
        consumeAuthFragment(); // pick up a session/error returned by the OIDC redirect
        if (token()) {
          const boot = document.getElementById("boot-status");
          // Written synchronously, BEFORE the first await: while identity is
          // unknown this is the only thing in <main>, because showView has not
          // run and every view is display:none.
          boot.textContent = "正在连接服务,重试中…";
          let retryable = true;
          // 这个循环有两种「没拿到身份」的结局,收尾处要分开对待,所以多记
          // 一个标志:代际检查命中(会话在请求飞行中被换掉)是其中一种。
          let sessionChanged = false;
          for (let i = 0; i < BOOT_RETRY_DELAYS_MS.length + 1; i++) {
            // The token this attempt is made with. If it changed while the
            // request was in flight — the reader logged out, or logged in
            // again — the answer belongs to a session that is gone, so drop it
            // and stop: this loop no longer has a say.
            //
            // The general case is handled one layer down now: api() stamps
            // each request with the session generation and refuses to hand
            // back an answer made under a generation that is gone. This check
            // stays because the two cover different sets — the counter only
            // moves when THIS page calls setToken, while comparing the token
            // string against storage also catches another tab rewriting
            // rp_session. Both end in the same two statements, so they cannot
            // disagree about what to do; whichever notices first wins.
            const sent = token();
            try {
              const meRes = await api("/api/auth/me");
              if (token() !== sent) { me = null; sessionChanged = true; break; }
              me = meRes.user;
              rolesManagedExt = !!meRes.rolesManagedExternally;
              break;
            } catch (e) {
              me = null;
              // 代际丢弃:api() 判定这次回答属于一个已经不在的会话。它不是一次
              // 失败,重发只会拿回同一个结论,所以不经 authRetryable、不占这个
              // 循环的重试预算,也不写任何「连接失败」。收尾处按 sessionChanged
              // 那一支走。
              if (e && e.sessionStale) { sessionChanged = true; break; }
              // authRetryable reads only e.message and answers true/false. The
              // message itself carries the endpoint path and must not reach
              // the DOM, so nothing below writes it anywhere.
              retryable = authRetryable(e);
              if (!retryable) break;
              if (i < BOOT_RETRY_DELAYS_MS.length)
                await new Promise((r) => setTimeout(r, BOOT_RETRY_DELAYS_MS[i]));
            }
          }
          // Success, retries exhausted and refused-outright all pass here.
          boot.textContent = "";
          // 代际检查命中时两条路都不走(fu_7cebead2)。
          //
          // 不写「连接服务失败」:服务刚刚正常应答了这一次请求,只是答案属于
          // 一个已经不在的会话。retryable 还停在它的初值 true 上,所以这一支
          // 原本会写出那句话 —— 一句假话。
          //
          // 也不清令牌:storage 里躺着的是一个**更新**的会话,清掉它等于把
          // 用户刚拿到的登录状态扔了。
          //
          // 两条都不走。收尾由下面那一支接手,写出一句固定提示。
          //
          // 用新令牌自动重走一次是另一条路,**本轮范围之外**:它要带的次数
          // 上限、与现有重试预算的隔离、以及防止连续换令牌打转的论证都还没有
          // 定下来。所以这一支仍然要读者自己刷新一次,区别只在于页面现在把
          // 这件事说出来了。
          if (!me && !sessionChanged) {
            // Only the retryable kinds end with the token still in place, and
            // only they get a word about it. Fixed text, textContent, no part
            // of any message or URL.
            if (retryable)
              document.getElementById("boot-fail").textContent =
                "连接服务失败,请稍后重试(登录状态仍然保留)";
            // Otherwise the server read the request and refused it: the login
            // gate IS the whole story, and saying the connection failed would
            // be a false sentence. Drop the token so the reader comes back
            // through the identity provider. api() has already done this for a
            // 401; doing it again is idempotent and keeps one rule here
            // instead of two. #auth-result is touched by neither path, so an
            // OIDC error already sitting there stays readable.
            else setToken("");
          }
          // 代际检查命中。storage 里躺着的是一个**更新**的会话,页面却停在
          // 登录门上一个字不说 —— 读者没有理由知道按一下 F5 就能进去。这一句
          // 把它说出来。固定文案,textContent,不插值任何 message、URL、令牌
          // 或 id。
          //
          // 条件写成 !me 而不是 sessionChanged:要判断的是「这一趟没有拿到
          // 身份」,那才是这句话成立的条件。两者在今天恒等(设 sessionChanged
          // 的两处都同时把 me 置空后 break,之后没有任何地方再写 me),按 !me
          // 判是直接判那件事本身。
          else if (!me)
            document.getElementById("boot-fail").textContent =
              "登录状态已变化,请刷新页面后继续";
        }
        applyMe();
        if (me) {
          hideAuth();
          showView(location.hash.slice(1) || localStorage.getItem("rp_view") || "tasks");
          refresh();
        } else {
          showAuth();
        }
      }
      init();
      setInterval(() => { if (me) refresh(); }, 5000);
    </script>
  </body>
</html>
`;

await mkdir(distDir, { recursive: true });
await writeFile(outFile, html, "utf8");
process.stdout.write(`web: wrote ${outFile}\n`);
