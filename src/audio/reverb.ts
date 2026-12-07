import type { Random } from "./random.ts";

const SECONDS = 0.9;
const DECAY_PER_SECOND = 8.4;
const EARLY_TAPS = [0.011, 0.017, 0.024, 0.031, 0.043, 0.057];

export function createImpulse(ctx: BaseAudioContext, rand: Random): AudioBuffer {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * SECONDS);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let channel = 0; channel < 2; channel++) {
    const data = impulse.getChannelData(channel);
    let smoothed = 0;
    for (let i = 0; i < length; i++) {
      const t = i / rate;
      const brightness = 0.12 + 0.5 * Math.exp(-t * 3);
      smoothed += brightness * (rand() * 2 - 1 - smoothed);
      const fadeIn = Math.min(1, Math.max(0, (t - 0.008) / 0.012));
      data[i] = smoothed * Math.exp(-t * DECAY_PER_SECOND) * fadeIn;
    }
    EARLY_TAPS.forEach((tap, index) => {
      const at = Math.floor((tap + channel * 0.0023) * rate);
      data[at] += (index % 2 === channel ? 0.5 : -0.35) * Math.exp(-tap * 14);
    });
  }
  return impulse;
}
