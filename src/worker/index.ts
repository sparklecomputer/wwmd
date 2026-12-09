// The API behind the site. It keeps the Sparkle API key, and does three things:
//
//   POST /api/calls             import a transcript into Sparkle, with the framework's moments turned on
//   GET  /api/calls/:id/stream  pass Sparkle's event stream on to the page, moment by moment
//   GET  /api/calls/:id         the call, its moments and its score
//
// Sparkle is the only store: a result page is rebuilt from the conversation's turns and moments.

import { toFound, type ApiError, type CallView, type CreateCallRequest, type SparkleMoment, type ViewTurn } from "../shared/api.ts";
import { roleName, splitRoleName, type Role } from "../shared/framework.ts";
import { FRAMEWORK } from "../shared/site.ts";
import { MAX_TRANSCRIPT_CHARS, TranscriptError, countWords, parseTranscript } from "../shared/transcript.ts";
import { Sparkle, SparkleError, type SparkleTurn } from "./sparkle.ts";

interface Env {
  SPARKLE_API_KEY?: string;
  SPARKLE_API_URL?: string;
  ASSETS: { fetch(request: Request): Promise<Response> };
  SCORE_LIMITER?: { limit(options: { key: string }): Promise<{ success: boolean }> };
}

interface Context {
  waitUntil(promise: Promise<unknown>): void;
}

/** Whether this site scored a Sparkle conversation. Nothing else in the account is ever served. */
function ours(metadata: Record<string, unknown> | null | undefined): boolean {
  return metadata?.framework === FRAMEWORK.id;
}

export default {
  async fetch(request: Request, env: Env, ctx: Context): Promise<Response> {
    const url = new URL(request.url);
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    try {
      return await route(request, url, env, ctx);
    } catch (err) {
      return failure(err);
    }
  },
};

async function route(request: Request, url: URL, env: Env, ctx: Context): Promise<Response> {
  if (!env.SPARKLE_API_KEY) {
    return json<ApiError>({ error: "This site isn't connected to Sparkle yet. Set SPARKLE_API_KEY." }, 503);
  }
  const sparkle = new Sparkle({ apiKey: env.SPARKLE_API_KEY, baseURL: env.SPARKLE_API_URL });
  const parts = url.pathname.split("/").filter(Boolean); // ["api", "calls", id?, "stream"?]

  if (parts[1] !== "calls") return json<ApiError>({ error: "Not found." }, 404);
  if (parts.length === 2 && request.method === "POST") return createCall(request, env, sparkle);

  const id = parts[2] ?? "";
  if (!/^cnv_[A-Za-z0-9]{8,64}$/.test(id) || request.method !== "GET") {
    return json<ApiError>({ error: "Not found." }, 404);
  }
  if (parts.length === 3) return getCall(request, id, sparkle, ctx);
  if (parts.length === 4 && parts[3] === "stream") return streamCall(request, id, sparkle);
  return json<ApiError>({ error: "Not found." }, 404);
}

async function createCall(request: Request, env: Env, sparkle: Sparkle): Promise<Response> {
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";
  if (env.SCORE_LIMITER && !(await env.SCORE_LIMITER.limit({ key: ip })).success) {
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

  const others = parsed.speakers.filter((s) => s.key !== body.self).map((s) => s.name);
  const noun = FRAMEWORK.noun[0]!.toUpperCase() + FRAMEWORK.noun.slice(1);
  const title = (typeof body.title === "string" && body.title.trim()) || `${noun} with ${others.slice(0, 2).join(" and ")}`;

  const { conversation } = await sparkle.importConversation({
    title: title.slice(0, 200),
    metadata: { framework: FRAMEWORK.id, self: body.self, v: 3 },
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
  return json({ id: conversation.id }, 201);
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

async function getCall(request: Request, id: string, sparkle: Sparkle, ctx: Context): Promise<Response> {
  // A finished call never changes, so its page is built once and kept at the edge.
  const cache = (caches as unknown as { default: Cache }).default;
  const cacheKey = new Request(new URL(`/api/calls/${id}`, request.url).toString());
  const cached = await cache.match(cacheKey);
  if (cached) return cached;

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

  const response = json(view, 200, { "Cache-Control": ended ? "public, max-age=3600" : "no-store" });
  if (ended) ctx.waitUntil(cache.put(cacheKey, response.clone()));
  return response;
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
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}

function json<T>(body: T, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store", ...headers },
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
