import { useEffect, useRef } from "preact/hooks";
import { announcement, startDirector } from "./director.ts";
import { watchOcclusion } from "./occlusion.ts";
import { reducedMotion } from "./prefs.ts";
import { mountStage, stage } from "./stage-host.ts";
import { codeFromPath, lostTable, pending, status, ticket, view } from "./store.ts";
import { Finish } from "./ui/finish.tsx";
import { Home } from "./ui/home.tsx";
import { JoinTable } from "./ui/join.tsx";
import { SeatLabels } from "./ui/labels.tsx";
import { Lobby } from "./ui/lobby.tsx";
import { Play } from "./ui/play.tsx";
import { TopBar } from "./ui/topbar.tsx";

function StageLayer() {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let unmount: (() => void) | null = null;
    let cancelled = false;
    const mount = () =>
      void mountStage(ref.current as HTMLDivElement, reducedMotion.peek()).then((dispose) => {
        if (cancelled) dispose();
        else unmount = dispose;
      });
    const idle = "requestIdleCallback" in window ? requestIdleCallback(mount, { timeout: 1200 }) : setTimeout(mount, 200);
    const stopDirector = startDirector();
    return () => {
      cancelled = true;
      if ("cancelIdleCallback" in window) cancelIdleCallback(idle as number);
      else clearTimeout(idle);
      stopDirector();
      unmount?.();
    };
  }, []);
  useEffect(() => stage.value?.setReducedMotion(reducedMotion.value), [reducedMotion.value, stage.value]);
  return <div class="stage" ref={ref} aria-hidden="true" />;
}

function Screen() {
  const v = view.value;
  if (ticket.value && v) {
    return (
      <>
        <TopBar />
        <SeatLabels />
        {v.phase === "lobby" ? <Lobby /> : v.phase === "finished" ? <Finish /> : <Play />}
      </>
    );
  }
  if (ticket.value) {
    return <p class="waiting-line">{status.value === "open" || pending.value === "resume" ? "Finding your seat…" : "Connecting…"}</p>;
  }
  const code = codeFromPath();
  if (code) return <JoinTable code={code} />;
  return <Home lost={lostTable.value} />;
}

export function App() {
  useEffect(() => watchOcclusion(document.getElementById("app") as HTMLElement), []);
  return (
    <>
      <StageLayer />
      <Screen />
      <p class="sr-only" aria-live="polite">
        {announcement.value}
      </p>
    </>
  );
}
