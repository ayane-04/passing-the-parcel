import { createHash, randomBytes, randomInt } from "node:crypto";
import { LIMITS, PROTOCOL_VERSION, parseClientMessage, type ClientMessage, type ServerMessage } from "../shared/protocol.ts";
import type { Place } from "./geo.ts";
import { Table, type TableHost, type TableSnapshot } from "./table.ts";

export interface Socket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface SnapshotStore {
  save(code: string, snapshot: TableSnapshot): Promise<void>;
  take(code: string): Promise<TableSnapshot | null>;
}

interface Bucket {
  allowance: number;
  refilledAt: number;
}

interface Connection {
  socket: Socket;
  place: Place;
  ip: string;
  table: Table | null;
  seat: string | null;
  queue: Promise<void>;
  messages: Bucket;
  changes: Bucket;
  failedJoins: number[];
  warned: boolean;
}

const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const IDLE_TABLE_MS = 10 * 60_000;
const MAX_TABLES = 1500;
const TABLES_PER_IP_PER_HOUR = 20;
const FAILED_JOINS_PER_MINUTE = 12;
const STORE_TIMEOUT_MS = 4000;
const CHANGES = new Set<ClientMessage["t"]>(["rename", "city", "wrap", "settings", "guest", "start", "again"]);
const nowhere: Place = { city: null, lat: null, lon: null };

const hashToken = (token: string) => createHash("sha256").update(token).digest("base64url");

function take(bucket: Bucket, perSecond: number, burst: number): boolean {
  const now = Date.now();
  bucket.allowance = Math.min(burst, bucket.allowance + ((now - bucket.refilledAt) / 1000) * perSecond);
  bucket.refilledAt = now;
  if (bucket.allowance < 1) return false;
  bucket.allowance -= 1;
  return true;
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timed out")), ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export class Registry {
  private readonly tables = new Map<string, Table>();
  private readonly restoring = new Map<string, Promise<Table | null>>();
  private readonly connections = new Map<Socket, Connection>();
  private readonly createdBy = new Map<string, number[]>();
  private readonly store: SnapshotStore | null;

  constructor(store: SnapshotStore | null) {
    this.store = store;
  }

  get tableCount(): number {
    return this.tables.size;
  }

  get playerCount(): number {
    let n = 0;
    for (const table of this.tables.values()) n += table.connectedHumans();
    return n;
  }

  open(socket: Socket, place: Place, ip = "", region: string | null = null): void {
    const now = Date.now();
    this.connections.set(socket, {
      socket,
      place,
      ip,
      table: null,
      seat: null,
      queue: Promise.resolve(),
      messages: { allowance: 50, refilledAt: now },
      changes: { allowance: 12, refilledAt: now },
      failedJoins: [],
      warned: false,
    });
    this.sendTo(socket, { t: "hi", now, city: place.city, region, v: PROTOCOL_VERSION });
  }

  close(socket: Socket): void {
    const conn = this.connections.get(socket);
    this.connections.delete(socket);
    if (!conn?.table || !conn.seat) return;
    if (this.socketFor(conn.table, conn.seat)) return;
    conn.table.disconnect(conn.seat);
  }

  receive(socket: Socket, raw: string): Promise<void> {
    const conn = this.connections.get(socket);
    if (!conn) return Promise.resolve();
    if (!take(conn.messages, 25, 50)) {
      if (!conn.warned) this.sendTo(socket, { t: "err", code: "rate-limited", msg: "Slow down a little." });
      conn.warned = true;
      return conn.queue;
    }
    conn.warned = false;
    conn.queue = conn.queue.then(() => this.handle(conn, raw)).catch(() => undefined);
    return conn.queue;
  }

  sweep(now = Date.now()): void {
    for (const [code, table] of this.tables) {
      if (table.connectedHumans() === 0 && now - table.idleSince() > IDLE_TABLE_MS) {
        table.dispose();
        this.tables.delete(code);
      }
    }
    for (const [ip, times] of this.createdBy) {
      const recent = times.filter((t) => now - t < 3_600_000);
      if (recent.length) this.createdBy.set(ip, recent);
      else this.createdBy.delete(ip);
    }
  }

  async saveAll(): Promise<number> {
    if (!this.store) return 0;
    const saves: Promise<void>[] = [];
    for (const table of this.tables.values()) {
      if (table.connectedHumans() === 0) continue;
      saves.push(this.store.save(table.code, table.snapshot()));
    }
    const results = await Promise.allSettled(saves);
    return results.filter((r) => r.status === "fulfilled").length;
  }

  closeAll(code: number, reason: string): void {
    for (const socket of this.connections.keys()) socket.close(code, reason);
  }

  private async handle(conn: Connection, raw: string): Promise<void> {
    if (!this.connections.has(conn.socket)) return;
    const msg = parseClientMessage(raw);
    if (!msg) {
      this.sendTo(conn.socket, { t: "err", code: "bad-message", msg: "That message didn't make sense." });
      return;
    }
    if (msg.t === "ping") {
      this.sendTo(conn.socket, { t: "pong", c: msg.c, s: Date.now() });
      return;
    }
    if (CHANGES.has(msg.t) && !take(conn.changes, 6, 12)) {
      this.sendTo(conn.socket, { t: "err", code: "rate-limited", msg: "Slow down a little." });
      return;
    }
    if (msg.t === "create" || msg.t === "join" || msg.t === "resume") {
      await this.seat(conn, msg);
      return;
    }
    if (!conn.table || !conn.seat) {
      this.sendTo(conn.socket, { t: "err", code: "no-table", msg: "You're not at a table yet." });
      return;
    }
    this.act(conn, conn.table, conn.seat, msg);
  }

  private async seat(conn: Connection, msg: Extract<ClientMessage, { t: "create" | "join" | "resume" }>): Promise<void> {
    const now = Date.now();
    conn.failedJoins = conn.failedJoins.filter((t) => now - t < 60_000);
    if (msg.t !== "create" && conn.failedJoins.length >= FAILED_JOINS_PER_MINUTE) {
      this.sendTo(conn.socket, { t: "err", code: "rate-limited", msg: "Too many wrong codes. Wait a minute and try again." });
      return;
    }
    if (conn.table && conn.seat) this.detach(conn);

    if (msg.t === "create") {
      const recent = (this.createdBy.get(conn.ip) ?? []).filter((t) => now - t < 3_600_000);
      if (this.tables.size >= MAX_TABLES || (conn.ip && recent.length >= TABLES_PER_IP_PER_HOUR)) {
        this.sendTo(conn.socket, { t: "err", code: "busy", msg: "Too many tables are open right now. Try again in a little while." });
        return;
      }
      recent.push(now);
      if (conn.ip) this.createdBy.set(conn.ip, recent);
      this.attach(conn, this.createTable(), msg.name, msg.city ? conn.place : nowhere);
      return;
    }

    let table: Table | null;
    try {
      table = await this.findTable(msg.code);
    } catch {
      this.sendTo(conn.socket, { t: "err", code: "busy", msg: "The server is catching its breath. Trying again…" });
      return;
    }
    if (!this.connections.has(conn.socket)) return;
    if (!table) {
      conn.failedJoins.push(Date.now());
      this.sendTo(conn.socket, { t: "err", code: "no-table", msg: "There's no table with that code." });
      return;
    }

    if (msg.t === "join") {
      if (table.size >= LIMITS.seats) {
        this.sendTo(conn.socket, { t: "err", code: "table-full", msg: "That table is full." });
        return;
      }
      this.attach(conn, table, msg.name, msg.city ? conn.place : nowhere);
      return;
    }

    if (!table.checkToken(msg.id, hashToken(msg.token))) {
      conn.failedJoins.push(Date.now());
      this.sendTo(conn.socket, { t: "err", code: "bad-resume", msg: "That seat isn't yours any more." });
      return;
    }
    const previous = this.socketFor(table, msg.id);
    if (previous && previous !== conn.socket) {
      const old = this.connections.get(previous);
      if (old) {
        old.table = null;
        old.seat = null;
      }
      previous.close(4001, "Opened somewhere else");
    }
    conn.table = table;
    conn.seat = msg.id;
    this.sendTo(conn.socket, { t: "welcome", you: { id: msg.id, token: msg.token }, view: table.view(), now: Date.now() });
    table.reconnect(msg.id);
  }

  private attach(conn: Connection, table: Table, name: string, place: Place): void {
    const id = randomBytes(8).toString("hex").slice(0, 10);
    const token = randomBytes(24).toString("base64url");
    conn.table = table;
    conn.seat = id;
    const seat = table.addPlayer(name, place, id, hashToken(token));
    if (!seat) {
      conn.table = null;
      conn.seat = null;
      this.sendTo(conn.socket, { t: "err", code: "table-full", msg: "That table is full." });
      return;
    }
    this.sendTo(conn.socket, { t: "welcome", you: { id, token }, view: table.view(), now: Date.now() });
  }

  private detach(conn: Connection): void {
    const { table, seat } = conn;
    conn.table = null;
    conn.seat = null;
    if (table && seat) table.leave(seat);
  }

  private act(conn: Connection, table: Table, id: string, msg: ClientMessage): void {
    switch (msg.t) {
      case "leave":
        this.detach(conn);
        this.sendTo(conn.socket, { t: "left" });
        return;
      case "rename":
        table.rename(id, msg.name);
        return;
      case "city":
        table.shareCity(id, msg.share ? conn.place : null);
        return;
      case "wrap":
        table.wrap(id, msg.text);
        return;
      case "settings":
        table.configure(id, msg);
        return;
      case "guest":
        if (msg.add) table.addGuest(id);
        else if (msg.id) table.removeGuest(id, msg.id);
        return;
      case "start":
        table.start(id);
        return;
      case "pass":
        if (!table.pass(id).ok) this.sendTo(conn.socket, { t: "view", view: table.view(), now: Date.now() });
        return;
      case "tear":
        table.tear(id, msg.pts, msg.end ?? false);
        return;
      case "next":
        table.next(id);
        return;
      case "again":
        table.again(id);
        return;
      case "react":
        table.react(id, msg.e);
        return;
      default:
        return;
    }
  }

  private findTable(code: string): Promise<Table | null> {
    const live = this.tables.get(code);
    if (live) return Promise.resolve(live);
    if (!this.store) return Promise.resolve(null);
    let pending = this.restoring.get(code);
    if (!pending) {
      pending = withTimeout(this.store.take(code), STORE_TIMEOUT_MS)
        .then((snap) => {
          if (!snap || this.tables.has(code)) return this.tables.get(code) ?? null;
          const table = Table.restore(snap, this.hostFor(code));
          this.tables.set(code, table);
          return table;
        })
        .finally(() => this.restoring.delete(code));
      this.restoring.set(code, pending);
    }
    return pending;
  }

  private createTable(): Table {
    let code = "";
    do {
      code = Array.from({ length: 4 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");
    } while (this.tables.has(code));
    const table = new Table(code, this.hostFor(code));
    this.tables.set(code, table);
    return table;
  }

  private hostFor(code: string): TableHost {
    return {
      now: () => Date.now(),
      random: () => Math.random(),
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
      broadcast: (msg, exceptSeatId) => {
        const table = this.tables.get(code);
        if (!table) return;
        const data = JSON.stringify(msg);
        for (const conn of this.connections.values()) {
          if (conn.table === table && conn.seat !== exceptSeatId) this.sendRaw(conn.socket, data);
        }
      },
    };
  }

  private socketFor(table: Table, seatId: string): Socket | null {
    for (const conn of this.connections.values()) {
      if (conn.table === table && conn.seat === seatId) return conn.socket;
    }
    return null;
  }

  private sendTo(socket: Socket, msg: ServerMessage): void {
    this.sendRaw(socket, JSON.stringify(msg));
  }

  private sendRaw(socket: Socket, data: string): void {
    try {
      socket.send(data);
    } catch {
      this.close(socket);
    }
  }
}
