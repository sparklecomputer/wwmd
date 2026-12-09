// A framework is one way of judging a conversation: the moments Sparkle listens for, how they add
// up to a score, and the words on the page. This site scores with one, named in site.ts.

/** The person being coached (the seller, the leader) or anyone else on the call. */
export type Role = "self" | "other";

export type Tone = "pull" | "good" | "bad" | "flat";

/** One thing Sparkle listens for, as it's created in Sparkle: a custom moment in plain English. */
export interface MomentDef {
  /** The moment's kind in Sparkle. Unique across every framework, and it can't change later. */
  name: string;
  label: string;
  color: "violet" | "blue" | "teal" | "green" | "yellow" | "orange" | "red" | "pink" | "gray";
  /** Who has to be speaking, or "any" when it doesn't matter. */
  role: Role | "any";
  /** How it reads on the results page: it earns points, it's a good habit, a bad one, or neither. */
  tone: Tone;
  /** The scored part it belongs to, if any. */
  part?: string;
  when: string;
  not_when: string;
  examples: { fire: string[]; skip: string[] };
  min_confidence: number;
}

/** A moment Sparkle sent, reduced to what the page shows. */
export interface Found {
  id: string;
  kind: string;
  /** Seconds into the call. */
  at: number;
  confidence: number;
  text: string;
  title: string | null;
  speaker: string;
  turnIds: string[];
}

export interface Evidence {
  momentId: string;
  kind: string;
  at: number;
  text: string;
  speaker: string;
  /** Points this line added or cost. */
  points: number;
}

/** One of the parts a score is made of, such as a letter of PULL. */
export interface PartInfo {
  key: string;
  /** One or two characters for the part's badge. */
  badge: string;
  name: string;
  question: string;
  /** What to say when the part scored low. */
  empty: string;
  /** A CSS color for its badge and bar. */
  color: string;
  max: number;
}

export interface PartScore extends PartInfo {
  score: number;
  evidence: Evidence[];
  /** What's missing, when the part scored low. */
  note: string;
}

export interface Deduction {
  key: string;
  label: string;
  points: number;
  evidence: Evidence[];
}

export interface Advice {
  title: string;
  detail: string;
  /** Points to gain (start), points lost (stop) or points earned (continue). 0 when there's no number to give. */
  points: number;
  quote?: { text: string; at: number; speaker: string };
}

export type Band = "none" | "weak" | "some" | "strong";
export type Bands = Record<Band, { label: string; line: string; min: number }>;

export interface Score {
  total: number;
  /** The score with every Start done and every Stop stopped. */
  potential: number;
  band: Band;
  headline: string;
  summary: string;
  /** A one-line yes or no under the headline, when the framework has such a test. */
  verdict: { yes: boolean; text: string } | null;
  parts: PartScore[];
  deductions: Deduction[];
  /** Points the deductions took off, after any cap. */
  lost: number;
  start: Advice[];
  stop: Advice[];
  keep: Advice[];
}

/** How much of the talking the coached person did. Only known once the whole call has been read. */
export interface TalkShare {
  selfWords: number;
  totalWords: number;
}

/** Text with links in it. */
export type Rich = (string | { label: string; url: string })[];

export interface Framework {
  /** Kept with every call in Sparkle, so this site only opens calls it scored. */
  id: string;
  /** The wordmark, in two colors. */
  brand: { lead: string; tail: string };
  /** "PULL score" */
  scoreName: string;
  /** The two ends of the dial. */
  dial: { low: string; high: string };
  /** What the two roles are called, and how the page asks which speaker is the coached one. */
  roles: { self: string; other: string; ask: string };
  /** An address people can write to, to have a result removed. Shown in the footer when set. */
  contact?: string;
  /** "call" or "meeting" */
  noun: string;
  moments: MomentDef[];
  parts: PartInfo[];
  bands: Bands;
  score(found: Found[], talk?: TalkShare): Score;
  copy: {
    headline: { before: string; mark: string; after: string };
    lede: string;
    /** A line under the list of notetakers a transcript can come from. */
    sourcesNote: string;
    aboutTitle: string;
    about: Rich;
    steps: { title: string; text: string }[];
    /** The moment shown as an example of a definition. */
    example: string;
    breakdownLede: string;
    deductionsTitle: string;
    transcriptLegend: string;
    built: string;
    startEmpty: string;
    stopEmpty: string;
    keepEmpty: string;
    footer: Rich;
  };
}

// ── Helpers every framework's scoring uses ───────────────────────────────────────────────────────

export function clamp(n: number, max = 100): number {
  return Math.max(0, Math.min(max, Math.round(n)));
}

export function quoteOf(m: Found) {
  return { text: m.text, at: m.at, speaker: m.speaker };
}

export function bandOf(bands: Bands, total: number): Band {
  if (total >= bands.strong.min) return "strong";
  if (total >= bands.some.min) return "some";
  if (total >= bands.weak.min) return "weak";
  return "none";
}

export function evidenceOf(m: Found, points: number): Evidence {
  return { momentId: m.id, kind: m.kind, at: m.at, text: m.text, speaker: m.speaker, points };
}

/**
 * Points for a part from the lines that count toward it. Each line closes part of what's left,
 * 1 - (1 - w·c1)(1 - w·c2)…, so one clear line earns most of the part and more lines fill in the
 * rest with shrinking returns.
 */
export function earn(lines: Found[], max: number, weight: number): { score: number; evidence: Evidence[] } {
  let missing = 1;
  let score = 0;
  const evidence: Evidence[] = [];
  for (const m of [...lines].sort((a, b) => b.confidence - a.confidence)) {
    missing *= 1 - weight * Math.max(0, Math.min(1, m.confidence));
    const now = Math.round(max * (1 - missing));
    evidence.push(evidenceOf(m, now - score));
    score = now;
  }
  return { score, evidence };
}

/** Takes `each` points per line, up to `cap` in all. */
export function charge(lines: Found[], each: number, cap: number): { points: number; evidence: Evidence[] } {
  let left = cap;
  const evidence = lines.map((m) => {
    const points = Math.min(each, left);
    left -= points;
    return evidenceOf(m, -points);
  });
  return { points: cap - left, evidence };
}

/** The label a turn's speaker is sent to Sparkle with, so a definition can tell who is talking. */
export function roleName(name: string, label: string): string {
  return `${name} (${label})`;
}

export function splitRoleName(labelled: string | null | undefined, roles: { self: string; other: string }): { name: string; role: Role | null } {
  const text = labelled ?? "";
  for (const role of ["self", "other"] as const) {
    const suffix = ` (${roles[role]})`;
    if (text.endsWith(suffix)) return { name: text.slice(0, -suffix.length), role };
  }
  return { name: text || "Unknown speaker", role: null };
}

export const SPARKLE_URL = "https://www.sparkle.ai";
