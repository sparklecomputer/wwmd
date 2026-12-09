// Turns a transcript in whatever shape a notetaker exports (WebVTT, SRT, "Name: text" lines,
// "0:42 - Name" headers, JSON) into the turns Sparkle reads: one stretch of one person speaking,
// with seconds from the start of the call.

export interface Turn {
  id: string;
  /** A stable key for the speaker, made from their name. */
  speaker: string;
  name: string;
  start: number;
  end: number;
  text: string;
}

export interface Speaker {
  key: string;
  name: string;
  turns: number;
  words: number;
}

export interface ParsedTranscript {
  turns: Turn[];
  speakers: Speaker[];
  /** Whether the times came from the transcript. Without them they're estimated from word counts. */
  timed: boolean;
  /** Seconds from the first word to the last. */
  duration: number;
}

/** A problem with the transcript that the person who pasted it can fix. The message is for them. */
export class TranscriptError extends Error {}

/** The most turns one call can have: Sparkle's import limit on the Free plan. */
export const MAX_TURNS = 1000;
export const MAX_TRANSCRIPT_CHARS = 600_000;

// Sparkle reads a speaker's consecutive turns as one when they're under 3 seconds apart and the run
// stays under 30 seconds. Turns are merged and split here by the same rule, so each turn on the
// results page is one thing Sparkle read.
const MERGE_GAP_SECS = 3;
const MAX_RUN_SECS = 30;
const WORDS_PER_SEC = 2.7;

const STAMP = String.raw`\d{1,3}:\d{2}(?::\d{2})?(?:[.,]\d{1,3})?`;
const NAME = String.raw`[\p{L}][\p{L}\p{N}.'’&@_-]*(?:[ \t]+[\p{L}\p{N}.'’&@_()-]+){0,4}`;

interface RawTurn {
  name: string;
  text: string;
  start?: number;
  end?: number;
}

export function parseTranscript(raw: string): ParsedTranscript {
  if (raw.length > MAX_TRANSCRIPT_CHARS) {
    throw new TranscriptError("That transcript is too long. Try a single recording of up to about two hours.");
  }
  const text = raw.replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (!text.trim()) throw new TranscriptError("There's no text in that transcript.");

  const rawTurns = fromJSON(text) ?? (text.includes("-->") ? fromCues(text) : fromLines(text));
  const turns = finish(rawTurns);

  const speakers = speakersOf(turns);
  if (speakers.length < 2 || turns.length < 4) {
    throw new TranscriptError(
      "We couldn't tell who said what. Paste a transcript with a speaker's name on each line, like “Dana: Thanks for making time.”",
    );
  }
  if (turns.length > MAX_TURNS) {
    throw new TranscriptError("That transcript is too long to score in one go. Try one of up to about two hours.");
  }
  const last = turns[turns.length - 1]!;
  return { turns, speakers, timed: rawTurns.filter((t) => t.start !== undefined).length >= rawTurns.length * 0.8, duration: last.end };
}

/** The speaker who is most likely the seller, when the transcript says so itself ("Me", "You"). */
export function guessSeller(speakers: Speaker[]): string | null {
  return speakers.find((s) => /^(me|you|i|myself)$/i.test(s.name))?.key ?? null;
}

export function speakersOf(turns: Turn[]): Speaker[] {
  const byKey = new Map<string, Speaker>();
  for (const t of turns) {
    const s = byKey.get(t.speaker) ?? { key: t.speaker, name: t.name, turns: 0, words: 0 };
    s.turns += 1;
    s.words += countWords(t.text);
    byKey.set(t.speaker, s);
  }
  return [...byKey.values()].sort((a, b) => b.words - a.words);
}

export function countWords(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}

/** "1:02:03.5", "02:03" or "00:01:02,500" as seconds. */
export function parseStamp(stamp: string): number {
  return stamp
    .replace(",", ".")
    .split(":")
    .reduce((total, part) => total * 60 + Number(part), 0);
}

export function formatStamp(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s % 60)}` : `${m}:${pad(s % 60)}`;
}

// ── JSON: an array of { speaker | name, text, start?, end? } ────────────────────────────────────

function fromJSON(text: string): RawTurn[] | null {
  const trimmed = text.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return null;
  let data: unknown;
  try {
    data = JSON.parse(trimmed);
  } catch {
    return null;
  }
  const list = Array.isArray(data) ? data : firstArray(data);
  if (!list) return null;
  const turns: RawTurn[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const said = o.text ?? o.content ?? o.transcript ?? o.sentence;
    const who = o.name ?? o.speaker_name ?? o.speaker ?? o.speaker_key ?? o.user;
    if (typeof said !== "string" || !said.trim()) continue;
    const start = seconds(o.start ?? o.start_s ?? o.start_time ?? o.startTime ?? o.timestamp);
    turns.push({
      name: typeof who === "string" || typeof who === "number" ? speakerName(String(who)) : "Unknown speaker",
      text: said,
      start,
      end: seconds(o.end ?? o.end_s ?? o.end_time ?? o.endTime),
    });
  }
  return turns.length ? turns : null;
}

function firstArray(data: unknown): unknown[] | null {
  if (!data || typeof data !== "object") return null;
  for (const value of Object.values(data)) {
    if (Array.isArray(value) && value.length && typeof value[0] === "object") return value;
  }
  return null;
}

function seconds(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && new RegExp(`^${STAMP}$`).test(value.trim())) return parseStamp(value.trim());
  if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  return undefined;
}

function speakerName(who: string): string {
  return /^\d+$/.test(who) ? `Speaker ${Number(who) + 1}` : who.trim();
}

// ── WebVTT and SRT: one cue per line of speech ───────────────────────────────────────────────────

function fromCues(text: string): RawTurn[] {
  const turns: RawTurn[] = [];
  let previous = "Unknown speaker";
  for (const block of text.split(/\n\s*\n/)) {
    const lines = block.trim().split("\n");
    const at = lines.findIndex((line) => line.includes("-->"));
    if (at === -1) continue;
    const [from, to] = lines[at]!.split("-->").map((s) => s.trim().split(/\s+/)[0] ?? "");
    let said = lines
      .slice(at + 1)
      .join(" ")
      .trim();
    if (!said) continue;
    let name = previous;
    const voice = said.match(/^<v(?:\.[^ >]*)?\s+([^>]+)>/);
    const label = said.match(new RegExp(`^(${NAME})\\s*:\\s+(.+)$`, "u"));
    if (voice) {
      name = voice[1]!.trim();
    } else if (label && countWords(label[1]!) <= 4) {
      name = label[1]!.trim();
      said = label[2]!;
    }
    said = said.replace(/<[^>]+>/g, "").trim();
    if (!said) continue;
    previous = name;
    turns.push({ name, text: said, start: parseStamp(from!), end: parseStamp(to!) });
  }
  return turns;
}

// ── Plain text: "Name: text", "[0:42] Name: text", or a "0:42 - Name" header above the text ─────

interface Candidate {
  name: string;
  stamp?: string;
  text: string;
}

const LINE_PATTERNS: { re: RegExp; name: number; stamp?: number; text?: number }[] = [
  // [00:42] Dana: text   ·   0:42 - Dana: text
  { re: new RegExp(`^[\\[(]?(${STAMP})[\\])]?\\s*[-–—|]?\\s*(${NAME})\\s*:\\s+(.+)$`, "u"), stamp: 1, name: 2, text: 3 },
  // Dana (0:42): text   ·   Dana [0:42]: text
  { re: new RegExp(`^(${NAME})\\s*[\\[(](${STAMP})[\\])]\\s*:?\\s+(.+)$`, "u"), name: 1, stamp: 2, text: 3 },
  // 0:42 - Dana Ortiz (Acme)        (Fathom: the text is on the next lines)
  { re: new RegExp(`^[\\[(]?(${STAMP})[\\])]?\\s*[-–—|]?\\s*(${NAME})(?:\\s*\\([^)]*\\))?\\s*:?$`, "u"), stamp: 1, name: 2 },
  // Dana Ortiz  0:42   ·   [Dana Ortiz] 10:02:03        (Otter, Teams, Zoom)
  { re: new RegExp(`^\\[?(${NAME})\\]?(?:\\s*\\([^)]*\\))?\\s*[-–—|,]?\\s*[\\[(]?(${STAMP})[\\])]?\\s*:?$`, "u"), name: 1, stamp: 2 },
  // Dana: text
  { re: new RegExp(`^(${NAME})\\s*:\\s+(.+)$`, "u"), name: 1, text: 2 },
  // Dana:        (the text is on the next lines)
  { re: new RegExp(`^(${NAME})\\s*:$`, "u"), name: 1 },
];

function candidate(line: string): Candidate | null {
  for (const p of LINE_PATTERNS) {
    const m = line.match(p.re);
    if (!m) continue;
    // "Dana Ortiz (Acme)" is Dana Ortiz.
    const name = m[p.name]!.replace(/\s*\([^)]*\)?\s*$/, "").trim();
    if (!name || name.length > 48 || countWords(name) > 5) continue;
    return { name, stamp: p.stamp ? m[p.stamp] : undefined, text: p.text ? m[p.text]!.trim() : "" };
  }
  return null;
}

function fromLines(text: string): RawTurn[] {
  const lines = text
    .split("\n")
    .map((line) =>
      line
        .replace(/\*\*|__/g, "")
        .replace(/^\s*(?:[#>]+|[-*•]\s)\s*/, "")
        .trim(),
    )
    .filter(Boolean);
  const candidates = lines.map(candidate);

  // A real speaker shows up more than once. "Next steps: send the deck" is a line of speech that
  // only looks like a label.
  const counts = new Map<string, number>();
  for (const c of candidates) if (c) counts.set(nameKey(c.name), (counts.get(nameKey(c.name)) ?? 0) + 1);
  const isSpeaker = (name: string) => (counts.get(nameKey(name)) ?? 0) >= 2;

  const turns: RawTurn[] = [];
  let current: RawTurn | null = null;
  lines.forEach((line, i) => {
    const c = candidates[i];
    if (c && isSpeaker(c.name)) {
      current = { name: c.name, text: c.text, start: c.stamp ? parseStamp(c.stamp) : undefined };
      turns.push(current);
    } else if (current) {
      current.text = current.text ? `${current.text} ${line}` : line;
    }
  });

  // Wall-clock stamps ("10:02:03") become seconds from the first one.
  const stamps = turns.map((t) => t.start).filter((s) => s !== undefined);
  const first = stamps.length ? Math.min(...stamps) : 0;
  for (const t of turns) if (t.start !== undefined) t.start -= first;
  return turns.filter((t) => t.text.trim());
}

function nameKey(name: string): string {
  return name
    .toLowerCase()
    .replace(/\([^)]*\)/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, "_")
    .replace(/^_+|_+$/g, "");
}

// ── Times, merging and splitting ─────────────────────────────────────────────────────────────────

function sayTime(text: string): number {
  return Math.max(1, countWords(text) / WORDS_PER_SEC);
}

function finish(raw: RawTurn[]): Turn[] {
  const timed = raw.filter((t) => t.start !== undefined).length >= raw.length * 0.8;
  const spans: { name: string; text: string; start: number; end: number }[] = [];
  let clock = 0;
  raw.forEach((t, i) => {
    const text = t.text.replace(/\s+/g, " ").trim();
    if (!text) return;
    let start: number;
    let end: number;
    if (timed && t.start !== undefined) {
      start = Math.max(t.start, spans.length ? spans[spans.length - 1]!.start : 0);
      const next = raw.slice(i + 1).find((n) => n.start !== undefined)?.start;
      end = t.end !== undefined && t.end > start ? t.end : start + sayTime(text);
      if (t.end === undefined && next !== undefined && next > start) end = Math.min(end, next);
      end = Math.max(end, start + 0.2);
    } else {
      start = clock;
      end = start + sayTime(text);
    }
    clock = end + 0.6;
    spans.push({ name: t.name.trim(), text, start, end });
  });

  // Merge a speaker's consecutive lines, as Sparkle would.
  const merged: typeof spans = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && nameKey(last.name) === nameKey(s.name) && s.start - last.end <= MERGE_GAP_SECS && s.end - last.start <= MAX_RUN_SECS) {
      last.text = `${last.text} ${s.text}`;
      last.end = Math.max(last.end, s.end);
    } else {
      merged.push({ ...s });
    }
  }

  // Split a long stretch at sentence ends, so a five-minute answer is read a paragraph at a time.
  const turns: Turn[] = [];
  for (const s of merged) {
    for (const part of split(s)) {
      turns.push({
        id: `t${turns.length + 1}`,
        speaker: nameKey(part.name) || "unknown",
        name: part.name,
        start: round(part.start),
        end: round(part.end),
        // Sparkle waits on a turn that doesn't end a sentence, in case the speaker isn't done.
        text: /[.!?…"”')\]]$/.test(part.text) ? part.text : `${part.text}.`,
      });
    }
  }
  return turns;
}

function split(span: { name: string; text: string; start: number; end: number }) {
  const total = Math.max(span.end - span.start, 0.2);
  const words = countWords(span.text);
  const maxWords = Math.floor((MAX_RUN_SECS - 2) * WORDS_PER_SEC);
  if (total <= MAX_RUN_SECS && words <= maxWords * 1.5) return [span];

  const sentences = span.text.match(/[^.!?…]+[.!?…]+["”')\]]*\s*|[^.!?…]+$/g) ?? [span.text];
  const chunks: string[] = [];
  let chunk = "";
  for (const sentence of sentences) {
    if (chunk && countWords(chunk) + countWords(sentence) > maxWords) {
      chunks.push(chunk.trim());
      chunk = "";
    }
    chunk += sentence;
  }
  if (chunk.trim()) chunks.push(chunk.trim());

  let at = span.start;
  return chunks.map((text) => {
    const length = total * (countWords(text) / Math.max(words, 1));
    const part = { name: span.name, text, start: at, end: at + length };
    at += length;
    return part;
  });
}

function round(n: number): number {
  return Math.round(n * 100) / 100;
}
