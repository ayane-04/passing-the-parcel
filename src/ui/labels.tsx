import { floating, slipVisible } from "../director.ts";
import { anchors } from "../stage-host.ts";
import { holder, myId, view } from "../store.ts";
import { REACTION_GLYPHS } from "./play.tsx";

export function SeatLabels() {
  const v = view.value;
  if (!v) return null;
  const points = anchors.value;
  const crowded = v.phase === "lobby" && v.seats.length > 6;
  return (
    <div class={crowded ? "labels crowded" : "labels"} aria-hidden="true">
      {v.seats.map((seat) => {
        const at = points.get(seat.id);
        if (!at || slipVisible.value) return null;
        const classes = ["label", `ink-${seat.color}`, seat.connected ? "" : "away", holder.value === seat.id ? "holding" : "", seat.id === myId.value ? "mine" : ""];
        return (
          <div key={seat.id} class={classes.join(" ")} style={{ transform: `translate(${Math.round(at.x)}px, ${Math.round(at.y)}px)` }}>
            <span class="label-name">{seat.id === myId.value ? "You" : seat.name}</span>
            {seat.city && !seat.bot && <span class="label-city">{seat.city}</span>}
          </div>
        );
      })}
      {floating.value.map((item) => {
        const at = points.get(item.from);
        if (!at) return null;
        return (
          <span key={item.key} class="float" style={{ left: `${Math.round(at.x)}px`, top: `${Math.round(at.y)}px` }}>
            {REACTION_GLYPHS[item.e]}
          </span>
        );
      })}
    </div>
  );
}
