import { Vector3 } from "three";
import { clamp, damp, easeInOutCubic, lerp, wrapAngle } from "./motion.ts";

const UP = new Vector3(0, 1, 0);

export interface SeatSpots {
  has(id: string): boolean;
  spot(id: string | null, out: Vector3): Vector3;
  facing(id: string | null, fallback: number): number;
}

interface Hop {
  from: Vector3;
  control: Vector3;
  target: string | null;
  elapsed: number;
  duration: number;
  yawFrom: number;
  yawTo: number;
}

export class ParcelPath {
  readonly point = new Vector3();
  readonly velocity = new Vector3();
  yaw = 0;
  leanX = 0;
  leanZ = 0;
  landing = -1;
  private hop: Hop | null = null;
  private snapping = true;
  private readonly end = new Vector3();
  private readonly scratch = new Vector3();

  get flying(): boolean {
    return this.hop !== null;
  }

  snap(): void {
    this.hop = null;
    this.velocity.set(0, 0, 0);
    this.snapping = true;
  }

  snapWhenResting(): void {
    this.snapping = true;
  }

  launch(to: string | null, from: string | undefined, seats: SeatSpots, reach: number): void {
    const end = seats.spot(to, this.end);
    if (from !== undefined && seats.has(from)) {
      const fromSpot = seats.spot(from, this.scratch);
      const headingThere = this.hop !== null && this.hop.target === from;
      if (!headingThere && this.point.distanceTo(fromSpot) > 0.25) {
        this.point.copy(fromSpot);
        this.hop = null;
        this.velocity.set(0, 0, 0);
      }
    }
    const start = this.point.clone();
    const distance = Math.hypot(end.x - start.x, end.z - start.z);
    const duration = 0.36 + 0.14 * clamp(distance / reach, 0, 1);
    const arc = clamp(0.3 + distance * 0.11, 0.34, 0.95);
    const control = new Vector3();
    if (this.hop && this.velocity.lengthSq() > 0.04) {
      control.copy(start).addScaledVector(this.velocity, duration / 2);
      control.y = clamp(control.y, start.y + arc * 0.5, arc * 2.4);
    } else {
      control.addVectors(start, end).multiplyScalar(0.5);
      control.y = arc * 2;
    }
    const yawTo = seats.facing(to, this.yaw);
    this.hop = { from: start, control, target: to, elapsed: 0, duration, yawFrom: this.yaw, yawTo: this.yaw + wrapAngle(yawTo - this.yaw) };
  }

  update(dt: number, holder: string | null, seats: SeatSpots, lean: boolean): boolean {
    this.landing = -1;
    const hop = this.hop;
    if (!hop) {
      this.leanX = 0;
      this.leanZ = 0;
      const spot = seats.spot(holder, this.end);
      const yaw = seats.facing(holder, this.yaw);
      if (this.snapping) {
        this.point.copy(spot);
        this.yaw = yaw;
        this.snapping = false;
        return false;
      }
      if (this.point.distanceToSquared(spot) <= 1e-6 && Math.abs(wrapAngle(yaw - this.yaw)) <= 1e-4) return false;
      this.point.x = damp(this.point.x, spot.x, 10, dt);
      this.point.z = damp(this.point.z, spot.z, 10, dt);
      this.point.y = damp(this.point.y, 0, 10, dt);
      this.yaw += wrapAngle(yaw - this.yaw) * (1 - Math.exp(-10 * dt));
      return true;
    }
    hop.elapsed += dt;
    const t = Math.min(1, hop.elapsed / hop.duration);
    const end = seats.spot(hop.target, this.end);
    const u = 1 - t;
    this.point
      .copy(hop.from)
      .multiplyScalar(u * u)
      .addScaledVector(hop.control, 2 * u * t)
      .addScaledVector(end, t * t);
    this.velocity
      .subVectors(hop.control, hop.from)
      .multiplyScalar(2 * u)
      .addScaledVector(this.scratch.subVectors(end, hop.control), 2 * t)
      .divideScalar(hop.duration);
    this.yaw = lerp(hop.yawFrom, hop.yawTo, easeInOutCubic(t));
    const local = this.scratch.set(this.velocity.x, 0, this.velocity.z).applyAxisAngle(UP, -this.yaw);
    this.leanX = lean ? clamp(local.z * 0.05, -0.32, 0.32) * u : 0;
    this.leanZ = lean ? clamp(-local.x * 0.05, -0.32, 0.32) * u : 0;
    if (t >= 1) {
      this.leanX = 0;
      this.leanZ = 0;
      this.landing = Math.abs(this.velocity.y);
      this.point.copy(end);
      this.velocity.set(0, 0, 0);
      this.hop = null;
    }
    return true;
  }
}
