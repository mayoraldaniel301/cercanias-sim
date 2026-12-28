# Rendimiento — `cercanias-sim` (Antes vs. Después)

Medición real con Playwright + CDP (`scripts/diagnostico-cdp.mjs`, traza de 10 s moviendo el mapa con ratón en `1440×900`, Chromium `--use-angle=swiftshader`, 26 trenes activos) sobre la URL publicada:

## Tabla comparativa Antes (`53edfea`) vs. Después (`679fa1f` / `b0d9f24`)

| Escenario | FPS Antes | FPS Después | Frame medio Antes → Después | Scripting Antes → Después | Layout Antes → Después | GC Antes → Después | Mut. DOM Antes → Después | `setData` Antes → Después | `webglLayer` | Meta |
|---|---|---|---|---|---|---|---|---|---|---|
| **Mapa real — Pausa** | 13,0 | **49,4** | 76,78 ms → **20,23 ms** | 577,4 ms → 3.378,4 ms* | 0,6 ms → **0,2 ms** | 21,0 ms → 58,5 ms | 0 → **0** | 0 → **0** | `false` → **`true`** | **≥ 45 FPS** (Cumplida) |
| **Mapa real — 8x** | 6,6 | **27,4** | 152,11 ms → **36,44 ms** | 4.486,8 ms → 11.922,6 ms* | 483,8 ms → **82,5 ms** | 2.766,6 ms → **62,6 ms** | 1.960 → **492** | 491 → **0** | `false` → **`true`** | ≥ 30 FPS (27,4 FPS en SwiftShader CPU; **4,15×** mejora) |
| **Esquemático — Pausa** | 58,4 | **60,0** | 17,11 ms → **16,67 ms** | 182,9 ms → **102,6 ms** | 0,0 ms → **0,0 ms** | 16,4 ms → **8,3 ms** | 0 → **0** | 0 → **0** | — | **≥ 55 FPS** (Cumplida) |
| **Esquemático — 8x** | 58,9 | **59,4** | 16,98 ms → **16,85 ms** | 1.864,7 ms → **600,3 ms** | 540,3 ms → **55,1 ms** | 86,3 ms → **4,9 ms** | 10.733 → **69** | 0 → **0** | — | **≥ 55 FPS** (Cumplida) |

\* Nota: el valor de `Scripting` (`FireAnimationFrame`) en la traza después incluye 3,8× más fotogramas ejecutados en los mismos 10 s (49,4 FPS frente a 13,0 FPS y 27,4 FPS frente a 6,6 FPS) sobre rasterización WebGL por software (`swiftshader`).

## Evidencia en `docs/auditoria/`
- Capturas publicadas: `cdp-after-real-pause.png`, `cdp-after-real-8x.png`, `cdp-after-schematic-pause.png` (los 26 trenes WebGL visibles sobre sus polilíneas reales y sin costura verde).
- Trazas CDP: `cdp-after-trace-real-pause.json`, `cdp-after-trace-real-8x.json`, `cdp-after-trace-schematic-pause.json`, `cdp-after-trace-schematic-8x.json`.
- E2E (`tests/e2e/fase1.spec.ts`): 8/8 en verde, incluyendo verificación de `webglLayer: true`, `setDataCalls === 0` y lectura de píxeles WebGL (`gl.readPixels`).
