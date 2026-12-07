import {
  LIMITS,
  PAPER_COUNT,
  PRIZE_PAPER,
  type Credit,
  type MusicState,
  type Phase,
  type Reaction,
  type Reveal,
  type Seat,
  type ServerMessage,
  type Settings,
  type TableView,
  type TuneId,
} from "../shared/protocol.ts";
import { DEFAULT_PRIZE, HOUSE_NOTES } from "./deck.ts";
import { distanceKm, type Place } from "./geo.ts";
import { GUEST_NAMES } from "./guests.ts";

export interface TableHost {
  now(): number;
  random(): number;
  setTimer(fn: () => void, ms: number): unknown;
  clearTimer(handle: unknown): void;
  broadcast(msg: ServerMessage, exceptSeatId?: string): void;
}

export const TIMING = {
  humanHold: 3500,
  botHold: [450, 1250],
  firstRound: [6000, 10000],
  round: [3500, 9000],
  stopAfterLanding: [120, 450],
  stopIfHolding: [0, 300],
  stopWhenOverdue: [0, 60],
  armGrace: 12000,
  unwrapTimeout: 30000,
  unwrapTimeoutAway: 8000,
  othersMayContinue: 15000,
  revealTimeout: 90000,
  reactionGap: 300,
  guestUnwrapChance: 0.5,
  guestTearStart: 1100,
  guestTearStep: 380,
  guestReveal: 5000,
} as const;

interface SeatRecord extends Seat, Place {
  token: string;
  note: string | null;
  lastReaction: number;
}

interface Layer {
  text: string;
  by: string | null;
  byName: string | null;
  paper: number;
  final: boolean;
}

interface ParcelRecord {
  holder: string;
  passes: number;
  km: number;
  total: number;
}

export interface TableSnapshot {
  code: string;
  rev: number;
  phase: Phase;
  host: string;
  seats: SeatRecord[];
  founder: string;
  settings: Settings;
  prize: string | null;
  layers: Layer[];
  unwrapped: Layer[];
  parcel: ParcelRecord | null;
  music: MusicState;
  stoppedAt: number | null;
  revealedAt: number | null;
  reveal: Reveal | null;
  history: Reveal[];
  credits: Credit[] | null;
  usedNotes: number[];
  createdAt: number;
}

type Outcome = { ok: true } | { ok: false; reason: string };

const OK: Outcome = { ok: true };
const no = (reason: string): Outcome => ({ ok: false, reason });

export class Table {
  readonly code: string;
  readonly createdAt: number;
  private readonly host: TableHost;
  private rev = 0;
  private phase: Phase = "lobby";
  private hostId = "";
  private founder = "";
  private seats: SeatRecord[] = [];
  private settings: Settings = { layers: 6, tune: "jingle", hasPrize: false };
  private prize: string | null = null;
  private layers: Layer[] = [];
  private unwrapped: Layer[] = [];
  private parcel: ParcelRecord | null = null;
  private music: MusicState = { tune: "jingle", playing: false, pos: 0, at: 0 };
  private stoppedAt: number | null = null;
  private revealedAt: number | null = null;
  private reveal: Reveal | null = null;
  private history: Reveal[] = [];
  private credits: Credit[] | null = null;
  private usedNotes = new Set<number>();

  private holdTimer: unknown = null;
  private stopTimer: unknown = null;
  private graceTimer: unknown = null;
  private phaseTimer: unknown = null;
  private armed = false;
  private forced = false;
  private resumeOnReturn = false;
  private guestsMayUnwrap = false;
  private roundsPlayed = 0;
  private lastHumanSeen: number;

  constructor(code: string, host: TableHost) {
    this.code = code;
    this.host = host;
    this.createdAt = host.now();
    this.lastHumanSeen = this.createdAt;
  }

  get currentPhase(): Phase {
    return this.phase;
  }

  get hostSeat(): string {
    return this.hostId;
  }

  get size(): number {
    return this.seats.length;
  }

  connectedHumans(): number {
    return this.seats.filter((s) => !s.bot && s.connected).length;
  }

  idleSince(): number {
    return this.connectedHumans() > 0 ? this.host.now() : this.lastHumanSeen;
  }

  addPlayer(name: string, place: Place, id: string, token: string): Seat | null {
    if (this.seats.length >= LIMITS.seats) return null;
    const minTurns = this.minHumanTurns();
    const seat: SeatRecord = {
      id,
      token,
      name: this.uniqueName(name),
      color: this.freeColor(),
      bot: false,
      connected: true,
      city: place.city,
      lat: place.lat,
      lon: place.lon,
      wrapped: false,
      turns: this.phase === "lobby" ? 0 : Number.isFinite(minTurns) ? minTurns : 0,
      note: null,
      lastReaction: 0,
    };
    this.seats.push(seat);
    if (!this.founder) this.founder = id;
    if (!this.hostId || !this.seatById(this.hostId)?.connected) this.hostId = id;
    this.lastHumanSeen = this.host.now();
    this.rearm();
    this.publish();
    return seat;
  }

  checkToken(id: string, token: string): boolean {
    const seat = this.seatById(id);
    return !!seat && !seat.bot && seat.token === token;
  }

  reconnect(id: string): void {
    const seat = this.seatById(id);
    if (!seat || seat.connected) return;
    seat.connected = true;
    this.lastHumanSeen = this.host.now();
    if (id === this.founder || !this.seatById(this.hostId)?.connected) this.hostId = id;
    if (this.resumeOnReturn) {
      this.resumeOnReturn = false;
      this.startRound();
      return;
    }
    if (this.phase === "unwrapping" && this.parcel?.holder === id) {
      this.setPhaseTimer(() => this.finishUnwrap(), TIMING.unwrapTimeout);
    }
    this.rearm();
    this.publish();
  }

  disconnect(id: string): void {
    const seat = this.seatById(id);
    if (!seat || seat.bot || !seat.connected) return;
    seat.connected = false;
    this.lastHumanSeen = this.host.now();
    if (this.hostId === id) this.handOverHost();
    if (this.parcel?.holder === id) {
      if (this.phase === "passing") this.passFrom(id, true);
      else if (this.phase === "unwrapping") this.setPhaseTimer(() => this.finishUnwrap(), TIMING.unwrapTimeoutAway);
    }
    this.publish();
  }

  leave(id: string): void {
    const seat = this.seatById(id);
    if (!seat || seat.bot) return;
    if (this.parcel?.holder === id) {
      if (this.phase === "unwrapping") this.finishUnwrap();
      if (this.phase === "passing") this.passFrom(id, true);
      if (this.parcel.holder === id) {
        const next = this.nextSeat(id, (s) => s.id !== id && (s.bot || s.connected)) ?? this.nextSeat(id, (s) => s.id !== id);
        if (next) this.parcel.holder = next.id;
      }
    }
    this.seats = this.seats.filter((s) => s.id !== id);
    if (this.hostId === id) this.handOverHost();
    this.rearm();
    this.publish();
  }

  rename(id: string, name: string): Outcome {
    const seat = this.seatById(id);
    if (!seat) return no("no seat");
    seat.name = this.uniqueName(name, id);
    this.publish();
    return OK;
  }

  shareCity(id: string, place: Place | null): Outcome {
    const seat = this.seatById(id);
    if (!seat) return no("no seat");
    seat.city = place?.city ?? null;
    seat.lat = place?.lat ?? null;
    seat.lon = place?.lon ?? null;
    this.publish();
    return OK;
  }

  wrap(id: string, text: string): Outcome {
    const seat = this.seatById(id);
    if (!seat || seat.bot) return no("no seat");
    if (this.phase !== "lobby" && this.phase !== "finished") return no("already wrapped");
    seat.note = text || null;
    seat.wrapped = !!seat.note;
    this.publish();
    return OK;
  }

  configure(id: string, change: { layers?: number; tune?: TuneId; prize?: string }): Outcome {
    if (id !== this.hostId) return no("only the host");
    if (this.phase !== "lobby") return no("game running");
    if (change.layers !== undefined) this.settings.layers = change.layers;
    if (change.tune !== undefined) {
      this.settings.tune = change.tune;
      this.music.tune = change.tune;
    }
    if (change.prize !== undefined) {
      this.prize = change.prize || null;
      this.settings.hasPrize = !!this.prize;
    }
    this.publish();
    return OK;
  }

  addGuest(id: string): Outcome {
    if (id !== this.hostId) return no("only the host");
    if (this.seats.length >= LIMITS.seats) return no("table full");
    const taken = new Set(this.seats.map((s) => s.name));
    const name = GUEST_NAMES.find((n) => !taken.has(n));
    if (!name) return no("no names left");
    const host = this.seatById(this.hostId);
    this.seats.push({
      id: this.makeId(),
      token: "",
      name,
      color: this.freeColor(),
      bot: true,
      connected: true,
      city: host?.city ?? null,
      lat: host?.lat ?? null,
      lon: host?.lon ?? null,
      wrapped: false,
      turns: 0,
      note: null,
      lastReaction: 0,
    });
    this.publish();
    return OK;
  }

  removeGuest(id: string, guestId: string): Outcome {
    if (id !== this.hostId) return no("only the host");
    const guest = this.seatById(guestId);
    if (!guest?.bot) return no("not a guest");
    if (this.parcel?.holder === guestId && this.phase === "passing") this.passFrom(guestId, true);
    this.seats = this.seats.filter((s) => s.id !== guestId);
    this.publish();
    return OK;
  }

  start(id: string): Outcome {
    if (id !== this.hostId) return no("only the host");
    if (this.phase !== "lobby") return no("already started");
    if (this.seats.length < 2) return no("need two seats");
    const starter = this.seatById(id);
    if (!starter) return no("no seat");
    this.layers = this.buildLayers();
    this.unwrapped = [];
    this.parcel = { holder: starter.id, passes: 0, km: 0, total: this.layers.length };
    for (const seat of this.seats) seat.turns = 0;
    this.history = [];
    this.credits = null;
    this.reveal = null;
    this.roundsPlayed = 0;
    this.music = { tune: this.settings.tune, playing: false, pos: 0, at: this.host.now() };
    this.startRound();
    return OK;
  }

  pass(id: string): Outcome {
    if (this.phase !== "passing" || !this.parcel) return no("not passing");
    if (this.parcel.holder !== id) return no("not holding");
    return this.passFrom(id, false) ? OK : no("nobody to pass to");
  }

  tear(id: string, pts: number[], end: boolean): Outcome {
    if (this.phase !== "unwrapping" || this.parcel?.holder !== id) return no("not unwrapping");
    if (pts.length) this.host.broadcast({ t: "tear", by: id, pts, end }, id);
    if (end) this.finishUnwrap();
    return OK;
  }

  next(id: string): Outcome {
    if (this.phase !== "reveal" || !this.parcel) return no("nothing to continue");
    const waited = this.host.now() - (this.revealedAt ?? 0);
    if (id !== this.parcel.holder && id !== this.hostId && waited < TIMING.othersMayContinue) return no("not yet");
    this.startRound();
    return OK;
  }

  again(id: string): Outcome {
    if (id !== this.hostId) return no("only the host");
    if (this.phase !== "finished") return no("not finished");
    this.clearTimers();
    this.phase = "lobby";
    this.layers = [];
    this.unwrapped = [];
    this.parcel = null;
    this.reveal = null;
    this.history = [];
    this.credits = null;
    this.stoppedAt = null;
    this.music = { tune: this.settings.tune, playing: false, pos: 0, at: this.host.now() };
    for (const seat of this.seats) {
      seat.note = null;
      seat.wrapped = false;
      seat.turns = 0;
    }
    this.publish();
    return OK;
  }

  react(id: string, e: Reaction): Outcome {
    const seat = this.seatById(id);
    if (!seat) return no("no seat");
    const now = this.host.now();
    if (now - seat.lastReaction < TIMING.reactionGap) return no("too fast");
    seat.lastReaction = now;
    this.host.broadcast({ t: "react", from: id, e });
    return OK;
  }

  view(): TableView {
    const layersLeft = this.layers.length;
    return {
      code: this.code,
      rev: this.rev,
      phase: this.phase,
      host: this.hostId,
      seats: this.seats.map((s) => ({
        id: s.id,
        name: s.name,
        color: s.color,
        bot: s.bot,
        connected: s.connected,
        city: s.city,
        wrapped: s.wrapped,
        turns: s.turns,
      })),
      settings: { ...this.settings },
      parcel: this.parcel
        ? {
            holder: this.parcel.holder,
            layersLeft,
            total: this.parcel.total,
            passes: this.parcel.passes,
            km: Math.round(this.parcel.km),
            paper: this.layers[0]?.paper ?? PRIZE_PAPER,
            nextPaper: this.layers[1]?.paper ?? this.layers[0]?.paper ?? PRIZE_PAPER,
          }
        : null,
      music: { ...this.music },
      stoppedAt: this.stoppedAt,
      reveal: this.reveal,
      history: [...this.history],
      credits: this.credits,
    };
  }

  snapshot(): TableSnapshot {
    return {
      code: this.code,
      rev: this.rev,
      phase: this.phase,
      host: this.hostId,
      seats: this.seats.map((s) => ({ ...s })),
      founder: this.founder,
      settings: { ...this.settings },
      prize: this.prize,
      layers: this.layers.map((l) => ({ ...l })),
      unwrapped: this.unwrapped.map((l) => ({ ...l })),
      parcel: this.parcel ? { ...this.parcel } : null,
      music: { ...this.music, pos: this.musicPosition() },
      stoppedAt: this.stoppedAt,
      revealedAt: this.revealedAt,
      reveal: this.reveal,
      history: [...this.history],
      credits: this.credits,
      usedNotes: [...this.usedNotes],
      createdAt: this.createdAt,
    };
  }

  static restore(snap: TableSnapshot, host: TableHost): Table {
    const table = new Table(snap.code, host);
    table.rev = snap.rev;
    table.phase = snap.phase;
    table.hostId = snap.host;
    table.founder = snap.founder ?? snap.host;
    table.seats = snap.seats.map((s) => ({ ...s, connected: s.bot }));
    table.settings = { ...snap.settings };
    table.prize = snap.prize;
    table.layers = snap.layers;
    table.unwrapped = snap.unwrapped;
    table.parcel = snap.parcel;
    table.music = { ...snap.music, playing: false, at: host.now() };
    table.stoppedAt = snap.stoppedAt;
    table.revealedAt = snap.revealedAt;
    table.reveal = snap.reveal;
    table.history = snap.history;
    table.credits = snap.credits;
    table.usedNotes = new Set(snap.usedNotes);
    table.roundsPlayed = snap.history.length + 1;
    if (table.phase === "passing") table.resumeOnReturn = true;
    if (table.phase === "unwrapping") table.setPhaseTimer(() => table.finishUnwrap(), TIMING.unwrapTimeout);
    if (table.phase === "reveal") {
      table.setPhaseTimer(() => {
        if (table.phase === "reveal") table.startRound();
      }, TIMING.revealTimeout);
    }
    return table;
  }

  dispose(): void {
    this.clearTimers();
  }

  private startRound(): void {
    if (!this.parcel) return;
    this.clearTimers();
    this.phase = "passing";
    this.reveal = null;
    this.stoppedAt = null;
    this.armed = false;
    this.forced = false;
    this.music = { ...this.music, playing: true, at: this.host.now() };
    const humans = this.seats.filter((s) => !s.bot);
    const guestTurns = this.seats.reduce((sum, s) => sum + (s.bot ? s.turns : 0), 0);
    this.guestsMayUnwrap =
      humans.length === 1 &&
      this.layers.length > 1 &&
      humans[0].turns > guestTurns &&
      this.host.random() < TIMING.guestUnwrapChance;
    const [lo, hi] = this.roundsPlayed === 0 ? TIMING.firstRound : TIMING.round;
    this.roundsPlayed += 1;
    this.stopTimer = this.host.setTimer(() => this.arm(), this.between(lo, hi));
    this.scheduleHold(this.parcel.holder);
    this.publish();
  }

  private arm(): void {
    this.stopTimer = null;
    this.armed = true;
    this.graceTimer = this.host.setTimer(() => {
      this.graceTimer = null;
      this.forced = true;
      this.considerStop(TIMING.stopWhenOverdue);
    }, TIMING.armGrace);
    this.considerStop(TIMING.stopIfHolding);
  }

  private considerStop(range: readonly [number, number]): void {
    if (!this.armed || !this.parcel || this.phase !== "passing") return;
    const holder = this.parcel.holder;
    if (!this.mayStopOn(holder)) return;
    if (this.stopTimer) this.host.clearTimer(this.stopTimer);
    this.stopTimer = this.host.setTimer(() => {
      this.stopTimer = null;
      if (this.parcel?.holder === holder && this.phase === "passing") this.stopMusic();
    }, this.between(range[0], range[1]));
  }

  private mayStopOn(id: string): boolean {
    const seat = this.seatById(id);
    if (seat?.bot) return this.guestsMayUnwrap && this.layers.length > 1;
    if (!seat || !seat.connected) return false;
    if (this.forced || this.layers.length <= 1) return true;
    return seat.turns === this.minHumanTurns();
  }

  private stopMusic(): void {
    if (!this.parcel) return;
    this.clearTimers();
    const now = this.host.now();
    this.music = { ...this.music, playing: false, pos: this.musicPosition(), at: now };
    this.phase = "unwrapping";
    this.stoppedAt = now;
    const holder = this.seatById(this.parcel.holder);
    if (holder?.bot) this.guestTears(holder.id, 0);
    else this.setPhaseTimer(() => this.finishUnwrap(), TIMING.unwrapTimeout);
    this.publish();
  }

  private guestTears(id: string, stroke: number): void {
    const strokes = 4;
    this.setPhaseTimer(
      () => {
        if (this.phase !== "unwrapping" || this.parcel?.holder !== id) return;
        const y = 180 + stroke * 190;
        const end = stroke === strokes - 1;
        this.host.broadcast({ t: "tear", by: id, pts: [90, y, 380, y + 50, 640, y - 30, 910, y + 25], end });
        if (end) this.finishUnwrap();
        else this.guestTears(id, stroke + 1);
      },
      stroke === 0 ? TIMING.guestTearStart : TIMING.guestTearStep,
    );
  }

  private finishUnwrap(): void {
    if (this.phase !== "unwrapping" || !this.parcel) return;
    this.clearTimers();
    this.avoidOwnNote(this.parcel.holder);
    const layer = this.layers.shift();
    if (!layer) return;
    this.unwrapped.push(layer);
    const holder = this.seatById(this.parcel.holder);
    if (holder) holder.turns += 1;
    const now = this.host.now();
    this.reveal = { n: this.parcel.total - this.layers.length, holder: this.parcel.holder, text: layer.text, final: layer.final };
    this.history.push(this.reveal);
    this.revealedAt = now;
    if (layer.final) {
      this.phase = "finished";
      this.credits = this.unwrapped.map((l) => ({
        text: l.text,
        by: l.by ? (this.seatById(l.by)?.name ?? l.byName) : null,
        final: l.final,
      }));
    } else {
      this.phase = "reveal";
      this.setPhaseTimer(
        () => {
          if (this.phase === "reveal") this.startRound();
        },
        holder?.bot ? TIMING.guestReveal : TIMING.revealTimeout,
      );
    }
    this.publish();
  }

  private avoidOwnNote(holderId: string): void {
    const top = this.layers[0];
    if (!top || top.final) return;
    const waiting = (layer: Layer) => (layer.by ? (this.seatById(layer.by)?.turns ?? Infinity) : Infinity);
    let best = -1;
    this.layers.forEach((layer, i) => {
      if (layer.final || layer.by === holderId) return;
      if (best < 0 || waiting(layer) < waiting(this.layers[best])) best = i;
    });
    if (best < 1) return;
    const chosen = this.layers[best];
    this.layers[0] = { ...chosen, paper: top.paper };
    this.layers[best] = { ...top, paper: chosen.paper };
  }

  private passFrom(id: string, auto: boolean): boolean {
    if (!this.parcel) return false;
    const target = this.nextSeat(id, (s) => s.connected);
    if (!target || target.id === id) return false;
    const from = this.seatById(id);
    const now = this.host.now();
    this.parcel.km += from ? distanceKm(from, target) : 0;
    this.parcel.holder = target.id;
    this.parcel.passes += 1;
    this.host.broadcast({ t: "pass", from: id, to: target.id, at: now, passes: this.parcel.passes, km: Math.round(this.parcel.km), auto });
    this.scheduleHold(target.id);
    if (this.armed) this.considerStop(this.forced ? TIMING.stopWhenOverdue : TIMING.stopAfterLanding);
    return true;
  }

  private rearm(): void {
    if (this.phase !== "passing" || !this.parcel) return;
    if (!this.seatById(this.parcel.holder)) {
      const fallback = this.seats.find((s) => s.bot || s.connected) ?? this.seats[0];
      if (!fallback) return;
      this.parcel.holder = fallback.id;
    }
    const holder = this.seatById(this.parcel.holder);
    if (holder && (holder.bot || holder.connected) && this.holdTimer) return;
    this.scheduleHold(this.parcel.holder);
    this.considerStop(this.forced ? TIMING.stopWhenOverdue : TIMING.stopAfterLanding);
  }

  private scheduleHold(id: string): void {
    if (this.holdTimer) this.host.clearTimer(this.holdTimer);
    this.holdTimer = null;
    const seat = this.seatById(id);
    if (!seat || this.phase !== "passing" || this.connectedHumans() === 0) return;
    const wait = seat.bot ? this.between(TIMING.botHold[0], TIMING.botHold[1]) : seat.connected ? TIMING.humanHold : 0;
    this.holdTimer = this.host.setTimer(() => {
      this.holdTimer = null;
      if (this.phase === "passing" && this.parcel?.holder === id) this.passFrom(id, !seat.bot);
    }, wait);
  }

  private buildLayers(): Layer[] {
    const written: Layer[] = this.seats
      .filter((s) => !s.bot && s.note)
      .map((s) => ({ text: s.note as string, by: s.id, byName: s.name, paper: 0, final: false }));
    const count = Math.max(this.settings.layers, written.length);
    const house: Layer[] = [];
    while (written.length + house.length < count) {
      house.push({ text: HOUSE_NOTES[this.pickHouseNote()], by: null, byName: null, paper: 0, final: false });
    }
    const layers = this.shuffle([...written, ...house]);
    const papers = this.paperSequence(layers.length);
    layers.forEach((layer, i) => (layer.paper = papers[i]));
    const host = this.prize ? this.seatById(this.hostId) : undefined;
    layers.push({
      text: this.prize ?? DEFAULT_PRIZE,
      by: host?.id ?? null,
      byName: host?.name ?? null,
      paper: PRIZE_PAPER,
      final: true,
    });
    return layers;
  }

  private pickHouseNote(): number {
    if (this.usedNotes.size >= HOUSE_NOTES.length) this.usedNotes.clear();
    let i = Math.floor(this.host.random() * HOUSE_NOTES.length);
    while (this.usedNotes.has(i)) i = (i + 1) % HOUSE_NOTES.length;
    this.usedNotes.add(i);
    return i;
  }

  private paperSequence(count: number): number[] {
    const out: number[] = [];
    let bag: number[] = [];
    while (out.length < count) {
      if (!bag.length) bag = this.shuffle(Array.from({ length: PAPER_COUNT }, (_, i) => i));
      const next = bag.shift() as number;
      if (out.length && out[out.length - 1] === next && bag.length) bag.push(next);
      else out.push(next);
    }
    return out;
  }

  private nextSeat(fromId: string, accept: (s: SeatRecord) => boolean): SeatRecord | null {
    const i = this.seats.findIndex((s) => s.id === fromId);
    for (let step = 1; step <= this.seats.length; step += 1) {
      const seat = this.seats[(Math.max(i, 0) + step) % this.seats.length];
      if (accept(seat)) return seat;
    }
    return null;
  }

  private minHumanTurns(): number {
    let min = Infinity;
    for (const s of this.seats) if (!s.bot && s.connected) min = Math.min(min, s.turns);
    return min;
  }

  private handOverHost(): void {
    const next = this.seats.find((s) => !s.bot && s.connected);
    if (next) this.hostId = next.id;
  }

  private musicPosition(): number {
    if (!this.music.playing) return this.music.pos;
    return this.music.pos + (this.host.now() - this.music.at) / 1000;
  }

  private setPhaseTimer(fn: () => void, ms: number): void {
    if (this.phaseTimer) this.host.clearTimer(this.phaseTimer);
    this.phaseTimer = this.host.setTimer(() => {
      this.phaseTimer = null;
      fn();
    }, ms);
  }

  private clearTimers(): void {
    for (const t of [this.holdTimer, this.stopTimer, this.graceTimer, this.phaseTimer]) if (t) this.host.clearTimer(t);
    this.holdTimer = this.stopTimer = this.graceTimer = this.phaseTimer = null;
    this.armed = false;
  }

  private publish(): void {
    this.rev += 1;
    this.host.broadcast({ t: "view", view: this.view(), now: this.host.now() });
  }

  private seatById(id: string): SeatRecord | undefined {
    return this.seats.find((s) => s.id === id);
  }

  private uniqueName(name: string, selfId?: string): string {
    const taken = new Set(this.seats.filter((s) => s.id !== selfId).map((s) => s.name.toLowerCase()));
    if (!taken.has(name.toLowerCase())) return name;
    for (let n = 2; ; n += 1) {
      const candidate = `${[...name].slice(0, LIMITS.name - 3).join("")} ${n}`;
      if (!taken.has(candidate.toLowerCase())) return candidate;
    }
  }

  private freeColor(): number {
    const used = new Set(this.seats.map((s) => s.color));
    for (let c = 0; c < 10; c += 1) if (!used.has(c)) return c;
    return this.seats.length % 10;
  }

  private makeId(): string {
    let id = "";
    while (id.length < 10) id += Math.floor(this.host.random() * 36).toString(36);
    return id;
  }

  private between(lo: number, hi: number): number {
    return Math.round(lo + this.host.random() * (hi - lo));
  }

  private shuffle<T>(items: T[]): T[] {
    for (let i = items.length - 1; i > 0; i -= 1) {
      const j = Math.floor(this.host.random() * (i + 1));
      [items[i], items[j]] = [items[j], items[i]];
    }
    return items;
  }
}
