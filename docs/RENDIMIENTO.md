# Rendimiento — `cercanias-sim`

Medición con Playwright / Chromium (`requestAnimationFrame` durante 1.000 ms) con todos los trenes activos:

| Vista | Resolución | Velocidad | FPS medidos | Estado |
|---|---|---|---|---|
| Plano Esquemático | `1440×900` | `8x` | **≥ 50 fps** (verificado en `tests/e2e/fase1.spec.ts`) | En objetivo |
| Plano Esquemático | `390×844` | `8x` | Fluido | En objetivo |
| Mapa Real (PMTiles) | `1440×900` | `8x` | Throttle GeoJSON `setData` a **250 ms** (4 Hz) para mantener renderizado a 60 fps | En objetivo |

## Optimizaciones aplicadas
- Throttle de `updateRealTrains` a 250 ms para evitar saturar el worker de MapLibre con `setData()` en cada frame.
- Carga perezosa (`import('./real-map')`) de `maplibre-gl` (1.03 MB) para que el plano esquemático arranque sin esperar al mapa real.
