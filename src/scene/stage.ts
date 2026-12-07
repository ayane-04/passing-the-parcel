import {
  AdditiveBlending,
  Color,
  Euler,
  Fog,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  NeutralToneMapping,
  PerspectiveCamera,
  Plane,
  PlaneGeometry,
  Quaternion,
  Raycaster,
  Scene,
  SRGBColorSpace,
  Vector2,
  Vector3,
  WebGLRenderer,
} from "three";
import { PRIZE_PAPER } from "../../shared/protocol.ts";
import { ParcelPath, type SeatSpots } from "./flight.ts";
import { Jiggle } from "./jiggle.ts";
import { aimCamera, computeTableLayout, distanceForSize, FOV, freeRect, LABEL_GAP, MARKER_RADIUS, orderSeats, OUTLINE_POINTS, tableToScreen, type SeatPlacement, type TableLayout, type Viewport } from "./layout.ts";
import { heroLamp, LightRig, tableLamp } from "./lighting.ts";
import { advance, clamp, damp, easeInOutCubic, easeOutBack, lerp, retarget, spring, springAtRest, stepSpring, tween, tweenValue } from "./motion.ts";
import { NIGHT } from "./palette.ts";
import { BARE_BOX, createPaperLibrary, paperKey } from "./papers.ts";
import { Parcel } from "./parcel.ts";
import { Peel } from "./peel.ts";
import { BOX_DEPTH, BOX_HEIGHT, BOX_WIDTH, FACE_CENTER, FACE_DIR, FACE_RIGHT, FACE_SPAN, FACE_UNITS, FACE_UP, faceX, faceY } from "./shape.ts";
import { blobTexture, SeatMarkers, Table } from "./table.ts";
import { createStroke, replayPoints, TEAR_DONE, TearRecorder, TearSurface } from "./tear.ts";
import type { Insets, Point, Stage, StageMode, StageOptions, StageSeat, TearStroke } from "./types.ts";

const HERO_ELEVATION = 0.36;
const MODE_SECONDS = 0.95;
const FOCUS_SECONDS = 0.52;
const INSET_SECONDS = 0.4;
const TEAR_EMIT_MS = 60;
const AUTO_SPIN = 0.3;
const HERO_TABLE_SPREAD = 3.2;
const UP = new Vector3(0, 1, 0);
const NO_ANCHORS: ReadonlyMap<string, Point> = new Map();

interface Gesture {
  kind: "spin" | "tear" | "flick" | "tap";
  pointerId: number;
  startX: number;
  startY: number;
  startTime: number;
  lastX: number;
  lastY: number;
  lastTime: number;
  velocity: number;
  onParcel: boolean;
  fired: boolean;
  fresh: boolean;
}

function unavailable(cause: unknown): Error {
  const error = new Error("WebGL is unavailable on this device", { cause });
  error.name = "WebGLUnavailable";
  return error;
}

function createRenderer(): WebGLRenderer {
  try {
    // Software WebGL would run this scene at a few frames a second; the app's flat stage is the better fallback there.
    return new WebGLRenderer({ antialias: true, failIfMajorPerformanceCaveat: true });
  } catch (cause) {
    throw unavailable(cause);
  }
}

function sameAnchors(a: ReadonlyMap<string, Point>, b: ReadonlyMap<string, Point>): boolean {
  if (a.size !== b.size) return false;
  for (const [id, point] of a) {
    const other = b.get(id);
    if (!other || Math.abs(other.x - point.x) > 0.25 || Math.abs(other.y - point.y) > 0.25) return false;
  }
  return true;
}

function cleanInsets(insets: Insets): Insets {
  const value = (n: number) => (Number.isFinite(n) ? Math.max(0, n) : 0);
  return { top: value(insets.top), right: value(insets.right), bottom: value(insets.bottom), left: value(insets.left) };
}

export function createStage(options: StageOptions): Stage {
  const renderer = createRenderer();
  try {
    return buildStage(options, renderer);
  } catch (error) {
    renderer.dispose();
    renderer.forceContextLoss();
    renderer.domElement.remove();
    throw error;
  }
}

function buildStage(options: StageOptions, renderer: WebGLRenderer): Stage {
  const { container } = options;
  const canvas = renderer.domElement;
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = SRGBColorSpace;
  renderer.toneMapping = NeutralToneMapping;
  renderer.toneMappingExposure = 1;
  renderer.setClearColor(NIGHT, 1);
  canvas.style.display = "block";
  canvas.style.opacity = "0";
  canvas.style.width = "100%";
  canvas.style.height = "100%";
  canvas.style.userSelect = "none";
  canvas.style.setProperty("-webkit-user-select", "none");
  canvas.style.setProperty("-webkit-touch-callout", "none");
  canvas.style.setProperty("-webkit-tap-highlight-color", "transparent");
  container.append(canvas);

  const scene = new Scene();
  scene.background = new Color(NIGHT);
  const fog = new Fog(NIGHT, 10, 40);
  scene.fog = fog;
  const camera = new PerspectiveCamera(FOV, 1, 0.05, 400);
  const layoutCamera = new PerspectiveCamera(FOV, 1, 0.05, 400);
  scene.add(camera);

  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  const screenSide = Math.min(window.screen.width, window.screen.height) * Math.min(window.devicePixelRatio || 1, 2);
  const resolution = screenSide > 1100 ? 1024 : 512;
  const library = createPaperLibrary(resolution, anisotropy);
  const surface = new TearSurface(resolution);
  const parcel = new Parcel(library, surface.texture);
  const table = new Table(OUTLINE_POINTS, anisotropy);
  const markers = new SeatMarkers();
  const lights = new LightRig(scene);

  const flatPlane = new PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
  const shadowTexture = blobTexture("box");
  const shadowMaterial = new MeshBasicMaterial({ map: shadowTexture, color: 0x000000, transparent: true, depthWrite: false, opacity: 0.7 });
  const parcelShadow = new Mesh(flatPlane, shadowMaterial);
  parcelShadow.renderOrder = 1;
  const glowTexture = blobTexture("glow");
  const haloMaterial = new MeshBasicMaterial({ map: glowTexture, color: new Color("#ffcf8a"), transparent: true, depthWrite: false, blending: AdditiveBlending, opacity: 0 });
  const halo = new Mesh(flatPlane, haloMaterial);
  halo.visible = false;
  const scrimGeometry = new PlaneGeometry(1, 1);
  const scrimMaterial = new MeshBasicMaterial({ color: NIGHT, transparent: true, depthWrite: false, opacity: 0, toneMapped: false });
  const scrim = new Mesh(scrimGeometry, scrimMaterial);
  scrim.visible = false;
  camera.add(scrim);
  scene.add(table.group, markers.group, parcelShadow, halo, parcel.root);

  const viewport: Viewport = { width: 1, height: 1, insets: { top: 0, right: 0, bottom: 0, left: 0 } };
  let insetFrom: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  let insetTo: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const insetTween = tween(1);
  let mode: StageMode = "hero";
  const modeBlend = tween(0);
  let focused = false;
  const focusBlend = tween(0);
  const scrimFade = tween(0);
  let reducedMotion = options.reducedMotion;
  let ordered: StageSeat[] = [];
  let layout: TableLayout | null = null;
  let layoutDirty = true;
  let animateSeats = false;
  let outlineSpread = -1;
  const placements = new Map<string, SeatPlacement>();

  let holder: string | null = null;
  const path = new ParcelPath();
  const jiggle = new Jiggle();
  let heroYaw = -0.55;
  let seatScale = 1;
  let heroVelocity = AUTO_SPIN;
  const heroPitch = spring();
  let heroPitchTarget = 0;
  const layerScale = tween(1);
  const ribbonPop = tween(1);
  let papersSet = false;
  let haloTime = -1;

  let tearable = false;
  let flickable = false;
  const localStroke = createStroke();
  const remoteStroke = createStroke();
  const recorder = new TearRecorder();
  let tearEnded = false;
  let lastEmit = 0;
  let peeling: Peel | null = null;
  let pendingPapers: [number, number, number, number] | null = null;
  let startupPapers: [number, number, number, number] | null = null;
  let stocked = false;
  let gesture: Gesture | null = null;

  const anchorListeners = new Set<(anchors: Map<string, Point>) => void>();
  const tearListeners = new Set<(stroke: TearStroke) => void>();
  const flickListeners = new Set<() => void>();
  let lastAnchors: ReadonlyMap<string, Point> = NO_ANCHORS;

  let frame = 0;
  let lastTime = 0;
  let hasRendered = false;
  let ready = false;
  let contextLost = false;
  let disposed = false;

  const raycaster = new Raycaster();
  const pointerNdc = new Vector2();
  const facePlane = new Plane();
  const tmpA = new Vector3();
  const tmpB = new Vector3();
  const tmpC = new Vector3();
  const tmpQuat = new Quaternion();
  const heroQuat = new Quaternion();
  const seatQuat = new Quaternion();
  const focusQuat = new Quaternion();
  const focusPosition = new Vector3();
  const blendedBase = new Vector3();
  const heroTarget = new Vector3();
  const heroCamera = new Vector3();
  const lookTarget = new Vector3();
  const basisWorld = new Matrix4();
  const basisLocal = new Matrix4().makeBasis(FACE_RIGHT, FACE_UP, FACE_DIR).transpose();
  const camRight = new Vector3();
  const camUp = new Vector3();
  const camBack = new Vector3();
  const euler = new Euler(0, 0, 0, "YXZ");
  const screenPoint = { x: 0, y: 0 };
  const heroRig = heroLamp(0);
  const tableRig = tableLamp(4);

  function currentInsets(): Insets {
    const t = easeInOutCubic(insetTween.duration <= 0 ? 1 : insetTween.elapsed / insetTween.duration);
    return {
      top: lerp(insetFrom.top, insetTo.top, t),
      right: lerp(insetFrom.right, insetTo.right, t),
      bottom: lerp(insetFrom.bottom, insetTo.bottom, t),
      left: lerp(insetFrom.left, insetTo.left, t),
    };
  }

  function refreshLayout(): void {
    viewport.insets = currentInsets();
    layout = computeTableLayout(layoutCamera, viewport, ordered);
    placements.clear();
    for (const placement of layout.seats) placements.set(placement.id, placement);
    outlineSpread = -1;
    markers.sync(layout.seats, !animateSeats || reducedMotion);
    if (!animateSeats) path.snapWhenResting();
    animateSeats = false;
    layoutDirty = false;
  }

  function spotFor(id: string | null, out: Vector3): Vector3 {
    const placement = id ? placements.get(id) : undefined;
    if (placement) return out.copy(placement.spot);
    return layout ? out.copy(layout.rest) : out.set(0, 0, 0);
  }

  function spotScale(): number {
    const placement = holder ? placements.get(holder) : undefined;
    return placement ? placement.scale : (layout?.restScale ?? 1);
  }

  function facingFor(id: string | null, fallback: number): number {
    const placement = id ? placements.get(id) : undefined;
    return placement ? placement.facing : fallback;
  }

  const seats: SeatSpots = { has: (id) => placements.has(id), spot: spotFor, facing: facingFor };

  function currentScale(): number {
    return tweenValue(layerScale, (t) => easeOutBack(t, 1.2));
  }

  function invalidate(): void {
    if (!frame && ready && !contextLost && !disposed) frame = requestAnimationFrame(tick);
  }

  function tick(now: number): void {
    frame = 0;
    if (disposed || contextLost) return;
    const dt = lastTime ? Math.min(0.05, (now - lastTime) / 1000) : 1 / 60;
    lastTime = now;
    const active = update(dt);
    renderer.render(scene, camera);
    if (!hasRendered) reveal();
    hasRendered = true;
    emitAnchors();
    if (active) frame = requestAnimationFrame(tick);
    else lastTime = 0;
  }

  function updateHero(dt: number, m: number): boolean {
    stepSpring(heroPitch, heroPitchTarget, 120, 16, dt);
    const pitching = !springAtRest(heroPitch, heroPitchTarget);
    if (m >= 1 && mode === "table") return false;
    if (gesture?.kind === "spin") return true;
    if (reducedMotion) {
      heroVelocity = 0;
      return pitching;
    }
    heroVelocity = damp(heroVelocity, AUTO_SPIN, 1.6, dt);
    heroYaw += heroVelocity * dt;
    return true;
  }

  function placeCamera(m: number, scale: number): void {
    const free = freeRect(viewport);
    const heroPx = Math.min(free.width * 0.62, free.height * 0.5);
    const heroDistance = distanceForSize(1.45 * (0.55 + 0.45 * scale), heroPx, viewport.height);
    heroTarget.set(0, BOX_HEIGHT * 0.5 * scale + 0.05, 0);
    heroCamera.set(0, Math.sin(HERO_ELEVATION) * heroDistance, Math.cos(HERO_ELEVATION) * heroDistance).add(heroTarget);
    const tableCamera = layout ? layout.cameraPosition : heroCamera;
    camera.position.lerpVectors(heroCamera, tableCamera, m);
    lookTarget.copy(heroTarget).multiplyScalar(1 - m);
    camera.up.copy(UP);
    camera.lookAt(lookTarget);
    const axisX = lerp(free.centerX, layout ? layout.axisX : free.centerX, m);
    const axisY = lerp(free.centerY, layout ? layout.axisY : free.centerY, m);
    aimCamera(camera, viewport, axisX, axisY);
    camera.updateMatrixWorld(true);
    camera.matrixWorld.extractBasis(camRight, camUp, camBack);
    const tableDistance = layout ? layout.distance : heroDistance;
    fog.near = lerp(heroDistance * 0.92, tableDistance * 1.05, m);
    fog.far = lerp(heroDistance * 1.9, tableDistance * 3, m);
  }

  function focusPose(scale: number): void {
    const free = freeRect(viewport);
    const px = Math.min(free.width * 0.8, free.height * 0.64) * (0.72 + 0.28 * scale);
    const distance = distanceForSize(FACE_SPAN * scale, px, viewport.height);
    basisWorld.makeBasis(camRight, camUp, camBack).multiply(basisLocal);
    focusQuat.setFromRotationMatrix(basisWorld);
    tmpA.set((free.centerX / viewport.width) * 2 - 1, 1 - (free.centerY / viewport.height) * 2, 0.5).unproject(camera).sub(camera.position).normalize();
    focusPosition.copy(camera.position).addScaledVector(tmpA, distance);
    tmpB.copy(FACE_CENTER).multiplyScalar(scale).applyQuaternion(focusQuat);
    focusPosition.sub(tmpB);
  }

  function placeParcel(m: number, f: number, scale: number): void {
    blendedBase.copy(path.point).multiplyScalar(m);
    if (m > 0 && m < 1 && !reducedMotion) blendedBase.y += Math.sin(Math.PI * m) * Math.min(0.6, path.point.length() * 0.2);
    euler.set(heroPitch.value, heroYaw, 0, "YXZ");
    heroQuat.setFromEuler(euler);
    seatQuat.setFromAxisAngle(UP, path.yaw);
    parcel.root.quaternion.slerpQuaternions(heroQuat, seatQuat, m);
    const seated = scale * lerp(1, seatScale, m);
    parcel.root.position.copy(blendedBase);
    parcel.root.position.y += BOX_HEIGHT * 0.5 * seated;
    if (f > 0) {
      focusPose(scale);
      parcel.root.position.lerp(focusPosition, f);
      parcel.root.quaternion.slerp(focusQuat, f);
      if (f < 1 && !reducedMotion) {
        parcel.root.position.y += Math.sin(Math.PI * f) * 0.35;
        tmpQuat.setFromAxisAngle(camBack, Math.sin(Math.PI * f) * 0.35);
        parcel.root.quaternion.premultiply(tmpQuat);
      }
    }
    parcel.root.scale.setScalar(lerp(seated, scale, f));
    jiggle.apply(parcel.body);
    const pop = tweenValue(ribbonPop, (t) => easeOutBack(t, 2));
    parcel.ribbon.scale.setScalar(Math.max(0.001, pop));

    const lift = Math.max(0, blendedBase.y);
    const spread = 1 + lift * 0.5;
    parcelShadow.position.set(blendedBase.x + 0.04 * seated, 0.004, blendedBase.z + 0.05 * seated);
    parcelShadow.quaternion.slerpQuaternions(tmpQuat.setFromAxisAngle(UP, heroYaw), seatQuat, m);
    parcelShadow.scale.set(BOX_WIDTH * 1.8 * seated * spread, 1, BOX_DEPTH * 1.8 * seated * spread);
    shadowMaterial.opacity = 0.72 * (1 - f) * clamp(1 - lift * 0.75, 0.15, 1);
    parcelShadow.visible = shadowMaterial.opacity > 0.01;
  }

  function placeScrim(): void {
    scrimMaterial.opacity = 0.5 * tweenValue(scrimFade, easeInOutCubic);
    scrim.visible = scrimMaterial.opacity > 0.002;
    if (!scrim.visible) return;
    const free = freeRect(viewport);
    const scale = currentScale();
    const focusDistance = distanceForSize(FACE_SPAN * scale, Math.min(free.width * 0.8, free.height * 0.64), viewport.height);
    const tableDistance = camera.position.length();
    const depth = Math.min(focusDistance * 2.2, tableDistance * 0.85);
    const height = 2 * depth * Math.tan((FOV * Math.PI) / 360) * 3;
    scrim.position.set(0, 0, -depth);
    scrim.scale.set(height * camera.aspect, height, 1);
  }

  function placeLights(m: number, f: number, scale: number): void {
    heroLamp(BOX_HEIGHT * 0.5 * scale, heroRig);
    tableLamp(layout ? layout.extent : 4, tableRig);
    lights.setLamp(heroRig, tableRig, m);
    lights.rim.intensity = lerp(0.6, 0.5, m) + f * 0.45;
    lights.setPresenter(camera, f);
  }

  function updateHalo(dt: number): boolean {
    if (haloTime < 0) {
      halo.visible = false;
      return false;
    }
    haloTime += dt;
    const t = haloTime / 0.6;
    if (t >= 1) {
      haloTime = -1;
      halo.visible = false;
      return false;
    }
    halo.visible = true;
    haloMaterial.opacity = Math.sin(Math.PI * t) * 0.55;
    const scale = currentScale();
    halo.position.set(path.point.x, 0.006, path.point.z);
    halo.scale.set(2.4 * scale, 1, 2.4 * scale);
    return true;
  }

  function showHalo(): void {
    haloTime = 0;
  }

  function updatePeel(dt: number): boolean {
    if (!peeling) return false;
    const running = peeling.update(dt, reducedMotion);
    if (peeling.progress > 0.38 && ribbonPop.to === 0 && parcel.ribbon.visible) retarget(ribbonPop, 1, reducedMotion ? 0 : 0.42, 0);
    if (running) return true;
    finishPeel();
    return false;
  }

  function finishPeel(): void {
    if (!peeling) return;
    const done = peeling;
    peeling = null;
    done.end();
    parcel.setPapers(parcel.inner, parcel.inner);
    parcel.setRevealed(0);
    retarget(ribbonPop, 1, 0, 1);
    surface.clear();
    localStroke.active = false;
    remoteStroke.active = false;
    recorder.reset();
    tearEnded = false;
    done.settle();
    if (pendingPapers) {
      const next = pendingPapers;
      pendingPapers = null;
      applyPapers(...next);
    }
  }

  function update(dt: number): boolean {
    let active = false;
    if (advance(insetTween, dt)) {
      layoutDirty = true;
      active = true;
    }
    if (layoutDirty) refreshLayout();
    active = advance(modeBlend, dt) || active;
    active = advance(focusBlend, dt) || active;
    active = advance(scrimFade, dt) || active;
    active = advance(layerScale, dt) || active;
    active = advance(ribbonPop, dt) || active;
    const m = tweenValue(modeBlend, easeInOutCubic);
    const spread = lerp(HERO_TABLE_SPREAD, 1, m);
    if (layout && Math.abs(spread - outlineSpread) > 1e-4) {
      table.setOutline(layout.outline, spread);
      outlineSpread = spread;
    }
    const f = tweenValue(focusBlend, easeInOutCubic);
    const scale = currentScale();
    active = updateHero(dt, m) || active;
    active = path.update(dt, holder, seats, !reducedMotion) || active;
    const targetScale = spotScale();
    if (Math.abs(seatScale - targetScale) > 1e-3) {
      seatScale = reducedMotion ? targetScale : damp(seatScale, targetScale, 8, dt);
      active = true;
    }
    if (path.landing >= 0 && !reducedMotion) jiggle.land(path.landing);
    active = jiggle.update(dt, path.leanX, path.leanZ, path.flying) || active;
    active = updatePeel(dt) || active;
    active = markers.update(dt, clamp((m - 0.35) / 0.5, 0, 1), reducedMotion) || active;
    active = updateHalo(dt) || active;
    placeCamera(m, scale);
    placeParcel(m, f, scale);
    placeScrim();
    placeLights(m, f, scale);
    if (gesture?.kind === "tear") {
      emitTear(false);
      active = true;
    }
    if (surface.dirty) {
      surface.texture.needsUpdate = true;
      surface.dirty = false;
    }
    return active;
  }

  function computeAnchors(): ReadonlyMap<string, Point> {
    const m = tweenValue(modeBlend, easeInOutCubic);
    if (mode !== "table" || m < 0.6 || !layout || tweenValue(focusBlend, easeInOutCubic) > 0.2) return NO_ANCHORS;
    const anchors = new Map<string, Point>();
    for (const seat of ordered) {
      const position = markers.position(seat.id, tmpA);
      if (!position) continue;
      tableToScreen(camera, viewport, position, screenPoint);
      const x = screenPoint.x;
      const y = screenPoint.y;
      tmpB.copy(position);
      tmpB.x += MARKER_RADIUS;
      tableToScreen(camera, viewport, tmpB, screenPoint);
      const radius = Math.hypot(screenPoint.x - x, screenPoint.y - y);
      anchors.set(seat.id, { x: Math.round(x * 10) / 10, y: Math.round((y + radius + LABEL_GAP) * 10) / 10 });
    }
    return anchors;
  }

  function emitAnchors(): void {
    const next = computeAnchors();
    if (sameAnchors(next, lastAnchors)) return;
    lastAnchors = next;
    for (const listener of [...anchorListeners]) listener(new Map(next));
  }

  function canvasPoint(event: PointerEvent): { x: number; y: number } {
    const rect = canvas.getBoundingClientRect();
    return { x: event.clientX - rect.left, y: event.clientY - rect.top };
  }

  function aim(x: number, y: number): void {
    pointerNdc.set((x / viewport.width) * 2 - 1, 1 - (y / viewport.height) * 2);
    raycaster.setFromCamera(pointerNdc, camera);
  }

  function hitParcel(x: number, y: number): boolean {
    parcel.root.updateMatrixWorld(true);
    aim(x, y);
    if (raycaster.intersectObjects([parcel.box, parcel.bow], false).length > 0) return true;
    parcel.root.getWorldPosition(tmpA);
    tableToScreen(camera, viewport, tmpA, screenPoint);
    const cx = screenPoint.x;
    const cy = screenPoint.y;
    tmpB.copy(camRight).multiplyScalar(0.62 * currentScale()).add(tmpA);
    tableToScreen(camera, viewport, tmpB, screenPoint);
    const radius = Math.hypot(screenPoint.x - cx, screenPoint.y - cy);
    return Math.hypot(x - cx, y - cy) < radius + 16;
  }

  function facePointAt(x: number, y: number): { x: number; y: number; hit: boolean } | null {
    parcel.root.updateMatrixWorld(true);
    aim(x, y);
    const hits = raycaster.intersectObject(parcel.box, false);
    if (hits.length > 0) {
      parcel.box.worldToLocal(tmpA.copy(hits[0].point));
      return { x: faceX(tmpA), y: faceY(tmpA), hit: true };
    }
    parcel.box.getWorldQuaternion(tmpQuat);
    parcel.box.getWorldPosition(tmpB);
    facePlane.setFromNormalAndCoplanarPoint(tmpC.copy(FACE_DIR).applyQuaternion(tmpQuat), tmpB);
    if (!raycaster.ray.intersectPlane(facePlane, tmpA)) return null;
    parcel.box.worldToLocal(tmpA);
    return { x: faceX(tmpA), y: faceY(tmpA), hit: false };
  }

  function tug(dx: number, dy: number, strength: number): void {
    if (!reducedMotion) jiggle.tug(dx, dy, strength);
  }

  function tearAt(x: number, y: number, active: Gesture): void {
    const point = facePointAt(x, y);
    if (!point) return;
    const fx = Math.round(clamp(point.x, 0, FACE_UNITS));
    const fy = Math.round(clamp(point.y, 0, FACE_UNITS));
    if (active.fresh) {
      if (!point.hit) return;
      active.fresh = false;
      surface.begin(localStroke, fx, fy);
      recorder.begin(fx, fy);
      tug(0, 1, 0.8);
    } else {
      const dx = fx - localStroke.x;
      const dy = fy - localStroke.y;
      if (Math.hypot(dx, dy) < 5) return;
      surface.extend(localStroke, fx, fy);
      recorder.add(fx, fy);
      tug(dx, dy, 0.35);
    }
    if ((!tearEnded && surface.progress >= TEAR_DONE) || recorder.full) emitTear(true);
    invalidate();
  }

  function emitTear(force: boolean): void {
    if (!recorder.hasPoints) return;
    const now = performance.now();
    if (!force && now - lastEmit < TEAR_EMIT_MS && !recorder.full) return;
    lastEmit = now;
    const pts = recorder.take();
    const progress = Math.min(1, surface.progress);
    const end = !tearEnded && progress >= TEAR_DONE;
    if (end) tearEnded = true;
    const stroke: TearStroke = { pts, progress, end };
    for (const listener of [...tearListeners]) listener(stroke);
  }

  function fireFlick(): void {
    if (!reducedMotion) jiggle.flick();
    invalidate();
    for (const listener of [...flickListeners]) listener();
  }

  function poke(): void {
    stage.nudge("poke");
  }

  function updateTouchAction(): void {
    canvas.style.touchAction = tearable || flickable ? "none" : mode === "hero" ? "pan-y" : "auto";
  }

  function endGesture(event: PointerEvent): void {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const current = gesture;
    gesture = null;
    if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
    const { x, y } = canvasPoint(event);
    const moved = Math.hypot(x - current.startX, y - current.startY);
    const held = performance.now() - current.startTime;
    const cancelled = event.type === "pointercancel";
    if (current.kind === "tear") {
      emitTear(true);
      localStroke.active = false;
    } else if (current.kind === "flick") {
      if (!current.fired && !cancelled && moved < 14 && held < 450) fireFlick();
    } else if (current.kind === "spin") {
      if (!cancelled && current.onParcel && moved < 8 && held < 350) poke();
      else heroVelocity = reducedMotion || performance.now() - current.lastTime > 80 ? 0 : clamp(current.velocity, -9, 9);
      heroPitchTarget = 0;
    } else if (!cancelled && moved < 10 && held < 400) {
      poke();
    }
    invalidate();
  }

  const onPointerDown = (event: PointerEvent) => {
    if (!event.isPrimary || event.button > 0 || gesture) return;
    const { x, y } = canvasPoint(event);
    const now = performance.now();
    const base: Gesture = { kind: "tap", pointerId: event.pointerId, startX: x, startY: y, startTime: now, lastX: x, lastY: y, lastTime: now, velocity: 0, onParcel: false, fired: false, fresh: true };
    if (tearable && !tearEnded && !peeling) {
      gesture = { ...base, kind: "tear" };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      tearAt(x, y, gesture);
      return;
    }
    const onParcel = hitParcel(x, y);
    if (flickable && onParcel) {
      gesture = { ...base, kind: "flick", onParcel };
      canvas.setPointerCapture(event.pointerId);
      event.preventDefault();
      if (!reducedMotion) jiggle.press(0.6);
      invalidate();
      return;
    }
    if (mode === "hero" && !focused) {
      gesture = { ...base, kind: "spin", onParcel };
      canvas.setPointerCapture(event.pointerId);
      return;
    }
    if (onParcel) {
      gesture = { ...base, kind: "tap", onParcel };
      canvas.setPointerCapture(event.pointerId);
    }
  };

  const onLostCapture = (event: PointerEvent) => {
    if (gesture?.pointerId !== event.pointerId) return;
    if (gesture.kind === "tear") {
      emitTear(true);
      localStroke.active = false;
    }
    gesture = null;
    heroPitchTarget = 0;
    invalidate();
  };

  const onPointerMove = (event: PointerEvent) => {
    if (!gesture || event.pointerId !== gesture.pointerId) return;
    const current = gesture;
    if (current.kind === "tear") {
      const samples = typeof event.getCoalescedEvents === "function" ? event.getCoalescedEvents() : [];
      for (const sample of samples.length > 0 ? samples : [event]) {
        if (gesture !== current) return;
        const { x, y } = canvasPoint(sample);
        tearAt(x, y, current);
      }
      return;
    }
    const { x, y } = canvasPoint(event);
    const now = performance.now();
    if (current.kind === "flick") {
      const moved = Math.hypot(x - current.startX, y - current.startY);
      if (!current.fired && moved > 22 && now - current.startTime < 500) {
        current.fired = true;
        fireFlick();
      }
    } else if (current.kind === "spin") {
      const dx = x - current.lastX;
      const span = Math.max(260, Math.min(viewport.width, 640));
      const step = (dx / span) * Math.PI * 1.6;
      heroYaw += step;
      const elapsed = Math.max(1, now - current.lastTime) / 1000;
      current.velocity = lerp(current.velocity, step / elapsed, 0.5);
      heroPitchTarget = clamp((y - current.startY) * 0.004, -0.4, 0.4);
      invalidate();
    }
    current.lastX = x;
    current.lastY = y;
    current.lastTime = now;
  };

  const onContextLost = () => {
    contextLost = true;
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    lastTime = 0;
  };

  const onContextRestored = () => {
    contextLost = false;
    surface.texture.needsUpdate = true;
    invalidate();
  };

  canvas.addEventListener("pointerdown", onPointerDown);
  canvas.addEventListener("pointermove", onPointerMove);
  canvas.addEventListener("pointerup", endGesture);
  canvas.addEventListener("pointercancel", endGesture);
  canvas.addEventListener("lostpointercapture", onLostCapture);
  canvas.addEventListener("webglcontextlost", onContextLost);
  canvas.addEventListener("webglcontextrestored", onContextRestored);

  function resize(): void {
    const width = container.clientWidth;
    const height = container.clientHeight;
    if (width < 2 || height < 2 || disposed) return;
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    if (pixelRatio !== renderer.getPixelRatio()) renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height, false);
    viewport.width = width;
    viewport.height = height;
    layoutDirty = true;
    if (contextLost || !ready) return;
    // Resizing clears the drawing buffer and ResizeObserver runs after this frame's callbacks, so draw now.
    const active = update(0);
    renderer.render(scene, camera);
    emitAnchors();
    if (active) invalidate();
  }

  const resizeObserver = new ResizeObserver(resize);
  resizeObserver.observe(container);

  function layerScaleFor(layersLeft: number, total: number): number {
    if (!Number.isFinite(layersLeft) || !Number.isFinite(total) || total <= 1) return 1;
    if (layersLeft <= 0) return 0.5;
    return 0.55 + 0.45 * clamp((layersLeft - 1) / (total - 1), 0, 1);
  }

  function applyPapers(outer: number, inner: number, layersLeft: number, total: number): void {
    let outerKey = paperKey(outer);
    let innerKey = paperKey(inner);
    if (layersLeft <= 0) {
      outerKey = BARE_BOX;
      innerKey = BARE_BOX;
    } else if (outerKey === PRIZE_PAPER && innerKey === PRIZE_PAPER && layersLeft <= 1) {
      innerKey = BARE_BOX;
    }
    const outerChanged = parcel.outer.key !== outerKey;
    parcel.setPapers(library.paper(outerKey), library.paper(innerKey));
    if (outerChanged && !surface.blank) {
      surface.clear();
      localStroke.active = false;
      remoteStroke.active = false;
      tearEnded = false;
    }
    if (outerChanged && papersSet && !reducedMotion) retarget(ribbonPop, 1, 0.45, 0);
    const scale = layerScaleFor(layersLeft, total);
    if (!papersSet || reducedMotion) retarget(layerScale, scale, 0, scale);
    else if (Math.abs(layerScale.to - scale) > 1e-4) retarget(layerScale, scale, 0.5, currentScale());
    papersSet = true;
    invalidate();
  }

  const stage: Stage = {
    canvas,

    setMode(next) {
      if (next === mode) return;
      mode = next;
      retarget(modeBlend, next === "table" ? 1 : 0, reducedMotion ? 0 : MODE_SECONDS, tweenValue(modeBlend, easeInOutCubic));
      if (next === "hero") heroVelocity = AUTO_SPIN;
      updateTouchAction();
      invalidate();
    },

    setInsets(next) {
      const target = cleanInsets(next);
      if (target.top === insetTo.top && target.right === insetTo.right && target.bottom === insetTo.bottom && target.left === insetTo.left) return;
      insetFrom = currentInsets();
      insetTo = target;
      insetTween.elapsed = 0;
      insetTween.duration = reducedMotion || !hasRendered ? 0 : INSET_SECONDS;
      layoutDirty = true;
      invalidate();
    },

    setSeats(next, me) {
      ordered = orderSeats(
        next.map((seat) => ({ id: seat.id, color: seat.color })),
        me,
      );
      animateSeats = tweenValue(modeBlend, easeInOutCubic) > 0.5;
      layoutDirty = true;
      invalidate();
    },

    onAnchors(listener) {
      anchorListeners.add(listener);
      if (lastAnchors.size > 0) listener(new Map(lastAnchors));
      return () => {
        anchorListeners.delete(listener);
      };
    },

    setHolder(id, opts) {
      if (layoutDirty) refreshLayout();
      const previous = holder;
      holder = id;
      const visible = mode === "table" && tweenValue(modeBlend, easeInOutCubic) > 0.01;
      if (opts?.instant || reducedMotion || !visible || (previous === id && !path.flying)) {
        path.snap();
        if (reducedMotion && visible && !opts?.instant && previous !== id) {
          path.update(0, holder, seats, false);
          showHalo();
        }
      } else {
        path.launch(id, opts?.from, seats, Math.max(2, (layout?.extent ?? 3) * 1.6));
      }
      invalidate();
    },

    setPapers(outer, inner, layersLeft, total) {
      if (!stocked) {
        startupPapers = [outer, inner, layersLeft, total];
        return;
      }
      if (peeling) {
        pendingPapers = [outer, inner, layersLeft, total];
        return;
      }
      applyPapers(outer, inner, layersLeft, total);
    },

    setFocus(next) {
      if (next === focused) return;
      focused = next;
      retarget(focusBlend, next ? 1 : 0, reducedMotion ? 0 : FOCUS_SECONDS, tweenValue(focusBlend, easeInOutCubic));
      retarget(scrimFade, next ? 1 : 0, reducedMotion ? 0.18 : FOCUS_SECONDS, tweenValue(scrimFade, easeInOutCubic));
      invalidate();
    },

    setTearable(enabled) {
      tearable = enabled;
      if (enabled) {
        tearEnded = surface.progress >= TEAR_DONE;
      } else {
        if (gesture?.kind === "tear") {
          if (canvas.hasPointerCapture(gesture.pointerId)) canvas.releasePointerCapture(gesture.pointerId);
          gesture = null;
        }
        recorder.reset();
        localStroke.active = false;
      }
      updateTouchAction();
    },

    onTear(listener) {
      tearListeners.add(listener);
      return () => {
        tearListeners.delete(listener);
      };
    },

    applyRemoteTear(pts) {
      if (!Array.isArray(pts) || pts.length < 2) return;
      const beforeX = remoteStroke.x;
      const beforeY = remoteStroke.y;
      replayPoints(surface, remoteStroke, pts);
      tug(remoteStroke.x - beforeX, remoteStroke.y - beforeY, 0.5);
      invalidate();
    },

    tearAway() {
      if (peeling) return peeling.promise;
      if (disposed) return Promise.resolve();
      peeling = new Peel(parcel, camUp, currentScale(), reducedMotion);
      retarget(ribbonPop, 0, 0, 0);
      invalidate();
      return peeling.promise;
    },

    onFlick(listener) {
      flickListeners.add(listener);
      return () => {
        flickListeners.delete(listener);
      };
    },

    setFlickable(enabled) {
      flickable = enabled;
      if (!enabled && gesture?.kind === "flick") {
        if (canvas.hasPointerCapture(gesture.pointerId)) canvas.releasePointerCapture(gesture.pointerId);
        gesture = null;
      }
      updateTouchAction();
    },

    nudge(kind) {
      if (reducedMotion) {
        showHalo();
        invalidate();
        return;
      }
      jiggle.nudge(kind);
      invalidate();
    },

    setReducedMotion(reduced) {
      reducedMotion = reduced;
      if (reduced) {
        for (const t of [modeBlend, focusBlend, scrimFade, insetTween, layerScale, ribbonPop]) t.elapsed = t.duration;
        heroVelocity = 0;
        jiggle.settle();
        if (path.flying) path.snap();
        layoutDirty = true;
      } else if (mode === "hero") {
        heroVelocity = AUTO_SPIN;
      }
      invalidate();
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      if (frame) cancelAnimationFrame(frame);
      frame = 0;
      resizeObserver.disconnect();
      canvas.removeEventListener("pointerdown", onPointerDown);
      canvas.removeEventListener("pointermove", onPointerMove);
      canvas.removeEventListener("pointerup", endGesture);
      canvas.removeEventListener("pointercancel", endGesture);
      canvas.removeEventListener("lostpointercapture", onLostCapture);
      canvas.removeEventListener("webglcontextlost", onContextLost);
      canvas.removeEventListener("webglcontextrestored", onContextRestored);
      peeling?.settle();
      peeling = null;
      anchorListeners.clear();
      tearListeners.clear();
      flickListeners.clear();
      parcel.dispose();
      table.dispose();
      markers.dispose();
      library.dispose();
      surface.dispose();
      lights.dispose();
      flatPlane.dispose();
      shadowTexture.dispose();
      shadowMaterial.dispose();
      glowTexture.dispose();
      haloMaterial.dispose();
      scrimGeometry.dispose();
      scrimMaterial.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      canvas.remove();
    },
  };

  function reveal(): void {
    canvas.style.transition = reducedMotion ? "" : "opacity 420ms ease-out";
    canvas.style.opacity = "1";
  }

  async function prepare(): Promise<void> {
    const steps: (() => void)[] = [
      ...library.warmUp(),
      () => {
        stocked = true;
        if (startupPapers) applyPapers(...startupPapers);
        else parcel.setPapers(library.paper(0), library.paper(1));
      },
      () => table.weaveCloth(),
      () => markers.warm(),
      () => renderer.initTexture(parcel.outer.texture),
      () => renderer.initTexture(parcel.inner.texture),
      ...[table.weave, table.weaveNormals, library.grain, library.satin, surface.texture].map((texture) => () => renderer.initTexture(texture)),
    ];
    for (const step of steps) {
      await nextTask();
      if (disposed) return;
      step();
    }
    await nextTask();
    if (disposed) return;
    update(0);
    await renderer.compileAsync(scene, camera);
    if (disposed) return;
    ready = true;
    invalidate();
    await nextTask(1500);
    while (!disposed && !library.warmFoil()) await nextTask();
  }

  resize();
  updateTouchAction();
  void prepare();
  return stage;
}

function nextTask(delay = 0): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, delay));
}
