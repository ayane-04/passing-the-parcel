import { randomBytes, randomInt } from "node:crypto";
import { PROTOCOL_VERSION, parseClientMessage, type ClientMessage, type ServerMessage } from "../shared/protocol.ts";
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

interface Connection {
  socket: Socket;
  place: Place;
  table: Table | null;
  seat: string | null;
  allowance: number;
  refilledAt: number;
  failedJoins: number;
  warned: boolean;
}

const CODE_LETTERS = "BCDFGHJKLMNPQRSTVWXZ";
const IDLE_TABLE_MS = 10 * 60_000;
const MESSAGES_PER_SECOND = 25;
const BURST = 50;
const MAX_FAILED_JOINS = 12;
const nowhere: Place = { city: null, lat: null, lon: null };

export class Registry {
  private readonly tables = new Map<string, Table>();
  private readonly restoring = new Map<string, Promise<Table | null>>();
  private readonly connections = new Map<Socket, Connection>();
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

  open(socket: Socket, place: Place): void {
    this.connections.set(socket, {
      socket,
      place,
      table: null,
      seat: null,
      allowance: BURST,
      refilledAt: Date.now(),
      failedJoins: 0,
      warned: false,
    });
    this.sendTo(socket, { t: "hi", now: Date.now(), city: place.city, v: PROTOCOL_VERSION });
  }

  close(socket: Socket): void {
    const conn = this.connections.get(socket);
    this.connections.delete(socket);
    if (!conn?.table || !conn.seat) return;
    if (this.socketFor(conn.table, conn.seat)) return;
    conn.table.disconnect(conn.seat);
  }

  async receive(socket: Socket, raw: string): Promise<void> {
    const conn = this.connections.get(socket);
    if (!conn) return;
    if (!this.withinRate(conn)) {
      if (!conn.warned) this.sendTo(socket, { t: "err", code: "rate-limited", msg: "Slow down a little." });
      conn.warned = true;
      return;
    }
    const msg = parseClientMessage(raw);
    if (!msg) {
      this.sendTo(socket, { t: "err", code: "bad-message", msg: "That message didn't make sense." });
      return;
    }
    if (msg.t === "ping") {
      this.sendTo(socket, { t: "pong", c: msg.c, s: Date.now() });
      return;
    }
    if (msg.t === "create" || msg.t === "join" || msg.t === "resume") {
      await this.seat(conn, msg);
      return;
    }
    if (!conn.table || !conn.seat) {
      this.sendTo(socket, { t: "err", code: "no-table", msg: "You're not at a table yet." });
      return;
    }
    this.act(conn, conn.table, conn.seat, msg);
  }

  sweep(now = Date.now()): void {
    for (const [code, table] of this.tables) {
      if (table.connectedHumans() === 0 && now - table.idleSince() > IDLE_TABLE_MS) {
        table.dispose();
        this.tables.delete(code);
      }
    }
  }

  async saveAll(): Promise<number> {
    if (!this.store) return 0;
    const saves: Promise<void>[] = [];
    for (const table of this.tables.values()) {
      if (table.currentPhase === "finished" && table.connectedHumans() === 0) continue;
      saves.push(this.store.save(table.code, table.snapshot()));
    }
    const results = await Promise.allSettled(saves);
    return results.filter((r) => r.status === "fulfilled").length;
  }

  closeAll(code: number, reason: string): void {
    for (const socket of this.connections.keys()) socket.close(code, reason);
  }

  private async seat(conn: Connection, msg: Extract<ClientMessage, { t: "create" | "join" | "resume" }>): Promise<void> {
    if (conn.failedJoins >= MAX_FAILED_JOINS) {
      this.sendTo(conn.socket, { t: "err", code: "rate-limited", msg: "Too many wrong codes. Wait a minute and try again." });
      return;
    }
    if (conn.table && conn.seat) this.detach(conn);

    if (msg.t === "create") {
      const table = this.createTable();
      this.attach(conn, table, msg.name, msg.city ? conn.place : nowhere);
      return;
    }

    const table = await this.findTable(msg.code);
    if (!table) {
      conn.failedJoins += 1;
      this.sendTo(conn.socket, { t: "err", code: "no-table", msg: "There's no table with that code." });
      return;
    }

    if (msg.t === "join") {
      if (table.size >= 10) {
        this.sendTo(conn.socket, { t: "err", code: "table-full", msg: "That table is full." });
        return;
      }
      this.attach(conn, table, msg.name, msg.city ? conn.place : nowhere);
      return;
    }

    if (!table.checkToken(msg.id, msg.token)) {
      conn.failedJoins += 1;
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
    const id = this.makeId();
    const token = randomBytes(24).toString("base64url");
    conn.table = table;
    conn.seat = id;
    const seat = table.addPlayer(name, place, id, token);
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

  private async findTable(code: string): Promise<Table | null> {
    const live = this.tables.get(code);
    if (live) return live;
    if (!this.store) return null;
    let pending = this.restoring.get(code);
    if (!pending) {
      pending = this.store
        .take(code)
        .then((snap) => {
          if (!snap || this.tables.has(code)) return this.tables.get(code) ?? null;
          const table = Table.restore(snap, this.hostFor(code));
          this.tables.set(code, table);
          return table;
        })
        .catch(() => null)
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
      send: (seatId, msg) => {
        const table = this.tables.get(code);
        const socket = table ? this.socketFor(table, seatId) : null;
        if (socket) this.sendTo(socket, msg);
      },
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

  private withinRate(conn: Connection): boolean {
    const now = Date.now();
    conn.allowance = Math.min(BURST, conn.allowance + ((now - conn.refilledAt) / 1000) * MESSAGES_PER_SECOND);
    conn.refilledAt = now;
    if (conn.allowance < 1) return false;
    conn.allowance -= 1;
    conn.warned = false;
    return true;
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

  private makeId(): string {
    return randomBytes(8).toString("hex").slice(0, 10);
  }
}
