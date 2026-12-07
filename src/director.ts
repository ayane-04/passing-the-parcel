import { effect, signal, untracked } from "@preact/signals";
import type { Phase, Reaction, TableView } from "../shared/protocol.ts";
import { muted } from "./prefs.ts";
import { audio, loadAudio, stage } from "./stage-host.ts";
import { actions, holder, link, myId, onGameEvent, seatName, view } from "./store.ts";
import type { Stage } from "./scene/types.ts";

export interface Floating {
  key: number;
  from: string;
  e: Reaction;
}

export const slipVisible = signal(false);
export const canTear = signal(false);
export const tearProgress = signal(0);
export const announcement = signal("");
export const floating = signal<Floating[]>([]);
export const hurry = signal(false);

const DRAMATIC_PAUSE_MS = 1000;
const FOCUS_DELAY_MS = 550;
const REFUSAL_WAIT_MS = 1600;
const TEAR_AWAY_LIMIT_MS = 2500;

let shownHolder: string | null = null;
let lastPhase: Phase | null = null;
let lastSeatsKey = "";
let tearAway: Promise<void> | null = null;
let pendingPapers: [number, number, number, number] | null = null;
let papersLocked = false;
let refusalTimer: ReturnType<typeof setTimeout> | null = null;
let hurryTimers: ReturnType<typeof setTimeout>[] = [];
let phaseTimers: ReturnType<typeof setTimeout>[] = [];
let lastTearSound = 0;
let floatKey = 0;
let musicOn = false;
let lastSeatCount = 0;

function say(text: string): void {
  announcement.value = "";
  queueMicrotask(() => (announcement.value = text));
}

function vibrate(pattern: number | number[]): void {
  if ("vibrate" in navigator) navigator.vibrate(pattern);
}

function tearSound(): void {
  const now = performance.now();
  if (now - lastTearSound < 110) return;
  lastTearSound = now;
  audio.value?.sfx("tear");
}

function startHurry(): void {
  clearHurry();
  hurryTimers.push(
    setTimeout(() => {
      hurry.value = true;
      stage.value?.nudge("hurry");
      audio.value?.sfx("tick");
    }, 2200),
    setTimeout(() => audio.value?.sfx("tick"), 2900),
  );
}

function clearHurry(): void {
  for (const t of hurryTimers) clearTimeout(t);
  hurryTimers = [];
  hurry.value = false;
}

function clearPhaseTimers(): void {
  for (const t of phaseTimers) clearTimeout(t);
  phaseTimers = [];
}

function later(fn: () => void, ms: number): void {
  phaseTimers.push(setTimeout(fn, ms));
}

function nextSeatAfter(v: TableView, id: string): string | null {
  const i = v.seats.findIndex((s) => s.id === id);
  for (let step = 1; step <= v.seats.length; step += 1) {
    const seat = v.seats[(i + step) % v.seats.length];
    if (seat.connected && seat.id !== id) return seat.id;
  }
  return null;
}

function applyPapers(s: Stage): void {
  if (papersLocked || !pendingPapers) return;
  s.setPapers(...pendingPapers);
  pendingPapers = null;
}

function syncMusic(): void {
  const v = view.value;
  const engine = audio.value;
  if (!engine) return;
  if (v && v.music.playing && v.phase === "passing") {
    const position = v.music.pos + (link.serverNow() - v.music.at) / 1000;
    engine.play(v.music.tune, Math.max(0, position));
    musicOn = true;
  } else if (musicOn) {
    engine.stop({ windDown: v?.phase === "unwrapping" });
    musicOn = false;
  }
}

export function passNow(): void {
  const v = view.value;
  const me = myId.value;
  const s = stage.value;
  if (!v || !me || v.phase !== "passing" || holder.value !== me || shownHolder !== me) return;
  const target = nextSeatAfter(v, me);
  if (!target || !actions.pass()) return;
  clearHurry();
  s?.setHolder(target, { from: me });
  shownHolder = target;
  audio.value?.sfx("pass");
  if (refusalTimer) clearTimeout(refusalTimer);
  refusalTimer = setTimeout(() => {
    refusalTimer = null;
    if (holder.value === me && shownHolder !== me) {
      stage.value?.setHolder(me, { from: shownHolder ?? undefined });
      shownHolder = me;
      stage.value?.nudge("reject");
      audio.value?.sfx("nope");
    }
  }, REFUSAL_WAIT_MS);
}

export function autoTear(): void {
  const s = stage.value;
  if (!s || !canTear.value) return;
  canTear.value = false;
  s.setTearable(false);
  const strokes = 6;
  let sent = 0;
  const step = () => {
    const y = 140 + sent * 140;
    const pts = [80, y, 330, y + 40, 600, y - 30, 920, y + 20];
    s.applyRemoteTear(pts);
    tearSound();
    sent += 1;
    const end = sent >= strokes;
    actions.tear(pts, end);
    tearProgress.value = sent / strokes;
    if (end) beginTearAway();
    else setTimeout(step, 180);
  };
  step();
}

function beginTearAway(): void {
  const s = stage.value;
  if (!s || tearAway) return;
  papersLocked = true;
  const settled = new Promise<void>((resolve) => setTimeout(resolve, TEAR_AWAY_LIMIT_MS));
  tearAway = Promise.race([s.tearAway(), settled]).finally(() => {
    papersLocked = false;
    applyPapers(s);
  });
}

function enterPhase(v: TableView, previous: Phase | null): void {
  const s = stage.value;
  const me = myId.value;
  clearPhaseTimers();
  if (v.phase !== "unwrapping") {
    canTear.value = false;
    s?.setTearable(false);
  }
  switch (v.phase) {
    case "lobby":
      slipVisible.value = false;
      tearAway = null;
      s?.setFocus(false);
      break;
    case "passing":
      slipVisible.value = false;
      tearAway = null;
      tearProgress.value = 0;
      s?.setFocus(false);
      if (previous !== "passing") say(holder.value === me ? "The music's playing and you have the parcel. Pass it on." : `The music's playing. ${seatName(holder.value)} has the parcel.`);
      if (holder.value === me) startHurry();
      break;
    case "unwrapping": {
      clearHurry();
      const mine = v.parcel?.holder === me;
      if (previous === "passing") {
        audio.value?.sfx("stop");
        if (mine) vibrate([40, 60, 40]);
      }
      say(mine ? "The music stopped on you. Tear off a layer." : `The music stopped on ${seatName(v.parcel?.holder)}.`);
      const sinceStop = v.stoppedAt ? link.serverNow() - v.stoppedAt : DRAMATIC_PAUSE_MS;
      later(() => s?.setFocus(true), Math.max(0, FOCUS_DELAY_MS - sinceStop));
      if (mine) {
        later(() => {
          tearProgress.value = 0;
          canTear.value = true;
          s?.setTearable(true);
        }, Math.max(0, DRAMATIC_PAUSE_MS - sinceStop));
      }
      break;
    }
    case "reveal":
    case "finished": {
      const fresh = previous === null || previous === "lobby";
      const show = () => {
        stage.value?.setFocus(v.phase === "finished");
        slipVisible.value = true;
        audio.value?.sfx(v.phase === "finished" ? "prize" : "reveal");
        const reveal = v.reveal;
        if (reveal) say(`${seatName(reveal.holder)} unwrapped: ${reveal.text}`);
      };
      if (fresh || previous === v.phase) {
        show();
        break;
      }
      if (!tearAway) beginTearAway();
      (tearAway ?? Promise.resolve()).then(show);
      break;
    }
  }
}

export function startDirector(): () => void {
  const stops: (() => void)[] = [];

  stops.push(
    effect(() => {
      const s = stage.value;
      const v = view.value;
      if (!s) return;
      s.setMode(v ? "table" : "hero");
      if (!v) {
        lastSeatsKey = "";
        lastPhase = null;
        shownHolder = null;
        return;
      }
      const key = `${myId.value}|${v.seats.map((seat) => `${seat.id}:${seat.color}`).join(",")}`;
      if (lastSeatsKey && v.seats.length > lastSeatCount) untracked(() => audio.value?.sfx("join"));
      lastSeatCount = v.seats.length;
      if (key !== lastSeatsKey) {
        lastSeatsKey = key;
        s.setSeats(v.seats.map(({ id, color }) => ({ id, color })), myId.value);
      }
    }),
  );

  stops.push(
    effect(() => {
      const s = stage.value;
      const h = holder.value;
      if (!s || h === shownHolder) return;
      s.setHolder(h, { from: shownHolder ?? undefined, instant: shownHolder === null });
      shownHolder = h;
    }),
  );

  stops.push(
    effect(() => {
      const s = stage.value;
      const v = view.value;
      if (!s || !v) return;
      const parcel = v.parcel;
      pendingPapers = parcel ? [parcel.paper, parcel.nextPaper, parcel.layersLeft, parcel.total] : [0, 1, 1, 1];
      applyPapers(s);
    }),
  );

  stops.push(
    effect(() => {
      const v = view.value;
      if (!v) return;
      untracked(() => {
        const previous = lastPhase;
        if (v.phase !== previous) {
          lastPhase = v.phase;
          enterPhase(v, previous);
        }
        syncMusic();
      });
    }),
  );

  stops.push(
    effect(() => {
      const s = stage.value;
      if (!s) return;
      untracked(() => {
        const phase = view.value?.phase;
        s.setFocus(phase === "unwrapping" || phase === "finished");
        s.setTearable(canTear.value);
      });
    }),
  );

  stops.push(
    effect(() => {
      const s = stage.value;
      const v = view.value;
      const me = myId.value;
      s?.setFlickable(!!v && v.phase === "passing" && holder.value === me);
    }),
  );

  stops.push(
    effect(() => {
      audio.value?.setMuted(muted.value);
    }),
  );

  stops.push(
    onGameEvent((event) => {
      const me = myId.value;
      if (event.kind === "pass") {
        if (refusalTimer && event.from === me) {
          clearTimeout(refusalTimer);
          refusalTimer = null;
        }
        if (event.from === me && event.auto) audio.value?.sfx("pass");
        if (event.to === me) {
          say("It's on you. Pass it on.");
          audio.value?.sfx("catch");
          vibrate(15);
          stage.value?.nudge("catch");
          startHurry();
        } else if (event.from === me) {
          clearHurry();
        }
        return;
      }
      if (event.kind === "tear") {
        if (event.by === me) return;
        stage.value?.applyRemoteTear(event.pts);
        if (event.pts.length) tearSound();
        if (event.end) beginTearAway();
        return;
      }
      if (event.kind === "react") {
        floatKey += 1;
        const item = { key: floatKey, from: event.from, e: event.e };
        floating.value = [...floating.value.slice(-12), item];
        setTimeout(() => (floating.value = floating.value.filter((f) => f.key !== item.key)), 2600);
      }
    }),
  );

  const watchStage = effect(() => {
    const s = stage.value;
    if (!s) return;
    const offTear = s.onTear((stroke) => {
      if (!canTear.value) return;
      actions.tear(stroke.pts, stroke.end);
      tearProgress.value = stroke.progress;
      tearSound();
      if (stroke.end) {
        canTear.value = false;
        s.setTearable(false);
        beginTearAway();
      }
    });
    const offFlick = s.onFlick(passNow);
    return () => {
      offTear();
      offFlick();
    };
  });
  stops.push(watchStage);

  const resync = setInterval(syncMusic, 4000);
  const onVisible = () => {
    if (document.visibilityState === "visible") syncMusic();
  };
  document.addEventListener("visibilitychange", onVisible);

  void loadAudio().then((engine) => engine?.setMuted(muted.value));
  // Browsers only let an AudioContext start inside a gesture that counts as user activation, which for touch is the
  // end of the tap (pointerup, touchend, click), not pointerdown: https://html.spec.whatwg.org/multipage/interaction.html#activation-triggering-input-event
  const unlock = () => {
    const engine = audio.value;
    if (engine) {
      void engine.unlock().then(syncMusic);
      return;
    }
    void loadAudio().then((loaded) => loaded?.unlock().then(syncMusic));
  };
  const gestures = ["pointerup", "touchend", "click", "keydown"] as const;
  for (const name of gestures) window.addEventListener(name, unlock, { passive: true });

  stops.push(() => {
    clearInterval(resync);
    document.removeEventListener("visibilitychange", onVisible);
    for (const name of gestures) window.removeEventListener(name, unlock);
    clearHurry();
    clearPhaseTimers();
  });

  return () => {
    for (const stop of stops) stop();
  };
}
