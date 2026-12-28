# Diagnóstico de Rendimiento — `cercanias-sim`

## Causa raíz del lag anterior
1. **Serialización JSON en cada fotograma:** `sim.snapshot_json()` serializaba todas las estaciones y trenes en Rust (`serde_json`) y `JSON.parse()` los deserializaba en JS 60 veces por segundo, generando presión de GC y ~8–14 ms/frame de scripting.
2. **Actualización GeoJSON (`setData`) en MapLibre:** llamar a `setData()` en cada frame obligaba al worker de MapLibre a re-indexar la fuente GeoJSON continuamente.

## Solución arquitectónica implementada
- **Buffer compartido `Float32Array` WASM↔JS:** `Simulation::trains_buffer_ptr()` y `Simulation::trains_buffer_len()` exponen un buffer plano de `8` `f32` por tren (`[lat, lon, heading, speed_kmh, status, occ_pct, line_idx, series_num]`), leído directamente desde `wasm.memory.buffer` sin `JSON.parse` por fotograma.
- **Pausa automática con pestaña oculta (`document.hidden`)** para evitar saltos de `dt` al volver.
