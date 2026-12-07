import { batch, computed, signal } from "@preact/signals";
import type { ClientMessage, Reaction, ServerMessage, TableView, TuneId } from "../shared/protocol.ts";
import { Link, type LinkStatus } from "./net.ts";

export interface Ticket {
  code: string;
  id: string;
  token: string;
}

export type GameEvent =
  | { kind: "pass"; from: string; to: string; auto: boolean }
  | { kind: "tear"; by: string; pts: number[]; end: boolean }
  | { kind: "react"; from: string; e: Reaction };

const TICKET_KEY = "ptp:ticket";
const NAME_KEY = "ptp:name";

function readTicket(): Ticket | null {
  try {
    const params = new URLSearchParams(location.search);
    if (params.has("fresh")) {
      sessionStorage.removeItem(TICKET_KEY);
      history.replaceState(null, "", location.pathname);
      return null;
    }
    const raw = sessionStorage.getItem(TICKET_KEY);
    return raw ? (JSON.parse(raw) as Ticket) : null;
  } catch {
    return null;
  }
}

function writeTicket(ticket: Ticket | null): void {
  try {
    if (ticket) sessionStorage.setItem(TICKET_KEY, JSON.stringify(ticket));
    else sessionStorage.removeItem(TICKET_KEY);
  } catch {
    return;
  }
}

export function savedName(): string {
  try {
    return localStorage.getItem(NAME_KEY) ?? "";
  } catch {
    return "";
  }
}

function rememberName(name: string): void {
  try {
    localStorage.setItem(NAME_KEY, name);
  } catch {
    return;
  }
}

export const route = signal(location.pathname);

window.addEventListener("popstate", () => (route.value = location.pathname));

export function navigate(path: string, replace = false): void {
  if (location.pathname !== path) {
    if (replace) history.replaceState(null, "", path);
    else history.pushState(null, "", path);
  }
  route.value = path;
}

export function codeFromPath(path = route.value): string | null {
  const match = /^\/t\/([a-z]{4})\/?$/i.exec(path);
  return match ? match[1].toUpperCase() : null;
}

const wsUrl = `${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/ws`;

export const link = new Link(wsUrl);
export const status = signal<LinkStatus>("connecting");
export const myCity = signal<string | null>(null);
export const playingSolo = signal(false);
export const ticket = signal<Ticket | null>(readTicket());
export const view = signal<TableView | null>(null);
export const holder = signal<string | null>(null);
export const passCount = signal(0);
export const km = signal(0);
export const pending = signal<"create" | "join" | "resume" | null>(null);
export const problem = signal<string | null>(null);
export const lostTable = signal<string | null>(null);

let seatGuestsOnArrival = false;

export const myId = computed(() => ticket.value?.id ?? null);
export const me = computed(() => view.value?.seats.find((s) => s.id === myId.value) ?? null);
export const isHost = computed(() => !!myId.value && view.value?.host === myId.value);
export const holding = computed(() => !!myId.value && holder.value === myId.value);
export const seatName = (id: string | null | undefined) => view.value?.seats.find((s) => s.id === id)?.name ?? "Someone";

const listeners = new Set<(event: GameEvent) => void>();

export function onGameEvent(listener: (event: GameEvent) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function emit(event: GameEvent): void {
  for (const listener of listeners) listener(event);
}

function adopt(next: TableView): void {
  batch(() => {
    view.value = next;
    holder.value = next.parcel?.holder ?? null;
    passCount.value = next.parcel?.passes ?? 0;
    km.value = next.parcel?.km ?? 0;
  });
}

function settle(next: Ticket | null): void {
  ticket.value = next;
  writeTicket(next);
  navigate(next ? `/t/${next.code}` : "/", true);
}

function handle(msg: ServerMessage): void {
  switch (msg.t) {
    case "hi":
      myCity.value = msg.city;
      return;
    case "welcome":
      batch(() => {
        pending.value = null;
        problem.value = null;
        lostTable.value = null;
        settle({ code: msg.view.code, id: msg.you.id, token: msg.you.token });
        adopt(msg.view);
      });
      if (seatGuestsOnArrival) {
        seatGuestsOnArrival = false;
        for (let i = 0; i < 3; i += 1) link.send({ t: "guest", add: true });
        link.send({ t: "settings", layers: 4 });
      }
      return;
    case "view":
      if (!view.value || msg.view.code !== view.value.code || msg.view.rev >= view.value.rev) adopt(msg.view);
      return;
    case "pass":
      batch(() => {
        holder.value = msg.to;
        passCount.value = msg.passes;
        km.value = msg.km;
      });
      emit({ kind: "pass", from: msg.from, to: msg.to, auto: msg.auto });
      return;
    case "tear":
      emit({ kind: "tear", by: msg.by, pts: msg.pts, end: msg.end });
      return;
    case "react":
      emit({ kind: "react", from: msg.from, e: msg.e });
      return;
    case "left":
      batch(() => {
        settle(null);
        view.value = null;
        holder.value = null;
      });
      return;
    case "err":
      if (msg.code === "busy" && pending.value === "resume" && ticket.value) {
        const saved = ticket.value;
        setTimeout(() => {
          if (ticket.value === saved && pending.value === "resume") link.send({ t: "resume", ...saved });
        }, 1500);
        return;
      }
      if (msg.code === "no-table" || msg.code === "bad-resume") {
        const wasResuming = pending.value === "resume";
        batch(() => {
          pending.value = null;
          if (wasResuming) {
            lostTable.value = ticket.value?.code ?? null;
            settle(null);
            view.value = null;
          } else {
            problem.value = msg.msg;
          }
        });
        return;
      }
      if (msg.code === "table-full" || msg.code === "rate-limited" || msg.code === "busy" || msg.code === "bad-message") {
        pending.value = null;
        problem.value = msg.msg;
      }
      return;
    case "pong":
      return;
  }
}

link.onMessage(handle);
link.onStatus((s) => {
  status.value = s;
  if (s !== "open" && (pending.value === "create" || pending.value === "join")) pending.value = null;
});
link.onOpen(() => {
  const saved = ticket.value;
  if (saved) {
    pending.value = "resume";
    link.send({ t: "resume", ...saved });
  }
});

function send(msg: ClientMessage): boolean {
  const ok = link.send(msg);
  if (!ok) problem.value = "Still connecting. Try again in a moment.";
  return ok;
}

export const actions = {
  create(name: string, shareCity: boolean, withGuests = false) {
    rememberName(name);
    problem.value = null;
    seatGuestsOnArrival = withGuests;
    playingSolo.value = withGuests;
    if (send({ t: "create", name, city: shareCity })) pending.value = "create";
  },
  join(code: string, name: string, shareCity: boolean) {
    rememberName(name);
    problem.value = null;
    playingSolo.value = false;
    if (send({ t: "join", code, name, city: shareCity })) pending.value = "join";
  },
  leave() {
    if (!link.send({ t: "leave" })) {
      settle(null);
      view.value = null;
    }
  },
  rename(name: string) {
    rememberName(name);
    send({ t: "rename", name });
  },
  shareCity(share: boolean) {
    send({ t: "city", share });
  },
  wrap(text: string) {
    send({ t: "wrap", text });
  },
  configure(change: { layers?: number; tune?: TuneId; prize?: string }) {
    send({ t: "settings", ...change });
  },
  addGuest() {
    send({ t: "guest", add: true });
  },
  removeGuest(id: string) {
    send({ t: "guest", add: false, id });
  },
  start() {
    send({ t: "start" });
  },
  pass(): boolean {
    return link.send({ t: "pass" });
  },
  tear(pts: number[], end: boolean) {
    link.send({ t: "tear", pts, end });
  },
  next() {
    send({ t: "next" });
  },
  again() {
    send({ t: "again" });
  },
  react(e: Reaction) {
    link.send({ t: "react", e });
  },
};
