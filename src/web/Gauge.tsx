import { bandOf } from "../shared/framework.ts";
import { FRAMEWORK } from "../shared/site.ts";

interface Props {
  /** 0 to 100, or null for a dial with nothing on it yet. */
  value: number | null;
  /** Show the number and the band under the dial. */
  caption?: boolean;
  size?: "small" | "large";
}

// A half circle from (20,110) over the top to (200,110): red on the left for a low score, green on
// the right for a high one.
const ARC = "M 20 110 A 90 90 0 0 1 200 110";

export function Gauge({ value, caption = true, size = "large" }: Props) {
  const shown = value === null ? 0 : Math.max(0, Math.min(100, value));
  const angle = -90 + (shown / 100) * 180;
  const { bands, dial, scoreName } = FRAMEWORK;
  const band = value === null ? null : bandOf(bands, shown);
  return (
    <figure className={`gauge gauge-${size} ${value === null ? "gauge-idle" : ""}`} aria-label={value === null ? scoreName : `${scoreName} ${shown} out of 100`}>
      <svg viewBox="0 0 220 128" role="img">
        <defs>
          <linearGradient id="gauge-arc" x1="0" x2="1" y1="0" y2="0">
            <stop offset="0" stopColor="var(--red)" />
            <stop offset="0.33" stopColor="var(--orange)" />
            <stop offset="0.6" stopColor="var(--yellow)" />
            <stop offset="1" stopColor="var(--green)" />
          </linearGradient>
        </defs>
        <path d={ARC} className="gauge-track" />
        <path d={ARC} className="gauge-arc" stroke="url(#gauge-arc)" />
        <g className="gauge-needle" style={{ transform: `rotate(${angle}deg)` }}>
          <path d="M 110 110 L 107 108 L 110 36 L 113 108 Z" />
        </g>
        <circle cx="110" cy="110" r="7" className="gauge-hub" />
      </svg>
      <div className="gauge-ends">
        <span>{dial.low}</span>
        <span>{dial.high}</span>
      </div>
      {caption && (
        <figcaption>
          <div className="gauge-number">
            {value === null ? "–" : shown}
            <span> / 100</span>
          </div>
          {band && <div className={`gauge-band band-${band}`}>{bands[band].label}</div>}
        </figcaption>
      )}
    </figure>
  );
}
