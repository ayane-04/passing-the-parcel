export const PROTOCOL_VERSION = 1;

export const TUNE_IDS = ["jingle", "deck", "wish", "auld"] as const;
export type TuneId = (typeof TUNE_IDS)[number];

export const LIMITS = {
  name: 24,
  note: 100,
  prize: 60,
  seats: 10,
  minLayers: 3,
  maxLayers: 12,
  tearPointsPerMessage: 64,
} as const;

export const PRIZE_PAPER = 99;
export const PAPER_COUNT = 8;
export const REACTIONS = ["laugh", "clap", "gasp", "heart"] as const;
export type Reaction = (typeof REACTIONS)[number];

export type Phase = "lobby" | "passing" | "unwrapping" | "reveal" | "finished";

export interface Seat {
  id: string;
  name: string;
  color: number;
  bot: boolean;
  connected: boolean;
  city: string | null;
  wrapped: boolean;
  turns: number;
}

export interface Settings {
  layers: number;
  tune: TuneId;
  hasPrize: boolean;
}

export interface ParcelState {
  holder: string;
  layersLeft: number;
  total: number;
  passes: number;
  km: number;
  paper: number;
  nextPaper: number;
}

export interface MusicState {
  tune: TuneId;
  playing: boolean;
  pos: number;
  at: number;
}

export interface Reveal {
  n: number;
  holder: string;
  text: string;
  final: boolean;
}

export interface Credit {
  text: string;
  by: string | null;
  final: boolean;
}

export interface TableView {
  code: string;
  rev: number;
  phase: Phase;
  host: string;
  seats: Seat[];
  settings: Settings;
  parcel: ParcelState | null;
  music: MusicState;
  stoppedAt: number | null;
  reveal: Reveal | null;
  history: Reveal[];
  credits: Credit[] | null;
}

export type ClientMessage =
  | { t: "create"; name: string; city: boolean }
  | { t: "join"; code: string; name: string; city: boolean }
  | { t: "resume"; code: string; id: string; token: string }
  | { t: "leave" }
  | { t: "rename"; name: string }
  | { t: "city"; share: boolean }
  | { t: "wrap"; text: string }
  | { t: "settings"; layers?: number; tune?: TuneId; prize?: string }
  | { t: "guest"; add: boolean; id?: string }
  | { t: "start" }
  | { t: "pass" }
  | { t: "tear"; pts: number[]; end?: boolean }
  | { t: "next" }
  | { t: "again" }
  | { t: "react"; e: Reaction }
  | { t: "ping"; c: number };

export type ErrorCode = "bad-message" | "no-table" | "table-full" | "rate-limited" | "bad-resume" | "busy";

export type ServerMessage =
  | { t: "hi"; now: number; city: string | null; region: string | null; v: number }
  | { t: "welcome"; you: { id: string; token: string }; view: TableView; now: number }
  | { t: "view"; view: TableView; now: number }
  | { t: "pass"; from: string; to: string; at: number; passes: number; km: number; auto: boolean }
  | { t: "tear"; by: string; pts: number[]; end: boolean }
  | { t: "react"; from: string; e: Reaction }
  | { t: "pong"; c: number; s: number }
  | { t: "left" }
  | { t: "err"; code: ErrorCode; msg: string };

const CODE_RE = /^[A-Z]{4}$/;
const ID_RE = /^[a-z0-9]{6,16}$/;
const TOKEN_RE = /^[A-Za-z0-9_-]{16,64}$/;

export function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null;
  const text = value.normalize("NFC").replace(/[\u0000-\u001f\u007f\u200b-\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069\ufeff]/g, "").replace(/\s+/g, " ").trim();
  if (!text) return null;
  return [...text].slice(0, max).join("");
}

function isBool(value: unknown): value is boolean {
  return typeof value === "boolean";
}

export function parseClientMessage(raw: string): ClientMessage | null {
  if (raw.length > 4096) return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!data || typeof data !== "object") return null;
  const m = data as Record<string, unknown>;
  switch (m.t) {
    case "create": {
      const name = cleanText(m.name, LIMITS.name);
      return name && isBool(m.city) ? { t: "create", name, city: m.city } : null;
    }
    case "join": {
      const name = cleanText(m.name, LIMITS.name);
      const code = typeof m.code === "string" ? m.code.toUpperCase() : "";
      return name && CODE_RE.test(code) && isBool(m.city) ? { t: "join", code, name, city: m.city } : null;
    }
    case "resume": {
      const code = typeof m.code === "string" ? m.code.toUpperCase() : "";
      if (!CODE_RE.test(code) || typeof m.id !== "string" || !ID_RE.test(m.id)) return null;
      if (typeof m.token !== "string" || !TOKEN_RE.test(m.token)) return null;
      return { t: "resume", code, id: m.id, token: m.token };
    }
    case "rename": {
      const name = cleanText(m.name, LIMITS.name);
      return name ? { t: "rename", name } : null;
    }
    case "city":
      return isBool(m.share) ? { t: "city", share: m.share } : null;
    case "wrap": {
      if (m.text === "") return { t: "wrap", text: "" };
      const text = cleanText(m.text, LIMITS.note);
      return text ? { t: "wrap", text } : null;
    }
    case "settings": {
      const out: { t: "settings"; layers?: number; tune?: TuneId; prize?: string } = { t: "settings" };
      if (m.layers !== undefined) {
        if (typeof m.layers !== "number" || !Number.isInteger(m.layers)) return null;
        out.layers = Math.min(LIMITS.maxLayers, Math.max(LIMITS.minLayers, m.layers));
      }
      if (m.tune !== undefined) {
        if (!TUNE_IDS.includes(m.tune as TuneId)) return null;
        out.tune = m.tune as TuneId;
      }
      if (m.prize !== undefined) {
        if (m.prize === "") out.prize = "";
        else {
          const prize = cleanText(m.prize, LIMITS.prize);
          if (!prize) return null;
          out.prize = prize;
        }
      }
      return out;
    }
    case "guest":
      if (!isBool(m.add)) return null;
      if (m.add) return { t: "guest", add: true };
      return typeof m.id === "string" && ID_RE.test(m.id) ? { t: "guest", add: false, id: m.id } : null;
    case "start":
    case "pass":
    case "next":
    case "again":
    case "leave":
      return { t: m.t };
    case "tear": {
      if (!Array.isArray(m.pts) || m.pts.length > LIMITS.tearPointsPerMessage * 2 || m.pts.length % 2 !== 0) return null;
      const pts: number[] = [];
      for (const n of m.pts) {
        if (typeof n !== "number" || !Number.isFinite(n)) return null;
        pts.push(Math.min(1000, Math.max(0, Math.round(n))));
      }
      return { t: "tear", pts, end: m.end === true };
    }
    case "react":
      return REACTIONS.includes(m.e as Reaction) ? { t: "react", e: m.e as Reaction } : null;
    case "ping":
      return typeof m.c === "number" && Number.isFinite(m.c) ? { t: "ping", c: m.c } : null;
    default:
      return null;
  }
}
