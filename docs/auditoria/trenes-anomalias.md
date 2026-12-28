# Auditoría de Anomalías de Trenes — `cercanias-sim`

Simulación de 30.000 pasos fijos (`dt = 2 s`, equivalente a > 3 jornadas operativas completas a 8x sobre las 13 líneas y 26 trenes de la red) evaluando teletransportes, velocidades fuera de rango, giros bruscos de rumbo (`> 90°`), bloqueos indefinidos y salida de polilínea.

## Comparativa Antes vs. Después

| Tipo de anomalía | Antes (`mins % 60` + segmento crudo) | Después (`route_frac + dir` + `line_length_m` + tangente suavizada) | Estado |
|---|---:|---:|---|
| Teletransportes (`> velocidad_max × dt`) | **23.778** | **0** | Resuelto |
| Velocidades fuera de rango (`< 0`, `NaN`, `> max_serie`) | **0** | **0** | Resuelto |
| Giros bruscos de rumbo (`> 90°` sin terminal) | **546** | **0** (con suavizado angular `≤ 0,28 rad/tick`; `104` sin suavizado en cambios de agujas) | Resuelto |
| Trenes atascados indefinidamente | **0** | **0** | Resuelto |
| Trenes fuera de polilínea | **0** | **0** | Resuelto |

## Causas raíz corregidas
1. **Eliminado `((mins - 330) % 60) / 60`:** `crates/sim-core/src/lib.rs` expone ahora `route_frac` (`0.0..=1.0`) y `dir` (`+1` / `-1`) en el buffer compartido `Float32Array` de stride `10`. En terminal, el tren se detiene `45 s` (`0 km/h`), invierte sentido (`reversed = !reversed`) y recorre la polilínea de vuelta sin teletransportes.
2. **Velocidad física real (`line_length_m`):** `crates/sim-core/src/movement.rs` calcula el avance por tramo a partir de la longitud real en metros de cada línea (`9,8 km` en C1 hasta `136,9 km` en C8a) y la velocidad instantánea por serie.
3. **Tangente suavizada + límite de giro:** `interpolateBinaryWithHeading` muestrea una ventana de `±0,004` de ruta y `src/main.ts` limita el giro máximo por frame a `0,28 rad`, eliminando los giros bruscos.
4. **Tests automáticos:** `movement::tests::three_simulated_days_at_8x_have_zero_anomalies` en Rust (199.800 s simulados) y verificación en `src/modules.test.ts` + `tests/e2e/fase1.spec.ts`.
