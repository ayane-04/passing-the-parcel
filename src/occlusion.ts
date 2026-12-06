import type { Insets } from "./scene/types.ts";
import { stage } from "./stage-host.ts";

function measure(): Insets {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const insets: Insets = { top: 0, right: 0, bottom: 0, left: 0 };
  for (const el of document.querySelectorAll<HTMLElement>("[data-occlude]")) {
    const r = el.getBoundingClientRect();
    if (r.width < 1 || r.height < 1) continue;
    let side = el.dataset.occlude;
    if (side === "auto") side = r.left <= 1 && r.right < w * 0.7 ? "left" : r.top > h * 0.15 ? "bottom" : "top";
    if (side === "top") insets.top = Math.max(insets.top, r.bottom);
    else if (side === "bottom") insets.bottom = Math.max(insets.bottom, h - r.top);
    else if (side === "left") insets.left = Math.max(insets.left, r.right);
    else if (side === "right") insets.right = Math.max(insets.right, w - r.left);
  }
  return insets;
}

export function watchOcclusion(root: HTMLElement): () => void {
  let frame = 0;
  let last = "";
  const update = () => {
    frame = 0;
    const insets = measure();
    const key = `${Math.round(insets.top)}|${Math.round(insets.right)}|${Math.round(insets.bottom)}|${Math.round(insets.left)}`;
    if (key === last) return;
    last = key;
    stage.value?.setInsets(insets);
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(update);
  };
  const resize = new ResizeObserver(schedule);
  const mutations = new MutationObserver(() => {
    resize.disconnect();
    for (const el of root.querySelectorAll("[data-occlude]")) resize.observe(el);
    schedule();
  });
  mutations.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["data-occlude", "class"] });
  window.addEventListener("resize", schedule);
  const stopStage = stage.subscribe(() => {
    last = "";
    schedule();
  });
  schedule();
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    mutations.disconnect();
    window.removeEventListener("resize", schedule);
    stopStage();
  };
}
