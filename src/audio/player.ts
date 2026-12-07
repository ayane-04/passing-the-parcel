import type { TuneId } from "../../shared/protocol.ts";
import { createMaster } from "./master.ts";
import type { Random } from "./random.ts";
import { createSession, type Session } from "./session.ts";
import { createSfx } from "./sfx.ts";
import { tuneById } from "./tunes.ts";
import type { SfxName } from "./types.ts";

const LOOKAHEAD_SECONDS = 0.12;
const RESYNC_TOLERANCE = 0.06;
const CROSSFADE_SECONDS = 0.06;
const FIRST_FADE_SECONDS = 0.03;
const QUICK_STOP_SECONDS = 0.08;
const MAX_LATENCY = 0.4;

export interface PlayerOptions {
  ctx: BaseAudioContext;
  clock: () => number;
  rand: Random;
  latency?: () => number;
}

export interface Player {
  play(tune: TuneId, position: number): void;
  stop(windDown: boolean): void;
  position(): number | null;
  tick(): boolean;
  sfx(name: SfxName): void;
  setMuted(muted: boolean): void;
}

function circularDistance(a: number, b: number, period: number): number {
  const difference = Math.abs(a - b) % period;
  return Math.min(difference, period - difference);
}

export function createPlayer(options: PlayerOptions): Player {
  const { ctx, clock, rand } = options;
  const master = createMaster(ctx, rand);
  const playSfx = createSfx({ ctx, out: master.sfx, send: master.sfxSend, noise: master.noise, rand });
  let sessions: Session[] = [];
  let current: Session | null = null;

  return {
    play(id, position) {
      const tune = tuneById(id);
      const now = clock();
      const wrapped = Number.isFinite(position) ? ((position % tune.duration) + tune.duration) % tune.duration : 0;
      if (current?.tune.id === id && circularDistance(wrapped, current.positionAt(now), tune.duration) < RESYNC_TOLERANCE) return;
      current?.fadeOut(now, CROSSFADE_SECONDS);
      const latency = Math.min(Math.max(options.latency?.() ?? 0, 0), MAX_LATENCY);
      const session = createSession({
        ctx,
        master,
        rand,
        tune,
        position: wrapped,
        now,
        latency,
        fadeIn: current ? CROSSFADE_SECONDS : FIRST_FADE_SECONDS,
      });
      sessions.push(session);
      current = session;
      session.schedule(now, now + LOOKAHEAD_SECONDS);
    },
    stop(windDown) {
      if (!current) return;
      const now = clock();
      if (windDown) current.windDown(now);
      else current.fadeOut(now, QUICK_STOP_SECONDS);
      current = null;
    },
    position() {
      return current ? current.positionAt(clock()) : null;
    },
    tick() {
      const now = clock();
      for (const session of sessions) session.schedule(now, now + LOOKAHEAD_SECONDS);
      sessions = sessions.filter((session) => session.finishedAt() >= now);
      return sessions.length > 0;
    },
    sfx(name) {
      playSfx(name, clock() + 0.005);
    },
    setMuted(muted) {
      master.setLevel(muted ? 0 : 1, clock());
    },
  };
}
