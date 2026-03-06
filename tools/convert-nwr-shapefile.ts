/**
 * Convert NWR Track Model Shapefiles (British National Grid) to WGS84 GeoJSON.
 *
 * Usage:
 *   deno run --allow-read --allow-write tools/convert-nwr-shapefile.ts
 */

import * as shapefile from "npm:shapefile@0.6.6";
import proj4 from "npm:proj4@2.12.1";

// British National Grid (EPSG:27700) definition
const BNG =
  "+proj=tmerc +lat_0=49 +lon_0=-2 +k=0.9996012717 +x_0=400000 +y_0=-100000 +ellps=airy +towgs84=446.448,-125.157,542.06,0.15,0.247,0.842,-20.489 +units=m +no_defs";
const WGS84 = "EPSG:4326";

const DATA_DIR = decodeURIComponent(
  new URL("../data/nwr-track-model/", import.meta.url).pathname
).replace(/^\/([A-Z]:)/, "$1"); // Fix Windows drive letter

/**
 * Convert a coordinate pair from BNG to WGS84
 */
function toWgs84(easting: number, northing: number): [number, number] {
  const [lng, lat] = proj4(BNG, WGS84, [easting, northing]);
  // Round to 6 decimal places (~0.1m precision)
  return [Math.round(lng * 1e6) / 1e6, Math.round(lat * 1e6) / 1e6];
}

/**
 * Convert all coordinates in a geometry from BNG to WGS84
 */
function convertGeometry(geom: shapefile.Geometry): shapefile.Geometry {
  if (geom.type === "Point") {
    const [x, y] = geom.coordinates as [number, number];
    return { type: "Point", coordinates: toWgs84(x, y) };
  }
  if (geom.type === "MultiPoint") {
    return {
      type: "MultiPoint",
      coordinates: (geom.coordinates as [number, number][]).map(([x, y]) =>
        toWgs84(x, y)
      ),
    };
  }
  if (geom.type === "LineString" || geom.type === "MultiLineString") {
    // shapefile lib returns PolyLine as either LineString or MultiLineString
    if (geom.type === "LineString") {
      return {
        type: "LineString",
        coordinates: (geom.coordinates as [number, number][]).map(([x, y]) =>
          toWgs84(x, y)
        ),
      };
    }
    return {
      type: "MultiLineString",
      coordinates: (geom.coordinates as [number, number][][]).map((ring) =>
        ring.map(([x, y]) => toWgs84(x, y))
      ),
    };
  }
  if (geom.type === "Polygon" || geom.type === "MultiPolygon") {
    if (geom.type === "Polygon") {
      return {
        type: "Polygon",
        coordinates: (geom.coordinates as [number, number][][]).map((ring) =>
          ring.map(([x, y]) => toWgs84(x, y))
        ),
      };
    }
    return {
      type: "MultiPolygon",
      coordinates: (geom.coordinates as [number, number][][][]).map((poly) =>
        poly.map((ring) => ring.map(([x, y]) => toWgs84(x, y)))
      ),
    };
  }
  return geom;
}

/**
 * Douglas-Peucker line simplification
 */
function simplifyLine(
  coords: [number, number][],
  tolerance: number
): [number, number][] {
  if (coords.length <= 2) return coords;

  let maxDist = 0;
  let maxIdx = 0;
  const [sx, sy] = coords[0];
  const [ex, ey] = coords[coords.length - 1];

  for (let i = 1; i < coords.length - 1; i++) {
    const [px, py] = coords[i];
    // Perpendicular distance to line
    const dx = ex - sx;
    const dy = ey - sy;
    const lenSq = dx * dx + dy * dy;
    let dist: number;
    if (lenSq === 0) {
      dist = Math.sqrt((px - sx) ** 2 + (py - sy) ** 2);
    } else {
      const t = Math.max(0, Math.min(1, ((px - sx) * dx + (py - sy) * dy) / lenSq));
      const projX = sx + t * dx;
      const projY = sy + t * dy;
      dist = Math.sqrt((px - projX) ** 2 + (py - projY) ** 2);
    }
    if (dist > maxDist) {
      maxDist = dist;
      maxIdx = i;
    }
  }

  if (maxDist > tolerance) {
    const left = simplifyLine(coords.slice(0, maxIdx + 1), tolerance);
    const right = simplifyLine(coords.slice(maxIdx), tolerance);
    return [...left.slice(0, -1), ...right];
  }
  return [coords[0], coords[coords.length - 1]];
}

interface GeoJSONFeature {
  type: "Feature";
  properties: Record<string, unknown>;
  geometry: { type: string; coordinates: unknown };
}

interface GeoJSONCollection {
  type: "FeatureCollection";
  features: GeoJSONFeature[];
}

async function convertLayer(
  name: string,
  simplifyTolerance?: number
): Promise<GeoJSONCollection> {
  const shpPath = `${DATA_DIR}/${name}.shp`;
  const dbfPath = `${DATA_DIR}/${name}.dbf`;
  console.log(`\nReading ${name}...`);

  const source = await shapefile.open(shpPath, dbfPath);
  const features: GeoJSONFeature[] = [];
  let totalPoints = 0;
  let simplifiedPoints = 0;

  let result = await source.read();
  let count = 0;
  while (!result.done) {
    count++;
    if (count % 10000 === 0) {
      console.log(`  processed ${count} features...`);
    }

    const feature = result.value;
    let geom = convertGeometry(feature.geometry);

    // Simplify line geometries if requested
    if (simplifyTolerance && geom.type === "LineString") {
      const coords = geom.coordinates as [number, number][];
      totalPoints += coords.length;
      const simplified = simplifyLine(coords, simplifyTolerance);
      simplifiedPoints += simplified.length;
      geom = { type: "LineString", coordinates: simplified };
    } else if (simplifyTolerance && geom.type === "MultiLineString") {
      const rings = geom.coordinates as [number, number][][];
      for (const ring of rings) totalPoints += ring.length;
      const simplified = rings.map((ring) =>
        simplifyLine(ring, simplifyTolerance)
      );
      for (const ring of simplified) simplifiedPoints += ring.length;
      geom = { type: "MultiLineString", coordinates: simplified };
    }

    features.push({
      type: "Feature",
      properties: feature.properties,
      geometry: geom,
    });

    result = await source.read();
  }

  console.log(`  ${count} features converted`);
  if (simplifyTolerance) {
    console.log(
      `  Simplified: ${totalPoints} → ${simplifiedPoints} points (${(
        (1 - simplifiedPoints / totalPoints) *
        100
      ).toFixed(1)}% reduction)`
    );
  }

  return { type: "FeatureCollection", features };
}

// --- Main ---
console.log("NWR Track Model → GeoJSON Converter");
console.log("====================================");

const OUTPUT_DIR = decodeURIComponent(
  new URL("../data/", import.meta.url).pathname
).replace(/^\/([A-Z]:)/, "$1");

// 1. Convert Track Centre Lines (simplify slightly for browser — 0.0001° ≈ 10m)
const tracks = await convertLayer("NWR_TrackCentreLines", 0.0001);
const tracksJson = JSON.stringify(tracks);
const tracksPath = `${OUTPUT_DIR}/nwr-tracks.json`;
await Deno.writeTextFile(tracksPath, tracksJson);
console.log(`\nWrote ${tracksPath} (${(tracksJson.length / 1024 / 1024).toFixed(1)} MB, ${tracks.features.length} features)`);

// 2. Convert Track Nodes
const nodes = await convertLayer("NWR_TrackNodes");
const nodesJson = JSON.stringify(nodes);
const nodesPath = `${OUTPUT_DIR}/nwr-nodes.json`;
await Deno.writeTextFile(nodesPath, nodesJson);
console.log(`Wrote ${nodesPath} (${(nodesJson.length / 1024 / 1024).toFixed(1)} MB, ${nodes.features.length} features)`);

console.log("\nDone!");
