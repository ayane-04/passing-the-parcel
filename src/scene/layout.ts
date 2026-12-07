import { MathUtils, type PerspectiveCamera, Vector3 } from "three";
import { clamp } from "./motion.ts";
import type { Insets, StageSeat } from "./types.ts";

export const FOV = 30;
const TABLE_TILT = 0.48;
export const MARKER_RADIUS = 0.3;
const LABEL_WIDTH = 120;
const LABEL_HEIGHT = 40;
export const LABEL_GAP = 4;
const BADGE_WIDTH = 150;
const BADGE_HEIGHT = 60;

const EDGE_MARGIN = 10;
export const OUTLINE_POINTS = 96;

export interface Viewport {
  width: number;
  height: number;
  insets: Insets;
}

export interface FreeRect {
  left: number;
  top: number;
  right: number;
  bottom: number;
  width: number;
  height: number;
  centerX: number;
  centerY: number;
}

export interface SeatPlacement {
  id: string;
  color: number;
  marker: Vector3;
  spot: Vector3;
  scale: number;
  facing: number;
}

export interface TableLayout {
  axisX: number;
  axisY: number;
  distance: number;
  cameraPosition: Vector3;
  seats: SeatPlacement[];
  outline: Vector3[];
  extent: number;
  rest: Vector3;
  restScale: number;
}

export function freeRect(viewport: Viewport): FreeRect {
  const { width, height } = viewport;
  let { top, right, bottom, left } = viewport.insets;
  const minimum = 140;
  const horizontal = left + right;
  if (width - horizontal < minimum && horizontal > 0) {
    const keep = Math.max(0, width - minimum) / horizontal;
    left *= keep;
    right *= keep;
  }
  const vertical = top + bottom;
  if (height - vertical < minimum && vertical > 0) {
    const keep = Math.max(0, height - minimum) / vertical;
    top *= keep;
    bottom *= keep;
  }
  const w = Math.max(1, width - left - right);
  const h = Math.max(1, height - top - bottom);
  return { left, top, right: left + w, bottom: top + h, width: w, height: h, centerX: left + w / 2, centerY: top + h / 2 };
}

export function aimCamera(camera: PerspectiveCamera, viewport: Viewport, axisX: number, axisY: number): void {
  camera.aspect = viewport.width / viewport.height;
  camera.setViewOffset(viewport.width, viewport.height, viewport.width / 2 - axisX, viewport.height / 2 - axisY, viewport.width, viewport.height);
  camera.updateProjectionMatrix();
}

export function distanceForSize(worldSize: number, px: number, viewportHeight: number): number {
  return (worldSize * viewportHeight) / (2 * px * Math.tan(MathUtils.degToRad(FOV) / 2));
}

const ndc = new Vector3();
const ray = new Vector3();

function screenToTable(camera: PerspectiveCamera, viewport: Viewport, x: number, y: number, out: Vector3): Vector3 {
  ndc.set((x / viewport.width) * 2 - 1, 1 - (y / viewport.height) * 2, 0.5).unproject(camera);
  ray.copy(ndc).sub(camera.position).normalize();
  const t = ray.y < -1e-4 ? -camera.position.y / ray.y : 1e4;
  return out.copy(camera.position).addScaledVector(ray, t).setY(0);
}

export function tableToScreen(camera: PerspectiveCamera, viewport: Viewport, point: Vector3, out: { x: number; y: number }): { x: number; y: number } {
  ndc.copy(point).project(camera);
  out.x = (ndc.x + 1) * 0.5 * viewport.width;
  out.y = (1 - ndc.y) * 0.5 * viewport.height;
  return out;
}

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

function overlaps(a: Box, b: Box, margin = 0): boolean {
  return a.x0 < b.x1 + margin && a.x1 > b.x0 - margin && a.y0 < b.y1 + margin && a.y1 > b.y0 - margin;
}

const FOOTPRINT_RADIUS = 0.66 / Math.cos(Math.PI / 8);
const FOOTPRINT_HEIGHT = 0.86;
const BOX_TOP = 0.72;
const BOX_CORNERS = [
  [-0.52, -0.45],
  [0.52, -0.45],
  [0.52, 0.45],
  [-0.52, 0.45],
] as const;
const probe = new Vector3();
const probeScreen = { x: 0, y: 0 };

function include(camera: PerspectiveCamera, viewport: Viewport, out: Box): void {
  tableToScreen(camera, viewport, probe, probeScreen);
  out.x0 = Math.min(out.x0, probeScreen.x);
  out.y0 = Math.min(out.y0, probeScreen.y);
  out.x1 = Math.max(out.x1, probeScreen.x);
  out.y1 = Math.max(out.y1, probeScreen.y);
}

function footprint(camera: PerspectiveCamera, viewport: Viewport, ground: Vector3, scale: number, yaw: number | null, out: Box): Box {
  out.x0 = Infinity;
  out.y0 = Infinity;
  out.x1 = -Infinity;
  out.y1 = -Infinity;
  if (yaw === null) {
    for (let k = 0; k < 8; k += 1) {
      const angle = (k / 8) * Math.PI * 2;
      for (const height of [0, FOOTPRINT_HEIGHT]) {
        probe.set(ground.x + Math.cos(angle) * FOOTPRINT_RADIUS * scale, height * scale, ground.z + Math.sin(angle) * FOOTPRINT_RADIUS * scale);
        include(camera, viewport, out);
      }
    }
    return out;
  }
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  for (const [x, z] of BOX_CORNERS) {
    for (const height of [0, BOX_TOP]) {
      probe.set(ground.x + (x * cos + z * sin) * scale, height * scale, ground.z + (-x * sin + z * cos) * scale);
      include(camera, viewport, out);
    }
  }
  probe.set(ground.x, FOOTPRINT_HEIGHT * scale, ground.z);
  include(camera, viewport, out);
  return out;
}

function circleHitsBox(cx: number, cy: number, r: number, box: Box): boolean {
  const nx = clamp(cx, box.x0, box.x1);
  const ny = clamp(cy, box.y0, box.y1);
  return (cx - nx) ** 2 + (cy - ny) ** 2 < r * r;
}

function labelBox(x: number, markerBottom: number): Box {
  return { x0: x - LABEL_WIDTH / 2, y0: markerBottom + LABEL_GAP, x1: x + LABEL_WIDTH / 2, y1: markerBottom + LABEL_GAP + LABEL_HEIGHT };
}

function badgeBox(viewport: Viewport): Box {
  return { x0: viewport.width - BADGE_WIDTH - 6, y0: viewport.height - BADGE_HEIGHT - 6, x1: viewport.width, y1: viewport.height };
}

export function orderSeats(seats: StageSeat[], meId: string | null): StageSeat[] {
  const index = seats.findIndex((seat) => seat.id === meId);
  return index <= 0 ? [...seats] : [...seats.slice(index), ...seats.slice(0, index)];
}

export function computeTableLayout(camera: PerspectiveCamera, viewport: Viewport, ordered: StageSeat[]): TableLayout {
  const free = freeRect(viewport);
  const parcelPx = clamp(Math.min(free.width, free.height) * 0.175, 52, 122);
  const distance = distanceForSize(1, parcelPx, viewport.height);
  const markerPx = MARKER_RADIUS * parcelPx;
  const axisX = free.centerX;
  const axisY = free.centerY - (LABEL_GAP + LABEL_HEIGHT) / 2;
  const cameraPosition = new Vector3(0, Math.cos(TABLE_TILT) * distance, Math.sin(TABLE_TILT) * distance);
  camera.position.copy(cameraPosition);
  camera.up.set(0, 1, 0);
  camera.lookAt(0, 0, 0);
  aimCamera(camera, viewport, axisX, axisY);
  camera.updateMatrixWorld(true);

  const count = Math.max(ordered.length, 1);
  let rx = free.width / 2 - EDGE_MARGIN - Math.max(LABEL_WIDTH / 2, markerPx);
  const roomAbove = axisY - free.top - EDGE_MARGIN - markerPx;
  const roomBelow = free.bottom - axisY - EDGE_MARGIN - markerPx - LABEL_GAP - LABEL_HEIGHT;
  let ry = Math.min(roomAbove, roomBelow);
  rx = Math.min(rx, ry * 1.6);
  ry = Math.min(ry, rx * 2.7);
  const crowd = count <= 2 ? 0.72 : count === 3 ? 0.8 : count === 4 ? 0.9 : 1;
  rx = Math.max(20, rx * crowd);
  ry = Math.max(20, ry * crowd);
  if (count <= 2) rx = Math.max(rx, Math.min(free.width / 2 - EDGE_MARGIN - markerPx * 2 - 24, ry * 0.85));

  const badge = badgeBox(viewport);
  const screen = { x: 0, y: 0 };
  const edge = new Vector3();
  const placements: SeatPlacement[] = [];
  const markerRadii: number[] = [];
  const screenPoints: { x: number; y: number }[] = [];

  for (let attempt = 0; attempt < 48; attempt += 1) {
    placements.length = 0;
    markerRadii.length = 0;
    screenPoints.length = 0;
    let fits = true;
    for (let k = 0; k < ordered.length; k += 1) {
      const angle = Math.PI / 2 + (k / count) * Math.PI * 2;
      const sx = axisX + Math.cos(angle) * rx;
      const sy = axisY + Math.sin(angle) * ry;
      const marker = screenToTable(camera, viewport, sx, sy, new Vector3());
      edge.copy(marker);
      edge.x += MARKER_RADIUS;
      tableToScreen(camera, viewport, edge, screen);
      const r = Math.hypot(screen.x - sx, screen.y - sy);
      markerRadii.push(r);
      screenPoints.push({ x: sx, y: sy });
      placements.push({ id: ordered[k].id, color: ordered[k].color, marker, spot: new Vector3(), scale: 1, facing: 0 });
      const label = labelBox(sx, sy + r);
      const markerBox = { x0: sx - r, y0: sy - r, x1: sx + r, y1: sy + r };
      const inside =
        markerBox.x0 >= free.left + EDGE_MARGIN &&
        markerBox.x1 <= free.right - EDGE_MARGIN &&
        markerBox.y0 >= free.top + EDGE_MARGIN &&
        label.x0 >= free.left + EDGE_MARGIN - 2 &&
        label.x1 <= free.right - EDGE_MARGIN + 2 &&
        label.y1 <= free.bottom - EDGE_MARGIN;
      if (!inside || overlaps(label, badge) || overlaps(markerBox, badge)) fits = false;
    }
    if (fits) break;
    rx *= 0.96;
    ry *= 0.96;
  }

  const labels = screenPoints.map((point, k) => labelBox(point.x, point.y + markerRadii[k]));
  const ground = new Vector3();
  const shape: Box = { x0: 0, y0: 0, x1: 0, y1: 0 };
  const clearAt = (x: number, y: number, scale: number, yaw: number | null = null): boolean => {
    footprint(camera, viewport, screenToTable(camera, viewport, x, y, ground), scale, yaw, shape);
    if (shape.x0 < free.left + 2 || shape.x1 > free.right - 2 || shape.y0 < free.top + 2 || shape.y1 > free.bottom - 2) return false;
    return screenPoints.every((point, k) => !overlaps(shape, labels[k], 3) && !circleHitsBox(point.x, point.y, markerRadii[k] + 3, shape));
  };
  for (let k = 0; k < placements.length; k += 1) {
    const { x: sx, y: sy } = screenPoints[k];
    const r = markerRadii[k];
    const span = Math.hypot(axisX - sx, axisY - sy) || 1;
    const dx = (axisX - sx) / span;
    const dy = (axisY - sy) / span;
    const placement = placements[k];
    const natural = Math.min(span * 0.85, r + 6 + parcelPx * 0.6);
    let best = { t: natural, scale: 0.6, cost: Infinity };
    for (let t = r + 4; t <= span * 0.85; t += 3) {
      const away = Math.max(0, t - natural) / parcelPx;
      if (away >= best.cost) break;
      const x = sx + dx * t;
      const y = sy + dy * t;
      screenToTable(camera, viewport, x, y, ground);
      const yaw = Math.atan2(placement.marker.x - ground.x, placement.marker.z - ground.z);
      for (let scale = 1; scale >= 0.68; scale -= 0.08) {
        if (!clearAt(x, y, scale, yaw)) continue;
        const cost = away + (1 - scale) * 2.5;
        if (cost < best.cost) best = { t, scale, cost };
        break;
      }
    }
    screenToTable(camera, viewport, sx + dx * best.t, sy + dy * best.t, placement.spot);
    placement.scale = best.scale;
    placement.facing = Math.atan2(placement.marker.x - placement.spot.x, placement.marker.z - placement.spot.z);
  }

  const offCentre = (x: number, y: number) => Math.hypot(x - axisX, (y - axisY - 6) * 1.2) / Math.max(ry, 1);
  const restCandidates: [number, number][] = [];
  for (let oy = -ry * 0.7; oy <= ry * 0.7; oy += 5) {
    for (let ox = -rx * 0.5; ox <= rx * 0.5; ox += 5) restCandidates.push([axisX + ox, axisY + oy]);
  }
  restCandidates.sort((a, b) => offCentre(a[0], a[1]) - offCentre(b[0], b[1]));
  let best: { x: number; y: number; scale: number; cost: number } = { x: axisX, y: axisY, scale: 0.5, cost: Infinity };
  for (const [x, y] of restCandidates) {
    const distance = offCentre(x, y);
    if (distance >= best.cost) break;
    for (let scale = 1; scale >= 0.6; scale -= 0.08) {
      if (!clearAt(x, y, scale)) continue;
      const cost = distance + (1 - scale) * 2.5;
      if (cost < best.cost) best = { x, y, scale, cost };
      break;
    }
  }
  const rest = screenToTable(camera, viewport, best.x, best.y, new Vector3());
  const restScale = best.scale;

  const outline: Vector3[] = [];
  const pad = markerPx + Math.max(14, parcelPx * 0.2);
  let extent = 0;
  for (let i = 0; i < OUTLINE_POINTS; i += 1) {
    const angle = -Math.PI / 2 + (i / OUTLINE_POINTS) * Math.PI * 2;
    const point = screenToTable(camera, viewport, axisX + Math.cos(angle) * (rx + pad), axisY + Math.sin(angle) * (ry + pad), new Vector3());
    extent = Math.max(extent, Math.hypot(point.x, point.z));
    outline.push(point);
  }

  return { axisX, axisY, distance, cameraPosition, seats: placements, outline, extent, rest, restScale };
}
