import type { ClientMessage, ServerMessage } from "../shared/protocol.ts";

export type LinkStatus = "connecting" | "open" | "retrying" | "displaced";

interface ClockSample {
  rtt: number;
  offset: number;
}

const RETRY_STEPS = [300, 800, 1500, 3000, 6000];
const PING_EVERY = 5000;
const SILENCE_LIMIT = 15000;

export class Link {
  status: LinkStatus = "connecting";
  private socket: WebSocket | null = null;
  private readonly url: string;
  private attempt = 0;
  private retryTimer: ReturnType<typeof setTimeout> | null = null;
  private pingTimer: ReturnType<typeof setInterval> | null = null;
  private samples: ClockSample[] = [];
  private offset = 0;
  private lastHeard = 0;
  private readonly messageListeners = new Set<(msg: ServerMessage) => void>();
  private readonly statusListeners = new Set<(status: LinkStatus) => void>();
  private readonly openListeners = new Set<() => void>();

  constructor(url: string) {
    this.url = url;
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && this.status === "retrying") this.connectNow();
    });
    window.addEventListener("online", () => {
      if (this.status === "retrying") this.connectNow();
    });
  }

  connect(): void {
    this.connectNow();
  }

  serverNow(): number {
    return Date.now() + this.offset;
  }

  roundTrip(): number | null {
    return this.samples.length ? Math.min(...this.samples.map((s) => s.rtt)) : null;
  }

  send(msg: ClientMessage): boolean {
    if (this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(msg));
    return true;
  }

  onMessage(listener: (msg: ServerMessage) => void): () => void {
    this.messageListeners.add(listener);
    return () => this.messageListeners.delete(listener);
  }

  onStatus(listener: (status: LinkStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onOpen(listener: () => void): () => void {
    this.openListeners.add(listener);
    return () => this.openListeners.delete(listener);
  }

  reclaim(): void {
    if (this.status === "displaced") this.connectNow();
  }

  private connectNow(): void {
    if (this.retryTimer) clearTimeout(this.retryTimer);
    this.retryTimer = null;
    if (this.socket && this.socket.readyState <= WebSocket.OPEN) return;
    this.setStatus(this.attempt === 0 ? "connecting" : "retrying");
    const socket = new WebSocket(this.url);
    this.socket = socket;
    socket.onopen = () => {
      this.samples = [];
      this.lastHeard = Date.now();
      this.setStatus("open");
      for (const listener of this.openListeners) listener();
      this.ping();
      setTimeout(() => this.ping(), 400);
      setTimeout(() => this.ping(), 1200);
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = setInterval(() => {
        if (Date.now() - this.lastHeard > SILENCE_LIMIT) socket.close();
        else this.ping();
      }, PING_EVERY);
    };
    socket.onmessage = (event) => {
      let msg: ServerMessage;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      this.lastHeard = Date.now();
      if (msg.t === "hi") this.attempt = 0;
      if (msg.t === "pong") this.addSample(msg.c, msg.s);
      if (msg.t === "hi" || msg.t === "welcome" || msg.t === "view") this.seedOffset(msg.now);
      for (const listener of this.messageListeners) listener(msg);
    };
    socket.onclose = (event) => {
      if (this.socket !== socket) return;
      this.socket = null;
      if (this.pingTimer) clearInterval(this.pingTimer);
      this.pingTimer = null;
      if (event.code === 4001) {
        this.setStatus("displaced");
        return;
      }
      // 1012 is sent by our onShutdown hook: a fresh instance is already taking traffic.
      const wait = event.code === 1012 ? 0 : RETRY_STEPS[Math.min(this.attempt, RETRY_STEPS.length - 1)];
      this.attempt += 1;
      this.setStatus("retrying");
      this.retryTimer = setTimeout(() => this.connectNow(), document.visibilityState === "hidden" ? Math.max(wait, 2000) : wait);
    };
  }

  private ping(): void {
    this.send({ t: "ping", c: Date.now() });
  }

  private addSample(sentAt: number, serverTime: number): void {
    const now = Date.now();
    const rtt = now - sentAt;
    if (rtt < 0 || rtt > 10_000) return;
    this.samples.push({ rtt, offset: serverTime - (sentAt + rtt / 2) });
    if (this.samples.length > 12) this.samples.shift();
    const best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    this.offset = best.offset;
  }

  private seedOffset(serverTime: number): void {
    if (!this.samples.length) this.offset = serverTime - Date.now();
  }

  private setStatus(status: LinkStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const listener of this.statusListeners) listener(status);
  }
}
