import * as THREE from "three";
import { latLngToWorld } from "./projection.js";

const LAND_HEIGHT = 18;    // How high the island stands out of water
const TRACK_Y = LAND_HEIGHT + 1; // Tracks sit clearly above land

// Colors
const LAND_GREEN = 0x7bad58;      // Main land green
const TOWN_COLOR = 0xb2afa6;      // Towns and city areas
const RAIL_COLOR = 0x333333;      // Railway lines
const STATION_COLOR_MAJOR = 0xffaa00;
const STATION_COLOR_MINOR = 0xcccccc;

// ── Updated renderRailNetwork for raw GeoJSON lines ──

export function renderRailNetwork(scene, railwayLines) {
  const group = new THREE.Group();
  group.name = "rail-network";

  const material = new THREE.LineBasicMaterial({
    color: RAIL_COLOR,
    depthTest: false, // Always visible
  });

  // railwayLines is Array<Array<[lon, lat]>>
  for (const lineCoords of railwayLines) {
    const points = lineCoords.map(([lng, lat]) => {
      const { x, z } = latLngToWorld(lat, lng);
      return new THREE.Vector3(x, TRACK_Y, z);
    });

    if (points.length < 2) continue;
    const geometry = new THREE.BufferGeometry().setFromPoints(points);
    group.add(new THREE.Line(geometry, material));
  }

  group.renderOrder = 1; // Render after land
  scene.add(group);
  return group;
}

export function renderStations(scene, stations) {
  const group = new THREE.Group();
  group.name = "stations";

  const majorGeo = new THREE.SphereGeometry(5, 12, 8);
  const minorGeo = new THREE.SphereGeometry(2, 6, 4);

  const majorMat = new THREE.MeshBasicMaterial({ color: STATION_COLOR_MAJOR, depthTest: false });
  const minorMat = new THREE.MeshBasicMaterial({ color: STATION_COLOR_MINOR, depthTest: false });

  for (const stn of stations) {
    const { x, z } = latLngToWorld(stn.lat, stn.lng);
    const isMajor = stn.major;

    const mesh = new THREE.Mesh(
        isMajor ? majorGeo : minorGeo, 
        isMajor ? majorMat : minorMat
    );
    
    mesh.position.set(x, TRACK_Y + 4, z);
    mesh.renderOrder = 3;
    
    mesh.userData = { crs: stn.crs, name: stn.name, major: stn.major };
    group.add(mesh);
  }

  scene.add(group);
  return group;
}

export function renderCoastline(scene, coastlineGeoJSON) {
  const group = new THREE.Group();
  group.name = "coastline";

  // Single material for top + sides: internal county borders become invisible
  // (green side faces overlap green side faces = no visible seams)
  const material = new THREE.MeshStandardMaterial({
    color: LAND_GREEN,
    roughness: 0.8,
    metalness: 0.0,
    flatShading: true,
  });

  for (const feature of coastlineGeoJSON.features) {
    const geom = feature.geometry;

    let rings;
    if (geom.type === "MultiPolygon") {
      rings = geom.coordinates.map(polygon => polygon[0]);
    } else if (geom.type === "Polygon") {
      rings = [geom.coordinates[0]];
    } else if (geom.type === "MultiLineString") {
      rings = geom.coordinates;
    } else {
      rings = [geom.coordinates];
    }

    for (const coords of rings) {
      if (coords.length < 3) continue;

      const shapePoints = coords.map(([lng, lat]) => {
        const { x, z } = latLngToWorld(lat, lng);
        return new THREE.Vector2(x, z);
      });

      const shape = new THREE.Shape(shapePoints);
      const geometry = new THREE.ExtrudeGeometry(shape, {
        steps: 1,
        depth: LAND_HEIGHT,
        bevelEnabled: false,
      });

      const mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.x = Math.PI / 2;
      mesh.position.y = LAND_HEIGHT;
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      group.add(mesh);
    }
  }

  scene.add(group);
  return group;
}

export function renderStationLabels(scene, stations, camera) {
  // We'll create HTML labels via a separate overlay approach
  // For now, major station labels as sprites
  const group = new THREE.Group();
  group.name = "labels";

  // Only render labels for major stations (minor stations still get dots)
  for (const stn of stations.filter(s => s.major)) {
    const { x, z } = latLngToWorld(stn.lat, stn.lng);
    const isMajor = stn.major;

    const canvas = document.createElement("canvas");
    canvas.width = 512;
    canvas.height = 128;
    const ctx2d = canvas.getContext("2d");
    ctx2d.clearRect(0, 0, 512, 128);
    // Shadow for readability
    ctx2d.shadowColor = "rgba(0, 0, 0, 0.8)";
    ctx2d.shadowBlur = 8;
    ctx2d.shadowOffsetX = 2;
    ctx2d.shadowOffsetY = 2;
    // Text — bigger font for major stations
    const fontSize = isMajor ? 48 : 32;
    ctx2d.font = `bold ${fontSize}px 'Segoe UI', system-ui, sans-serif`;
    ctx2d.fillStyle = "#ffffff";
    ctx2d.textAlign = "center";
    ctx2d.textBaseline = "middle";
    ctx2d.fillText(stn.name, 256, 64);

    const texture = new THREE.CanvasTexture(canvas);
    texture.needsUpdate = true;
    const spriteMat = new THREE.SpriteMaterial({
      map: texture,
      transparent: true,
      depthTest: false,
      sizeAttenuation: false, // Constant screen size at all zoom levels
    });
    const sprite = new THREE.Sprite(spriteMat);
    sprite.position.set(x, TRACK_Y + 12, z);
    // sizeAttenuation:false uses NDC units — scale relative to screen
    const labelScale = isMajor ? 0.04 : 0.025;
    sprite.scale.set(labelScale * 4, labelScale, 1);
    sprite.renderOrder = 10;
    sprite.userData = { isLabel: true, crs: stn.crs };
    group.add(sprite);
  }

  scene.add(group);
  return group;
}

// ── Route Highlighter ─────────────────────────

export class RouteHighlighter {
  constructor(scene, stations, railways) {
    this.scene = scene;
    this.stationMap = new Map(stations.map(s => [s.crs, s]));
    this.group = new THREE.Group();
    this.group.name = "route-highlight";
    scene.add(this.group);
    this.trainMarker = null;
    this.targetPos = null;
    this.currentPos = null;

    // Pre-compute world coords for all track polylines
    this.trackLines = railways.map(line =>
      line.map(([lng, lat]) => {
        const { x, z } = latLngToWorld(lat, lng);
        return { x, z };
      })
    );
  }

  /**
   * For two station world positions, find the best-fitting track polyline
   * and return the segment between the two nearest points on it.
   */
  _findTrackBetween(ax, az, bx, bz) {
    const MAX_SNAP = 25; // ~3.5 km at SCALE 800
    let bestScore = Infinity;
    let bestSegment = null;

    for (const line of this.trackLines) {
      if (line.length < 2) continue;

      let distA = Infinity, idxA = 0;
      let distB = Infinity, idxB = 0;

      for (let i = 0; i < line.length; i++) {
        const dA = Math.hypot(line[i].x - ax, line[i].z - az);
        const dB = Math.hypot(line[i].x - bx, line[i].z - bz);
        if (dA < distA) { distA = dA; idxA = i; }
        if (dB < distB) { distB = dB; idxB = i; }
      }

      if (distA > MAX_SNAP || distB > MAX_SNAP) continue;
      if (idxA === idxB) continue;

      const score = distA + distB;
      if (score < bestScore) {
        bestScore = score;
        const lo = Math.min(idxA, idxB);
        const hi = Math.max(idxA, idxB);
        const seg = line.slice(lo, hi + 1);
        // Ensure A→B direction
        if (idxA > idxB) seg.reverse();
        bestSegment = seg;
      }
    }

    return bestSegment;
  }

  /** Build a route path snapped to track geometry through calling points */
  _buildRoutePath(callingPoints) {
    const positions = [];
    for (const cp of callingPoints) {
      const stn = this.stationMap.get(cp.station);
      if (!stn) continue;
      const { x, z } = latLngToWorld(stn.lat, stn.lng);
      positions.push({ x, z });
    }
    if (positions.length < 2) return positions;

    const allPoints = [];
    for (let i = 0; i < positions.length - 1; i++) {
      const a = positions[i];
      const b = positions[i + 1];
      const seg = this._findTrackBetween(a.x, a.z, b.x, b.z);

      if (seg) {
        const start = allPoints.length > 0 ? 1 : 0; // skip duplicate join point
        for (let j = start; j < seg.length; j++) allPoints.push(seg[j]);
      } else {
        // Straight-line fallback
        if (allPoints.length === 0) allPoints.push(a);
        allPoints.push(b);
      }
    }
    return allPoints;
  }

  /** Show highlighted route for a service + live train position */
  show(service, liveTrain) {
    this.clear();

    // Build path snapped to actual track geometry
    const pathPoints = this._buildRoutePath(service.callingPoints);

    if (pathPoints.length >= 2) {
      const pts3d = pathPoints.map(p => new THREE.Vector3(p.x, TRACK_Y + 2, p.z));
      const geo = new THREE.BufferGeometry().setFromPoints(pts3d);
      const mat = new THREE.LineBasicMaterial({
        color: 0x00ccff,
        linewidth: 2,
        depthTest: false,
      });
      const line = new THREE.Line(geo, mat);
      line.renderOrder = 5;
      this.group.add(line);
    }

    // Station dots at calling-point positions
    const dotGeo = new THREE.CircleGeometry(3, 10);
    const dotMat = new THREE.MeshBasicMaterial({
      color: 0x00ccff,
      depthTest: false,
    });
    for (const cp of service.callingPoints) {
      const stn = this.stationMap.get(cp.station);
      if (!stn) continue;
      const { x, z } = latLngToWorld(stn.lat, stn.lng);
      const dot = new THREE.Mesh(dotGeo, dotMat);
      dot.rotation.x = -Math.PI / 2;
      dot.position.set(x, TRACK_Y + 2.5, z);
      dot.renderOrder = 6;
      this.group.add(dot);
    }

    // Train marker (animated cone/diamond)
    if (liveTrain) {
      this._createTrainMarker(liveTrain);
    }
  }

  /** Update train marker position from live data */
  updateTrainPosition(liveTrain, dt) {
    if (!this.trainMarker || !liveTrain) return;
    const { x, z } = latLngToWorld(liveTrain.lat, liveTrain.lng);
    this.targetPos.set(x, TRACK_Y + 6, z);
    this.currentPos.lerp(this.targetPos, Math.min(1, dt * 3));
    this.trainMarker.position.copy(this.currentPos);
    // Slow rotation
    this.trainMarker.rotation.y += dt * 1.5;
  }

  _createTrainMarker(liveTrain) {
    const { x, z } = latLngToWorld(liveTrain.lat, liveTrain.lng);

    // Diamond shape using two cones
    const markerGroup = new THREE.Group();

    const coneGeo = new THREE.ConeGeometry(4, 8, 4);
    const coneMat = new THREE.MeshBasicMaterial({
      color: 0x00ccff,
      transparent: true,
      opacity: 0.9,
      depthTest: false,
    });
    const topCone = new THREE.Mesh(coneGeo, coneMat);
    topCone.position.y = 4;
    markerGroup.add(topCone);

    const bottomCone = new THREE.Mesh(coneGeo, coneMat.clone());
    bottomCone.rotation.x = Math.PI;
    bottomCone.position.y = -4;
    bottomCone.material.opacity = 0.5;
    markerGroup.add(bottomCone);

    markerGroup.position.set(x, TRACK_Y + 6, z);
    markerGroup.renderOrder = 8;
    this.group.add(markerGroup);
    this.trainMarker = markerGroup;
    this.targetPos = new THREE.Vector3(x, TRACK_Y + 6, z);
    this.currentPos = this.targetPos.clone();
  }

  /** Clear all highlights */
  clear() {
    while (this.group.children.length > 0) {
      const child = this.group.children[0];
      this.group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach(m => m.dispose());
        else child.material.dispose();
      }
      // Dispose children of groups (train marker)
      if (child.children) {
        for (const c of child.children) {
          if (c.geometry) c.geometry.dispose();
          if (c.material) c.material.dispose();
        }
      }
    }
    this.trainMarker = null;
    this.targetPos = null;
    this.currentPos = null;
  }
}

export function renderUrbanOverlay(scene, stations) {
  const group = new THREE.Group();
  group.name = "urban-overlay";

  const material = new THREE.MeshStandardMaterial({
    color: TOWN_COLOR,
    transparent: true,
    opacity: 0.35,
    roughness: 0.9,
    metalness: 0.0,
    flatShading: true,
    depthWrite: false,
  });

  const majorRadius = 40;
  const minorRadius = 15;
  const majorGeo = new THREE.CircleGeometry(majorRadius, 8);
  const minorGeo = new THREE.CircleGeometry(minorRadius, 6);

  for (const stn of stations) {
    const { x, z } = latLngToWorld(stn.lat, stn.lng);
    const mesh = new THREE.Mesh(stn.major ? majorGeo : minorGeo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, LAND_HEIGHT + 0.5, z);
    group.add(mesh);
  }

  scene.add(group);
  return group;
}
