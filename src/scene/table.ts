import {
  BufferAttribute,
  BufferGeometry,
  CanvasTexture,
  Color,
  ExtrudeGeometry,
  Group,
  Mesh,
  MeshBasicMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  PlaneGeometry,
  RepeatWrapping,
  Shape,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Texture,
} from "three";
import { MARKER_RADIUS, type SeatPlacement } from "./layout.ts";
import { clamp, damp, easeOutBack } from "./motion.ts";
import { context2d, createCanvas, createRandom, hexBytes, solidCanvas, tileableNoise } from "./noise.ts";
import { CLOTH, INK, seatColor, seatColorIndex } from "./palette.ts";

const WEAVE_TILE = 3.2;
const SKIRT_ROWS = [
  { drop: 0, out: 0, fold: 0 },
  { drop: 0.025, out: 0.018, fold: 0.05 },
  { drop: 0.26, out: 0.032, fold: 0.5 },
  { drop: 0.5, out: 0.036, fold: 1 },
];
const COASTER_HEIGHT = 0.03;
const MARKER_GLOW = 0.3;

function linen(size: number): { color: HTMLCanvasElement; normal: HTMLCanvasElement } {
  const random = createRandom(0x11e7);
  const pitch = 4;
  const threads = size / pitch;
  const warpTint = Float32Array.from({ length: threads }, () => (random() - 0.5) * 0.14);
  const weftTint = Float32Array.from({ length: threads }, () => (random() - 0.5) * 0.14);
  const slub = tileableNoise(size, 48, random);
  const mottle = tileableNoise(size, 6, random);
  const profile = new Float32Array(pitch * pitch * 2);
  for (let fy = 0; fy < pitch; fy += 1) {
    for (let fx = 0; fx < pitch; fx += 1) {
      const sx = Math.sin((Math.PI * (fx + 0.5)) / pitch);
      const sy = Math.sin((Math.PI * (fy + 0.5)) / pitch);
      profile[fy * pitch + fx] = 0.35 + 0.65 * Math.pow(sy, 0.7) * (0.7 + 0.3 * sx);
      profile[pitch * pitch + fy * pitch + fx] = 0.35 + 0.65 * Math.pow(sx, 0.7) * (0.7 + 0.3 * sy);
    }
  }
  const height = new Float32Array(size * size);
  const shade = new Float32Array(size * size);
  for (let y = 0; y < size; y += 1) {
    const j = (y / pitch) | 0;
    const fy = y % pitch;
    for (let x = 0; x < size; x += 1) {
      const i = (x / pitch) | 0;
      const warpOnTop = ((i + j) & 1) === 0;
      const index = y * size + x;
      height[index] = profile[(warpOnTop ? pitch * pitch : 0) + fy * pitch + (x % pitch)] * (0.8 + slub[index] * 0.4);
      shade[index] = 1 + (warpOnTop ? warpTint[i] : weftTint[j]) + (mottle[index] - 0.5) * 0.12 + (random() - 0.5) * 0.05;
    }
  }
  const [baseR, baseG, baseB] = hexBytes(CLOTH);
  const color = createCanvas(size);
  const normal = createCanvas(size);
  const colorCtx = context2d(color, true);
  const normalCtx = context2d(normal, true);
  const colorImage = colorCtx.createImageData(size, size);
  const normalImage = normalCtx.createImageData(size, size);
  const at = (x: number, y: number) => height[((y + size) % size) * size + ((x + size) % size)];
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      const index = y * size + x;
      const lightness = (0.74 + 0.36 * height[index]) * shade[index];
      colorImage.data[index * 4] = Math.min(255, baseR * lightness);
      colorImage.data[index * 4 + 1] = Math.min(255, baseG * lightness);
      colorImage.data[index * 4 + 2] = Math.min(255, baseB * lightness);
      colorImage.data[index * 4 + 3] = 255;
      const nx = (at(x - 1, y) - at(x + 1, y)) * 1.6;
      const ny = (at(x, y - 1) - at(x, y + 1)) * 1.6;
      const length = Math.hypot(nx, ny, 1);
      normalImage.data[index * 4] = (nx / length) * 127.5 + 127.5;
      normalImage.data[index * 4 + 1] = (ny / length) * 127.5 + 127.5;
      normalImage.data[index * 4 + 2] = (1 / length) * 127.5 + 127.5;
      normalImage.data[index * 4 + 3] = 255;
    }
  }
  colorCtx.putImageData(colorImage, 0, 0);
  normalCtx.putImageData(normalImage, 0, 0);
  return { color, normal };
}

function repeating(canvas: HTMLCanvasElement, color: boolean, anisotropy: number): Texture {
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = color ? SRGBColorSpace : NoColorSpace;
  texture.anisotropy = anisotropy;
  return texture;
}

export function blobTexture(kind: "round" | "box" | "glow"): Texture {
  const size = 128;
  const canvas = createCanvas(size);
  const ctx = context2d(canvas);
  if (kind === "round" || kind === "glow") {
    const tone = kind === "glow" ? "255,255,255" : "0,0,0";
    const gradient = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
    gradient.addColorStop(0, `rgba(${tone},0.9)`);
    gradient.addColorStop(0.45, `rgba(${tone},0.55)`);
    gradient.addColorStop(1, `rgba(${tone},0)`);
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, size, size);
  } else {
    // Blurred by casting a shadow back onto the canvas; ctx.filter is behind a flag in Safari.
    const offset = size * 2;
    ctx.shadowColor = "rgba(0,0,0,1)";
    ctx.shadowBlur = size * 0.16;
    ctx.shadowOffsetX = offset;
    ctx.fillStyle = "#000";
    ctx.beginPath();
    ctx.roundRect(size * 0.22 - offset, size * 0.22, size * 0.56, size * 0.56, size * 0.08);
    ctx.fill();
  }
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

export class Table {
  readonly group = new Group();
  readonly material: MeshStandardMaterial;
  private readonly top: Mesh;
  private readonly skirt: Mesh;
  private readonly topGeometry = new BufferGeometry();
  private readonly skirtGeometry = new BufferGeometry();
  readonly weave: Texture;
  readonly weaveNormals: Texture;
  private readonly points: number;

  constructor(points: number, anisotropy: number) {
    this.points = points;
    this.weave = repeating(solidCanvas(CLOTH), true, anisotropy);
    this.weaveNormals = repeating(solidCanvas("#8080ff"), false, anisotropy);
    this.material = new MeshStandardMaterial({
      map: this.weave,
      normalMap: this.weaveNormals,
      normalScale: new Vector2(0.55, 0.55),
      roughness: 0.93,
      metalness: 0,
    });

    const topPositions = new Float32Array((points + 1) * 3);
    const topNormals = new Float32Array((points + 1) * 3);
    for (let i = 0; i <= points; i += 1) topNormals[i * 3 + 1] = 1;
    const topIndex: number[] = [];
    for (let i = 0; i < points; i += 1) topIndex.push(0, 1 + ((i + 1) % points), 1 + i);
    this.topGeometry.setAttribute("position", new BufferAttribute(topPositions, 3));
    this.topGeometry.setAttribute("normal", new BufferAttribute(topNormals, 3));
    this.topGeometry.setAttribute("uv", new BufferAttribute(new Float32Array((points + 1) * 2), 2));
    this.topGeometry.setIndex(topIndex);

    const columns = points + 1;
    const skirtIndex: number[] = [];
    for (let row = 0; row < SKIRT_ROWS.length - 1; row += 1) {
      for (let i = 0; i < points; i += 1) {
        const a = row * columns + i;
        const b = a + columns;
        skirtIndex.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
    this.skirtGeometry.setAttribute("position", new BufferAttribute(new Float32Array(columns * SKIRT_ROWS.length * 3), 3));
    this.skirtGeometry.setAttribute("normal", new BufferAttribute(new Float32Array(columns * SKIRT_ROWS.length * 3), 3));
    this.skirtGeometry.setAttribute("uv", new BufferAttribute(new Float32Array(columns * SKIRT_ROWS.length * 2), 2));
    this.skirtGeometry.setIndex(skirtIndex);

    this.top = new Mesh(this.topGeometry, this.material);
    this.skirt = new Mesh(this.skirtGeometry, this.material);
    this.top.frustumCulled = false;
    this.skirt.frustumCulled = false;
    this.group.add(this.top, this.skirt);
  }

  weaveCloth(): void {
    const cloth = linen(512);
    this.weave.image = cloth.color;
    this.weave.needsUpdate = true;
    this.weaveNormals.image = cloth.normal;
    this.weaveNormals.needsUpdate = true;
  }

  setOutline(outline: readonly Vector3[], spread: number): void {
    const top = this.topGeometry.getAttribute("position") as BufferAttribute;
    const topUv = this.topGeometry.getAttribute("uv") as BufferAttribute;
    top.setXYZ(0, 0, 0, 0);
    topUv.setXY(0, 0, 0);
    for (let i = 0; i < this.points; i += 1) {
      const p = outline[i];
      top.setXYZ(i + 1, p.x * spread, 0, p.z * spread);
      topUv.setXY(i + 1, (p.x * spread) / WEAVE_TILE, (-p.z * spread) / WEAVE_TILE);
    }
    top.needsUpdate = true;
    topUv.needsUpdate = true;

    const skirt = this.skirtGeometry.getAttribute("position") as BufferAttribute;
    const skirtUv = this.skirtGeometry.getAttribute("uv") as BufferAttribute;
    const columns = this.points + 1;
    let travelled = 0;
    for (let i = 0; i <= this.points; i += 1) {
      const p = outline[i % this.points];
      if (i > 0) travelled += p.distanceTo(outline[(i - 1) % this.points]) * spread;
      const radial = Math.hypot(p.x, p.z) || 1;
      const ox = p.x / radial;
      const oz = p.z / radial;
      const px = p.x * spread;
      const pz = p.z * spread;
      const fold = 0.5 + 0.5 * Math.sin((travelled / 1.1) * Math.PI * 2 + Math.sin(travelled * 0.9) * 0.6);
      SKIRT_ROWS.forEach((row, r) => {
        const out = row.out + row.fold * 0.026 * fold;
        skirt.setXYZ(r * columns + i, px + ox * out, -row.drop, pz + oz * out);
        skirtUv.setXY(r * columns + i, travelled / WEAVE_TILE, -row.drop / WEAVE_TILE);
      });
    }
    skirt.needsUpdate = true;
    skirtUv.needsUpdate = true;
    this.skirtGeometry.computeVertexNormals();
  }

  dispose(): void {
    this.topGeometry.dispose();
    this.skirtGeometry.dispose();
    this.material.dispose();
    this.weave.dispose();
    this.weaveNormals.dispose();
  }
}

function coasterShape(): Shape {
  const shape = new Shape();
  const scallops = 18;
  const steps = scallops * 8;
  for (let i = 0; i <= steps; i += 1) {
    const a = (i / steps) * Math.PI * 2;
    const r = MARKER_RADIUS * (0.955 + 0.045 * Math.abs(Math.cos((a * scallops) / 2)));
    if (i === 0) shape.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else shape.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  return shape;
}

function coasterPrint(color: string): HTMLCanvasElement {
  const size = 256;
  const canvas = createCanvas(size);
  const ctx = context2d(canvas);
  const random = createRandom(0xc0a5);
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, size, size);
  ctx.globalCompositeOperation = "multiply";
  for (let i = 0; i < 900; i += 1) {
    ctx.fillStyle = `rgba(110, 90, 70, ${0.04 + random() * 0.06})`;
    ctx.fillRect(random() * size, random() * size, 1 + random(), 1 + random());
  }
  const c = size / 2;
  const r = size / 2;
  ctx.globalAlpha = 0.85;
  ctx.strokeStyle = INK.navy;
  ctx.fillStyle = INK.navy;
  ctx.lineWidth = size * 0.014;
  ctx.beginPath();
  ctx.arc(c, c, r * 0.8, 0, Math.PI * 2);
  ctx.stroke();
  const dots = 28;
  for (let i = 0; i < dots; i += 1) {
    const a = (i / dots) * Math.PI * 2;
    ctx.beginPath();
    ctx.arc(c + Math.cos(a) * r * 0.66, c + Math.sin(a) * r * 0.66, size * 0.011, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.beginPath();
  for (let k = 0; k < 8; k += 1) {
    const a = -Math.PI / 2 + (k * Math.PI) / 4;
    const reach = k % 2 === 0 ? r * 0.2 : r * 0.07;
    ctx.lineTo(c + Math.cos(a) * reach, c + Math.sin(a) * reach);
  }
  ctx.closePath();
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  return canvas;
}

interface Marker {
  id: string;
  color: number;
  group: Group;
  coaster: Mesh;
  shadow: Mesh;
  target: Vector3;
  appear: number;
  leaving: boolean;
  delay: number;
}

export class SeatMarkers {
  readonly group = new Group();
  private readonly markers = new Map<string, Marker>();
  private readonly geometry: ExtrudeGeometry;
  private readonly shadowGeometry = new PlaneGeometry(1, 1);
  private readonly shadowTexture: Texture;
  private readonly prints = new Map<number, { texture: Texture; top: MeshStandardMaterial; side: MeshStandardMaterial }>();
  private readonly shadowMaterials: MeshBasicMaterial[] = [];
  private visibility = 0;

  constructor() {
    this.geometry = new ExtrudeGeometry(coasterShape(), {
      depth: COASTER_HEIGHT - 0.008,
      bevelEnabled: true,
      bevelThickness: 0.004,
      bevelSize: 0.005,
      bevelSegments: 2,
      curveSegments: 4,
    });
    this.geometry.rotateX(-Math.PI / 2);
    this.geometry.translate(0, 0.004, 0);
    this.shadowGeometry.rotateX(-Math.PI / 2);
    this.shadowTexture = blobTexture("round");
  }

  private materialsFor(color: number) {
    const key = seatColorIndex(color);
    let entry = this.prints.get(key);
    if (!entry) {
      const ink = seatColor(key);
      const texture = new CanvasTexture(coasterPrint(ink));
      texture.colorSpace = SRGBColorSpace;
      texture.repeat.set(1 / (MARKER_RADIUS * 2), 1 / (MARKER_RADIUS * 2));
      texture.offset.set(0.5, 0.5);
      const sideColor = new Color(ink).multiplyScalar(0.72);
      // Seats near the rim sit outside the lamp's cone; a faint glow of their own ink keeps every player's colour readable.
      const top = new MeshStandardMaterial({ map: texture, emissiveMap: texture, emissive: 0xffffff, emissiveIntensity: MARKER_GLOW, roughness: 0.8, metalness: 0, transparent: true });
      const side = new MeshStandardMaterial({ color: sideColor, emissive: sideColor, emissiveIntensity: MARKER_GLOW, roughness: 0.85, metalness: 0, transparent: true });
      entry = { texture, top, side };
      this.prints.set(key, entry);
    }
    return entry;
  }

  warm(): void {
    const { top, side } = this.materialsFor(0);
    const warmup = new Mesh(this.geometry, [top, side]);
    warmup.visible = false;
    this.group.add(warmup);
  }

  sync(placements: readonly SeatPlacement[], instant: boolean): void {
    const seen = new Set<string>();
    placements.forEach((placement, index) => {
      seen.add(placement.id);
      let marker = this.markers.get(placement.id);
      if (marker && marker.color !== placement.color) {
        this.remove(marker, true);
        marker = undefined;
      }
      if (!marker) {
        const materials = this.materialsFor(placement.color);
        const coaster = new Mesh(this.geometry, [materials.top, materials.side]);
        coaster.rotation.y = (index * 0.9) % (Math.PI * 2);
        const shadowMaterial = new MeshBasicMaterial({ map: this.shadowTexture, color: 0x000000, transparent: true, depthWrite: false, opacity: 0 });
        this.shadowMaterials.push(shadowMaterial);
        const shadow = new Mesh(this.shadowGeometry, shadowMaterial);
        shadow.scale.setScalar(MARKER_RADIUS * 2.9);
        shadow.position.y = 0.002;
        const group = new Group();
        group.add(shadow, coaster);
        group.position.copy(placement.marker);
        this.group.add(group);
        marker = { id: placement.id, color: placement.color, group, coaster, shadow, target: placement.marker.clone(), appear: instant ? 1 : 0, leaving: false, delay: instant ? 0 : index * 0.045 };
        this.markers.set(placement.id, marker);
      }
      marker.leaving = false;
      marker.target.copy(placement.marker);
      if (instant) marker.group.position.copy(placement.marker);
    });
    for (const marker of this.markers.values()) if (!seen.has(marker.id)) marker.leaving = true;
  }

  private remove(marker: Marker, immediate: boolean): void {
    if (!immediate) {
      marker.leaving = true;
      return;
    }
    this.group.remove(marker.group);
    const shadowMaterial = marker.shadow.material as MeshBasicMaterial;
    shadowMaterial.dispose();
    this.shadowMaterials.splice(this.shadowMaterials.indexOf(shadowMaterial), 1);
    this.markers.delete(marker.id);
  }

  position(id: string, out: Vector3): Vector3 | null {
    const marker = this.markers.get(id);
    if (!marker || marker.leaving) return null;
    return out.copy(marker.group.position);
  }

  update(dt: number, visibility: number, reducedMotion: boolean): boolean {
    this.visibility = visibility;
    let moving = false;
    for (const marker of this.markers.values()) {
      if (marker.delay > 0) {
        marker.delay = Math.max(0, marker.delay - dt);
        moving = true;
      } else if (marker.leaving) {
        marker.appear = Math.max(0, marker.appear - dt / (reducedMotion ? 0.15 : 0.25));
        if (marker.appear === 0) {
          this.remove(marker, true);
          continue;
        }
        moving = true;
      } else if (marker.appear < 1) {
        marker.appear = Math.min(1, marker.appear + dt / (reducedMotion ? 0.2 : 0.42));
        moving = true;
      }
      const position = marker.group.position;
      if (position.distanceToSquared(marker.target) > 1e-7) {
        if (reducedMotion) position.copy(marker.target);
        else {
          position.x = damp(position.x, marker.target.x, 12, dt);
          position.z = damp(position.z, marker.target.z, 12, dt);
        }
        moving = true;
      }
      const grow = reducedMotion ? 1 : marker.leaving ? 0.6 + 0.4 * marker.appear : 0.55 + 0.45 * easeOutBack(marker.appear, 2.2);
      const drop = reducedMotion || marker.leaving ? 0 : (1 - clamp(marker.appear * 1.6, 0, 1)) * 0.35;
      marker.coaster.scale.setScalar(grow);
      marker.coaster.position.y = drop;
      const opacity = clamp(marker.appear * 1.4, 0, 1) * this.visibility;
      const materials = marker.coaster.material as MeshStandardMaterial[];
      materials[0].opacity = opacity;
      materials[1].opacity = opacity;
      (marker.shadow.material as MeshBasicMaterial).opacity = opacity * 0.5 * clamp(1 - drop * 3, 0, 1);
      marker.group.visible = opacity > 0.002;
    }
    return moving;
  }

  dispose(): void {
    this.geometry.dispose();
    this.shadowGeometry.dispose();
    this.shadowTexture.dispose();
    for (const entry of this.prints.values()) {
      entry.texture.dispose();
      entry.top.dispose();
      entry.side.dispose();
    }
    for (const material of this.shadowMaterials) material.dispose();
    this.prints.clear();
    this.markers.clear();
  }
}
