/**
 * TrackNetwork — builds a graph from NWR track segments
 * and provides Dijkstra shortest-path routing + along-track interpolation.
 *
 * Used by both MockDataProvider and RailDataProvider to snap train positions
 * onto real railway geometry instead of straight-line station interpolation.
 */

import type { Station } from "./data-provider.ts";

type Coord = [number, number]; // [lng, lat]

interface Edge {
  neighbor: string;
  coords: Coord[];
  dist: number;
}

interface HeapItem {
  key: string;
  dist: number;
}

/** Minimal binary min-heap for Dijkstra. */
class MinHeap {
  private data: HeapItem[] = [];
  get size() { return this.data.length; }

  push(item: HeapItem) {
    this.data.push(item);
    let i = this.data.length - 1;
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.data[i].dist >= this.data[p].dist) break;
      [this.data[i], this.data[p]] = [this.data[p], this.data[i]];
      i = p;
    }
  }

  pop(): HeapItem {
    const top = this.data[0];
    const last = this.data.pop()!;
    if (this.data.length > 0) {
      this.data[0] = last;
      let i = 0;
      const n = this.data.length;
      for (;;) {
        let s = i;
        const l = 2 * i + 1, r = 2 * i + 2;
        if (l < n && this.data[l].dist < this.data[s].dist) s = l;
        if (r < n && this.data[r].dist < this.data[s].dist) s = r;
        if (s === i) break;
        [this.data[i], this.data[s]] = [this.data[s], this.data[i]];
        i = s;
      }
    }
    return top;
  }
}

export class TrackNetwork {
  private adj = new Map<string, Edge[]>();
  private nodePos = new Map<string, Coord>();
  private stationNode = new Map<string, string>(); // CRS → nearest node key
  private pathCache = new Map<string, Coord[]>();   // "CRS-CRS" → path coords

  constructor(
    railways: Coord[][],
    stations: Station[],
  ) {
    this._buildGraph(railways);
    this._snapStations(stations);
    console.log(
      `🗺️  TrackNetwork: ${this.nodePos.size} nodes, ${railways.length} edges, ${this.stationNode.size} stations snapped`,
    );
  }

  private _nodeKey(lng: number, lat: number): string {
    return `${lng.toFixed(5)},${lat.toFixed(5)}`;
  }

  private _buildGraph(railways: Coord[][]) {
    for (const line of railways) {
      if (line.length < 2) continue;
      const [sLng, sLat] = line[0];
      const [eLng, eLat] = line[line.length - 1];
      const keyA = this._nodeKey(sLng, sLat);
      const keyB = this._nodeKey(eLng, eLat);
      if (keyA === keyB) continue;

      if (!this.nodePos.has(keyA)) this.nodePos.set(keyA, [sLng, sLat]);
      if (!this.nodePos.has(keyB)) this.nodePos.set(keyB, [eLng, eLat]);

      let dist = 0;
      for (let i = 1; i < line.length; i++) {
        dist += Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]);
      }

      if (!this.adj.has(keyA)) this.adj.set(keyA, []);
      if (!this.adj.has(keyB)) this.adj.set(keyB, []);
      this.adj.get(keyA)!.push({ neighbor: keyB, coords: line, dist });
      this.adj.get(keyB)!.push({ neighbor: keyA, coords: [...line].reverse(), dist });
    }
  }

  /** Snap each station to its nearest graph node (within 0.05°). */
  private _snapStations(stations: Station[]) {
    // Build a flat array for faster iteration
    const nodes = [...this.nodePos.entries()];

    for (const stn of stations) {
      let bestKey: string | null = null;
      let bestDist = Infinity;
      for (const [key, pos] of nodes) {
        const d = Math.hypot(pos[0] - stn.lng, pos[1] - stn.lat);
        if (d < bestDist) { bestDist = d; bestKey = key; }
      }
      if (bestKey && bestDist <= 0.05) {
        this.stationNode.set(stn.crs, bestKey);
      }
    }
  }

  /** Dijkstra shortest path between two node keys. Returns coords or null. */
  private _dijkstra(startKey: string, endKey: string): Coord[] | null {
    const dist = new Map<string, number>([[startKey, 0]]);
    const prev = new Map<string, { from: string; coords: Coord[] }>();
    const heap = new MinHeap();
    heap.push({ key: startKey, dist: 0 });

    while (heap.size > 0) {
      const { key, dist: d } = heap.pop();
      if (key === endKey) break;
      if (d > (dist.get(key) ?? Infinity)) continue;
      for (const edge of (this.adj.get(key) ?? [])) {
        const nd = d + edge.dist;
        if (nd < (dist.get(edge.neighbor) ?? Infinity)) {
          dist.set(edge.neighbor, nd);
          prev.set(edge.neighbor, { from: key, coords: edge.coords });
          heap.push({ key: edge.neighbor, dist: nd });
        }
      }
    }

    if (!prev.has(endKey)) return null;

    const segments: Coord[][] = [];
    let cur = endKey;
    while (prev.has(cur)) {
      const { from, coords } = prev.get(cur)!;
      segments.push(coords);
      cur = from;
    }
    segments.reverse();

    // Concatenate, deduplicating join points
    const path: Coord[] = [...segments[0]];
    for (let i = 1; i < segments.length; i++) {
      const seg = segments[i];
      const last = path[path.length - 1];
      const skip =
        Math.abs(seg[0][0] - last[0]) < 1e-4 &&
        Math.abs(seg[0][1] - last[1]) < 1e-4 ? 1 : 0;
      for (let j = skip; j < seg.length; j++) path.push(seg[j]);
    }
    return path;
  }

  /**
   * Get the track-geometry path between two stations (by CRS code).
   * Results are cached. Returns null if no route found.
   */
  getPath(fromCrs: string, toCrs: string): Coord[] | null {
    const cacheKey = `${fromCrs}-${toCrs}`;
    if (this.pathCache.has(cacheKey)) return this.pathCache.get(cacheKey)!;

    const startNode = this.stationNode.get(fromCrs);
    const endNode = this.stationNode.get(toCrs);
    if (!startNode || !endNode || startNode === endNode) {
      this.pathCache.set(cacheKey, null!);
      return null;
    }

    const path = this._dijkstra(startNode, endNode);
    this.pathCache.set(cacheKey, path!);

    // Also cache the reverse
    if (path) {
      const revKey = `${toCrs}-${fromCrs}`;
      if (!this.pathCache.has(revKey)) {
        this.pathCache.set(revKey, [...path].reverse());
      }
    }

    return path;
  }

  /**
   * Interpolate a position along the track path between two stations.
   * @param fromCrs — departure station CRS
   * @param toCrs — arrival station CRS
   * @param progress — 0 to 1 within the segment
   * @param fromLat/fromLng — fallback station coords
   * @param toLat/toLng — fallback station coords
   * @returns { lat, lng, bearing }
   */
  interpolate(
    fromCrs: string,
    toCrs: string,
    progress: number,
    fromLat: number,
    fromLng: number,
    toLat: number,
    toLng: number,
  ): { lat: number; lng: number; bearing: number } {
    const path = this.getPath(fromCrs, toCrs);

    if (!path || path.length < 2) {
      // Fallback: straight-line
      const lat = fromLat + (toLat - fromLat) * progress;
      const lng = fromLng + (toLng - fromLng) * progress;
      const bearing = Math.atan2(toLng - fromLng, toLat - fromLat) * (180 / Math.PI);
      return { lat, lng, bearing };
    }

    // Compute cumulative distances along the path
    const dists: number[] = [0];
    for (let i = 1; i < path.length; i++) {
      dists.push(
        dists[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]),
      );
    }
    const totalDist = dists[dists.length - 1];
    const targetDist = progress * totalDist;

    // Find the segment containing targetDist
    let idx = 1;
    while (idx < dists.length - 1 && dists[idx] < targetDist) idx++;

    const segLen = dists[idx] - dists[idx - 1];
    const t = segLen > 0 ? (targetDist - dists[idx - 1]) / segLen : 0;

    const lng = path[idx - 1][0] + (path[idx][0] - path[idx - 1][0]) * t;
    const lat = path[idx - 1][1] + (path[idx][1] - path[idx - 1][1]) * t;

    // Bearing from the current path segment direction
    const bearing = Math.atan2(
      path[idx][0] - path[idx - 1][0],
      path[idx][1] - path[idx - 1][1],
    ) * (180 / Math.PI);

    return { lat, lng, bearing };
  }
}
