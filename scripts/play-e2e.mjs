import WebSocket from "ws";

const base = process.argv[2] ?? "http://localhost:8888";
const players = Number(process.argv[3] ?? 3);
const guests = Number(process.argv[4] ?? 1);
const wsUrl = `${base.replace(/^http/, "ws")}/api/ws`;
const started = Date.now();
const log = (...args) => console.log(`${((Date.now() - started) / 1000).toFixed(1).padStart(6)}s`, ...args);

function connect(name) {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(wsUrl);
    const player = { name, socket, id: null, view: null, inbox: [], waiters: [] };
    socket.on("message", (data) => {
      const msg = JSON.parse(String(data));
      player.inbox.push(msg);
      if (msg.t === "welcome") player.id = msg.you.id;
      if (msg.t === "welcome" || msg.t === "view") player.view = msg.view;
      if (msg.t === "pass" && player.view?.parcel) player.view.parcel.holder = msg.to;
      for (const waiter of [...player.waiters]) waiter(msg);
    });
    socket.on("open", () => resolve(player));
    socket.on("error", reject);
  });
}

function next(player, predicate, timeoutMs = 30000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`${player.name}: timed out waiting`)), timeoutMs);
    const waiter = (msg) => {
      if (!predicate(msg)) return;
      clearTimeout(timer);
      player.waiters = player.waiters.filter((w) => w !== waiter);
      resolve(msg);
    };
    player.waiters.push(waiter);
  });
}

const send = (player, msg) => player.socket.send(JSON.stringify(msg));

const table = [];
const host = await connect("Asha");
const hi = host.inbox.find((m) => m.t === "hi") ?? (await next(host, (m) => m.t === "hi"));
log("hi", JSON.stringify(hi));
send(host, { t: "create", name: host.name, city: true });
await next(host, (m) => m.t === "welcome");
const code = host.view.code;
log("table", code);
table.push(host);

for (const name of ["Ravi", "Meera", "Kabir", "Zoya", "Dev"].slice(0, players - 1)) {
  const p = await connect(name);
  send(p, { t: "join", code, name, city: true });
  await next(p, (m) => m.t === "welcome");
  table.push(p);
}
for (const p of table) send(p, { t: "wrap", text: `A note from ${p.name}` });
for (let i = 0; i < guests; i += 1) send(host, { t: "guest", add: true });
send(host, { t: "settings", layers: Math.max(3, players + 1), prize: "The last laddoo" });
await new Promise((r) => setTimeout(r, 500));
log("seats", host.view.seats.map((s) => `${s.name}${s.bot ? "(guest)" : ""}`).join(", "));

const unwrapped = new Map();
let finished = null;
for (const p of table) {
  p.socket.on("message", (data) => {
    const msg = JSON.parse(String(data));
    if (msg.t === "pass" && msg.to === p.id) setTimeout(() => send(p, { t: "pass" }), 300 + Math.random() * 900);
    if (msg.t !== "view") return;
    const v = msg.view;
    if (v.parcel?.holder !== p.id) return;
    if (v.phase === "passing" && msg.view.rev && p.lastPassingRev !== v.rev) {
      p.lastPassingRev = v.rev;
      setTimeout(() => send(p, { t: "pass" }), 400);
    }
    if (v.phase === "unwrapping" && p.lastTearRev !== v.rev) {
      p.lastTearRev = v.rev;
      setTimeout(() => send(p, { t: "tear", pts: [100, 100, 500, 500], end: false }), 700);
      setTimeout(() => send(p, { t: "tear", pts: [500, 500, 900, 900], end: true }), 1100);
    }
    if (v.phase === "reveal" && p.lastRevealRev !== v.reveal?.n) {
      p.lastRevealRev = v.reveal?.n;
      unwrapped.set(p.name, (unwrapped.get(p.name) ?? 0) + 1);
      log(`${p.name} unwrapped layer ${v.reveal.n}: "${v.reveal.text}"`);
      setTimeout(() => send(p, { t: "next" }), 900);
    }
    if (v.phase === "finished" && !finished) {
      finished = v;
      log(`${p.name} won: "${v.reveal.text}"`);
    }
  });
}

send(host, { t: "start" });
const deadline = Date.now() + 8 * 60_000;
while (!finished && Date.now() < deadline) await new Promise((r) => setTimeout(r, 250));
if (!finished) {
  console.error("FAILED: game did not finish");
  process.exit(1);
}
const counts = [...unwrapped.values()];
log("turns per player", JSON.stringify(Object.fromEntries(unwrapped)));
log("passes", finished.parcel.passes, "km", finished.parcel.km);
log("credits", JSON.stringify(finished.credits));
const fair = Math.max(...counts) - Math.min(...counts) <= 1 && counts.length === players;
log(fair ? "fair: every player got a turn" : "UNFAIR turn spread");
for (const p of table) p.socket.close(1000);
process.exit(fair ? 0 : 2);
