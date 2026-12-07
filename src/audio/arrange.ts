import type { ChordSpan } from "./notation.ts";

export type VoiceName = "lead" | "pluck" | "bass" | "shaker" | "bells";

export interface Hit {
  beat: number;
  voice: VoiceName;
  midi: number;
  velocity: number;
}

export type Feel = "sleigh" | "bounce" | "roll" | "waltz";

const UNPITCHED = 0;
const BASS_FLOOR = 45;
const PLUCK_FLOOR = 62;
const CHIME = [2, 1, 2, 1];
const ROLL = [0, 1, 2, 1];
const BELL_ACCENTS = [0.62, 0.4, 0.52, 0.4];

function place(pitchClass: number, floor: number): number {
  return floor + ((((pitchClass - floor) % 12) + 12) % 12);
}

function spanAt(spans: readonly ChordSpan[], beat: number): ChordSpan {
  const span = spans.find((s) => beat >= s.beat && beat < s.beat + s.length);
  if (!span) throw new Error(`no chord at beat ${beat}`);
  return span;
}

function pluckHit(spans: readonly ChordSpan[], beat: number, slot: number, velocity: number): Hit {
  const notes = spanAt(spans, beat)
    .tones.map((tone) => place(tone, PLUCK_FLOOR))
    .sort((a, b) => a - b);
  return { beat, voice: "pluck", midi: notes[Math.min(slot, notes.length - 1)], velocity };
}

function bassHit(span: ChordSpan, beat: number, fifth: boolean, velocity: number): Hit {
  const pitchClass = fifth ? span.tones[2] : span.bass;
  return { beat, voice: "bass", midi: place(pitchClass, BASS_FLOOR), velocity };
}

function unpitched(beat: number, voice: VoiceName, velocity: number): Hit {
  return { beat, voice, midi: UNPITCHED, velocity };
}

function fourFour(spans: readonly ChordSpan[], bars: number, feel: Feel): Hit[] {
  const hits: Hit[] = [];
  for (let at = 0; at < bars * 4; at++) {
    const beat = at % 4;
    const span = spanAt(spans, at);
    if (beat === 0 || beat === 2) hits.push(bassHit(span, at, beat === 2 && span.beat !== at, beat === 0 ? 0.95 : 0.8));
    hits.push(unpitched(at + 0.5, "shaker", beat % 2 === 0 ? 0.55 : 0.42));
    if (feel === "bounce") {
      if (beat % 2 === 1) {
        hits.push(pluckHit(spans, at, 1, 0.42));
        hits.push(pluckHit(spans, at + 0.03, 2, 0.36));
      }
    } else {
      hits.push(pluckHit(spans, at + 0.5, (feel === "roll" ? ROLL : CHIME)[beat], 0.42));
    }
    if (feel === "sleigh") hits.push(unpitched(at, "bells", BELL_ACCENTS[beat]));
  }
  return hits;
}

function threeFour(spans: readonly ChordSpan[], bars: number): Hit[] {
  const hits: Hit[] = [];
  for (let at = 0; at < bars * 3; at++) {
    const beat = at % 3;
    const span = spanAt(spans, at);
    if (beat === 0 || span.beat === at) hits.push(bassHit(span, at, false, beat === 0 ? 0.95 : 0.8));
    if (beat > 0) {
      hits.push(pluckHit(spans, at, 1, 0.4));
      hits.push(pluckHit(spans, at + 0.03, 2, 0.34));
    }
    hits.push(unpitched(at + 0.5, "shaker", 0.45));
  }
  return hits;
}

export function accompany(feel: Feel, spans: readonly ChordSpan[], bars: number): Hit[] {
  return feel === "waltz" ? threeFour(spans, bars) : fourFour(spans, bars, feel);
}
