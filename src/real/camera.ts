export interface MapCameraLike {
  fitBounds?: (bounds: [[number, number], [number, number]], opts?: { padding?: number; duration?: number }) => void;
  flyTo?: (opts: { center: [number, number]; zoom?: number; duration?: number }) => void;
}

export const MADRID_NETWORK_BOUNDS: [[number, number], [number, number]] = [
  [-4.25, 40.05],
  [-3.30, 40.85],
];

export function fitNetworkBounds(map: MapCameraLike, padding = 40) {
  map.fitBounds?.(MADRID_NETWORK_BOUNDS, { padding, duration: 500 });
}

export function flyToPoint(map: MapCameraLike, lon: number, lat: number, zoom = 14) {
  map.flyTo?.({ center: [lon, lat], zoom, duration: 700 });
}
