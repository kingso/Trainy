import * as THREE from "three";
import { createScene } from "./scene.js";
import { renderStations, renderCoastline, renderStationLabels, renderRailNetwork, renderUrbanOverlay, RouteHighlighter } from "./tracks.js";
import { TrainRenderer } from "./trains.js";
import { UIController } from "./ui.js";
import { latLngToWorld } from "./projection.js";

// ── Bootstrap ────────────────────────────────────

const container = document.getElementById("canvas-container");
const { scene, camera, renderer, controls, composer } = createScene(container);

const ui = new UIController();

// ── Load Data ────────────────────────────────────

const [stations, routes, coastline, railways] = await Promise.all([
  fetch("/api/stations").then((r) => r.json()),
  fetch("/api/routes").then((r) => r.json()),
  fetch("/api/coastline").then((r) => r.json()),
  fetch("/api/railways").then((r) => r.json()),
]);

// ── Render Static Layers ─────────────────────────

renderCoastline(scene, coastline);
renderUrbanOverlay(scene, stations);
renderRailNetwork(scene, railways);
const stationGroup = renderStations(scene, stations);
renderStationLabels(scene, stations, camera);

// ── Train Renderer ───────────────────────────────

const trainRenderer = new TrainRenderer(scene);
const routeHighlighter = new RouteHighlighter(scene, stations, railways);
let liveTrains = [];
let operatorFilter = null;
let selectedServiceId = null;

// ── UI Setup ─────────────────────────────────────

ui.setStations(stations);

// Build operator list from routes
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

// ── Data Fetching ────────────────────────────────

async function fetchLiveTrains() {
  try {
    const time = ui.getTimeMinutes();
    const url = time !== null ? `/api/live?time=${time}` : "/api/live";
    const resp = await fetch(url);
    if (resp.ok) {
      liveTrains = await resp.json();
    }
  } catch {
    // ignore network errors
  }
}

// Initial fetch
await fetchLiveTrains();

// Refresh every 2 seconds (mock data is fast)
setInterval(fetchLiveTrains, 2000);

// ── Event Handlers ───────────────────────────────

// Operator filter
ui.on("filterChange", (filter) => {
  operatorFilter = filter;
});

// Station select (from search)
ui.on("stationSelect", (stn) => {
  const { x, z } = latLngToWorld(stn.lat, stn.lng);
  // Fly camera to station
  flyTo(x, z, 80);
  // Show departure board
  ui.showStationBoard(stn.crs, stn.name);
});

// Time change
ui.on("timeChange", () => {
  fetchLiveTrains();
});

// Journey highlight
ui.on("journeySelect", (service) => {
  selectedServiceId = service.serviceId;
  const liveTrain = liveTrains.find(t => t.serviceId === service.serviceId);
  routeHighlighter.show(service, liveTrain);
});

ui.on("journeyDeselect", () => {
  selectedServiceId = null;
  routeHighlighter.clear();
});

// Click handling — trains and stations
const mouse = new THREE.Vector2();
const raycaster = new THREE.Raycaster();

renderer.domElement.addEventListener("click", (event) => {
  mouse.x = (event.clientX / window.innerWidth) * 2 - 1;
  mouse.y = -(event.clientY / window.innerHeight) * 2 + 1;

  // Try trains first
  const trainHit = trainRenderer.raycast(mouse, camera);
  if (trainHit) {
    ui.showTrainDetail(trainHit.serviceId);
    return;
  }

  // Try stations
  raycaster.setFromCamera(mouse, camera);
  const stationHits = raycaster.intersectObjects(stationGroup.children);
  if (stationHits.length > 0) {
    const stn = stationHits[0].object.userData;
    if (stn.crs) {
      ui.showStationBoard(stn.crs, stn.name);
    }
  }
});

// ── Camera Fly-to ────────────────────────────────

function flyTo(x, z, distance) {
  const target = new THREE.Vector3(x, 0, z);
  const startPos = camera.position.clone();
  const startTarget = controls.target.clone();
  const endPos = new THREE.Vector3(x, distance, z + distance * 0.5);
  const duration = 1.0;
  let elapsed = 0;

  function animateFly(dt) {
    elapsed += dt;
    const t = Math.min(elapsed / duration, 1);
    const ease = t * (2 - t); // ease out

    camera.position.lerpVectors(startPos, endPos, ease);
    controls.target.lerpVectors(startTarget, target, ease);
    controls.update();

    if (t < 1) {
      requestAnimationFrame(() => animateFly(1 / 60));
    }
  }
  animateFly(0);
}

// ── Animation Loop ───────────────────────────────

const clock = new THREE.Clock();
let frameCount = 0;

function animate() {
  requestAnimationFrame(animate);

  const dt = clock.getDelta();

  // Update controls
  controls.update();

  // Advance time
  ui.advanceTime(dt);

  // Update trains
    trainRenderer.update(liveTrains, operatorFilter, dt);

    // Update route highlight train marker
    if (selectedServiceId) {
      const liveTrain = liveTrains.find(t => t.serviceId === selectedServiceId);
      routeHighlighter.updateTrainPosition(liveTrain, dt);
    }

    // Update UI clock every 30 frames
    frameCount++;
  if (frameCount % 30 === 0) {
    ui.updateClock();
    ui.updateTrainCount(trainRenderer.getTrainCount());
  }

  // Render with bloom
  composer.render();
}

animate();
