// Coordinate projection: lat/lng → flat 3D space
// Simple Mercator centered on UK (approx 54.5°N, -3.5°W)

const CENTER_LAT = 54.5;
const CENTER_LNG = -3.5;
const SCALE = 800; // world units per degree

export function latLngToWorld(lat, lng) {
  const x = (lng - CENTER_LNG) * SCALE * Math.cos(CENTER_LAT * Math.PI / 180);
  const z = -(lat - CENTER_LAT) * SCALE;
  return { x, z };
}

export function worldToLatLng(x, z) {
  const lng = x / (SCALE * Math.cos(CENTER_LAT * Math.PI / 180)) + CENTER_LNG;
  const lat = -z / SCALE + CENTER_LAT;
  return { lat, lng };
}

export { CENTER_LAT, CENTER_LNG, SCALE };
