import type { ServerMessage } from "../shared/protocol.ts";
import type { TableHost } from "../server/table.ts";

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export class FakeHost implements TableHost {
  time = 1_800_000_000_000;
  messages: { to: string | "*"; except?: string; msg: ServerMessage }[] = [];
  private timers: Timer[] = [];
  private nextId = 1;
  private readonly rand: () => number;
  listeners: ((msg: ServerMessage) => void)[] = [];

  constructor(seed = 1) {
    this.rand = seeded(seed);
  }

  now(): number {
    return this.time;
  }

  random(): number {
    return this.rand();
  }

  setTimer(fn: () => void, ms: number): unknown {
    const timer = { id: this.nextId++, at: this.time + Math.max(0, ms), fn };
    this.timers.push(timer);
    return timer.id;
  }

  clearTimer(handle: unknown): void {
    this.timers = this.timers.filter((t) => t.id !== handle);
  }

  send(seatId: string, msg: ServerMessage): void {
    this.messages.push({ to: seatId, msg });
  }

  broadcast(msg: ServerMessage, exceptSeatId?: string): void {
    this.messages.push({ to: "*", except: exceptSeatId, msg });
    for (const listener of this.listeners) listener(msg);
  }

  advance(ms: number): void {
    const end = this.time + ms;
    for (;;) {
      this.timers.sort((a, b) => a.at - b.at || a.id - b.id);
      const due = this.timers[0];
      if (!due || due.at > end) break;
      this.timers.shift();
      this.time = due.at;
      due.fn();
    }
    this.time = end;
  }

  pending(): number {
    return this.timers.length;
  }
}
