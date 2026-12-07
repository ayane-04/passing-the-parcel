import { SEAT_COLORS } from "./palette.ts";
import { createPaperLibrary } from "./papers.ts";
import { createStage } from "./stage.ts";
import type { Insets, Point, StageMode, StageSeat, TearStroke } from "./types.ts";

const NAMES = ["You", "Grandma", "Priya", "Uncle Bob", "Leo", "Maya", "Sam", "Aunt Jo", "Kofi", "Ines"];
const CITIES = [null, "Leeds", null, "Pune", null, null, "Oslo", null, "Accra", null];
const TOTAL_LAYERS = 8;

const INSET_PRESETS: Record<string, Insets> = {
  none: { top: 0, right: 0, bottom: 0, left: 0 },
  play: { top: 64, right: 0, bottom: 150, left: 0 },
  lobbyPhone: { top: 56, right: 0, bottom: Math.round(window.innerHeight * 0.58), left: 0 },
  lobbyDesktop: { top: 0, right: 0, bottom: 0, left: 420 },
  homePhone: { top: 0, right: 0, bottom: Math.round(window.innerHeight * 0.45), left: 0 },
};

interface FrameStats {
  frames: number;
  average: number;
  p95: number;
  worst: number;
  over20: number;
}

function byId(id: string): HTMLElement {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing #${id}`);
  return element;
}

const params = new URLSearchParams(location.search);
if (params.has("clean")) document.body.classList.add("clean");
if (params.has("qa")) document.body.classList.add("qa");

let reduced = params.has("reduced");
const stage = createStage({ container: byId("stage"), reducedMotion: reduced });
const labels = byId("labels");
const panel = byId("panel");
const free = byId("free");
const output = document.createElement("output");

let seats: StageSeat[] = [];
let holder = 0;
let paper = 0;
let layersLeft = TOTAL_LAYERS;
let focused = false;
let anchors = new Map<string, Point>();
let insets: Insets = INSET_PRESETS.none;
const tears: TearStroke[] = [];

function status(text: string): void {
  output.textContent = text;
}

function drawLabels(): void {
  labels.replaceChildren(
    ...seats.flatMap((seat, i) => {
      const at = anchors.get(seat.id);
      if (!at) return [];
      const label = document.createElement("div");
      label.className = "label";
      label.style.setProperty("--seat", SEAT_COLORS[seat.color % SEAT_COLORS.length]);
      label.style.transform = `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)`;
      label.append(NAMES[i % NAMES.length]);
      const city = CITIES[i % CITIES.length];
      if (city) {
        const small = document.createElement("small");
        small.textContent = city;
        label.append(small);
      }
      return [label];
    }),
  );
}

function drawFree(): void {
  free.style.left = `${insets.left}px`;
  free.style.top = `${insets.top}px`;
  free.style.right = `${insets.right}px`;
  free.style.bottom = `${insets.bottom}px`;
}

stage.onAnchors((next) => {
  anchors = next;
  drawLabels();
});

stage.onTear((stroke) => {
  tears.push(stroke);
  status(`tear ${Math.round(stroke.progress * 100)}%${stroke.end ? ", done" : ""}`);
  if (stroke.end) {
    stage.setTearable(false);
    void stage.tearAway();
  }
});

stage.onFlick(() => pass());

function setSeatCount(count: number): void {
  seats = Array.from({ length: count }, (_, i) => ({ id: `seat${i}`, color: i % SEAT_COLORS.length }));
  stage.setSeats(seats, seats[0].id);
  holder = Math.min(holder, count - 1);
  stage.setHolder(seats[holder].id, { instant: true });
  drawLabels();
}

function pass(): void {
  if (seats.length === 0) return;
  const from = seats[holder].id;
  holder = (holder + 1) % seats.length;
  stage.setHolder(seats[holder].id, { from });
}

function rapid(count = 15, every = 400): Promise<void> {
  return new Promise((resolve) => {
    let sent = 0;
    const timer = setInterval(() => {
      pass();
      sent += 1;
      if (sent >= count) {
        clearInterval(timer);
        resolve();
      }
    }, every);
  });
}

function setPapers(outer: number, inner: number, left: number): void {
  paper = outer;
  layersLeft = left;
  stage.setPapers(outer, inner, left, TOTAL_LAYERS);
}

function cyclePapers(): void {
  const next = (paper + 1) % 8;
  setPapers(next, (next + 1) % 8, layersLeft);
}

function prize(): void {
  setPapers(99, 99, 1);
}

function swipe(index: number): number[][] {
  const y = 230 + ((index * 157) % 560);
  const tilt = ((index % 3) - 1) * 90;
  const points: number[] = [];
  for (let k = 0; k <= 40; k += 1) {
    const t = k / 40;
    const x = 110 + t * 780;
    points.push(Math.round(x), Math.round(y + tilt * (t - 0.5) + Math.sin(t * 6 + index) * 18));
  }
  const chunks: number[][] = [];
  for (let start = 0; start < points.length - 2; start += 16) {
    const slice = points.slice(start, start + 18);
    chunks.push(start === 0 ? [slice[0], slice[1], ...slice] : slice);
  }
  return chunks;
}

async function autoTear(strokes = 4, gap = 70): Promise<void> {
  for (let s = 0; s < strokes; s += 1) {
    for (const chunk of swipe(s)) {
      stage.applyRemoteTear(chunk);
      await new Promise((resolve) => setTimeout(resolve, gap));
    }
  }
}

function setMode(mode: StageMode): void {
  stage.setMode(mode);
}

function setFocus(next: boolean): void {
  focused = next;
  stage.setFocus(next);
}

function setInsets(name: string): void {
  insets = INSET_PRESETS[name] ?? INSET_PRESETS.none;
  stage.setInsets(insets);
  drawFree();
}

function setReduced(next: boolean): void {
  reduced = next;
  stage.setReducedMotion(next);
}

function measure(duration: number): Promise<FrameStats> {
  return new Promise((resolve) => {
    const intervals: number[] = [];
    let last = 0;
    const start = performance.now();
    const step = (now: number) => {
      if (last) intervals.push(now - last);
      last = now;
      if (now - start < duration) {
        requestAnimationFrame(step);
        return;
      }
      const sorted = [...intervals].sort((a, b) => a - b);
      const total = intervals.reduce((sum, value) => sum + value, 0);
      resolve({
        frames: intervals.length,
        average: total / Math.max(1, intervals.length),
        p95: sorted[Math.floor(sorted.length * 0.95)] ?? 0,
        worst: sorted[sorted.length - 1] ?? 0,
        over20: intervals.filter((value) => value > 20).length,
      });
    };
    requestAnimationFrame(step);
  });
}

const buttons: [string, () => void][] = [
  ["Hero", () => setMode("hero")],
  ["Table", () => setMode("table")],
  ["2 seats", () => setSeatCount(2)],
  ["4 seats", () => setSeatCount(4)],
  ["6 seats", () => setSeatCount(6)],
  ["10 seats", () => setSeatCount(10)],
  ["Pass", pass],
  ["Rapid passes", () => void rapid()],
  ["Focus", () => setFocus(!focused)],
  ["Tearable", () => stage.setTearable(true)],
  ["Auto-tear", () => void autoTear()],
  ["Tear away", () => void stage.tearAway()],
  ["Cycle papers", cyclePapers],
  ["Prize", prize],
  ["Reduced motion", () => setReduced(!reduced)],
  ["Flickable", () => stage.setFlickable(true)],
  ["Catch", () => stage.nudge("catch")],
  ["Reject", () => stage.nudge("reject")],
  ["Hurry", () => stage.nudge("hurry")],
  ["Poke", () => stage.nudge("poke")],
  ["Insets: none", () => setInsets("none")],
  ["Insets: play", () => setInsets("play")],
  ["Insets: lobby", () => setInsets(window.innerWidth > window.innerHeight ? "lobbyDesktop" : "lobbyPhone")],
  ["Measure 3s", () => void measure(3000).then((stats) => status(`avg ${stats.average.toFixed(1)} ms, p95 ${stats.p95.toFixed(1)} ms, worst ${stats.worst.toFixed(1)} ms`))],
];

for (const [text, action] of buttons) {
  const button = document.createElement("button");
  button.type = "button";
  button.textContent = text;
  button.addEventListener("click", action);
  panel.append(button);
}
panel.append(output);

function showSwatches(): void {
  const library = createPaperLibrary(512, 1);
  const sheet = document.createElement("div");
  sheet.style.cssText = "position:fixed;inset:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:10px;padding:10px;background:#16121c;overflow:auto;z-index:5";
  for (const index of [0, 1, 2, 3, 4, 5, 6, 7, 99, -1]) {
    const source = library.paper(index).texture.image as HTMLCanvasElement;
    const swatch = document.createElement("canvas");
    swatch.width = 512;
    swatch.height = 512;
    swatch.style.cssText = "width:100%;aspect-ratio:1;border-radius:6px";
    swatch.getContext("2d")?.drawImage(source, 0, 0);
    sheet.append(swatch);
  }
  document.body.append(sheet);
}

setPapers(0, 1, TOTAL_LAYERS);
drawFree();
if (params.has("swatches")) showSwatches();

Object.assign(window, {
  lab: {
    stage,
    seats: setSeatCount,
    mode: setMode,
    pass,
    rapid,
    focus: setFocus,
    papers: setPapers,
    cyclePapers,
    prize,
    autoTear,
    insets: setInsets,
    reduced: setReduced,
    measure,
    tears,
    anchors: () => Object.fromEntries(anchors),
    get ready() {
      return byId("stage").querySelector("canvas")?.style.opacity === "1";
    },
  },
});
