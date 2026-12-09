import { useEffect, useRef } from "react";

// Cloudflare Turnstile: a check that the visitor is a person, which mostly needs nothing from them.
// The page gets a token and sends it with the upload, and the Worker checks it with Cloudflare.

interface Turnstile {
  render(
    box: HTMLElement,
    options: {
      sitekey: string;
      appearance: "interaction-only";
      callback(token: string): void;
      "expired-callback"(): void;
      "error-callback"(): void;
    },
  ): string;
  remove(widget: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
let script: Promise<void> | null = null;

function loadScript(): Promise<void> {
  script ??= new Promise((resolve, reject) => {
    const tag = document.createElement("script");
    tag.src = SCRIPT;
    tag.async = true;
    tag.onload = () => resolve();
    tag.onerror = () => {
      script = null;
      reject(new Error("The bot check didn't load."));
    };
    document.head.append(tag);
  });
  return script;
}

interface Props {
  siteKey: string;
  /** Called with a token when the visitor passes, and with null when it expires or fails. */
  onToken(token: string | null): void;
  /** A token is good for one upload. Change this to get another. */
  attempt: number;
}

export function BotCheck({ siteKey, onToken, attempt }: Props) {
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let widget: string | undefined;
    let gone = false;
    loadScript().then(
      () => {
        if (gone || !box.current || !window.turnstile) return;
        widget = window.turnstile.render(box.current, {
          sitekey: siteKey,
          // Nothing shows unless Cloudflare wants the visitor to click.
          appearance: "interaction-only",
          callback: (token) => onToken(token),
          "expired-callback": () => onToken(null),
          "error-callback": () => onToken(null),
        });
      },
      () => onToken(null),
    );
    return () => {
      gone = true;
      if (widget !== undefined) window.turnstile?.remove(widget);
    };
  }, [siteKey, onToken, attempt]);

  return <div ref={box} className="bot-check" />;
}
