# Fuente de Geometría por Tramo (`osm` / `gtfs_shape` / `estimated`)

- **Tramos reales `osm` (`railway=rail`):** 174 tramos entre estaciones consecutivas.
- **Tramos de respaldo `gtfs_shape` (`shapes.txt`):** 2 tramos.
- **Tramos mínimos `estimated` (sin OSM ni shape cercano):** 1 tramos.

| Línea | Origen | Destino | Fuente (`source`) | `tunnel` |
|---|---|---|---|---|
| C5 | Maestra Justa Freire-Polidep. Aluche | Aluche | `estimated` | `false` |
| C9 | Cercedilla | Puerto de Navacerrada | `gtfs_shape` | `false` |
| C9 | Puerto de Navacerrada | Los Cotos | `gtfs_shape` | `false` |