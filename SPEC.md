# Trainy — UK Live Rail Tracking Application

## Overview

Trainy is a real-time UK train tracking web application built on **Deno 2+** with **MapLibre GL JS** (map) and **Deck.gl** (data visualisation). It displays live train positions interpolated along actual railway geometry, with comet-trail rendering, LED-style departure boards, and graph-based route highlighting.

The app uses a **muted dark aesthetic** inspired by [londonunderground.live](https://www.londonunderground.live), with amber/cyan accents and operator-coloured trains.

**Git**: Local-only repo, working branch `major-upgrade`.

---

## Tech Stack

| Layer | Technology | Version |
|-------|-----------|---------|
| Runtime | Deno | 2.6+ |
| Server framework | Oak | 17.x (via `jsr:@oak/oak@^17`) |
| Map renderer | MapLibre GL JS | 4.7.1 (CDN) |
| Data viz | Deck.gl | 9.1.7 (CDN) |
| Font | Share Tech Mono | Google Fonts (CDN) |
| Live data | Rail Data Marketplace (Darwin LDBWS) | REST/JSON |

No build step. Client modules are vanilla ES modules served directly by the server. All CDN dependencies loaded via `<script>` / `<link>` tags.

---

## Project Structure

```
deno.json                   # Tasks, import map, compiler options
SPEC.md                     # This file
REDESIGN.md                 # Design inspiration notes
IMPROVEMENTS.md             # Future improvement ideas
data/                       # Static data files (GeoJSON, JSON, Shapefiles)
public/
  index.html                # Entry point — CDN deps, DOM skeleton
  styles.css                # All application styles (~555 lines)
src/
  client/
    main.js                 # Bootstrap, state, animation loop, event wiring
    map.js                  # MapLibre init, tile sources, camera
    layers.js               # Deck.gl layer factory functions
    trains.js               # TrainRenderer, comet trails, glow layer
    ui.js                   # UIController — panels, search, filters, time controls
  server/
    main.ts                 # Oak server, API routes, data loading, static serving
    data-provider.ts        # Interfaces: Station, LiveTrain, TrainService, etc.
    mock-provider.ts        # Timetable-based mock data generator
    raildata-provider.ts    # Live Rail Data Marketplace integration
    track-network.ts        # Graph + Dijkstra routing + along-track interpolation
tools/
  convert-nwr-shapefile.ts  # NWR Shapefile → GeoJSON (BNG → WGS84)
  fetch-railways.ts         # Overpass API → uk-railways.json
  fetch-uk-stations.ts      # GitHub dataset → uk-stations.json
  filter-railways.ts        # Filter Natural Earth railroads to UK
  simplify-coastline.ts     # Douglas-Peucker coastline simplification
```

---

## Running the App

### Tasks (defined in `deno.json`)

```bash
deno task dev       # Watch mode — auto-restarts on file changes
deno task start     # Single run
deno task live      # DATA_PROVIDER=live with RDM API
```

All tasks run on **port 8000**.

### Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `DATA_PROVIDER` | `mock` | `mock` or `live` |
| `RDM_API_KEY` | — | Rail Data Marketplace API key (required for live) |
| `RDM_BASE_URL` | `https://api1.raildata.org.uk/...` | Override RDM endpoint |

Place in `.env` at project root (loaded manually, no dotenv dep).

### Mock Mode

Uses `wales-routes.json` timetable definitions to generate synthetic train services across Welsh routes. Trains are deterministically delayed (~20%), interpolated along track geometry. No API key needed.

### Live Mode

Polls Darwin LDBWS via Rail Data Marketplace REST API every 30 seconds. Discovers services from departure boards at major stations, caches service detail (120s TTL) and departures (30s TTL). 300ms delay between API calls to rate-limit.

**Setup**: Register at [raildata.org.uk](https://raildata.org.uk/registerPartner), subscribe to "Live Departure Board", set `RDM_API_KEY` and `DATA_PROVIDER=live`.

---

## Server Architecture

### Data Loading (startup sequence in `main.ts`)

1. Load `.env` (best-effort)
2. Load `data/uk-stations.json` → `Station[]` (all UK stations with CRS, lat/lng, major flag)
3. Load `data/wales-routes.json` → route definitions
4. Load `data/uk-coastline.json` → coastline polygons
5. Load `data/nwr-tracks-render.json` → low-res track lines (21,406 lines)
6. Load `data/nwr-tracks.json` → high-res GeoJSON FeatureCollection (49,138 segments)
7. Build `TrackNetwork` from hi-res tracks + stations (38,058 nodes, 2,323 stations snapped)
8. Initialise provider (mock or live) with `trackNetwork`

### API Routes

| Route | Method | Response |
|-------|--------|----------|
| `GET /api/stations` | All UK stations `[{name, crs, lat, lng, major}]` |
| `GET /api/stations/:crs/departures` | Departure board `[{scheduledTime, destination, status, ...}]`. Optional `?time=` (minutes since midnight) |
| `GET /api/services/:serviceId` | Service detail `{origin, destination, headcode, operator, callingPoints[]}`. 404 if not found |
| `GET /api/live` | Live trains `[{serviceId, lat, lng, operator, operatorColor, delayMins, ...}]`. Optional `?time=` |
| `GET /api/routes` | Static route definitions from `wales-routes.json` |
| `GET /api/coastline` | UK coastline GeoJSON |
| `GET /api/railways` | Track geometry. `?detail=high` returns full FeatureCollection |
| `GET /api/route` | Server-side Dijkstra routing. `?stops=CRS1,CRS2,...` → `{path: [[lng,lat],...], stops: [{lng,lat},...]}` |

### Data Provider Interface (`data-provider.ts`)

```typescript
interface TrainDataProvider {
  getStations(): Promise<Station[]>;
  getLiveTrains(timeMinutes?: number): Promise<LiveTrain[]>;
  getServiceDetail(serviceId: string): Promise<TrainService | null>;
  getDepartures(crs: string, timeMinutes?: number): Promise<DepartureEntry[]>;
}
```

Both `MockDataProvider` and `RailDataProvider` implement this.

### TrackNetwork (`track-network.ts`)

Builds a bidirectional graph from NWR track segments. Node keys are coordinates rounded to 5dp (~1m). Stations are snapped to the nearest graph node within 0.05° (~5.5km).

**Key methods**:
- `getPath(fromCrs, toCrs)` — Dijkstra shortest path. Cached bidirectionally.
- `interpolate(fromCrs, toCrs, progress, ...)` — walks cumulative distance along path, returns `{lat, lng, bearing}`. Falls back to straight-line if no path found.

Used by both providers for train position snapping and by `/api/route` for route highlighting.

### RailDataProvider (`raildata-provider.ts`)

**Operator colours** (hardcoded map):
```
GW=#0a493e  AW=#e4002b  TW=#00aeef  XC=#660f21  VT=#004f5f
TP=#6b2c91  LM=#ff7200  GN=#e16f24  SR=#1b4f72  SW=#ff0000  SE=#00afad
```

Polls via `_fetchBoard(crs)` → `GET /GetDepBoardWithDetails/{crs}` with `x-apikey` header. Builds services from previous + subsequent calling points in board responses.

---

## Client Architecture

### Bootstrap Flow (`main.js`)

1. Create MapLibre map (muted OSM + OpenRailwayMap overlay)
2. Wait for map `load` event
3. Fetch `/api/stations` + `/api/routes` in parallel
4. Create `deck.MapboxOverlay`, add to map
5. Create static layers (stations, labels)
6. Instantiate `TrainRenderer`
7. Set up `UIController` with stations and operator filters
8. Start live train polling (2-second interval via `setInterval`)
9. Register event handlers
10. Start `requestAnimationFrame` animation loop

### State Variables

| Variable | Type | Default | Description |
|----------|------|---------|-------------|
| `liveTrains` | Array | `[]` | Latest server response |
| `operatorFilter` | Set\|null | `null` | null = show all |
| `showTrains` | boolean | `false` | Global train visibility toggle |
| `selectedServiceId` | string\|null | `null` | Currently selected journey |
| `currentTrainData` | Array | `[]` | Interpolated train data for current frame |

### Layer Stack (bottom to top)

1. **route-highlight** — PathLayer, cyan, 4px (selected journey's track-snapped path)
2. **route-stops** — ScatterplotLayer, cyan dots at calling points
3. **stations** — IconLayer, SVG map-pin markers (gold=major, grey=minor)
4. **station-labels** — TextLayer, major station names
5. **train-glow** — ScatterplotLayer, faint operator-coloured rings (600m radius, alpha 50)
6. **train-trails** — PathLayer, per-segment comet tails (fading opacity via `t²`, thin→thick)
7. **trains** — ScatterplotLayer, operator-coloured dots (300m), delayed trains pulse
8. **selected-train-marker** — ScatterplotLayer, cyan with white stroke

### Train Rendering (`trains.js`)

`TrainRenderer` maintains a `Map<serviceId, entry>` where each entry tracks:
- `currentPos` / `targetPos` — lerped each frame (`LERP_FACTOR = 3`)
- `trail` — ring buffer of up to `TRAIL_LENGTH = 30` server-reported positions (recorded when target changes, not per-frame)
- `time` — accumulated time for pulse animation

**Comet trails**: Built from `_trail` array. Each segment gets opacity `= t² × 180` and width `= 1 + t × 3` (thin tail → thick head). Operator-coloured.

**Train visibility logic**:
- `showTrains=true` → all trains visible
- `selectedServiceId` set + `showTrains=false` → only selected train visible
- Neither → no trains shown

### Map Configuration (`map.js`)

- **Centre**: `[-3.5, 54.5]` (UK centre), zoom 7, pitch 45°
- **Basemap**: OSM raster tiles, desaturated (-0.7), darkened (brightness 0.05–0.55)
- **Railway overlay**: OpenRailwayMap standard tiles at 0.85 opacity
- **Background**: Slate-blue `#2a3a4a`
- **Zoom**: 5–16 range

### UI Controller (`ui.js`)

**Event emitter** pattern with `on(event, callback)` / `_emit(event, data)`.

**Events emitted**:
| Event | Payload | Trigger |
|-------|---------|---------|
| `filterChange` | `Set<operatorCode>` or `null` | Operator checkbox toggle |
| `showTrainsChange` | `boolean` | Trains toggle button |
| `stationSelect` | `{name, crs, lat, lng}` | Search result click |
| `timeChange` | — | Time slider/play/live change |
| `journeySelect` | `TrainService` object | Train detail loaded |
| `journeyDeselect` | — | Detail panel closed |

**Panels**:
- **Header bar**: App title, LIVE badge (pulsing red), clock, train count, "Trains" toggle
- **Search**: Fuzzy search by station name or CRS, max 10 results
- **Filter**: Collapsible operator checkboxes with Select All, coloured dots, disabled when trains off
- **Detail**: Train journey info — origin→destination, headcode, operator badge, calling points timeline with delay/on-time indicators
- **Station**: LED departure board — station name header, column headers (Time/Destination/Status), clickable departure rows
- **Time controls**: Play/pause, time slider (0–1440 minutes), speed selector (1x/5x/15x/60x), LIVE button

### Route Highlighting

When a journey is selected, the client fetches `GET /api/route?stops=CRS1,CRS2,...` from the server. The server uses `TrackNetwork.getPath()` to stitch Dijkstra paths between consecutive calling points, returning the full coordinate array. This is rendered as the cyan `route-highlight` PathLayer. Falls back to straight lines where track data has gaps.

---

## Visual Design

### Colour Palette

| Element | Colour | Hex |
|---------|--------|-----|
| Background | Dark charcoal | `#0a0a0f` |
| Map water | Slate blue | `#2a3a4a` |
| Accent (primary) | Cyan | `#00ffcc` |
| Accent (secondary) | Sky blue | `#0088ff` |
| Route highlight | Cyan | `rgba(0,204,255,0.86)` |
| LED text/times | Amber | `#ffaa00` |
| On-time status | Green | `#00ff66` |
| Delay/cancel status | Red | `#ff3333` |
| LIVE badge | Red | `#cc0000` |

### LED Departure Board Aesthetic

- Font: **Share Tech Mono** (Google Fonts), fallback `Courier New`
- Solid dark background `#0d0d0d`, no blur/transparency
- **Scanline overlay** via `::after` pseudo-element (`repeating-linear-gradient`, 2px intervals)
- Amber `text-shadow` glow on times and headers
- Green glow for on-time, red glow for delays

### Station Markers

Inline SVG data URIs for map-pin icons:
- **Major stations**: Gold fill (`#cc9944`), white stroke, 28px
- **Minor stations**: Grey fill (`#888`), light grey stroke, 16px

---

## Data Files

### Active (used by the application)

| File | Format | Size | Description |
|------|--------|------|-------------|
| `uk-stations.json` | JSON array | ~2,600 stations | `{name, crs, lat, lng, major}` — ~70 marked as major |
| `wales-routes.json` | JSON array | Route defs | `{id, name, operator, operatorName, color, stations[], typicalFrequencyMins, typicalJourneyMins[]}` |
| `uk-coastline.json` | GeoJSON FC | Simplified polygons | Used for coastline display |
| `nwr-tracks-render.json` | JSON array | 21,406 polylines | Low-res NWR track centre lines for rendering |
| `nwr-tracks.json` | GeoJSON FC | 49,138 features | Full-resolution NWR tracks for graph building |

### Reference / Source (not directly loaded at runtime)

| File | Description |
|------|-------------|
| `nwr-tracks-lite.json` | Lighter version of NWR tracks |
| `nwr-nodes.json` | NWR track junction nodes |
| `uk-railways.json` / `uk-railways-old.json` | Overpass API railway data |
| `wales-coastline.geojson` / `wales-stations.json` | Wales-specific legacy files |
| `uk-coastline-new.json` / `uk-countries.json` | Alternative/source coastline data |
| `ne_railroads.geojson` | Natural Earth global railroads |
| `nwr-track-model/` | Raw NWR Shapefiles (ELRs, TrackCentreLines, TrackNodes, Waymarks) |

---

## Key Metrics (at startup)

| Metric | Value |
|--------|-------|
| NWR render tracks | 21,406 lines |
| NWR full tracks | 49,138 segments |
| Graph nodes | 38,058 |
| Graph edges | 49,138 |
| Stations snapped to graph | 2,323 |
| Station snap threshold | 0.05° (~5.5 km) |
| Node key precision | 5 decimal places (~1m) |
| Server port | 8000 |
| Live poll interval | 2s (client), 30s (RDM server) |
| Service cache TTL (live) | 120s |
| Departures cache TTL (live) | 30s |

---

## Implementation Notes

### Track-Snapped Interpolation
Both mock and live providers delegate to `TrackNetwork.interpolate()` for train positions. This walks cumulative distances along the Dijkstra-computed path between the train's "from" and "to" stations, placing the train at the correct fractional position along actual rail geometry. Falls back to straight-line lerp when no graph path exists.

### Comet Trail System
Trails record the **server-reported target position** each time it changes (not per-frame samples). This ensures trail points are geographically distant enough to be visible. The ring buffer holds up to 30 positions (~1 minute of history at 2s polling). Each segment has independent opacity and width computed from its position in the trail.

### Route Highlighting (Server-Side)
Route geometry is computed server-side via `/api/route?stops=...` using `TrackNetwork.getPath()`. The client no longer duplicates Dijkstra logic. Path results are cached bidirectionally on the server. Where track data has gaps (disconnected graph regions or unsnapped stations), straight-line segments are used as fallback.

### Client does NOT fetch high-res track data
The 16.6MB `nwr-tracks.json` is only loaded server-side for graph building. The client only receives the rendered route path coordinates via `/api/route`.


