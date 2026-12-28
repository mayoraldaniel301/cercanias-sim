# Datos de la Red (GTFS)

## Fuente y Licencia
- **Fuente:** Renfe Datos Abiertos — Horarios Cercanías (GTFS)
- **URL:** https://ssl.renfe.com/ftransit/Fichero_CER_FOMENTO/fomento_transit.zip
- **Fecha de descarga:** 2026-12-28
- **Licencia:** Todos los derechos reservados (Renfe). **No se sube el GTFS original al repositorio**; únicamente se incluye el archivo derivado y simplificado [red-madrid.json](../public/data/red-madrid.json).

## Resumen de Importación
- **Líneas importadas:** 40
- **Estaciones importadas:** 95
- **Viajes (trips) filtrados para Madrid:** 32832
- **Registros de parada (stop_times) filtrados:** 495915

## Qué se simplificó y qué falta
- Se filtraron las rutas del núcleo de Madrid (prefijo `10T`).
- **Decisión de horarios (muestra estratificada por franja):** El GTFS de Madrid contiene 32832 viajes totales (varios días/calendarios). Simular los 32832 viajes simultáneamente en navegador elevaría el coste de serialización WASM↔JS y saturaría el mapa. Por ello se eligió una **muestra estratificada por franja horaria** (hasta 6 salidas en madrugada/noche y 12 en punta mañana, valle y punta tarde por cada ruta) que conserva la frecuencia relativa real entre líneas y franjas.
- Para cada línea se extrajo un recorrido representativo (el viaje con mayor número de paradas).
- Se marcaron los túneles e intercambiadores principales (`Atocha`, `Chamartín`, `Sol`, `Nuevos Ministerios`, `Recoletos`).
- **Datos ficticios / estimados:** la demanda por estación, capacidad de andenes, economía, averías, satisfacción y escenarios son estimaciones del juego y **no** datos oficiales.
