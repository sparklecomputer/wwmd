import { describe, expect, it } from "vitest";
import type { Found } from "../src/shared/framework.ts";
import { wwmd } from "../src/shared/wwmd.ts";

let n = 0;
const m = (kind: string, at: number, confidence = 0.9): Found => ({
  id: `mom_${++n}`,
  kind,
  at,
  confidence,
  text: `${kind} at ${at}`,
  title: null,
  speaker: "Maya",
  turnIds: [`t${at}`],
});

describe("WWMD score", () => {
  it("is zero when none of the habits were heard, with something to start for each", () => {
    const s = wwmd.score([]);
    expect(s.total).toBe(0);
    expect(s.band).toBe("none");
    expect(s.verdict).toBeNull();
    expect(s.start).toHaveLength(wwmd.parts.length);
  });

  it("gives each habit up to 20 from the lines where it happened", () => {
    const s = wwmd.score([m("clear_agreement", 10), m("leader_checks_commitments", 20), m("leader_appreciates", 30)]);
    const part = (key: string) => s.parts.find((p) => p.key === key)!;
    expect(part("accountability").score).toBeGreaterThan(part("appreciation").score);
    expect(part("accountability").score).toBeLessThanOrEqual(20);
    expect(part("coaching").score).toBe(0);
    expect(s.total).toBe(part("accountability").score + part("appreciation").score);
    expect(s.keep.reduce((sum, a) => sum + a.points, 0)).toBe(s.total);
  });

  it("takes a little off for the opposite habits, up to a cap", () => {
    const good = [m("leader_asks_proposal", 10), m("leader_reflects_back", 20)];
    const clean = wwmd.score(good);
    const one = wwmd.score([...good, m("leader_blames", 30)]);
    const many = wwmd.score([...good, ...Array.from({ length: 12 }, (_, i) => m(i % 2 ? "leader_blames" : "leader_dictates", 40 + i))]);
    expect(one.total).toBe(clean.total - 2);
    expect(many.lost).toBe(12);
    expect(many.stop.map((a) => a.title)).toEqual(expect.arrayContaining(["Stop blaming", "Stop handing down the answer"]));
  });

  it("reaches the top band when every habit shows up", () => {
    const kinds = wwmd.moments.filter((d) => d.tone === "good").map((d) => d.name);
    const s = wwmd.score(kinds.map((kind, i) => m(kind, i * 10, 1)));
    expect(s.band).toBe("strong");
    expect(s.start).toHaveLength(0);
  });
});
