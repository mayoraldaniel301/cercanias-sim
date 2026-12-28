/**
 * Diseño e interfaz de la capa opcional «Red real ahora» (solo lectura).
 * Desactivada en producción estática (GitHub Pages) porque `gtfsrt.renfe.com`
 * no envía cabeceras CORS (`Access-Control-Allow-Origin`) y el NAP requiere `ApiKey`.
 * Para activarla en el futuro se requiere un proxy CORS propio (p. ej. Cloudflare Worker).
 */

export interface LiveVehicleEntity {
  id: string;
  tripId: string;
  stopId: string;
  label: string;
  latitude: number;
  longitude: number;
  timestamp: number;
  currentStatus: 'INCOMING_AT' | 'STOPPED_AT' | 'IN_TRANSIT_TO' | string;
}

export interface LiveFeedResult {
  status: 'disabled' | 'ok' | 'unavailable';
  timestamp: number | null;
  vehicles: LiveVehicleEntity[];
  reason?: string;
}

/**
 * Filtra vehículos GTFS-RT de Renfe exclusivamente por `tripId` y `stopId`
 * presentes en el GTFS estático de Madrid.
 * NUNCA filtra por nombre/etiqueta de línea (p. ej. `C1-23566` existe en Sevilla).
 */
export function filterMadridVehicles(
  entities: LiveVehicleEntity[],
  madridTripIds: ReadonlySet<string>,
  madridStopIds: ReadonlySet<string>
): LiveVehicleEntity[] {
  return entities.filter((e) => madridTripIds.has(e.tripId) || madridStopIds.has(e.stopId));
}

export interface LiveFeedAdapter {
  fetchMadridVehicles(
    madridTripIds: ReadonlySet<string>,
    madridStopIds: ReadonlySet<string>
  ): Promise<LiveFeedResult>;
}

/**
 * Adaptador estático por defecto: degrada limpiamente sin emitir llamadas CORS bloqueadas.
 */
export const disabledLiveFeedAdapter: LiveFeedAdapter = {
  async fetchMadridVehicles() {
    return {
      status: 'disabled',
      timestamp: null,
      vehicles: [],
      reason: 'Requiere proxy CORS (Cloudflare Worker) para consultar gtfsrt.renfe.com',
    };
  },
};
