# Cercanías Sim — Madrid

Simulador web de gestión de la red de Cercanías Madrid, con motor determinista en **Rust/WASM** e interfaz en **TypeScript + Vite**.

> **Aviso:** Proyecto no oficial; no está vinculado a Renfe ni a Adif. Las marcas pertenecen a sus propietarios.

## Datos reales vs. estimados
- **Datos reales (GTFS):** líneas, estaciones, recorridos y horarios importados desde Renfe Datos Abiertos mediante `scripts/importar-gtfs.mjs` (ver [docs/DATOS.md](docs/DATOS.md)). No se sube el GTFS original al repositorio.
- **Datos estimados/ficticios:** demanda por estación, economía, averías, satisfacción y escenarios son estimaciones del juego.
- **Imágenes:** documentadas con origen, autor y licencia en [docs/IMAGENES.md](docs/IMAGENES.md).

## Desarrollo
```bash
npm install
npm run build:wasm
npm run dev
```
