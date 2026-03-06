/**
 * Fetch all UK railway stations from davwheat/uk-railway-stations GitHub repo
 * and convert to our format: { name, crs, lat, lng, major }
 * Usage: deno run --allow-net --allow-write tools/fetch-uk-stations.ts
 */

const MAJOR_STATIONS = new Set([
  // London terminals
  "PAD", "EUS", "KGX", "STP", "LST", "FST", "CHX", "VIC", "WAT", "LBG", "CST", "MOG",
  // Major cities
  "BHM", "MAN", "MCV", "LIV", "LDS", "SHF", "NCL", "EDB", "GLC", "CDF", "BRI", "NRW",
  "NWP", "ABD", "INV", "PLY", "EXD", "BTH", "OXF", "CBG", "NOT", "LEI", "PBO",
  "YRK", "HUL", "DRH", "CAR", "PRE", "BPN", "SWA", "RDG", "SVG", "COV",
  "WVH", "STG", "PTH", "DND", "SOT", "BMH", "BTN", "IPS", "MKC", "CRE",
  // Airport stations
  "SSD", "LTN", "GTW", "BHX",
  // Other important junctions
  "GNW", "CLJ", "ECR", "WMD", "HHB",
]);

const url = "https://raw.githubusercontent.com/davwheat/uk-railway-stations/main/stations.json";

console.log("Fetching UK stations from GitHub...");
const resp = await fetch(url);
if (!resp.ok) throw new Error(`HTTP ${resp.status}: ${resp.statusText}`);

const raw: Array<{
  stationName: string;
  lat: number;
  long: number;
  crsCode: string;
  constituentCountry: string;
  iataAirportCode?: string;
}> = await resp.json();

console.log(`Fetched ${raw.length} stations`);

const stations = raw.map(s => ({
  name: s.stationName,
  crs: s.crsCode,
  lat: s.lat,
  lng: s.long,
  major: MAJOR_STATIONS.has(s.crsCode),
}));

const majorCount = stations.filter(s => s.major).length;
console.log(`Converted: ${stations.length} total, ${majorCount} major`);

const json = JSON.stringify(stations, null, 2);
await Deno.writeTextFile("data/uk-stations.json", json);
console.log(`Written to data/uk-stations.json (${(json.length / 1024).toFixed(0)} KB)`);
