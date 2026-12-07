import { getStore } from "@netlify/blobs";
import { onHealthCheck, onShutdown, upgradeWebSocket, type Config, type Context } from "@netlify/server";
import type { Place } from "../../server/geo.ts";
import { Registry, type SnapshotStore } from "../../server/registry.ts";
import type { TableSnapshot } from "../../server/table.ts";

const startedAt = Date.now();
const SNAPSHOT_TTL_MS = 2 * 60 * 60_000;
const SAVE_BUDGET_MS = 15_000;

const savedTables = () => getStore({ name: "saved-tables", consistency: "strong" });

const store: SnapshotStore = {
  async save(code, snapshot) {
    await savedTables().setJSON(code, snapshot, { metadata: { savedAt: Date.now() } });
  },
  async take(code) {
    const tables = savedTables();
    const found = await tables.getWithMetadata(code, { type: "json" });
    if (!found) return null;
    await tables.delete(code);
    const savedAt = Number(found.metadata.savedAt ?? 0);
    return Date.now() - savedAt < SNAPSHOT_TTL_MS ? (found.data as TableSnapshot) : null;
  },
};

async function pruneOldSnapshots(): Promise<void> {
  const tables = savedTables();
  const { blobs } = await tables.list();
  for (const { key } of blobs) {
    const meta = await tables.getMetadata(key);
    if (Date.now() - Number(meta?.metadata.savedAt ?? 0) > SNAPSHOT_TTL_MS) await tables.delete(key);
  }
}

const registry = new Registry(store);
let pruned = false;

setInterval(() => registry.sweep(), 30_000).unref();

onShutdown(async () => {
  await Promise.race([registry.saveAll(), new Promise((resolve) => setTimeout(resolve, SAVE_BUDGET_MS))]);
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

function allowedOrigin(req: Request, url: URL): boolean {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    const { host, hostname } = new URL(origin);
    return host === url.host || hostname === "localhost" || hostname === "127.0.0.1";
  } catch {
    return false;
  }
}

export default async (req: Request, context: Context) => {
  const url = new URL(req.url);

  if (url.pathname === "/api/ws") {
    if (req.headers.get("upgrade") !== "websocket") return new Response("Expected a WebSocket upgrade", { status: 426 });
    if (!allowedOrigin(req, url)) return new Response("Forbidden", { status: 403 });
    if (!pruned) {
      pruned = true;
      context.waitUntil(pruneOldSnapshots().catch(() => undefined));
    }
    const { socket, response } = upgradeWebSocket(req, { idleTimeout: 20 });
    const place = placeOf(context);
    const region = context.server?.region ?? null;
    socket.onopen = () => registry.open(socket, place, context.ip, region);
    socket.onmessage = (event) => {
      if (typeof event.data === "string") registry.receive(socket, event.data).catch(() => undefined);
    };
    socket.onclose = () => registry.close(socket);
    return response;
  }

  if (url.pathname === "/api/health") {
    return Response.json(
      {
        ok: true,
        tables: registry.tableCount,
        players: registry.playerCount,
        region: context.server?.region ?? null,
        deploy: context.deploy?.id ?? null,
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
