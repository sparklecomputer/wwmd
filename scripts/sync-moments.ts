// Creates this site's custom moments in the Sparkle account, or brings them up to date, and makes
// them live. Safe to run again: a moment that already matches is left alone.
//
//   pnpm moments:sync            create and update
//   pnpm moments:sync --dry-run  only say what would change

import type { MomentDef } from "../src/shared/framework.ts";
import { FRAMEWORK } from "../src/shared/site.ts";
import { Sparkle, SparkleError } from "../src/worker/sparkle.ts";

interface CustomMoment {
  id: string;
  name: string;
  label: string;
  color: string;
  when: string;
  not_when: string;
  examples: { fire: string[] | null; skip: string[] | null } | null;
  timing: string;
  min_confidence: number;
  version: number;
  status: "draft" | "live" | "disabled";
  live_version: number | null;
}

const apiKey = process.env.SPARKLE_API_KEY;
if (!apiKey) {
  console.error("Set SPARKLE_API_KEY in .env first. See .env.example.");
  process.exit(1);
}
const dryRun = process.argv.includes("--dry-run");
const MOMENTS = FRAMEWORK.moments;
const sparkle = new Sparkle({ apiKey, baseURL: process.env.SPARKLE_API_URL });

// "answer" sends a moment after about 2 seconds of quiet with a 3 second cooldown, the shortest
// of the timing profiles: a score wants every line, not one per exchange.
const TIMING = "answer";

function wording(def: MomentDef) {
  return { when: def.when, not_when: def.not_when, examples: def.examples, timing: TIMING, min_confidence: def.min_confidence };
}

function sameWording(def: MomentDef, have: CustomMoment): boolean {
  const same = (a: string[], b: string[] | null | undefined) => JSON.stringify(a) === JSON.stringify(b ?? []);
  return (
    have.when === def.when &&
    have.not_when === def.not_when &&
    have.timing === TIMING &&
    Math.abs(have.min_confidence - def.min_confidence) < 1e-9 &&
    same(def.examples.fire, have.examples?.fire) &&
    same(def.examples.skip, have.examples?.skip)
  );
}

try {
  const existing = await sparkle.all<CustomMoment>("/moments");
  const byName = new Map(existing.map((m) => [m.name, m]));

  for (const def of MOMENTS) {
    const have = byName.get(def.name);
    if (!have) {
      console.log(`+ ${def.name}: create and make live`);
      if (dryRun) continue;
      try {
        const made = await sparkle.request<CustomMoment>("POST", "/moments", { name: def.name, label: def.label, color: def.color, ...wording(def) });
        await sparkle.request("PUT", `/moments/${made.id}`, { status: "live" });
      } catch (err) {
        if (!(err instanceof SparkleError) || err.code !== "limit.custom_moments") throw err;
        const live = MOMENTS.indexOf(def);
        console.error(
          `\nStopped at ${def.name}: this Sparkle plan has no custom moments left.\n` +
            `${live} of ${MOMENTS.length} moments exist. The Free plan has 3, so the full scores need Pro or above. Run this again after upgrading.`,
        );
        process.exit(2);
      }
      continue;
    }

    const look = have.label !== def.label || have.color !== def.color;
    const words = !sameWording(def, have);
    if (!look && !words && have.status === "live") {
      console.log(`= ${def.name}: up to date (v${have.live_version})`);
      continue;
    }
    console.log(`~ ${def.name}:${look ? " label/color" : ""}${words ? " wording" : ""}${have.status !== "live" ? ` ${have.status} → live` : ""}`);
    if (dryRun) continue;

    if (look) await sparkle.request("PUT", `/moments/${have.id}`, { label: def.label, color: def.color });
    if (words) {
      // Before a moment first goes live an edit changes the draft in place. After that it makes a
      // new draft version, which has to be promoted.
      const edited = await sparkle.request<CustomMoment>("PUT", `/moments/${have.id}`, wording(def));
      if (edited.live_version !== null && edited.version !== edited.live_version) {
        await sparkle.request("POST", `/moments/${have.id}/versions/${edited.version}/promote`);
      }
    }
    if (have.status !== "live") await sparkle.request("PUT", `/moments/${have.id}`, { status: "live" });
  }

  // Sparkle runs at most 25 custom moments live in one organization.
  const ours = new Set<string>(MOMENTS.map((m) => m.name));
  const others = existing.filter((m) => !ours.has(m.name) && m.status === "live");
  if (others.length) console.log(`\nNote: ${others.length} other custom moment(s) are live in this account: ${others.map((m) => m.name).join(", ")}.`);
  console.log(dryRun ? "\nDry run: nothing changed." : "\nDone.");
} catch (err) {
  if (err instanceof SparkleError) {
    console.error(`\nSparkle answered ${err.status} ${err.code}: ${err.message}`);
    process.exit(1);
  }
  throw err;
}
