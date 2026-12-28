# Diagnóstico de Causas Raíz — `cercanias-sim`

## 0. Carga rápida y progresiva (`perf-before.json`)
- **Medición inicial (`https://mayoraldaniel301.github.io/cercanias-sim/`):**
  - Escritorio (`1910×901`): First Paint `1996 ms`, interactivo `3280 ms`, mapa real completo `17956 ms`, `21` peticiones, `1.10 MB` transferidos.
  - Móvil (`390×844`): First Paint `544 ms`, interactivo `1486 ms`, mapa real completo `2505 ms`, `17` peticiones, `0.87 MB`.
  - Fast 4G simulada (`1910×901`): First Paint `480 ms`, interactivo `1370 ms`, mapa real completo `9598 ms`.
- **Causa raíz:**
  1. `public/sw.js` precacheaba en `install` los dos `.pmtiles` completos (`12.17 MB` + `13.68 MB`), compitiendo con la carga inicial de la app.
  2. `vias-madrid.geojson` (`512 KB`, `23.263` vértices) se descargaba y parseaba entero en el hilo principal al abrir el mapa real, sin nivel de detalle simplificado (LOD) para zoom general ni carga diferida/worker.

## 1. Comportamiento errático de los trenes ("trenes locos")
- **Causa raíz exacta en `src/main.ts`:**
  1. `syncRealTrainsBuffer()` calculaba la posición del tren en el mapa real como `const routePhase = ((((mins - 330) % 60) + 60) % 60) / 60;` y `interpolateBinaryWithHeading(poly, (routePhase + i * 0.13) % 1)`. Al llegar al minuto 60, `routePhase` hacía **wrap-around de `0.983` a `0.000`**, teletransportando todos los trenes de golpe al inicio de la polilínea cada hora simulada.
  2. El mapa real ignoraba el progreso real por estación de Rust (`current_station_idx`, `progress_to_next`, `dwell_remaining_sec`) y la dirección de ida/vuelta, además de avanzar a saltos discretos de 1 minuto entero (`sim_time_minutes()`) en lugar de segundos continuos (`sim_seconds`).
  3. El rumbo (`heading`) usaba el ángulo crudo de un único micro-segmento de 25 m de OSM, provocando giros bruscos en vértices ruidosos.

## 2. Rendimiento de render y simulación
- **Medición inicial (`perf-before.json`, 8x en `1910×901`, SwiftShader):**
  - Red completa 8x: `15.6 FPS` media (`p5 = 12.0 FPS`, `64.28 ms`).
  - Zoom medio Sol-Atocha: `18.9 FPS` media (`p5 = 10.0 FPS`, `53.03 ms`).
  - Zoom alto convoy: `16.8 FPS` media (`p5 = 8.6 FPS`, `59.70 ms`).
- **Causa raíz:** MapLibre re-renderizaba las `23.263` coordenadas de `vias-madrid.geojson` incluso en zoom general (`zoom 10.2`), y `triggerRepaint()` se disparaba cada `32 ms` obligando a rasterizar todo el mapa base en CPU. Además, faltaba desacoplar la lógica de paso fijo y suavizar el render con un LOD simplificado de vías.

## 3. Vías ferroviarias reales y estaciones
- **Causa raíz:** las 40 rutas en `vias-madrid.geojson` tenían vértices densificados pero algunas cabeceras/ramales (`93/95` ajustadas en `red-madrid.json`) necesitaban verificación por relación de Cercanías Madrid y documentación explícita de cualquier tramo sin coincidencia exacta en OSM.

## 4. Esquemático octilinear
- **Causa raíz:** aunque los segmentos eran 0°/45°/90°, faltaba un selector de densidad (`25 / 60 / 95` estaciones/detalle) y separación más amplia en el haz central Atocha–Chamartín para evitar solapes visuales al acercar.

## 5. Mapa real y ergonomía
- **Causa raíz:** Sol, Atocha y Méndez Álvaro están muy próximas en `zoom 10.2`, por lo que sus etiquetas `.real-hub-label` necesitaban anclas distintas (`left`, `right`, `top`) para no pisarse.

## 6. Coherencia de simulación y partida
- **Causa raíz:** `incidencias.json` contenía identificadores internos en inglés (`early`, `morningPeak`, `valley`, `eveningPeak`, `night`) dentro de las descripciones en español/inglés; el botón de reinicio decía «Reiniciar carrera» en lugar de «Reiniciar partida» limpiando todo `localStorage`; y las traducciones ES/EN no cubrían todos los paneles y KPIs.
