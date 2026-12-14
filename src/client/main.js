import { createMap, flyTo } from "./map.js";
import {
  createStationLayer,
  createStationLabelLayer,
  createRouteHighlightLayer,
  createRouteStopsLayer,
  createSelectedTrainLayer,
} from "./layers.js";
import { TrainRenderer, createTrainLayer, createTrainTrailLayer, createTrainGlowLayer } from "./trains.js";
import { UIController } from "./ui.js";

// ── Bootstrap ────────────────────────────────────

const map = createMap("map");
const ui = new UIController();

// Wait for map to finish loading before adding layers
await new Promise((resolve) => {
  if (map.loaded()) resolve();
  else map.on("load", resolve);
});

// ── Load Data ────────────────────────────────────

const [stations, routes] = await Promise.all([
  fetch("/api/stations").then((r) => r.json()),
  fetch("/api/routes").then((r) => r.json()),
]);

// ── Create Deck.gl Overlay ───────────────────────

const deckOverlay = new deck.MapboxOverlay({
  interleaved: false,
  layers: [],
});
map.addControl(deckOverlay);

// ── Static Layers ────────────────────────────────

const stationLayer = createStationLayer(stations, onStationClick);
const labelLayer = createStationLabelLayer(stations);

// Change cursor on station/train hover
map.getCanvas().style.cursor = '';
deckOverlay.setProps({
  getCursor: ({isHovering}) => isHovering ? 'pointer' : '',
});

// ── Train Renderer ───────────────────────────────

const trainRenderer = new TrainRenderer();

let liveTrains = [];
let operatorFilter = null;
let showTrains = false;
let selectedServiceId = null;
let routeHighlightLayer = createRouteHighlightLayer(null);
let routeStopsLayer = createRouteStopsLayer([]);
let selectedTrainLayer = createSelectedTrainLayer(null);

// ── UI Setup ─────────────────────────────────────

ui.setStations(stations);

const operatorMap = new Map();
for (const route of routes) {
  if (!operatorMap.has(route.operator)) {
    operatorMap.set(route.operator, {
      code: route.operator,
      name: route.operatorName,
      color: route.color,
    });
  }
}
ui.setupFilters(Array.from(operatorMap.values()));

/** Rebuild operator filter panel from live train data (picks up all UK operators). */
function refreshOperators(trains) {
  let changed = false;
  for (const t of trains) {
    if (!operatorMap.has(t.operator)) {
      operatorMap.set(t.operator, {
        code: t.operator,
        name: t.operatorName,
        color: t.operatorColor,
      });
      changed = true;
    }
  }
  if (changed) {
    const ops = Array.from(operatorMap.values()).sort((a, b) => a.name.localeCompare(b.name));
    ui.setupFilters(ops);
  }
}

// ── Data Fetching ────────────────────────────────

async function fetchLiveTrains() {
  try {
    const time = ui.getTimeMinutes();
    const url = time !== null ? `/api/live?time=${time}` : "/api/live";
    const resp = await fetch(url);
    if (resp.ok) {
      liveTrains = await resp.json();
      refreshOperators(liveTrains);
    }
  } catch {
    // ignore network errors
  }
}

await fetchLiveTrains();
setInterval(fetchLiveTrains, 2000);

// ── Event Handlers ───────────────────────────────

function onStationClick(stn) {
  flyTo(map, stn.lng, stn.lat, 12);
  ui.showStationBoard(stn.crs, stn.name);
}

function onTrainClick(train) {
  ui.showTrainDetail(train.serviceId);
}

ui.on("filterChange", (filter) => {
  operatorFilter = filter;
});

ui.on("showTrainsChange", (val) => {
  showTrains = val;
});

ui.on("stationSelect", (stn) => {
  flyTo(map, stn.lng, stn.lat, 12);
  ui.showStationBoard(stn.crs, stn.name);
});

ui.on("timeChange", () => {
  fetchLiveTrains();
});

ui.on("journeySelect", async (service) => {
  selectedServiceId = service.serviceId;
  const crsCodes = service.callingPoints.map((cp) => cp.station).join(",");
  try {
    const resp = await fetch(`/api/route?stops=${encodeURIComponent(crsCodes)}`);
    if (resp.ok) {
      const { path, stops } = await resp.json();
      routeHighlightLayer = createRouteHighlightLayer(path);
      routeStopsLayer = createRouteStopsLayer(stops);
      updateLayers();
    }
  } catch { /* ignore */ }
});

ui.on("journeyDeselect", () => {
  selectedServiceId = null;
  routeHighlightLayer = createRouteHighlightLayer(null);
  routeStopsLayer = createRouteStopsLayer([]);
  selectedTrainLayer = createSelectedTrainLayer(null);
  updateLayers();
});

// ── Layer Update ─────────────────────────────────

let currentTrainData = [];

function updateLayers() {
  let visibleTrains;
  if (showTrains) {
    visibleTrains = currentTrainData;
  } else if (selectedServiceId) {
    visibleTrains = currentTrainData.filter(t => t.serviceId === selectedServiceId);
  } else {
    visibleTrains = [];
  }
  const glowLayer = createTrainGlowLayer(visibleTrains);
  const trailLayer = createTrainTrailLayer(visibleTrains);
  const trainLayer = createTrainLayer(visibleTrains, onTrainClick);
  deckOverlay.setProps({
    getCursor: ({isHovering}) => isHovering ? 'pointer' : '',
    layers: [
      routeHighlightLayer,
      routeStopsLayer,
      stationLayer,
      labelLayer,
      glowLayer,
      trailLayer,
      trainLayer,
      selectedTrainLayer,
    ],
  });
}

// ── Animation Loop ───────────────────────────────

let lastTime = performance.now();
let frameCount = 0;

function animate() {
  requestAnimationFrame(animate);

  const now = performance.now();
  const dt = Math.min((now - lastTime) / 1000, 0.1); // cap dt at 100ms
  lastTime = now;

  // Advance simulation time
  ui.advanceTime(dt);

  // Interpolate train positions
  currentTrainData = trainRenderer.update(liveTrains, operatorFilter, dt);

  // Update selected train marker position
  if (selectedServiceId) {
    const liveTrain = currentTrainData.find(t => t.serviceId === selectedServiceId);
    if (liveTrain) {
      selectedTrainLayer = createSelectedTrainLayer(liveTrain._pos);
    }
  }

  // Update Deck.gl layers
  updateLayers();

  // Update UI clock every 30 frames
  frameCount++;
  if (frameCount % 30 === 0) {
    ui.updateClock();
    ui.updateTrainCount(trainRenderer.getTrainCount());
  }
}

animate();
