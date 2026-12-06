import type { Insets, Point, Stage, StageMode, StageSeat, TearStroke } from "../scene/types.ts";

const INKS = ["#e4572e", "#2a9d8f", "#f3a712", "#3a5ba0", "#f49cbb", "#6d2e46", "#2e8b57", "#1f2a44", "#c9a227", "#8a5cf5"];

export function createFlatStage(container: HTMLElement): Stage {
  const root = document.createElement("div");
  root.className = "flat-stage";
  const table = document.createElement("div");
  table.className = "flat-table";
  const parcel = document.createElement("button");
  parcel.className = "flat-parcel";
  parcel.type = "button";
  parcel.tabIndex = -1;
  parcel.setAttribute("aria-hidden", "true");
  root.append(table, parcel);
  container.append(root);

  let mode: StageMode = "hero";
  let seats: StageSeat[] = [];
  let me: string | null = null;
  let holder: string | null = null;
  let focus = false;
  let tearable = false;
  let flickable = false;
  let torn = 0;
  let insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  const anchorListeners = new Set<(anchors: Map<string, Point>) => void>();
  const tearListeners = new Set<(stroke: TearStroke) => void>();
  const flickListeners = new Set<() => void>();

  const free = () => {
    const w = Math.max(1, root.clientWidth - insets.left - insets.right);
    const h = Math.max(1, root.clientHeight - insets.top - insets.bottom);
    return { cx: insets.left + w / 2, cy: insets.top + h / 2, w, h };
  };

  const seatPoint = (index: number): Point => {
    const { cx, cy, w, h } = free();
    const meIndex = Math.max(0, seats.findIndex((s) => s.id === me));
    const angle = Math.PI / 2 + ((index - meIndex) / Math.max(1, seats.length)) * Math.PI * 2;
    return { x: cx + Math.cos(angle) * w * 0.36, y: cy + Math.sin(angle) * h * 0.34 };
  };

  const layout = () => {
    root.dataset.mode = mode;
    const anchors = new Map<string, Point>();
    seats.forEach((seat, i) => anchors.set(seat.id, seatPoint(i)));
    for (const listener of anchorListeners) listener(anchors);
    const { cx, cy } = free();
    let at: Point = { x: cx, y: cy };
    const i = seats.findIndex((s) => s.id === holder);
    if (!focus && mode === "table" && i >= 0) {
      const seat = seatPoint(i);
      at = { x: seat.x + (cx - seat.x) * 0.3, y: seat.y + (cy - seat.y) * 0.3 };
    }
    parcel.style.transform = `translate(${at.x}px, ${at.y}px) translate(-50%, -50%) scale(${focus ? 1.8 : 1})`;
  };

  const observer = new ResizeObserver(layout);
  observer.observe(root);

  const strokeAt = (event: PointerEvent) => {
    const rect = parcel.getBoundingClientRect();
    const x = Math.round(((event.clientX - rect.left) / rect.width) * 1000);
    const y = Math.round(((event.clientY - rect.top) / rect.height) * 1000);
    torn = Math.min(1, torn + 0.06);
    parcel.style.setProperty("--torn", String(torn));
    const stroke: TearStroke = { pts: [x, y], progress: torn, end: torn >= 0.6 };
    for (const listener of tearListeners) listener(stroke);
    if (stroke.end) tearable = false;
  };

  parcel.addEventListener("pointerdown", (event) => {
    if (flickable) for (const listener of flickListeners) listener();
    if (tearable) {
      parcel.setPointerCapture(event.pointerId);
      strokeAt(event);
    }
  });
  parcel.addEventListener("pointermove", (event) => {
    if (tearable && parcel.hasPointerCapture(event.pointerId)) strokeAt(event);
  });

  return {
    canvas: document.createElement("canvas"),
    setMode(next) {
      mode = next;
      layout();
    },
    setInsets(next) {
      insets = next;
      layout();
    },
    setSeats(next, meId) {
      seats = next;
      me = meId;
      table.replaceChildren(
        ...next.map((seat) => {
          const dot = document.createElement("span");
          dot.className = "flat-seat";
          dot.style.background = INKS[seat.color % INKS.length];
          return dot;
        }),
      );
      requestAnimationFrame(() => {
        next.forEach((_, i) => {
          const dot = table.children[i] as HTMLElement | undefined;
          const p = seatPoint(i);
          if (dot) dot.style.transform = `translate(${p.x}px, ${p.y}px) translate(-50%, -50%)`;
        });
        layout();
      });
    },
    onAnchors(listener) {
      anchorListeners.add(listener);
      layout();
      return () => anchorListeners.delete(listener);
    },
    setHolder(id) {
      holder = id;
      layout();
    },
    setPapers(outer) {
      parcel.dataset.paper = String(outer);
    },
    setFocus(next) {
      focus = next;
      layout();
    },
    setTearable(enabled) {
      tearable = enabled;
      if (enabled) {
        torn = 0;
        parcel.style.setProperty("--torn", "0");
      }
    },
    onTear(listener) {
      tearListeners.add(listener);
      return () => tearListeners.delete(listener);
    },
    applyRemoteTear() {
      torn = Math.min(1, torn + 0.06);
      parcel.style.setProperty("--torn", String(torn));
    },
    async tearAway() {
      torn = 0;
      parcel.style.setProperty("--torn", "0");
    },
    onFlick(listener) {
      flickListeners.add(listener);
      return () => flickListeners.delete(listener);
    },
    setFlickable(enabled) {
      flickable = enabled;
    },
    nudge() {
      parcel.animate([{ rotate: "0deg" }, { rotate: "-6deg" }, { rotate: "6deg" }, { rotate: "0deg" }], { duration: 260 });
    },
    setReducedMotion() {
      return;
    },
    dispose() {
      observer.disconnect();
      root.remove();
    },
  };
}
