import { useState } from "preact/hooks";
import { navigate } from "../store.ts";
import { HowItWorks } from "./about.tsx";
import { NameForm } from "./name-form.tsx";

export function Home({ lost }: { lost: string | null }) {
  const [naming, setNaming] = useState<"table" | "solo" | null>(null);
  const [code, setCode] = useState("");
  const [about, setAbout] = useState(false);

  const join = (event: Event) => {
    event.preventDefault();
    const clean = code.trim().toUpperCase();
    if (/^[A-Z]{4}$/.test(clean)) navigate(`/t/${clean}`);
  };

  return (
    <main class="home" data-occlude="auto">
      <header class="home-head">
        <h1 class="wordmark">
          Passing <em>the</em> Parcel
        </h1>
        <p class="lede">
          Everyone wraps a layer for someone else. The parcel jumps from phone to phone while the music plays, and whoever is holding it when the music
          stops tears one off.
        </p>
      </header>

      {lost && <p class="notice">Table {lost} has closed. Open a new one or join another.</p>}

      {naming ? (
        <NameForm mode="create" solo={naming === "solo"} onBack={() => setNaming(null)} />
      ) : (
        <div class="home-actions">
          <button class="btn btn-primary btn-big" onClick={() => setNaming("table")}>
            Open a table
          </button>
          <button class="link solo-link" onClick={() => setNaming("solo")}>
            Or try it on your own with three house guests
          </button>
          <form class="code-form" onSubmit={join}>
            <label for="join-code" class="field-label">
              Got a code?
            </label>
            <div class="code-row">
              <input
                id="join-code"
                value={code}
                onInput={(e) => setCode((e.target as HTMLInputElement).value.replace(/[^a-z]/gi, "").slice(0, 4))}
                placeholder="ABCD"
                autoCapitalize="characters"
                autoComplete="off"
                spellcheck={false}
                inputMode="text"
                maxLength={4}
              />
              <button class="btn btn-quiet" disabled={code.length !== 4}>
                Join
              </button>
            </div>
          </form>
        </div>
      )}

      <footer class="home-foot">
        <p>For 2 to 10 people, in the same room or on a video call.</p>
        <button class="link" onClick={() => setAbout(true)}>
          How it works
        </button>
      </footer>
      {about && <HowItWorks onClose={() => setAbout(false)} />}
    </main>
  );
}
