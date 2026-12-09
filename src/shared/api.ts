// What the Worker sends the page, and how a Sparkle moment becomes one of ours.

import { splitRoleName, type Found, type Role, type Score } from "./framework.ts";
import { FRAMEWORK, defOf } from "./site.ts";

export interface ViewTurn {
  id: string;
  speaker: string;
  name: string;
  role: Role;
  start: number;
  end: number;
  text: string;
}

export interface CallView {
  id: string;
  title: string;
  /** "processing" while Sparkle is still reading, "ended" when the score is final. */
  status: "processing" | "ended";
  progress: { done: number; total: number } | null;
  duration: number;
  createdAt: string;
  turns: ViewTurn[];
  moments: Found[];
  score: Score;
}

/** What the page needs to know before an upload. */
export interface SiteConfig {
  /** The Turnstile widget's site key, or null when the site runs without a bot check. */
  turnstileSiteKey: string | null;
}

export interface CreatedCall {
  id: string;
  /** Deletes the result. The page keeps it in the browser that uploaded. */
  deleteToken: string;
}

export interface CreateCallRequest {
  transcript: string;
  /** The speaker key of the person being coached (the seller, the leader), from the parsed transcript. */
  self: string;
  title?: string;
  /** From the page's Turnstile widget, when the site has a bot check. */
  turnstileToken?: string;
}

export interface ApiError {
  error: string;
}

/** The parts of a Sparkle moment this app reads. */
export interface SparkleMoment {
  id: string;
  kind: string;
  text: string;
  title?: string | null;
  speaker?: { key?: string; name?: string | null } | null;
  at: number;
  confidence: number;
  turn_ids?: string[];
}

/**
 * A moment of one of the framework's kinds, or null for anything else the account also detects.
 * A moment that needs one side to be speaking is dropped when the other side said the line.
 */
export function toFound(m: SparkleMoment): Found | null {
  const def = defOf(m.kind);
  if (!def) return null;
  const { name, role } = splitRoleName(m.speaker?.name, FRAMEWORK.roles);
  if (def.role !== "any" && role && role !== def.role) return null;
  return {
    id: m.id,
    kind: m.kind,
    at: m.at,
    confidence: m.confidence,
    text: m.text,
    title: m.title ?? null,
    speaker: name,
    turnIds: m.turn_ids ?? [],
  };
}
