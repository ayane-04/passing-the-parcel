import { TUNE_IDS, type TuneId } from "../../shared/protocol.ts";
import { createAudioEngine } from "./engine.ts";
import {
  renderLoopSeam,
  renderQuickStop,
  renderResync,
  renderSfx,
  renderTune,
  renderWindDown,
  type Rendered,
} from "./offline.ts";
import { TUNES, type Tune } from "./tunes.ts";
import { encodeWav, toBase64 } from "./wav.ts";
import type { AudioEngine, SfxName } from "./types.ts";

const SFX_NAMES: readonly SfxName[] = ["pass", "catch", "stop", "tear", "reveal", "prize", "join", "tick", "nope"];

interface Job {
  name: string;
  run: () => Promise<Rendered>;
}

interface RenderedWav {
  name: string;
  sampleRate: number;
  seconds: number;
  peak: number;
  wav: string;
}

declare global {
  interface Window {
    audioLab: {
      engine: AudioEngine;
      tunes: readonly Tune[];
      jobs: readonly string[];
      render(name: string): Promise<RenderedWav>;
    };
  }
}

const jobs: Job[] = [
  ...TUNE_IDS.map((id) => ({ name: `tune-${id}`, run: () => renderTune(id, 20) })),
  ...TUNE_IDS.map((id) => ({ name: `seam-${id}`, run: () => renderLoopSeam(id, 4, 6) })),
  ...TUNE_IDS.map((id) => ({ name: `winddown-${id}`, run: () => renderWindDown(id, 5.3, 4, 3) })),
  ...TUNE_IDS.map((id) => ({ name: `quickstop-${id}`, run: () => renderQuickStop(id, 5.3, 4, 1.5) })),
  ...TUNE_IDS.map((id) => ({ name: `continue-${id}`, run: () => renderTune(id, 7, 5.3) })),
  { name: "resync-jingle", run: () => renderResync("jingle", 3) },
  ...SFX_NAMES.map((name) => ({ name: `sfx-${name}`, run: () => renderSfx(name, name === "reveal" || name === "prize" ? 3.5 : 2) })),
  { name: "sfx-tear-burst", run: () => renderSfx("tear", 2.4, 14, 0.08) },
  ...SFX_NAMES.map((name) => {
    const gap = name === "prize" || name === "reveal" ? 1.6 : 0.7;
    return { name: `variation-${name}`, run: () => renderSfx(name, 0.1 + 6 * gap + 0.6, 6, gap) };
  }),
];

async function renderBytes(name: string): Promise<{ bytes: Uint8Array<ArrayBuffer>; sampleRate: number; seconds: number; peak: number }> {
  const job = jobs.find((candidate) => candidate.name === name);
  if (!job) throw new Error(`unknown job ${name}`);
  const { channels, sampleRate } = await job.run();
  let peak = 0;
  for (const channel of channels) for (const sample of channel) peak = Math.max(peak, Math.abs(sample));
  return { bytes: encodeWav(channels, sampleRate), sampleRate, seconds: (channels[0]?.length ?? 0) / sampleRate, peak };
}

async function renderJob(name: string): Promise<RenderedWav> {
  const { bytes, ...rest } = await renderBytes(name);
  return { name, wav: toBase64(bytes), ...rest };
}

const engine = createAudioEngine();
window.audioLab = { engine, tunes: TUNES, jobs: jobs.map((job) => job.name), render: renderJob };
const found = document.getElementById("lab");
if (!found) throw new Error("missing #lab");
const root: HTMLElement = found;

function element<K extends keyof HTMLElementTagNameMap>(tag: K, text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function button(label: string, onClick: () => void): HTMLButtonElement {
  const node = element("button", label);
  node.type = "button";
  node.addEventListener("click", onClick);
  return node;
}

function section(title: string): HTMLElement {
  const node = element("section");
  node.append(element("h2", title));
  root.append(node);
  return node;
}

const status = element("p");
status.id = "status";

const transport = section("Transport");
const muteBox = element("input");
muteBox.type = "checkbox";
muteBox.addEventListener("change", () => engine.setMuted(muteBox.checked));
const muteLabel = element("label");
muteLabel.append(muteBox, " mute");
transport.append(
  button("Unlock audio", () => void engine.unlock()),
  muteLabel,
  status,
);

function playTune(id: TuneId, from: number): void {
  void engine.unlock().then(() => engine.play(id, from));
}

const tunes = section("Tunes");
const position = element("input");
position.type = "number";
position.min = "0";
position.step = "0.5";
position.value = "0";
tunes.append(element("label", "start at (s) "), position);
for (const info of TUNES) {
  const row = element("div");
  const credit = element("p", info.credit);
  credit.className = "credit";
  row.append(
    element("strong", `${info.title} (${info.duration.toFixed(2)} s) `),
    button("Play", () => playTune(info.id, Number(position.value))),
    button("Stop, wind down", () => engine.stop({ windDown: true })),
    button("Stop, quick", () => engine.stop({ windDown: false })),
    credit,
  );
  tunes.append(row);
}

const effects = section("Sound effects");
for (const name of SFX_NAMES) {
  effects.append(button(name, () => void engine.unlock().then(() => engine.sfx(name))));
}
effects.append(
  button("tear x14", () => {
    for (let i = 0; i < 14; i++) setTimeout(() => engine.sfx("tear"), i * 80);
  }),
);

const offline = section("Offline render");
const links = element("div");
offline.append(
  button("Render all to WAV", () => {
    for (const anchor of links.querySelectorAll("a")) URL.revokeObjectURL(anchor.href);
    links.replaceChildren();
    void (async () => {
      for (const job of jobs) {
        const { bytes } = await renderBytes(job.name);
        const link = element("a", `${job.name}.wav`);
        link.href = URL.createObjectURL(new Blob([bytes], { type: "audio/wav" }));
        link.download = `${job.name}.wav`;
        links.append(link, element("br"));
      }
    })();
  }),
  links,
);

setInterval(() => {
  const now = engine.position();
  status.textContent = now === null ? "stopped" : `position ${now.toFixed(2)} s`;
}, 100);
