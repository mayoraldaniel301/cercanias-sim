import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const TARGET_URL = process.env.TARGET_URL || 'https://mayoraldaniel301.github.io/cercanias-sim/';
const OUT_FILE = process.env.OUT_FILE || 'docs/auditoria/perf-before.json';
const DURATION_MS = Number(process.env.DURATION_MS || 60000);

fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });

async function measureLoad(browser, viewport, throttle4G) {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  if (throttle4G) {
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', {
      offline: false,
      downloadThroughput: (1.6 * 1024 * 1024) / 8,
      uploadThroughput: (750 * 1024) / 8,
      latency: 150,
    });
  }

  let totalBytes = 0;
  let requests = 0;
  const assetSizes = {};

  page.on('response', async (res) => {
    requests++;
    const url = res.url();
    const lenHdr = res.headers()['content-length'];
    let bytes = lenHdr ? Number(lenHdr) : 0;
    if (!bytes) {
      try {
        const buf = await res.body();
        bytes = buf.length;
      } catch {}
    }
    totalBytes += bytes;
    const short = url.replace(TARGET_URL, '').split('?')[0] || 'index.html';
    if (short.endsWith('.geojson') || short.endsWith('.json') || short.endsWith('.wasm') || short.endsWith('.js') || short.endsWith('.pmtiles')) {
      assetSizes[short] = (assetSizes[short] || 0) + bytes;
    }
  });

  const t0 = Date.now();
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
  const tDom = Date.now() - t0;

  await page.locator('#map-hud').filter({ hasText: 'estaciones' }).waitFor({ timeout: 30000 });
  const tInteractive = Date.now() - t0;

  await page.locator('#view-real').click();
  await page.waitForFunction(() => Boolean(window.__map && window.__map.getLayer('cercanias-trains-webgl')), { timeout: 30000 });
  const tRealLoaded = Date.now() - t0;

  const paintTiming = await page.evaluate(() => {
    const fcp = performance.getEntriesByName('first-contentful-paint')[0]?.startTime ?? null;
    const fp = performance.getEntriesByName('first-paint')[0]?.startTime ?? null;
    return { fpMs: fp ? Math.round(fp) : null, fcpMs: fcp ? Math.round(fcp) : null };
  });

  await context.close();
  return {
    viewport,
    throttle4G,
    firstPaintMs: paintTiming.fpMs ?? tDom,
    firstContentfulPaintMs: paintTiming.fcpMs ?? tDom,
    interactiveMs: tInteractive,
    realMapFullMs: tRealLoaded,
    requests,
    totalBytes,
    totalMB: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    assetSizes,
  };
}

async function measureFpsScenario(browser, name, setupFn) {
  const context = await browser.newContext({ viewport: { width: 1910, height: 901 } });
  const page = await context.newPage();
  await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded' });
  await page.locator('#map-hud').filter({ hasText: 'estaciones' }).waitFor({ timeout: 20000 });
  await page.getByRole('button', { name: '8x' }).click();
  await page.waitForFunction(() => {
    const m = (document.getElementById('map-hud')?.textContent || '').match(/(\d+)\s+trenes activos/);
    return Boolean(m && Number(m[1]) >= 26);
  }, { timeout: 20000 }).catch(() => {});

  await setupFn(page);
  await page.waitForTimeout(800);

  const stats = await page.evaluate(
    (durMs) =>
      new Promise((resolve) => {
        const dts = [];
        let last = performance.now();
        const start = last;
        const tick = (now) => {
          dts.push(now - last);
          last = now;
          if (now - start >= durMs) {
            const valid = dts.slice(1);
            const avgMs = valid.reduce((a, b) => a + b, 0) / Math.max(1, valid.length);
            const fpsList = valid.map((d) => 1000 / Math.max(1, d)).sort((a, b) => a - b);
            const p5Fps = fpsList[Math.floor(fpsList.length * 0.05)] || 0;
            const hudText = document.getElementById('map-hud')?.textContent || '';
            const m = hudText.match(/(\d+)\s+trenes activos/);
            const activeTrains = m ? Number(m[1]) : 0;
            const drawnTrains = window.__trainLayer?.getRenderedCount?.() ?? activeTrains;
            resolve({
              durationMs: durMs,
              frames: valid.length,
              avgFps: Number((1000 / avgMs).toFixed(1)),
              p5Fps: Number(p5Fps.toFixed(1)),
              avgMs: Number(avgMs.toFixed(2)),
              activeTrains,
              drawnTrains,
            });
          } else {
            requestAnimationFrame(tick);
          }
        };
        requestAnimationFrame(tick);
      }),
    DURATION_MS
  );
  await context.close();
  return { scenario: name, ...stats };
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
});

const loadDesktop = await measureLoad(browser, { width: 1910, height: 901 }, false);
const loadMobile = await measureLoad(browser, { width: 390, height: 844 }, false);
const load4G = await measureLoad(browser, { width: 1910, height: 901 }, true);

const fpsNetwork8x = await measureFpsScenario(browser, 'real-network-8x', async (page) => {
  await page.locator('#view-real').click();
  await page.waitForFunction(() => Boolean(window.__map?.getLayer('cercanias-trains-webgl')), { timeout: 20000 });
});

const fpsSolAtocha = await measureFpsScenario(browser, 'real-midzoom-sol-atocha', async (page) => {
  await page.locator('#view-real').click();
  await page.waitForFunction(() => Boolean(window.__map?.getLayer('cercanias-trains-webgl')), { timeout: 20000 });
  await page.evaluate(() => window.__map.jumpTo({ center: [-3.696, 40.411], zoom: 12.8 }));
});

const fpsConvoyZoom = await measureFpsScenario(browser, 'real-highzoom-convoy', async (page) => {
  await page.locator('#view-real').click();
  await page.waitForFunction(() => Boolean(window.__map?.getLayer('cercanias-trains-webgl')), { timeout: 20000 });
  await page.evaluate(() => window.__map.jumpTo({ center: [-3.6894, 40.4066], zoom: 14.5 }));
});

await browser.close();

const result = {
  measuredAt: new Date().toISOString(),
  targetUrl: TARGET_URL,
  renderer: 'Chromium Headless SwiftShader (software WebGL; las caídas puntuales de p5 reflejan rasterizado CPU/SwiftShader)',
  loads: [loadDesktop, loadMobile, load4G],
  fpsScenarios: [fpsNetwork8x, fpsSolAtocha, fpsConvoyZoom],
};

fs.writeFileSync(OUT_FILE, JSON.stringify(result, null, 2), 'utf8');
console.log(JSON.stringify(result, null, 2));
