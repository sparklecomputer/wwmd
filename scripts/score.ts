// Scores a transcript file straight through Sparkle and prints every moment, for tuning the
// definitions in src/shared/.
//
//   pnpm score samples/strong.txt maya
//
// The second argument is the speaker key of the leader (their name in lower case, spaces as "_").
// Real meetings go in fixtures/, which git ignores.

import { readFileSync } from "node:fs";
import { toFound, type SparkleMoment } from "../src/shared/api.ts";
import { roleName } from "../src/shared/framework.ts";
import { FRAMEWORK as framework } from "../src/shared/site.ts";
import { countWords, formatStamp, parseTranscript } from "../src/shared/transcript.ts";
import { Sparkle } from "../src/worker/sparkle.ts";

const [file, leaderArg] = process.argv.slice(2);
const apiKey = process.env.SPARKLE_API_KEY;
if (!file || !apiKey) {
  console.error("Usage: pnpm score <transcript file> [speaker key]   (needs SPARKLE_API_KEY in .env)");
  process.exit(1);
}

const parsed = parseTranscript(readFileSync(file, "utf8"));
const leader = leaderArg ?? parsed.speakers[0]!.key;
if (!parsed.speakers.some((s) => s.key === leader)) {
  console.error(`No speaker "${leader}". Speakers: ${parsed.speakers.map((s) => s.key).join(", ")}`);
  process.exit(1);
}

const sparkle = new Sparkle({ apiKey, baseURL: process.env.SPARKLE_API_URL });
const { conversation } = await sparkle.importConversation({
  title: `score: ${file}`.slice(0, 200),
  metadata: { framework: framework.id, self: leader, v: 3, source: "cli" },
  moment_types: framework.moments.map((m) => m.name),
  turns: parsed.turns.map((t) => ({
    id: t.id,
    final: true as const,
    speaker: t.speaker,
    name: roleName(t.name, t.speaker === leader ? framework.roles.self : framework.roles.other),
    channel: t.speaker === leader ? ("mic" as const) : ("remote" as const),
    start: t.start,
    end: t.end,
    text: t.text,
  })),
});

for (;;) {
  await new Promise((resolve) => setTimeout(resolve, 1000));
  if ((await sparkle.getConversation(conversation.id)).status === "ended") break;
}

const found = (await sparkle.all<SparkleMoment>(`/conversations/${conversation.id}/moments`)).map((m) => toFound(m)).filter((m) => m !== null);
const words = (only?: string) => parsed.turns.filter((t) => !only || t.speaker === only).reduce((sum, t) => sum + countWords(t.text), 0);
const result = framework.score(found, { selfWords: words(leader), totalWords: words() });

console.log(`\n${conversation.id} · ${parsed.turns.length} turns · ${found.length} moments\n`);
for (const m of [...found].sort((a, b) => a.at - b.at)) {
  console.log(`${formatStamp(m.at).padStart(7)}  ${m.kind.padEnd(24)} ${m.confidence.toFixed(2)}  ${m.speaker}: ${m.text.slice(0, 110)}`);
}
console.log(`\n${result.total}/100  ${result.headline}  (possible ${result.potential})`);
console.log(result.parts.map((l) => `${l.name} ${l.score}/${l.max}`).join(" · "));
for (const d of result.deductions) console.log(`−${d.points}  ${d.label}`);
console.log(`\nStart:    ${result.start.map((a) => `${a.title}${a.points ? ` (+${a.points})` : ""}`).join(" | ") || "–"}`);
console.log(`Stop:     ${result.stop.map((a) => `${a.title} (${a.points})`).join(" | ") || "–"}`);
console.log(`Continue: ${result.keep.map((a) => `${a.title}${a.points ? ` (+${a.points})` : ""}`).join(" | ") || "–"}`);
