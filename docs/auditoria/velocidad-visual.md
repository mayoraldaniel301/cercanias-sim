# Auditoría de Velocidad Visual (Tren a 100 km/h)

## 1. Diagnóstico del efecto «trenes que vuelan»
Con el multiplicador anterior (`6 s` simulados por `s` real a `1x`), a `zoom 16` (`0,93 m/px` en Web Mercator a 40,42° N) un tren a `100 km/h` (`27,78 m/s`) recorría **`179 px/s` a `1x`** y **`1.431 px/s` a `8x`**, cruzando la pantalla entera en menos de 1 segundo.

## 2. Solución implementada (`src/real/visual-speed.ts`)
1. Escala base ajustada a **`BASE_SIM_SEC_PER_REAL_SEC = 3.0`** y nuevas velocidades **`0.25x` y `0.5x`** (`0.5x` por defecto).
2. Interpolación continua por fotograma (`sim.step_f32(dt * 3.0 * effectiveSpeed)`).
3. Límite adaptativo en el mapa real de **`<= 150 px/s`** para un tren de referencia a `100 km/h`, reduciendo `effectiveSpeed` al acercar el zoom y mostrando el aviso `#speed-limit-badge` en la barra superior.

## 3. Tabla medida (px/s de un tren a 100 km/h)

| Zoom (`m/px`) | `0.25x` | `0.5x` (def.) | `1x` | `2x` | `4x` | `8x` |
|---|---:|---:|---:|---:|---:|---:|
| **11.0** (`29.79 m/px`) | 0.7 px/s | 1.4 px/s | 2.8 px/s | 5.6 px/s | 11.2 px/s | 22.4 px/s |
| **12.5** (`10.53 m/px`) | 2.0 px/s | 4.0 px/s | 7.9 px/s | 15.8 px/s | 31.7 px/s | 63.3 px/s |
| **14.0** (`3.72 m/px`) | 5.6 px/s | 11.2 px/s | 22.4 px/s | 44.8 px/s | 89.5 px/s | **150.0 px/s** *(cap 6.70x)* |
| **16.0** (`0.93 m/px`) | 22.4 px/s | 44.8 px/s | 89.5 px/s | **150.0 px/s** *(cap 1.68x)* | **150.0 px/s** *(cap 1.68x)* | **150.0 px/s** *(cap 1.68x)* |

- A `zoom 13–15` con la velocidad por defecto (`0.5x`–`1x`), un tren a `100 km/h` se mueve entre **11 y 45 px/s** (orden de decenas de `px/s`), acorde con la percepción real de un tren sobre el mapa y coherente con la escala del convoy articulado.
