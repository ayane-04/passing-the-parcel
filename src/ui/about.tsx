import { useEffect, useState } from "preact/hooks";
import { Sheet } from "./sheet.tsx";

interface Health {
  tables: number;
  players: number;
  region: string | null;
  upSince: number;
}

const REGIONS: Record<string, string> = { cmh: "US East (Ohio)", fra: "Frankfurt" };

function since(ms: number): string {
  const minutes = Math.max(1, Math.round(ms / 60000));
  if (minutes < 90) return minutes === 1 ? "a minute" : `${minutes} minutes`;
  const hours = Math.round(minutes / 60);
  return hours === 1 ? "an hour" : `${hours} hours`;
}

function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}

function LiveServer() {
  const [health, setHealth] = useState<Health | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/health", { signal: controller.signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: Health | null) => setHealth(data))
      .catch(() => setHealth(null));
    return () => controller.abort();
  }, []);
  if (!health) return null;
  const where = health.region ? ` in ${REGIONS[health.region] ?? health.region}` : "";
  return (
    <p class="live-server">
      Right now this server is holding {plural(health.tables, "table", "tables")} with {plural(health.players, "person", "people")} at them. It has been up for{" "}
      {since(Date.now() - health.upSince)}
      {where}.
    </p>
  );
}

export function HowItWorks({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="How it works" onClose={onClose}>
      <ol class="steps">
        <li>One person opens a table and shares the code.</li>
        <li>Everyone writes a note to wrap into the parcel: a question, a small dare, or something kind. Nobody knows who will unwrap theirs.</li>
        <li>The music plays and the parcel goes round. Pass it on as soon as it lands on you.</li>
        <li>When the music stops, whoever is holding the parcel tears off a layer and reads the note out.</li>
        <li>The last layer holds the prize.</li>
      </ol>
      <h3>Who stops the music?</h3>
      <p>
        The server does, so nobody can peek at a note or time their grab. It also makes sure everyone gets a turn before anyone gets a second one, and hands you
        someone else's note whenever there's one left, the way a good aunt would.
      </p>
      <h3>On your own?</h3>
      <p>House guests can fill the empty chairs. They pass the parcel along, but the music only ever stops on people.</p>
      <h3>Playing apart</h3>
      <p>Everyone can be in a different city. Put the table on a video call and the parcel still goes round, and the end screen tells you how far it travelled.</p>
      <h3>Under the hood</h3>
      <p>
        One long-running Netlify Server process holds every table in memory, keeps a WebSocket open to each phone, and runs the music clock. If that process is
        replaced mid-game, it saves the table first and your phones reconnect to the new one.
      </p>
      <LiveServer />
      <h3>Privacy</h3>
      <p>
        There are no accounts. Names and notes only exist while the table is open, and tables are deleted ten minutes after the last person leaves. If the server
        restarts mid-game, the table is saved for up to two hours so you can carry on. Your city is only shown if you allow it.
      </p>
    </Sheet>
  );
}
