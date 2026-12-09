// A small client for the parts of Sparkle's public API this app uses.
// The API is plain HTTP and JSON: https://docs.sparkle.ai/docs/api

export interface SparkleConfig {
  apiKey: string;
  baseURL?: string;
}

export const DEFAULT_BASE_URL = "https://api.sparkle.ai/public/v1";

export class SparkleError extends Error {
  status: number;
  code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export interface SparkleConversation {
  id: string;
  status: string;
  title?: string | null;
  metadata?: Record<string, unknown> | null;
  progress?: { turns_done: number; turns_total: number } | null;
  created_at: string;
}

export interface SparkleTurn {
  client_turn_id: string;
  speaker_key: string;
  speaker_name?: string | null;
  start_s: number;
  end_s: number;
  text: string;
  final: boolean;
}

export interface TurnInput {
  id: string;
  final: true;
  speaker: string;
  name: string;
  channel: "mic" | "remote";
  start: number;
  end: number;
  text: string;
}

interface Page<T> {
  items: T[];
  page_info: { has_next_page: boolean; end_cursor: string | null };
}

export class Sparkle {
  private apiKey: string;
  private baseURL: string;

  constructor(config: SparkleConfig) {
    this.apiKey = config.apiKey;
    this.baseURL = (config.baseURL || DEFAULT_BASE_URL).replace(/\/$/, "");
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { "X-API-Key": this.apiKey, Accept: "application/json" };
    if (method !== "GET" && method !== "DELETE") headers["Idempotency-Key"] = crypto.randomUUID();
    if (body !== undefined) headers["Content-Type"] = "application/json";
    const res = await fetch(this.baseURL + path, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok) throw await errorOf(res);
    return res.status === 204 ? (undefined as T) : ((await res.json()) as T);
  }

  /** Every item of a list endpoint, following its cursor. */
  async all<T>(path: string): Promise<T[]> {
    const items: T[] = [];
    let cursor: string | null = null;
    do {
      const query: string = `limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`;
      const page: Page<T> = await this.request<Page<T>>("GET", `${path}${path.includes("?") ? "&" : "?"}${query}`);
      items.push(...page.items);
      cursor = page.page_info.has_next_page ? page.page_info.end_cursor : null;
    } while (cursor);
    return items;
  }

  importConversation(body: { title: string; metadata: Record<string, unknown>; moment_types: string[]; turns: TurnInput[] }) {
    return this.request<{ conversation: SparkleConversation }>("POST", "/conversations/import", body);
  }

  getConversation(id: string) {
    return this.request<SparkleConversation>("GET", `/conversations/${encodeURIComponent(id)}`);
  }

  /**
   * The conversation's event stream, to pass on to a page: each moment as Sparkle sends it, then
   * conversation.ended. The API key stays here.
   */
  stream(id: string, lastEventId: string | null, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { "X-API-Key": this.apiKey, Accept: "text/event-stream" };
    if (lastEventId) headers["Last-Event-ID"] = lastEventId;
    return fetch(`${this.baseURL}/conversations/${encodeURIComponent(id)}/stream`, { headers, signal });
  }
}

async function errorOf(res: Response): Promise<SparkleError> {
  let code = "";
  let message = `Sparkle answered ${res.status}`;
  try {
    const body = (await res.json()) as { code?: string; error?: { code?: string; message?: string }; message?: string; detail?: string };
    code = body.error?.code ?? body.code ?? "";
    message = body.error?.message ?? body.message ?? body.detail ?? message;
  } catch {
    // Not JSON: keep the status.
  }
  return new SparkleError(res.status, code, message);
}
