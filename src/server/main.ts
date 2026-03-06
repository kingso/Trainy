import { Application, Router } from "@oak/oak";
import { fromFileUrl } from "jsr:@std/path";
import { MockDataProvider } from "./mock-provider.ts";
import { RailDataProvider } from "./raildata-provider.ts";
import type { Station, TrainDataProvider } from "./data-provider.ts";

// Resolve project root (two levels up from src/server/)
const projectRoot = fromFileUrl(new URL("../../", import.meta.url));

// ── Load .env (best-effort) ───────────────────
try {
  const envText = await Deno.readTextFile(`${projectRoot}.env`);
  for (const line of envText.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq < 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const val = trimmed.slice(eq + 1).trim();
    if (!Deno.env.has(key)) Deno.env.set(key, val);
  }
} catch { /* .env is optional */ }

// ── Load data files ───────────────────────────
const stationsData: Station[] = JSON.parse(
  await Deno.readTextFile(`${projectRoot}data/uk-stations.json`),
);
const routesData = JSON.parse(
  await Deno.readTextFile(`${projectRoot}data/wales-routes.json`),
);
// Coastline loaded later


// ── Initialise data provider ──────────────────
const providerMode = Deno.env.get("DATA_PROVIDER") ?? "mock";
let provider: TrainDataProvider;

if (providerMode === "live") {
  const apiKey = Deno.env.get("RDM_API_KEY");
  if (!apiKey || apiKey === "your-api-key-here") {
    console.error("❌ DATA_PROVIDER=live but RDM_API_KEY is not set. Falling back to mock.");
    provider = new MockDataProvider(stationsData, routesData);
  } else {
    const baseUrl = Deno.env.get("RDM_BASE_URL"); // optional override
    const rdm = new RailDataProvider(apiKey, stationsData, baseUrl || undefined);
    rdm.startPolling();
    provider = rdm;
    console.log("🟢 Using LIVE data via Rail Data Marketplace REST API");
  }
} else {
  provider = new MockDataProvider(stationsData, routesData);
  console.log("🟡 Using MOCK data provider");
}

const router = new Router();

// Load UK Data
let coastlineData: any;
let railwaysData: any;
try {
  const coastlineText = await Deno.readTextFile(`${projectRoot}data/uk-coastline.json`);
  coastlineData = JSON.parse(coastlineText);
  
  // NWR Track Model — pre-processed array of line coordinate arrays
  const railwaysText = await Deno.readTextFile(`${projectRoot}data/nwr-tracks-render.json`);
  railwaysData = JSON.parse(railwaysText);
  console.log(`📍 Loaded NWR track data: ${railwaysData.length} lines`);
} catch (e) {
  console.error("Failed to load map data:", e);
}

// ── API Routes ────────────────────────────────────

router.get("/api/stations", async (ctx) => {
  ctx.response.body = await provider.getStations();
});

router.get("/api/stations/:crs/departures", async (ctx) => {
  const crs = ctx.params.crs.toUpperCase();
  const timeParam = ctx.request.url.searchParams.get("time");
  const time = timeParam ? Number(timeParam) : undefined;
  ctx.response.body = await provider.getDepartures(crs, time);
});

router.get("/api/services/:serviceId", async (ctx) => {
  const service = await provider.getServiceDetail(ctx.params.serviceId);
  if (!service) {
    ctx.response.status = 404;
    ctx.response.body = { error: "Service not found" };
    return;
  }
  ctx.response.body = service;
});

router.get("/api/live", async (ctx) => {
  const timeParam = ctx.request.url.searchParams.get("time");
  const time = timeParam ? Number(timeParam) : undefined;
  ctx.response.body = await provider.getLiveTrains(time);
});

router.get("/api/routes", (ctx) => {
  ctx.response.body = routesData;
});

router.get("/api/coastline", (ctx) => {
  ctx.response.body = coastlineData;
});

router.get("/api/railways", (ctx) => {
  ctx.response.body = railwaysData;
});

// ── Application ───────────────────────────────────

const app = new Application();

// CORS for local dev
app.use(async (ctx, next) => {
  ctx.response.headers.set("Access-Control-Allow-Origin", "*");
  await next();
});

app.use(router.routes());
app.use(router.allowedMethods());

// Serve client JS files from src/client
app.use(async (ctx, next) => {
  const path = ctx.request.url.pathname;
  if (path.startsWith("/client/")) {
    const filePath = `${projectRoot}src/${path.slice(1)}`;
    try {
      const content = await Deno.readTextFile(filePath);
      ctx.response.headers.set("Content-Type", "application/javascript");
      ctx.response.body = content;
    } catch {
      await next();
    }
    return;
  }
  await next();
});

// Serve static files from public/
app.use(async (ctx) => {
  const path = ctx.request.url.pathname;
  const publicDir = `${projectRoot}public`;
  const filePath = path === "/" ? `${publicDir}/index.html` : `${publicDir}${path}`;
  try {
    const content = await Deno.readTextFile(filePath);
    const ext = filePath.split(".").pop();
    const mimeTypes: Record<string, string> = {
      html: "text/html",
      css: "text/css",
      js: "application/javascript",
      json: "application/json",
      svg: "image/svg+xml",
    };
    ctx.response.headers.set("Content-Type", mimeTypes[ext ?? ""] ?? "text/plain");
    ctx.response.body = content;
  } catch {
    ctx.response.status = 404;
    ctx.response.body = "Not found";
  }
});

const port = 8000;
console.log(`🚂 Trainy server running at http://localhost:${port}`);
await app.listen({ port });
