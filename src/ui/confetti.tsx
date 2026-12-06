import { useMemo } from "preact/hooks";
import { reducedMotion } from "../prefs.ts";

const INKS = ["#e4572e", "#2a9d8f", "#f3a712", "#4a6fc0", "#f49cbb", "#3aa16a", "#f6eedf"];

export function Confetti() {
  const pieces = useMemo(
    () =>
      Array.from({ length: 46 }, (_, i) => ({
        left: Math.random() * 100,
        delay: Math.random() * 0.5,
        duration: 2.2 + Math.random() * 1.6,
        drift: (Math.random() - 0.5) * 160,
        spin: (Math.random() < 0.5 ? -1 : 1) * (360 + Math.random() * 540),
        width: 6 + Math.random() * 6,
        color: INKS[i % INKS.length],
      })),
    [],
  );
  if (reducedMotion.value) return null;
  return (
    <div class="confetti" aria-hidden="true">
      {pieces.map((p, i) => (
        <span
          key={i}
          style={{
            left: `${p.left}%`,
            width: `${p.width}px`,
            background: p.color,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.duration}s`,
            "--drift": `${p.drift}px`,
            "--spin": `${p.spin}deg`,
          }}
        />
      ))}
    </div>
  );
}
