import { useEffect, useRef, useState } from "preact/hooks";
import { REACTIONS, type Reaction } from "../../shared/protocol.ts";
import { autoTear, canTear, hurry, passNow, slipVisible, tearProgress } from "../director.ts";
import { actions, holder, holding, isHost, km, myId, passCount, seatName, status, view } from "../store.ts";

export const REACTION_GLYPHS: Record<Reaction, string> = { laugh: "😂", clap: "👏", gasp: "😮", heart: "❤️" };
const REACTION_LABELS: Record<Reaction, string> = { laugh: "Laugh", clap: "Clap", gasp: "Gasp", heart: "Love it" };

function useKey(key: string, active: boolean, fn: () => void): void {
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== key || event.repeat) return;
      const target = event.target as HTMLElement;
      if (target.closest("input, textarea, select, button, dialog")) return;
      event.preventDefault();
      fn();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [key, active, fn]);
}

export function Reactions() {
  return (
    <div class="reactions" role="group" aria-label="React">
      {REACTIONS.map((e) => (
        <button class="reaction" onClick={() => actions.react(e)} aria-label={REACTION_LABELS[e]}>
          <span aria-hidden="true">{REACTION_GLYPHS[e]}</span>
        </button>
      ))}
    </div>
  );
}

function Slip() {
  const v = view.value;
  const me = myId.value;
  const reveal = v?.reveal;
  const [othersMay, setOthersMay] = useState(false);
  const done = useRef<HTMLButtonElement>(null);
  const shown = slipVisible.value && !!reveal;
  const mine = reveal?.holder === me;
  useEffect(() => {
    setOthersMay(false);
    const t = setTimeout(() => setOthersMay(true), 15000);
    return () => clearTimeout(t);
  }, [reveal?.n]);
  useEffect(() => {
    if (shown && (mine || isHost.value)) done.current?.focus();
  }, [shown, reveal?.n]);
  if (!v || !reveal || !slipVisible.value) return null;
  const total = v.parcel?.total ?? reveal.n;
  const guest = v.seats.find((s) => s.id === reveal.holder)?.bot;
  return (
    <div class="slip-wrap" role="dialog" aria-modal="false" aria-labelledby="slip-head">
      <article class="slip">
        <p class="slip-head" id="slip-head">
          Layer {reveal.n} of {total} · {mine ? "for you" : `for ${seatName(reveal.holder)}`}
        </p>
        <p class="slip-text">{reveal.text}</p>
      </article>
      <div class="slip-actions">
        {guest && <p class="hint">{seatName(reveal.holder)} is a house guest, so do this one for them.</p>}
        {mine || isHost.value || othersMay ? (
          <button class="btn btn-primary btn-big" ref={done} onClick={() => actions.next()}>
            {mine ? "Done. Start the music" : "Start the music"}
          </button>
        ) : (
          <p class="waiting">Waiting for {seatName(reveal.holder)} to do it.</p>
        )}
        {!mine && <Reactions />}
      </div>
    </div>
  );
}

export function Play() {
  const v = view.value;
  const me = myId.value;
  const mine = holding.value;
  const phase = v?.phase;
  useKey(" ", phase === "passing" && mine, passNow);
  if (!v) return null;
  const holderName = seatName(holder.value);
  const playing = phase === "passing";
  const stoppedOnMe = phase === "unwrapping" && v.parcel?.holder === me;

  return (
    <main class="play">
      <div class="status" aria-hidden="true">
        {playing ? (
          <p class="status-line">
            <span class="notes">♪</span> {mine ? "It's on you. Pass it on!" : `${holderName} has it`}
          </p>
        ) : phase === "unwrapping" ? (
          <p class="status-line stopped">{stoppedOnMe ? "The music stopped on you" : `The music stopped on ${seatName(v.parcel?.holder)}`}</p>
        ) : null}
      </div>

      <Slip />

      <div class="dock" data-occlude="bottom">
        {playing && mine && (
          <>
            <button class={`btn btn-primary btn-big pass-btn${hurry.value ? " hurry" : ""}`} onClick={passNow}>
              Pass it on
            </button>
            <p class="hint">
              <span class="touch-only">or flick the parcel</span>
              <span class="pointer-only">or click the parcel, or press Space</span>
            </p>
          </>
        )}
        {stoppedOnMe && (
          <>
            <p class="hint strong">{canTear.value ? "Tear the paper off. Drag across the parcel." : "Get ready…"}</p>
            <div class="tear-meter" role="progressbar" aria-label="Paper torn" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(tearProgress.value * 100)}>
              <span style={{ width: `${Math.min(100, (tearProgress.value / 0.6) * 100)}%` }} />
            </div>
            <button class="btn btn-small btn-quiet" disabled={!canTear.value} onClick={autoTear}>
              Tear it for me
            </button>
          </>
        )}
        {phase === "unwrapping" && !stoppedOnMe && <p class="waiting">{seatName(v.parcel?.holder)} is tearing it open…</p>}
      </div>

      <Stats />
      {status.value === "retrying" && <p class="conn" role="status">Reconnecting…</p>}
    </main>
  );
}

export function Stats() {
  const v = view.value;
  const parcel = v?.parcel;
  if (!parcel) return null;
  const layersLeft = Math.max(0, parcel.layersLeft);
  return (
    <p class="stats">
      <span>{layersLeft === 1 ? "Last layer" : `${layersLeft} layers left`}</span>
      <span>{passCount.value === 1 ? "1 pass" : `${passCount.value} passes`}</span>
      {km.value > 0 && <span>{km.value.toLocaleString()} km travelled</span>}
    </p>
  );
}
