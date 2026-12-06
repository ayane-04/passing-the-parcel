import { slipVisible } from "../director.ts";
import { actions, isHost, km, myId, passCount, seatName, view } from "../store.ts";
import { Confetti } from "./confetti.tsx";
import { Reactions } from "./play.tsx";

function journey(passes: number, distance: number, cities: string[]): string {
  const passed = passes === 1 ? "once" : `${passes} times`;
  if (distance <= 0 || cities.length < 2) return `The parcel was passed ${passed}.`;
  const list = cities.length > 2 ? `${cities.slice(0, -1).join(", ")} and ${cities.at(-1)}` : cities.join(" and ");
  const round = distance > 40075 ? `, more than once round the Earth` : "";
  return `The parcel was passed ${passed} and travelled ${distance.toLocaleString()} km between ${list}${round}.`;
}

export function Finish() {
  const v = view.value;
  if (!v) return null;
  const prize = v.reveal?.final ? v.reveal : v.history.at(-1);
  const winnerIsMe = prize?.holder === myId.value;
  const cities = [...new Set(v.seats.filter((s) => !s.bot && s.city).map((s) => s.city as string))];
  const credits = v.credits ?? [];
  return (
    <main class="panel finish" data-occlude="auto">
      {slipVisible.value && <Confetti />}
      {prize && (
        <article class={`slip slip-prize${slipVisible.value ? "" : " unrevealed"}`} aria-labelledby="prize-head" aria-hidden={!slipVisible.value}>
          <p class="slip-head" id="prize-head">
            {winnerIsMe ? "You won the prize" : `${seatName(prize.holder)} won the prize`}
          </p>
          <p class="slip-text">{prize.text}</p>
        </article>
      )}
      <Reactions />
      <section class="card credits" aria-labelledby="credits-title">
        <h2 id="credits-title" class="card-title">
          Who wrapped what
        </h2>
        <ol class="credit-list">
          {credits.map((credit, i) => (
            <li key={i} class={credit.final ? "final" : ""}>
              <span class="credit-text">{credit.text}</span>
              <span class="credit-by">{credit.by ? credit.by : credit.final ? "the default prize" : "from the house"}</span>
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
          <p class="waiting">{seatName(v.host)} can start another round.</p>
        )}
      </div>
    </main>
  );
}
