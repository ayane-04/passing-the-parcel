import { Quaternion, Vector3 } from "three";
import { easeInOutCubic, smoothstep } from "./motion.ts";
import type { Parcel } from "./parcel.ts";
import { FACE_DIR, FACE_RIGHT, FACE_UNITS, FACE_UP, surfaceFromFace } from "./shape.ts";

const UP = new Vector3(0, 1, 0);

interface PieceFlight {
  velocity: Vector3;
  axis: Vector3;
  flutterAxis: Vector3;
  spin: number;
  phase: number;
}

export class Peel {
  readonly promise: Promise<void>;
  readonly settle: () => void;
  private readonly parcel: Parcel;
  private readonly duration: number;
  private readonly flights: PieceFlight[] = [];
  private readonly gravity: Vector3;
  private readonly flutter = new Quaternion();
  private elapsed = 0;

  constructor(parcel: Parcel, viewUp: Vector3, scale: number, reducedMotion: boolean) {
    let settle: () => void = () => undefined;
    this.promise = new Promise<void>((resolve) => {
      settle = resolve;
    });
    this.settle = settle;
    this.parcel = parcel;
    this.duration = reducedMotion ? 0.32 : 1;
    parcel.root.updateMatrixWorld(true);
    const toLocal = parcel.body.getWorldQuaternion(new Quaternion()).invert();
    this.gravity = viewUp.clone().multiplyScalar(-1.2).addScaledVector(UP, -6).applyQuaternion(toLocal).divideScalar(Math.max(0.3, scale));
    parcel.pieces.forEach((piece, i) => {
      surfaceFromFace(piece.seed.x * FACE_UNITS, (1 - piece.seed.y) * FACE_UNITS, piece.centroid);
      piece.pivot.position.copy(piece.centroid);
      piece.pivot.quaternion.identity();
      piece.pivot.scale.setScalar(1);
      piece.curl.value = 0;
      piece.mesh.position.copy(piece.centroid).negate();
      piece.material.opacity = 1;
      piece.pivot.visible = true;
      const outward = new Vector3()
        .addScaledVector(FACE_RIGHT, piece.seed.x - 0.5)
        .addScaledVector(FACE_UP, piece.seed.y - 0.5);
      if (outward.lengthSq() < 1e-4) outward.copy(FACE_UP);
      outward.normalize();
      this.flights.push({
        velocity: outward.clone().multiplyScalar(0.7 + (i % 3) * 0.12).addScaledVector(FACE_UP, 0.35).addScaledVector(FACE_DIR, 0.25),
        axis: new Vector3().crossVectors(FACE_DIR, outward).normalize(),
        flutterAxis: outward,
        spin: (i % 2 === 0 ? 1 : -1) * (1.3 + i * 0.18),
        phase: i * 1.9,
      });
    });
    parcel.prepareOutgoingRibbon();
    parcel.setRevealed(1);
    parcel.setRibbon(parcel.inner.ribbon);
  }

  get progress(): number {
    return Math.min(1, this.elapsed / this.duration);
  }

  update(dt: number, reducedMotion: boolean): boolean {
    this.elapsed += dt;
    const t = this.progress;
    const time = this.elapsed;
    this.parcel.pieces.forEach((piece, i) => {
      const motion = this.flights[i];
      if (reducedMotion) {
        piece.material.opacity = 1 - t;
        return;
      }
      piece.pivot.position.copy(piece.centroid).addScaledVector(motion.velocity, time).addScaledVector(this.gravity, 0.5 * time * time);
      piece.pivot.quaternion.setFromAxisAngle(motion.axis, motion.spin * time).multiply(this.flutter.setFromAxisAngle(motion.flutterAxis, Math.sin(time * 9 + motion.phase) * 0.35 * t));
      piece.pivot.scale.setScalar(1 - 0.38 * easeInOutCubic(t));
      piece.curl.value = 1.3 * Math.pow(t, 0.7);
      piece.material.opacity = 1 - smoothstep(0.35, 0.85, t);
    });
    const bow = this.parcel.outgoing.getObjectByName("bow");
    const bands = this.parcel.outgoing.getObjectByName("bands");
    if (bow && bands && !reducedMotion) {
      bow.position
        .set(0, 0, 0)
        .addScaledVector(FACE_UP, 1.5 * time - 1.3 * time * time)
        .addScaledVector(FACE_RIGHT, 0.45 * time)
        .addScaledVector(FACE_DIR, -0.4 * time);
      bow.rotation.set(0, 5 * time, 1.4 * time);
      bands.scale.setScalar(1 + 0.18 * t);
    }
    this.parcel.setOutgoingOpacity(1 - (reducedMotion ? t : smoothstep(0.15, 0.6, t)));
    return t < 1;
  }

  end(): void {
    for (const piece of this.parcel.pieces) piece.pivot.visible = false;
    this.parcel.outgoing.visible = false;
  }
}
