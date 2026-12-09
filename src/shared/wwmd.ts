// WWMD, "What Would Matt Do": scores a meeting against the habits in Matt Mochary's
// "The Great CEO Within" that you can hear in a conversation.
//
// The moments below are what Sparkle listens for. Every turn is sent with the speaker labelled
// "(leader)" or "(team)", so a definition can say who has to be speaking. The score is arithmetic:
// each habit earns points from the lines where it happened, and the opposite habit costs a few.
//
// The parts follow the book. "Accountability, Coaching, Transparency" is what it says must happen
// at every level of a company (chapter 24, with agreements in chapter 13 and feedback in chapter 25).
// Feeling heard is chapter 15 and appreciation is chapter 8. Scoring those two beside the first
// three is our choice, not the book's.
//
// The book (free): https://docs.google.com/document/d/1ZJZbv4J6FZ8Dnb0JuMhJxTnwl-dwqx5xl0s65DE3wO8

import {
  bandOf,
  charge,
  clamp,
  earn,
  quoteOf,
  type Advice,
  type Bands,
  type Deduction,
  type Found,
  type Framework,
  type MomentDef,
  type PartInfo,
  type PartScore,
  type Score,
} from "./framework.ts";

const LINKS = {
  book: "https://docs.google.com/document/d/1ZJZbv4J6FZ8Dnb0JuMhJxTnwl-dwqx5xl0s65DE3wO8",
};

type Part = "accountability" | "coaching" | "transparency" | "heard" | "appreciation";

const PARTS: (PartInfo & { key: Part })[] = [
  {
    key: "accountability",
    badge: "A",
    name: "Accountability",
    question: "Does every action have one owner and a due date?",
    empty: "Nothing left the meeting with one owner and a due date.",
    color: "var(--blue)",
    max: 20,
  },
  {
    key: "coaching",
    badge: "C",
    name: "Coaching",
    question: "Did you ask for their proposed solution before giving yours?",
    empty: "You didn't ask anyone what they propose or what they'd do.",
    color: "var(--orange)",
    max: 20,
  },
  {
    key: "transparency",
    badge: "T",
    name: "Transparency",
    question: "Did feedback go both ways, out loud?",
    empty: "No one gave specific feedback, and you didn't ask for any.",
    color: "var(--violet)",
    max: 20,
  },
  {
    key: "heard",
    badge: "H",
    name: "Feeling heard",
    question: "Did you say back what you heard, and check it?",
    empty: "You never said back what someone told you to check you had it.",
    color: "var(--teal)",
    max: 20,
  },
  {
    key: "appreciation",
    badge: "♥",
    name: "Appreciation",
    question: "Did you thank someone for something specific?",
    empty: "No one was appreciated for anything specific.",
    color: "var(--green)",
    max: 20,
  },
];

const WHO = "Speakers are labelled (leader) or (team).";

type WwmdMoment = MomentDef & { part: Part };

const MOMENTS: WwmdMoment[] = [
  {
    name: "leader_reflects_back",
    label: "Said it back",
    color: "teal",
    role: "self",
    tone: "good",
    part: "heard",
    when: `The leader repeats or summarizes what the other person just said, in that person's terms, and checks it: asks if they got it right, or if there is more. ${WHO}`,
    not_when:
      "The leader summarizes their own point or the agenda. The leader answers, argues or gives advice without first saying back what they heard. A team member does the summarizing.",
    examples: {
      fire: [
        "I think I heard you say the launch slipped because QA was short two people. Is that right?",
        "So what you're telling me is you feel left out of the pricing decisions. Did I get that? Is there more?",
        "Let me say it back: you'd rather own the whole roadmap than share it with Dev. Yes?",
      ],
      skip: [
        "Right, but the real issue is that we started too late.",
        "So to summarize what I said, we ship Friday.",
        "OK. Next topic.",
      ],
    },
    min_confidence: 0.55,
  },
  {
    name: "leader_dismisses",
    label: "Brushed it aside",
    color: "red",
    role: "self",
    tone: "bad",
    part: "heard",
    when: `The leader brushes aside or argues with what someone just raised without acknowledging it: a "yes, but", explaining why they're wrong, defending themselves against feedback, or changing the subject. ${WHO}`,
    not_when:
      "The leader first says back what they heard and then disagrees. The leader asks a question to understand. The leader thanks the person for the feedback. A team member pushes back.",
    examples: {
      fire: [
        "Yeah, but that's not really what happened.",
        "I don't think that's fair, I've been extremely clear about priorities.",
        "We don't have time for that right now, let's move on.",
      ],
      skip: [
        "I hear that you felt blindsided. I see it differently, and here's why.",
        "Say more about that?",
        "Thank you for telling me.",
      ],
    },
    min_confidence: 0.6,
  },
  {
    name: "leader_asks_feedback",
    label: "Asked for feedback",
    color: "violet",
    role: "self",
    tone: "good",
    part: "transparency",
    when: `The leader asks for feedback about themselves or how they ran something, including what the other person wishes they would do differently, or accepts feedback they were just given with thanks and no defense. ${WHO}`,
    not_when:
      "The leader asks for a status update or an opinion about the work. The leader asks if there are any questions. The leader defends themselves against the feedback.",
    examples: {
      fire: [
        "What feedback do you have for me?",
        "What do you wish I would do differently as your manager?",
        "What feedback are you afraid to give me because you think it would hurt my feelings?",
        "Thank you. That's hard to hear and I'm glad you said it.",
      ],
      skip: ["Any questions before we wrap?", "What do you think of the new pricing page?", "Well, I only did that because we were out of time."],
    },
    min_confidence: 0.55,
  },
  {
    name: "leader_gives_feedback",
    label: "Gave specific feedback",
    color: "violet",
    role: "self",
    tone: "good",
    part: "transparency",
    when: `The leader gives someone direct feedback about a specific thing they did: names the behavior or event, says its effect or how the leader felt about it, and what they'd like instead, without attacking the person. ${WHO}`,
    not_when:
      "The leader gives vague praise or a vague complaint, like good job or I should have known sooner, with no request. The leader complains about how something made them look. The leader blames or labels the person. The leader gives feedback about someone who isn't in the meeting. The leader gives an instruction about the work.",
    examples: {
      fire: [
        "When the board deck came in Thursday night I felt anxious, because I had no time to review it. My request is that I get it two days ahead.",
        "I like that you ran the retro yourself. I wish you'd sent the notes the same day.",
        "In Tuesday's customer call you cut Priya off twice. I'd like you to let her finish.",
      ],
      skip: [
        "Good job on that.",
        "Fine, nice work. Although I looked bad finding out from the board.",
        "You're always late with everything.",
        "Please update the forecast by Friday.",
      ],
    },
    min_confidence: 0.7,
  },
  {
    name: "leader_blames",
    label: "Blamed",
    color: "red",
    role: "self",
    tone: "bad",
    part: "transparency",
    when: `The leader blames or labels a person instead of describing what happened: asks whose fault something is, says someone always or never does something, attacks their character or competence, or speaks in anger or sarcasm at them. ${WHO}`,
    not_when:
      "The leader describes a specific event and its effect. The leader takes responsibility for their own part. The leader asks what happened in order to understand. A team member is the one blaming.",
    examples: {
      fire: ["Whose fault is this?", "You never follow through on anything.", "How is it possible that nobody caught this? This is just sloppy."],
      skip: [
        "The release went out without a rollback plan. What happened?",
        "That one's on me, I approved it without reading it.",
        "I felt frustrated when the date moved without a heads-up.",
      ],
    },
    min_confidence: 0.6,
  },
  {
    name: "clear_agreement",
    label: "Clear agreement",
    color: "blue",
    role: "any",
    tone: "good",
    part: "accountability",
    when: `Someone commits to a specific action with one named owner and a date or time it will be done by, or the leader pins a loose item down to an owner and a date. Also when someone says ahead of time that they will miss a commitment and gives the new date. ${WHO}`,
    not_when:
      "The action has no owner, or it's a group like we or the team. There is no date, or it's soon, later or next quarter. Someone says they'll try or look into it. It's a wish or an idea.",
    examples: {
      fire: [
        "I'll send the revised offer to Sam by Thursday noon.",
        "So Jon is the DRI for the pricing page, due the 14th. Jon, do you agree to that?",
        "I'm not going to make Thursday. I can have it to you by Monday noon.",
        "Maya will book the three customer calls before Friday's meeting.",
      ],
      skip: ["We should really fix the onboarding emails.", "I'll try to get to it this week.", "Let's circle back on that."],
    },
    min_confidence: 0.55,
  },
  {
    name: "sloppy_agreement",
    label: "Loose end",
    color: "orange",
    role: "any",
    tone: "bad",
    part: "accountability",
    when: `Someone leaves an action open with no single owner or no date: says we or someone should do it, that they'll try, look into it or get to it soon, or to circle back or take it offline, and nobody pins it down. ${WHO}`,
    not_when:
      "The action has one named owner and a date. The group decides not to do it. Someone is brainstorming ideas, not agreeing to an action.",
    examples: {
      fire: ["Someone should probably talk to legal about that.", "Yeah, I'll try to look into it at some point.", "Let's circle back on that offline."],
      skip: [
        "I'll talk to legal and report back by Wednesday.",
        "We decided not to pursue that this quarter.",
        "One idea would be a referral program.",
      ],
    },
    min_confidence: 0.6,
  },
  {
    name: "leader_checks_commitments",
    label: "Checked last week's commitments",
    color: "blue",
    role: "self",
    tone: "good",
    part: "accountability",
    when: `The leader checks whether an earlier commitment was kept: asks if something agreed last time got done, reviews last week's actions or goals one by one, or asks what got in the way of one that wasn't and what habit would stop that happening again. ${WHO}`,
    not_when:
      "The leader asks for a general update or how things are going. The leader assigns a new action. The leader blames someone for missing it.",
    examples: {
      fire: [
        "Last week you committed to closing the two candidates. Did that happen?",
        "Let's go through last week's actions. First one: the vendor contract, done or not done?",
        "That one didn't get done. What got in the way?",
        "What habit can you adopt so that doesn't block you again?",
      ],
      skip: ["How's everything going?", "Can you take the vendor contract this week?", "Why is this still not done? Unbelievable."],
    },
    min_confidence: 0.55,
  },
  {
    name: "leader_asks_proposal",
    label: "Asked for their thinking",
    color: "orange",
    role: "self",
    tone: "good",
    part: "coaching",
    when: `The leader asks for someone's own thinking before giving theirs: what they propose, what they would do, what they think the cause is, or what options they see, when an issue or a decision is on the table. Also when the leader has people write down or vote on their view before the leader shares their own. ${WHO}`,
    not_when:
      "The leader asks a factual or status question. The leader asks a leading question that contains the answer they want. The leader asks after already announcing the decision. The leader asks why a commitment was missed or what habit would prevent it.",
    examples: {
      fire: [
        "What's your proposed solution?",
        "Before I weigh in, what would you do if it were your call?",
        "What do you think is really going on here?",
        "Before I say what I think, everyone write down your vote.",
      ],
      skip: ["When does the contract end?", "Don't you think we should just cut the feature?", "I've decided we're going with Acme. Thoughts?"],
    },
    min_confidence: 0.55,
  },
  {
    name: "leader_dictates",
    label: "Handed down the answer",
    color: "pink",
    role: "self",
    tone: "bad",
    part: "coaching",
    when: `The leader hands down a decision or a solution to someone else's issue without asking for their view first: announces what will happen, tells them exactly how to do it, or overrides the discussion. ${WHO}`,
    not_when:
      "The leader asked for input first and then decides. The leader states a decision the group just reached together. The leader answers a direct request for their decision. The leader assigns an owner and a date to something already agreed.",
    examples: {
      fire: [
        "Here's what we're going to do: kill the feature and move everyone to billing.",
        "No. Just do it the way I showed you last time.",
        "I don't need to hear the options, we're going with Acme.",
      ],
      skip: [
        "Thanks, I've heard everyone. I'm deciding on option two, and here's why.",
        "So we all agree: we ship on the 14th.",
        "You asked me to make the call, so: option one.",
      ],
    },
    min_confidence: 0.6,
  },
  {
    name: "leader_appreciates",
    label: "Appreciated",
    color: "green",
    role: "self",
    tone: "good",
    part: "appreciation",
    when: `The leader thanks or appreciates someone in the meeting for something specific they did, and says what it was. ${WHO}`,
    not_when:
      "A passing thanks, or thanks for joining. General praise with nothing specific. Appreciation that sets up a criticism. A team member does the appreciating.",
    examples: {
      fire: [
        "I appreciate you for staying late Tuesday to get the migration over the line.",
        "Thank you for telling the customer no. That took nerve and it was the right call.",
        "I want to appreciate how you handled the outage note: it was clear and it went out in ten minutes.",
      ],
      skip: ["Thanks everyone.", "Great job, team.", "I appreciate the effort, but this isn't good enough."],
    },
    min_confidence: 0.55,
  },
];

const DEFS = Object.fromEntries(MOMENTS.map((m) => [m.name, m])) as Record<string, WwmdMoment>;

const BANDS: Bands = {
  strong: { label: "Run the way Matt would", line: "Most of the habits showed up, more than once.", min: 75 },
  some: { label: "Most of the method", line: "Several habits were there. A few never came up.", min: 50 },
  weak: { label: "Some of the method", line: "One or two habits showed up. The rest is open.", min: 25 },
  none: { label: "Not much of the method", line: "The habits from the book didn't show up in this one.", min: 0 },
};

// One clear line earns most of a habit; more lines fill in the rest with shrinking returns.
const GOOD_WEIGHT = 0.75;
// The opposite habits cost a little each, so a meeting with some of both still shows what it earned.
const BAD_COST = 2;
const BAD_CAP = 6;
const MAX_DEDUCTIONS = 15;

function score(moments: Found[]): Score {
  const found = [...moments].filter((m) => m.kind in DEFS).sort((a, b) => a.at - b.at);

  const parts: PartScore[] = PARTS.map((part) => {
    const lines = found.filter((m) => DEFS[m.kind]!.part === part.key && DEFS[m.kind]!.tone === "good");
    const { score, evidence } = earn(lines, part.max, GOOD_WEIGHT);
    return { ...part, score, evidence: evidence.sort((a, b) => a.at - b.at), note: score < 10 ? part.empty : "" };
  });

  const deductions: Deduction[] = [];
  for (const def of MOMENTS.filter((m) => m.tone === "bad")) {
    const lines = found.filter((m) => m.kind === def.name);
    if (lines.length) deductions.push({ key: def.name, label: STOP[def.name]!.label, ...charge(lines, BAD_COST, BAD_CAP) });
  }

  const earned = parts.reduce((sum, p) => sum + p.score, 0);
  const lost = Math.min(
    MAX_DEDUCTIONS,
    deductions.reduce((sum, d) => sum + d.points, 0),
  );
  const total = clamp(earned - lost);

  const start: Advice[] = [...parts]
    .sort((a, b) => a.score - b.score)
    .filter((p) => p.score < 12)
    // A habit you start won't land perfectly the first time, so count on about half of what's missing.
    .map((p) => ({ ...START[p.key as Part], points: Math.round((p.max - p.score) * 0.5) }));

  const stop: Advice[] = [...deductions]
    .sort((a, b) => b.points - a.points)
    .map((d) => {
      const first = d.evidence[0];
      return {
        title: STOP[d.key]!.title,
        detail: STOP[d.key]!.detail,
        points: -d.points,
        quote: first ? { text: first.text, at: first.at, speaker: first.speaker } : undefined,
      };
    });

  const keep: Advice[] = MOMENTS.filter((m) => m.tone === "good")
    .map((def) => {
      const lines = found.filter((m) => m.kind === def.name);
      if (!lines.length) return null;
      // A part's points are shared between its habits by how clearly each one was heard.
      const part = parts.find((p) => p.key === def.part)!;
      const heard = (ms: Found[]) => ms.reduce((sum, m) => sum + m.confidence, 0);
      const all = found.filter((m) => DEFS[m.kind]!.part === def.part && DEFS[m.kind]!.tone === "good");
      const points = Math.round((part.score * heard(lines)) / heard(all));
      const best = [...lines].sort((a, b) => b.confidence - a.confidence)[0]!;
      return { ...KEEP[def.name]!, points, quote: quoteOf(best) };
    })
    .filter((a) => a !== null)
    .sort((a, b) => b.points - a.points);

  const band = bandOf(BANDS, total);
  return {
    total,
    potential: clamp(total + start.reduce((sum, a) => sum + a.points, 0) + lost),
    band,
    headline: BANDS[band].label,
    summary: BANDS[band].line,
    verdict: null,
    parts,
    deductions,
    lost,
    start,
    stop,
    keep,
  };
}

const START: Record<Part, { title: string; detail: string }> = {
  heard: {
    title: "Say back what you heard",
    detail: "Before you answer, try “I think I heard you say… Is that right?” and then “Is there more?” People stop repeating themselves once they know you've got it.",
  },
  transparency: {
    title: "Ask “What feedback do you have for me?”",
    detail: "Ask it in every one-on-one, say back what you heard, and answer with “thank you”, not an excuse. Then give yours as “I like that…” and “I wish that…”, each about one specific thing they did.",
  },
  accountability: {
    title: "Give every action one owner and a due date",
    detail: "Before the meeting ends, turn each “we should” into an action with one responsible person and a due date, and have them say yes to it. Open next time by checking each one: done or not done.",
  },
  coaching: {
    title: "Ask for their proposed solution first",
    detail: "When someone brings an issue, ask “What do you propose?” before you say what you think. Once the loudest voice in the room has spoken, you stop hearing anyone else's.",
  },
  appreciation: {
    title: "Appreciate one specific thing",
    detail: "“I appreciate you for…” and then the exact thing they did. Specific beats warm: it tells people what to keep doing.",
  },
};

const STOP: Record<string, { label: string; title: string; detail: string }> = {
  leader_dismisses: {
    label: "Brushed aside what someone raised",
    title: "Stop answering before they feel heard",
    detail: "A “yes, but” or a defense tells them you didn't take it in, so they'll say it again louder or stop saying it. Say it back first. You can still disagree after.",
  },
  leader_blames: {
    label: "Blamed a person",
    title: "Stop blaming",
    detail: "“Whose fault” and “you always” make people defend themselves instead of fixing it. Describe the one thing that happened and what you'd like, and own your part.",
  },
  sloppy_agreement: {
    label: "Left actions without an owner or a date",
    title: "Stop leaving loose ends",
    detail: "“We should”, “I'll try” and “let's circle back” are how things don't happen. If it matters, it gets one owner and a date. If it doesn't, say you're dropping it.",
  },
  leader_dictates: {
    label: "Handed down the answer",
    title: "Stop handing down the answer",
    detail: "Deciding without asking gets you compliance, not buy-in, and you never hear the option you hadn't thought of. Ask, listen, then decide and say why.",
  },
};

const KEEP: Record<string, { title: string; detail: string }> = {
  leader_reflects_back: { title: "Saying back what you heard", detail: "You checked your understanding before you answered." },
  leader_asks_feedback: { title: "Asking for feedback on yourself", detail: "You asked for it out loud, which is the only way most people will give it." },
  leader_gives_feedback: { title: "Giving specific feedback", detail: "A specific event and a clear request, with no attack on the person." },
  clear_agreement: { title: "Agreements with an owner and a date", detail: "Who does what by when, said out loud." },
  leader_checks_commitments: { title: "Checking last week's commitments", detail: "Done or not done, and what got in the way." },
  leader_asks_proposal: { title: "Asking for their thinking first", detail: "You asked what they'd do before saying what you'd do." },
  leader_appreciates: { title: "Appreciating something specific", detail: "You named exactly what they did." },
};

export const wwmd: Framework = {
  id: "wwmd",
  brand: { lead: "WW", tail: "MD" },
  scoreName: "WWMD score",
  dial: { low: "Low", high: "High" },
  roles: { self: "leader", other: "team", ask: "Which one is you?" },
  noun: "meeting",
  moments: MOMENTS,
  parts: PARTS,
  bands: BANDS,
  score,
  copy: {
    headline: { before: "What would ", mark: "Matt", after: " do in that meeting?" },
    lede: "Drop in a meeting transcript. Get a score from 0 to 100 against the habits in The Great CEO Within, and a Start / Stop / Continue list in about a minute.",
    sourcesNote: "Or anything else with a speaker's name on each line. One-on-ones and team meetings both work.",
    aboutTitle: "What it listens for",
    about: [
      "Accountability, Coaching and Transparency are what Matt Mochary's ",
      { label: "The Great CEO Within", url: LINKS.book },
      " says must happen at every level of a company (chapter 24). Feeling heard (chapter 15) and appreciation (chapter 8) are two more of its habits you can hear in a meeting. Each of the five is worth 20 points, earned by the lines where you did it.",
    ],
    steps: [
      { title: "You drop in a transcript.", text: "Say which speaker is you, and that's the whole setup." },
      {
        title: "Sparkle reads the meeting.",
        text: `It listens for ${MOMENTS.length} moments, each described in a few plain sentences: you saying back what you heard, an action left without an owner, a “yes, but”. You watch them come in.`,
      },
      {
        title: "The moments become a score.",
        text: "Simple arithmetic, so the same meeting always gets the same score, and every point links to the line that earned it.",
      },
    ],
    example: "clear_agreement",
    breakdownLede: "Each habit is worth 20, earned by the lines where it happened.",
    deductionsTitle: "What worked against it",
    transcriptLegend: "Blue lines are the habits, red ones cost points.",
    built:
      "Sparkle listened to the meeting for things like “the leader says back what they heard” and “an action with no owner”, and sent each one the moment it heard it. WWMD adds them up. You can listen for your own moments the same way, live or after the meeting.",
    startEmpty: "Nothing to add. Every habit showed up.",
    stopEmpty: "Nothing to stop. No blame, no loose ends, no “yes, but”.",
    keepEmpty: "Nothing yet. Pick one habit under Start for your next meeting.",
    footer: [
      "An unofficial scorer built on Matt Mochary's ",
      { label: "The Great CEO Within", url: LINKS.book },
      ", with his permission.",
    ],
  },
};
