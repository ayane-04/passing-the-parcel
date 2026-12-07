import { useState } from "preact/hooks";
import { LIMITS, cleanText } from "../../shared/protocol.ts";
import { actions, myCity, pending, problem, savedName, status } from "../store.ts";

interface Props {
  mode: "create" | "join";
  code?: string;
  solo?: boolean;
  onBack?: () => void;
}

export function NameForm({ mode, code, solo = false, onBack }: Props) {
  const [name, setName] = useState(savedName());
  const [share, setShare] = useState(true);
  const city = myCity.value;
  const busy = pending.value === mode;
  const offline = status.value !== "open";

  const submit = (event: Event) => {
    event.preventDefault();
    if (busy) return;
    const clean = cleanText(name, LIMITS.name);
    if (!clean) {
      problem.value = "Pick a name with some letters in it.";
      return;
    }
    if (mode === "create") actions.create(clean, share && !!city, solo);
    else if (code) actions.join(code, clean, share && !!city);
  };

  return (
    <form class="name-form" onSubmit={submit}>
      <label class="field">
        <span class="field-label">Your name</span>
        <input
          value={name}
          onInput={(e) => setName((e.target as HTMLInputElement).value)}
          maxLength={LIMITS.name}
          autoComplete="nickname"
          enterKeyHint="go"
          required
          autoFocus
        />
      </label>
      {city && (
        <label class="check">
          <input type="checkbox" checked={share} onChange={(e) => setShare((e.target as HTMLInputElement).checked)} />
          <span>Show that I'm in {city}</span>
        </label>
      )}
      {city && <p class="fine">Your city comes from your internet connection. It's only used to show where people are playing from and how far the parcel travels.</p>}
      {problem.value && (
        <p class="problem" role="alert">
          {problem.value}
        </p>
      )}
      <div class="form-row">
        {onBack && (
          <button type="button" class="btn btn-quiet" onClick={onBack}>
            Back
          </button>
        )}
        <button class="btn btn-primary" disabled={busy || offline}>
          {offline ? "Connecting…" : mode === "join" ? "Take a seat" : solo ? "Sit down with the guests" : "Open the table"}
        </button>
      </div>
    </form>
  );
}
