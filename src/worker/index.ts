// The API behind the site. It keeps the Sparkle API key, and does these things:
//
//   GET    /api/config            what the page needs before an upload: the bot check's site key
//   POST   /api/calls             import a transcript into Sparkle, with the framework's moments turned on
//   GET    /api/calls/:id/stream  pass Sparkle's event stream on to the page, moment by moment
//   GET    /api/calls/:id         the call, its moments and its score
//   DELETE /api/calls/:id         erase the call from Sparkle, for whoever uploaded it
//
// Sparkle is the only store of transcripts: a result page is rebuilt from the conversation's turns
// and moments every time it's opened. The one thing kept here is a count of today's uploads.

import {
  toFound,
  type ApiError,
  type CallView,
  type CreateCallRequest,
  type CreatedCall,
  type SiteConfig,
  type SparkleMoment,
  type ViewTurn,
} from "../shared/api.ts";
import { roleName, splitRoleName, type Role } from "../shared/framework.ts";
import { FRAMEWORK } from "../shared/site.ts";
import { MAX_TRANSCRIPT_CHARS, TranscriptError, countWords, parseTranscript } from "../shared/transcript.ts";
import { Sparkle, SparkleError, type SparkleTurn } from "./sparkle.ts";

interface Limiter {
  limit(options: { key: string }): Promise<{ success: boolean }>;
}

interface Env {
  SPARKLE_API_KEY?: string;
  SPARKLE_API_URL?: string;
  /** Cloudflare Turnstile. With the secret set, an upload needs a token from the page's widget. */
  TURNSTILE_SITE_KEY?: string;
  TURNSTILE_SECRET_KEY?: string;
  /** The most uploads the site takes in one day (UTC). */
  DAILY_LIMIT?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  /** Uploads per visitor. */
  SCORE_LIMITER?: Limiter;
  /** Result pages, streams and deletes per visitor. */
  READ_LIMITER?: Limiter;
  COUNTER?: {
    idFromName(name: string): unknown;
    get(id: unknown): { fetch(url: string): Promise<Response> };
  };
}

const DEFAULT_DAILY_LIMIT = 200;

/** Whether this site scored a Sparkle conversation. Nothing else in the account is ever served. */
function ours(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.framework === FRAMEWORK.id;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    // One address for the site: a browser keeps what it can delete per hostname.
    if (url.hostname.startsWith("www.")) {
      url.hostname = url.hostname.slice(4);
      return Response.redirect(url.toString(), 301);
    }
    if (url.pathname.startsWith("/c/")) return unlisted(await env.ASSETS.fetch(request));
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, url, env);
    } catch (err) {
      return failure(err);
    }
  },
};

/**
 * A result is open to anyone with its link, and to nobody else: search engines are told not to list
 * it, and a link clicked on it doesn't tell the next site where the visitor came from.
 */
function unlisted(page: Response): Response {
  const response = new Response(page.body, page);
  response.headers.set("X-Robots-Tag", UNLISTED);
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

const UNLISTED = "noindex, nofollow, noarchive";

async function route(request: Request, url: URL, env: Env): Promise<Response> {
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "calls", id?, "stream"?]
  if (parts[1] === "config" && parts.length === 2 && request.method === "GET") {
    return json<SiteConfig>({ turnstileSiteKey: (env.TURNSTILE_SECRET_KEY && env.TURNSTILE_SITE_KEY) || null });
  }
  if (!env.SPARKLE_API_KEY) {
    return json<ApiError>({ error: "This site isn't connected to Sparkle yet. Set SPARKLE_API_KEY." }, 503);
  }
  const sparkle = new Sparkle({ apiKey: env.SPARKLE_API_KEY, baseURL: env.SPARKLE_API_URL });

  if (parts[1] !== "calls") return json<ApiError>({ error: "Not found." }, 404);
  if (parts.length === 2 && request.method === "POST") return createCall(request, env, sparkle);

  const id = parts[2] ?? "";
  if (!/^cnv_[A-Za-z0-9]{8,64}$/.test(id)) return json<ApiError>({ error: "Not found." }, 404);
  // Every one of these asks Sparkle something, so a visitor only gets so many a minute.
  if (env.READ_LIMITER && !(await env.READ_LIMITER.limit({ key: visitor(request) })).success) {
    return json<ApiError>({ error: "That's a lot of requests in a minute. Give it a moment and try again." }, 429);
  }
  if (parts.length === 3 && request.method === "GET") return getCall(id, sparkle);
  if (parts.length === 3 && request.method === "DELETE") return deleteCall(request, id, sparkle);
  if (parts.length === 4 && parts[3] === "stream" && request.method === "GET") return streamCall(request, id, sparkle);
  return json<ApiError>({ error: "Not found." }, 404);
}

function visitor(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "local";
}

async function createCall(request: Request, env: Env, sparkle: Sparkle): Promise<Response> {
  if (env.SCORE_LIMITER && !(await env.SCORE_LIMITER.limit({ key: visitor(request) })).success) {
    return json<ApiError>({ error: "That's a lot of transcripts in a minute. Give it a moment and try again." }, 429);
  }
  if (Number(request.headers.get("Content-Length") ?? 0) > MAX_TRANSCRIPT_CHARS * 4) {
    return json<ApiError>({ error: `That transcript is too long. Try a single ${FRAMEWORK.noun} of up to about two hours.` }, 413);
  }
  let body: CreateCallRequest;
  try {
    body = (await request.json()) as CreateCallRequest;
  } catch {
    return json<ApiError>({ error: "Send the transcript as JSON." }, 400);
  }
  if (typeof body?.transcript !== "string" || typeof body.self !== "string") {
    return json<ApiError>({ error: "Send a transcript and say which speaker is you." }, 400);
  }

  // Parsed again here, so the turns Sparkle reads never depend on what a browser claims they are.
  const parsed = parseTranscript(body.transcript);
  if (!parsed.speakers.some((s) => s.key === body.self)) {
    return json<ApiError>({ error: `Pick which speaker is the ${FRAMEWORK.roles.self}.` }, 400);
  }

  if (env.TURNSTILE_SECRET_KEY && !(await passedBotCheck(request, env.TURNSTILE_SECRET_KEY, body.turnstileToken))) {
    return json<ApiError>({ error: "We couldn't confirm you're not a bot. Reload the page and try again." }, 403);
  }
  if (!(await roomToday(env))) {
    return json<ApiError>({ error: `We've scored as many ${FRAMEWORK.noun}s as we can today. Come back tomorrow.` }, 429);
  }

  // Whoever uploads gets a token that deletes the result. Only its hash is kept, with the conversation.
  const deleteToken = hex(crypto.getRandomValues(new Uint8Array(24)));
  const others = parsed.speakers.filter((s) => s.key !== body.self).map((s) => s.name);
  const noun = FRAMEWORK.noun[0]!.toUpperCase() + FRAMEWORK.noun.slice(1);
  const title = (typeof body.title === "string" && body.title.trim()) || `${noun} with ${others.slice(0, 2).join(" and ")}`;

  const { conversation } = await sparkle.importConversation({
    title: title.slice(0, 200),
    metadata: { framework: FRAMEWORK.id, self: body.self, v: 4, del: await sha256(deleteToken) },
    // Only this framework's moments run on the call, whatever else the Sparkle account detects.
    moment_types: await liveKinds(sparkle),
    turns: parsed.turns.map((t) => {
      const self = t.speaker === body.self;
      return {
        id: t.id,
        final: true,
        speaker: t.speaker,
        // The role rides in the name: it's what Sparkle's classifier sees as the speaker.
        name: roleName(t.name, self ? FRAMEWORK.roles.self : FRAMEWORK.roles.other),
        channel: self ? "mic" : "remote",
        start: t.start,
        end: t.end,
        text: t.text,
      };
    }),
  });
  return json<CreatedCall>({ id: conversation.id, deleteToken }, 201);
}

/** Checks the page's Turnstile token with Cloudflare. A token is good for one upload. */
async function passedBotCheck(request: Request, secret: string, token: unknown): Promise<boolean> {
  if (typeof token !== "string" || !token) return false;
  const form = new FormData();
  form.append("secret", secret);
  form.append("response", token);
  form.append("remoteip", visitor(request));
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body: form });
    return ((await res.json()) as { success?: boolean }).success === true;
  } catch (err) {
    console.error("turnstile check failed", err);
    return false;
  }
}

/** Takes one of today's uploads, or says there are none left. */
async function roomToday(env: Env): Promise<boolean> {
  if (!env.COUNTER) return true;
  const limit = Number(env.DAILY_LIMIT) || DEFAULT_DAILY_LIMIT;
  const res = await env.COUNTER.get(env.COUNTER.idFromName("uploads")).fetch(`https://counter/take?limit=${limit}`);
  return res.ok;
}

interface CounterState {
  storage: { get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void> };
}

/**
 * Counts the day's uploads in one place for the whole site, which a Worker can't do in memory.
 * It's a Durable Object: one instance, and it handles one request at a time.
 */
export class DailyCounter {
  state: CounterState;

  constructor(state: CounterState) {
    this.state = state;
  }

  async fetch(request: Request): Promise<Response> {
    const limit = Number(new URL(request.url).searchParams.get("limit"));
    const today = new Date().toISOString().slice(0, 10);
    const have = await this.state.storage.get<{ day: string; count: number }>("uploads");
    const count = have?.day === today ? have.count : 0;
    if (count >= limit) return new Response("full", { status: 429 });
    await this.state.storage.put("uploads", { day: today, count: count + 1 });
    return new Response(String(count + 1));
  }
}

function hex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function sha256(text: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text))));
}

// The framework's moments that exist and are live in the Sparkle account. Sparkle turns down an
// import that asks for a moment it doesn't have, so a half-set-up account still scores with what's
// there.
let known: { kinds: string[]; at: number } | null = null;

async function liveKinds(sparkle: Sparkle): Promise<string[]> {
  if (known && Date.now() - known.at < 5 * 60_000) return known.kinds;
  const all = await sparkle.all<{ name: string; status: string }>("/moments");
  const wanted = new Set(FRAMEWORK.moments.map((m) => m.name));
  const kinds = all.filter((m) => m.status === "live" && wanted.has(m.name)).map((m) => m.name);
  if (kinds.length === 0) throw new SetupError();
  if (kinds.length < wanted.size) console.warn(`only ${kinds.length} of ${wanted.size} ${FRAMEWORK.id} moments are live in Sparkle; run pnpm moments:sync`);
  known = { kinds, at: Date.now() };
  return kinds;
}

class SetupError extends Error {}

// Never cached, here or in the browser: a result its owner deleted has to be gone at once.
async function getCall(id: string, sparkle: Sparkle): Promise<Response> {
  const conversation = await sparkle.getConversation(id);
  if (!ours(conversation.metadata)) return json<ApiError>({ error: `We couldn't find that ${FRAMEWORK.noun}.` }, 404);

  const [turns, moments] = await Promise.all([
    sparkle.all<SparkleTurn>(`/conversations/${id}/turns`),
    sparkle.all<SparkleMoment>(`/conversations/${id}/moments`),
  ]);

  const selfKey = String(conversation.metadata?.self ?? "");
  const viewTurns: ViewTurn[] = turns
    .filter((t) => t.final)
    .sort((a, b) => a.start_s - b.start_s)
    .map((t) => {
      const { name, role } = splitRoleName(t.speaker_name, FRAMEWORK.roles);
      return {
        id: t.client_turn_id,
        speaker: t.speaker_key,
        name,
        role: role ?? (t.speaker_key === selfKey ? "self" : "other"),
        start: t.start_s,
        end: t.end_s,
        text: t.text,
      };
    });

  const found = moments.map((m) => toFound(m)).filter((m) => m !== null);
  const words = (role: Role | null) =>
    viewTurns.filter((t) => role === null || t.role === role).reduce((sum, t) => sum + countWords(t.text), 0);
  const ended = conversation.status === "ended";

  const view: CallView = {
    id,
    title: conversation.title ?? `A ${FRAMEWORK.noun}`,
    status: ended ? "ended" : "processing",
    progress: conversation.progress ? { done: conversation.progress.turns_done, total: conversation.progress.turns_total } : null,
    duration: viewTurns.length ? viewTurns[viewTurns.length - 1]!.end : 0,
    createdAt: conversation.created_at,
    turns: viewTurns,
    moments: found,
    score: FRAMEWORK.score(found, { selfWords: words("self"), totalWords: words(null) }),
  };

  return json(view);
}

async function deleteCall(request: Request, id: string, sparkle: Sparkle): Promise<Response> {
  const conversation = await sparkle.getConversation(id);
  if (!ours(conversation.metadata)) return json<ApiError>({ error: `We couldn't find that ${FRAMEWORK.noun}.` }, 404);

  const token = request.headers.get("X-Delete-Token") ?? "";
  const want = conversation.metadata?.del;
  if (!token || typeof want !== "string" || (await sha256(token)) !== want) {
    return json<ApiError>({ error: "Only the browser that uploaded this can delete it." }, 403);
  }
  // Sparkle erases the conversation with its turns and its moments.
  await sparkle.request("DELETE", `/conversations/${encodeURIComponent(id)}`);
  return new Response(null, { status: 204 });
}

async function streamCall(request: Request, id: string, sparkle: Sparkle): Promise<Response> {
  const conversation = await sparkle.getConversation(id);
  if (!ours(conversation.metadata)) return json<ApiError>({ error: `We couldn't find that ${FRAMEWORK.noun}.` }, 404);

  const upstream = await sparkle.stream(id, request.headers.get("Last-Event-ID"), request.signal);
  if (!upstream.ok || !upstream.body) {
    throw new SparkleError(upstream.status, "", `Sparkle's stream answered ${upstream.status}`);
  }
  // Sparkle leaves a conversation's metadata out of its stream, so it's safe to pass on as it is.
  return new Response(upstream.body, {
    headers: {
      "Content-Type": "text/event-stream",
      "X-Robots-Tag": UNLISTED,
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

function json<T>(body: T, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", "X-Robots-Tag": UNLISTED, ...headers },
  });
}

function failure(err: unknown): Response {
  if (err instanceof TranscriptError) return json<ApiError>({ error: err.message }, 422);
  if (err instanceof SetupError) {
    console.error("none of the framework's moments are live in Sparkle; run pnpm moments:sync");
    return json<ApiError>({ error: "This scorer isn't set up yet. Try again soon." }, 503);
  }
  if (err instanceof SparkleError) {
    console.error(`sparkle ${err.status} ${err.code}: ${err.message}`);
    if (err.status === 404) return json<ApiError>({ error: `We couldn't find that ${FRAMEWORK.noun}. Results are kept for 30 days.` }, 404);
    if (err.status === 429 || err.code.startsWith("limit.")) {
      return json<ApiError>({ error: "We're busy right now. Try again in a minute." }, 503);
    }
    return json<ApiError>({ error: `Something went wrong while reading the ${FRAMEWORK.noun}. Try again.` }, 502);
  }
  console.error(err);
  return json<ApiError>({ error: "Something went wrong on our side. Try again." }, 500);
}
