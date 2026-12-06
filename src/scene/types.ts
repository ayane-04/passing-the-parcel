export interface StageSeat {
  id: string;
  color: number;
}

export interface Point {
  x: number;
  y: number;
}

export type StageMode = "hero" | "table";

export interface TearStroke {
  pts: number[];
  progress: number;
  end: boolean;
}

export interface Insets {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Stage {
  readonly canvas: HTMLCanvasElement;
  setMode(mode: StageMode): void;
  setInsets(insets: Insets): void;
  setSeats(seats: StageSeat[], meId: string | null): void;
  onAnchors(listener: (anchors: Map<string, Point>) => void): () => void;
  setHolder(id: string | null, opts?: { from?: string; instant?: boolean }): void;
  setPapers(outer: number, inner: number, layersLeft: number, total: number): void;
  setFocus(focus: boolean): void;
  setTearable(enabled: boolean): void;
  onTear(listener: (stroke: TearStroke) => void): () => void;
  applyRemoteTear(pts: number[]): void;
  tearAway(): Promise<void>;
  onFlick(listener: () => void): () => void;
  setFlickable(enabled: boolean): void;
  nudge(kind: "catch" | "reject" | "hurry" | "poke"): void;
  setReducedMotion(reduced: boolean): void;
  dispose(): void;
}

export interface StageOptions {
  container: HTMLElement;
  reducedMotion: boolean;
}
