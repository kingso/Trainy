// MapLibre GL JS map initialization — replaces Three.js scene + projection

const UK_CENTER = [-3.5, 54.5]; // [lng, lat]
const INITIAL_ZOOM = 7;
const INITIAL_PITCH = 45;

// Muted basemap style — desaturated land/water so train data pops
// OpenRailwayMap overlay for accurate rail routes
const MAP_STYLE = {
  version: 8,
  name: "Trainy Muted",
  sources: {
    "osm-tiles": {
      type: "raster",
      tiles: [
        "https://a.tile.openstreetmap.org/{z}/{x}/{y}.png",
        "https://b.tile.openstreetmap.org/{z}/{x}/{y}.png",
        "https://c.tile.openstreetmap.org/{z}/{x}/{y}.png",
      ],
      tileSize: 256,
      attribution: "&copy; OpenStreetMap contributors",
    },
    "orm-tiles": {
      type: "raster",
      tiles: [
        "https://tiles.openrailwaymap.org/standard/{z}/{x}/{y}.png",
      ],
      tileSize: 256,
      attribution: "&copy; OpenRailwayMap",
    },
  },
  layers: [
    {
      id: "background",
      type: "background",
      paint: { "background-color": "#2a3a4a" }, // muted slate-blue water
    },
    {
      id: "osm-raster",
      type: "raster",
      source: "osm-tiles",
      paint: {
        "raster-saturation": -0.7,  // heavily desaturate
        "raster-brightness-min": 0.05,
        "raster-brightness-max": 0.55, // darken for night/muted feel
        "raster-contrast": 0.1,
      },
    },
    {
      id: "orm-raster",
      type: "raster",
      source: "orm-tiles",
      paint: {
        "raster-opacity": 0.85,
      },
    },
  ],
};

/**
 * Create and return the MapLibre map instance.
 * @param {string} containerId — DOM element ID for the map
 * @returns {maplibregl.Map}
 */
export function createMap(containerId) {
  const map = new maplibregl.Map({
    container: containerId,
    style: MAP_STYLE,
    center: UK_CENTER,
    zoom: INITIAL_ZOOM,
    pitch: INITIAL_PITCH,
    bearing: 0,
    minZoom: 5,
    maxZoom: 16,
    antialias: true,
  });

  // Disable rotation to keep the UI simpler (user can still pitch via ctrl+drag)
  // map.dragRotate.disable();

  return map;
}

/**
 * Fly camera to a location.
 * @param {maplibregl.Map} map
 * @param {number} lng
 * @param {number} lat
 * @param {number} [zoom=12]
 */
export function flyTo(map, lng, lat, zoom = 12) {
  map.flyTo({
    center: [lng, lat],
    zoom,
    pitch: 50,
    duration: 1200,
    essential: true,
  });
}
