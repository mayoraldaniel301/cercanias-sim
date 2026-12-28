# Revisión Cartográfica y Referentes

## Fallos observados en el estado anterior
1. **Mapa Real:** el worker de MapLibre daba 404 y el Service Worker interceptaba peticiones `Range` de `.pmtiles` devolviendo `200` en lugar de `206`. Tras corregirlo, el mapa base seguía siendo plano, sin trenes visibles en movimiento, sin relieve ni satélite opcional.
2. **Esquemático:** las ramas de `esquema.json` se generaron por proyección directa sin agrupación de ramales en la leyenda (`C4a`, `C4b`, `C8a`, `C8b` sueltos), y las etiquetas necesitaban halo para no perder legibilidad sobre las líneas.
3. **Maquetación:** en anchos intermedios (`360–1616 px`), algunos controles de la barra superior y la leyenda podían provocar desbordamiento horizontal.

## Referentes de diseño adoptados (diseño propio)
1. **Harry Beck (1933) y planos octilineares:** tramos a 0°, 45° y 90° con esquinas redondeadas y jerarquía clara entre intercambiadores y paradas locales.
2. **Mini Metro:** insignias geométricas por línea (accesibles para daltónicos) y pictogramas de tren limpios.
3. **Cities: Skylines / Transport Fever:** panel de operaciones oscuro, líneas de transporte con *casing* (borde de contraste) sobre el mapa real.
4. **Google Maps Dark / Stadia Alidade Smooth Dark:** jerarquía de carreteras, agua azul profunda, parques en verde apagado y extrusión 3D suave en edificios al acercar.
5. **IGN PNOA / Terrarium:** capa opcional de ortofoto satélite y sombreado de relieve (*hillshade*) para la sierra noroeste.
