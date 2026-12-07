import { CanvasTexture, Color, NoColorSpace, RepeatWrapping, SRGBColorSpace, type Texture } from "three";
import { PRIZE_PAPER } from "../../shared/protocol.ts";
import { context2d, createCanvas, createRandom, fractalNoise, hexBytes, tileableNoise } from "./noise.ts";
import { CREAM, INK, PRIZE_RIBBON } from "./palette.ts";

export const BARE_BOX = -1;

type Ink = 0 | 1;
type Ctx = CanvasRenderingContext2D;
type Draw = (ctx: Ctx, ink: Ink, size: number) => void;

interface Pattern {
  inks: readonly [string, string];
  ribbon: string;
  draw: Draw;
}

const TAU = Math.PI * 2;

const PATTERNS: readonly Pattern[] = [
  { inks: [INK.marigold, INK.navy], ribbon: INK.tomato, draw: drawStripes },
  { inks: [INK.teal, INK.pink], ribbon: INK.marigold, draw: drawDots },
  { inks: [INK.cobalt, INK.marigold], ribbon: INK.pink, draw: drawStars },
  { inks: [INK.green, INK.marigold], ribbon: INK.tomato, draw: drawGingham },
  { inks: [INK.plum, INK.pink], ribbon: INK.teal, draw: drawScallops },
  { inks: [INK.cobalt, INK.teal], ribbon: INK.plum, draw: drawSnowflakes },
  { inks: [INK.green, INK.tomato], ribbon: INK.marigold, draw: drawHolly },
  { inks: [INK.tomato, INK.pink], ribbon: INK.navy, draw: drawCandy },
];

const PRIZE_BOX: Pattern = { inks: [INK.marigold, INK.tomato], ribbon: INK.tomato, draw: drawConfetti };

export function paperKey(index: number): number {
  if (index === PRIZE_PAPER || index === BARE_BOX) return index;
  const n = Number.isFinite(index) ? Math.trunc(index) : 0;
  return ((n % PATTERNS.length) + PATTERNS.length) % PATTERNS.length;
}

export interface Paper {
  readonly key: number;
  readonly texture: Texture;
  readonly foil: boolean;
  readonly ribbon: Color | null;
}

export interface PaperLibrary {
  paper(index: number): Paper;
  readonly grain: Texture;
  readonly crinkle: Texture;
  readonly satin: Texture;
  dispose(): void;
}

const CACHE_LIMIT = 5;

export function createPaperLibrary(resolution: number, anisotropy: number): PaperLibrary {
  const size = resolution;
  const base = paperBase(size, CREAM, 0x5eed);
  const wear = inkWear(size);
  const layer = createCanvas(size);
  const cache = new Map<number, Paper>();
  let gold: { color: HTMLCanvasElement; normal: HTMLCanvasElement } | null = null;
  let crinkle: Texture | null = null;
  const foil = () => (gold ??= goldFoil(512));

  const configure = (texture: Texture, color: boolean): Texture => {
    texture.wrapS = RepeatWrapping;
    texture.wrapT = RepeatWrapping;
    texture.anisotropy = anisotropy;
    texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
    return texture;
  };

  const grain = configure(new CanvasTexture(paperGrainNormals(256)), false);
  grain.repeat.set(3, 3);
  const satin = configure(new CanvasTexture(satinWeave()), true);

  const build = (key: number): Paper => {
    if (key === PRIZE_PAPER) {
      return { key, texture: configure(new CanvasTexture(foil().color), true), foil: true, ribbon: new Color(PRIZE_RIBBON) };
    }
    const pattern = key === BARE_BOX ? PRIZE_BOX : PATTERNS[key];
    const canvas = createCanvas(size);
    const ctx = context2d(canvas);
    ctx.drawImage(base, 0, 0);
    const shift = Math.max(1, Math.round(size * 0.0035));
    printInk(ctx, layer, wear, pattern, 0, 0, 0, size);
    printInk(ctx, layer, wear, pattern, 1, shift, -shift, size);
    return { key, texture: configure(new CanvasTexture(canvas), true), foil: false, ribbon: key === BARE_BOX ? null : new Color(pattern.ribbon) };
  };

  return {
    grain,
    satin,
    get crinkle() {
      return (crinkle ??= configure(new CanvasTexture(foil().normal), false));
    },
    paper(index) {
      const key = paperKey(index);
      let entry = cache.get(key);
      if (entry) {
        cache.delete(key);
      } else {
        entry = build(key);
      }
      cache.set(key, entry);
      while (cache.size > CACHE_LIMIT) {
        const [oldestKey, oldest] = cache.entries().next().value as [number, Paper];
        cache.delete(oldestKey);
        oldest.texture.dispose();
      }
      return entry;
    },
    dispose() {
      for (const entry of cache.values()) entry.texture.dispose();
      cache.clear();
      grain.dispose();
      crinkle?.dispose();
      satin.dispose();
    },
  };
}

function printInk(target: Ctx, layer: HTMLCanvasElement, wear: HTMLCanvasElement, pattern: Pattern, ink: Ink, dx: number, dy: number, size: number): void {
  const ctx = context2d(layer);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 1;
  ctx.clearRect(0, 0, size, size);
  ctx.fillStyle = pattern.inks[ink];
  ctx.strokeStyle = pattern.inks[ink];
  pattern.draw(ctx, ink, size);
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "destination-out";
  drawWrapped(ctx, wear, ink === 0 ? 0 : Math.round(size * 0.37), ink === 0 ? 0 : Math.round(size * 0.61), size);
  ctx.globalCompositeOperation = "source-over";
  target.globalCompositeOperation = "multiply";
  drawWrapped(target, layer, dx, dy, size);
  target.globalCompositeOperation = "source-over";
}

function drawWrapped(ctx: Ctx, image: HTMLCanvasElement, dx: number, dy: number, size: number): void {
  const xs = dx === 0 ? [0] : [dx, dx - Math.sign(dx) * size];
  const ys = dy === 0 ? [0] : [dy, dy - Math.sign(dy) * size];
  for (const x of xs) for (const y of ys) ctx.drawImage(image, x, y);
}

function paperBase(size: number, color: string, seed: number): HTMLCanvasElement {
  const canvas = createCanvas(size);
  const ctx = context2d(canvas, true);
  const random = createRandom(seed);
  const [r0, g0, b0] = hexBytes(color);
  const mottle = fractalNoise(size, 4, 3, random);
  const tooth = tileableNoise(size, size / 2, random);
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let i = 0; i < size * size; i += 1) {
    const shade = 1 + (mottle[i] - 0.5) * 0.05 + (tooth[i] - 0.5) * 0.035 + (random() - 0.5) * 0.03;
    data[i * 4] = r0 * shade;
    data[i * 4 + 1] = g0 * shade;
    data[i * 4 + 2] = b0 * (shade - 0.004);
    data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  ctx.lineCap = "round";
  const fibres = Math.round((size * size) / 900);
  for (let i = 0; i < fibres; i += 1) {
    const x = random() * size;
    const y = random() * size;
    const length = size * (0.004 + random() * 0.012);
    const angle = random() * TAU;
    const bend = (random() - 0.5) * length;
    const dark = random() < 0.6;
    ctx.strokeStyle = dark ? "rgba(120, 96, 64, 0.10)" : "rgba(255, 255, 250, 0.35)";
    ctx.lineWidth = Math.max(0.6, size / 900);
    forEachWrap(size, x, y, length, (px, py) => {
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.quadraticCurveTo(px + Math.cos(angle) * length * 0.5 - Math.sin(angle) * bend, py + Math.sin(angle) * length * 0.5 + Math.cos(angle) * bend, px + Math.cos(angle) * length, py + Math.sin(angle) * length);
      ctx.stroke();
    });
  }
  return canvas;
}

function inkWear(size: number): HTMLCanvasElement {
  const canvas = createCanvas(size);
  const ctx = context2d(canvas, true);
  const random = createRandom(0x1a2b);
  const density = fractalNoise(size, 6, 3, random);
  const clumps = tileableNoise(size, Math.max(8, Math.round(size / 6)), random);
  const image = ctx.createImageData(size, size);
  const data = image.data;
  for (let i = 0; i < size * size; i += 1) {
    const uneven = Math.max(0, density[i] - 0.42) * 0.42;
    const speck = random() < 0.045 ? 0.35 + random() * 0.65 : 0;
    const starved = clumps[i] > 0.78 ? (clumps[i] - 0.78) * 1.1 : 0;
    data[i * 4 + 3] = Math.min(255, Math.max(uneven, speck, starved) * 255);
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function forEachWrap(size: number, x: number, y: number, reach: number, fn: (x: number, y: number) => void): void {
  const xs = [x];
  if (x - reach < 0) xs.push(x + size);
  if (x + reach > size) xs.push(x - size);
  const ys = [y];
  if (y - reach < 0) ys.push(y + size);
  if (y + reach > size) ys.push(y - size);
  for (const px of xs) for (const py of ys) fn(px, py);
}

function disc(ctx: Ctx, x: number, y: number, r: number): void {
  ctx.beginPath();
  ctx.arc(x, y, r, 0, TAU);
  ctx.fill();
}

function halftone(ctx: Ctx, size: number, coverage: number): CanvasPattern {
  const cell = size / 128;
  const tile = createCanvas(cell);
  const tctx = context2d(tile);
  tctx.fillStyle = ctx.fillStyle;
  disc(tctx, cell / 2, cell / 2, cell * Math.sqrt(coverage / Math.PI));
  const pattern = ctx.createPattern(tile, "repeat");
  if (!pattern) throw new Error("Canvas pattern is unavailable");
  return pattern;
}

function drawStripes(ctx: Ctx, ink: Ink, size: number): void {
  const count = 4;
  const period = size / count;
  const steps = 64;
  const wave = (y: number, phase: number) => Math.sin((y / size) * TAU * 3 + phase) * size * 0.0016 + Math.sin((y / size) * TAU * 7 + phase * 2) * size * 0.0007;
  if (ink === 0) {
    for (let i = 0; i < count; i += 1) {
      const left = i * period + period * 0.08;
      const right = left + period * 0.46;
      ctx.beginPath();
      for (let k = 0; k <= steps; k += 1) ctx.lineTo(left + wave((k / steps) * size, i * 1.7), (k / steps) * size);
      for (let k = steps; k >= 0; k -= 1) ctx.lineTo(right + wave((k / steps) * size, i * 1.7 + 2.1), (k / steps) * size);
      ctx.closePath();
      ctx.fill();
    }
    return;
  }
  ctx.lineWidth = size * 0.0045;
  for (let i = 0; i < count; i += 1) {
    const centre = i * period + period * 0.81;
    for (const offset of [-period * 0.075, period * 0.075]) {
      ctx.beginPath();
      for (let k = 0; k <= steps; k += 1) ctx.lineTo(centre + offset + wave((k / steps) * size, i + offset), (k / steps) * size);
      ctx.stroke();
    }
  }
}

function drawDots(ctx: Ctx, ink: Ink, size: number): void {
  const count = 4;
  const cell = size / count;
  for (let j = 0; j < count; j += 1) {
    for (let i = 0; i < count; i += 1) {
      if (ink === 0) {
        const x = (i + 0.5) * cell;
        const y = (j + 0.5) * cell;
        forEachWrap(size, x, y, cell * 0.26, (px, py) => disc(ctx, px, py, cell * 0.25));
      } else {
        const x = i * cell;
        const y = j * cell;
        forEachWrap(size, x, y, cell * 0.08, (px, py) => disc(ctx, px, py, cell * 0.075));
      }
    }
  }
}

function starPath(ctx: Ctx, x: number, y: number, outer: number, inner: number, rotation: number): void {
  ctx.beginPath();
  for (let k = 0; k < 10; k += 1) {
    const r = k % 2 === 0 ? outer : inner;
    const a = rotation + (k * Math.PI) / 5;
    ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
  }
  ctx.closePath();
}

function drawStars(ctx: Ctx, ink: Ink, size: number): void {
  const random = createRandom(0x57a5);
  const count = 4;
  const cell = size / count;
  const radius = cell * 0.25;
  ctx.lineJoin = "round";
  ctx.lineWidth = radius * 0.14;
  for (let j = 0; j < count; j += 1) {
    for (let i = 0; i < count; i += 1) {
      const x = (i + 0.5 + (j % 2) * 0.5) * cell + (random() - 0.5) * cell * 0.12;
      const y = (j + 0.5) * cell + (random() - 0.5) * cell * 0.12;
      const rotation = -Math.PI / 2 + (random() - 0.5) * 0.6;
      const sparkAngle = random() * TAU;
      const sparkReach = [random(), random(), random()];
      if (ink === 0) {
        forEachWrap(size, x, y, radius * 1.1, (px, py) => {
          starPath(ctx, px, py, radius, radius * 0.45, rotation);
          ctx.fill();
          ctx.stroke();
        });
        continue;
      }
      for (let k = 0; k < 3; k += 1) {
        const a = sparkAngle + (k * TAU) / 3;
        const d = cell * (0.43 + sparkReach[k] * 0.06);
        const r = cell * (k === 0 ? 0.045 : 0.028);
        forEachWrap(size, x + Math.cos(a) * d, y + Math.sin(a) * d, r, (px, py) => disc(ctx, px, py, r));
      }
    }
  }
}

function drawGingham(ctx: Ctx, ink: Ink, size: number): void {
  const bands = 6;
  const period = size / bands;
  const band = period * 0.5;
  if (ink === 0) {
    ctx.fillStyle = halftone(ctx, size, 0.42);
    for (let j = 0; j < bands; j += 1) ctx.fillRect(0, j * period, size, band);
    for (let i = 0; i < bands; i += 1) ctx.fillRect(i * period, 0, band, size);
    ctx.fillStyle = ctx.strokeStyle;
    for (let j = 0; j < bands; j += 1) for (let i = 0; i < bands; i += 1) ctx.fillRect(i * period, j * period, band, band);
    return;
  }
  ctx.lineWidth = size * 0.004;
  ctx.lineCap = "round";
  for (let j = 0; j < bands; j += 1) {
    for (let i = 0; i < bands; i += 1) {
      const x = i * period + band * 1.5;
      const y = j * period + band * 1.5;
      const arm = band * 0.16;
      ctx.beginPath();
      ctx.moveTo(x - arm, y - arm);
      ctx.lineTo(x + arm, y + arm);
      ctx.moveTo(x + arm, y - arm);
      ctx.lineTo(x - arm, y + arm);
      ctx.stroke();
    }
  }
}

function drawScallops(ctx: Ctx, ink: Ink, size: number): void {
  const radius = size / 8;
  const rows = size / radius;
  const columns = size / (radius * 2);
  const outline = size * 0.0065;
  const inner = size * 0.0035;
  for (let j = rows + 1; j >= -1; j -= 1) {
    for (let i = -1; i <= columns; i += 1) {
      const x = i * radius * 2 + (((j % 2) + 2) % 2) * radius;
      const y = j * radius;
      ctx.globalCompositeOperation = "destination-out";
      disc(ctx, x, y, radius);
      ctx.globalCompositeOperation = "source-over";
      if (ink === 1) {
        if ((((i + j) % 2) + 2) % 2 === 0) disc(ctx, x, y + radius * 0.12, radius * 0.66);
        continue;
      }
      ctx.lineWidth = outline;
      ctx.beginPath();
      ctx.arc(x, y, radius - outline / 2, 0, TAU);
      ctx.stroke();
      ctx.lineWidth = inner;
      ctx.beginPath();
      ctx.arc(x, y, radius * 0.58, 0.15 * Math.PI, 0.85 * Math.PI);
      ctx.stroke();
    }
  }
}

function drawSnowflakes(ctx: Ctx, ink: Ink, size: number): void {
  const random = createRandom(0x5a0f);
  const count = 4;
  const cell = size / count;
  const flakes: { x: number; y: number; r: number; rotation: number }[] = [];
  for (let j = 0; j < count; j += 1) {
    for (let i = 0; i < count; i += 1) {
      flakes.push({
        x: (i + 0.5 + (j % 2) * 0.5) * cell + (random() - 0.5) * cell * 0.1,
        y: (j + 0.5) * cell + (random() - 0.5) * cell * 0.1,
        r: cell * (0.27 + random() * 0.06),
        rotation: random() * (Math.PI / 3),
      });
    }
  }
  if (ink === 0) {
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.lineWidth = size * 0.007;
    for (const flake of flakes) {
      forEachWrap(size, flake.x, flake.y, flake.r * 1.1, (px, py) => {
        for (let k = 0; k < 6; k += 1) {
          const a = flake.rotation + (k * Math.PI) / 3;
          const cos = Math.cos(a);
          const sin = Math.sin(a);
          ctx.beginPath();
          ctx.moveTo(px + cos * flake.r * 0.16, py + sin * flake.r * 0.16);
          ctx.lineTo(px + cos * flake.r, py + sin * flake.r);
          for (const [t, len] of [[0.5, 0.3], [0.74, 0.2]] as const) {
            const bx = px + cos * flake.r * t;
            const by = py + sin * flake.r * t;
            for (const side of [-0.8, 0.8]) {
              ctx.moveTo(bx, by);
              ctx.lineTo(bx + Math.cos(a + side) * flake.r * len, by + Math.sin(a + side) * flake.r * len);
            }
          }
          ctx.stroke();
        }
        ctx.beginPath();
        for (let k = 0; k < 6; k += 1) {
          const a = flake.rotation + Math.PI / 6 + (k * Math.PI) / 3;
          ctx.lineTo(px + Math.cos(a) * flake.r * 0.14, py + Math.sin(a) * flake.r * 0.14);
        }
        ctx.closePath();
        ctx.stroke();
      });
    }
    return;
  }
  const spots = 90;
  for (let n = 0; n < spots; n += 1) {
    const x = random() * size;
    const y = random() * size;
    const r = size * (0.0028 + random() * 0.0042);
    let clear = true;
    for (const flake of flakes) {
      const dx = Math.abs(x - flake.x);
      const dy = Math.abs(y - flake.y);
      const wx = Math.min(dx, size - dx);
      const wy = Math.min(dy, size - dy);
      if (wx * wx + wy * wy < (flake.r * 1.12) ** 2) clear = false;
    }
    if (clear) forEachWrap(size, x, y, r, (px, py) => disc(ctx, px, py, r));
  }
}

function hollyLeaf(ctx: Ctx, x: number, y: number, angle: number, length: number, width: number): void {
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const at = (t: number, side: number) => [x + cos * t * length - sin * side, y + sin * t * length + cos * side] as const;
  const spikes = [0.2, 0.44, 0.68, 0.9];
  ctx.beginPath();
  ctx.moveTo(...at(0, 0));
  for (const sign of [1, -1]) {
    const order = sign === 1 ? spikes : [...spikes].reverse();
    if (sign === -1) ctx.lineTo(...at(1, 0));
    for (const t of order) {
      const half = width * Math.pow(Math.sin(Math.PI * Math.min(0.97, t)), 0.7);
      const dip = t - 0.11 * sign;
      const dipHalf = width * 0.55 * Math.pow(Math.sin(Math.PI * Math.min(0.97, Math.max(0.03, dip))), 0.7);
      if (sign === 1) {
        ctx.lineTo(...at(dip, dipHalf * sign));
        ctx.lineTo(...at(t + 0.02, half * 1.08 * sign));
      } else {
        ctx.lineTo(...at(t + 0.02, half * 1.08 * sign));
        ctx.lineTo(...at(dip, dipHalf * sign));
      }
    }
  }
  ctx.closePath();
  ctx.fill();
}

function drawHolly(ctx: Ctx, ink: Ink, size: number): void {
  const random = createRandom(0x4011);
  const count = 4;
  const cell = size / count;
  const length = cell * 0.48;
  for (let j = 0; j < count; j += 1) {
    for (let i = 0; i < count; i += 1) {
      const x = (i + 0.5 + (j % 2) * 0.5) * cell + (random() - 0.5) * cell * 0.1;
      const y = (j + 0.5) * cell + (random() - 0.5) * cell * 0.1;
      const heading = random() * TAU;
      const spread = 0.5 + random() * 0.25;
      forEachWrap(size, x, y, length * 1.2, (px, py) => {
        if (ink === 0) {
          for (const side of [-1, 1]) {
            const a = heading + side * spread;
            const bx = px + Math.cos(a) * length * 0.08;
            const by = py + Math.sin(a) * length * 0.08;
            hollyLeaf(ctx, bx, by, a, length, length * 0.24);
            ctx.globalCompositeOperation = "destination-out";
            ctx.lineWidth = size * 0.0032;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.moveTo(bx + Math.cos(a) * length * 0.12, by + Math.sin(a) * length * 0.12);
            ctx.lineTo(bx + Math.cos(a) * length * 0.86, by + Math.sin(a) * length * 0.86);
            ctx.stroke();
            ctx.globalCompositeOperation = "source-over";
          }
          return;
        }
        const berry = cell * 0.052;
        const back = heading + Math.PI;
        for (let k = 0; k < 3; k += 1) {
          const a = back + (k - 1) * 1.05;
          const bx = px + Math.cos(a) * berry * 1.05;
          const by = py + Math.sin(a) * berry * 1.05;
          disc(ctx, bx, by, berry);
          ctx.globalCompositeOperation = "destination-out";
          disc(ctx, bx - berry * 0.35, by - berry * 0.35, berry * 0.26);
          ctx.globalCompositeOperation = "source-over";
        }
      });
    }
  }
}

function drawConfetti(ctx: Ctx, ink: Ink, size: number): void {
  const random = createRandom(0xc0ff);
  const pieces = 38;
  ctx.lineCap = "round";
  for (let n = 0; n < pieces; n += 1) {
    const x = random() * size;
    const y = random() * size;
    const angle = random() * TAU;
    const kind = random();
    const scale = size * (0.022 + random() * 0.014);
    if ((kind < 0.5) !== (ink === 0)) continue;
    forEachWrap(size, x, y, scale * 2, (px, py) => {
      if (ink === 0 && kind < 0.18) {
        ctx.lineWidth = scale * 0.32;
        ctx.beginPath();
        for (let k = 0; k < 4; k += 1) {
          const a = angle + (k * Math.PI) / 2;
          ctx.moveTo(px, py);
          ctx.lineTo(px + Math.cos(a) * scale * 1.3, py + Math.sin(a) * scale * 1.3);
        }
        ctx.stroke();
      } else if (ink === 0) {
        disc(ctx, px, py, scale * 0.55);
      } else {
        ctx.save();
        ctx.translate(px, py);
        ctx.rotate(angle);
        ctx.fillRect(-scale, -scale * 0.32, scale * 2, scale * 0.64);
        ctx.restore();
      }
    });
  }
}

function drawCandy(ctx: Ctx, ink: Ink, size: number): void {
  const count = 5;
  const period = size / count;
  const bands: readonly (readonly [number, number])[] = ink === 0 ? [[0, 0.42]] : [[0.62, 0.16]];
  for (let c = -period; c <= size * 2; c += period) {
    for (const [offset, width] of bands) {
      const a = c + offset * period;
      const b = a + width * period;
      ctx.beginPath();
      ctx.moveTo(a, 0);
      ctx.lineTo(b, 0);
      ctx.lineTo(b - size, size);
      ctx.lineTo(a - size, size);
      ctx.closePath();
      ctx.fill();
    }
  }
}

function goldFoil(size: number): { color: HTMLCanvasElement; normal: HTMLCanvasElement } {
  const random = createRandom(0x601d);
  const height = new Float32Array(size * size);
  const ridgeline = new Float32Array(size * size);
  for (const [cells, weight] of [[5, 1], [11, 0.5], [23, 0.22]] as const) {
    const layer = tileableNoise(size, cells, random);
    for (let i = 0; i < height.length; i += 1) {
      const ridge = 1 - Math.abs(layer[i] * 2 - 1);
      height[i] += ridge * ridge * weight;
      if (cells <= 11) ridgeline[i] = Math.max(ridgeline[i], Math.pow(ridge, 12));
    }
  }
  const sheen = fractalNoise(size, 3, 2, random);
  const color = createCanvas(size);
  const normal = createCanvas(size);
  const colorCtx = context2d(color, true);
  const normalCtx = context2d(normal, true);
  const colorImage = colorCtx.createImageData(size, size);
  const normalImage = normalCtx.createImageData(size, size);
  const dark = [212, 164, 70];
  const light = [250, 218, 130];
  const glint = [255, 244, 204];
  const strength = 2.2;
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const t = Math.min(1, Math.max(0, 0.58 + (sheen[index] - 0.5) * 0.5 + (height[index] - 0.9) * 0.12));
      const i = index * 4;
      for (let c = 0; c < 3; c += 1) {
        const base = dark[c] + (light[c] - dark[c]) * t;
        colorImage.data[i + c] = base + (glint[c] - base) * ridgeline[index] * 0.12;
      }
      colorImage.data[i + 3] = 255;
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
      const length = Math.hypot(nx, ny, 1);
      normalImage.data[i] = (nx / length) * 127.5 + 127.5;
      normalImage.data[i + 1] = (ny / length) * 127.5 + 127.5;
      normalImage.data[i + 2] = (1 / length) * 127.5 + 127.5;
      normalImage.data[i + 3] = 255;
    }
  }
  colorCtx.putImageData(colorImage, 0, 0);
  normalCtx.putImageData(normalImage, 0, 0);
  return { color, normal };
}

function paperGrainNormals(size: number): HTMLCanvasElement {
  const random = createRandom(0x9a17);
  const height = new Float32Array(size * size);
  const fine = tileableNoise(size, size / 2, random);
  const soft = fractalNoise(size, 16, 2, random);
  for (let i = 0; i < height.length; i += 1) height[i] = fine[i] * 0.65 + soft[i] * 0.35;
  const canvas = createCanvas(size);
  const ctx = context2d(canvas, true);
  const image = ctx.createImageData(size, size);
  const strength = 3.2;
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const nx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const ny = (at(x, y - 1) - at(x, y + 1)) * strength;
      const length = Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;
      image.data[i] = (nx / length) * 127.5 + 127.5;
      image.data[i + 1] = (ny / length) * 127.5 + 127.5;
      image.data[i + 2] = (1 / length) * 127.5 + 127.5;
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}

function satinWeave(): HTMLCanvasElement {
  const across = 64;
  const along = 256;
  const canvas = createCanvas(across, along);
  const ctx = context2d(canvas, true);
  const random = createRandom(0x5a71);
  const threads = new Float32Array(across);
  for (let x = 0; x < across; x += 1) threads[x] = (random() - 0.5) * 0.06;
  const streaks = tileableNoise(along, 16, random);
  const image = ctx.createImageData(across, along);
  for (let y = 0; y < along; y += 1) {
    for (let x = 0; x < across; x += 1) {
      const edge = Math.min(x, across - 1 - x);
      const selvage = edge < 2 ? 0.72 : edge < 4 ? 0.86 : 1;
      const value = (0.93 + threads[x] + (streaks[y] - 0.5) * 0.04) * selvage;
      const i = (y * across + x) * 4;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = Math.min(255, value * 255);
      image.data[i + 3] = 255;
    }
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
