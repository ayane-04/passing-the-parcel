import type { TuneId } from "../../shared/protocol.ts";
import { createPlayer, type Player } from "./player.ts";
import { TUNES } from "./tunes.ts";
import type { AudioEngine, TuneInfo } from "./types.ts";

const TICK_MS = 25;
const UNLOCK_WAIT_MS = 1500;

interface Waiting {
  tune: TuneId;
  position: number;
  since: number;
}

interface AudioSessionNavigator extends Navigator {
  audioSession?: { type: string };
}

function startSilence(ctx: AudioContext): void {
  // Audio starts only from a user gesture, and a silent source started inside it is the usual way to satisfy iOS Safari.
  // https://developer.mozilla.org/en-US/docs/Web/Media/Guides/Autoplay
  const source = ctx.createBufferSource();
  source.buffer = ctx.createBuffer(1, 1, 22050);
  source.connect(ctx.destination);
  source.start(0);
}

export function createAudioEngine(): AudioEngine {
  const tunes: readonly TuneInfo[] = TUNES.map(({ id, title, duration }) => ({ id, title, duration }));
  let ctx: AudioContext | null = null;
  let player: Player | null = null;
  let timer: ReturnType<typeof setInterval> | undefined;
  let muted = false;
  let waiting: Waiting | null = null;
  let disposed = false;

  function audible(): boolean {
    return ctx?.state === "running" && !document.hidden;
  }

  function stopTimer(): void {
    clearInterval(timer);
    timer = undefined;
  }

  function tick(): void {
    if (player && audible() && !player.tick()) stopTimer();
  }

  function begin(tune: TuneId, position: number): void {
    player?.play(tune, position);
    timer ??= setInterval(tick, TICK_MS);
  }

  function startWaiting(): void {
    if (!waiting || !audible()) return;
    const { tune, position, since } = waiting;
    waiting = null;
    begin(tune, position + (performance.now() - since) / 1000);
  }

  function onVisibility(): void {
    if (document.hidden || !ctx) return;
    // A page that was backgrounded leaves iOS Safari's context "interrupted" until it is resumed.
    // https://developer.mozilla.org/en-US/docs/Web/API/BaseAudioContext/state
    if (ctx.state !== "running") ctx.resume().catch(() => undefined);
    startWaiting();
  }

  function boot(): AudioContext {
    // Without this the iOS ringer switch silences Web Audio. https://bugs.webkit.org/show_bug.cgi?id=237322
    const session = (navigator as AudioSessionNavigator).audioSession;
    if (session) session.type = "playback";
    const context = new AudioContext();
    ctx = context;
    player = createPlayer({
      ctx: context,
      clock: () => context.currentTime,
      rand: Math.random,
      latency: () => (context.baseLatency || 0) + (context.outputLatency || 0),
    });
    player.setMuted(muted);
    context.addEventListener("statechange", startWaiting);
    document.addEventListener("visibilitychange", onVisibility);
    return context;
  }

  return {
    tunes,
    get muted() {
      return muted;
    },
    async unlock() {
      if (disposed) return;
      const context = ctx ?? boot();
      if (context.state === "running") return startWaiting();
      const resuming = context.resume();
      startSilence(context);
      // A context resumed outside a gesture stays pending, so never let the caller wait on it for long.
      let giveUp: ReturnType<typeof setTimeout> | undefined;
      const patience = new Promise<void>((resolve) => {
        giveUp = setTimeout(resolve, UNLOCK_WAIT_MS);
      });
      await Promise.race([resuming.catch(() => undefined), patience]);
      clearTimeout(giveUp);
      startWaiting();
    },
    setMuted(value) {
      muted = value;
      player?.setMuted(value);
    },
    play(tune, positionSec) {
      if (disposed) return;
      if (player && audible()) {
        waiting = null;
        begin(tune, positionSec);
        return;
      }
      waiting = { tune, position: positionSec, since: performance.now() };
    },
    stop(opts) {
      waiting = null;
      player?.stop(opts?.windDown === true);
    },
    position() {
      return player?.position() ?? null;
    },
    sfx(name) {
      if (player && audible()) player.sfx(name);
    },
    dispose() {
      disposed = true;
      stopTimer();
      document.removeEventListener("visibilitychange", onVisibility);
      ctx?.removeEventListener("statechange", startWaiting);
      ctx?.close().catch(() => undefined);
      ctx = null;
      player = null;
      waiting = null;
    },
  };
}
