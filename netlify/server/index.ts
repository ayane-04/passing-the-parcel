import { getStore } from "@netlify/blobs";
import { onHealthCheck, onShutdown, upgradeWebSocket, type Config, type Context } from "@netlify/server";
import type { Place } from "../../server/geo.ts";
import { Registry, type SnapshotStore } from "../../server/registry.ts";
import type { TableSnapshot } from "../../server/table.ts";

const startedAt = Date.now();

const savedTables = () => getStore({ name: "saved-tables", consistency: "strong" });

const store: SnapshotStore = {
  async save(code, snapshot) {
    await savedTables().setJSON(code, snapshot);
  },
  async take(code) {
    const tables = savedTables();
    const snapshot = (await tables.get(code, { type: "json" })) as TableSnapshot | null;
    if (snapshot) await tables.delete(code);
    return snapshot;
  },
};

const registry = new Registry(store);

setInterval(() => registry.sweep(), 30_000).unref();

onShutdown(async () => {
  await registry.saveAll();
  registry.closeAll(1012, "Server restarting");
});

onHealthCheck(() => ({
  namedMetrics: { tables: registry.tableCount, players: registry.playerCount },
}));

function placeOf(context: Context): Place {
  const geo = context.geo;
  const round = (n: number | undefined) => (typeof n === "number" ? Math.round(n * 100) / 100 : null);
  return { city: geo?.city ?? null, lat: round(geo?.latitude), lon: round(geo?.longitude) };
}

export default async (req: Request, context: Context) => {
  const { pathname } = new URL(req.url);

  if (pathname === "/api/ws") {
    if (req.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 20 });
    const place = placeOf(context);
    socket.onopen = () => registry.open(socket, place);
    socket.onmessage = (event) => {
      if (typeof event.data === "string") void registry.receive(socket, event.data);
    };
    socket.onclose = () => registry.close(socket);
    return response;
  }

  if (pathname === "/api/health") {
    return Response.json(
      {
        ok: true,
        tables: registry.tableCount,
        players: registry.playerCount,
        region: context.server?.region ?? null,
        upSince: startedAt,
      },
      { headers: { "cache-control": "no-store" } },
    );
  }

  return new Response("Not found", { status: 404 });
};

export const config: Config = {
  path: "/api/*",
};
