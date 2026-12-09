import { useEffect, useMemo, useState } from "react";
import { toFound, type ApiError, type CallView, type SparkleMoment } from "../shared/api.ts";
import type { Advice, Evidence, Found, Score } from "../shared/framework.ts";
import { FRAMEWORK, defOf } from "../shared/site.ts";
import { formatStamp } from "../shared/transcript.ts";
import { Gauge } from "./Gauge.tsx";
import { Link, PoweredBy, Spark } from "./chrome.tsx";
import { deleteTokenOf, forgetDeleteToken } from "./mine.ts";

function toneOf(kind: string) {
  return defOf(kind)?.tone ?? "flat";
}

function labelOf(kind: string) {
  return defOf(kind)?.label ?? kind;
}

export function CallPage({ id }: { id: string }) {
  const [call, setCall] = useState<CallView | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Moments that arrived on the stream while Sparkle was still reading. */
  const [live, setLive] = useState<Found[]>([]);

  const load = async (): Promise<CallView | null> => {
    const res = await fetch(`/api/calls/${id}`);
    const data = (await res.json()) as CallView | ApiError;
    if (!res.ok || "error" in data) {
      setError("error" in data ? data.error : `We couldn't load that ${FRAMEWORK.noun}.`);
      return null;
    }
    setCall(data);
    return data;
  };

  useEffect(() => {
    let closed = false;
    let events: EventSource | null = null;
    let poll: ReturnType<typeof setTimeout> | null = null;

    const finish = async () => {
      events?.close();
      // The score is final once Sparkle says the conversation ended.
      const done = await load();
      if (!closed && done && done.status !== "ended") poll = setTimeout(() => void finish(), 1500);
    };

    void load().then((first) => {
      if (closed || !first || first.status === "ended") return;
      setLive(first.moments);
      events = new EventSource(`/api/calls/${id}/stream`);
      events.addEventListener("moment.detected", (e) => {
        const found = toFound((JSON.parse((e as MessageEvent<string>).data) as { data: SparkleMoment }).data);
        if (found) setLive((seen) => (seen.some((m) => m.id === found.id) ? seen : [...seen, found]));
      });
      events.addEventListener("conversation.ended", () => void finish());
      events.onerror = () => {
        // EventSource reconnects by itself. If the stream is gone for good, the poll catches the end.
        if (events?.readyState === EventSource.CLOSED) void finish();
      };
    });

    return () => {
      closed = true;
      events?.close();
      if (poll) clearTimeout(poll);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (error) {
    return (
      <section className="notice">
        <h1>That {FRAMEWORK.noun} isn't here</h1>
        <p>{error}</p>
        <Link to="/" className="primary">
          Score one of yours
        </Link>
      </section>
    );
  }
  if (!call) return <section className="notice notice-quiet">Loading…</section>;
  if (call.status !== "ended") return <Reading call={call} moments={live} />;
  return <Results call={call} />;
}

// ── While Sparkle reads ──────────────────────────────────────────────────────────────────────────

function Reading({ call, moments }: { call: CallView; moments: Found[] }) {
  // The talk share isn't known until the call has been read to the end, so it's left out of the live score.
  const score = useMemo(() => FRAMEWORK.score(moments), [moments]);
  const latest = moments.reduce((max, m) => Math.max(max, m.at), 0);
  const progress = call.duration > 0 ? Math.min(1, latest / call.duration) : 0;
  const feed = [...moments].sort((a, b) => b.at - a.at);

  return (
    <section className="reading">
      <div className="reading-head">
        <div>
          <h1>Reading your {FRAMEWORK.noun}…</h1>
          <p className="lede">
            <Spark /> Sparkle is going through <strong>{call.title}</strong> the way it would listen live, and sending each moment as it finds it.
          </p>
        </div>
      </div>
      <div className="progress" aria-label={`How far into the ${FRAMEWORK.noun} Sparkle has read`}>
        <div className="progress-bar" style={{ width: `${Math.max(2, progress * 100)}%` }} />
      </div>
      <div className="progress-label">
        <span>{formatStamp(latest)}</span>
        <span>{formatStamp(call.duration)}</span>
      </div>

      <div className="reading-grid">
        <div className="feed">
          {feed.length === 0 && <p className="feed-empty">Listening for the first moment…</p>}
          {feed.map((m) => (
            <MomentRow key={m.id} moment={m} fresh />
          ))}
        </div>
        <aside className="card reading-side">
          <Gauge value={moments.length ? score.total : null} size="small" />
          <LetterBars score={score} />
          <p className="side-note">The score moves as moments come in. It's final when Sparkle reaches the end of the {FRAMEWORK.noun}.</p>
        </aside>
      </div>
    </section>
  );
}

function MomentRow({ moment, fresh, onJump }: { moment: Found; fresh?: boolean; onJump?: (m: Found) => void }) {
  return (
    <div className={`moment ${fresh ? "moment-fresh" : ""}`}>
      <div className="moment-meta">
        <span className={`chip tone-${toneOf(moment.kind)}`}>{labelOf(moment.kind)}</span>
        <span className="moment-who">{moment.speaker}</span>
        {onJump ? (
          <button className="stamp" onClick={() => onJump(moment)}>
            {formatStamp(moment.at)}
          </button>
        ) : (
          <span className="stamp">{formatStamp(moment.at)}</span>
        )}
      </div>
      <blockquote>{moment.text}</blockquote>
    </div>
  );
}

function LetterBars({ score }: { score: Score }) {
  return (
    <div className="bars">
      {score.parts.map((l) => (
        <div className="bar-row" key={l.key}>
          <span className="letter-badge letter-small" style={{ background: l.color }}>
            {l.badge}
          </span>
          <span className="bar-name">{l.name}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(l.score / l.max) * 100}%`, background: l.color }} />
          </span>
          <span className="bar-score">{l.score}</span>
        </div>
      ))}
    </div>
  );
}

// ── The result ───────────────────────────────────────────────────────────────────────────────────

function Results({ call }: { call: CallView }) {
  const { score } = call;
  const { copy } = FRAMEWORK;
  const [copied, setCopied] = useState(false);
  const [onlyMoments, setOnlyMoments] = useState(false);
  const [flash, setFlash] = useState<string | null>(null);
  /** Only the browser that uploaded the transcript has this, so only it is offered the delete. */
  const [deleteToken] = useState(() => deleteTokenOf(call.id));
  const [removing, setRemoving] = useState<"no" | "asking" | "deleting" | "done">("no");
  const [removeError, setRemoveError] = useState<string | null>(null);

  const remove = async () => {
    if (!deleteToken) return;
    setRemoving("deleting");
    setRemoveError(null);
    try {
      const res = await fetch(`/api/calls/${call.id}`, { method: "DELETE", headers: { "X-Delete-Token": deleteToken } });
      // Already gone counts as deleted.
      if (!res.ok && res.status !== 404) throw new Error(((await res.json()) as ApiError).error);
      forgetDeleteToken(call.id);
      setRemoving("done");
    } catch (err) {
      setRemoveError(err instanceof Error && err.message ? err.message : "We couldn't delete it. Try again.");
      setRemoving("asking");
    }
  };

  const byTurn = useMemo(() => {
    const map = new Map<string, Found[]>();
    for (const m of call.moments) {
      // A moment can span a speaker's consecutive turns. It's shown on the last one, where it fired.
      const turn = m.turnIds[m.turnIds.length - 1];
      if (turn) map.set(turn, [...(map.get(turn) ?? []), m]);
    }
    return map;
  }, [call.moments]);

  const jump = (at: { momentId?: string; id?: string }) => {
    const moment = call.moments.find((m) => m.id === (at.momentId ?? at.id));
    const turn = moment?.turnIds[moment.turnIds.length - 1];
    if (!turn) return;
    setOnlyMoments(false);
    setFlash(turn);
    requestAnimationFrame(() => {
      document.getElementById(`turn-${turn}`)?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
    setTimeout(() => setFlash(null), 2200);
  };

  const share = async () => {
    await navigator.clipboard.writeText(window.location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  // A pitch is only a problem when it came too early, so a line is red when it cost points.
  const costly = new Set(score.deductions.flatMap((d) => d.evidence.map((e) => e.momentId)));
  const tone = (m: Found) => (costly.has(m.id) ? "bad" : toneOf(m.kind));
  const turns = onlyMoments ? call.turns.filter((t) => byTurn.has(t.id)) : call.turns;

  if (removing === "done") {
    return (
      <section className="notice">
        <h1>Deleted</h1>
        <p>The transcript, its moments and this result are gone from Sparkle. The link no longer opens anything.</p>
        <Link to="/" className="primary">
          Score another {FRAMEWORK.noun}
        </Link>
      </section>
    );
  }

  return (
    <>
      <section className="result-top">
        <div className="result-headline">
          <p className="eyebrow">
            {call.title} · {formatStamp(call.duration)} · {new Date(call.createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
          </p>
          <h1>
            {score.headline}
            <span className="result-line">{score.summary}</span>
          </h1>
          {score.verdict && <p className={`verdict ${score.verdict.yes ? "verdict-yes" : ""}`}>{score.verdict.text}</p>}
          <div className="result-actions">
            <button className="primary" onClick={() => void share()}>
              {copied ? "Link copied" : "Copy link to this result"}
            </button>
            <Link to="/" className="secondary">
              Score another {FRAMEWORK.noun}
            </Link>
          </div>
          {deleteToken && (
            <p className="result-delete">
              {removing === "no" ? (
                <button className="linkish danger" onClick={() => setRemoving("asking")}>
                  Delete this result
                </button>
              ) : (
                <>
                  Delete the transcript and this result for good?{" "}
                  <button className="linkish danger" disabled={removing === "deleting"} onClick={() => void remove()}>
                    {removing === "deleting" ? "Deleting…" : "Yes, delete it"}
                  </button>{" "}
                  <button className="linkish" disabled={removing === "deleting"} onClick={() => setRemoving("no")}>
                    Keep it
                  </button>
                </>
              )}
              {removeError && <span className="error"> {removeError}</span>}
            </p>
          )}
        </div>
        <div className="card result-gauge">
          <Gauge value={score.total} />
          {score.potential > score.total && (
            <p className="potential">
              Could have been <strong>{score.potential}</strong> with the changes below
            </p>
          )}
        </div>
      </section>

      <section className="block">
        <h2>Where your {score.total} comes from</h2>
        <p className="section-lede">{copy.breakdownLede}</p>
        <div className="breakdown">
          {score.parts.map((l) => (
            <div className="card breakdown-card" key={l.key}>
              <div className="breakdown-head">
                <span className="letter-badge" style={{ background: l.color }}>
                  {l.badge}
                </span>
                <h3>{l.name}</h3>
                <span className="breakdown-score">
                  {l.score}
                  <span>/{l.max}</span>
                </span>
              </div>
              <span className="bar-track">
                <span className="bar-fill" style={{ width: `${(l.score / l.max) * 100}%`, background: l.color }} />
              </span>
              {l.evidence.map((e) => (
                <EvidenceLine key={e.momentId} evidence={e} onJump={jump} />
              ))}
              {l.note && <p className="breakdown-note">{l.note}</p>}
            </div>
          ))}
        </div>
        {score.deductions.length > 0 && (
          <div className="card deductions">
            <div className="breakdown-head">
              <h3>{copy.deductionsTitle}</h3>
              <span className="breakdown-score minus">−{score.lost}</span>
            </div>
            {score.deductions.map((d) => (
              <div className="deduction" key={d.key}>
                <div className="deduction-head">
                  <span>{d.label}</span>
                  <span className="minus">−{d.points}</span>
                </div>
                {d.evidence.map((e) => (
                  <EvidenceLine key={e.momentId} evidence={e} onJump={jump} />
                ))}
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="block">
        <div className="ssc-title">
          <h2>Start / Stop / Continue</h2>
          {score.potential > score.total && (
            <span className="ssc-range">
              {score.total} now <span aria-hidden="true">→</span> <strong>{score.potential}</strong> possible
            </span>
          )}
        </div>
        <div className="ssc">
          <AdviceColumn kind="start" title="Start" items={score.start} empty={copy.startEmpty} onJump={jump} call={call} />
          <AdviceColumn kind="stop" title="Stop" items={score.stop} empty={copy.stopEmpty} onJump={jump} call={call} />
          <AdviceColumn kind="keep" title="Continue" items={score.keep} empty={copy.keepEmpty} onJump={jump} call={call} />
        </div>
      </section>

      <section className="block">
        <div className="ssc-title">
          <h2>The {FRAMEWORK.noun}, moment by moment</h2>
          <label className="toggle">
            <input type="checkbox" checked={onlyMoments} onChange={(e) => setOnlyMoments(e.target.checked)} /> Only lines with a moment
          </label>
        </div>
        <p className="section-lede">
          Sparkle found {call.moments.length} {call.moments.length === 1 ? "moment" : "moments"} in {call.turns.length} turns. {copy.transcriptLegend}
        </p>
        <div className="card transcript">
          {turns.map((t) => {
            const found = byTurn.get(t.id) ?? [];
            const lineTone = found[0] ? tone(found[0]) : null;
            return (
              <div key={t.id} id={`turn-${t.id}`} className={`turn ${lineTone ? `turn-${lineTone}` : ""} ${flash === t.id ? "turn-flash" : ""}`}>
                <span className="stamp">{formatStamp(t.start)}</span>
                <div className="turn-body">
                  <div className="turn-who">
                    <strong>{t.name}</strong>
                    <span className="turn-role">{FRAMEWORK.roles[t.role]}</span>
                    {found.map((m) => (
                      <span key={m.id} className={`chip tone-${tone(m)}`}>
                        {labelOf(m.kind)}
                      </span>
                    ))}
                  </div>
                  <p>{t.text}</p>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      <section className="block built">
        <div className="card built-card">
          <div>
            <h2>
              <Spark /> This page is {FRAMEWORK.moments.length} plain-English moments on Sparkle
            </h2>
            <p>{copy.built}</p>
          </div>
          <PoweredBy />
        </div>
      </section>
    </>
  );
}

function EvidenceLine({ evidence, onJump }: { evidence: Evidence; onJump: (e: Evidence) => void }) {
  return (
    <div className="evidence">
      <button className="stamp" onClick={() => onJump(evidence)}>
        {formatStamp(evidence.at)}
      </button>
      <blockquote>
        “{evidence.text}” <cite>{evidence.speaker}</cite>
      </blockquote>
      {evidence.points !== 0 && (
        <span className={`points ${evidence.points < 0 ? "minus" : "plus"}`}>
          {evidence.points < 0 ? "−" : "+"}
          {Math.abs(evidence.points)}
        </span>
      )}
    </div>
  );
}

function AdviceColumn({
  kind,
  title,
  items,
  empty,
  onJump,
  call,
}: {
  kind: "start" | "stop" | "keep";
  title: string;
  items: Advice[];
  empty: string;
  onJump: (at: { id: string }) => void;
  call: CallView;
}) {
  const find = (a: Advice) => call.moments.find((m) => a.quote && m.at === a.quote.at && m.text === a.quote.text);
  return (
    <div className={`card ssc-col ssc-${kind}`}>
      <h3>{title}</h3>
      {items.length === 0 && <p className="ssc-empty">{empty}</p>}
      {items.map((a) => {
        const moment = find(a);
        return (
          <div className="advice" key={a.title}>
            <div className="advice-head">
              <strong>{a.title}</strong>
              {a.points !== 0 && (
                <span className={`points ${a.points < 0 ? "minus" : "plus"}`}>
                  {a.points < 0 ? "−" : "+"}
                  {Math.abs(a.points)}
                </span>
              )}
            </div>
            <p>{a.detail}</p>
            {a.quote && (
              <div className="advice-quote">
                {moment ? (
                  <button className="stamp" onClick={() => onJump(moment)}>
                    {formatStamp(a.quote.at)}
                  </button>
                ) : (
                  <span className="stamp">{formatStamp(a.quote.at)}</span>
                )}
                <span>
                  “{a.quote.text.length > 150 ? `${a.quote.text.slice(0, 147)}…` : a.quote.text}”
                </span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
