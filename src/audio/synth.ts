import type { Random } from "./random.ts";

export interface Rig {
  readonly ctx: BaseAudioContext;
  readonly out: AudioNode;
  readonly noise: AudioBuffer;
  readonly rand: Random;
}

export interface SfxRig extends Rig {
  readonly send: AudioNode;
}

export interface Bender {
  add(detune: AudioParam, endsAt: number): void;
}

export interface ToneOptions {
  when: number;
  freq: number;
  peak: number;
  decay: number;
  attack?: number;
  glideTo?: number;
  glideTime?: number;
}

export interface HissOptions {
  when: number;
  duration: number;
  peak: number;
  decay: number;
  attack?: number;
  filter?: BiquadFilterType;
  freq?: number;
  q?: number;
  endFreq?: number;
}

export function midiToHz(midi: number): number {
  return 440 * 2 ** ((midi - 69) / 12);
}

export function clamp(value: number, low: number, high: number): number {
  return Math.min(high, Math.max(low, value));
}

export function createNoise(ctx: BaseAudioContext, rand: Random): AudioBuffer {
  const length = Math.floor(ctx.sampleRate * 2);
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  for (let i = 0; i < length; i++) data[i] = rand() * 2 - 1;
  return buffer;
}

export function envelope(
  ctx: BaseAudioContext,
  destination: AudioNode,
  when: number,
  peak: number,
  attack: number,
  decay: number,
): GainNode {
  const gain = ctx.createGain();
  gain.gain.setValueAtTime(0, when);
  gain.gain.linearRampToValueAtTime(peak, when + attack);
  gain.gain.setTargetAtTime(0, when + attack, decay);
  gain.connect(destination);
  return gain;
}

export function sine(
  ctx: BaseAudioContext,
  destination: AudioNode,
  when: number,
  endsAt: number,
  freq: number,
  bend?: Bender,
): OscillatorNode {
  const osc = ctx.createOscillator();
  osc.frequency.value = freq;
  osc.connect(destination);
  osc.start(when);
  osc.stop(endsAt);
  bend?.add(osc.detune, endsAt);
  return osc;
}

export function tone(ctx: BaseAudioContext, destination: AudioNode, options: ToneOptions): void {
  const attack = options.attack ?? 0.002;
  const endsAt = options.when + attack + options.decay * 8;
  const gain = envelope(ctx, destination, options.when, options.peak, attack, options.decay);
  const osc = sine(ctx, gain, options.when, endsAt, options.freq);
  if (options.glideTo !== undefined) {
    osc.frequency.setValueAtTime(options.freq, options.when);
    osc.frequency.exponentialRampToValueAtTime(options.glideTo, options.when + (options.glideTime ?? 0.05));
  }
}

export function hiss(rig: Rig, destination: AudioNode, options: HissOptions): void {
  const { ctx } = rig;
  const attack = options.attack ?? 0.003;
  const length = Math.max(options.duration, attack + options.decay * 7);
  const source = ctx.createBufferSource();
  source.buffer = rig.noise;
  const gain = envelope(ctx, destination, options.when, options.peak, attack, options.decay);
  if (options.filter) {
    const filter = ctx.createBiquadFilter();
    filter.type = options.filter;
    filter.Q.value = options.q ?? 1;
    filter.frequency.setValueAtTime(options.freq ?? 1000, options.when);
    if (options.endFreq !== undefined) {
      filter.frequency.exponentialRampToValueAtTime(options.endFreq, options.when + options.duration);
    }
    source.connect(filter).connect(gain);
  } else {
    source.connect(gain);
  }
  source.start(options.when, rig.rand() * (rig.noise.duration - length - 0.05));
  source.stop(options.when + length);
}

export function wet(rig: SfxRig, node: AudioNode, amount: number): void {
  node.connect(rig.out);
  const send = rig.ctx.createGain();
  send.gain.value = amount;
  node.connect(send).connect(rig.send);
}
