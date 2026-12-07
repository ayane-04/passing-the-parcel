import {
  BufferGeometry,
  CanvasTexture,
  Color,
  DoubleSide,
  Float32BufferAttribute,
  Group,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  NoColorSpace,
  RepeatWrapping,
  Vector2,
  Vector3,
  type IUniform,
  type Texture,
  type WebGLProgramParametersWithUniforms,
} from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { context2d, createCanvas, createRandom, tileableNoise } from "./noise.ts";
import { PAPER_BACK } from "./palette.ts";
import type { Paper, PaperLibrary } from "./papers.ts";
import { BOX_DEPTH, BOX_HEIGHT, BOX_RADIUS, BOX_WIDTH, faceUvTransform, PAPER_TILE, RIBBON_WIDTH } from "./shape.ts";

const PIECE_COUNT = 7;
const WHITE = new Color(0xffffff);

const PIECE_SEEDS = [
  new Vector2(0.24, 0.72),
  new Vector2(0.52, 0.8),
  new Vector2(0.79, 0.68),
  new Vector2(0.32, 0.47),
  new Vector2(0.68, 0.45),
  new Vector2(0.22, 0.22),
  new Vector2(0.6, 0.18),
];

interface SharedUniforms {
  uInnerMap: IUniform<Texture>;
  uTearMask: IUniform<Texture>;
  uFibre: IUniform<Texture>;
  uCrinkle: IUniform<Texture>;
  uOuterFoil: IUniform<number>;
  uInnerFoil: IUniform<number>;
  uRibbon: IUniform<number>;
  uFaceRight: IUniform<Vector3>;
  uFaceUp: IUniform<Vector3>;
  uFaceOffset: IUniform<Vector2>;
  uFaceDir: IUniform<Vector3>;
  uShadowShift: IUniform<Vector2>;
  uPaperBack: IUniform<Color>;
}

const VERTEX_PARS = /* glsl */ `
varying vec3 vPaperLocal;
varying vec3 vPaperNormal;
#ifdef PAPER_PIECE
uniform float uCurl;
uniform vec3 uCentroid;
#endif
`;

const VERTEX_MAIN = /* glsl */ `
vPaperLocal = position;
vPaperNormal = normal;
#ifdef PAPER_PIECE
vec3 fromCentroid = position - uCentroid;
transformed += normal * (uCurl * dot(fromCentroid, fromCentroid));
#endif
`;

const FRAGMENT_PARS = /* glsl */ `
uniform sampler2D uInnerMap;
uniform sampler2D uTearMask;
uniform sampler2D uFibre;
uniform sampler2D uCrinkle;
uniform float uOuterFoil;
uniform float uInnerFoil;
uniform float uReveal;
uniform float uRibbon;
uniform vec3 uFaceRight;
uniform vec3 uFaceUp;
uniform vec2 uFaceOffset;
uniform vec3 uFaceDir;
uniform vec2 uShadowShift;
uniform vec3 uPaperBack;
#ifdef PAPER_PIECE
uniform float uPiece;
uniform vec2 uSeeds[PIECE_COUNT];
#endif
varying vec3 vPaperLocal;
varying vec3 vPaperNormal;
float paperFoil = 0.0;
vec3 foilRoom(vec3 direction) {
  float azimuth = 1.0 + (1.0 - abs(direction.y)) * 0.4 * (pow(0.5 + 0.5 * cos(atan(direction.z, direction.x) + 2.2), 3.0) - 0.3);
  vec3 room = mix(vec3(0.3, 0.2, 0.1), vec3(0.55, 0.4, 0.22), smoothstep(-0.8, 0.0, direction.y));
  room = mix(room, vec3(1.0, 0.78, 0.48), smoothstep(0.0, 0.85, direction.y));
  room += vec3(0.4, 0.3, 0.18) * exp(-pow2((direction.y + 0.3) / 0.28));
  return room * azimuth;
}
`;

const FRAGMENT_PAPER = /* glsl */ `
vec2 faceUv = vec2(dot(vPaperLocal, uFaceRight), dot(vPaperLocal, uFaceUp)) + uFaceOffset;
vec3 localNormal = normalize(vPaperNormal);
float facing = smoothstep(0.02, 0.22, dot(localNormal, uFaceDir));
vec4 fibre = texture2D(uFibre, faceUv * 5.0);
vec4 drift = texture2D(uFibre, faceUv * 1.3 + vec2(0.37, 0.61));
float field = texture2D(uTearMask, faceUv).r * facing + (fibre.r - 0.5) * 0.16 + (drift.g - 0.5) * 0.2;
field = max(field, uReveal * 2.0);
float aa = max(fwidth(field), 0.0015);
float hole = smoothstep(0.5 - aa, 0.5 + aa, field);
float fringe = mix(0.06, 0.21, drift.b);
float fibreEdge = smoothstep(0.5 - fringe - aa, 0.5 - fringe + aa, field) * (1.0 - hole);
vec3 outerColor = texture2D(map, vMapUv).rgb;
vec3 innerColor = texture2D(uInnerMap, vMapUv).rgb;
float cover = texture2D(uTearMask, faceUv + uShadowShift, 2.5).r;
float lift = mix(0.58 + 0.42 * smoothstep(0.6, 1.0, cover), 1.0, max(uReveal, 1.0 - facing));
vec3 fibreColor = uPaperBack * (0.88 + 0.14 * fibre.g);
vec3 axisNormal = abs(localNormal);
float hugBandZ = axisNormal.x < 0.7 ? 1.0 - smoothstep(0.0, 0.05, abs(vPaperLocal.x) - RIBBON_HALF) : 0.0;
float hugBandX = axisNormal.z < 0.7 ? 1.0 - smoothstep(0.0, 0.05, abs(vPaperLocal.z) - RIBBON_HALF) : 0.0;
float underBow = smoothstep(0.5, 0.9, localNormal.y) * (1.0 - smoothstep(0.05, 0.34, length(vPaperLocal.xz)));
float contact = 1.0 - uRibbon * (0.22 * max(hugBandZ, hugBandX) + 0.3 * underBow);
vec3 paperColor = mix(outerColor * contact, fibreColor, fibreEdge);
paperColor = mix(paperColor, innerColor * lift, hole);
paperFoil = mix(uOuterFoil, uInnerFoil, hole);
#ifdef PAPER_PIECE
vec2 seam = (vec2(drift.r, fibre.b) - 0.5) * 0.05;
float nearest = 10.0;
float runnerUp = 10.0;
float owner = 0.0;
for (int i = 0; i < PIECE_COUNT; i++) {
  float d = distance(faceUv + seam, uSeeds[i]);
  if (d < nearest) {
    runnerUp = nearest;
    nearest = d;
    owner = float(i);
  } else if (d < runnerUp) {
    runnerUp = d;
  }
}
if (abs(owner - uPiece) > 0.5 || hole > 0.5 || facing < 0.5) discard;
float tornSeam = 1.0 - smoothstep(0.003, 0.012, runnerUp - nearest);
paperColor = mix(outerColor * contact, fibreColor, max(fibreEdge, tornSeam));
paperFoil = uOuterFoil;
if (!gl_FrontFacing) {
  paperColor = uPaperBack * (0.9 + 0.1 * fibre.g);
  paperFoil = 0.0;
}
#endif
diffuseColor.rgb *= paperColor;
`;

const FRAGMENT_BACKLIGHT = /* glsl */ `
#ifdef PAPER_PIECE
if (!gl_FrontFacing) totalEmissiveRadiance += uPaperBack * 0.32;
#endif
`;

// Without a scene environment the foil would only show the lamp's highlight; a warm room keeps it reading as metal from every angle.
const FRAGMENT_FOIL_ROOM = /* glsl */ `
vec3 foilReflection = normalize(mix(reflect(-geometryViewDir, geometryNormal), geometryNormal, pow4(material.roughness)));
radiance += paperFoil * foilRoom(transformDirectionByInverseViewMatrix(foilReflection, viewMatrix));
`;

const FRAGMENT_CRINKLE = /* glsl */ `
vec3 crinkleNormal = texture2D(uCrinkle, vMapUv).xyz * 2.0 - 1.0;
normal = normalize(mix(normal, normalize(tbn * crinkleNormal), paperFoil));
`;

function injectPaper(shader: WebGLProgramParametersWithUniforms, uniforms: Record<string, IUniform>): void {
  Object.assign(shader.uniforms, uniforms);
  shader.vertexShader = shader.vertexShader
    .replace("#include <common>", `#include <common>\n${VERTEX_PARS}`)
    .replace("#include <begin_vertex>", `#include <begin_vertex>\n${VERTEX_MAIN}`);
  shader.fragmentShader = shader.fragmentShader
    .replace("#include <common>", `#include <common>\n${FRAGMENT_PARS}`)
    .replace("#include <map_fragment>", FRAGMENT_PAPER)
    .replace("#include <roughnessmap_fragment>", "float roughnessFactor = mix(roughness, 0.3, paperFoil);")
    .replace("#include <metalnessmap_fragment>", "float metalnessFactor = mix(metalness, 0.75, paperFoil);")
    .replace("#include <lights_fragment_maps>", `#include <lights_fragment_maps>\n${FRAGMENT_FOIL_ROOM}`)
    .replace("#include <emissivemap_fragment>", `#include <emissivemap_fragment>\n${FRAGMENT_BACKLIGHT}`)
    .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${FRAGMENT_CRINKLE}`);
}

function createFibreTexture(): Texture {
  const size = 128;
  const random = createRandom(0xf1b3);
  const fine = tileableNoise(size, 32, random);
  const mid = tileableNoise(size, 8, random);
  const broad = tileableNoise(size, 4, random);
  const speck = tileableNoise(size, 64, random);
  const canvas = createCanvas(size);
  const ctx = context2d(canvas, true);
  const image = ctx.createImageData(size, size);
  for (let i = 0; i < size * size; i += 1) {
    image.data[i * 4] = Math.min(255, (fine[i] * 0.7 + speck[i] * 0.3) * 255);
    image.data[i * 4 + 1] = mid[i] * 255;
    image.data[i * 4 + 2] = broad[i] * 255;
    image.data[i * 4 + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  const texture = new CanvasTexture(canvas);
  texture.wrapS = RepeatWrapping;
  texture.wrapT = RepeatWrapping;
  texture.colorSpace = NoColorSpace;
  return texture;
}

function wrapLength(y: number, z: number, frontFace: boolean): number {
  const r = BOX_RADIUS;
  const a = BOX_HEIGHT / 2 - r;
  const b = BOX_DEPTH / 2 - r;
  const q = (Math.PI * r) / 2;
  const slack = 1e-6;
  if (Math.abs(y) <= a + slack) return z >= 0 ? y + a : 2 * a + 2 * q + 2 * b + (a - y);
  if (Math.abs(z) <= b + slack) return y >= 0 ? 2 * a + q + (b - z) : 4 * a + 3 * q + 2 * b + (z + b);
  if (y > 0 && z > 0) return 2 * a + r * Math.atan2(y - a, z - b);
  if (y > 0) return 2 * a + q + 2 * b + r * Math.atan2(-(z + b), y - a);
  if (z < 0) return 4 * a + 2 * q + 2 * b + r * Math.atan2(-(y + a), -(z + b));
  // The wrap restarts on this arc, so the front face measures it below zero to keep its triangles off the seam.
  const arc = r * Math.atan2(z - b, -(y + a));
  return frontFace ? arc - q : 4 * a + 3 * q + 4 * b + arc;
}

function createBoxGeometry(): BufferGeometry {
  const geometry = new RoundedBoxGeometry(BOX_WIDTH, BOX_HEIGHT, BOX_DEPTH, 4, BOX_RADIUS);
  const position = geometry.getAttribute("position");
  const uv = geometry.getAttribute("uv");
  // RoundedBoxGeometry keeps BoxGeometry's face order (+x, -x, +y, -y, +z, -z) with equal vertex counts per face.
  const perSide = position.count / 6;
  for (let i = 0; i < position.count; i += 1) {
    const side = Math.floor(i / perSide);
    const x = position.getX(i);
    const y = position.getY(i);
    const z = position.getZ(i);
    if (side === 0) uv.setXY(i, -z / PAPER_TILE, y / PAPER_TILE);
    else if (side === 1) uv.setXY(i, z / PAPER_TILE, y / PAPER_TILE);
    else uv.setXY(i, x / PAPER_TILE, wrapLength(y, z, side === 4) / PAPER_TILE);
  }
  uv.needsUpdate = true;
  return geometry;
}

class StripBuilder {
  readonly positions: number[] = [];
  readonly normals: number[] = [];
  readonly uvs: number[] = [];
  readonly indices: number[] = [];

  get vertexCount(): number {
    return this.positions.length / 3;
  }

  vertex(p: Vector3, n: Vector3, u: number, v: number): void {
    this.positions.push(p.x, p.y, p.z);
    this.normals.push(n.x, n.y, n.z);
    this.uvs.push(u, v);
  }

  build(): BufferGeometry {
    const geometry = new BufferGeometry();
    geometry.setAttribute("position", new Float32BufferAttribute(this.positions, 3));
    geometry.setAttribute("normal", new Float32BufferAttribute(this.normals, 3));
    geometry.setAttribute("uv", new Float32BufferAttribute(this.uvs, 2));
    geometry.setIndex(this.indices);
    return geometry;
  }
}

function roundedLoop(halfA: number, halfB: number, radius: number, arcSteps: number): { points: Vector2[]; normals: Vector2[] } {
  const points: Vector2[] = [];
  const normals: Vector2[] = [];
  const corners = [
    [halfA - radius, halfB - radius, 0],
    [-(halfA - radius), halfB - radius, Math.PI / 2],
    [-(halfA - radius), -(halfB - radius), Math.PI],
    [halfA - radius, -(halfB - radius), (Math.PI * 3) / 2],
  ];
  for (const [cx, cy, start] of corners) {
    for (let k = 0; k <= arcSteps; k += 1) {
      const angle = start + (k / arcSteps) * (Math.PI / 2);
      const n = new Vector2(Math.cos(angle), Math.sin(angle));
      normals.push(n);
      points.push(new Vector2(cx + n.x * radius, cy + n.y * radius));
    }
  }
  return { points, normals };
}

function appendBand(builder: StripBuilder, axis: "x" | "z", lift: number): void {
  const halfA = axis === "x" ? BOX_HEIGHT / 2 + lift : BOX_WIDTH / 2 + lift;
  const halfB = axis === "x" ? BOX_DEPTH / 2 + lift : BOX_HEIGHT / 2 + lift;
  const { points, normals } = roundedLoop(halfA, halfB, BOX_RADIUS + lift, 6);
  const start = builder.vertexCount;
  const half = RIBBON_WIDTH / 2;
  const p = new Vector3();
  const n = new Vector3();
  let travelled = 0;
  for (let i = 0; i <= points.length; i += 1) {
    const point = points[i % points.length];
    const normal = normals[i % normals.length];
    if (i > 0) travelled += point.distanceTo(points[i - 1]);
    for (const side of [-1, 1]) {
      if (axis === "x") {
        p.set(side * half, point.x, point.y);
        n.set(0, normal.x, normal.y);
      } else {
        p.set(point.x, point.y, side * half);
        n.set(normal.x, normal.y, 0);
      }
      builder.vertex(p, n, side < 0 ? 0 : 1, travelled / RIBBON_WIDTH / 2);
    }
  }
  for (let i = 0; i < points.length; i += 1) {
    const a = start + i * 2;
    builder.indices.push(a, a + 2, a + 1, a + 1, a + 2, a + 3);
  }
}

interface StripSample {
  point: Vector3;
  side: Vector3;
}

function appendStrip(builder: StripBuilder, samples: StripSample[], width: number, notch: number): void {
  const start = builder.vertexCount;
  const tangent = new Vector3();
  const normal = new Vector3();
  const p = new Vector3();
  let travelled = 0;
  for (let i = 0; i < samples.length; i += 1) {
    const prev = samples[Math.max(0, i - 1)].point;
    const next = samples[Math.min(samples.length - 1, i + 1)].point;
    tangent.subVectors(next, prev).normalize();
    const { point, side } = samples[i];
    normal.crossVectors(side, tangent).normalize();
    if (i > 0) travelled += point.distanceTo(samples[i - 1].point);
    const last = i === samples.length - 1;
    for (const offset of [-0.5, 0, 0.5]) {
      p.copy(point).addScaledVector(side, offset * width);
      if (last && offset === 0) p.addScaledVector(tangent, -notch);
      builder.vertex(p, normal, offset + 0.5, travelled / width / 2);
    }
  }
  for (let i = 0; i < samples.length - 1; i += 1) {
    for (let k = 0; k < 2; k += 1) {
      const a = start + i * 3 + k;
      builder.indices.push(a, a + 1, a + 3, a + 1, a + 4, a + 3);
    }
  }
}

function bowLoop(direction: number, lean: number): StripSample[] {
  const out = new Vector3(Math.cos(direction), 0, Math.sin(direction));
  const side = new Vector3(0, 1, 0).cross(out).normalize();
  const up = new Vector3(0, 1, 0).addScaledVector(out, lean).normalize();
  const samples: StripSample[] = [];
  const steps = 34;
  const reach = 0.25;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const turn = Math.PI * 2 * t;
    const away = (reach * (1 - Math.cos(turn))) / 2;
    const pinch = 0.5 + 0.5 * ((1 - Math.cos(turn)) / 2);
    const height = 0.085 + 0.095 * Math.sin(turn) * pinch - 0.04 * (away / reach);
    samples.push({ point: new Vector3().addScaledVector(out, away).addScaledVector(up, height), side: side.clone() });
  }
  return samples;
}

function bowTail(direction: number, length: number): StripSample[] {
  const out = new Vector3(Math.cos(direction), 0, Math.sin(direction));
  const across = new Vector3(0, 1, 0).cross(out).normalize();
  const samples: StripSample[] = [];
  const steps = 14;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const height = 0.05 * (1 - t) * (1 - t) + 0.006 + 0.012 * Math.sin(Math.PI * t) * (1 - t);
    const sway = 0.022 * Math.sin(Math.PI * t * 1.3);
    const twist = 0.25 * Math.sin(Math.PI * t);
    const side = across.clone().multiplyScalar(Math.cos(twist)).addScaledVector(new Vector3(0, 1, 0), Math.sin(twist) * 0.4).normalize();
    samples.push({ point: new Vector3().addScaledVector(out, 0.03 + t * length).addScaledVector(across, sway).setY(height), side });
  }
  return samples;
}

function appendKnot(builder: StripBuilder): void {
  const knot = new RoundedBoxGeometry(0.11, 0.08, 0.125, 2, 0.034);
  knot.rotateY(0.18);
  knot.translate(0, 0.05, 0);
  const position = knot.getAttribute("position");
  const normal = knot.getAttribute("normal");
  const uv = knot.getAttribute("uv");
  const start = builder.vertexCount;
  const p = new Vector3();
  const n = new Vector3();
  for (let i = 0; i < position.count; i += 1) {
    builder.vertex(p.fromBufferAttribute(position, i), n.fromBufferAttribute(normal, i), uv.getX(i), uv.getY(i) * 0.5);
    builder.indices.push(start + i);
  }
  knot.dispose();
}

function createBowGeometry(): BufferGeometry {
  const builder = new StripBuilder();
  appendStrip(builder, bowLoop(Math.PI + 0.16, 0.32), 0.112, 0);
  appendStrip(builder, bowLoop(-0.12, 0.32), 0.112, 0);
  appendStrip(builder, bowTail(Math.PI / 2 + 0.62, 0.3), 0.1, 0.034);
  appendStrip(builder, bowTail(Math.PI / 2 - 0.5, 0.28), 0.1, 0.034);
  appendKnot(builder);
  const geometry = builder.build();
  geometry.translate(0, BOX_HEIGHT / 2 + 0.008, 0);
  return geometry;
}

function createBandsGeometry(): BufferGeometry {
  const builder = new StripBuilder();
  appendBand(builder, "x", 0.0035);
  appendBand(builder, "z", 0.0075);
  return builder.build();
}

export interface PaperPiece {
  readonly pivot: Group;
  readonly mesh: Mesh;
  readonly material: MeshStandardMaterial;
  readonly centroid: Vector3;
  readonly seed: Vector2;
  readonly curl: IUniform<number>;
}

export class Parcel {
  readonly root = new Group();
  readonly body = new Group();
  readonly ribbon = new Group();
  readonly box: Mesh;
  readonly bands: Mesh;
  readonly bow: Mesh;
  readonly outgoing = new Group();
  readonly pieces: PaperPiece[] = [];
  private readonly shared: SharedUniforms;
  private readonly reveal: IUniform<number> = { value: 0 };
  private readonly paperMaterial: MeshStandardMaterial;
  private readonly ribbonMaterial: MeshPhysicalMaterial;
  private readonly outgoingMaterial: MeshPhysicalMaterial;
  private readonly boxGeometry: BufferGeometry;
  private readonly bandsGeometry: BufferGeometry;
  private readonly bowGeometry: BufferGeometry;
  private readonly fibre: Texture;
  private readonly library: PaperLibrary;
  outer: Paper;
  inner: Paper;

  constructor(library: PaperLibrary, tearMask: Texture) {
    this.library = library;
    this.fibre = createFibreTexture();
    this.outer = library.placeholder;
    this.inner = library.placeholder;
    const face = faceUvTransform();
    this.shared = {
      uInnerMap: { value: this.inner.texture },
      uTearMask: { value: tearMask },
      uFibre: { value: this.fibre },
      uCrinkle: { value: library.grain },
      uOuterFoil: { value: 0 },
      uInnerFoil: { value: 0 },
      uRibbon: { value: 1 },
      uFaceRight: { value: face.right },
      uFaceUp: { value: face.up },
      uFaceOffset: { value: new Vector2(face.offsetU, face.offsetV) },
      uFaceDir: { value: new Vector3() },
      uShadowShift: { value: new Vector2(0.008, 0.014) },
      uPaperBack: { value: new Color(PAPER_BACK) },
    };
    this.shared.uFaceDir.value.copy(face.right).cross(face.up).normalize();

    this.boxGeometry = createBoxGeometry();
    this.bandsGeometry = createBandsGeometry();
    this.bowGeometry = createBowGeometry();

    this.paperMaterial = this.createPaperMaterial({ uReveal: this.reveal }, false);
    this.box = new Mesh(this.boxGeometry, this.paperMaterial);

    this.ribbonMaterial = new MeshPhysicalMaterial({
      color: 0xffffff,
      map: library.satin,
      roughness: 0.42,
      metalness: 0,
      sheen: 0.55,
      sheenRoughness: 0.34,
      sheenColor: new Color(0xffffff),
      side: DoubleSide,
    });
    this.outgoingMaterial = this.ribbonMaterial.clone();
    this.outgoingMaterial.transparent = true;
    this.bands = new Mesh(this.bandsGeometry, this.ribbonMaterial);
    this.bow = new Mesh(this.bowGeometry, this.ribbonMaterial);
    this.ribbon.add(this.bands, this.bow);

    const outgoingBands = new Mesh(this.bandsGeometry, this.outgoingMaterial);
    const outgoingBow = new Mesh(this.bowGeometry, this.outgoingMaterial);
    outgoingBands.name = "bands";
    outgoingBow.name = "bow";
    this.outgoing.add(outgoingBands, outgoingBow);
    this.outgoing.visible = false;

    for (let i = 0; i < PIECE_COUNT; i += 1) {
      const curl = { value: 0 };
      const centroid = new Vector3();
      const material = this.createPaperMaterial({ uReveal: { value: 0 }, uPiece: { value: i }, uSeeds: { value: PIECE_SEEDS }, uCurl: curl, uCentroid: { value: centroid } }, true);
      material.transparent = true;
      material.side = DoubleSide;
      const pivot = new Group();
      const mesh = new Mesh(this.boxGeometry, material);
      mesh.frustumCulled = false;
      pivot.add(mesh);
      pivot.visible = false;
      this.pieces.push({ pivot, mesh, material, centroid, seed: PIECE_SEEDS[i], curl });
      this.body.add(pivot);
    }

    this.body.add(this.box, this.ribbon, this.outgoing);
    this.root.add(this.body);
    this.applyPapers();
  }

  setRevealed(amount: number): void {
    this.reveal.value = amount;
  }

  setPapers(outer: Paper, inner: Paper): void {
    this.outer = outer;
    this.inner = inner;
    this.applyPapers();
  }

  private applyPapers(): void {
    this.paperMaterial.map = this.outer.texture;
    for (const piece of this.pieces) piece.material.map = this.outer.texture;
    this.shared.uInnerMap.value = this.inner.texture;
    this.shared.uOuterFoil.value = this.outer.foil ? 1 : 0;
    this.shared.uInnerFoil.value = this.inner.foil ? 1 : 0;
    if (this.outer.foil || this.inner.foil) this.shared.uCrinkle.value = this.library.crinkle;
    this.setRibbon(this.outer.ribbon);
  }

  setRibbon(color: Color | null): void {
    this.ribbon.visible = color !== null;
    this.shared.uRibbon.value = color ? 1 : 0;
    if (color) {
      this.ribbonMaterial.color.copy(color);
      this.ribbonMaterial.sheenColor.copy(color).lerp(WHITE, 0.3);
    }
  }

  prepareOutgoingRibbon(): void {
    this.outgoingMaterial.color.copy(this.ribbonMaterial.color);
    this.outgoingMaterial.sheenColor.copy(this.ribbonMaterial.sheenColor);
    this.outgoingMaterial.opacity = 1;
    this.outgoing.visible = this.ribbon.visible;
    for (const child of this.outgoing.children) {
      child.position.set(0, 0, 0);
      child.rotation.set(0, 0, 0);
      child.scale.set(1, 1, 1);
    }
  }

  setOutgoingOpacity(opacity: number): void {
    this.outgoingMaterial.opacity = opacity;
  }

  private createPaperMaterial(extra: Record<string, IUniform>, piece: boolean): MeshStandardMaterial {
    const material = new MeshStandardMaterial({
      color: 0xffffff,
      map: this.outer.texture,
      normalMap: this.library.grain,
      normalScale: new Vector2(0.14, 0.14),
      roughness: 0.86,
      metalness: 0,
    });
    material.defines = piece ? { PAPER_PIECE: "", PIECE_COUNT, RIBBON_HALF: (RIBBON_WIDTH / 2).toFixed(4) } : { RIBBON_HALF: (RIBBON_WIDTH / 2).toFixed(4) };
    const uniforms: Record<string, IUniform> = { ...this.shared, ...extra };
    material.onBeforeCompile = (shader) => injectPaper(shader, uniforms);
    return material;
  }

  dispose(): void {
    this.boxGeometry.dispose();
    this.bandsGeometry.dispose();
    this.bowGeometry.dispose();
    this.paperMaterial.dispose();
    this.ribbonMaterial.dispose();
    this.outgoingMaterial.dispose();
    for (const piece of this.pieces) piece.material.dispose();
    this.fibre.dispose();
  }
}
