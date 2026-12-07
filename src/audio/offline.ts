import type { TuneId } from "../../shared/protocol.ts";
import { createPlayer, type Player } from "./player.ts";
import { seeded } from "./random.ts";
import { tuneById } from "./tunes.ts";
import type { SfxName } from "./types.ts";

const SAMPLE_RATE = 44100;
const TICK_SECONDS = 0.025;

export interface Step {
  at: number;
  run: (player: Player) => void;
}

export interface Rendered {
  sampleRate: number;
  channels: Float32Array[];
}

export async function renderSteps(seconds: number, steps: readonly Step[], seed = 1): Promise<Rendered> {
  const ctx = new OfflineAudioContext(2, Math.ceil(seconds * SAMPLE_RATE), SAMPLE_RATE);
  let now = 0;
  const player = createPlayer({ ctx, clock: () => now, rand: seeded(seed) });
  const queue = [...steps].sort((a, b) => a.at - b.at);
  for (let tick = 0; tick * TICK_SECONDS < seconds; tick++) {
    const tickAt = tick * TICK_SECONDS;
    for (let step = queue[0]; step && step.at <= tickAt; step = queue[0]) {
      now = step.at;
      step.run(player);
      queue.shift();
    }
    now = tickAt;
    player.tick();
  }
  const buffer = await ctx.startRendering();
  return { sampleRate: buffer.sampleRate, channels: [buffer.getChannelData(0), buffer.getChannelData(1)] };
}

export function renderTune(id: TuneId, seconds: number, from = 0): Promise<Rendered> {
  return renderSteps(seconds, [{ at: 0, run: (player) => player.play(id, from) }]);
}

export function renderLoopSeam(id: TuneId, secondsBefore: number, secondsAfter: number): Promise<Rendered> {
  const from = tuneById(id).duration - secondsBefore;
  return renderTune(id, secondsBefore + secondsAfter, from);
}

export function renderWindDown(id: TuneId, from: number, stopAt: number, tail: number): Promise<Rendered> {
  return renderSteps(stopAt + tail, [
    { at: 0, run: (player) => player.play(id, from) },
    { at: stopAt, run: (player) => player.stop(true) },
  ]);
}

export function renderQuickStop(id: TuneId, from: number, stopAt: number, tail: number): Promise<Rendered> {
  return renderSteps(stopAt + tail, [
    { at: 0, run: (player) => player.play(id, from) },
    { at: stopAt, run: (player) => player.stop(false) },
  ]);
}

export function renderResync(id: TuneId, from: number): Promise<Rendered> {
  const steps: Step[] = [
    { at: 0, run: (player) => player.play(id, from) },
    { at: 2, run: (player) => player.play(id, from + 2.03) },
    { at: 4, run: (player) => player.play(id, from + 4 + 1.37) },
  ];
  return renderSteps(7, steps);
}

export function renderSfx(name: SfxName, seconds: number, repeats = 1, gap = 0.5): Promise<Rendered> {
  const steps: Step[] = [];
  for (let i = 0; i < repeats; i++) steps.push({ at: 0.05 + i * gap, run: (player) => player.sfx(name) });
  return renderSteps(seconds, steps);
}
