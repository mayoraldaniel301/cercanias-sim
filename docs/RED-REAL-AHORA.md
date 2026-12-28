# Diseño y Viabilidad: Capa «Red real ahora» (solo lectura)

## 1. Sondeo real de fuentes (2026-12-28)
- **`https://gtfsrt.renfe.com/vehicle_positions.json`**:
  - HTTP `200`, `172.529` bytes, `entity_count: 450`.
  - `header.timestamp`: **`1798480163`** (`2026-12-28T17:49:23Z`).
  - Ejemplo real recibido: `{"id":"VP_C1-23566","vehicle":{"trip":{"tripId":"3061L23566C1"},"position":{"latitude":37.661293,"longitude":-5.5310225},"stopId":"50600","vehicle":{"label":"C1-23566-PLATF.(4)"}}}` (núcleo de **Sevilla**, no Madrid).
  - **CORS:** ausente (`Access-Control-Allow-Origin` no devuelto), por lo que un `fetch()` directo desde `https://mayoraldaniel301.github.io` es bloqueado por el navegador.
  - **Licencia:** CC BY 4.0 (atribución obligatoria a Renfe Data / Renfe Open Data).
- **`https://gtfsrt.renfe.com/trip_updates.json`** (`162.585` bytes) y **`alerts.json`** (`62.165` bytes): HTTP `200`, mismo bloqueo CORS.
- **NAP (`nap.transportes.gob.es`):** requiere registro y cabecera privada `ApiKey`; incompatible con GitHub Pages estático sin exponer la clave. Licencia LDA + términos Renfe.

## 2. Regla crítica de filtrado (Madrid vs. resto de España)
Los feeds de Renfe mezclan todos los núcleos de Cercanías de España y etiquetas como `C1-23573` o `C1-23566` coinciden con nombres de líneas de Madrid. Por ello, `filterMadridVehicles()` en `src/real/live-feed.ts` **solo acepta entidades cuyo `tripId` o `stopId` coincidan con el GTFS estático de Madrid**, nunca por prefijo de línea.

## 3. Arquitectura recomendada (futuro proxy CORS)
- En producción estática actual (`disabledLiveFeedAdapter`), la capa queda solo diseñada y no realiza llamadas CORS fallidas en consola.
- Para activarla en el futuro: desplegar un **Cloudflare Worker** mínimo que reenvíe `GET https://gtfsrt.renfe.com/*.json` añadiendo `Access-Control-Allow-Origin` y `Cache-Control: max-age=15`, manteniendo la partida 100 % separada de esta capa de solo lectura y con degradación limpia (`status: 'unavailable'`) si el feed cae.
