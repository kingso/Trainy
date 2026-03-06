// TrainDataProvider interface — swap mock for real API later

export interface Station {
  name: string;
  crs: string;
  lat: number;
  lng: number;
  major: boolean;
}

export interface CallingPoint {
  station: string; // CRS code
  stationName: string;
  scheduledArrival: string | null; // "HH:MM"
  scheduledDeparture: string | null;
  actualArrival: string | null;
  actualDeparture: string | null;
  delayMins: number;
}

export interface TrainService {
  serviceId: string;
  headcode: string;
  operator: string;
  operatorName: string;
  origin: string;
  destination: string;
  callingPoints: CallingPoint[];
  routeId: string;
}

export interface LiveTrain {
  serviceId: string;
  headcode: string;
  operator: string;
  operatorName: string;
  operatorColor: string;
  origin: string;
  destination: string;
  lat: number;
  lng: number;
  bearing: number;
  progress: number;        // 0–1 along route
  delayMins: number;
  fromStation: string;     // CRS
  toStation: string;       // CRS
  segmentProgress: number; // 0–1 within current segment
}

export interface DepartureEntry {
  scheduledTime: string;
  destination: string;
  operator: string;
  operatorName: string;
  status: "on-time" | "delayed" | "cancelled";
  expectedTime: string | null;
  platform: string | null;
  serviceId: string;
}

export interface TrainDataProvider {
  getStations(): Station[] | Promise<Station[]>;
  getLiveTrains(timeMinutes?: number): LiveTrain[] | Promise<LiveTrain[]>;
  getServiceDetail(
    serviceId: string,
  ): Promise<TrainService | null> | TrainService | null;
  getDepartures(
    crs: string,
    timeMinutes?: number,
  ): Promise<DepartureEntry[]> | DepartureEntry[];
}
