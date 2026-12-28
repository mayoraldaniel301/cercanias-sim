# Cercanías Sim — Plan de Implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use `executing-plans` or `subagent-driven-development` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Construir **cercanias-sim**, un simulador web de gestión de la red de Cercanías Madrid (datos reales de líneas, estaciones y horarios vía GTFS; economía, incidencias y escenarios estimados/ficticios), con motor determinista en Rust/WASM, interfaz en TypeScript + Vite, bilingüe (ES/EN), PWA offline, accesible (WCAG AA, axe 0, Lighthouse ≥ 90) y publicado en GitHub Pages.

**Architecture:**
- `crates/sim-core`: Motor de simulación determinista con semilla en Rust (`wasm-bindgen`), sin dependencias de DOM. Modela estaciones, líneas, vías, túneles, señales simplificadas, trenes, ocupación de andenes, demanda por franja horaria, incidencias y economía.
- `src/`: Interfaz en TypeScript + Vite (sin framework pesado; Canvas/SVG para el mapa esquemático, Web Components / DOM modular para paneles, i18n ES/EN, tema claro/oscuro, guardado versionado en `localStorage`).
- `public/data/`: JSON simplificado derivado de GTFS (Renfe + Esri) generado por `scripts/importar-gtfs.mjs`, además de catálogos JSON de incidencias, escenarios, flota y logros.
- `public/img/renfe/`: Logo de Cercanías/Renfe y fotografías de series reales (446, 447, 450, 451, 463/464, 465, 470) optimizadas en WebP/SVG con respaldo SVG propio si alguna no tiene licencia verificable.

**Tech Stack:** Rust (`wasm-pack --target web`), TypeScript, Vite, Vitest, Playwright, `@axe-core/playwright`, GitHub Actions + GitHub Pages.

## Global Constraints
- Motor en Rust/WASM determinista con semilla; interfaz en TypeScript.
- Líneas, estaciones, recorridos y horarios reales (GTFS); economía, averías, satisfacción, incidencias y escenarios marcados explícitamente como estimados o ficticios.
- No subir el GTFS original al repositorio; solo el JSON derivado en `public/data/`.
- Contenido narrativo/incidencias/escenarios en JSON separado del código, con validación y tests.
- Guardado en `localStorage` con versión y migración, múltiples partidas y exportar/importar JSON.
- Español e inglés desde el primer día.
- Tema claro y oscuro, contraste WCAG AA, `prefers-reduced-motion`, objetivos táctiles ≥ 44 px, sin desbordes a 360, 390, 768, 1440 y 1920 px.
- Lighthouse ≥ 90, accesibilidad 100, axe con 0 avisos, PWA con funcionamiento sin conexión.
- Aviso visible en README y Ajustes: «Proyecto personal y no oficial, sin vinculación con Renfe, Adif ni Metro de Madrid. Las marcas pertenecen a sus propietarios».
- Cada fase incluye tests Rust, tests TypeScript, E2E Playwright, capturas a 390 y 1440 px (claro/oscuro) en `docs/auditoria/`, actualización de `docs/PENDIENTE.md`, commit, push y verificación en la demo publicada.

---

## Fases del Proyecto

### Fase 0 — Plan, Datos, Imágenes y Esqueleto
- Estructura del repositorio (`crates/sim-core`, `src/`, `scripts/`, `public/`, `tests/e2e/`, `docs/`).
- Configuración de Vite + TypeScript + `wasm-pack` + Vitest + Playwright + GitHub Actions (`deploy.yml` a GitHub Pages).
- Script `scripts/importar-gtfs.mjs` para descargar GTFS de Renfe y Esri, simplificarlo a `public/data/red-madrid.json` y documentar en `docs/DATOS.md`.
- Descarga y optimización de logo y fotos de trenes en `public/img/renfe/`, documentado en `docs/IMAGENES.md`.
- Modelo base en `crates/sim-core` (trenes, vías, señales simplificadas, ocupación de andenes, tiempos de parada, demanda por franja y estación) con tests unitarios en Rust.
- Pantalla mínima funcional, tests TS + E2E, deploy en verde en GitHub Pages.

### Fase 1 — Mapa y Simulación Base
- Mapa esquemático interactivo de la red con colores reales de líneas C-1 a C-10, zoom y paneo (ratón, rueda y gestos táctiles), selección de estaciones.
- Circulación de trenes según horarios reales con velocidad, paradas y ocupación.
- Llegada de pasajeros por franja horaria (punta mañana, valle, punta tarde) y subida a trenes.
- Control de tiempo: pausa, 1x, 2x, 4x, 8x.
- Panel de estación y panel de tren en directo (con serie y foto del tren).

### Fase 2 — Jornada de Despacho
- Catálogo JSON de incidencias (avería de tren/vía/señales, tren averiado en estación, persona en vía, temporal, obras, huelga parcial) con gravedad, duración y opciones.
- Decisiones del jugador: retrasar/cancelar tren, acortar recorrido, desviar por otro túnel, tren de reserva, autobuses sustitutorios, avisos a pasajeros.
- Puntuación del día (puntualidad, viajeros, satisfacción, costes) y resumen de jornada con gráficas, ranking de líneas y tarjeta PNG compartible.

### Fase 3 — Carrera de Gestor
- Presupuesto anual, billetes, subvenciones, personal, energía y mantenimiento.
- Flota: compra, mantenimiento y envejecimiento de series (datos estimados).
- Plantilla: maquinistas, estación y mantenimiento con turnos y descansos.
- Obras e inversiones, evaluación anual (objetivos, bonus, posible despido) y eventos anuales.

### Fase 4 — Escenarios de Proyecto
- Escenarios del debate del eje transversal (Alonso Martínez vs. Sol vs. Nuevos Ministerios) con estimación de impacto y fuentes citadas en `docs/DATOS.md`.
- Escenario de colapso en Atocha, escenario de temporal/gran evento y modo libre sin objetivos.

### Fase 5 — Diseño, Accesibilidad y Pulido
- Diseño de centro de operaciones en PC (mapa grande, panel lateral, barra inferior, atajos de teclado) y móvil (gestos, paneles deslizantes, navegación inferior).
- Pantalla de inicio con identidad, logo, modos y ajustes.
- Modo daltónico (formas además de color), tamaño de texto ajustable, alto contraste, sonidos y vibración háptica opcionales.
- Auditoría completa con `break-ui`, `fix-layout-shift`, `unslop`, `axe` y Lighthouse.

### Fase 6 — Rejugabilidad
- Al menos 50 logros desbloqueables.
- Reto diario con semilla compartible y ranking local.
- Estadísticas y récords por línea y por modo.
- Tarjeta PNG compartible de cada jornada.
