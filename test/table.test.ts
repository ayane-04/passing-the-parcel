import { test } from "node:test";
import assert from "node:assert/strict";
import { Table, TIMING } from "../server/table.ts";
import type { ServerMessage, TableView } from "../shared/protocol.ts";
import { FakeHost, seeded } from "./fake-host.ts";

const nowhere = { city: null, lat: null, lon: null };
const delhi = { city: "New Delhi", lat: 28.6327, lon: 77.2198 };
const london = { city: "London", lat: 51.5072, lon: -0.1276 };

function lastView(host: FakeHost): TableView {
  for (let i = host.messages.length - 1; i >= 0; i -= 1) {
    const m = host.messages[i].msg;
    if (m.t === "view") return m.view;
  }
  throw new Error("no view published");
}

interface Player {
  id: string;
  reactMs: number;
}

function autoplay(table: Table, host: FakeHost, players: Player[], rand: () => number): void {
  const humans = new Map(players.map((p) => [p.id, p]));
  host.listeners.push((msg: ServerMessage) => {
    if (msg.t === "pass" && humans.has(msg.to)) {
      const p = humans.get(msg.to) as Player;
      host.setTimer(() => table.pass(p.id), p.reactMs);
    }
    if (msg.t === "view") {
      const view = msg.view;
      const holder = view.parcel?.holder;
      if (!holder || !humans.has(holder)) return;
      if (view.phase === "unwrapping") host.setTimer(() => table.tear(holder, [100, 100, 900, 900], true), 800 + rand() * 1500);
      if (view.phase === "reveal") host.setTimer(() => table.next(holder), 500 + rand() * 2000);
      if (view.phase === "passing" && view.parcel?.holder === holder) {
        host.setTimer(() => table.pass(holder), (humans.get(holder) as Player).reactMs);
      }
    }
  });
}

function advanceUntil(host: FakeHost, table: Table, phase: string, limitMs = 120_000): void {
  for (let t = 0; t < limitMs && table.currentPhase !== phase; t += 250) host.advance(250);
  assert.equal(table.currentPhase, phase);
}

function setup(seed: number, humans: number, guests: number, places = [delhi]) {
  const host = new FakeHost(seed);
  const table = new Table("BCDF", host);
  const ids: string[] = [];
  for (let i = 0; i < humans; i += 1) {
    const id = `human${i}x`;
    table.addPlayer(`Player ${i}`, places[i % places.length], id, `token-for-player-${i}-abcdef`);
    ids.push(id);
  }
  for (let i = 0; i < guests; i += 1) assert.equal(table.addGuest(ids[0]).ok, true);
  return { host, table, ids };
}

test("one person and three house guests can finish a whole game", () => {
  let guestTurns = 0;
  for (let seed = 7; seed < 27; seed += 1) {
    const { host, table, ids } = setup(seed, 1, 3);
    table.configure(ids[0], { layers: 5 });
    autoplay(table, host, [{ id: ids[0], reactMs: 600 }], seeded(seed + 90));
    assert.equal(table.start(ids[0]).ok, true);
    host.advance(10 * 60_000);
    const view = lastView(host);
    assert.equal(view.phase, "finished", `seed ${seed}`);
    assert.equal(view.history.length, 6);
    assert.equal(view.history.at(-1)?.holder, ids[0], "the prize always goes to a person");
    assert.ok(view.history.some((r) => r.holder === ids[0] && !r.final), "the person unwraps along the way too");
    guestTurns += view.history.filter((r) => r.holder !== ids[0]).length;
  }
  assert.ok(guestTurns >= 10 && guestTurns <= 60, `house guests unwrapped ${guestTurns} of 100 layers`);
});

test("house guests never unwrap when two or more people play", () => {
  const { host, table, ids } = setup(28, 2, 2);
  table.configure(ids[0], { layers: 6 });
  autoplay(table, host, ids.map((id) => ({ id, reactMs: 700 })), seeded(5));
  table.start(ids[0]);
  host.advance(15 * 60_000);
  const view = lastView(host);
  assert.equal(view.phase, "finished");
  assert.ok(view.history.every((r) => ids.includes(r.holder)));
});

test("whoever opened the table gets the host back when they return", () => {
  const { table, ids } = setup(29, 2, 0);
  table.disconnect(ids[0]);
  assert.equal(table.hostSeat, ids[1]);
  table.reconnect(ids[0]);
  assert.equal(table.hostSeat, ids[0]);
});

test("the music stops on whoever has had the fewest turns", () => {
  const { host, table, ids } = setup(3, 3, 0);
  table.configure(ids[0], { layers: 6 });
  autoplay(table, host, ids.map((id, i) => ({ id, reactMs: 500 + i * 300 })), seeded(5));
  table.start(ids[0]);
  host.advance(15 * 60_000);
  const view = lastView(host);
  assert.equal(view.phase, "finished");
  const counts = ids.map((id) => view.history.filter((r) => r.holder === id && !r.final).length);
  assert.deepEqual(counts, [2, 2, 2]);
});

test("even someone who passes instantly gets caught once the music is overdue", () => {
  const { host, table, ids } = setup(23, 1, 2);
  table.configure(ids[0], { layers: 3 });
  autoplay(table, host, [{ id: ids[0], reactMs: 90 }], seeded(4));
  table.start(ids[0]);
  host.advance(4 * 60_000);
  assert.equal(lastView(host).phase, "finished");
});

test("only the holder can pass, and only while the music plays", () => {
  const { host, table, ids } = setup(11, 2, 0);
  table.start(ids[0]);
  assert.equal(table.pass(ids[1]).ok, false);
  assert.equal(table.pass(ids[0]).ok, true);
  assert.equal(lastView(host).phase, "passing");
  advanceUntil(host, table, "unwrapping");
  assert.equal(table.pass(table.view().parcel!.holder).ok, false);
});

test("a held parcel moves on by itself", () => {
  const { host, table, ids } = setup(12, 2, 0);
  table.start(ids[0]);
  const passes: Extract<ServerMessage, { t: "pass" }>[] = [];
  host.listeners.push((m) => {
    if (m.t === "pass") passes.push(m);
  });
  host.advance(TIMING.humanHold + 10);
  assert.equal(passes.length, 1);
  assert.equal(passes[0].from, ids[0]);
  assert.equal(passes[0].auto, true);
});

test("dropping out while holding hands the parcel on, and unwrapping finishes without you", () => {
  const { host, table, ids } = setup(13, 3, 0);
  table.start(ids[0]);
  table.disconnect(ids[0]);
  assert.equal(table.view().parcel?.holder, ids[1]);
  host.advance(TIMING.firstRound[1] + TIMING.armGrace + 5000);
  let view = lastView(host);
  assert.equal(view.phase, "unwrapping");
  table.disconnect(view.parcel!.holder);
  host.advance(TIMING.unwrapTimeoutAway + 10);
  view = lastView(host);
  assert.equal(view.phase, "reveal");
});

test("the parcel skips people who are away", () => {
  const { table, ids } = setup(14, 3, 0);
  table.start(ids[0]);
  table.disconnect(ids[1]);
  table.pass(ids[0]);
  assert.equal(table.view().parcel?.holder, ids[2]);
});

test("notes keep their authors, house notes stay anonymous, and the prize credits the host", () => {
  const { host, table, ids } = setup(15, 2, 0);
  table.wrap(ids[0], "Sing something");
  table.wrap(ids[1], "Tell a joke");
  table.configure(ids[0], { layers: 3, prize: "The last laddoo" });
  autoplay(table, host, ids.map((id) => ({ id, reactMs: 400 })), seeded(1));
  table.start(ids[0]);
  host.advance(15 * 60_000);
  const view = lastView(host);
  assert.equal(view.phase, "finished");
  const credits = view.credits!;
  assert.equal(credits.length, 4);
  assert.deepEqual(credits.at(-1), { text: "The last laddoo", by: "Player 0", final: true });
  assert.ok(credits.some((c) => c.text === "Sing something" && c.by === "Player 0"));
  assert.ok(credits.some((c) => c.text === "Tell a joke" && c.by === "Player 1"));
  assert.equal(credits.filter((c) => c.by === null).length, 1);
});

test("nobody unwraps their own note while someone else's is still inside", () => {
  for (let seed = 30; seed < 70; seed += 1) {
    const { host, table, ids } = setup(seed, 3, 0);
    ids.forEach((id, i) => table.wrap(id, `note ${i}`));
    table.configure(ids[0], { layers: 3 });
    autoplay(table, host, ids.map((id) => ({ id, reactMs: 500 })), seeded(seed));
    table.start(ids[0]);
    host.advance(15 * 60_000);
    const view = lastView(host);
    assert.equal(view.phase, "finished");
    for (const reveal of view.history.filter((r) => !r.final)) {
      const own = `note ${ids.indexOf(reveal.holder)}`;
      assert.notEqual(reveal.text, own, `seed ${seed}: ${reveal.holder} unwrapped their own note`);
    }
  }
});

test("notes and the prize never appear in a view before they are unwrapped", () => {
  const { host, table, ids } = setup(16, 2, 0);
  table.wrap(ids[1], "Secret dare");
  table.configure(ids[0], { prize: "Secret prize" });
  table.start(ids[0]);
  const json = JSON.stringify(host.messages.filter((m) => m.msg.t === "view"));
  assert.equal(json.includes("Secret dare"), false);
  assert.equal(json.includes("Secret prize"), false);
});

test("the parcel counts kilometres between cities", () => {
  const { host, table, ids } = setup(17, 2, 0, [delhi, london]);
  table.start(ids[0]);
  table.pass(ids[0]);
  const km = lastView(host).parcel!.km;
  const passMsg = host.messages.map((m) => m.msg).find((m) => m.t === "pass");
  assert.ok(passMsg && passMsg.t === "pass" && passMsg.km > 6600 && passMsg.km < 6800, `got ${JSON.stringify(passMsg)}`);
  assert.equal(km, 0);
});

test("the parcel survives its holder leaving while everyone else is away", () => {
  for (const guests of [0, 1]) {
    const { host, table, ids } = setup(40 + guests, 2, guests);
    table.configure(ids[0], { layers: 3 });
    table.start(ids[0]);
    table.disconnect(ids[1]);
    table.leave(ids[0]);
    const holder = table.view().parcel!.holder;
    assert.ok(table.view().seats.some((s) => s.id === holder), "the parcel points at a real seat");
    autoplay(table, host, [{ id: ids[1], reactMs: 500 }], seeded(3));
    table.reconnect(ids[1]);
    host.advance(10 * 60_000);
    assert.equal(table.currentPhase, "finished", `stuck with ${guests} guests`);
  }
});

test("a newcomer gets the parcel when its holder is away and nobody else is here", () => {
  const { host, table, ids } = setup(44, 2, 0);
  table.configure(ids[0], { layers: 3 });
  table.start(ids[0]);
  table.leave(ids[1]);
  table.disconnect(ids[0]);
  table.addPlayer("Zoya", nowhere, "zoyazoya01", "hash-for-zoya-0000000");
  autoplay(table, host, [{ id: "zoyazoya01", reactMs: 500 }], seeded(4));
  host.advance(10 * 60_000);
  assert.equal(table.currentPhase, "finished");
});

test("someone else reconnecting doesn't give the holder extra time", () => {
  const { host, table, ids } = setup(45, 3, 0);
  table.start(ids[0]);
  table.disconnect(ids[2]);
  host.advance(2000);
  table.reconnect(ids[2]);
  host.advance(TIMING.humanHold - 2000 + 10);
  assert.equal(table.view().parcel?.holder, ids[1]);
});

test("house guests stop passing when nobody is connected", () => {
  const { host, table, ids } = setup(46, 1, 2);
  table.start(ids[0]);
  table.disconnect(ids[0]);
  const before = host.messages.filter((m) => m.msg.t === "pass").length;
  host.advance(60_000);
  const after = host.messages.filter((m) => m.msg.t === "pass").length;
  assert.ok(after - before <= 1, `${after - before} passes with nobody here`);
  table.reconnect(ids[0]);
  host.advance(5000);
  assert.ok(host.messages.filter((m) => m.msg.t === "pass").length > after, "passing resumes");
});

test("a table saved during a reveal moves on by itself after it comes back", () => {
  const { host, table, ids } = setup(47, 2, 0);
  table.start(ids[0]);
  advanceUntil(host, table, "unwrapping");
  table.tear(table.view().parcel!.holder, [], true);
  assert.equal(table.currentPhase, "reveal");
  const snap = JSON.parse(JSON.stringify(table.snapshot()));
  table.dispose();
  const host2 = new FakeHost(48);
  const restored = Table.restore(snap, host2);
  restored.reconnect(ids[0]);
  host2.advance(TIMING.revealTimeout + 10);
  assert.equal(restored.currentPhase, "passing");
});

test("names stay unique and the host moves on when they leave", () => {
  const host = new FakeHost(18);
  const table = new Table("BCDF", host);
  table.addPlayer("Asha", nowhere, "aaaaaaaa", "token-aaaaaaaaaaaaaaaa");
  const second = table.addPlayer("asha", nowhere, "bbbbbbbb", "token-bbbbbbbbbbbbbbbb");
  assert.equal(second?.name, "asha 2");
  table.leave("aaaaaaaa");
  assert.equal(table.hostSeat, "bbbbbbbb");
});

test("a table saved during unwrapping comes back and finishes", () => {
  const { host, table, ids } = setup(19, 2, 0);
  table.start(ids[0]);
  advanceUntil(host, table, "unwrapping");
  const snap = JSON.parse(JSON.stringify(table.snapshot()));
  table.dispose();
  const host2 = new FakeHost(20);
  const restored = Table.restore(snap, host2);
  restored.reconnect(ids[0]);
  host2.advance(TIMING.unwrapTimeout + 10);
  assert.equal(lastView(host2).phase, "reveal");
});

test("a table saved mid-music starts the next round when someone returns", () => {
  const { table, ids } = setup(21, 2, 0);
  table.start(ids[0]);
  const snap = JSON.parse(JSON.stringify(table.snapshot()));
  table.dispose();
  const host2 = new FakeHost(22);
  const restored = Table.restore(snap, host2);
  assert.equal(restored.view().music.playing, false);
  restored.reconnect(ids[1]);
  const view = lastView(host2);
  assert.equal(view.phase, "passing");
  assert.equal(view.music.playing, true);
});

test("random tables always reach the prize", () => {
  for (let seed = 100; seed < 260; seed += 1) {
    const rand = seeded(seed);
    const humans = 1 + Math.floor(rand() * 5);
    const guests = Math.max(humans === 1 ? 1 : 0, Math.floor(rand() * 4));
    const { host, table, ids } = setup(seed, humans, guests);
    table.configure(ids[0], { layers: 3 + Math.floor(rand() * 6) });
    autoplay(table, host, ids.map((id) => ({ id, reactMs: 200 + rand() * 2500 })), rand);
    table.start(ids[0]);
    for (let minute = 0; minute < 30 && table.currentPhase !== "finished"; minute += 1) {
      if (rand() < 0.1 && humans > 1) {
        const victim = ids[1 + Math.floor(rand() * (humans - 1))];
        table.disconnect(victim);
        host.advance(5000);
        table.reconnect(victim);
      }
      host.advance(60_000);
    }
    const view = lastView(host);
    assert.equal(view.phase, "finished", `seed ${seed} stuck in ${view.phase}`);
    const seatIds = new Set(view.seats.map((s) => s.id));
    assert.ok(view.history.every((r) => seatIds.has(r.holder)), `seed ${seed} revealed to a missing seat`);
  }
});
