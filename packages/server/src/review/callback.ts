import type { CheckConclusion } from "../providers/git-provider.js";
import type { FindingDraft } from "./review-engine.js";
import { redactCreds } from "./git-safety.js";

/** Where (and how) to deliver a finished review's result back to the caller. */
export interface CallbackConfig {
  url: string;
  /** Extra headers (e.g. the caller's auth token). */
  headers?: Record<string, string>;
}

/** Standard JSON body POSTed to the callback URL when a task finishes. */
export interface CallbackPayload {
  taskId: string;
  status: "completed" | "failed";
  conclusion?: CheckConclusion;
  findings?: FindingDraft[];
  error?: string;
}

/** Minimal HTTP POST seam (injectable; defaults to global fetch). */
export type CallbackSender = (
  url: string,
  headers: Record<string, string>,
  body: string,
) => Promise<void>;

const fetchSender: CallbackSender = async (url, headers, body) => {
  await fetch(url, { method: "POST", headers, body });
};

/**
 * Deliver a task result to its callback URL as JSON, with inline credentials
 * redacted out of `payload.error` first (see the note in the body).
 *
 * Best-effort: never throws — a caller's unreachable endpoint must not crash
 * the background review. The outcome is returned, but today both callers
 * (trigger-service.ts, branch mode) drop it: the whole chain is behind a
 * `void`, so nothing logs, stores or surfaces it. Treat the return value as
 * informational until a caller actually consumes it.
 */
export async function deliverCallback(
  callback: CallbackConfig,
  payload: CallbackPayload,
  send: CallbackSender = fetchSender,
): Promise<{ ok: boolean; error?: string }> {
  try {
    // Redact inline `user:token@` credentials out of the error text before it
    // leaves the process. `callback.url` is supplied by whoever posted the
    // task, so this body goes to an address we do not control and there is no
    // trusted log anywhere on the way: branch mode delivers its result ONLY
    // here (README, "Result callback"), never to the dashboard.
    //
    // Why here and not at the call site: this is the single outbound door, and
    // putting the guard in the shared function means a future caller is covered
    // by construction rather than by remembering to wrap.
    //
    // The `typeof` test is load-bearing, not defensive noise. A non-Error
    // throw upstream makes `(err as Error).message` `undefined`, the key is
    // then dropped by JSON.stringify — but `redactCreds(undefined)` returns
    // the literal string "undefined", which would resurrect the field with a
    // junk value. Non-strings are passed through untouched.
    //
    // Scope: `//user@` only, the one form redactCreds knows (./git-safety.ts).
    // Bare tokens (ghp_…, rsk_…), JWTs, tokens in a path segment, percent-
    // encoded values and credentials split across lines are NOT covered.
    const safePayload =
      typeof payload.error === "string"
        ? { ...payload, error: redactCreds(payload.error) }
        : payload;
    await send(
      callback.url,
      { "Content-Type": "application/json", ...(callback.headers ?? {}) },
      JSON.stringify(safePayload),
    );
    return { ok: true };
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
}
