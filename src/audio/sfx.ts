import { between, pick } from "./random.ts";
import { clamp, hiss, tone, wet, type SfxRig } from "./synth.ts";
import type { SfxName } from "./types.ts";

export type SfxPlayer = (name: SfxName, when: number) => void;

type Effect = (rig: SfxRig, when: number) => void;

function bus(rig: SfxRig, level: number, reverb: number, pan = 0): StereoPannerNode {
  const out = rig.ctx.createGain();
  out.gain.value = level;
  wet(rig, out, reverb);
  const panner = rig.ctx.createStereoPanner();
  panner.pan.value = pan;
  panner.connect(out);
  return panner;
}

const pass: Effect = (rig, when) => {
  const length = between(rig.rand, 0.17, 0.23);
  const rising = rig.rand() < 0.5;
  const low = between(rig.rand, 450, 700);
  const high = between(rig.rand, 2000, 3000);
  const side = rig.rand() < 0.5 ? -1 : 1;
  const out = bus(rig, 1, 0.15);
  out.pan.setValueAtTime(-0.5 * side, when);
  out.pan.linearRampToValueAtTime(0.5 * side, when + length);
  hiss(rig, out, {
    when,
    duration: length,
    filter: "bandpass",
    freq: rising ? low : high,
    endFreq: rising ? high : low,
    q: 1.3,
    peak: 1.1,
    attack: 0.08,
    decay: 0.02,
  });
};

const catchPaper: Effect = (rig, when) => {
  const pitch = between(rig.rand, 0.9, 1.1);
  const out = bus(rig, 0.7, 0.12, between(rig.rand, -0.2, 0.2));
  tone(rig.ctx, out, { when, freq: 210 * pitch, glideTo: 96 * pitch, glideTime: 0.07, peak: 0.42, decay: 0.035 });
  tone(rig.ctx, out, { when, freq: 420 * pitch, glideTo: 192 * pitch, glideTime: 0.07, peak: 0.16, decay: 0.025 });
  hiss(rig, out, { when, duration: 0.08, filter: "lowpass", freq: 1100, q: 0.7, peak: 0.55, decay: 0.02 });
  const crinkles = 4 + Math.floor(rig.rand() * 5);
  for (let i = 0; i < crinkles; i++) {
    hiss(rig, out, {
      when: when + 0.012 + rig.rand() * 0.13,
      duration: 0.03,
      filter: "bandpass",
      freq: between(rig.rand, 3000, 7000),
      q: 2.5,
      peak: between(rig.rand, 0.35, 0.9),
      decay: 0.006,
      attack: 0.001,
    });
  }
};

const stop: Effect = (rig, when) => {
  const pitch = between(rig.rand, 0.92, 1.08);
  const out = bus(rig, 0.8, 0.18);
  hiss(rig, out, { when, duration: 0.03, filter: "bandpass", freq: 2600 * pitch, q: 1.2, peak: 1, decay: 0.004, attack: 0.001 });
  tone(rig.ctx, out, { when, freq: 260 * pitch, glideTo: 130 * pitch, glideTime: 0.06, peak: 0.3, decay: 0.05 });
  tone(rig.ctx, out, { when, freq: 520 * pitch, glideTo: 260 * pitch, glideTime: 0.06, peak: 0.22, decay: 0.04 });
  tone(rig.ctx, out, { when, freq: 780 * pitch, glideTo: 390 * pitch, glideTime: 0.06, peak: 0.1, decay: 0.03 });
  hiss(rig, out, { when, duration: 0.3, filter: "bandpass", freq: 740 * pitch, q: 9, peak: 1.4, decay: 0.045 });
  const latch = when + between(rig.rand, 0.05, 0.07);
  hiss(rig, out, { when: latch, duration: 0.03, filter: "bandpass", freq: 2200 * pitch, q: 1.5, peak: 0.6, decay: 0.004, attack: 0.001 });
  tone(rig.ctx, out, { when: latch, freq: 340 * pitch, peak: 0.16, decay: 0.03 });
};

const tear: Effect = (rig, when) => {
  const { ctx, rand } = rig;
  const length = between(rand, 0.12, 0.22);
  const steps = Math.round(length / 0.011);
  const out = bus(rig, 0.8, 0.1, between(rand, -0.3, 0.3));
  const source = ctx.createBufferSource();
  source.buffer = rig.noise;
  const band = ctx.createBiquadFilter();
  band.type = "bandpass";
  band.Q.value = between(rand, 4, 8);
  const high = ctx.createBiquadFilter();
  high.type = "highpass";
  high.frequency.value = 1200;
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, when);
  let freq = between(rand, 2200, 3400);
  band.frequency.setValueAtTime(freq, when);
  for (let step = 0; step < steps; step++) {
    const at = when + (step / steps) * length;
    freq = clamp(freq * between(rand, 0.85, 1.18), 1800, 4800);
    band.frequency.linearRampToValueAtTime(freq, at + length / steps);
    const burst = rand() < 0.25 ? between(rand, 0.1, 0.3) : between(rand, 0.55, 1);
    gain.gain.setTargetAtTime(1.2 * burst * (1 - 0.5 * (step / steps)), at, 0.003);
  }
  gain.gain.setTargetAtTime(0, when + length, 0.01);
  source.connect(band).connect(high).connect(gain).connect(out);
  source.start(when, rand() * (rig.noise.duration - length - 0.1));
  source.stop(when + length + 0.1);
};

const reveal: Effect = (rig, when) => {
  const base = pick(rig.rand, [698.46, 783.99, 880]) * between(rig.rand, 0.998, 1.002);
  const out = bus(rig, 0.95, 0.55, between(rig.rand, -0.1, 0.1));
  const partials = [
    { ratio: 0.5, peak: 0.1, decay: 0.7 },
    { ratio: 1, peak: 0.34, decay: 0.55 },
    { ratio: 2, peak: 0.12, decay: 0.35 },
    { ratio: 3.01, peak: 0.05, decay: 0.25 },
    { ratio: 4.2, peak: 0.03, decay: 0.12 },
  ];
  for (const partial of partials) {
    tone(rig.ctx, out, { when, freq: base * partial.ratio, peak: partial.peak, decay: partial.decay, attack: 0.004 });
  }
};

const PRIZE_ARPEGGIO = [0, 4, 7, 12, 16];
const SPARKLE = [3136, 3520, 3951, 4699, 5274, 6272];

const prize: Effect = (rig, when) => {
  const { ctx, rand } = rig;
  const root = 783.99 * 2 ** (pick(rand, [0, 2, -2]) / 12);
  const out = bus(rig, 0.56, 0.5);
  PRIZE_ARPEGGIO.forEach((interval, index) => {
    const at = when + index * between(rand, 0.075, 0.09);
    const freq = root * 2 ** (interval / 12);
    tone(ctx, out, { when: at, freq, peak: 0.2, decay: 0.2, attack: 0.002 });
    tone(ctx, out, { when: at, freq: freq * 2.003, peak: 0.05, decay: 0.12, attack: 0.002 });
  });
  const chord = when + PRIZE_ARPEGGIO.length * 0.085;
  for (const interval of [12, 16, 19]) {
    tone(ctx, out, { when: chord, freq: root * 2 ** (interval / 12), peak: 0.1, decay: 0.22, attack: 0.004 });
  }
  const sparkles = 10 + Math.floor(rand() * 5);
  for (let i = 0; i < sparkles; i++) {
    const panner = ctx.createStereoPanner();
    panner.pan.value = between(rand, -0.7, 0.7);
    panner.connect(out);
    tone(ctx, panner, {
      when: when + 0.08 + rand() * 0.8,
      freq: pick(rand, SPARKLE) * between(rand, 0.99, 1.01),
      peak: between(rand, 0.025, 0.07),
      decay: 0.06,
      attack: 0.002,
    });
  }
};

const join: Effect = (rig, when) => {
  const freq = pick(rig.rand, [784, 880, 988, 1175]) * between(rig.rand, 0.99, 1.01);
  const out = bus(rig, 1, 0.2, between(rig.rand, -0.15, 0.15));
  tone(rig.ctx, out, { when, freq: freq * 0.75, glideTo: freq, glideTime: 0.04, peak: 0.34, decay: 0.09, attack: 0.004 });
  tone(rig.ctx, out, { when, freq: freq * 2, peak: 0.06, decay: 0.05, attack: 0.004 });
  hiss(rig, out, { when, duration: 0.03, filter: "bandpass", freq: 1800, q: 3, peak: 0.3, decay: 0.008 });
};

function createTick(): Effect {
  let tock = false;
  return (rig, when) => {
    const freq = (tock ? 1300 : 1750) * between(rig.rand, 0.97, 1.03);
    tock = !tock;
    const out = bus(rig, 1, 0.05);
    tone(rig.ctx, out, { when, freq, peak: 0.22, decay: 0.006, attack: 0.001 });
    hiss(rig, out, { when, duration: 0.03, filter: "bandpass", freq: freq * 1.3, q: 5, peak: 0.55, decay: 0.004, attack: 0.001 });
  };
}

const nope: Effect = (rig, when) => {
  const out = bus(rig, 0.8, 0.08);
  const knock = (at: number, pitch: number, strength: number): void => {
    tone(rig.ctx, out, { when: at, freq: 220 * pitch, glideTo: 150 * pitch, glideTime: 0.06, peak: 0.42 * strength, decay: 0.04 });
    tone(rig.ctx, out, { when: at, freq: 440 * pitch, glideTo: 300 * pitch, glideTime: 0.06, peak: 0.22 * strength, decay: 0.03 });
    tone(rig.ctx, out, { when: at, freq: 660 * pitch, glideTo: 450 * pitch, glideTime: 0.06, peak: 0.1 * strength, decay: 0.02 });
    hiss(rig, out, { when: at, duration: 0.06, filter: "lowpass", freq: 900, q: 0.7, peak: 0.4 * strength, decay: 0.012 });
  };
  knock(when, between(rig.rand, 0.97, 1.03), 1);
  knock(when + between(rig.rand, 0.085, 0.105), between(rig.rand, 0.84, 0.92), 0.75);
};

export function createSfx(rig: SfxRig): SfxPlayer {
  const effects: Record<SfxName, Effect> = {
    pass,
    catch: catchPaper,
    stop,
    tear,
    reveal,
    prize,
    join,
    tick: createTick(),
    nope,
  };
  return (name, when) => effects[name](rig, when);
}
