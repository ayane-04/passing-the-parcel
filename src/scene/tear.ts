import { CanvasTexture, NoColorSpace } from "three";
import { smoothstep } from "./motion.ts";
import { context2d, createCanvas, hash3 } from "./noise.ts";
import { boxHitAlongFace, FACE_UNITS } from "./shape.ts";

const STEP = 7;
const MAX_WIDTH = 182;
const RISE = 70;
const HOLD = 560;
const BUDGET = 940;
const GRID = 40;
const MAX_POINTS_PER_MESSAGE = 64;

export const TEAR_DONE = 0.6;

interface Edge {
  lx: number;
  ly: number;
  rx: number;
  ry: number;
}

export interface Stroke {
  active: boolean;
  seed: number;
  length: number;
  x: number;
  y: number;
  next: number;
  edge: Edge | null;
}

export function createStroke(): Stroke {
  return { active: false, seed: 0, length: 0, x: 0, y: 0, next: 0, edge: null };
}

function strokeSeed(x: number, y: number): number {
  return Math.imul(x | 0, 1009) + (y | 0) * 7919 + 17;
}

function wander(seed: number, position: number, channel: number, period: number): number {
  const cell = Math.floor(position / period);
  const t = smoothstep(0, 1, position / period - cell);
  const a = hash3(seed, cell, channel);
  const b = hash3(seed, cell + 1, channel);
  return a + (b - a) * t - 0.5;
}

function halfWidth(seed: number, length: number): number {
  if (length >= BUDGET) return 0;
  const envelope = length < RISE ? 0.45 + 0.55 * smoothstep(0, RISE, length) : length <= HOLD ? 1 : 1 - smoothstep(HOLD, BUDGET, length);
  return (MAX_WIDTH / 2) * envelope * (0.86 + wander(seed, length, 7, 160) * 0.5);
}

function jag(seed: number, index: number, side: number): number {
  const notch = hash3(seed, index, side + 9) > 0.86 ? (hash3(seed, index, side + 11) - 0.5) * 0.5 : 0;
  return (hash3(seed, index, side) - 0.5) * 0.16 + wander(seed, index, side + 2, 4) * 0.42 + wander(seed, index, side + 4, 15) * 0.5 + notch;
}

export class TearSurface {
  readonly texture: CanvasTexture;
  private readonly canvas: HTMLCanvasElement;
  private readonly ctx: CanvasRenderingContext2D;
  private readonly scale: number;
  private readonly inside = new Uint8Array(GRID * GRID);
  private readonly covered = new Uint8Array(GRID * GRID);
  private readonly insideCount: number;
  private coveredCount = 0;
  dirty = false;

  constructor(resolution: number) {
    this.canvas = createCanvas(resolution);
    this.ctx = context2d(this.canvas);
    this.scale = resolution / FACE_UNITS;
    this.texture = new CanvasTexture(this.canvas);
    this.texture.colorSpace = NoColorSpace;
    let count = 0;
    const cell = FACE_UNITS / GRID;
    for (let j = 0; j < GRID; j += 1) {
      for (let i = 0; i < GRID; i += 1) {
        if (boxHitAlongFace((i + 0.5) * cell, (j + 0.5) * cell)) {
          this.inside[j * GRID + i] = 1;
          count += 1;
        }
      }
    }
    this.insideCount = count;
    this.clear();
  }

  get progress(): number {
    return this.insideCount === 0 ? 0 : this.coveredCount / this.insideCount;
  }

  get blank(): boolean {
    return this.coveredCount === 0;
  }

  clear(): void {
    this.ctx.setTransform(1, 0, 0, 1, 0, 0);
    this.ctx.shadowColor = "transparent";
    this.ctx.fillStyle = "#000";
    this.ctx.fillRect(0, 0, this.canvas.width, this.canvas.height);
    this.covered.fill(0);
    this.coveredCount = 0;
    this.dirty = true;
  }

  begin(stroke: Stroke, x: number, y: number): void {
    stroke.active = true;
    stroke.seed = strokeSeed(x, y);
    stroke.length = 0;
    stroke.x = x;
    stroke.y = y;
    stroke.next = 0;
    stroke.edge = null;
    const radius = halfWidth(stroke.seed, 0);
    const points: number[] = [];
    const corners = 11;
    for (let k = 0; k < corners; k += 1) {
      const a = (k / corners) * Math.PI * 2;
      const r = radius * (0.8 + hash3(stroke.seed, k, 31) * 0.45);
      points.push(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    this.fill(points);
    this.stamp(x, y, radius);
  }

  extend(stroke: Stroke, x: number, y: number): void {
    if (!stroke.active) {
      this.begin(stroke, x, y);
      return;
    }
    const dx = x - stroke.x;
    const dy = y - stroke.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return;
    const ux = dx / length;
    const uy = dy / length;
    const nx = -uy;
    const ny = ux;
    const sections: Edge[] = [];
    let tipHalf = 0;
    let tipX = x;
    let tipY = y;
    while (stroke.next * STEP <= stroke.length + length) {
      const at = stroke.next * STEP;
      const half = halfWidth(stroke.seed, at);
      if (half > 0.5) {
        const along = at - stroke.length;
        const cx = stroke.x + ux * along;
        const cy = stroke.y + uy * along;
        const left = half * (1 + jag(stroke.seed, stroke.next, 0));
        const right = half * (1 + jag(stroke.seed, stroke.next, 1));
        sections.push({ lx: cx + nx * left, ly: cy + ny * left, rx: cx - nx * right, ry: cy - ny * right });
        this.stamp(cx, cy, half);
        tipHalf = half;
        tipX = cx;
        tipY = cy;
      }
      stroke.next += 1;
    }
    stroke.length += length;
    stroke.x = x;
    stroke.y = y;
    if (sections.length === 0) return;
    const outline: number[] = [];
    const previous = stroke.edge;
    if (previous) outline.push(previous.lx, previous.ly);
    for (const s of sections) outline.push(s.lx, s.ly);
    const tip = sections[sections.length - 1];
    const tipIndex = stroke.next;
    const capPoints = 5;
    for (let k = 1; k < capPoints; k += 1) {
      const a = Math.PI / 2 - (k / capPoints) * Math.PI;
      const reach = tipHalf * (0.55 + hash3(stroke.seed, tipIndex * 8 + k, 41) * 0.5);
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      outline.push(tipX + (ux * ca + nx * sa) * reach, tipY + (uy * ca + ny * sa) * reach);
    }
    for (let i = sections.length - 1; i >= 0; i -= 1) outline.push(sections[i].rx, sections[i].ry);
    if (previous) outline.push(previous.rx, previous.ry);
    this.fill(outline);
    stroke.edge = tip;
  }

  private fill(points: number[]): void {
    // Safari keeps ctx.filter behind a flag, so the soft edge comes from a blurred shadow cast back onto the canvas.
    const ctx = this.ctx;
    const offset = this.canvas.width * 2;
    ctx.setTransform(this.scale, 0, 0, this.scale, -offset, 0);
    ctx.shadowColor = "#fff";
    ctx.shadowBlur = Math.max(2, this.canvas.width / 220);
    ctx.shadowOffsetX = offset;
    ctx.shadowOffsetY = 0;
    ctx.fillStyle = "#fff";
    ctx.beginPath();
    ctx.moveTo(points[0], points[1]);
    for (let i = 2; i < points.length; i += 2) ctx.lineTo(points[i], points[i + 1]);
    ctx.closePath();
    ctx.fill();
    this.dirty = true;
  }

  private stamp(x: number, y: number, radius: number): void {
    const cell = FACE_UNITS / GRID;
    const reach = radius * 1.08;
    const i0 = Math.max(0, Math.floor((x - reach) / cell));
    const i1 = Math.min(GRID - 1, Math.floor((x + reach) / cell));
    const j0 = Math.max(0, Math.floor((y - reach) / cell));
    const j1 = Math.min(GRID - 1, Math.floor((y + reach) / cell));
    for (let j = j0; j <= j1; j += 1) {
      for (let i = i0; i <= i1; i += 1) {
        const index = j * GRID + i;
        if (this.covered[index] || !this.inside[index]) continue;
        const px = (i + 0.5) * cell - x;
        const py = (j + 0.5) * cell - y;
        if (px * px + py * py <= reach * reach) {
          this.covered[index] = 1;
          this.coveredCount += 1;
        }
      }
    }
  }

  dispose(): void {
    this.texture.dispose();
    this.canvas.width = 0;
    this.canvas.height = 0;
  }
}

function sanitizePoints(pts: readonly number[]): number[] {
  const out: number[] = [];
  const count = Math.floor(pts.length / 2) * 2;
  for (let i = 0; i < count; i += 1) {
    const n = Number(pts[i]);
    out.push(Number.isFinite(n) ? Math.min(FACE_UNITS, Math.max(0, Math.round(n))) : 0);
  }
  return out;
}

export function replayPoints(surface: TearSurface, stroke: Stroke, pts: readonly number[]): void {
  // Wire format: a repeated first point starts a stroke; a first point equal to the previous message's last point continues it.
  const clean = sanitizePoints(pts);
  if (clean.length < 2) return;
  let start = 2;
  if (clean.length >= 4 && clean[0] === clean[2] && clean[1] === clean[3]) {
    surface.begin(stroke, clean[0], clean[1]);
    start = 4;
  } else if (!(stroke.active && clean[0] === stroke.x && clean[1] === stroke.y)) {
    surface.begin(stroke, clean[0], clean[1]);
  }
  for (let i = start; i < clean.length; i += 2) surface.extend(stroke, clean[i], clean[i + 1]);
}

export class TearRecorder {
  private pending: number[] = [];
  private continuing = false;
  private lastX = -1;
  private lastY = -1;

  begin(x: number, y: number): void {
    this.pending = [x, y, x, y];
    this.continuing = false;
    this.lastX = x;
    this.lastY = y;
  }

  add(x: number, y: number): boolean {
    if (x === this.lastX && y === this.lastY) return false;
    this.pending.push(x, y);
    this.lastX = x;
    this.lastY = y;
    return true;
  }

  get full(): boolean {
    return this.pending.length >= (MAX_POINTS_PER_MESSAGE - 2) * 2;
  }

  get hasPoints(): boolean {
    return this.pending.length > (this.continuing ? 2 : 0);
  }

  take(): number[] {
    const pts = this.pending;
    this.continuing = true;
    this.pending = [this.lastX, this.lastY];
    return pts;
  }

  reset(): void {
    this.pending = [];
    this.continuing = false;
    this.lastX = -1;
    this.lastY = -1;
  }
}
