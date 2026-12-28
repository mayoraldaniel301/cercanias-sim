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

## 3. Vías ferroviarias reales, túneles y desvío de estaciones
- **Causa raíz:** `red-madrid.json` tenía 27/95 estaciones con desvío `> 40 m` respecto a los andenes reales de OSM (p. ej. Nuevos Ministerios `180.9 m`, Vallecas `151.5 m`, Sol `118.8 m`, Chamartín `113.8 m`, Atocha `91.9 m`), y `vias-madrid.geojson` dibujaba tramos subterráneos como línea sólida sobre edificios en el PNOA.
- **Solución:** realineación completa de las 95 estaciones en `public/data/red-madrid.json` (`0` estaciones `> 40 m`, tabla completa en `docs/auditoria/vias-desvio.md`) y generación de `public/data/vias-madrid-render.geojson` con 615 tramos en superficie y 599 tramos con `tunnel: true` (`line-dasharray: [2.5, 2]`).

## 4. Esquemático octilinear (`src/map.ts`, `esquema.json`)
- **Causa raíz:** los márgenes excesivos impedían ocupar `>= 85 %` tras `Reset`, el haz central Atocha–Chamartín tenía poca separación lateral (`3.5` px) y las etiquetas centrales se pisaban (`Madrid-RecoletosSol`). Además faltaba diferenciar visualmente los niveles de detalle `25 % / 60 % / 95 %`.
- **Solución:** `padX = 18, padY = 18` en `toScreen()`, separación de `5.0` en el haz central, abreviatura limpia en etiquetas centrales (`Recoletos`) con padding de colisión `10×16 px`, y validación geométrica de `0` tramos no octilineares en `esquema.json`.

## 5. Mapa real, periferia, agua, HTTP Range PMTiles y prioridad de hover (`src/real-map.ts`)
- **Medición de red en URL publicada (`?nocache=6&debug=1`):**
  - `data/madrid.pmtiles`: `40` peticiones HTTP `206 Partial Content` (`Range`), **`2.724.360` bytes (`2,60 MB`)** transferidos (no se descarga el archivo completo).
  - `data/madrid-regional.pmtiles`: `46` peticiones HTTP `206 Partial Content` (`Range`), **`4.285.111` bytes (`4,09 MB`)** transferidos.
  - `assets/sim_core_bg-*.wasm`: `88.857` bytes; `data/vias-madrid-low.geojson`: `6.927` bytes.
- **Causa raíz:**
  1. `water-reg` y `roads-major-reg` tenían `maxzoom: 12`, dejando vacía la periferia fuera del recuadro central al hacer `zoom >= 12`.
  2. El origen `protomaps` incluía polígonos `pmap:kind = "ocean"` que generaban triángulos azules sobre Madrid.
  3. En `mousemove`, `hitTestTrain` se evaluaba antes que `queryRenderedFeatures` sobre `cercanias-stations-layer`, haciendo que el tooltip de un tren pisara al icono de la estación (p. ej. Sol mostrando Príncipe Pío).
- **Solución:** eliminación de `maxzoom: 12` en capas regionales, filtro `['!=', ['get', 'pmap:kind'], 'ocean']`, anclas separadas para los 5 hubs principales, y prioridad explícita estación > tren en `mousemove` más eventos `mouseenter`/`mouseleave` en `.real-hub-label`.

## 6. Ocupación, velocidad, retraso y escenario «Colapso en Atocha» (`crates/sim-core`)
- **Causa raíz:**
  1. `passengers_board_without_loss` y el tick de demanda usaban `(expected * jitter).round() as u32`, truncando a `0` las llegadas fraccionarias (`~0.026 pax/s`) en estaciones normales y congelando la ocupación en `1/900`.
  2. `is_blocked_by_headway` acumulaba `delta_sec` indefinidamente a `0 km/h`, disparando retrasos estáticos (`+45 min`).
- **Solución:** acumulador fraccionario `station_demand_acc: Vec<f32>` por estación, límite de velocidad mínima por congestión (`15.0 km/h`) y tope de retraso por headway (`900 s`), `trigger_atocha_collapse()` con impacto real (`puntualidad -14 %`, `satisfacción -10 %`, `coste +4500 €`, `+600` viajeros esperando en Atocha y `+240 s` de retraso en trenes de Atocha) y condición de resultado final en el resumen.

## 7. UI, i18n ES/EN, logros, reinicio y `?debug=1`
- **Causa raíz:** `achievements.ts` mostraba títulos genéricos `#1..#50`; `applyI18n()` dejaba sin traducir franja (`Valley`), subtítulo, tabs y botones de Carrera; «Reiniciar carrera» no pedía confirmación ni reseteaba el reloj a `05:30`; y `Toggle Satélite/Relieve` compartía estado visual con el conmutador de vista.
- **Solución:** 50 logros reales ES/EN con estado desbloqueado/bloqueado, traducción integral en `applyI18n()` y `getTimeBandLabel()`, clase `btn-layer` diferenciada para capas, confirmación + `sim.reset_clock(330)` en «Reiniciar partida», y panel flotante `?debug=1` en tiempo real.

## 8. Fase 1 — Dinámica de trenes (`C8b-21`), tope `900s`, escala `1x` y «Reiniciar partida»
- **Por qué `C8b-21` parecía congelado a `77 km/h` y `125/900`:**
  1. `renderTrainPanel()` en `src/main.ts` solo se ejecutaba al hacer clic sobre el tren y **no se refrescaba en `loop()`** mientras la cámara lo seguía (`followTrainIdx`), dejando el inspector congelado con la velocidad y ocupación del instante del clic.
  2. En `crates/sim-core/src/movement.rs`, cuando `is_blocked_by_headway` devolvía `true`, `step_trains` fijaba `speed_kmh = 15.0` y ejecutaba `continue;` sin avanzar `progress_to_next`, produciendo *deadlocks* entre trenes cercanos.
- **Tope de retraso `900 s` eliminado:** se sustituyó el bloqueo con `continue` por separación graduada (`0.45 < gap < 1.50` marcha a precaución `20–70 km/h` avanzando; `gap <= 0.45` frenado completo a `0 km/h` sin tope artificial `900 s`). Medido en el test `no_train_freezes_over_full_day_1x_and_8x`: `< 200` paradas por señal roja en 4 h y `0` trenes congelados `> 5 min`.
- **Escala `1x` realista:** `Math.max(1, Math.round(dt * 12 * speed))` forzaba `1 s` simulado por fotograma (`60x` real en `1x`). Sustituido por `sim.step_f32(dt * 6.0 * speed)` con acumulador continuo `dwell_frac`.
- **Regresión en «Reiniciar partida»:** `window.confirm()` podía quedar bloqueado/cancelado silenciosamente y `reset_clock()` no reseteaba `reversed`, `stations` ni `total_boarded`. Sustituido por diálogo inline `#career-reset-confirm` y reseteo integral en Rust + JS.
