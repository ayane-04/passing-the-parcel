import type { TuneId } from "../../shared/protocol.ts";

export type SfxName = "pass" | "catch" | "stop" | "tear" | "reveal" | "prize" | "join" | "tick" | "nope";

export interface TuneInfo {
  id: TuneId;
  title: string;
  duration: number;
}

export interface AudioEngine {
  readonly tunes: readonly TuneInfo[];
  readonly muted: boolean;
  unlock(): Promise<void>;
  setMuted(muted: boolean): void;
  play(tune: TuneId, positionSec: number): void;
  stop(opts?: { windDown?: boolean }): void;
  position(): number | null;
  sfx(name: SfxName): void;
  dispose(): void;
}
