import { smoothstep } from "./motion.ts";

export type Random = () => number;

export function createRandom(seed: number): Random {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash3(a: number, b: number, c: number): number {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul((b | 0) + 0x632be5ab, 0x165667b1) ^ Math.imul((c | 0) + 0x5bd1e995, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function tileableNoise(size: number, cellCount: number, random: Random): Float32Array {
  const cells = Math.max(1, Math.round(cellCount));
  const grid = new Float32Array(cells * cells);
  for (let i = 0; i < grid.length; i += 1) grid[i] = random();
  const out = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const gy = (y / size) * cells;
    const y0 = Math.floor(gy);
    const ty = smoothstep(0, 1, gy - y0);
    const row0 = (y0 % cells) * cells;
    const row1 = ((y0 + 1) % cells) * cells;
    for (let x = 0; x < size; x += 1) {
      const gx = (x / size) * cells;
      const x0 = Math.floor(gx);
      const tx = smoothstep(0, 1, gx - x0);
      const c0 = x0 % cells;
      const c1 = (x0 + 1) % cells;
      const top = grid[row0 + c0] + (grid[row0 + c1] - grid[row0 + c0]) * tx;
      const bottom = grid[row1 + c0] + (grid[row1 + c1] - grid[row1 + c0]) * tx;
      out[y * size + x] = top + (bottom - top) * ty;
    }
  }
  return out;
}

export function fractalNoise(size: number, baseCells: number, octaves: number, random: Random): Float32Array {
  const out = new Float32Array(size * size);
  let amplitude = 1;
  let total = 0;
  for (let o = 0; o < octaves; o += 1) {
    const layer = tileableNoise(size, baseCells << o, random);
    for (let i = 0; i < out.length; i += 1) out[i] += layer[i] * amplitude;
    total += amplitude;
    amplitude *= 0.5;
  }
  for (let i = 0; i < out.length; i += 1) out[i] /= total;
  return out;
}

export function hexBytes(hex: string): [number, number, number] {
  const value = Number.parseInt(hex.replace("#", ""), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function solidCanvas(color: string): HTMLCanvasElement {
  const canvas = createCanvas(1);
  const ctx = context2d(canvas);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 1, 1);
  return canvas;
}

export function createCanvas(width: number, height = width): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

export function context2d(canvas: HTMLCanvasElement, willReadFrequently = false): CanvasRenderingContext2D {
  const ctx = canvas.getContext("2d", { willReadFrequently });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  return ctx;
}
