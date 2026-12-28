# Plan de Fases — `cercanias-sim`

- **Fases 0–3 (Completadas hasta `00f30f7`):** Esqueleto Rust/WASM, GTFS Renfe + `vias-madrid.geojson`, `madrid.pmtiles` + `madrid-regional.pmtiles`, Esquemático + Mapa Real, Jornada de Despacho (40 incidencias), Carrera de Gestor (30 eventos anuales, calibración 500×10), módulos `sound`, `daynight`, `weather`, `trains`, `camera`.
- **Fase 4 — Escenarios de Proyecto:**
  - Debate público del eje transversal (Alonso Martínez vs. Sol vs. Nuevos Ministerios) con estimaciones de impacto en demanda y descongestión (marcadas como estimaciones del juego).
  - Colapso en Atocha, Temporal de invierno y Modo libre sin objetivos.
- **Fase 5 — Diseño, Accesibilidad y Créditos:**
  - Modo daltónico, alto contraste, tamaño de texto ajustable, pantalla de Ajustes/Créditos con todas las licencias y aviso legal.
- **Fase 6 — Rejugabilidad:**
  - 50 logros desbloqueables en `public/data/logros.json`, reto diario con semilla compartible y récords locales en `localStorage`.
