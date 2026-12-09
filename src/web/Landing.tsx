import { useEffect, useMemo, useRef, useState, type DragEvent } from "react";
import type { ApiError, CreateCallRequest, CreatedCall, SiteConfig } from "../shared/api.ts";
import { SPARKLE_URL } from "../shared/framework.ts";
import { FRAMEWORK, defOf } from "../shared/site.ts";
import { TranscriptError, formatStamp, guessSeller, parseTranscript, type ParsedTranscript } from "../shared/transcript.ts";
import { navigate } from "./App.tsx";
import { BotCheck } from "./BotCheck.tsx";
import { Gauge } from "./Gauge.tsx";
import { RichText, Spark } from "./chrome.tsx";
import { rememberDeleteToken } from "./mine.ts";
import { SAMPLES } from "./samples.ts";

/** The notetakers whose transcript exports the parser has been written against. */
const SOURCES = ["Zoom", "Granola", "Fathom", "Microsoft Teams", "Google Meet", "Otter"];

export function Landing() {
  const { copy } = FRAMEWORK;
  const example = defOf(copy.example) ?? FRAMEWORK.moments[0]!;
  const [text, setText] = useState("");
  const [title, setTitle] = useState("");
  const [self, setSelf] = useState<string | null>(null);
  const [pasting, setPasting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  /** Whether the site has a bot check, which isn't known until the Worker says. */
  const [config, setConfig] = useState<SiteConfig | null>(null);
  const [botToken, setBotToken] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    fetch("/api/config")
      .then((res) => res.json() as Promise<SiteConfig>)
      .then(setConfig, () => setConfig({ turnstileSiteKey: null }));
  }, []);
  const siteKey = config?.turnstileSiteKey ?? null;

  const parsed = useMemo<{ transcript?: ParsedTranscript; error?: string }>(() => {
    if (!text.trim()) return {};
    try {
      return { transcript: parseTranscript(text) };
    } catch (err) {
      return { error: err instanceof TranscriptError ? err.message : "We couldn't read that transcript." };
    }
  }, [text]);
  const transcript = parsed.transcript;

  const load = (next: string, name = "", who: string | null = null) => {
    setText(next);
    setTitle(name);
    setError(null);
    setPasting(false);
    let guess = who;
    if (!guess) {
      try {
        guess = guessSeller(parseTranscript(next).speakers);
      } catch {
        guess = null;
      }
    }
    setSelf(guess);
  };

  const readFile = async (file: File | undefined) => {
    if (!file) return;
    if (/\.(docx?|pdf)$/i.test(file.name)) {
      setError("Word and PDF files aren't supported yet. Open the transcript, copy the text and paste it here.");
      return;
    }
    load(await file.text(), file.name.replace(/\.[^.]+$/, ""));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    void readFile(e.dataTransfer.files[0]);
  };

  const submit = async () => {
    if (!transcript || !self) return;
    setSending(true);
    setError(null);
    try {
      const body: CreateCallRequest = { transcript: text, self, title: title || undefined, turnstileToken: botToken ?? undefined };
      const res = await fetch("/api/calls", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = (await res.json()) as CreatedCall | ApiError;
      if (!res.ok || "error" in data) throw new Error("error" in data ? data.error : "Something went wrong. Try again.");
      rememberDeleteToken(data.id, data.deleteToken);
      navigate(`/c/${data.id}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Something went wrong. Try again.");
      setSending(false);
      // The token went with the upload that failed. Ask for another.
      setBotToken(null);
      setAttempt((n) => n + 1);
    }
  };

  const totalWords = transcript?.speakers.reduce((sum, s) => sum + s.words, 0) ?? 0;

  return (
    <>
      <section className="hero">
        <h1>
          {copy.headline.before}
          <span className="pull-word">{copy.headline.mark}</span>
          {copy.headline.after}
        </h1>
        <p className="lede">{copy.lede}</p>

        <div className="hero-grid">
          <div className="card intake">
            {!transcript ? (
              <>
                {pasting ? (
                  <textarea
                    className="paste"
                    autoFocus
                    placeholder={"Dana: Thanks for making time today.\nPriya: Of course. What did you want to cover?"}
                    onChange={(e) => e.target.value.trim().length > 40 && load(e.target.value)}
                    onPaste={(e) => {
                      e.preventDefault();
                      load(e.clipboardData.getData("text"));
                    }}
                  />
                ) : (
                  <div
                    className={`drop ${dragging ? "drop-over" : ""}`}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragging(true);
                    }}
                    onDragLeave={() => setDragging(false)}
                    onDrop={onDrop}
                    onClick={() => fileInput.current?.click()}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && fileInput.current?.click()}
                  >
                    <DocIcon />
                    <strong>Drop your transcript here</strong>
                    <span>or click to choose a file · TXT, VTT, SRT, Markdown</span>
                    <input ref={fileInput} type="file" accept=".txt,.vtt,.srt,.md,.json,text/*" hidden onChange={(e) => void readFile(e.target.files?.[0])} />
                  </div>
                )}
                <div className="intake-alt">
                  <button className="linkish" onClick={() => setPasting(!pasting)}>
                    {pasting ? "Upload a file instead" : "Paste the text instead"}
                  </button>
                  {SAMPLES.length > 0 && (
                    <span className="intake-samples">
                      No transcript handy? Try{" "}
                      {SAMPLES.map((s, i) => (
                        <span key={s.label}>
                          {i > 0 && " or "}
                          <button className="linkish" onClick={() => load(s.text, s.title, s.self)}>
                            {s.label}
                          </button>
                        </span>
                      ))}
                      .
                    </span>
                  )}
                </div>
                {(parsed.error || error) && <p className="error">{error ?? parsed.error}</p>}
              </>
            ) : (
              <>
                <div className="loaded">
                  <DocIcon />
                  <div>
                    <strong>{title || "Your transcript"}</strong>
                    <span>
                      {transcript.turns.length} turns · about {formatStamp(transcript.duration)}
                      {transcript.timed ? "" : " (estimated)"}
                    </span>
                  </div>
                  <button className="linkish" onClick={() => load("")}>
                    Change
                  </button>
                </div>
                <fieldset className="who">
                  <legend>{FRAMEWORK.roles.ask}</legend>
                  <div className="who-options">
                    {transcript.speakers.map((s) => (
                      <label key={s.key} className={`who-option ${self === s.key ? "who-on" : ""}`}>
                        <input type="radio" name="self" checked={self === s.key} onChange={() => setSelf(s.key)} />
                        <span className="who-name">{s.name}</span>
                        <span className="who-share">{Math.round((s.words / Math.max(totalWords, 1)) * 100)}% of the talking</span>
                      </label>
                    ))}
                  </div>
                </fieldset>
                {siteKey && <BotCheck siteKey={siteKey} onToken={setBotToken} attempt={attempt} />}
                <button className="primary" disabled={!self || sending || !config || (!!siteKey && !botToken)} onClick={() => void submit()}>
                  {sending ? "Sending it to Sparkle…" : siteKey && !botToken ? "Checking you're not a bot…" : `Score my ${FRAMEWORK.noun}`}
                </button>
                {error && <p className="error">{error}</p>}
              </>
            )}
          </div>

          <div className="hero-gauge">
            <Gauge value={null} caption={false} />
            <div className="hero-gauge-label">{FRAMEWORK.scoreName} · 0 to 100</div>
          </div>
        </div>

        <div className="sources">
          <span>Works with transcripts from</span>
          <ul>
            {SOURCES.map((name) => (
              <li key={name}>{name}</li>
            ))}
          </ul>
          <p>{copy.sourcesNote}</p>
        </div>
      </section>

      <section className="explain">
        <h2>{copy.aboutTitle}</h2>
        <p className="section-lede">
          <RichText text={copy.about} />
        </p>
        <div className="letters" style={{ gridTemplateColumns: `repeat(${Math.min(FRAMEWORK.parts.length, 5)}, minmax(0, 1fr))` }}>
          {FRAMEWORK.parts.map((part) => (
            <div className="card letter-card" key={part.key}>
              <span className="letter-badge" style={{ background: part.color }}>
                {part.badge}
              </span>
              <h3>{part.name}</h3>
              <p>{part.question}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="explain">
        <h2>How it works</h2>
        <div className="how">
          <div className="how-steps">
            <ol>
              {copy.steps.map((step) => (
                <li key={step.title}>
                  <strong>{step.title}</strong> {step.text}
                </li>
              ))}
            </ol>
            <a className="powered powered-large" href={SPARKLE_URL} target="_blank" rel="noreferrer">
              <Spark />
              <span>
                Built on <strong>Sparkle</strong>, the API for moments in conversations
              </span>
            </a>
          </div>
          <div className="card definition">
            <div className="definition-head">
              <span className={`chip tone-${example.tone}`}>{example.label}</span>
              <span>one of the {FRAMEWORK.moments.length} moments, as Sparkle is told to find it</span>
            </div>
            <dl>
              <dt>when</dt>
              <dd>{example.when.replace(/ Speakers are labelled.*$/, "")}</dd>
              <dt>not when</dt>
              <dd>{example.not_when}</dd>
              <dt>fires on</dt>
              <dd>“{example.examples.fire[0]}”</dd>
              <dt>skips</dt>
              <dd>“{example.examples.skip[0]}”</dd>
            </dl>
          </div>
        </div>
      </section>
    </>
  );
}

function DocIcon() {
  return (
    <svg className="doc-icon" viewBox="0 0 24 24" aria-hidden="true">
      <path d="M6 2.75h8.2L19.25 7.8v12.45a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V3.75a1 1 0 0 1 1-1z" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <path d="M14 3v5h5M8.5 12.5h7M8.5 16h5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  );
}
