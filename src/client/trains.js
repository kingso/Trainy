// Deck.gl train visualization — replaces Three.js TrainRenderer
// Uses deck.gl globals loaded via CDN

const PULSE_SPEED = 3.0;
const LERP_FACTOR = 3; // units per second for position interpolation
const TRAIL_LENGTH = 30; // server-reported positions to keep per trail

/**
 * Lerp helper for [lng, lat] coordinates.
 */
function lerpCoord(current, target, t) {
  const f = Math.min(1, t);
  return [
    current[0] + (target[0] - current[0]) * f,
    current[1] + (target[1] - current[1]) * f,
  ];
}

/**
 * Parse a CSS color string (hex like "#ff0000") into [r, g, b].
 */
function parseColor(colorStr) {
  if (!colorStr || colorStr.length < 7) return [100, 100, 100];
  const r = parseInt(colorStr.slice(1, 3), 16);
  const g = parseInt(colorStr.slice(3, 5), 16);
  const b = parseInt(colorStr.slice(5, 7), 16);
  return [r, g, b];
}

export class TrainRenderer {
  constructor() {
    // Map serviceId → { currentPos: [lng, lat], targetPos: [lng, lat], data, time }
    this.trainMap = new Map();
    this.time = 0;
  }

  /**
   * Update train state from live data. Call each frame.
   * @param {Array} liveTrains — [{serviceId, lat, lng, operator, operatorColor, delayMins, ...}]
   * @param {Set|null} operatorFilter — null = show all
   * @param {number} dt — delta time in seconds
   * @returns {Array} — array of interpolated train objects for Deck.gl layer
   */
  update(liveTrains, operatorFilter, dt) {
    this.time += dt;
    const activeIds = new Set();

    for (const train of liveTrains) {
      if (operatorFilter && !operatorFilter.has(train.operator)) continue;

      activeIds.add(train.serviceId);
      const targetPos = [train.lng, train.lat];

      let entry = this.trainMap.get(train.serviceId);
      if (!entry) {
        entry = {
          currentPos: [...targetPos],
          targetPos: [...targetPos],
          data: train,
          time: 0,
          trail: [[...targetPos]],
        };
        this.trainMap.set(train.serviceId, entry);
      } else {
        // Record trail point when server-reported position changes
        if (entry.targetPos[0] !== targetPos[0] || entry.targetPos[1] !== targetPos[1]) {
          entry.trail.push([...entry.targetPos]);
          if (entry.trail.length > TRAIL_LENGTH) entry.trail.shift();
        }
        entry.targetPos = targetPos;
        entry.data = train;
      }
    }

    // Remove inactive trains
    for (const id of this.trainMap.keys()) {
      if (!activeIds.has(id)) {
        this.trainMap.delete(id);
      }
    }

    // Interpolate positions and build output
    const result = [];
    for (const entry of this.trainMap.values()) {
      entry.currentPos = lerpCoord(entry.currentPos, entry.targetPos, dt * LERP_FACTOR);
      entry.time += dt;

      result.push({
        ...entry.data,
        _pos: entry.currentPos,
        _time: entry.time,
        _trail: [...entry.trail, entry.currentPos],
      });
    }

    return result;
  }

  getTrainCount() {
    return this.trainMap.size;
  }
}

/**
 * Create the Deck.gl PathLayer for comet trail tails behind trains.
 */
export function createTrainTrailLayer(trainData) {
  // Build per-segment data with fading opacity
  const segments = [];
  for (const train of trainData) {
    if (!train._trail || train._trail.length < 2) continue;
    const rgb = parseColor(train.operatorColor);
    const trail = train._trail;
    const len = trail.length;
    for (let i = 0; i < len - 1; i++) {
      const t = (i + 1) / len; // 0 at tail → 1 at head
      segments.push({
        path: [trail[i], trail[i + 1]],
        color: [...rgb, Math.round(t * t * 180)],
        width: 1 + t * 3, // thin tail → thick head
      });
    }
  }

  return new deck.PathLayer({
    id: "train-trails",
    data: segments,
    getPath: (d) => d.path,
    getColor: (d) => d.color,
    getWidth: (d) => d.width,
    widthUnits: "pixels",
    widthMinPixels: 1,
    widthMaxPixels: 6,
    capRounded: true,
    jointRounded: true,
    updateTriggers: {
      getPath: segments.length,
      getColor: segments.length,
      getWidth: segments.length,
    },
  });
}

/**
 * Create a glow ring layer behind each train head.
 */
export function createTrainGlowLayer(trainData) {
  return new deck.ScatterplotLayer({
    id: "train-glow",
    data: trainData,
    getPosition: (d) => d._pos,
    getRadius: 600,
    getFillColor: (d) => {
      const rgb = parseColor(d.operatorColor);
      return [...rgb, 50];
    },
    radiusUnits: "meters",
    radiusMinPixels: 8,
    radiusMaxPixels: 24,
    updateTriggers: {
      getPosition: trainData.length,
    },
  });
}

/**
 * Create the Deck.gl ScatterplotLayer for train dots.
 * @param {Array} trainData — interpolated train objects from TrainRenderer.update()
 * @param {Function} onClick — callback when a train is clicked
 * @returns {deck.ScatterplotLayer}
 */
export function createTrainLayer(trainData, onClick) {
  return new deck.ScatterplotLayer({
    id: "trains",
    data: trainData,
    getPosition: (d) => d._pos,
    getRadius: (d) => {
      // Pulse delayed trains
      if (d.delayMins > 0) {
        return 300 + 150 * Math.sin(d._time * PULSE_SPEED);
      }
      return 300;
    },
    getFillColor: (d) => {
      const rgb = parseColor(d.operatorColor);
      return [...rgb, 230];
    },
    radiusUnits: "meters",
    radiusMinPixels: 4,
    radiusMaxPixels: 16,
    pickable: true,
    onClick: (info) => {
      if (info.object && onClick) onClick(info.object);
    },
    autoHighlight: true,
    highlightColor: [0, 255, 204, 120],
    onHover: () => {},  // enable hover detection for cursor change
    updateTriggers: {
      getPosition: trainData.length, // force update each frame
      getRadius: trainData.length,
    },
    transitions: {
      getPosition: { duration: 0 },
    },
  });
}
