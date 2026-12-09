import { describe, expect, it } from "vitest";
import { toFound, type SparkleMoment } from "../src/shared/api.ts";
import { FRAMEWORK } from "../src/shared/site.ts";

const said = (kind: string, role: string): SparkleMoment =>
  ({ id: "mom_1", kind, at: 5, confidence: 0.9, text: "x", speaker: { key: "a", name: `Sam (${role})` }, turn_ids: ["t1"] }) as SparkleMoment;

describe("the site's moments", () => {
  it("have unique names and fit in one Sparkle organization", () => {
    const names = FRAMEWORK.moments.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
    expect(names.length).toBeLessThanOrEqual(25);
  });

  it("are dropped when the wrong side said the line", () => {
    const { self, other } = FRAMEWORK.roles;
    const mine = FRAMEWORK.moments.find((d) => d.role === "self")!;
    expect(toFound(said(mine.name, other))).toBeNull();
    expect(toFound(said(mine.name, self))?.speaker).toBe("Sam");
  });

  it("ignore anything else the Sparkle account detects", () => {
    expect(toFound(said("some_other_moment", FRAMEWORK.roles.self))).toBeNull();
  });
});
