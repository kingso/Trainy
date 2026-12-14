/**
 * RailDataProvider — live data via Rail Data Marketplace REST API.
 *
 * Uses the RDM proxy endpoints for Darwin LDB (Live Departure Board):
 *   GET .../GetDepBoardWithDetails/{crs}  → departures + subsequent calling points
 *
 * Subscribe (free) on raildata.org.uk to the LDB product.
 * Authenticate with header:  x-apikey: <your key>
 */

import type {
  CallingPoint,
  DepartureEntry,
  LiveTrain,
  Station,
  TrainDataProvider,
  TrainService,
} from "./data-provider.ts";
import type { TrackNetwork } from "./track-network.ts";

// ── Operator colours for 3D map markers ────────

const OPERATOR_COLORS: Record<string, string> = {
  GW: "#0a493e",  // Great Western Railway
  AW: "#e4002b",  // Transport for Wales (old)
  TW: "#e4002b",  // Transport for Wales (Darwin code)
  XC: "#660f21",  // CrossCountry
  VT: "#004354",  // Avanti West Coast
  TP: "#00a4ec",  // TransPennine Express
  LM: "#f58025",  // West Midlands Railway
  GN: "#0099cc",  // Great Northern
  SR: "#1c4074",  // ScotRail
  SW: "#ff6600",  // South Western Railway
  SE: "#0090d6",  // Southeastern
};

// ── RDM JSON response types ───────────────────

interface RdmCallingPoint {
  locationName: string;
  crs: string;
  st: string;          // scheduled time "HH:MM"
  et: string;          // "On time" | "HH:MM" | "Delayed" | "Cancelled"
  at?: string;         // actual time (past stops)
  isCancelled: boolean;
  length: number;
  detachFront: boolean;
  delayReason?: string;
  affectedByDiversion: boolean;
  rerouteDelay: number;
}

interface RdmCallingPointList {
  callingPoint: RdmCallingPoint[];
  serviceType: string;
  serviceChangeRequired: boolean;
  assocIsCancelled: boolean;
}

interface RdmLocation {
  locationName: string;
  crs: string;
  assocIsCancelled: boolean;
}

interface RdmService {
  serviceID: string;
  rsid?: string;
  std: string;
  etd: string;
  platform?: string;
  operator: string;
  operatorCode: string;
  isCancelled: boolean;
  delayReason?: string;
  cancelReason?: string;
  origin: RdmLocation[];
  destination: RdmLocation[];
  subsequentCallingPoints?: RdmCallingPointList[];
  previousCallingPoints?: RdmCallingPointList[];
  serviceType: string;
  length: number;
}

interface RdmBoardResponse {
  generatedAt: string;
  locationName: string;
  crs: string;
  trainServices?: RdmService[];
  nrccMessages?: { Value: string }[];
  platformAvailable: boolean;
  areServicesAvailable: boolean;
}

// ── Provider implementation ────────────────────

export class RailDataProvider implements TrainDataProvider {
  private apiKey: string;
  private baseUrl: string;
  private stations: Station[];
  private stationMap: Map<string, Station>;
  private trackNetwork: TrackNetwork | null;

  // Caches
  private serviceCache = new Map<string, { data: TrainService; ts: number }>();
  private departureCache = new Map<string, { data: DepartureEntry[]; ts: number }>();
  private liveTrainsCache: LiveTrain[] = [];

  // Polling state
  private pollTimer: ReturnType<typeof setInterval> | null = null;
  private polling = false;

  // Tunables
  static readonly POLL_INTERVAL_MS = 30_000;
  static readonly SERVICE_CACHE_TTL = 120_000;
  static readonly DEPARTURES_CACHE_TTL = 30_000;

  constructor(
    apiKey: string,
    stations: Station[],
    baseUrl = "https://api1.raildata.org.uk/1010-live-departure-board-dep1_2/LDBWS/api/20220120",
    trackNetwork?: TrackNetwork,
  ) {
    this.apiKey = apiKey;
    this.stations = stations;
    this.stationMap = new Map(stations.map((s) => [s.crs, s]));
    this.baseUrl = baseUrl;
    this.trackNetwork = trackNetwork ?? null;
  }

  // ── Background polling ───────────────────────

  startPolling(): void {
    if (this.pollTimer) return;
    console.log("🔄 Starting RDM live polling…");
    this.pollLiveTrains();
    this.pollTimer = setInterval(
      () => this.pollLiveTrains(),
      RailDataProvider.POLL_INTERVAL_MS,
    );
  }

  stopPolling(): void {
    if (this.pollTimer) {
      clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
  }

  // ── TrainDataProvider interface ──────────────

  getStations(): Station[] {
    return this.stations;
  }

  getLiveTrains(_timeMinutes?: number): LiveTrain[] {
    return this.liveTrainsCache;
  }

  async getServiceDetail(serviceId: string): Promise<TrainService | null> {
    const cached = this.serviceCache.get(serviceId);
    if (cached && Date.now() - cached.ts < RailDataProvider.SERVICE_CACHE_TTL) {
      return cached.data;
    }
    return cached?.data ?? null;
  }

  async getDepartures(crs: string, _timeMinutes?: number): Promise<DepartureEntry[]> {
    const cached = this.departureCache.get(crs);
    if (cached && Date.now() - cached.ts < RailDataProvider.DEPARTURES_CACHE_TTL) {
      return cached.data;
    }
    try {
      return await this._fetchDepartures(crs);
    } catch (err) {
      console.error(`[RDM] getDepartures(${crs}):`, err);
      return cached?.data ?? [];
    }
  }

  // ── REST API calls ──────────────────────────

  private async _apiGet(path: string): Promise<unknown> {
    const url = `${this.baseUrl}${path}`;
    const res = await fetch(url, {
      headers: { "x-apikey": this.apiKey },
    });
    if (!res.ok) {
      const text = await res.text();
      throw new Error(`RDM ${res.status}: ${text.slice(0, 300)}`);
    }
    return await res.json();
  }

  private async _fetchBoard(crs: string): Promise<RdmBoardResponse> {
    return (await this._apiGet(`/GetDepBoardWithDetails/${crs}`)) as RdmBoardResponse;
  }

  // ── Fetch departures for a station ──────────

  private async _fetchDepartures(crs: string): Promise<DepartureEntry[]> {
    const board = await this._fetchBoard(crs);
    const departures: DepartureEntry[] = [];

    for (const svc of board.trainServices ?? []) {
      const destination = svc.destination?.[0]?.locationName ?? "Unknown";

      let status: "on-time" | "delayed" | "cancelled" = "on-time";
      let expectedTime: string | null = null;

      if (svc.isCancelled || svc.etd === "Cancelled") {
        status = "cancelled";
      } else if (svc.etd && svc.etd !== "On time") {
        status = "delayed";
        expectedTime = svc.etd === "Delayed" ? null : svc.etd;
      }

      departures.push({
        scheduledTime: svc.std,
        destination,
        operator: svc.operatorCode,
        operatorName: svc.operator,
        status,
        expectedTime,
        platform: svc.platform ?? null,
        serviceId: svc.serviceID,
      });

      // Cache as a TrainService for getServiceDetail
      this._cacheServiceFromBoard(svc, crs, board.locationName);
    }

    this.departureCache.set(crs, { data: departures, ts: Date.now() });
    return departures;
  }

  // ── Build TrainService from board response ──

  private _cacheServiceFromBoard(
    svc: RdmService,
    boardCrs: string,
    boardName: string,
  ): void {
    if (this.serviceCache.has(svc.serviceID)) {
      const c = this.serviceCache.get(svc.serviceID)!;
      if (Date.now() - c.ts < RailDataProvider.SERVICE_CACHE_TTL) return;
    }

    const callingPoints: CallingPoint[] = [];

    // Previous calling points (stations already visited)
    if (svc.previousCallingPoints) {
      for (const list of svc.previousCallingPoints) {
        for (const cp of list.callingPoint) {
          callingPoints.push(this._toCallingPoint(cp));
        }
      }
    }

    // Current station (the board station)
    callingPoints.push({
      station: boardCrs,
      stationName: boardName,
      scheduledArrival: null,
      scheduledDeparture: svc.std,
      actualArrival: null,
      actualDeparture: this._resolveActualTime(svc.std, svc.etd),
      delayMins: this._delayMins(svc.std, svc.etd),
    });

    // Subsequent calling points
    if (svc.subsequentCallingPoints) {
      for (const list of svc.subsequentCallingPoints) {
        for (const cp of list.callingPoint) {
          callingPoints.push(this._toCallingPoint(cp));
        }
      }
    }

    const origin = svc.origin?.[0]?.locationName ?? "Unknown";
    const destination = svc.destination?.[0]?.locationName ?? "Unknown";

    const service: TrainService = {
      serviceId: svc.serviceID,
      headcode: svc.rsid ?? `${svc.operatorCode}${svc.std.replace(":", "")}`,
      operator: svc.operatorCode,
      operatorName: svc.operator,
      origin,
      destination,
      callingPoints,
      routeId: `${svc.operatorCode}-live`,
    };

    this.serviceCache.set(svc.serviceID, { data: service, ts: Date.now() });
  }

  private _toCallingPoint(cp: RdmCallingPoint): CallingPoint {
    const actual = cp.at ?? this._resolveActualTime(cp.st, cp.et);
    return {
      station: cp.crs,
      stationName: cp.locationName,
      scheduledArrival: cp.st,
      scheduledDeparture: cp.st,
      actualArrival: actual,
      actualDeparture: actual,
      delayMins: Math.max(0, this._delayMins(cp.st, cp.et)),
    };
  }

  private _resolveActualTime(scheduled: string, estimated: string): string {
    if (!estimated || estimated === "On time") return scheduled;
    if (estimated === "Delayed" || estimated === "Cancelled") return scheduled;
    return estimated; // "HH:MM" format
  }

  private _delayMins(scheduled: string, estimated: string): number {
    if (!estimated || estimated === "On time") return 0;
    if (estimated === "Delayed" || estimated === "Cancelled") return 0;
    const s = toMin(scheduled);
    const e = toMin(estimated);
    if (s === null || e === null) return 0;
    return e - s;
  }

  // ── Live-train polling loop ─────────────────

  private async pollLiveTrains(): Promise<void> {
    if (this.polling) return;
    this.polling = true;

    try {
      const majorCrs = this.stations.filter((s) => s.major).map((s) => s.crs);
      const seen = new Map<
        string,
        RdmService & { _boardCrs: string; _boardName: string }
      >();

      for (const crs of majorCrs) {
        try {
          const board = await this._fetchBoard(crs);

          // Cache departures
          const deps: DepartureEntry[] = [];
          for (const svc of board.trainServices ?? []) {
            if (
              !svc.isCancelled &&
              svc.etd !== "Cancelled" &&
              !seen.has(svc.serviceID)
            ) {
              seen.set(svc.serviceID, {
                ...svc,
                _boardCrs: board.crs,
                _boardName: board.locationName,
              });
            }

            const destination = svc.destination?.[0]?.locationName ?? "Unknown";
            let status: "on-time" | "delayed" | "cancelled" = "on-time";
            let expectedTime: string | null = null;
            if (svc.isCancelled || svc.etd === "Cancelled") {
              status = "cancelled";
            } else if (svc.etd && svc.etd !== "On time") {
              status = "delayed";
              expectedTime = svc.etd === "Delayed" ? null : svc.etd;
            }
            deps.push({
              scheduledTime: svc.std,
              destination,
              operator: svc.operatorCode,
              operatorName: svc.operator,
              status,
              expectedTime,
              platform: svc.platform ?? null,
              serviceId: svc.serviceID,
            });
          }
          this.departureCache.set(crs, { data: deps, ts: Date.now() });
        } catch (err) {
          console.warn(`[poll] ${crs} failed:`, err);
        }
        await delay(300); // rate-limit
      }

      // Build live trains from all discovered services
      const nowMin = currentTimeMins();
      const trains: LiveTrain[] = [];

      for (const [serviceId, svc] of seen) {
        this._cacheServiceFromBoard(svc, svc._boardCrs, svc._boardName);

        const detail = this.serviceCache.get(serviceId)?.data;
        if (!detail || detail.callingPoints.length < 2) continue;

        const pos = this._interpolate(detail, nowMin);
        if (!pos) continue;

        trains.push({
          serviceId,
          headcode: detail.headcode,
          operator: detail.operator,
          operatorName: detail.operatorName,
          operatorColor: OPERATOR_COLORS[detail.operator] ?? "#00ffcc",
          origin: detail.origin,
          destination: detail.destination,
          lat: pos.lat,
          lng: pos.lng,
          bearing: pos.bearing,
          progress: pos.overall,
          delayMins: detail.callingPoints[0]?.delayMins ?? 0,
          fromStation: pos.fromCrs,
          toStation: pos.toCrs,
          segmentProgress: pos.seg,
        });
      }

      this.liveTrainsCache = trains;
      console.log(
        `✅ Polled ${majorCrs.length} stations → ${seen.size} services → ${trains.length} live trains`,
      );
    } catch (err) {
      console.error("[poll] fatal:", err);
    } finally {
      this.polling = false;
    }
  }

  // ── Position interpolation ──────────────────

  private _interpolate(
    svc: TrainService,
    nowMin: number,
  ): {
    lat: number;
    lng: number;
    bearing: number;
    fromCrs: string;
    toCrs: string;
    seg: number;
    overall: number;
  } | null {
    const cps = svc.callingPoints;
    const first = toMin(cps[0].actualDeparture ?? cps[0].scheduledDeparture);
    const last = toMin(
      cps[cps.length - 1].actualArrival ?? cps[cps.length - 1].scheduledArrival,
    );
    if (first === null || last === null) return null;
    if (nowMin < first - 5 || nowMin > last + 5) return null;

    // Find current segment
    let fromIdx = 0;
    for (let i = 0; i < cps.length - 1; i++) {
      const dep = toMin(cps[i].actualDeparture ?? cps[i].scheduledDeparture);
      const arr = toMin(
        cps[i + 1].actualArrival ?? cps[i + 1].scheduledArrival,
      );
      if (dep === null || arr === null) continue;
      if (nowMin >= dep && nowMin <= arr) {
        fromIdx = i;
        break;
      }
      if (nowMin > arr) fromIdx = i + 1;
    }

    const toIdx = Math.min(fromIdx + 1, cps.length - 1);
    const fromStn = this.stationMap.get(cps[fromIdx].station);
    const toStn = this.stationMap.get(cps[toIdx].station);

    // If neither station is in our map, skip
    if (!fromStn && !toStn) return null;

    const fromLat = fromStn?.lat ?? toStn!.lat;
    const fromLng = fromStn?.lng ?? toStn!.lng;
    const toLat = toStn?.lat ?? fromStn!.lat;
    const toLng = toStn?.lng ?? fromStn!.lng;

    // Segment progress
    let seg = 0;
    if (fromIdx !== toIdx) {
      const segStart =
        toMin(cps[fromIdx].actualDeparture ?? cps[fromIdx].scheduledDeparture) ??
        0;
      const segEnd =
        toMin(cps[toIdx].actualArrival ?? cps[toIdx].scheduledArrival) ?? 0;
      if (segEnd > segStart) {
        seg = clamp01((nowMin - segStart) / (segEnd - segStart));
      }
    }

    // Track-snapped interpolation when available
    const snapped = this.trackNetwork
      ? this.trackNetwork.interpolate(
          cps[fromIdx].station, cps[toIdx].station, seg,
          fromLat, fromLng, toLat, toLng,
        )
      : null;
    const lat = snapped ? snapped.lat : fromLat + (toLat - fromLat) * seg;
    const lng = snapped ? snapped.lng : fromLng + (toLng - fromLng) * seg;
    const totalDur = last - first;
    const overall = totalDur > 0 ? clamp01((nowMin - first) / totalDur) : 0;
    const bearing = snapped
      ? snapped.bearing
      : Math.atan2(toLng - fromLng, toLat - fromLat) * (180 / Math.PI);

    return {
      lat,
      lng,
      bearing,
      fromCrs: cps[fromIdx].station,
      toCrs: cps[toIdx].station,
      seg,
      overall,
    };
  }
}

// ── Free helpers ───────────────────────────────

function toMin(time: string | null | undefined): number | null {
  if (!time) return null;
  const parts = time.split(":");
  if (parts.length !== 2) return null;
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  if (isNaN(h) || isNaN(m)) return null;
  return h * 60 + m;
}

function currentTimeMins(): number {
  const d = new Date();
  return d.getHours() * 60 + d.getMinutes();
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function delay(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}
