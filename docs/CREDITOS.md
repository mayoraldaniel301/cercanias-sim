# Créditos y Licencias de Recursos (cercanias-sim)

> **Aviso:** Proyecto no oficial; no está vinculado a Renfe ni a Adif.

## Modelos 3D revisados

### Renfe Cercanías Serie 447 (Sketchfab) — **NO USADO**
- **Autor:** Suro.3D
- **URL:** https://sketchfab.com/3d-models/renfe-cercanias-serie-447-eb957ee26eba4d2d9112625cf2184896
- **Estado verificado (API v3 de Sketchfab, 2026-12-28):**
  - `isDownloadable`: `false` (descarga deshabilitada)
  - `license`: `null` (sin licencia Creative Commons CC0/CC-BY; derechos reservados / licencia estándar de visualización)
- **Decisión:** No se descarga ni se integra en el proyecto. Para la Serie 447 (así como para Civia 463/464/465, 446, 450/451 y 453) se utilizan **sprites propios** generados proceduralmente en `src/render/trainLayer.ts` con la paleta centralizada `src/render/train-palette.ts`.

## Datos y Cartografía
- **GTFS / Horarios:** Datos abiertos de Renfe (ver `docs/DATOS.md`).
- **Vías y estaciones:** OpenStreetMap contributors (`railway=rail`), con respaldo documentado de `shapes.txt` (ver `docs/auditoria/tramos-sin-geometria.md`).
- **Ortofoto satélite:** PNOA © Instituto Geográfico Nacional (IGN).
- **Mapa base vectorial:** © OpenStreetMap contributors · Protomaps.
