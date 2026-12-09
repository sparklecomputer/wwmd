import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { TranscriptError, guessSeller, parseStamp, parseTranscript } from "../src/shared/transcript.ts";

const sample = (name: string) => readFileSync(new URL(`../samples/${name}`, import.meta.url), "utf8");

describe("parseTranscript", () => {
  it("reads Name: text lines and estimates the times", () => {
    const t = parseTranscript(sample("weak.txt"));
    expect(t.speakers.map((s) => s.name).sort()).toEqual(["Ravi", "Theo"]);
    expect(t.timed).toBe(false);
    expect(t.turns[0]).toMatchObject({ id: "t1", speaker: "ravi", name: "Ravi", start: 0 });
    for (let i = 1; i < t.turns.length; i++) expect(t.turns[i]!.start).toBeGreaterThanOrEqual(t.turns[i - 1]!.start);
    expect(t.turns.every((turn) => turn.end > turn.start)).toBe(true);
  });

  it("reads [m:ss] Name: text lines with their times", () => {
    const t = parseTranscript(sample("strong.txt"));
    expect(t.timed).toBe(true);
    expect(t.turns[0]!.start).toBe(0);
    expect(t.turns[1]).toMatchObject({ name: "Jon", start: 6 });
    expect(t.duration).toBeGreaterThan(180);
  });

  it("reads WebVTT with Name: prefixes and voice tags", () => {
    const vtt = [
      "WEBVTT",
      "",
      "1",
      "00:00:00.800 --> 00:00:04.100",
      "Sam Lee: Okay, why did you take the call?",
      "",
      "2",
      "00:00:05.000 --> 00:00:07.300",
      "<v Dana Ortiz>We have an audit in six weeks.</v>",
      "",
      "3",
      "00:00:07.400 --> 00:00:09.000",
      "<v Dana Ortiz>And we fail it without this.</v>",
      "",
      "4",
      "00:00:21.000 --> 00:00:23.400",
      "Sam Lee: What have you tried",
      "",
      "5",
      "00:00:24.000 --> 00:00:26.000",
      "Dana Ortiz: A contractor.",
    ].join("\n");
    const t = parseTranscript(vtt);
    expect(t.timed).toBe(true);
    // Dana's two cues are under 3 seconds apart, so they're one turn.
    expect(t.turns.map((x) => x.name)).toEqual(["Sam Lee", "Dana Ortiz", "Sam Lee", "Dana Ortiz"]);
    expect(t.turns[1]!.text).toBe("We have an audit in six weeks. And we fail it without this.");
    expect(t.turns[1]).toMatchObject({ start: 5, end: 9 });
    // A turn has to end a sentence, or Sparkle waits for the rest of it.
    expect(t.turns[2]!.text).toBe("What have you tried.");
  });

  it("reads a header line with the text underneath", () => {
    const text = ["0:00 - Dana Ortiz (Acme)", "  Thanks for joining.", "", "0:04 - Sam Lee", "  Happy to.", "  What's on your mind?", "", "0:09 - Dana Ortiz (Acme)", "  The audit.", "", "0:12 - Sam Lee", "  Tell me more."].join("\n");
    const t = parseTranscript(text);
    expect(t.turns.map((x) => [x.name, x.text])).toEqual([
      ["Dana Ortiz", "Thanks for joining."],
      ["Sam Lee", "Happy to. What's on your mind?"],
      ["Dana Ortiz", "The audit."],
      ["Sam Lee", "Tell me more."],
    ]);
    expect(t.turns[2]!.start).toBe(9);
  });

  it("keeps a line of speech that only looks like a label", () => {
    const text = ["Me: Here's the thing: we need this by March.", "Them: Understood.", "Me: Next steps: I'll send the form.", "Them: Great.", "Me: Thanks.", "Them: Bye."].join("\n");
    const t = parseTranscript(text);
    expect(t.speakers.map((s) => s.name).sort()).toEqual(["Me", "Them"]);
    expect(t.turns[0]!.text).toBe("Here's the thing: we need this by March.");
    expect(guessSeller(t.speakers)).toBe("me");
  });

  it("splits a long stretch into paragraph-sized turns", () => {
    const sentence = "We built this because onboarding was slow and nobody owned it. ";
    const text = [`Dana: ${sentence.repeat(30)}`, "Sam: Okay.", "Dana: Right.", "Sam: Sure."].join("\n");
    const t = parseTranscript(text);
    const dana = t.turns.filter((x) => x.speaker === "dana");
    expect(dana.length).toBeGreaterThan(3);
    expect(dana.slice(0, -1).every((x) => x.end - x.start <= 30)).toBe(true);
  });

  it("reads JSON turns", () => {
    const turns = [
      { speaker: "A", text: "Hello there.", start: 0, end: 1 },
      { speaker: "B", text: "Hi.", start: 2, end: 3 },
      { speaker: "A", text: "Why did you take the call?", start: 8, end: 10 },
      { speaker: "B", text: "We have a deadline.", start: 11, end: 13 },
    ];
    expect(parseTranscript(JSON.stringify(turns)).turns).toHaveLength(4);
  });

  it("says so when it can't tell the speakers apart", () => {
    expect(() => parseTranscript("Just a paragraph of notes about a call with no names in it.")).toThrow(TranscriptError);
    expect(() => parseTranscript("   ")).toThrow(TranscriptError);
  });
});

describe("parseStamp", () => {
  it("reads minutes, hours and fractions", () => {
    expect(parseStamp("1:05")).toBe(65);
    expect(parseStamp("01:02:03")).toBe(3723);
    expect(parseStamp("00:00:04,500")).toBe(4.5);
  });
});
