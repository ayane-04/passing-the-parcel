export const NIGHT = "#16121c";
export const CLOTH = "#1d3b31";
export const CREAM = "#f6eedf";
export const PAPER_BACK = "#fbf7ef";

export const INK = {
  tomato: "#e4572e",
  marigold: "#f3a712",
  teal: "#2a9d8f",
  pink: "#f49cbb",
  cobalt: "#3a5ba0",
  plum: "#6d2e46",
  green: "#2e8b57",
  navy: "#1f2a44",
} as const;

export const PRIZE_RIBBON = "#9b1631";

export const SEAT_COLORS = [
  "#e4572e",
  "#2a9d8f",
  "#f3a712",
  "#4a6fc0",
  "#f49cbb",
  "#3aa16a",
  "#a88bd8",
  "#6cc3e0",
  "#f28f6b",
  "#f6eedf",
] as const;

export function seatColorIndex(index: number): number {
  const count = SEAT_COLORS.length;
  const n = Number.isFinite(index) ? Math.trunc(index) : 0;
  return ((n % count) + count) % count;
}

export function seatColor(index: number): string {
  return SEAT_COLORS[seatColorIndex(index)];
}
