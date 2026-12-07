import { useState } from "preact/hooks";
import { muted, reducedMotion } from "../prefs.ts";
import { actions, link, status, view } from "../store.ts";
import { HowItWorks } from "./about.tsx";
import { Invite } from "./lobby.tsx";
import { Sheet } from "./sheet.tsx";

function SoundIcon({ off }: { off: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M4 9h4l5-4v14l-5-4H4z" />
      {off ? <path d="M16 9l5 6M21 9l-5 6" /> : <path d="M16.5 8.5a5 5 0 0 1 0 7M19 6a8.5 8.5 0 0 1 0 12" />}
    </svg>
  );
}

export function TopBar() {
  const v = view.value;
  const [menu, setMenu] = useState(false);
  const [invite, setInvite] = useState(false);
  const [about, setAbout] = useState(false);
  if (!v) return null;
  return (
    <header class="topbar" data-occlude="top">
      <button class="chip" onClick={() => setInvite(true)} aria-label={`Table ${v.code}. Show the invite`}>
        Table <strong>{v.code}</strong>
      </button>
      <div class="topbar-right">
        {status.value === "displaced" && (
          <span class="chip warn">
            This seat is open in another tab.{" "}
            <button class="link" onClick={() => link.reclaim()}>
              Play here
            </button>
          </span>
        )}
        <button class="icon-btn" onClick={() => (muted.value = !muted.value)} aria-pressed={muted.value} aria-label="Mute sound">
          <SoundIcon off={muted.value} />
        </button>
        <button class="icon-btn" onClick={() => setMenu(true)} aria-label="Menu">
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M5 12h.01M12 12h.01M19 12h.01" />
          </svg>
        </button>
      </div>
      {invite && (
        <Sheet title="Invite people" onClose={() => setInvite(false)}>
          <Invite code={v.code} />
        </Sheet>
      )}
      {menu && (
        <Sheet title="Table menu" onClose={() => setMenu(false)}>
          <div class="menu">
            <label class="check">
              <input type="checkbox" checked={reducedMotion.value} onChange={(e) => (reducedMotion.value = (e.target as HTMLInputElement).checked)} />
              <span>Calm mode: less motion on screen</span>
            </label>
            <button
              class="btn btn-quiet"
              onClick={() => {
                setMenu(false);
                setAbout(true);
              }}
            >
              How it works
            </button>
            <button
              class="btn btn-danger"
              onClick={() => {
                setMenu(false);
                actions.leave();
              }}
            >
              Leave the table
            </button>
          </div>
        </Sheet>
      )}
      {about && <HowItWorks onClose={() => setAbout(false)} />}
    </header>
  );
}
