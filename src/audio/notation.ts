export interface Note {
  beat: number;
  length: number;
  midi: number;
}

export interface ChordSpan {
  beat: number;
  length: number;
  root: number;
  bass: number;
  tones: readonly number[];
}

const LETTERS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

const QUALITIES: Record<string, readonly number[]> = {
  "": [0, 4, 7],
  m: [0, 3, 7],
  "7": [0, 4, 7, 10],
  m7: [0, 3, 7, 10],
  dim: [0, 3, 6],
};

const EPSILON = 1e-9;

function semitone(name: string): number {
  const base = LETTERS[name.charAt(0)];
  if (base === undefined) throw new Error(`bad pitch name "${name}"`);
  return base + (name.charAt(1) === "#" ? 1 : name.charAt(1) === "b" ? -1 : 0);
}

function pitchClass(name: string): number {
  return (semitone(name) + 12) % 12;
}

function splitBars(text: string): string[][] {
  return text
    .split("|")
    .map((bar) => bar.trim())
    .filter((bar) => bar.length > 0)
    .map((bar) => bar.split(/\s+/));
}

export function parseMelody(text: string, beatsPerBar: number): { notes: Note[]; bars: number } {
  const notes: Note[] = [];
  const bars = splitBars(text);
  let beat = 0;
  bars.forEach((tokens, index) => {
    const start = beat;
    for (const token of tokens) {
      const match = /^(?:R|([A-G][#b]?)(-?\d))(?::(\d*\.?\d+))?$/.exec(token);
      if (!match) throw new Error(`bar ${index + 1}: bad note "${token}"`);
      const length = match[3] === undefined ? 1 : Number(match[3]);
      if (match[1] !== undefined && match[2] !== undefined) {
        notes.push({ beat, length, midi: 12 * (Number(match[2]) + 1) + semitone(match[1]) });
      }
      beat += length;
    }
    if (Math.abs(beat - start - beatsPerBar) > EPSILON) {
      throw new Error(`bar ${index + 1} has ${beat - start} beats, expected ${beatsPerBar}`);
    }
  });
  return { notes, bars: bars.length };
}

function slotLengths(symbols: readonly string[], beatsPerBar: number, bar: number): number[] {
  const given = symbols.map((symbol) => /:(\d*\.?\d+)$/.exec(symbol)?.[1]);
  const fixed = given.reduce((sum, length) => sum + Number(length ?? 0), 0);
  const open = given.filter((length) => length === undefined).length;
  const share = open > 0 ? (beatsPerBar - fixed) / open : 0;
  const lengths = given.map((length) => (length === undefined ? share : Number(length)));
  if (share < 0 || Math.abs(lengths.reduce((sum, length) => sum + length, 0) - beatsPerBar) > EPSILON) {
    throw new Error(`bar ${bar}: chord lengths do not fill ${beatsPerBar} beats`);
  }
  return lengths;
}

export function parseChords(text: string, beatsPerBar: number, expectedBars: number): ChordSpan[] {
  const spans: ChordSpan[] = [];
  const bars = splitBars(text);
  if (bars.length !== expectedBars) throw new Error(`chords cover ${bars.length} bars, melody has ${expectedBars}`);
  bars.forEach((symbols, index) => {
    const lengths = slotLengths(symbols, beatsPerBar, index + 1);
    let beat = index * beatsPerBar;
    symbols.forEach((token, slot) => {
      const match = /^([A-G][#b]?)(m7|m|7|dim)?(?:\/([A-G][#b]?))?(?::\d*\.?\d+)?$/.exec(token);
      if (!match?.[1]) throw new Error(`bar ${index + 1}: bad chord "${token}"`);
      const root = pitchClass(match[1]);
      const length = lengths[slot];
      spans.push({
        beat,
        length,
        root,
        bass: match[3] === undefined ? root : pitchClass(match[3]),
        tones: QUALITIES[match[2] ?? ""].map((interval) => (root + interval) % 12),
      });
      beat += length;
    });
  });
  return spans;
}
