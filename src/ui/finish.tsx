import { useEffect, useRef, useState } from "preact/hooks";
import { slipVisible } from "../director.ts";
import { actions, isHost, km, myId, passCount, seatName, view } from "../store.ts";
import { Confetti } from "./confetti.tsx";
import { Reactions } from "./play.tsx";

function journey(passes: number, distance: number, cities: string[]): string {
  const passed = passes === 1 ? "once" : `${passes} times`;
  if (distance <= 0 || cities.length < 2) return `The parcel was passed ${passed}.`;
  const list = cities.length > 2 ? `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}` : cities.join(" and ");
  const round = distance > 40075 ? ", more than once round the Earth" : "";
  return `The parcel was passed ${passed} and travelled ${distance.toLocaleString()} km between ${list}${round}.`;
}

export function Finish() {
  const v = view.value;
  const [credits, setCredits] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (slipVisible.value && !credits) button.current?.focus();
  }, [slipVisible.value, credits]);
  if (!v) return null;
  const prize = v.reveal?.final ? v.reveal : v.history.at(-1);
  const winnerIsMe = prize?.holder === myId.value;
  const cities = [...new Set(v.seats.filter((s) => !s.bot && s.city).map((s) => s.city as string))];
  const list = v.credits ?? [];

  if (!credits) {
    if (!slipVisible.value || !prize) return null;
    return (
      <>
        <Confetti />
        <div class="slip-wrap" role="dialog" aria-modal="false" aria-labelledby="prize-head">
          <article class="slip slip-prize">
            <p class="slip-head" id="prize-head">
              {winnerIsMe ? "You won the prize" : `${seatName(prize.holder)} won the prize`}
            </p>
            <p class="slip-text">{prize.text}</p>
          </article>
          <div class="slip-actions">
            <button class="btn btn-primary btn-big" ref={button} onClick={() => setCredits(true)}>
              See who wrapped what
            </button>
            <Reactions />
          </div>
        </div>
      </>
    );
  }

  return (
    <main class="panel finish" data-occlude="auto">
      <section class="card credits" aria-labelledby="credits-title">
        <h2 id="credits-title" class="card-title">
          Who wrapped what
        </h2>
        <ol class="credit-list">
          {list.map((credit, i) => (
            <li key={i} class={credit.final ? "final" : ""}>
              <span class="credit-text">{credit.text}</span>
              <span class="credit-by">{credit.by ? credit.by : credit.final ? "default prize" : "from the game"}</span>
            </li>
          ))}
        </ol>
        <p class="muted">{journey(passCount.value, km.value, cities)}</p>
      </section>
      <div class="dock-lobby">
        {isHost.value ? (
          <button class="btn btn-primary btn-big" onClick={() => actions.again()}>
            Wrap another parcel
          </button>
        ) : (
          <p class="waiting">Waiting for {seatName(v.host)} to start another round.</p>
        )}
      </div>
    </main>
  );
}
