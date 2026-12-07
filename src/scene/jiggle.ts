import type { Object3D } from "three";
import { clamp, spring, springAtRest, stepSpring } from "./motion.ts";
import { BOX_HEIGHT } from "./shape.ts";

export type Nudge = "catch" | "reject" | "hurry" | "poke";

export class Jiggle {
  private readonly squash = spring();
  private readonly tiltX = spring();
  private readonly tiltZ = spring();
  private readonly shake = spring();
  private hurryTime = -1;
  private catchWait = -1;

  nudge(kind: Nudge): void {
    if (kind === "catch") {
      this.catchWait = 0;
    } else if (kind === "reject") {
      this.shake.velocity += 9;
      this.squash.velocity -= 0.5;
    } else if (kind === "hurry") {
      this.hurryTime = 0;
      this.squash.velocity -= 0.8;
    } else {
      const angle = Math.random() * Math.PI * 2;
      this.squash.velocity -= 2.4;
      this.tiltX.velocity += Math.cos(angle) * 2.6;
      this.tiltZ.velocity += Math.sin(angle) * 2.6;
    }
  }

  land(impact: number): void {
    this.squash.velocity -= 1.6 + impact * 0.35;
    if (this.catchWait >= 0) {
      this.squash.velocity -= 1.8;
      this.catchWait = -1;
    }
  }

  press(depth: number): void {
    this.squash.velocity -= depth;
  }

  flick(): void {
    this.squash.velocity -= 1.4;
    this.tiltX.velocity -= 0.8;
  }

  tug(dx: number, dy: number, strength: number): void {
    const length = Math.hypot(dx, dy) || 1;
    this.tiltZ.velocity += clamp((-dx / length) * strength, -1.2, 1.2);
    this.tiltX.velocity += clamp((dy / length) * strength, -1.2, 1.2);
    this.squash.velocity -= strength * 0.25;
  }

  update(dt: number, leanX: number, leanZ: number, flying: boolean): boolean {
    if (this.catchWait >= 0) {
      this.catchWait += dt;
      if (!flying && this.catchWait > 0.1) {
        this.squash.velocity -= 2.2;
        this.catchWait = -1;
      }
    }
    let wiggle = 0;
    if (this.hurryTime >= 0) {
      this.hurryTime += dt;
      const fade = 1 - this.hurryTime / 0.95;
      if (fade <= 0) this.hurryTime = -1;
      else wiggle = Math.sin(this.hurryTime * Math.PI * 2 * 4.2) * 0.17 * fade;
    }
    stepSpring(this.squash, 0, 320, 12, dt);
    stepSpring(this.tiltX, leanX, 170, 9, dt);
    stepSpring(this.tiltZ, leanZ + wiggle, 170, 9, dt);
    stepSpring(this.shake, 0, 900, 15, dt);
    return (
      this.hurryTime >= 0 ||
      this.catchWait >= 0 ||
      !springAtRest(this.squash, 0) ||
      !springAtRest(this.tiltX, leanX) ||
      !springAtRest(this.tiltZ, leanZ) ||
      !springAtRest(this.shake, 0)
    );
  }

  apply(body: Object3D): void {
    const stretch = 1 + this.squash.value;
    const spread = 1 - this.squash.value * 0.55;
    body.scale.set(spread, stretch, spread);
    body.position.set(0, -(BOX_HEIGHT / 2) * (1 - stretch), 0);
    body.rotation.set(this.tiltX.value, this.shake.value, this.tiltZ.value);
  }

  settle(): void {
    for (const s of [this.squash, this.tiltX, this.tiltZ, this.shake]) {
      s.value = 0;
      s.velocity = 0;
    }
    this.hurryTime = -1;
    this.catchWait = -1;
  }
}
