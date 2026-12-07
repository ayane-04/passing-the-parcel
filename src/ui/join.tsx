import { navigate } from "../store.ts";
import { NameForm } from "./name-form.tsx";
import { RULES } from "./words.ts";

export function JoinTable({ code }: { code: string }) {
  return (
    <main class="join" data-occlude="auto">
      <p class="eyebrow">Passing the Parcel · Table {code}</p>
      <h1 class="join-title">You're invited</h1>
      <p class="lede">{RULES}</p>
      <NameForm mode="join" code={code} />
      <button class="link" onClick={() => navigate("/")}>
        Back
      </button>
    </main>
  );
}
