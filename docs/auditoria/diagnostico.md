# Diagnóstico de Causa Raíz — Fase 1 (Movimiento, Curvas, Túneles y Geometría)

## 1. Caso concreto: tren C4a-11 (Serie 450, 6 coches, 159,4 m)
- **Síntoma:** Al seguir `C4a-11` en vista satélite a zoom alto, los coches se veían separados sobre una línea discontinua que atravesaba edificios.
- **Causa raíz verificada:**
  1. Los tramos subterráneos reales de `C4a` en OSM (`tunnel=yes`: túnel Chamartín–Sol–Atocha de 38 vértices, Alcobendas–S.S. Reyes de 10 vértices, Villaverde–Getafe de 20 vértices y Getafe Centro de 6 vértices) se renderizaban con `line-dasharray` sin banda de túnel ni iconos de boca de túnel, por lo que una línea discontinua bajo manzanas urbanas parecía un error de trazado sobre tejados.
  2. Antes de la actualización de sprites (`628fee0`), los coches eran barras estrechas con separación visible y sin atenuación ni indicador `"En túnel"` en el panel.
- **Corrección aplicada:**
  - Banda de túnel semitransparente (`cercanias-tunnels-casing`) bajo etiquetas + iconos de bocas de túnel (`cercanias-tunnel-portals-layer`).
  - Atenuación de trenes en túnel al `35 %` de opacidad con transición gradual de `25 m` en cada boca y distintivo `"En túnel"` / `"In tunnel"` en el panel.
  - Telemetría `?debug=1` para el tren seguido/seleccionado: `lon/lat` de cabeza, tipo de tramo (`osm` / `tunnel` / `gtfs_shape` / `estimated`), `px/m` y límite de curva `Vcurva`.

## 2. Parametrización métrica real y límite en curvas
- **Causa raíz:** `step_trains_dt` en `crates/sim-core/src/movement.rs` dividía `line_length_m / n_segs` en lugar de usar la distancia real en metros entre cada par de estaciones consecutivas, y la tangente de muestreo no aplicaba límite lateral de aceleración en curvas.
- **Corrección aplicada:**
  - `segment_distance_meters` en `movement.rs` calcula cada tramo inter-estación con proyección métrica centrada en Madrid (`cos 40.4°`).
  - `precomputePolyline` en `src/real/trains.ts` precalcula el radio de curvatura `R` en metros y limita `v_max = sqrt(0.65 * R)` km/h con frenado anticipado (`0.70 m/s²`), además de tangente suavizada (`±10 m`) y centrado de convoy en andén.

## 3. Desvío > 40 m en punto de control PNOA (`CP-15 El Pozo`)
- **Causa raíz:** `CP-15 El Pozo` (`-3.656095, 40.376166`) daba `44.8 m` respecto a `C2` porque `vias-madrid.geojson` y `vias-madrid-render.geojson` tenían una cuerda recta de `720 m` fruto de la simplificación Douglas-Peucker entre `-3.660375,40.377107` y `-3.651881,40.376054`, omitiendo la curvatura real de `way 22892272` en OSM.
- **Corrección aplicada:** Se insertaron los vértices reales de `way 22892272` (Overpass API) en `C2` y `C7` **sin modificar** `public/data/pnoa-control-points.json` (`git diff` vacío). Desvío en `CP-15` reducido de `44.8 m` a `9.4 m`; máximo global en los 18 puntos de control: `31.9 m` (`CP-12 Príncipe Pío`).
