import { afterEach, describe, expect, it, vi } from "vitest";
import { DailyCounter } from "../src/worker/index.ts";

function counter() {
  const kept = new Map<string, unknown>();
  return new DailyCounter({
    storage: {
      get: async <T>(key: string) => kept.get(key) as T | undefined,
      put: async (key: string, value: unknown) => void kept.set(key, value),
    },
  });
}

const take = async (c: DailyCounter, limit: number) => (await c.fetch(new Request(`https://counter/take?limit=${limit}`))).ok;

describe("the daily count of uploads", () => {
  afterEach(() => vi.useRealTimers());

  it("lets the day's limit through and no more", async () => {
    const c = counter();
    expect(await take(c, 2)).toBe(true);
    expect(await take(c, 2)).toBe(true);
    expect(await take(c, 2)).toBe(false);
    expect(await take(c, 2)).toBe(false);
  });

  it("starts again the next day", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-10T23:59:00Z"));
    const c = counter();
    expect(await take(c, 1)).toBe(true);
    expect(await take(c, 1)).toBe(false);
    vi.setSystemTime(new Date("2026-12-11T00:01:00Z"));
    expect(await take(c, 1)).toBe(true);
  });
});
