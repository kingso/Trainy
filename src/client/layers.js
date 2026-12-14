// Deck.gl data layers — replaces Three.js tracks.js
// Uses deck.gl globals loaded via CDN (deck namespace)

const RAIL_COLOR = [80, 80, 80, 200];       // warm mid-gray
const ROUTE_COLOR = [0, 204, 255, 220];      // cyan
const LABEL_COLOR = [255, 255, 255, 220];

// ── Station marker SVG icons (inline data URIs) ──

function makeMarkerSVG(fill, stroke) {
  return `data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="32" viewBox="0 0 24 32">` +
    `<path d="M12 0C5.4 0 0 5.4 0 12c0 9 12 20 12 20s12-11 12-20C24 5.4 18.6 0 12 0z" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>` +
    `<circle cx="12" cy="11" r="4.5" fill="${stroke}"/>` +
    `</svg>`
  )}`;
}

const ICON_MAPPING = {
  major: { x: 0, y: 0, width: 24, height: 32, anchorY: 32 },
  minor: { x: 0, y: 0, width: 24, height: 32, anchorY: 32 },
};

const majorIcon = makeMarkerSVG("#cc9944", "#fff");
const minorIcon = makeMarkerSVG("#888", "#ccc");

/**
 * Create a PathLayer for the rail network.
 * @param {Array<Array<[number, number]>>} railways — Array of polylines, each [lng, lat][]
 * @returns {deck.PathLayer}
 */
export function createTrackLayer(railways) {
  return new deck.PathLayer({
    id: "rail-network",
    data: railways,
    getPath: (d) => d, // each datum IS the coordinate array
    getColor: RAIL_COLOR,
    getWidth: 2,
    widthUnits: "pixels",
    widthMinPixels: 1,
    widthMaxPixels: 3,
    pickable: false,
    jointRounded: true,
    capRounded: true,
  });
}

/**
 * Create an IconLayer for stations with map-pin markers.
 * @param {Array} stations — [{lat, lng, crs, name, major}]
 * @param {Function} onClick — callback({object}) when a station is clicked
 * @returns {deck.IconLayer}
 */
export function createStationLayer(stations, onClick) {
  return new deck.IconLayer({
    id: "stations",
    data: stations,
    getPosition: (d) => [d.lng, d.lat],
    getIcon: (d) => ({
      url: d.major ? majorIcon : minorIcon,
      width: 24,
      height: 32,
      anchorY: 32,
    }),
    getSize: (d) => (d.major ? 28 : 16),
    sizeUnits: "pixels",
    sizeMinPixels: 6,
    sizeMaxPixels: 32,
    pickable: true,
    onClick: (info) => {
      if (info.object && onClick) onClick(info.object);
    },
    autoHighlight: true,
    highlightColor: [0, 255, 204, 100],
    onHover: (info) => { info.picked; }, // keep hover detection active for cursor
  });
}

/**
 * Create a TextLayer for major station labels.
 * @param {Array} stations — [{lat, lng, crs, name, major}]
 * @returns {deck.TextLayer}
 */
export function createStationLabelLayer(stations) {
  const majorStations = stations.filter((s) => s.major);
  return new deck.TextLayer({
    id: "station-labels",
    data: majorStations,
    getPosition: (d) => [d.lng, d.lat],
    getText: (d) => d.name,
    getColor: LABEL_COLOR,
    getSize: 13,
    getTextAnchor: "middle",
    getAlignmentBaseline: "top",
    getPixelOffset: [0, 10],
    fontFamily: "'Segoe UI', system-ui, sans-serif",
    fontWeight: 700,
    outlineWidth: 3,
    outlineColor: [10, 10, 15, 200],
    sizeUnits: "pixels",
    pickable: false,
    billboard: true,
  });
}

/**
 * Create a PathLayer for route highlighting.
 * @param {Array<[number, number]>} coordinates — [[lng, lat], ...] route path
 * @returns {deck.PathLayer}
 */
export function createRouteHighlightLayer(coordinates) {
  if (!coordinates || coordinates.length < 2) {
    return new deck.PathLayer({ id: "route-highlight", data: [] });
  }
  return new deck.PathLayer({
    id: "route-highlight",
    data: [coordinates],
    getPath: (d) => d,
    getColor: ROUTE_COLOR,
    getWidth: 4,
    widthUnits: "pixels",
    widthMinPixels: 2,
    widthMaxPixels: 6,
    pickable: false,
    jointRounded: true,
    capRounded: true,
  });
}

/**
 * Create a ScatterplotLayer for route calling-point dots.
 * @param {Array<{lng: number, lat: number}>} points
 * @returns {deck.ScatterplotLayer}
 */
export function createRouteStopsLayer(points) {
  return new deck.ScatterplotLayer({
    id: "route-stops",
    data: points,
    getPosition: (d) => [d.lng, d.lat],
    getRadius: 250,
    getFillColor: ROUTE_COLOR,
    radiusUnits: "meters",
    radiusMinPixels: 3,
    radiusMaxPixels: 8,
    pickable: false,
  });
}

/**
 * Create a ScatterplotLayer for the selected train's position on the route.
 * @param {[number, number]|null} position — [lng, lat] or null to hide
 * @returns {deck.ScatterplotLayer}
 */
export function createSelectedTrainLayer(position) {
  const data = position ? [{ pos: position }] : [];
  return new deck.ScatterplotLayer({
    id: "selected-train-marker",
    data,
    getPosition: (d) => d.pos,
    getRadius: 500,
    getFillColor: [0, 204, 255, 255],
    getLineColor: [255, 255, 255, 200],
    getLineWidth: 2,
    stroked: true,
    lineWidthUnits: "pixels",
    radiusUnits: "meters",
    radiusMinPixels: 6,
    radiusMaxPixels: 18,
    pickable: false,
  });
}


