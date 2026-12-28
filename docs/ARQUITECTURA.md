# Arquitectura de `cercanias-sim`

## Motor de simulación (`crates/sim-core`)
- Motor determinista con semilla (`Rng` xorshift64) compilado a WebAssembly (`wasm-pack --target web`).
- Modela estaciones, demanda por franja horaria (`EarlyMorning`, `MorningPeak`, `MiddayValley`, `EveningPeak`, `Night`), trenes con capacidad/ocupación/retraso, decisiones de despacho y `CareerEngine`.

## Módulos de interfaz (`src/`)
- `src/audio/sound.ts`: `SoundEngine` con Web Audio API (efectos `incident`, `arrival`, `click`), silenciado por defecto.
- `src/real/daynight.ts`: ciclo día/noche (`dawn`, `day`, `dusk`, `night`) y paletas asociadas al reloj de simulación.
- `src/real/weather.ts`: `WeatherRenderer` en Canvas (`clear`, `rain`, `fog`, `snow`) respetando `prefers-reduced-motion`.
- `src/real-map.ts`: mapa real con MapLibre GL JS, `pmtiles://` (`madrid.pmtiles` + `madrid-regional.pmtiles`), `vias-madrid.geojson`, `ign-pnoa` (PNOA) y `terrarium-dem` (hillshade).
- `src/map.ts`: plano esquemático octilinear en Canvas con niveles de detalle por zoom, insignias por forma/color y halo en etiquetas.
- `src/main.ts`: orquestación de WASM, bucle 60 fps, pestañas de inspección, incidencias y carrera.

## Datos (`public/data/`)
- `red-madrid.json`: 95 estaciones y 40 rutas derivadas de GTFS Renfe.
- `vias-madrid.geojson`: 40 polilíneas reales extraídas de `shapes.txt`.
- `esquema.json`: plano esquemático con 95 estaciones.
- `madrid.pmtiles` + `madrid-regional.pmtiles`: extractos vectoriales offline de Protomaps.
- `incidencias.json` (40) y `eventos-anuales.json` (30).
