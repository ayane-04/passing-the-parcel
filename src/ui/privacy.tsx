import { Sheet } from "./sheet.tsx";

export function Privacy({ onClose }: { onClose: () => void }) {
  return (
    <Sheet title="Privacy" onClose={onClose}>
      <p>
        There are no accounts. Names and notes are only used for the game, and they're deleted soon after it ends. If you tick “Show that I'm in…”, the other
        players see your city, which comes from your internet connection.
      </p>
    </Sheet>
  );
}
