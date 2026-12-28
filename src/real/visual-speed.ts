/**
 * Utilidades de velocidad visual en pantalla (px/s) y separación lateral real en metros
 * para evitar que los trenes "vuelen" al hacer zoom in o se salgan de la playa de vías.
 */

export const BASE_SIM_SEC_PER_REAL_SEC = 3.0;
export const MAX_SCREEN_SPEED_PX_S = 150.0;
const MADRID_LAT_COS = 0.7613; // cos(40.42°)
const EARTH_CIRCUMFERENCE_M = 40075016.68;

/** Metros por píxel en MapLibre GL (mundo 512 * 2^zoom) a latitud de Madrid. */
export function metersPerPixelMadrid(zoom: number): number {
  return (EARTH_CIRCUMFERENCE_M * MADRID_LAT_COS) / (512 * Math.pow(2, zoom));
}

/** Velocidad en px/s en pantalla de un tren a `trainKmh` con multiplicador `speed`. */
export function computeVisualSpeedPxPerSec(trainKmh: number, speed: number, zoom: number): number {
  const mPerSecReal = (trainKmh / 3.6) * BASE_SIM_SEC_PER_REAL_SEC * speed;
  return mPerSecReal / metersPerPixelMadrid(zoom);
}

/**
 * Limita el multiplicador efectivo en el mapa real para que un tren a 100 km/h
 * no supere `MAX_SCREEN_SPEED_PX_S` (150 px/s) al acercar el zoom.
 */
export function clampSpeedForViewport(
  nominalSpeed: number,
  zoom: number,
  isRealMapVisible: boolean
): { effectiveSpeed: number; capped: boolean } {
  if (!isRealMapVisible || nominalSpeed <= 0) {
    return { effectiveSpeed: nominalSpeed, capped: false };
  }
  const pxAtNominal = computeVisualSpeedPxPerSec(100, nominalSpeed, zoom);
  if (pxAtNominal <= MAX_SCREEN_SPEED_PX_S) {
    return { effectiveSpeed: nominalSpeed, capped: false };
  }
  const mPerPx = metersPerPixelMadrid(zoom);
  const maxSimMps = MAX_SCREEN_SPEED_PX_S * mPerPx;
  const effectiveSpeed = Math.max(0.05, maxSimMps / ((100 / 3.6) * BASE_SIM_SEC_PER_REAL_SEC));
  return { effectiveSpeed, capped: true };
}

/**
 * Desplazamiento lateral por sentido y línea en grados de longitud (~85 km/deg en Madrid):
 * - A zoom >= 14: separación real entre vías (~2.5 m por sentido), manteniendo el convoy sobre el raíl.
 * - A zoom bajo (< 12): abanico progresivo para distinguir líneas paralelas.
 */
export function computeRealLateralOffsetDeg(
  lineOffsetDeg: number,
  dir: number,
  zoom: number
): number {
  const tZoom = Math.max(0, Math.min(1, (14 - zoom) / 2.5));
  // 0.000028° ≈ 2.4 m en Madrid; a zoom bajo amplía suavemente hasta 0.00024° (~20 m)
  const dirMetersDeg = 0.000028 + tZoom * 0.00021;
  const lineScale = 0.12 + tZoom * 0.88;
  return lineOffsetDeg * lineScale + dir * dirMetersDeg;
}
