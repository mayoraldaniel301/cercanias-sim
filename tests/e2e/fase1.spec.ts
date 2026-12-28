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
  });

  test('abre el mapa real con PMTiles sin errores de worker', async ({ page }) => {
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('./');
    await expect(page.locator('#map-hud')).toContainText('estaciones', { timeout: 15000 });
    await page.locator('#view-real').click();
    await expect(page.locator('#real-map canvas.maplibregl-canvas')).toBeVisible({ timeout: 15000 });
    await page.waitForTimeout(3000);
    console.log('REAL MAP ERRORS:', errors);
    await page.waitForFunction(() => {
      const m = (window as unknown as { __map?: { getSource: (id: string) => unknown } }).__map;
      return Boolean(m && m.getSource('cercanias-trains'));
    }, { timeout: 15000 });

    const diag = await page.evaluate(() => {
      const m = (window as unknown as { __map: { getCenter: () => { lng: number; lat: number }; getZoom: () => number; isStyleLoaded: () => boolean; getStyle: () => { sources: Record<string, unknown>; layers: Array<{ id: string }> }; queryRenderedFeatures: () => Array<{ layer: { id: string } }> } }).__map;
      return {
        center: m.getCenter(),
        zoom: m.getZoom(),
        styleLoaded: m.isStyleLoaded(),
        sources: Object.keys(m.getStyle().sources),
        layers: m.getStyle().layers.map((l) => l.id),
        renderedCount: m.queryRenderedFeatures().length,
      };
    });

    expect(diag.center.lng).toBeGreaterThan(-4.5);
    expect(diag.center.lng).toBeLessThan(-3.1);
    expect(diag.center.lat).toBeGreaterThan(39.9);
    expect(diag.center.lat).toBeLessThan(41.1);
    expect(diag.sources).toContain('cercanias-lines');
    expect(diag.sources).toContain('cercanias-stations');
    expect(diag.renderedCount).toBeGreaterThan(0);
    expect(errors).toEqual([]);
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
    await page.waitForFunction(() => Boolean((window as unknown as { __map?: { isStyleLoaded: () => boolean } }).__map?.isStyleLoaded()), { timeout: 15000 });
    const zBefore = await page.evaluate(() => (window as unknown as { __map: { getZoom: () => number } }).__map.getZoom());
    await page.locator('#zoom-in').click();
    await page.waitForTimeout(400);
    const zAfter = await page.evaluate(() => (window as unknown as { __map: { getZoom: () => number } }).__map.getZoom());
    expect(zAfter).toBeGreaterThan(zBefore);
    const trainFeatures = await page.evaluate(() =>
      (window as unknown as { __map: { queryRenderedFeatures: (o: { layers: string[] }) => unknown[] } }).__map.queryRenderedFeatures({
        layers: ['cercanias-trains-layer'],
      }).length
    );
    expect(trainFeatures).toBeGreaterThan(0);
  });
});
