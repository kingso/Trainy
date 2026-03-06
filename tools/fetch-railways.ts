// Fetches UK railway data from Overpass API in chunks and simplifies it for rendering
// Run with: deno run --allow-net --allow-write tools/fetch-railways.ts

const OVERPASS_URL = "https://overpass-api.de/api/interpreter";

// Split the UK into 3 chunks to avoid timeout
// (bbox: south,west,north,east)
const CHUNKS = [
  { name: "Scotland", bbox: "55.0,-6.0,59.0,-1.0" },
  { name: "North", bbox: "53.0,-5.0,55.0,1.0" }, 
  { name: "South", bbox: "50.0,-6.0,53.0,2.0" },
];

console.log("🚂 Fetching UK railways from Overpass API in chunks...");

let allLines: number[][][] = [];

for (const chunk of CHUNKS) {
  console.log(`📡 Fetching ${chunk.name}...`);
  // Explicitly constructing the query body string to allow correct URLSearchParams encoding
  const query = `[out:json][timeout:90];(way["railway"="rail"]["service"!~"siding|yard|spur|crossover"](${chunk.bbox}););out geom;`;
  
  const params = new URLSearchParams();
  params.append("data", query);

  try {
    const response = await fetch(OVERPASS_URL, {
      method: "POST",
      body: params,
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
    });

    if (!response.ok) {
      const txt = await response.text();
      throw new Error(`HTTP ${response.status}: ${txt}`);
    }

    const data = await response.json();
    console.log(`✅ Received ${data.elements?.length || 0} segments.`);
    
    for (const element of data.elements) {
      if (element.type === "way" && element.geometry) {
        const line = element.geometry.map((pt: any) => [pt.lon, pt.lat]);
        if (line.length > 1) {
          allLines.push(line);
        }
      }
    }
  } catch (err) {
    console.error(`❌ Failed to fetch ${chunk.name}:`, err);
  }
}

const outputPath = "data/uk-railways.json";
await Deno.writeTextFile(outputPath, JSON.stringify(allLines));
console.log(`💾 Saved ${allLines.length} total lines to ${outputPath}`);
