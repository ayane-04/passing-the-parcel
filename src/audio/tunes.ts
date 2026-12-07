import { TUNE_IDS, type TuneId } from "../../shared/protocol.ts";
import { accompany, type Feel, type VoiceName } from "./arrange.ts";
import { parseChords, parseMelody } from "./notation.ts";
import type { TuneInfo } from "./types.ts";

export interface TuneSpec {
  title: string;
  credit: string;
  bpm: number;
  beatsPerBar: 3 | 4;
  feel: Feel;
  level: number;
  melody: string;
  chords: string;
}

export interface TuneEvent {
  time: number;
  voice: VoiceName;
  midi: number;
  velocity: number;
}

export interface Tune extends TuneInfo {
  bpm: number;
  credit: string;
  events: readonly TuneEvent[];
}

export const SPECS: Record<TuneId, TuneSpec> = {
  jingle: {
    title: "Jingle Bells",
    credit:
      "James Lord Pierpont, 1857. Refrain after Wikimedia Commons File:Jingle Bells refrain vector.svg (public domain); verse as in the ABC transcriptions at trillian.mit.edu/~jc/music/abc/.",
    bpm: 128,
    beatsPerBar: 4,
    feel: "sleigh",
    level: 0.91,
    melody: `
      B5:.5 B5:.5 B5 B5:.5 B5:.5 B5 | B5:.5 D6:.5 G5:.75 A5:.25 B5 R | C6:.5 C6:.5 C6:.75 C6:.25 C6:.5 B5:.5 B5:.5 B5:.25 B5:.25 | B5:.5 A5:.5 A5:.5 B5:.5 A5 D6 |
      B5:.5 B5:.5 B5 B5:.5 B5:.5 B5 | B5:.5 D6:.5 G5:.75 A5:.25 B5 R | C6:.5 C6:.5 C6:.75 C6:.25 C6:.5 B5:.5 B5:.5 B5:.25 B5:.25 | D6:.5 D6:.5 C6:.5 A5:.5 G5:1.5 R:.5 |
      D5:.5 B5:.5 A5:.5 G5:.5 D5:1.5 D5:.25 D5:.25 | D5:.5 B5:.5 A5:.5 G5:.5 E5:2 | E5:.5 C6:.5 B5:.5 A5:.5 F#5:2 | D6:.5 D6:.5 C6:.5 A5:.5 B5:2 |
      D5:.5 B5:.5 A5:.5 G5:.5 D5:2 | D5:.5 B5:.5 A5:.5 G5:.5 E5:1.5 E5:.5 | E5:.5 C6:.5 B5:.5 A5:.5 D6:.5 D6:.5 D6:.5 D6:.5 | E6:.5 D6:.5 C6:.5 A5:.5 G5:1.5 R:.5
    `,
    chords: `
      G | G | C G | A7 D7 | G | G | C G | D7 G |
      G | G C | Am D7 | D7 G | G | G C | Am G | D7 G
    `,
  },
  deck: {
    title: "Deck the Halls",
    credit:
      "Welsh air Nos Galan, first printed 1794; English words by Thomas Oliphant, 1862. Notes from Father Finn's Carol Book, 1917 (archive.org/details/fatherfinnscarol00finn).",
    bpm: 128,
    beatsPerBar: 4,
    feel: "bounce",
    level: 1.07,
    melody: `
      D6:1.5 C6:.5 B5 A5 | G5 A5 B5 G5 | A5:.5 B5:.5 C6:.5 A5:.5 B5:1.5 A5:.5 | G5 F#5 G5:2 |
      D6:1.5 C6:.5 B5 A5 | G5 A5 B5 G5 | A5:.5 B5:.5 C6:.5 A5:.5 B5:1.5 A5:.5 | G5 F#5 G5:2 |
      A5:1.5 B5:.5 C6 A5 | B5:1.5 C6:.5 D6 A5 | B5:.5 C#6:.5 D6 E6:.5 F#6:.5 G6 | F#6 E6 D6:2 |
      D6:1.5 C6:.5 B5 A5 | G5 A5 B5 G5 | E6:.5 E6:.5 E6:.5 E6:.5 D6:1.5 C6:.5 | B5 A5 G5:2
    `,
    chords: `
      G D | G | D7 G | D7 G | G D | G | D7 G | D7 G |
      D7 | G D | G Em | A7 D | G D | G | C G | D7 G
    `,
  },
  wish: {
    title: "We Wish You a Merry Christmas",
    credit:
      "English West Country carol, first printed in Arthur Warrell's 1935 arrangement. Notes after Thornton Rose's ABC transcription (2001), trillian.mit.edu/~jc/music/abc/mirror/mindspring.com/~thornton.rose/.",
    bpm: 120,
    beatsPerBar: 3,
    feel: "waltz",
    level: 1.05,
    melody: `
      G5 G5:.5 A5:.5 G5:.5 F#5:.5 | E5 E5 E5 | A5 A5:.5 B5:.5 A5:.5 G5:.5 | F#5 D5 D5 |
      B5 B5:.5 C6:.5 B5:.5 A5:.5 | G5 E5 D5:.5 D5:.5 | E5 A5 F#5 | G5:2 D5 |
      G5 G5 G5 | F#5:2 F#5 | G5 F#5 E5 | D5:2 A5 |
      B5 A5 G5 | D6 D5 D5:.5 D5:.5 | E5 A5 F#5 | G5:2 D5
    `,
    chords: `
      G | C | A7 | D | Em | Em | C:2 D7 | G |
      G | D | C | D | G | G | C:2 D7 | G
    `,
  },
  auld: {
    title: "Auld Lang Syne",
    credit:
      "Scots air printed by George Thomson, 1799, with words by Robert Burns. Notes after the English Wikipedia score (en.wikipedia.org/w/index.php?title=Auld_Lang_Syne&oldid=1389148461).",
    bpm: 120,
    beatsPerBar: 4,
    feel: "roll",
    level: 1.16,
    melody: `
      F5:1.5 F5:.5 F5 A5 | G5:1.5 F5:.5 G5 A5 | F5:1.5 F5:.5 A5 C6 | D6:3 D6 |
      C6:1.5 A5:.5 A5 F5 | G5:1.5 F5:.5 G5 A5 | F5:1.5 D5:.5 D5 C5 | F5:3 D6 |
      C6:1.5 A5:.5 A5 F5 | G5:1.5 F5:.5 G5 D6 | C6:1.5 A5:.5 A5 C6 | D6:3 D6 |
      C6:1.5 A5:.5 A5 F5 | G5:1.5 F5:.5 G5 A5 | F5:1.5 D5:.5 D5 C5 | F5:3 C5
    `,
    chords: `
      F Dm | Gm C7 | F | Bb | F Dm | Gm C7 | Dm C7 | F |
      F Dm | Gm C7 | F F7 | Bb | F Dm | Gm C7 | Dm C7 | F
    `,
  },
};

function accent(beat: number, beatsPerBar: number): number {
  const inBar = beat % beatsPerBar;
  if (inBar % 1 !== 0) return 0.72;
  if (inBar === 0) return 1;
  return beatsPerBar === 4 && inBar === 2 ? 0.9 : 0.82;
}

function compile(id: TuneId, spec: TuneSpec): Tune {
  const { notes, bars } = parseMelody(spec.melody, spec.beatsPerBar);
  const chords = parseChords(spec.chords, spec.beatsPerBar, bars);
  const beatSeconds = 60 / spec.bpm;
  const events: TuneEvent[] = notes.map((note) => ({
    time: note.beat * beatSeconds,
    voice: "lead",
    midi: note.midi,
    velocity: accent(note.beat, spec.beatsPerBar) * spec.level,
  }));
  for (const hit of accompany(spec.feel, chords, bars)) {
    events.push({ time: hit.beat * beatSeconds, voice: hit.voice, midi: hit.midi, velocity: hit.velocity * spec.level });
  }
  events.sort((a, b) => a.time - b.time);
  return {
    id,
    title: spec.title,
    credit: spec.credit,
    duration: bars * spec.beatsPerBar * beatSeconds,
    bpm: spec.bpm,
    events,
  };
}

export const TUNES: readonly Tune[] = TUNE_IDS.map((id) => compile(id, SPECS[id]));

export function tuneById(id: TuneId): Tune {
  const tune = TUNES.find((candidate) => candidate.id === id);
  if (!tune) throw new Error(`unknown tune ${id}`);
  return tune;
}
