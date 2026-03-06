// Simplifies the detailed UK LAD GeoJSON into a reasonable coastline file
// by keeping all polygon outlines but reducing coordinate precision.
// Run: deno run --allow-read --allow-write tools/simplify-coastline.ts

const INPUT = "data/uk-countries.json";
const OUTPUT = "data/uk-coastline.json";

console.log("Loading detailed UK GeoJSON...");
const data = JSON.parse(await Deno.readTextFile(INPUT));
console.log(`${data.features.length} features loaded.`);

// Extract all outer rings from all features
interface Feature {
  geometry: { type: string; coordinates: any[] };
  properties: any;
}

const features: any[] = [];

for (const feature of data.features as Feature[]) {
  const geom = feature.geometry;
  let polygons: number[][][][] = [];

  if (geom.type === "MultiPolygon") {
    polygons = geom.coordinates;
  } else if (geom.type === "Polygon") {
    polygons = [geom.coordinates];
  }

  for (const polygon of polygons) {
    const outerRing = polygon[0]; // Just the outer ring, skip holes
    if (outerRing.length < 4) continue;

    // Douglas-Peucker simplification
    const simplified = douglasPeucker(outerRing, 0.005); // ~500m tolerance
    if (simplified.length < 4) continue;

    // Round coordinates to 4 decimal places (~11m precision)
    const rounded = simplified.map(([lon, lat]: number[]) => [
      Math.round(lon * 10000) / 10000,
      Math.round(lat * 10000) / 10000,
    ]);

    features.push({
      type: "Feature",
      properties: {},
      geometry: {
        type: "Polygon",
        coordinates: [rounded],
      },
    });
  }
}

const output = {
  type: "FeatureCollection",
  features,
};

const json = JSON.stringify(output);
await Deno.writeTextFile(OUTPUT, json);
console.log(`Saved ${features.length} polygons to ${OUTPUT} (${(json.length / 1024).toFixed(0)} KB)`);

// ── Douglas-Peucker line simplification ──

function douglasPeucker(points: number[][], epsilon: number): number[][] {
  if (points.length <= 2) return points;

  let maxDist = 0;
  let maxIdx = 0;

  const start = points[0];
  const end = points[points.length - 1];

  for (let i = 1; i < points.length - 1; i++) {
    const d = perpendicularDistance(points[i], start, end);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = douglasPeucker(points.slice(0, maxIdx + 1), epsilon);
    const right = douglasPeucker(points.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }

  return [start, end];
}

function perpendicularDistance(point: number[], lineStart: number[], lineEnd: number[]): number {
  const [x, y] = point;
  const [x1, y1] = lineStart;
  const [x2, y2] = lineEnd;

  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;

  if (lenSq === 0) {
    const ddx = x - x1;
    const ddy = y - y1;
    return Math.sqrt(ddx * ddx + ddy * ddy);
  }

  const num = Math.abs(dy * x - dx * y + x2 * y1 - y2 * x1);
  return num / Math.sqrt(lenSq);
}
