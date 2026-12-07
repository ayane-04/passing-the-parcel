import { test } from "node:test";
import assert from "node:assert/strict";
import { Registry, type Socket, type SnapshotStore } from "../server/registry.ts";
import type { ServerMessage, TableView } from "../shared/protocol.ts";
import type { TableSnapshot } from "../server/table.ts";

class FakeSocket implements Socket {
  inbox: ServerMessage[] = [];
  closed: { code?: number; reason?: string } | null = null;

  send(data: string): void {
    if (this.closed) throw new Error("closed");
    this.inbox.push(JSON.parse(data));
  }

  close(code?: number, reason?: string): void {
    this.closed = { code, reason };
  }

  last<T extends ServerMessage["t"]>(t: T): Extract<ServerMessage, { t: T }> | undefined {
    for (let i = this.inbox.length - 1; i >= 0; i -= 1) {
      if (this.inbox[i].t === t) return this.inbox[i] as Extract<ServerMessage, { t: T }>;
    }
    return undefined;
  }

  view(): TableView {
    const welcome = this.last("welcome");
    const view = this.last("view");
    const wIndex = welcome ? this.inbox.lastIndexOf(welcome) : -1;
    const vIndex = view ? this.inbox.lastIndexOf(view) : -1;
    const latest = vIndex > wIndex ? view?.view : welcome?.view;
    if (!latest) throw new Error("no view yet");
    return latest;
  }
}

class MemoryStore implements SnapshotStore {
  data = new Map<string, string>();
  async save(code: string, snapshot: TableSnapshot): Promise<void> {
    this.data.set(code, JSON.stringify(snapshot));
  }
  async take(code: string): Promise<TableSnapshot | null> {
    const raw = this.data.get(code);
    this.data.delete(code);
    return raw ? JSON.parse(raw) : null;
  }
}

const here = { city: "Pune", lat: 18.52, lon: 73.86 };
const send = (registry: Registry, socket: Socket, msg: object) => registry.receive(socket, JSON.stringify(msg));

test("a new connection is greeted with the server time and the visitor's city", () => {
  const registry = new Registry(null);
  const socket = new FakeSocket();
  registry.open(socket, here);
  const hi = socket.last("hi");
  assert.equal(hi?.city, "Pune");
  assert.ok(Math.abs((hi?.now ?? 0) - Date.now()) < 1000);
});

test("create, join and see each other", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  const b = new FakeSocket();
  registry.open(a, here);
  registry.open(b, { city: null, lat: null, lon: null });
  await send(registry, a, { t: "create", name: "Asha", city: true });
  const code = a.view().code;
  assert.match(code, /^[A-Z]{4}$/);
  await send(registry, b, { t: "join", code: code.toLowerCase(), name: "Ravi", city: false });
  const seats = a.view().seats;
  assert.deepEqual(seats.map((s) => [s.name, s.city]), [["Asha", "Pune"], ["Ravi", null]]);
  assert.equal(b.view().host, a.last("welcome")?.you.id);
});

test("hiding your city keeps it off the table", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  registry.open(a, here);
  await send(registry, a, { t: "create", name: "Asha", city: false });
  assert.equal(a.view().seats[0].city, null);
  await send(registry, a, { t: "city", share: true });
  assert.equal(a.view().seats[0].city, "Pune");
});

test("a wrong code is refused, and guessing codes gets cut off", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  registry.open(a, here);
  for (let i = 0; i < 12; i += 1) await send(registry, a, { t: "join", code: "ZZZZ", name: "Guess", city: false });
  assert.equal(a.last("err")?.code, "no-table");
  await send(registry, a, { t: "join", code: "ZZZZ", name: "Guess", city: false });
  assert.equal(a.last("err")?.code, "rate-limited");
});

test("resuming from a new connection takes the seat back and closes the old tab", async () => {
  const registry = new Registry(null);
  const first = new FakeSocket();
  registry.open(first, here);
  await send(registry, first, { t: "create", name: "Asha", city: true });
  const { id, token } = first.last("welcome")!.you;
  const code = first.view().code;
  const second = new FakeSocket();
  registry.open(second, here);
  await send(registry, second, { t: "resume", code, id, token });
  assert.equal(second.last("welcome")?.you.id, id);
  assert.equal(first.closed?.code, 4001);
  registry.close(first);
  assert.equal(second.view().seats[0].connected, true);
});

test("a stolen seat id without the token is refused", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  registry.open(a, here);
  await send(registry, a, { t: "create", name: "Asha", city: true });
  const { id } = a.last("welcome")!.you;
  const b = new FakeSocket();
  registry.open(b, here);
  await send(registry, b, { t: "resume", code: a.view().code, id, token: "x".repeat(32) });
  assert.equal(b.last("err")?.code, "bad-resume");
});

test("closing the socket marks the seat away and leaving removes it", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  const b = new FakeSocket();
  registry.open(a, here);
  registry.open(b, here);
  await send(registry, a, { t: "create", name: "Asha", city: true });
  await send(registry, b, { t: "join", code: a.view().code, name: "Ravi", city: true });
  registry.close(b);
  assert.equal(a.view().seats[1].connected, false);
  const c = new FakeSocket();
  registry.open(c, here);
  await send(registry, c, { t: "join", code: a.view().code, name: "Meera", city: true });
  await send(registry, c, { t: "leave" });
  assert.equal(c.last("left")?.t, "left");
  assert.deepEqual(a.view().seats.map((s) => s.name), ["Asha", "Ravi"]);
});

test("tables survive a restart through the snapshot store", async () => {
  const storeData = new MemoryStore();
  const before = new Registry(storeData);
  const a = new FakeSocket();
  before.open(a, here);
  await send(before, a, { t: "create", name: "Asha", city: true });
  await send(before, a, { t: "wrap", text: "Sing a song" });
  await send(before, a, { t: "guest", add: true });
  const { id, token } = a.last("welcome")!.you;
  const code = a.view().code;
  assert.equal(await before.saveAll(), 1);
  before.closeAll(1012, "Server restarting");
  assert.equal(a.closed?.code, 1012);

  const after = new Registry(storeData);
  const again = new FakeSocket();
  after.open(again, here);
  await send(after, again, { t: "resume", code, id, token });
  const view = again.view();
  assert.equal(view.code, code);
  assert.equal(view.seats.length, 2);
  assert.equal(view.seats[0].wrapped, true);
  assert.equal(storeData.data.size, 0);
});

test("tables nobody is connected to are not saved on shutdown", async () => {
  const storeData = new MemoryStore();
  const registry = new Registry(storeData);
  const a = new FakeSocket();
  registry.open(a, here);
  await send(registry, a, { t: "create", name: "Asha", city: true });
  registry.close(a);
  assert.equal(await registry.saveAll(), 0);
  assert.equal(storeData.data.size, 0);
});

test("a store that fails says busy instead of throwing the seat away", async () => {
  const broken: SnapshotStore = {
    save: async () => undefined,
    take: async () => {
      throw new Error("blob store down");
    },
  };
  const registry = new Registry(broken);
  const a = new FakeSocket();
  registry.open(a, here);
  await send(registry, a, { t: "resume", code: "BCDF", id: "abc123def0", token: "x".repeat(32) });
  assert.equal(a.last("err")?.code, "busy");
});

test("a join waiting on the store and a create right after it don't strand a seat", async () => {
  const slow: SnapshotStore = {
    save: async () => undefined,
    take: () => new Promise((resolve) => setTimeout(() => resolve(null), 30)),
  };
  const registry = new Registry(slow);
  const a = new FakeSocket();
  registry.open(a, here);
  const first = send(registry, a, { t: "join", code: "QQQQ", name: "Asha", city: false });
  const second = send(registry, a, { t: "create", name: "Asha", city: false });
  await Promise.all([first, second]);
  assert.equal(registry.tableCount, 1);
  assert.equal(registry.playerCount, 1);
  assert.equal(a.view().seats.length, 1);
});

test("one address can only open so many tables an hour", async () => {
  const registry = new Registry(null);
  let refused = 0;
  for (let i = 0; i < 22; i += 1) {
    const s = new FakeSocket();
    registry.open(s, here, "203.0.113.9");
    await send(registry, s, { t: "create", name: `Host ${i}`, city: false });
    if (s.last("err")?.code === "busy") refused += 1;
  }
  assert.equal(registry.tableCount, 20);
  assert.equal(refused, 2);
});

test("junk and floods are rejected without breaking the connection", async () => {
  const registry = new Registry(null);
  const a = new FakeSocket();
  registry.open(a, here);
  await registry.receive(a, "{not json");
  assert.equal(a.last("err")?.code, "bad-message");
  await send(registry, a, { t: "create", name: "Asha", city: true });
  for (let i = 0; i < 80; i += 1) await send(registry, a, { t: "ping", c: i });
  assert.equal(a.last("err")?.code, "rate-limited");
  assert.equal(a.closed, null);
});
