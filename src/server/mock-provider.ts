import type {
  CallingPoint,
  DepartureEntry,
  LiveTrain,
  Station,
  TrainDataProvider,
  TrainService,
} from "./data-provider.ts";
import type { TrackNetwork } from "./track-network.ts";

interface RouteDefinition {
  id: string;
  name: string;
  operator: string;
  operatorName: string;
  color: string;
  stations: string[];
  typicalFrequencyMins: number;
  typicalJourneyMins: number[];
}

export class MockDataProvider implements TrainDataProvider {
  private stations: Station[];
  private stationMap: Map<string, Station>;
  private routes: RouteDefinition[];
  private trackNetwork: TrackNetwork | null;
  private generatedServices: Map<string, TrainService> = new Map();

  constructor(stations: Station[], routes: RouteDefinition[], trackNetwork?: TrackNetwork) {
    this.stations = stations;
    this.stationMap = new Map(stations.map((s) => [s.crs, s]));
    this.routes = routes;
    this.trackNetwork = trackNetwork ?? null;
  }

  getStations(): Station[] {
    return this.stations;
  }

  /** Generate all services for a given day. Services repeat based on route frequency. */
  private ensureServicesGenerated(): void {
    if (this.generatedServices.size > 0) return;

    for (const route of this.routes) {
      // Generate services from 05:00 to 23:00
      const startHour = 5;
      const endHour = 23;
      const startMin = startHour * 60;
      const endMin = endHour * 60;

      for (
        let departMin = startMin;
        departMin < endMin;
        departMin += route.typicalFrequencyMins
      ) {
        // Forward direction
        this._generateService(route, departMin, false);
        // Return direction (offset by half the frequency)
        const returnDepart = departMin + Math.floor(route.typicalFrequencyMins / 2);
        if (returnDepart < endMin) {
          this._generateService(route, returnDepart, true);
        }
      }
    }
  }

  private _generateService(
    route: RouteDefinition,
    departureMin: number,
    reverse: boolean,
  ): void {
    const stations = reverse ? [...route.stations].reverse() : [...route.stations];
    const journeyMins = reverse
      ? [...route.typicalJourneyMins].reverse().map((t) =>
        route.typicalJourneyMins[route.typicalJourneyMins.length - 1] - t
      )
      : [...route.typicalJourneyMins];

    const dir = reverse ? "R" : "F";
    const serviceId = `${route.id}-${dir}-${departureMin}`;
    const headcode = this._makeHeadcode(route.operator, departureMin, reverse);

    // Deterministic delay: ~20% of services get 1–15 min delays
    const seed = this._hash(serviceId);
    const hasDelay = (seed % 100) < 20;
    const delayMins = hasDelay ? 1 + (seed % 15) : 0;

    const callingPoints: CallingPoint[] = stations.map((crs, i) => {
      const stn = this.stationMap.get(crs);
      const schedMin = departureMin + journeyMins[i];
      const actualMin = schedMin + (hasDelay ? delayMins : 0);
      const isFirst = i === 0;
      const isLast = i === stations.length - 1;

      return {
        station: crs,
        stationName: stn?.name ?? crs,
        scheduledArrival: isFirst ? null : this._minToTime(schedMin),
        scheduledDeparture: isLast ? null : this._minToTime(schedMin + (isFirst ? 0 : 1)),
        actualArrival: isFirst ? null : this._minToTime(actualMin),
        actualDeparture: isLast ? null : this._minToTime(actualMin + (isFirst ? 0 : 1)),
        delayMins: hasDelay ? delayMins : 0,
      };
    });

    const origin = this.stationMap.get(stations[0])?.name ?? stations[0];
    const dest = this.stationMap.get(stations[stations.length - 1])?.name ??
      stations[stations.length - 1];

    this.generatedServices.set(serviceId, {
      serviceId,
      headcode,
      operator: route.operator,
      operatorName: route.operatorName,
      origin,
      destination: dest,
      callingPoints,
      routeId: route.id,
    });
  }

  getLiveTrains(timeMinutes?: number): LiveTrain[] {
    this.ensureServicesGenerated();

    const now = timeMinutes ?? this._currentTimeMinutes();
    const liveTrains: LiveTrain[] = [];

    for (const service of this.generatedServices.values()) {
      const cps = service.callingPoints;
      const firstDepart = this._timeToMin(cps[0].actualDeparture ?? cps[0].scheduledDeparture!);
      const lastArrive = this._timeToMin(
        cps[cps.length - 1].actualArrival ?? cps[cps.length - 1].scheduledArrival!,
      );

      if (now < firstDepart || now > lastArrive) continue;

      // Find which segment we're in
      let fromIdx = 0;
      for (let i = 0; i < cps.length - 1; i++) {
        const dep = this._timeToMin(cps[i].actualDeparture ?? cps[i].scheduledDeparture!);
        const arr = this._timeToMin(cps[i + 1].actualArrival ?? cps[i + 1].scheduledArrival!);
        if (now >= dep && now <= arr) {
          fromIdx = i;
          break;
        }
        if (now > arr) fromIdx = i + 1;
      }

      const toIdx = Math.min(fromIdx + 1, cps.length - 1);
      const fromCrs = cps[fromIdx].station;
      const toCrs = cps[toIdx].station;
      const fromStn = this.stationMap.get(fromCrs);
      const toStn = this.stationMap.get(toCrs);

      if (!fromStn || !toStn) continue;

      // Calculate segment progress
      let segProgress = 0;
      if (fromIdx !== toIdx) {
        const segStart = this._timeToMin(
          cps[fromIdx].actualDeparture ?? cps[fromIdx].scheduledDeparture!,
        );
        const segEnd = this._timeToMin(
          cps[toIdx].actualArrival ?? cps[toIdx].scheduledArrival!,
        );
        segProgress = segEnd > segStart ? (now - segStart) / (segEnd - segStart) : 0;
        segProgress = Math.max(0, Math.min(1, segProgress));
      }

      // Interpolate lat/lng — track-snapped when possible
      const pos = this.trackNetwork
        ? this.trackNetwork.interpolate(
            fromCrs, toCrs, segProgress,
            fromStn.lat, fromStn.lng, toStn.lat, toStn.lng,
          )
        : null;
      const lat = pos ? pos.lat : fromStn.lat + (toStn.lat - fromStn.lat) * segProgress;
      const lng = pos ? pos.lng : fromStn.lng + (toStn.lng - fromStn.lng) * segProgress;

      // Overall progress
      const totalDuration = lastArrive - firstDepart;
      const progress = totalDuration > 0 ? (now - firstDepart) / totalDuration : 0;

      // Bearing
      const bearing = pos
        ? pos.bearing
        : Math.atan2(toStn.lng - fromStn.lng, toStn.lat - fromStn.lat) * (180 / Math.PI);

      const route = this.routes.find((r) => r.id === service.routeId);

      liveTrains.push({
        serviceId: service.serviceId,
        headcode: service.headcode,
        operator: service.operator,
        operatorName: service.operatorName,
        operatorColor: route?.color ?? "#00ffcc",
        origin: service.origin,
        destination: service.destination,
        lat,
        lng,
        bearing,
        progress,
        delayMins: cps[0].delayMins,
        fromStation: fromCrs,
        toStation: toCrs,
        segmentProgress: segProgress,
      });
    }

    return liveTrains;
  }

  getServiceDetail(serviceId: string): TrainService | null {
    this.ensureServicesGenerated();
    return this.generatedServices.get(serviceId) ?? null;
  }

  getDepartures(crs: string, timeMinutes?: number): DepartureEntry[] {
    this.ensureServicesGenerated();
    const now = timeMinutes ?? this._currentTimeMinutes();
    const departures: DepartureEntry[] = [];

    for (const service of this.generatedServices.values()) {
      for (const cp of service.callingPoints) {
        if (cp.station !== crs || !cp.scheduledDeparture) continue;

        const schedMin = this._timeToMin(cp.scheduledDeparture);
        // Show departures within next 90 minutes
        if (schedMin < now || schedMin > now + 90) continue;

        const actualMin = cp.actualDeparture ? this._timeToMin(cp.actualDeparture) : schedMin;
        const delay = actualMin - schedMin;
        const dest = service.callingPoints[service.callingPoints.length - 1];

        departures.push({
          scheduledTime: cp.scheduledDeparture,
          destination: dest.stationName,
          operator: service.operator,
          operatorName: service.operatorName,
          status: delay > 0 ? "delayed" : "on-time",
          expectedTime: delay > 0 ? cp.actualDeparture : null,
          platform: String(1 + (this._hash(service.serviceId + crs) % 4)),
          serviceId: service.serviceId,
        });
      }
    }

    departures.sort((a, b) =>
      this._timeToMin(a.scheduledTime) - this._timeToMin(b.scheduledTime)
    );

    return departures.slice(0, 20);
  }

  // ── Helpers ──────────────────────────────────

  private _currentTimeMinutes(): number {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes();
  }

  private _minToTime(min: number): string {
    const h = Math.floor(min / 60) % 24;
    const m = min % 60;
    return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  }

  private _timeToMin(time: string): number {
    const [h, m] = time.split(":").map(Number);
    return h * 60 + m;
  }

  private _hash(str: string): number {
    let hash = 5381;
    for (let i = 0; i < str.length; i++) {
      hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
    }
    return hash;
  }

  private _makeHeadcode(operator: string, departMin: number, reverse: boolean): string {
    const digit = reverse ? "2" : "1";
    const num = String(departMin % 100).padStart(2, "0");
    const code = operator.charAt(0).toUpperCase();
    return `${digit}${code}${num}`;
  }
}
