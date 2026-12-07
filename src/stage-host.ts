import { signal } from "@preact/signals";
import type { AudioEngine } from "./audio/types.ts";
import type { Point, Stage } from "./scene/types.ts";
import { createFlatStage } from "./ui/flat-stage.ts";

export const stage = signal<Stage | null>(null);
export const anchors = signal<Map<string, Point>>(new Map());
export const flat = signal(false);
export const audio = signal<AudioEngine | null>(null);

export async function mountStage(container: HTMLElement, reducedMotion: boolean): Promise<() => void> {
  let instance: Stage;
  try {
    const { createStage } = await import("./scene/stage.ts");
    instance = createStage({ container, reducedMotion });
  } catch {
    instance = createFlatStage(container);
    flat.value = true;
  }
  const stopAnchors = instance.onAnchors((next) => (anchors.value = new Map(next)));
  stage.value = instance;
  return () => {
    stopAnchors();
    instance.dispose();
    stage.value = null;
  };
}

export async function loadAudio(): Promise<AudioEngine | null> {
  if (audio.value) return audio.value;
  if (!("AudioContext" in window)) return null;
  try {
    const load = Object.values(import.meta.glob<typeof import("./audio/engine.ts")>("./audio/engine.ts"))[0];
    if (!load) return null;
    const { createAudioEngine } = await load();
    audio.value = createAudioEngine();
  } catch {
    audio.value = null;
  }
  return audio.value;
}
