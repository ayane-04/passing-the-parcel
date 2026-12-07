import { Vector3 } from "three";

export const BOX_WIDTH = 1;
export const BOX_HEIGHT = 0.72;
export const BOX_DEPTH = 0.86;
export const BOX_RADIUS = 0.055;
export const RIBBON_WIDTH = 0.13;
const BOW_RISE = 0.17;
export const PAPER_TILE = 0.5;

const VIEW_YAW = 0.42;
const VIEW_PITCH = 0.54;

export const FACE_DIR = new Vector3(Math.sin(VIEW_YAW) * Math.cos(VIEW_PITCH), Math.sin(VIEW_PITCH), Math.cos(VIEW_YAW) * Math.cos(VIEW_PITCH));
export const FACE_RIGHT = new Vector3(0, 1, 0).cross(FACE_DIR).normalize();
export const FACE_UP = FACE_DIR.clone().cross(FACE_RIGHT).normalize();

function faceBounds(): { centerU: number; centerV: number; span: number } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  const corner = new Vector3();
  for (const x of [-1, 1]) {
    for (const y of [-1, 1, 2]) {
      for (const z of [-1, 1]) {
        const top = y === 2;
        corner.set(top ? x * 0.18 : (x * BOX_WIDTH) / 2, top ? BOX_HEIGHT / 2 + BOW_RISE : (y * BOX_HEIGHT) / 2, top ? z * 0.12 : (z * BOX_DEPTH) / 2);
        const u = corner.dot(FACE_RIGHT);
        const v = corner.dot(FACE_UP);
        minU = Math.min(minU, u);
        maxU = Math.max(maxU, u);
        minV = Math.min(minV, v);
        maxV = Math.max(maxV, v);
      }
    }
  }
  return { centerU: (minU + maxU) / 2, centerV: (minV + maxV) / 2, span: Math.max(maxU - minU, maxV - minV) * 1.04 };
}

const BOUNDS = faceBounds();

export const FACE_SPAN = BOUNDS.span;
export const FACE_CENTER = new Vector3().addScaledVector(FACE_RIGHT, BOUNDS.centerU).addScaledVector(FACE_UP, BOUNDS.centerV);
export const FACE_UNITS = 1000;

export function faceX(local: Vector3): number {
  return ((local.dot(FACE_RIGHT) - BOUNDS.centerU) / FACE_SPAN + 0.5) * FACE_UNITS;
}

export function faceY(local: Vector3): number {
  return (0.5 - (local.dot(FACE_UP) - BOUNDS.centerV) / FACE_SPAN) * FACE_UNITS;
}

function localFromFace(x: number, y: number, out: Vector3): Vector3 {
  const u = (x / FACE_UNITS - 0.5) * FACE_SPAN + BOUNDS.centerU;
  const v = (0.5 - y / FACE_UNITS) * FACE_SPAN + BOUNDS.centerV;
  return out.set(0, 0, 0).addScaledVector(FACE_RIGHT, u).addScaledVector(FACE_UP, v);
}

export function faceUvTransform(): { right: Vector3; up: Vector3; offsetU: number; offsetV: number } {
  return {
    right: FACE_RIGHT.clone().divideScalar(FACE_SPAN),
    up: FACE_UP.clone().divideScalar(FACE_SPAN),
    offsetU: 0.5 - BOUNDS.centerU / FACE_SPAN,
    offsetV: 0.5 - BOUNDS.centerV / FACE_SPAN,
  };
}

function slab(x: number, y: number, shrink: number): number | null {
  const origin = localFromFace(x, y, new Vector3());
  const half = [BOX_WIDTH / 2 - shrink, BOX_HEIGHT / 2 - shrink, BOX_DEPTH / 2 - shrink];
  const o = [origin.x, origin.y, origin.z];
  const d = [FACE_DIR.x, FACE_DIR.y, FACE_DIR.z];
  let near = -Infinity;
  let far = Infinity;
  for (let axis = 0; axis < 3; axis += 1) {
    const t1 = (-half[axis] - o[axis]) / d[axis];
    const t2 = (half[axis] - o[axis]) / d[axis];
    near = Math.max(near, Math.min(t1, t2));
    far = Math.min(far, Math.max(t1, t2));
  }
  return near <= far ? far : null;
}

export function boxHitAlongFace(x: number, y: number): boolean {
  return slab(x, y, BOX_RADIUS * 0.35) !== null;
}

export function surfaceFromFace(x: number, y: number, out: Vector3): Vector3 {
  const reach = slab(x, y, 0) ?? 0;
  return localFromFace(x, y, out).addScaledVector(FACE_DIR, reach);
}
