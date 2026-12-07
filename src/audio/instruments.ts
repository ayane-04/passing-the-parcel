import type { VoiceName } from "./arrange.ts";
import { between } from "./random.ts";
import { clamp, envelope, hiss, midiToHz, sine, type Bender, type Rig } from "./synth.ts";

export interface VoiceRig extends Rig {
  readonly bend: Bender;
  readonly shaker: AudioNode;
  readonly pin: AudioNode;
  readonly thump: AudioNode;
  panTo(position: number): AudioNode;
}

type Voice = (rig: VoiceRig, when: number, midi: number, velocity: number) => void;

const RING_TIME_CONSTANTS = 5.5;
const PAN_STEP = 0.2;
const PAN_LIMIT = 0.8;
const PAN_POSITIONS = 9;

// 6.27 is the second bending mode of a clamped bar, the bright "ting" a comb tine gives at the attack.
// https://acousticstoday.org/wp-content/uploads/2020/06/The-Tuning-Fork-An-Amazing-Acoustics-Apparatus-Daniel-A.-Russell.pdf
const MUSIC_BOX_PARTIALS = [
  { ratio: 1, level: 0.62, decay: 1, cents: 2.6, side: -0.5 },
  { ratio: 1, level: 0.62, decay: 1, cents: -2.6, side: 0.5 },
  { ratio: 2.003, level: 0.2, decay: 0.6, cents: 0, side: 0 },
  { ratio: 6.27, level: 0.07, decay: 0.14, cents: 0, side: 0 },
] as const;

const BELL_PITCHES = [3050, 4170, 5380] as const;

function filtered(ctx: BaseAudioContext, type: BiquadFilterType, freq: number, q: number, out: AudioNode): BiquadFilterNode {
  const filter = ctx.createBiquadFilter();
  filter.type = type;
  filter.frequency.value = freq;
  filter.Q.value = q;
  filter.connect(out);
  return filter;
}

export function createVoiceRig(base: Rig, bend: Bender): VoiceRig {
  const { ctx, out } = base;
  const panners = Array.from({ length: PAN_POSITIONS }, (_, index) => {
    const panner = ctx.createStereoPanner();
    panner.pan.value = index * PAN_STEP - PAN_LIMIT;
    panner.connect(out);
    return panner;
  });
  const high = filtered(ctx, "highpass", 3800, 0.7, out);
  return {
    ...base,
    bend,
    shaker: filtered(ctx, "bandpass", 7600, 0.9, high),
    pin: filtered(ctx, "bandpass", 3600, 1.1, out),
    thump: filtered(ctx, "lowpass", 520, 0.7, out),
    panTo(position) {
      const index = Math.round((clamp(position, -PAN_LIMIT, PAN_LIMIT) + PAN_LIMIT) / PAN_STEP);
      return panners[index];
    },
  };
}

const musicBox: Voice = (rig, when, midi, velocity) => {
  const { ctx, rand } = rig;
  const freq = midiToHz(midi) * 2 ** (between(rand, -3, 3) / 1200);
  const decay = clamp(0.3 * (freq / 1000) ** -0.5, 0.12, 0.55) * between(rand, 0.9, 1.1);
  const level = 0.23 * velocity * between(rand, 0.94, 1.06);
  const place = clamp((midi - 80) / 30, -0.55, 0.55) + between(rand, -0.1, 0.1);
  for (const partial of MUSIC_BOX_PARTIALS) {
    const tau = decay * partial.decay;
    const gain = envelope(ctx, rig.panTo(place + partial.side), when, level * partial.level, 0.0015, tau);
    sine(ctx, gain, when, when + 0.0015 + tau * RING_TIME_CONSTANTS, freq * partial.ratio * 2 ** (partial.cents / 1200), rig.bend);
  }
  hiss(rig, rig.pin, { when, duration: 0.02, peak: 0.11 * velocity, decay: 0.003, attack: 0.0005 });
};

const pluck: Voice = (rig, when, midi, velocity) => {
  const { ctx } = rig;
  const freq = midiToHz(midi);
  const out = rig.panTo(between(rig.rand, -0.55, 0.55));
  const body = envelope(ctx, out, when, 0.28 * velocity, 0.003, 0.17);
  sine(ctx, body, when, when + 0.003 + 0.17 * RING_TIME_CONSTANTS, freq, rig.bend);
  const octave = envelope(ctx, out, when, 0.06 * velocity, 0.003, 0.08);
  sine(ctx, octave, when, when + 0.003 + 0.08 * RING_TIME_CONSTANTS, freq * 2.004, rig.bend);
};

const feltBass: Voice = (rig, when, midi, velocity) => {
  const { ctx } = rig;
  const freq = midiToHz(midi);
  const level = 0.122 * velocity;
  [
    { ratio: 1, peak: level * 0.55, decay: 0.3 },
    { ratio: 2, peak: level, decay: 0.2 },
    { ratio: 3, peak: level * 0.7, decay: 0.12 },
  ].forEach(({ ratio, peak, decay }) => {
    const gain = envelope(ctx, rig.out, when, peak, 0.006, decay);
    sine(ctx, gain, when, when + 0.006 + decay * RING_TIME_CONSTANTS, freq * ratio, rig.bend);
  });
  hiss(rig, rig.thump, { when, duration: 0.06, peak: 0.1 * velocity, decay: 0.008, attack: 0.002 });
};

const shaker: Voice = (rig, when, _midi, velocity) => {
  hiss(rig, rig.shaker, {
    when,
    duration: 0.12,
    peak: 0.13 * velocity * between(rig.rand, 0.85, 1.15),
    decay: 0.016,
    attack: 0.005,
  });
};

const bells: Voice = (rig, when, _midi, velocity) => {
  const { ctx, rand } = rig;
  const out = rig.panTo(between(rand, -0.4, 0.4));
  [
    { offset: 0, strength: 1 },
    { offset: between(rand, 0.02, 0.035), strength: 0.6 },
  ].forEach(({ offset, strength }) => {
    const at = when + offset;
    const decay = between(rand, 0.05, 0.09);
    const gain = envelope(ctx, out, at, 0.06 * velocity * strength, 0.001, decay);
    for (const pitch of BELL_PITCHES) {
      sine(ctx, gain, at, at + 0.001 + decay * RING_TIME_CONSTANTS, pitch * between(rand, 0.96, 1.04));
    }
  });
};

export const VOICES: Record<VoiceName, Voice> = {
  lead: musicBox,
  pluck,
  bass: feltBass,
  shaker,
  bells,
};
