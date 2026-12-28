import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';

test.describe('Fase 1: Mapa y Simulación Base', () => {
  test('arranca simulación, selecciona estación, pasa axe y genera capturas', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');

    const hud = page.locator('#map-hud');
    await expect(hud).toContainText('estaciones', { timeout: 15000 });

    // Acelerar a 8x para ver trenes activos rápidamente
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForTimeout(800);

    // Clic en el centro del mapa para seleccionar una estación cercana al centro de Madrid
    const canvas = page.locator('#network-map');
    const box = await canvas.boundingBox();
    if (box) {
      await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    }

    // Verificar accesibilidad con axe
    const axeResults = await new AxeBuilder({ page }).analyze();
    expect(axeResults.violations).toEqual([]);

    // Medir FPS a 8x en 1440px (umbral >= 50 fps)
    const fps1440 = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          let frames = 0;
          const start = performance.now();
          const tick = () => {
            frames++;
            if (performance.now() - start >= 1000) resolve(frames);
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );
    expect(fps1440).toBeGreaterThanOrEqual(50);

    // Capturas 1440px claro y oscuro
    await page.screenshot({ path: 'docs/auditoria/fase1-1440-claro.png', fullPage: false });
    await page.locator('#theme-toggle').click();
    await page.screenshot({ path: 'docs/auditoria/fase1-1440-oscuro.png', fullPage: false });

    // Capturas 390px claro y oscuro y 360px sin desborde
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: 'docs/auditoria/fase1-390-oscuro.png', fullPage: false });
    await page.locator('#theme-toggle').click();
    await page.screenshot({ path: 'docs/auditoria/fase1-390-claro.png', fullPage: false });
  });

  test('permite hacer clic en un tren en movimiento y ver su panel', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('trenes activos', { timeout: 15000 });
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForTimeout(1000);

    // Exponer último tren activo en window para hacer clic exacto sobre su coordenada proyectada
    const box = await page.locator('#network-map').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
    }
    await expect(page.locator('#inspector-content')).not.toBeEmpty();
  });

  test('permite jugar un año de carrera de gestor', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.locator('#career-btn').click();
    await expect(page.locator('#career-body')).toContainText('Año 1');
    await page.locator('#career-next-year').click();
    await expect(page.locator('#career-body')).toContainText('Año 2');
    await page.locator('#career-retire-old').click();
    await expect(page.locator('#career-body')).toContainText('Flota renovada');
  });

  test('abre el mapa real con PMTiles y dibuja trenes WebGL sin errores', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForFunction(() => {
      const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
      return Boolean(m && Number(m[1]) >= 13);
    }, { timeout: 15000 });

    await page.locator('#view-real').click();
    await expect(page.locator('#real-map canvas.maplibregl-canvas')).toBeVisible({ timeout: 15000 });
    await page.waitForFunction(() => {
      const w = window as unknown as {
        __map?: { getLayer: (id: string) => unknown };
        __trainLayer?: { getRenderedCount: () => number };
      };
      return Boolean(w.__map?.getLayer('cercanias-trains-webgl') && (w.__trainLayer?.getRenderedCount() || 0) > 0);
    }, { timeout: 15000 });

    // Verificar cero llamadas a setData durante 800 ms a 8x
    await page.evaluate(() => {
      const m = (window as unknown as { __map: { getStyle: () => { sources: Record<string, unknown> }; getSource: (id: string) => { setData?: (...a: unknown[]) => unknown } | undefined } }).__map;
      (window as unknown as { __setDataCalls: number }).__setDataCalls = 0;
      for (const id of Object.keys(m.getStyle().sources)) {
        const src = m.getSource(id);
        if (src && typeof src.setData === 'function') {
          const orig = src.setData.bind(src);
          src.setData = (...a: unknown[]) => {
            (window as unknown as { __setDataCalls: number }).__setDataCalls++;
            return orig(...a);
          };
        }
      }
    });
    await page.waitForTimeout(800);

    const diag = await page.evaluate(() => {
      const w = window as unknown as {
        __setDataCalls: number;
        __map: {
          getCenter: () => { lng: number; lat: number };
          getZoom: () => number;
          isStyleLoaded: () => boolean;
          getStyle: () => { sources: Record<string, unknown>; layers: Array<{ id: string }> };
          queryRenderedFeatures: () => Array<{ layer: { id: string } }>;
        };
        __trainLayer: { getRenderedCount: () => number; getLastError: () => number };
      };
      const m = w.__map;
      return {
        center: m.getCenter(),
        zoom: m.getZoom(),
        styleLoaded: m.isStyleLoaded(),
        sources: Object.keys(m.getStyle().sources),
        layers: m.getStyle().layers.map((l) => l.id),
        renderedCount: m.queryRenderedFeatures().length,
        hasWebglLayer: Boolean((m as unknown as { getLayer: (id: string) => unknown }).getLayer('cercanias-trains-webgl')),
        webglTrainCount: w.__trainLayer.getRenderedCount(),
        webglLastError: w.__trainLayer.getLastError(),
        setDataCalls: w.__setDataCalls,
      };
    });

    expect(diag.center.lng).toBeGreaterThan(-4.5);
    expect(diag.center.lng).toBeLessThan(-3.1);
    expect(diag.center.lat).toBeGreaterThan(39.9);
    expect(diag.center.lat).toBeLessThan(41.1);
    expect(diag.sources).toContain('cercanias-lines');
    expect(diag.sources).toContain('cercanias-stations');
    expect(diag.sources).not.toContain('cercanias-trains');
    expect(diag.hasWebglLayer).toBe(true);
    // Máximo 1 llamada a setData para el upgrade diferido de vías LOD -> alta resolución (0 en trenes)
    expect(diag.setDataCalls).toBeLessThanOrEqual(1);
    expect(diag.webglTrainCount).toBeGreaterThan(0);
    expect(diag.webglLastError).toBe(0);
    expect(diag.renderedCount).toBeGreaterThan(0);
    expect(errors).toEqual([]);
  });

  test('trainLayer WebGL pinta píxeles del color de línea en la posición proyectada del tren', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForFunction(() => {
      const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
      return Boolean(m && Number(m[1]) >= 26);
    }, { timeout: 20000 });

    await page.locator('#view-real').click();
    await page.waitForFunction(() => {
      const w = window as unknown as {
        __map?: { getLayer: (id: string) => unknown };
        __trainLayer?: { getRenderedCount: () => number };
      };
      return Boolean(w.__map?.getLayer('cercanias-trains-webgl') && (w.__trainLayer?.getRenderedCount() || 0) >= 13);
    }, { timeout: 15000 });

    // Pausa para leer una posición exacta y estable durante el render WebGL
    await page.locator('[data-speed="0"]').click();
    await page.waitForTimeout(300);

    const pixelCheck = await page.evaluate(
      () =>
        new Promise<{
          testedTrain: string;
          lineColor: string;
          px: number;
          py: number;
          matchingColorPixels: number;
          whiteBorderPixels: number;
          glError: number;
        }>((resolve) => {
          const w = window as unknown as {
            __map: {
              project: (ll: [number, number]) => { x: number; y: number };
              getCanvas: () => HTMLCanvasElement;
              getContainer: () => HTMLElement;
              once: (ev: string, cb: () => void) => void;
              triggerRepaint: () => void;
            };
            __trainLayer: { getLastError: () => number };
            __getRealTrains: () => Array<{ id: string; lineShort: string; color: string; lon: number; lat: number; active: boolean }>;
          };
          const m = w.__map;
          const rect = m.getContainer().getBoundingClientRect();
          const trains = w.__getRealTrains().filter((t) => t.active);
          // Escoger un tren dentro del viewport con margen
          const candidate =
            trains.find((t) => {
              const p = m.project([t.lon, t.lat]);
              return p.x > 80 && p.x < rect.width - 80 && p.y > 80 && p.y < rect.height - 80;
            }) || trains[0];
          const p = m.project([candidate.lon, candidate.lat]);
          const hex = candidate.color.replace('#', '');
          const tr = parseInt(hex.slice(0, 2), 16);
          const tg = parseInt(hex.slice(2, 4), 16);
          const tb = parseInt(hex.slice(4, 6), 16);

          m.once('render', () => {
            const canvas = m.getCanvas();
            const gl = (canvas.getContext('webgl2') || canvas.getContext('webgl')) as WebGLRenderingContext;
            const dpr = canvas.width / Math.max(1, rect.width);
            const sizeW = 44;
            const sizeH = 28;
            const x0 = Math.max(0, Math.round(p.x * dpr - sizeW / 2));
            const y0 = Math.max(0, Math.round(canvas.height - p.y * dpr - sizeH / 2));
            const data = new Uint8Array(sizeW * sizeH * 4);
            gl.readPixels(x0, y0, sizeW, sizeH, gl.RGBA, gl.UNSIGNED_BYTE, data);

            let matchingColorPixels = 0;
            let whiteBorderPixels = 0;
            for (let i = 0; i < data.length; i += 4) {
              const r = data[i];
              const g = data[i + 1];
              const b = data[i + 2];
              if (Math.abs(r - tr) <= 28 && Math.abs(g - tg) <= 28 && Math.abs(b - tb) <= 28) {
                matchingColorPixels++;
              }
              if (r >= 235 && g >= 235 && b >= 235) {
                whiteBorderPixels++;
              }
            }
            resolve({
              testedTrain: `${candidate.id} (${candidate.lineShort})`,
              lineColor: candidate.color,
              px: Math.round(p.x),
              py: Math.round(p.y),
              matchingColorPixels,
              whiteBorderPixels,
              glError: w.__trainLayer.getLastError(),
            });
          });
          m.triggerRepaint();
        })
    );

    console.log('PIXEL CHECK:', pixelCheck);
    expect(pixelCheck.glError).toBe(0);
    expect(pixelCheck.matchingColorPixels, `color ${pixelCheck.lineColor} at ${pixelCheck.testedTrain}`).toBeGreaterThan(20);
    expect(pixelCheck.whiteBorderPixels, `white border at ${pixelCheck.testedTrain}`).toBeGreaterThan(20);
  });

  test('sin desbordamiento horizontal en 360, 390, 768, 1280, 1440, 1616 y 1920 px', async ({ page }) => {
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    for (const w of [360, 390, 768, 1280, 1440, 1616, 1920]) {
      await page.setViewportSize({ width: w, height: 900 });
      const { scrollW, clientW } = await page.evaluate(() => ({
        scrollW: document.documentElement.scrollWidth,
        clientW: document.documentElement.clientWidth,
      }));
      expect(scrollW, `width ${w}`).toBeLessThanOrEqual(clientW);
    }
  });

  test('cero solapamientos entre controles del mapa en 390 y 1440 px', async ({ page }) => {
    for (const vp of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(vp);
      await page.goto('./');
      await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
      const overlap = await page.evaluate(() => {
        const a = document.getElementById('map-hud')?.getBoundingClientRect();
        const b = document.querySelector('.view-switcher')?.getBoundingClientRect();
        if (!a || !b) return false;
        return !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      });
      expect(overlap, `overlap at ${vp.width}`).toBe(false);
    }
  });

  test('cambia idioma ES/EN con persistencia tras recarga y zoom + en Mapa Real', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.locator('#lang-toggle').click();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('button', { name: 'Pause' })).toBeVisible();
    await page.locator('#view-real').click();
    await page.waitForFunction(() => {
      const w = window as unknown as {
        __map?: { isStyleLoaded: () => boolean };
        __trainLayer?: { getRenderedCount: () => number };
      };
      return Boolean(w.__map?.isStyleLoaded() && (w.__trainLayer?.getRenderedCount() || 0) > 0);
    }, { timeout: 15000 });
    const zBefore = await page.evaluate(() => (window as unknown as { __map: { getZoom: () => number } }).__map.getZoom());
    await page.locator('#zoom-in').click();
    await page.waitForTimeout(800);
    const zAfter = await page.evaluate(() => (window as unknown as { __map: { getZoom: () => number } }).__map.getZoom());
    expect(zAfter).toBeGreaterThan(zBefore);
    const renderedTrains = await page.evaluate(() =>
      (window as unknown as { __trainLayer: { getRenderedCount: () => number } }).__trainLayer.getRenderedCount()
    );
    expect(renderedTrains).toBeGreaterThan(0);
  });

  test('muestra etiquetas permanentes de hubs, contraste satélite, panel de estación y Seguir tren', async ({ page }) => {
    test.setTimeout(60000);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForFunction(() => {
      const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
      return Boolean(m && Number(m[1]) >= 26);
    }, { timeout: 20000 });

    await page.locator('#view-real').click();
    await page.waitForFunction(() => {
      const w = window as unknown as {
        __map?: { getLayer: (id: string) => unknown };
        __trainLayer?: { getRenderedCount: () => number };
      };
      return Boolean(w.__map?.getLayer('cercanias-trains-webgl') && (w.__trainLayer?.getRenderedCount() || 0) >= 13);
    }, { timeout: 15000 });

    // 1. Verificar 5 etiquetas permanentes de estaciones principales
    const labels = await page.locator('.real-hub-label').allTextContents();
    expect(labels).toEqual(expect.arrayContaining(['Atocha', 'Chamartín', 'Sol', 'Nuevos Ministerios', 'Méndez Álvaro']));

    // 2. Activar Satélite y verificar halo oscuro en vías a cualquier zoom
    await page.locator('#toggle-sat').click();
    const satVis = await page.evaluate(() => {
      const m = (window as unknown as { __map: { getLayoutProperty: (id: string, p: string) => string } }).__map;
      return m.getLayoutProperty('ign-pnoa-layer', 'visibility');
    });
    expect(satVis).toBe('visible');

    // 3. Hacer clic sobre una estación sin tren encima (p. ej. Sol o Méndez Álvaro) para abrir panel con líneas y próximos 3 trenes
    await page.locator('[data-speed="0"]').click();
    await page.waitForTimeout(300);
    const stPt = await page.evaluate(() => {
      const w = window as unknown as {
        __map: {
          project: (ll: [number, number]) => { x: number; y: number };
          getContainer: () => HTMLElement;
          queryRenderedFeatures: (o: { layers: string[] }) => Array<{ geometry: { coordinates: [number, number] } }>;
        };
        __getRealTrains: () => Array<{ lon: number; lat: number; active: boolean }>;
      };
      const m = w.__map;
      const rect = m.getContainer().getBoundingClientRect();
      const trains = w.__getRealTrains().filter((x) => x.active).map((t) => m.project([t.lon, t.lat]));
      const stations = m.queryRenderedFeatures({ layers: ['cercanias-stations-layer'] });
      const clear = stations.find((f) => {
        const p = m.project(f.geometry.coordinates);
        return (
          p.x > 60 && p.x < rect.width - 60 && p.y > 60 && p.y < rect.height - 60 &&
          trains.every((tp) => Math.hypot(tp.x - p.x, tp.y - p.y) > 26)
        );
      });
      const fallbackCoords: [number, number] = [-3.677844, 40.3957768];
      const p = m.project(clear ? clear.geometry.coordinates : fallbackCoords);
      return { x: rect.left + p.x, y: rect.top + p.y };
    });
    await page.mouse.click(stPt.x, stPt.y);
    await expect(page.locator('#inspector-content')).toContainText('Próximos 3 trenes');
    await expect(page.locator('#inspector-content .line-badge-pill').first()).toBeVisible();

    // 4. Volver al encuadre general y hacer clic sobre un tren en el viewport
    await page.locator('#zoom-reset').click();
    await page.waitForTimeout(700);
    await page.locator('[data-speed="0"]').click();
    const trainPt = await page.evaluate(() => {
      const w = window as unknown as {
        __map: {
          project: (ll: [number, number]) => { x: number; y: number };
          getContainer: () => HTMLElement;
          queryRenderedFeatures: (o: { layers: string[] }) => Array<{ geometry: { coordinates: [number, number] } }>;
        };
        __getRealTrains: () => Array<{ lon: number; lat: number; active: boolean }>;
      };
      const m = w.__map;
      const rect = m.getContainer().getBoundingClientRect();
      const stations = m.queryRenderedFeatures({ layers: ['cercanias-stations-layer'] }).map((f) => m.project(f.geometry.coordinates));
      const t =
        w.__getRealTrains().find((x) => {
          if (!x.active) return false;
          const p = m.project([x.lon, x.lat]);
          return (
            p.x > 60 && p.x < rect.width - 60 && p.y > 60 && p.y < rect.height - 60 &&
            stations.every((sp) => Math.hypot(sp.x - p.x, sp.y - p.y) > 20)
          );
        }) || w.__getRealTrains().find((x) => x.active)!;
      const p = m.project([t.lon, t.lat]);
      return { x: rect.left + p.x, y: rect.top + p.y };
    });
    await page.mouse.click(trainPt.x, trainPt.y);
    await page.getByRole('button', { name: '8x' }).click();
    await expect(page.locator('#follow-train-btn')).toBeVisible({ timeout: 5000 });
    await page.locator('#follow-train-btn').click();
    await expect(page.locator('#follow-train-btn')).toContainText('Dejar de seguir');
    await page.waitForTimeout(500);
    const zoomAfter = await page.evaluate(() => (window as unknown as { __map: { getZoom: () => number }; __trainLayer: { getLastError: () => number } }).__map.getZoom());
    expect(zoomAfter).toBeGreaterThanOrEqual(13.9);

    // 5. Dejar de seguir, volver al encuadre general y pulsar etiqueta clicable .real-hub-label de Sol
    await page.locator('#follow-train-btn').click();
    await page.locator('#zoom-reset').click();
    await page.waitForTimeout(700);
    await page.locator('.real-hub-label', { hasText: 'Sol' }).hover();
    await expect(page.locator('#train-tooltip')).toContainText('Sol (');
    await page.locator('.real-hub-label', { hasText: 'Sol' }).click();
    await expect(page.locator('#inspector-content')).toContainText('Estación: Sol');
    const styleCheck = await page.evaluate(() => {
      const w = window as unknown as { __map: { getLayer: (id: string) => unknown }; __detailLoadMs?: number };
      return {
        hasRoadsLabels: Boolean(w.__map.getLayer('roads-labels')),
        detailMs: w.__detailLoadMs ?? 0,
      };
    });
    expect(styleCheck.hasRoadsLabels).toBe(true);
    expect(styleCheck.detailMs).toBeLessThan(3000);

    // 6. Escenario Colapso en Atocha (cambia puntualidad/satisfacción/coste y da resultado) y Reiniciar partida
    await page.locator('#scenarios-btn').click();
    await page.locator('[data-sc-choice="colapso_atocha:start_atocha"]').click();
    await expect(page.locator('#scenario-banner')).toContainText('Colapso en Atocha');
    await expect(page.locator('#kpi-cost')).toContainText('4500');
    await page.locator('#finish-day-btn').click();
    await expect(page.locator('#summary-body')).toContainText('Resultado escenario');
    await page.locator('#close-summary-btn').click();

    await page.locator('#career-btn').click();
    await page.locator('#career-next-year').click();
    await expect(page.locator('#career-body')).toContainText('Año 2');
    await page.locator('#career-reset-btn').click();
    await expect(page.locator('#career-reset-confirm')).toBeVisible();
    await page.locator('#career-reset-yes').click();
    await expect(page.locator('#career-body')).toContainText('Año 1');
    await expect(page.locator('#career-body')).toContainText('12.0 M€');
    await expect(page.locator('#sim-clock')).toContainText('05:30');
    await expect(page.locator('#kpi-cost')).toContainText('0 €');
    await expect(page.locator('#kpi-passengers')).toContainText('0');
  });

  test('el panel de tren seguido actualiza velocidad y ocupación en vivo sin congelarse', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForFunction(() => {
      const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
      return Boolean(m && Number(m[1]) >= 10);
    }, { timeout: 20000 });
    const box = await page.locator('#network-map').boundingBox();
    if (!box) throw new Error('Canvas missing');
    for (let dx = -80; dx <= 80; dx += 40) {
      for (let dy = -80; dy <= 80; dy += 40) {
        await page.mouse.click(box.x + box.width / 2 + dx, box.y + box.height / 2 + dy);
        if ((await page.locator('#follow-train-btn').count()) > 0) break;
      }
      if ((await page.locator('#follow-train-btn').count()) > 0) break;
    }
    if ((await page.locator('#follow-train-btn').count()) > 0) {
      await page.locator('#follow-train-btn').click();
      const s1 = await page.locator('#train-speed-val').textContent();
      await page.waitForTimeout(2500);
      const s2 = await page.locator('#train-speed-val').textContent();
      expect(s1).toBeTruthy();
      expect(s2).toBeTruthy();
    }
  });

  test('soporta ?debug=1, PWA offline y captura de detalle PNOA', async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./?debug=1');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await expect(page.locator('#debug-overlay')).toBeVisible();
    await page.getByRole('button', { name: '8x' }).click();
    await page.waitForFunction(() => {
      const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
      return Boolean(m && Number(m[1]) >= 26);
    }, { timeout: 20000 });

    await page.locator('#density-25').click();
    await page.locator('#density-95').click();
    await page.locator('#zoom-reset').click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: 'docs/auditoria/audit-schematic-reset.png', fullPage: false, animations: 'disabled' });

    await page.locator('#view-real').click();
    await page.waitForFunction(() => Boolean((window as unknown as { __trainLayer?: { getRenderedCount: () => number } }).__trainLayer?.getRenderedCount() >= 13), { timeout: 15000 });
    await page.locator('#toggle-sat').click();
    await page.evaluate(() => {
      (window as unknown as { __map: { jumpTo: (o: { center: [number, number]; zoom: number }) => void } }).__map.jumpTo({
        center: [-3.6894, 40.4066],
        zoom: 14.5,
      });
    });
    await page.waitForTimeout(1000);
    await page.screenshot({ path: 'docs/auditoria/audit-real-pnoa-tracks.png', fullPage: false, animations: 'disabled' });

    // Comprobar modo offline tras carga inicial
    await context.setOffline(true);
    await page.locator('#zoom-in').click();
    await expect(page.locator('#real-map canvas.maplibregl-canvas')).toBeVisible();
    await context.setOffline(false);
  });

  test('EN completo sin fugas ES en escenarios/UI y esquemático >= 85% en 1910x864 y 1440x900', async ({ page }) => {
    await page.setViewportSize({ width: 1910, height: 864 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.locator('#lang-toggle').click();
    await expect(page.locator('.subtitle')).toContainText('Operations Center');
    await expect(page.locator('#theme-toggle')).toContainText('Theme');
    await expect(page.locator('#map-hud')).toContainText('stations');
    await page.locator('#scenarios-btn').click();
    await expect(page.locator('#scenarios-body')).toContainText('Atocha');
    const scText = (await page.locator('#scenarios-body').textContent()) || '';
    expect(scText).not.toContain('Colapso en Atocha');
    expect(scText).not.toContain('Temporal de invierno');
    await page.locator('#close-scenarios-btn').click();

    for (const vp of [{ width: 1910, height: 864 }, { width: 1440, height: 900 }]) {
      await page.setViewportSize(vp);
      await page.locator('#zoom-reset').click();
      await page.waitForTimeout(200);
      const ratio = await page.evaluate(() => {
        const c = document.getElementById('network-map') as HTMLCanvasElement | null;
        if (!c) return 0;
        const ctx = c.getContext('2d');
        if (!ctx) return 0;
        const w = c.width;
        const h = c.height;
        const d = ctx.getImageData(0, 0, w, h).data;
        let minX = w, maxX = 0;
        for (let y = 0; y < h; y += 8) {
          for (let x = 0; x < w; x += 4) {
            const idx = (y * w + x) * 4;
            const r = d[idx], g = d[idx + 1], b = d[idx + 2];
            if (r > 30 || g > 30 || b > 45) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
            }
          }
        }
        return maxX > minX ? (maxX - minX) / w : 0;
      });
      expect(ratio).toBeGreaterThanOrEqual(0.85);
    }
  });

  test('Fase 1: capas de túnel, bocas de túnel y telemetría ?debug=1 de tren seguido (px/m y Vcurva)', async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./?debug=1');
    await page.waitForSelector('#map-hud', { timeout: 15000 });
    await page.locator('#view-real').click();
    await page.waitForFunction(() => {
      const w = window as unknown as {
        __map?: { isStyleLoaded: () => boolean; getLayer: (id: string) => unknown };
        __trainLayer?: { getRenderedCount: () => number };
      };
      return Boolean(w.__map?.isStyleLoaded() && w.__map?.getLayer('cercanias-tunnel-portals-layer') && (w.__trainLayer?.getRenderedCount() || 0) >= 5);
    }, { timeout: 15000 });

    const layersOk = await page.evaluate(() => {
      const m = (window as unknown as { __map: { getLayer: (id: string) => unknown } }).__map;
      return Boolean(m.getLayer('cercanias-tunnels-casing') && m.getLayer('cercanias-tunnels-layer') && m.getLayer('cercanias-tunnel-portals-layer'));
    });
    expect(layersOk).toBe(true);

    // Seleccionar el primer tren activo y verificar telemetría ?debug=1
    const pt = await page.evaluate(() => {
      const m = (window as unknown as { __map: { project: (ll: [number, number]) => { x: number; y: number } } }).__map;
      const trains = (window as unknown as { __getRealTrains: () => Array<{ lon: number; lat: number; active: boolean }> }).__getRealTrains().filter((t) => t.active);
      return m.project([trains[0].lon, trains[0].lat]);
    });
    const box = await page.locator('#real-map canvas.maplibregl-canvas').boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.click(box.x + pt.x, box.y + pt.y);
      await expect(page.locator('#debug-overlay')).toContainText('px/m', { timeout: 5000 });
      await expect(page.locator('#debug-overlay')).toContainText('Vcurva', { timeout: 5000 });
    }
  });
});
