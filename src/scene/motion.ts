export function clamp(value: number, min: number, max: number): number {
  return value < min ? min : value > max ? max : value;
}

export function lerp(from: number, to: number, t: number): number {
  return from + (to - from) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

export function easeOutBack(t: number, overshoot = 1.6): number {
  const c = overshoot + 1;
  return 1 + c * Math.pow(t - 1, 3) + overshoot * Math.pow(t - 1, 2);
}

export function wrapAngle(angle: number): number {
  const turn = Math.PI * 2;
  return angle - turn * Math.floor((angle + Math.PI) / turn);
}

export function damp(current: number, target: number, rate: number, dt: number): number {
  return lerp(current, target, 1 - Math.exp(-rate * dt));
}

export interface Spring {
  value: number;
  velocity: number;
}

export function spring(value = 0): Spring {
  return { value, velocity: 0 };
}

export function stepSpring(s: Spring, target: number, stiffness: number, damping: number, dt: number): void {
  const steps = Math.max(1, Math.ceil(dt / (1 / 240)));
  const h = dt / steps;
  for (let i = 0; i < steps; i += 1) {
    const accel = -stiffness * (s.value - target) - damping * s.velocity;
    s.velocity += accel * h;
    s.value += s.velocity * h;
  }
}

export function springAtRest(s: Spring, target: number, epsilon = 1e-3): boolean {
  return Math.abs(s.value - target) < epsilon && Math.abs(s.velocity) < epsilon * 10;
}

export interface Tween {
  from: number;
  to: number;
  elapsed: number;
  duration: number;
}

export function tween(value: number): Tween {
  return { from: value, to: value, elapsed: 0, duration: 0 };
}

export function retarget(t: Tween, to: number, duration: number, current: number): void {
  t.from = current;
  t.to = to;
  t.elapsed = 0;
  t.duration = duration;
}

export function advance(t: Tween, dt: number): boolean {
  if (t.elapsed >= t.duration) return false;
  t.elapsed = Math.min(t.duration, t.elapsed + dt);
  return true;
}

function tweenProgress(t: Tween): number {
  return t.duration <= 0 ? 1 : t.elapsed / t.duration;
}

export function tweenValue(t: Tween, ease: (x: number) => number): number {
  return lerp(t.from, t.to, ease(tweenProgress(t)));
}
