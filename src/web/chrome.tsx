import type { MouseEvent, ReactNode } from "react";
import { SPARKLE_URL, type Rich } from "../shared/framework.ts";
import { FRAMEWORK } from "../shared/site.ts";
import { navigate } from "./App.tsx";

export function Wordmark() {
  const { brand } = FRAMEWORK;
  return (
    <span className="wordmark">
      {brand.lead}
      <span className="wordmark-tail">{brand.tail}</span>
    </span>
  );
}

/** A link inside the app, which changes the page without loading it again. */
export function Link({ to, className, children }: { to: string; className?: string; children: ReactNode }) {
  const go = (e: MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    e.preventDefault();
    navigate(to);
  };
  return (
    <a href={to} className={className} onClick={go}>
      {children}
    </a>
  );
}

/** Text with links in it, from a framework's copy. */
export function RichText({ text }: { text: Rich }) {
  return (
    <>
      {text.map((part, i) =>
        typeof part === "string" ? (
          part
        ) : (
          <a key={i} href={part.url} target="_blank" rel="noreferrer">
            {part.label}
          </a>
        ),
      )}
    </>
  );
}

export function PoweredBy() {
  return (
    <a className="powered" href={SPARKLE_URL} target="_blank" rel="noreferrer">
      <Spark /> Powered by <strong>Sparkle</strong>
    </a>
  );
}

export function Spark() {
  return (
    <svg className="spark" viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 0c.5 4.2 3.8 7.5 8 8-4.2.5-7.5 3.8-8 8-.5-4.2-3.8-7.5-8-8 4.2-.5 7.5-3.8 8-8z" fill="currentColor" />
    </svg>
  );
}

export function Header() {
  return (
    <header className="header">
      <Link to="/" className="header-home">
        <Wordmark />
      </Link>
      <PoweredBy />
    </header>
  );
}

export function Footer() {
  return (
    <footer className="footer">
      <p>
        <RichText text={FRAMEWORK.copy.footer} />
      </p>
      <p>
        Your transcript is sent to{" "}
        <a href={SPARKLE_URL} target="_blank" rel="noreferrer">
          Sparkle
        </a>{" "}
        to be read and is kept for 30 days. Anyone with a result's link can open it. You can delete a result sooner from the browser
        that uploaded it.
        {FRAMEWORK.contact && (
          <>
            {" "}
            To have one removed another way, write to <a href={`mailto:${FRAMEWORK.contact}`}>{FRAMEWORK.contact}</a>.
          </>
        )}
      </p>
    </footer>
  );
}
