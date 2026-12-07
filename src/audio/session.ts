import { createVoiceRig, VOICES } from "./instruments.ts";
import type { Master } from "./master.ts";
import type { Random } from "./random.ts";
import { clamp, type Bender } from "./synth.ts";
import type { Tune } from "./tunes.ts";

const WIND_DOWN_SECONDS = 0.8;
const WIND_DOWN_POWER = 0.7;
const STALE_SECONDS = 0.04;
const CURVE_POINTS = 32;

export interface SessionOptions {
  ctx: BaseAudioContext;
  master: Master;
  rand: Random;
  tune: Tune;
  position: number;
  now: number;
  latency: number;
  fadeIn: number;
}

export interface Session {
  readonly tune: Tune;
  schedule(from: number, until: number): void;
  positionAt(now: number): number;
  fadeOut(now: number, seconds: number): void;
  windDown(now: number): void;
  finishedAt(): number;
}

type Level = (time: number) => number;

function ramp(from: number, to: number, start: number, end: number): Level {
  return (time) => from + (to - from) * clamp((time - start) / (end - start), 0, 1);
}

function windGain(progress: number): number {
  return (1 - progress) ** 0.9;
}

function sagCents(progress: number): number {
  return Math.max(1200 * Math.log2(Math.max((1 - progress) ** WIND_DOWN_POWER, 1e-4)), -3600);
}

function sampleCurve(shape: (progress: number) => number, from: number): Float32Array {
  const values = new Float32Array(CURVE_POINTS);
  for (let i = 0; i < CURVE_POINTS; i++) values[i] = shape(from + ((1 - from) * i) / (CURVE_POINTS - 1));
  return values;
}

export function createSession(options: SessionOptions): Session {
  const { ctx, master, rand, tune, now } = options;
  const { duration, events } = tune;

  const bus = ctx.createGain();
  bus.gain.setValueAtTime(0, now);
  bus.gain.linearRampToValueAtTime(1, now + options.fadeIn);
  bus.connect(master.music);
  bus.connect(master.musicSend);

  let level: Level = ramp(0, 1, now, now + options.fadeIn);
  let wind: { start: number; song: number } | null = null;
  let clockNow = now;
  let done = false;
  let endsAt = Number.POSITIVE_INFINITY;

  // A shared control signal into every detune would cost an audio-rate input per oscillator, so the sounding ones are
  // remembered and bent directly. Browsers also clamp a curve that starts in the past to "now", so a late note gets
  // the part of the curve that is left rather than a fresh one.
  const sounding: { detune: AudioParam; endsAt: number }[] = [];
  function sag(detune: AudioParam, at: number): void {
    if (!wind) return;
    const progress = clamp((at - wind.start) / WIND_DOWN_SECONDS, 0, 1);
    if (progress >= 1) detune.setValueAtTime(sagCents(1), at);
    else detune.setValueCurveAtTime(sampleCurve(sagCents, progress), at, WIND_DOWN_SECONDS * (1 - progress));
  }
  const bend: Bender = {
    add(detune, stops) {
      if (wind) sag(detune, Math.max(clockNow, wind.start));
      else sounding.push({ detune, endsAt: stops });
    },
  };

  const rig = createVoiceRig({ ctx, out: bus, noise: master.noise, rand }, bend);

  const anchorSong = options.position + options.latency;
  let loop = Math.floor(anchorSong / duration);
  let index = events.findIndex((event) => event.time >= anchorSong - loop * duration - STALE_SECONDS);
  if (index < 0) {
    loop++;
    index = 0;
  }

  function forget(from: number): void {
    let kept = 0;
    for (const entry of sounding) if (entry.endsAt > from) sounding[kept++] = entry;
    sounding.length = kept;
  }

  function whenOf(song: number): number | null {
    if (!wind) return now + (song - anchorSong);
    const elapsed = song - wind.song;
    const reach = WIND_DOWN_SECONDS / (WIND_DOWN_POWER + 1);
    if (elapsed >= reach) return null;
    const remaining = 1 - ((WIND_DOWN_POWER + 1) * elapsed) / WIND_DOWN_SECONDS;
    return wind.start + WIND_DOWN_SECONDS * (1 - remaining ** (1 / (WIND_DOWN_POWER + 1)));
  }

  function songAt(time: number): number {
    return anchorSong + (time - now);
  }

  return {
    tune,
    schedule(from, until) {
      clockNow = from;
      forget(from);
      while (!done) {
        const event = events[index];
        if (!event) return;
        const when = whenOf(loop * duration + event.time);
        if (when === null) {
          done = true;
          return;
        }
        if (when >= until) return;
        index++;
        if (index === events.length) {
          index = 0;
          loop++;
        }
        if (when < from - STALE_SECONDS) continue;
        if (wind && (event.voice === "shaker" || event.voice === "bells")) continue;
        VOICES[event.voice](rig, Math.max(when, from), event.midi, event.velocity);
      }
    },
    positionAt(time) {
      const position = (songAt(time) - options.latency) % duration;
      return position < 0 ? position + duration : position;
    },
    fadeOut(time, seconds) {
      const from = level(time);
      bus.gain.cancelScheduledValues(time);
      bus.gain.setValueAtTime(from, time);
      bus.gain.linearRampToValueAtTime(0, time + seconds);
      level = ramp(from, 0, time, time + seconds);
      done = true;
      endsAt = time + seconds + 0.02;
    },
    windDown(time) {
      if (wind) return;
      wind = { start: time, song: songAt(time) };
      const from = level(time);
      bus.gain.cancelScheduledValues(time);
      bus.gain.setValueAtTime(from, time);
      bus.gain.setValueCurveAtTime(sampleCurve((progress) => from * windGain(progress), 0), time, WIND_DOWN_SECONDS);
      for (const { detune, endsAt: stops } of sounding) if (stops > time) sag(detune, time);
      sounding.length = 0;
      level = (at) => from * windGain(clamp((at - time) / WIND_DOWN_SECONDS, 0, 1));
      endsAt = time + WIND_DOWN_SECONDS + 0.05;
    },
    finishedAt() {
      return endsAt;
    },
  };
}
