import { useEffect, useState } from "preact/hooks";
import { LIMITS, TUNE_IDS, type TuneId } from "../../shared/protocol.ts";
import { actions, isHost, me, myId, view } from "../store.ts";
import { QrCode } from "./qr.tsx";
import { IDEAS, PLACEHOLDER_PRIZES, TUNE_TITLES } from "./words.ts";

function tableLink(code: string): string {
  return `${location.origin}/t/${code}`;
}

export function Invite({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  const link = tableLink(code);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };
  const share = () => navigator.share?.({ title: "Passing the Parcel", text: `Join my table: ${code}`, url: link }).catch(() => undefined);
  return (
    <section class="card invite" aria-labelledby="invite-title">
      <QrCode text={link} label={`QR code for table ${code}`} />
      <div class="invite-text">
        <h2 id="invite-title" class="card-title">
          Table <span class="code">{code}</span>
        </h2>
        <p class="muted">Scan the code, or open the link on each phone.</p>
        <p class="link-line">
          {location.host.split(".").map((part, i) => (
            <>
              {i > 0 && "."}
              {i > 0 && <wbr />}
              {part}
            </>
          ))}
          <wbr />
          <span class="nowrap">/t/{code}</span>
        </p>
        <div class="form-row">
          <button class="btn btn-small" onClick={copy}>
            {copied ? "Copied" : "Copy link"}
          </button>
          {"share" in navigator && (
            <button class="btn btn-small btn-quiet" onClick={share}>
              Share
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function MyLayer() {
  const seat = me.value;
  const [text, setText] = useState("");
  const [editing, setEditing] = useState(!seat?.wrapped);
  const [idea, setIdea] = useState(() => Math.floor(Math.random() * IDEAS.length));

  useEffect(() => {
    if (!seat?.wrapped) setEditing(true);
  }, [seat?.wrapped]);

  const wrap = (event: Event) => {
    event.preventDefault();
    const clean = text.trim();
    if (!clean) return;
    actions.wrap(clean);
    setEditing(false);
  };

  const suggest = () => {
    setText(IDEAS[idea % IDEAS.length]);
    setIdea(idea + 1);
  };

  if (seat?.wrapped && !editing) {
    return (
      <section class="card layer" aria-labelledby="layer-title">
        <h2 id="layer-title" class="card-title">
          Your layer is wrapped
        </h2>
        <p class="slip slip-small">{text || "Wrapped and waiting."}</p>
        <p class="muted">Nobody will know it was you until the last layer comes off.</p>
        <button class="link" onClick={() => setEditing(true)}>
          Change it
        </button>
      </section>
    );
  }

  return (
    <section class="card layer" aria-labelledby="layer-title">
      <h2 id="layer-title" class="card-title">
        Wrap a layer
      </h2>
      <p class="muted">Write a note for whoever unwraps it: a question, a small dare, or something kind.</p>
      <form onSubmit={wrap} class="layer-form">
        <textarea
          value={text}
          onInput={(e) => setText((e.target as HTMLTextAreaElement).value)}
          maxLength={LIMITS.note}
          rows={2}
          aria-label="Your note"
          placeholder="Sing the first line of your favourite song"
        />
        <div class="form-row">
          <button type="button" class="btn btn-small btn-quiet" onClick={suggest}>
            Give me an idea
          </button>
          <button class="btn btn-small" disabled={!text.trim()}>
            Wrap it
          </button>
        </div>
      </form>
    </section>
  );
}

function HostSettings() {
  const v = view.value;
  const [prize, setPrize] = useState("");
  const [placeholder] = useState(() => PLACEHOLDER_PRIZES[Math.floor(Math.random() * PLACEHOLDER_PRIZES.length)]);
  const [layers, setLayers] = useState(v?.settings.layers ?? 6);
  useEffect(() => {
    if (v) setLayers(v.settings.layers);
  }, [v?.settings.layers]);
  if (!v) return null;
  const { tune } = v.settings;
  const changeLayers = (next: number) => {
    const clamped = Math.min(LIMITS.maxLayers, Math.max(LIMITS.minLayers, next));
    setLayers(clamped);
    actions.configure({ layers: clamped });
  };
  const commitPrize = () => actions.configure({ prize: prize.trim() });
  return (
    <section class="card settings" aria-labelledby="settings-title">
      <h2 id="settings-title" class="card-title">
        The parcel
      </h2>
      <label class="field">
        <span class="field-label">What's in the middle?</span>
        <input
          value={prize}
          onInput={(e) => setPrize((e.target as HTMLInputElement).value)}
          onBlur={commitPrize}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          maxLength={LIMITS.prize}
          placeholder={placeholder}
        />
      </label>
      <p class="fine">Only you know this until the last layer comes off. Leave it blank and the winner gets first pick of the leftovers.</p>
      <div class="setting-row">
        <span class="field-label" id="layers-label">
          Layers
        </span>
        <div class="stepper" role="group" aria-labelledby="layers-label">
          <button class="icon-btn" aria-label="Fewer layers" disabled={layers <= LIMITS.minLayers} onClick={() => changeLayers(layers - 1)}>
            −
          </button>
          <output aria-live="polite">{layers}</output>
          <button class="icon-btn" aria-label="More layers" disabled={layers >= LIMITS.maxLayers} onClick={() => changeLayers(layers + 1)}>
            +
          </button>
        </div>
      </div>
      <label class="setting-row">
        <span class="field-label">Music</span>
        <select value={tune} onChange={(e) => actions.configure({ tune: (e.target as HTMLSelectElement).value as TuneId })}>
          {TUNE_IDS.map((id) => (
            <option value={id}>{TUNE_TITLES[id]}</option>
          ))}
        </select>
      </label>
    </section>
  );
}

function People() {
  const v = view.value;
  if (!v) return null;
  const host = isHost.value;
  return (
    <section class="card people" aria-labelledby="people-title">
      <h2 id="people-title" class="card-title">
        At the table <span class="count">{v.seats.length}/10</span>
      </h2>
      <ul class="people-list">
        {v.seats.map((seat) => (
          <li key={seat.id} class={seat.connected ? "" : "away"}>
            <span class={`swatch ink-${seat.color}`} aria-hidden="true" />
            <span class="person">
              <span class="person-name">
                {seat.name}
                {seat.id === myId.value && <span class="tag">you</span>}
                {seat.id === v.host && <span class="tag">host</span>}
              </span>
              <span class="person-meta">
                {seat.bot ? "House guest. Passes, never unwraps." : !seat.connected ? "Away" : seat.wrapped ? "Layer wrapped" : "Writing a layer…"}
                {seat.city && !seat.bot ? ` · ${seat.city}` : ""}
              </span>
            </span>
            {host && seat.bot && (
              <button class="icon-btn" aria-label={`Send ${seat.name} home`} onClick={() => actions.removeGuest(seat.id)}>
                <svg viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            )}
          </li>
        ))}
      </ul>
      {host && v.seats.length < 2 && (
        <p class="fine">On your own? Add a house guest to pass the parcel with, or open a second seat in a new window.</p>
      )}
    </section>
  );
}

export function Lobby() {
  const v = view.value;
  if (!v) return null;
  const host = isHost.value;
  const alone = v.seats.length < 2;
  const hostName = v.seats.find((s) => s.id === v.host)?.name ?? "The host";
  const openSecondSeat = () => window.open(`${tableLink(v.code)}?fresh=1`, "_blank", "noopener,width=430,height=880");
  return (
    <main class="panel lobby" data-occlude="auto">
      {host && <Invite code={v.code} />}
      <p class="rules">
        When the parcel lands on you, pass it on. If the music stops while you're holding it, tear off a layer and read the note out loud.
      </p>
      <MyLayer />
      {host && <HostSettings />}
      {!host && <Invite code={v.code} />}
      <People />
      <div class="dock-lobby">
        {host ? (
          <>
            <button class="btn btn-primary btn-big" disabled={alone} onClick={() => actions.start()}>
              Start the music
            </button>
            <div class="dock-links">
              {v.seats.length < 10 && (
                <button class="link" onClick={() => actions.addGuest()}>
                  Add a house guest
                </button>
              )}
              <button class="link" onClick={openSecondSeat}>
                Open a second seat
              </button>
            </div>
          </>
        ) : (
          <p class="waiting">{hostName} will start the music when everyone's in.</p>
        )}
      </div>
    </main>
  );
}
