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
- Se filtraron las rutas del núcleo de Madrid (prefijo `10T` o líneas `C-1` a `C-10`).
- Para cada línea se extrajo un recorrido representativo (el viaje con mayor número de paradas) y una muestra de hasta 40 salidas reales para inicializar la simulación base sin inflar el tamaño del bundle.
- Se marcaron los túneles e intercambiadores principales (`Atocha`, `Chamartín`, `Sol`, `Nuevos Ministerios`, `Recoletos`).
- **Datos ficticios / estimados:** la demanda por estación, capacidad de andenes, economía, averías, satisfacción y escenarios son estimaciones del juego y **no** datos oficiales.
