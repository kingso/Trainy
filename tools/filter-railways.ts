// Filters global railroads to just UK/GB
// Run with: deno run --allow-read --allow-write tools/filter-railways.ts

interface Feature {
  type: string;
  properties: any;
  geometry: {
    type: string;
    coordinates: any[];
  };
}

const INPUT_PATH = "data/ne_railroads.geojson";
const OUTPUT_PATH = "data/uk-railways.json";

// UK Bounding Box (generous)
const MIN_LAT = 49.8;
const MAX_LAT = 60.9;
const MIN_LON = -8.5; // Include Hebrides
const MAX_LON = 2.0;

try {
  console.log("Loading global railroads...");
  const rawData = await Deno.readTextFile(INPUT_PATH);
  const geojson = JSON.parse(rawData);
  
  console.log(`Processing ${geojson.features.length} features...`);
  
  const ukLines: number[][][] = [];
  
  for (const feature of geojson.features) {
    if (feature.geometry.type === "LineString") {
      const coords = feature.geometry.coordinates;
      // Check if line intersects UK bbox (simple check: if any point is inside)
      const isInUK = coords.some((pt: number[]) => {
        const [lon, lat] = pt;
        return lat >= MIN_LAT && lat <= MAX_LAT && lon >= MIN_LON && lon <= MAX_LON;
      });
      
      if (isInUK) {
        ukLines.push(coords);
      }
    } else if (feature.geometry.type === "MultiLineString") {
      for (const line of feature.geometry.coordinates) {
         const isInUK = line.some((pt: number[]) => {
          const [lon, lat] = pt;
          return lat >= MIN_LAT && lat <= MAX_LAT && lon >= MIN_LON && lon <= MAX_LON;
        });
        if (isInUK) {
          ukLines.push(line);
        }
      }
    }
  }
  
  console.log(`Found ${ukLines.length} UK railway segments.`);
  await Deno.writeTextFile(OUTPUT_PATH, JSON.stringify(ukLines));
  console.log(`Saved to ${OUTPUT_PATH}`);

} catch (err) {
  console.error(err);
}
