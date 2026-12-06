import { navigate } from "../store.ts";
import { NameForm } from "./name-form.tsx";

export function JoinTable({ code }: { code: string }) {
  return (
    <main class="join" data-occlude="auto">
      <p class="eyebrow">Table {code}</p>
      <h1 class="join-title">Pull up a chair</h1>
      <NameForm mode="join" code={code} />
      <button class="link" onClick={() => navigate("/")}>
        Wrong table? Go back
      </button>
    </main>
  );
}
