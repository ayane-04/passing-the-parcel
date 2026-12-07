import {
  BackSide,
  CircleGeometry,
  Color,
  DirectionalLight,
  DoubleSide,
  Float32BufferAttribute,
  Mesh,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  PMREMGenerator,
  Scene,
  SphereGeometry,
  SpotLight,
  Vector3,
  type Texture,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from "three";
import { lerp } from "./motion.ts";

const LAMP_COLOR = new Color("#ffe3c8");
const RIM_COLOR = new Color("#c3cdf2");
const PRESENTER_COLOR = new Color("#fff1e3");

export interface LampPose {
  position: Vector3;
  target: Vector3;
  angle: number;
  intensity: number;
}

function lampPose(): LampPose {
  return { position: new Vector3(), target: new Vector3(), angle: 0.8, intensity: 4 };
}

export function heroLamp(centerY: number, out: LampPose = lampPose()): LampPose {
  out.position.set(-1.1, 5.4, 1.1);
  out.target.set(0, centerY * 0.5, 0);
  out.angle = 0.36;
  out.intensity = 6.8;
  return out;
}

export function tableLamp(extent: number, out: LampPose = lampPose()): LampPose {
  const height = Math.max(3.5, extent * 1.45);
  out.position.set(-extent * 0.12, height, -extent * 0.1);
  out.target.set(0, 0, 0);
  out.angle = Math.min(1.25, Math.atan((extent * 1.12) / height));
  out.intensity = 6.4;
  return out;
}

function roomGradient(y: number): [number, number, number] {
  if (y > 0) return [lerp(0.022, 0.07, y), lerp(0.017, 0.048, y), lerp(0.028, 0.034, y)];
  const t = -y;
  return [lerp(0.022, 0.012, t), lerp(0.017, 0.04, t), lerp(0.028, 0.027, t)];
}

export class LightRig {
  readonly lamp = new SpotLight(LAMP_COLOR, 4, 0, 0.8, 1, 0);
  readonly rim = new DirectionalLight(RIM_COLOR, 0.7);
  readonly presenter = new DirectionalLight(PRESENTER_COLOR, 0);
  private environment: WebGLRenderTarget | null = null;
  private readonly lampTarget = new Object3D();

  constructor(scene: Scene) {
    this.lamp.target = this.lampTarget;
    this.rim.position.set(0.5, 0.75, -1);
    scene.add(this.lamp, this.lampTarget, this.rim, this.rim.target, this.presenter, this.presenter.target);
  }

  buildEnvironment(renderer: WebGLRenderer): Texture {
    this.environment?.dispose();
    const room = new Scene();
    const sphere = new SphereGeometry(10, 32, 16);
    const position = sphere.getAttribute("position");
    const colors: number[] = [];
    for (let i = 0; i < position.count; i += 1) colors.push(...roomGradient(position.getY(i) / 10));
    sphere.setAttribute("color", new Float32BufferAttribute(colors, 3));
    const roomMaterial = new MeshBasicMaterial({ side: BackSide, vertexColors: true });
    const lampGeometry = new CircleGeometry(2.6, 32);
    lampGeometry.rotateX(Math.PI / 2);
    const lampMaterial = new MeshBasicMaterial({ color: new Color(13, 9.4, 6.4), side: DoubleSide });
    const lampDisc = new Mesh(lampGeometry, lampMaterial);
    lampDisc.position.set(-1, 7, -1);
    const rimGeometry = new PlaneGeometry(9, 3.4);
    const rimMaterial = new MeshBasicMaterial({ color: new Color(0.5, 0.56, 0.85) });
    const rimPanel = new Mesh(rimGeometry, rimMaterial);
    rimPanel.position.set(2.5, 2.4, -8.5);
    const bounceGeometry = new PlaneGeometry(12, 6);
    const bounceMaterial = new MeshBasicMaterial({ color: new Color(0.62, 0.42, 0.24), side: DoubleSide });
    const bounce = new Mesh(bounceGeometry, bounceMaterial);
    bounce.position.set(-1, 4.5, 8.5);
    bounce.lookAt(0, 0, 0);
    room.add(new Mesh(sphere, roomMaterial), lampDisc, rimPanel, bounce);
    const generator = new PMREMGenerator(renderer);
    this.environment = generator.fromScene(room, 0.03);
    generator.dispose();
    for (const disposable of [sphere, roomMaterial, lampGeometry, lampMaterial, rimGeometry, rimMaterial, bounceGeometry, bounceMaterial]) disposable.dispose();
    return this.environment.texture;
  }

  forgetEnvironment(): void {
    this.environment = null;
  }

  setLamp(from: LampPose, to: LampPose, t: number): void {
    this.lamp.position.lerpVectors(from.position, to.position, t);
    this.lampTarget.position.lerpVectors(from.target, to.target, t);
    this.lamp.angle = lerp(from.angle, to.angle, t);
    this.lamp.intensity = lerp(from.intensity, to.intensity, t);
  }

  // Fades by intensity only: toggling visibility changes the light count and recompiles every lit material.
  setPresenter(viewer: Object3D, strength: number): void {
    this.presenter.intensity = strength * 2.2;
    this.presenter.position.set(-0.55, 0.8, 0.7).applyQuaternion(viewer.quaternion).add(viewer.position);
    this.presenter.target.position.set(0, 0, -3).applyQuaternion(viewer.quaternion).add(viewer.position);
  }

  dispose(): void {
    this.environment?.dispose();
    this.environment = null;
    this.lamp.dispose();
    this.rim.dispose();
    this.presenter.dispose();
  }
}
