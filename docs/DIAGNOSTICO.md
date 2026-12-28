# Diagnóstico de Rendimiento (Playwright + CDP) — `cercanias-sim`

Medición mediante `scripts/diagnostico-cdp.mjs` (traza CDP de 10 s moviendo el mapa con ratón en `1440×900`, Chromium `--use-angle=swiftshader`, 26 trenes activos) sobre la demo publicada antes de la corrección (`53edfea`).

## 1. Tabla de trazas ANTES (`53edfea`)

| Escenario | FPS | Frame medio | p95 | Máx | Scripting (`FireAnimationFrame`) | Estilo | Layout | Pintado | Commit | GC | GPU (`GPUTask`) | Mut. DOM | Mut. Atrib | `setData` | `triggerRepaint` | `webglLayer` |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| **Mapa real — Pausa** | **13,0** | 76,78 ms | 283,4 ms | 600,0 ms | 577,4 ms | 1,6 ms | 0,6 ms | 9,5 ms | 571,9 ms | 21,0 ms | 36,4 ms | 0 | 1 | 0 | 111 | `false` |
| **Mapa real — 8x** | **6,6** | 152,11 ms | 350,0 ms | 900,0 ms | **4.486,8 ms** | 90,4 ms | **483,8 ms** | 190,2 ms | 675,3 ms | **2.766,6 ms** | 230,5 ms | **1.960** | **543** | **491** | **1.906** | `false` |
| **Esquemático — Pausa** | **58,4** | 17,11 ms | 16,7 ms | 133,3 ms | 182,9 ms | 0,0 ms | 0,0 ms | 44,9 ms | 296,3 ms | 16,4 ms | 198,8 ms | 0 | 0 | 0 | 0 | — |
| **Esquemático — 8x** | **58,9** | 16,98 ms | 16,8 ms | 150,0 ms | **1.864,7 ms** | 49,6 ms | **540,3 ms** | **782,8 ms** | 551,9 ms | 86,3 ms | **1.313,4 ms** | **10.733** | **2.764** | 0 | 0 | — |

Archivos de traza guardados en `docs/auditoria/`:
- `cdp-before-trace-real-pause.json` (3,23 MB) y `cdp-before-real-pause.png`
- `cdp-before-trace-real-8x.json` (7,10 MB) y `cdp-before-real-8x.png`
- `cdp-before-trace-schematic-pause.json` (8,68 MB) y `cdp-before-schematic-pause.png`
- `cdp-before-trace-schematic-8x.json` (18,00 MB; la captura agotó el timeout de 60 s por la saturación de Layout/Paint)

## 2. Causas raíz demostradas por la traza

1. **`webglLayer: false` y 491 llamadas a `setData()`:** `src/render/trainLayer.ts` era código muerto. `src/main.ts` seguía llamando a `updateRealTrains` con GeoJSON `setData()` (~49 veces/s) y forzando **1.906 `triggerRepaint()`** en 10 s, además de usar la firma antigua de MapLibre v3/v4 (`render(gl, matrix)`) y un `line_idx` incorrecto en Rust (`idx % 10`).
2. **Presión masiva de GC (2.766,6 ms en `real-8x`):** `src/main.ts` ejecutaba `import('./real/trains').then(...)`, creaba un array `trainsView` nuevo de 26 objetos por frame y otro array GeoJSON para MapLibre en cada `requestAnimationFrame`.
3. **Mutaciones DOM y recalculo de layout por frame (1.960 DOM / 543 atrib en `real-8x`; 10.733 DOM / 2.764 atrib en `schematic-8x`):**
   - `clockEl.textContent`, `bandEl.textContent`, `hudEl.textContent`, `kpiPassEl.textContent`, `document.documentElement.setAttribute('data-dayphase', phase)` y `timelineFill.style.width` se escribían en cada fotograma sin comprobar cambios ni limitar frecuencia, provocando **483–540 ms** de `Layout`.
   - `weather.ts` y `map.ts` llamaban a `getBoundingClientRect()` por frame.
4. **Sobrecarga del estilo base del mapa real (13,0 FPS en pausa):**
   Medición por capas sobre MapLibre + SwiftShader (`1440×900`, paneo continuo en pausa):
   - Estilo completo anterior (capas regionales + centrales solapadas): **9,0–13,0 FPS** (94,6–110,8 ms/frame).
   - Sin `roads-minor` / `roads-minor-reg`: **9,7 FPS** (103,4 ms/frame).
   - Sin polígonos `landuse-park` / `landuse-park-reg`: **13,3 FPS** (75,4 ms/frame; ahorro de **35,4 ms/frame**).
   - Sin capas regionales solapadas: **15,7 FPS** (63,9 ms/frame; ahorro de **46,9 ms/frame**).
   - Solo `background` + `cercanias-lines/stations` + `trains-webgl`: **19,9 FPS** (50,2 ms/frame).
   - Solo `background` + `trains-webgl`: **32,2 FPS** (31,1 ms/frame) con `opacity < 1` en amanecer; **52,3–56,4 FPS** tras evitar transparencia en `#real-map` al amanecer.
   - Estilo aligerado final (capas regionales `maxzoom: 12`, centrales `minzoom: 12`/`12.5`, `buildings-3d` `minzoom: 15`, `cercanias-lines-casing` `minzoom: 11.5`, `tolerance: 1.5`, `fadeDuration: 0`): **40,3 FPS** (24,8 ms/frame) en SwiftShader CPU.

## 3. Correcciones aplicadas

- **Rust (`crates/sim-core/src/lib.rs`):** `line_index: HashMap<String, usize>` real y `heading` por tramo en `sync_trains_buffer()`.
- **Capa WebGL (`src/render/trainLayer.ts`):** `CustomLayerInterface` compatible con MapLibre GL v6 (`options.defaultProjectionData.mainMatrix`), `WasmFloat32View` reutilizable, atlas de líneas en textura WebGL y un único `gl.drawArrays(gl.TRIANGLES, ...)` por frame sin asignaciones.
- **Bucle principal (`src/main.ts`):** cero `setData`, cero `import()` por frame, arrays preasignados (`preallocatedTrains`, `realTrainsBuf`, `realTrainLonLat`), DOM actualizado a **≤ 4 Hz** y solo si cambia el valor, `scaleX()` en `.timeline-fill` sin `Layout`, y `triggerRepaint()` solo cuando hay trenes en movimiento en la vista activa.
- **Esquemático (`src/map.ts`) y Clima (`src/real/weather.ts`):** caché estática offscreen en `NetworkMap` y `ResizeObserver` en `WeatherRenderer`.
