import { createImpulse } from "./reverb.ts";
import type { Random } from "./random.ts";
import { createNoise } from "./synth.ts";

export interface Master {
  readonly music: AudioNode;
  readonly musicSend: AudioNode;
  readonly sfx: AudioNode;
  readonly sfxSend: AudioNode;
  readonly noise: AudioBuffer;
  setLevel(level: number, when: number): void;
}

const MUSIC_REVERB = 0.3;
const SFX_REVERB = 0.45;
const LEVEL = 0.85;
const MUTE_TIME_CONSTANT = 0.017;

export function createMaster(ctx: BaseAudioContext, rand: Random, level = LEVEL): Master {
  const master = ctx.createGain();
  master.gain.value = level;

  const highpass = ctx.createBiquadFilter();
  highpass.type = "highpass";
  highpass.frequency.value = 70;
  highpass.Q.value = 0.7;

  const shelf = ctx.createBiquadFilter();
  shelf.type = "lowshelf";
  shelf.frequency.value = 220;
  shelf.gain.value = -4;

  // A high ratio makes this a limiter. Compressors get automatic makeup gain, so the ceiling lands a few dB below full scale.
  // https://webaudio.github.io/web-audio-api/#computing-the-makeup-gain
  const limiter = ctx.createDynamicsCompressor();
  limiter.threshold.value = -10;
  limiter.knee.value = 6;
  limiter.ratio.value = 20;
  limiter.attack.value = 0.002;
  limiter.release.value = 0.12;

  master.connect(highpass).connect(shelf).connect(limiter).connect(ctx.destination);

  const music = ctx.createGain();
  const sfx = ctx.createGain();
  music.connect(master);
  sfx.connect(master);

  const reverb = ctx.createConvolver();
  reverb.buffer = createImpulse(ctx, rand);
  reverb.connect(master);

  const musicSend = ctx.createGain();
  musicSend.gain.value = MUSIC_REVERB;
  musicSend.connect(reverb);
  const sfxSend = ctx.createGain();
  sfxSend.gain.value = SFX_REVERB;
  sfxSend.connect(reverb);

  let approach = { from: level, target: level, since: 0 };
  const levelAt = (time: number): number =>
    approach.target + (approach.from - approach.target) * Math.exp(-Math.max(0, time - approach.since) / MUTE_TIME_CONSTANT);

  return {
    music,
    musicSend,
    sfx,
    sfxSend,
    noise: createNoise(ctx, rand),
    setLevel(target, when) {
      const from = levelAt(when);
      master.gain.cancelScheduledValues(when);
      master.gain.setValueAtTime(from, when);
      master.gain.setTargetAtTime(target * level, when, MUTE_TIME_CONSTANT);
      approach = { from, target: target * level, since: when };
    },
  };
}
