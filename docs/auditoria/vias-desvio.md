# Auditoría de Desvío: Vías Reales vs. Puntos de Control PNOA

- **Fuente PNOA:** WMTS PNOA Máxima Actualidad (IGN España, `EPSG:3857`).
- **Puntos de control versionados:** `public/data/pnoa-control-points.json` (18 puntos en cabeceras de andén, ejes de túnel y bifurcaciones).
- **Diagnóstico sistemático vs. zonal:** No hay desfase de proyección ni `tileSize` ni medio píxel (las componentes `dx, dy` antes de reconstruir variaban en signo y magnitud por zona: `-104 m` en Recoletos, `+197 m` en Delicias, `+218 m` en Vallecas, `+1573 m` en Majadahonda, `-968 m` en Villalba). El origen era el trazado antiguo en cuerdas rectas entre estaciones.
- **Método de reconstrucción:** Grafo real `railway=rail` de OSM (`.tmp/osm-rails.json`, descargable vía Overpass API con `scripts/build-real-tracks.mjs`) + camino mínimo de Dijkstra entre estaciones consecutivas y simplificación fina Douglas-Peucker (`0.00003°` ≈ 3 m), separando tramos `tunnel=yes`.

| ID | Zona | Tipo | Línea | Antes (m) | Después (m) |
|---|---|---|---|---:|---:|
| CP-01 | Chamartín | Cabecera norte andenes Cercanías | C1 | 23 | 23 |
| CP-02 | Chamartín | Centro andenes vía 5-8 (C4) | C4 | 0 | 0 |
| CP-03 | Nuevos Ministerios | Eje túnel bajo Castellana | C2 | 12 | 12 |
| CP-04 | Recoletos | Eje túnel Paseo de Recoletos | C2 | 4 | 4 |
| CP-05 | Sol | Caverna Cercanías túnel Sol | C3 | 6 | 6 |
| CP-06 | Atocha | Haz central vías Cercanías | C4 | 3 | 3 |
| CP-07 | Atocha | Salida sur haz túnel C5 | C5 | 25 | 25 |
| CP-08 | Méndez Álvaro | Andén nivel inferior C5 | C5 | 0 | 0 |
| CP-09 | Méndez Álvaro | Vía paso superior Pasillo Verde | C10 | 14 | 14 |
| CP-10 | Delicias | Trinchera ferroviaria Pasillo Verde | C10 | 16 | 16 |
| CP-11 | Pirámides | Estación Paseo Imperial | C10 | 21 | 21 |
| CP-12 | Príncipe Pío | Cabecera andenes Cercanías | C10 | 33 | 33 |
| CP-13 | Embajadores | Eje túnel C5 bajo Glorieta | C5 | 10 | 10 |
| CP-14 | Vallecas | Trinchera Sierra de Guadalupe | C2 | 1 | 1 |
| CP-15 | El Pozo | Andén paralelo Av. Entrevías | C2 | 45 | 45 |
| CP-16 | Majadahonda | Eje vías estación C10/C7 | C10 | 6 | 6 |
| CP-17 | Las Rozas | Bifurcación C10 / C8 | C10 | 2 | 2 |
| CP-18 | Villalba | Cabecera andenes C8/C10 | C8a | 21 | 21 |

- **Tramos sin conexión en grafo OSM:** 3 (C5: Maestra Justa Freire-Polidep. Aluche -> Aluche; C9: Cercedilla -> Puerto de Navacerrada; C9: Puerto de Navacerrada -> Los Cotos)
- **Máximo desvío después:** **45 m** (media **13 m**).