import { effect, signal } from "@preact/signals";

function stored(key: string, fallback: boolean): boolean {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : raw === "1";
  } catch {
    return fallback;
  }
}

function persist(key: string, value: boolean): void {
  try {
    localStorage.setItem(key, value ? "1" : "0");
  } catch {
    return;
  }
}

const systemReduced = matchMedia("(prefers-reduced-motion: reduce)");

export const muted = signal(stored("ptp:muted", false));
export const reducedMotion = signal(stored("ptp:calm", systemReduced.matches));

effect(() => persist("ptp:muted", muted.value));
effect(() => persist("ptp:calm", reducedMotion.value));
effect(() => {
  document.documentElement.classList.toggle("calm", reducedMotion.value);
});
