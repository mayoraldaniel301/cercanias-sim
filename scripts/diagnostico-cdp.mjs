import { chromium } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const URL = process.env.TARGET_URL || 'https://mayoraldaniel301.github.io/cercanias-sim/';
const OUT_DIR = path.resolve(process.env.OUT_DIR || 'docs/auditoria');
const PREFIX = process.env.TRACE_PREFIX || 'cdp-before';
const DURATION_MS = Number(process.env.TRACE_MS || 10000);

fs.mkdirSync(OUT_DIR, { recursive: true });

function analyzeTrace(events) {
  let scriptMs = 0;
  let styleMs = 0;
  let layoutMs = 0;
  let paintMs = 0;
  let gpuMs = 0;
  let commitMs = 0;
  let gcMs = 0;
  let frameCount = 0;
  let firstFrameTs = Infinity;
  let lastFrameTs = -Infinity;

  const funcTotals = new Map();
  const eventCounts = new Map();
  const mainThreadPids = new Set();

  for (const e of events) {
    if (e.ph !== 'X' && e.ph !== 'I' && e.ph !== 'i') continue;
    const durMs = (e.dur || 0) / 1000;
    const name = e.name || '';

    if (name === 'BeginMainThreadFrame' || name === 'DrawFrame') {
      if (e.ts < firstFrameTs) firstFrameTs = e.ts;
      if (e.ts > lastFrameTs) lastFrameTs = e.ts;
      if (name === 'DrawFrame') frameCount++;
    }

    if (name === 'EvaluateScript' || name === 'FunctionCall' || name === 'v8.callFunction' || name === 'FireAnimationFrame') {
      if (e.ph === 'X') {
        if (name === 'FireAnimationFrame') {
          scriptMs += durMs;
          mainThreadPids.add(e.tid);
        }
        eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
        const key = e.args?.data?.functionName || e.args?.data?.url || name;
        funcTotals.set(`${name}:${key}`, (funcTotals.get(`${name}:${key}`) || 0) + durMs);
      }
    } else if (name === 'UpdateLayoutTree' || name === 'RecalculateStyles') {
      styleMs += durMs;
      eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
    } else if (name === 'Layout') {
      layoutMs += durMs;
      eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
    } else if (name === 'Paint' || name === 'PrePaint' || name === 'RasterTask' || name === 'Layerize') {
      if (name === 'Paint' || name === 'PrePaint' || name === 'Layerize') paintMs += durMs;
      eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
    } else if (name === 'Commit') {
      commitMs += durMs;
    } else if (name === 'MajorGC' || name === 'MinorGC' || name === 'V8.GCScavenger' || name === 'V8.GCFinalizeMC') {
      gcMs += durMs;
      eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
    } else if (name === 'GPUTask' || name === 'CommandBuffer::Flush' || name === 'SwapBuffers') {
      gpuMs += durMs;
      eventCounts.set(name, (eventCounts.get(name) || 0) + 1);
    }
  }

  // Fallback: if FireAnimationFrame was not nested right, count FunctionCall/EvaluateScript
  let scriptAltMs = 0;
  for (const e of events) {
    if (e.ph === 'X' && (e.name === 'FunctionCall' || e.name === 'EvaluateScript')) {
      scriptAltMs += (e.dur || 0) / 1000;
    }
  }

  const topFuncs = [...funcTotals.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([k, v]) => ({ name: k, totalMs: Number(v.toFixed(1)) }));

  const countsObj = Object.fromEntries([...eventCounts.entries()].sort((a, b) => b[1] - a[1]));

  return {
    scriptMs: Number(scriptMs.toFixed(1)),
    scriptAltMs: Number(scriptAltMs.toFixed(1)),
    styleMs: Number(styleMs.toFixed(1)),
    layoutMs: Number(layoutMs.toFixed(1)),
    paintMs: Number(paintMs.toFixed(1)),
    commitMs: Number(commitMs.toFixed(1)),
    gcMs: Number(gcMs.toFixed(1)),
    gpuMs: Number(gpuMs.toFixed(1)),
    drawFrames: frameCount,
    counts: countsObj,
    topFuncs,
  };
}

async function runScenario(browser, { id, view, speedLabel, speedSelector }) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);

  const consoleErrors = [];
  const consoleWarnings = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
    else if (msg.type() === 'warning') consoleWarnings.push(msg.text());
  });
  page.on('pageerror', (err) => consoleErrors.push(err.message));

  await page.goto(URL, { waitUntil: 'domcontentloaded' });
  await page.locator('#map-hud').filter({ hasText: 'estaciones' }).waitFor({ timeout: 20000 });

  // Wait until at least 26 trains are active (departure_minute = 330 and 336 -> need 05:36+)
  await page.locator('[data-speed="8"]').click();
  await page.waitForFunction(() => {
    const hud = document.getElementById('map-hud')?.textContent || '';
    const m = hud.match(/(\d+)\s+trenes activos/);
    return m && Number(m[1]) >= 26;
  }, { timeout: 20000 }).catch(() => {});

  if (view === 'real') {
    await page.locator('#view-real').click();
    await page.waitForFunction(() => Boolean(
      window.__map && (window.__map.getLayer('cercanias-trains-webgl') || window.__map.getSource('cercanias-trains'))
    ), { timeout: 20000 });
    await page.waitForTimeout(1500);
  } else {
    await page.waitForTimeout(500);
  }

  // Set target speed
  await page.locator(speedSelector).click();
  await page.waitForTimeout(300);

  const hudBefore = await page.locator('#map-hud').textContent();

  // Record extra runtime checks (trainLayer presence, DOM mutation count, setData count)
  await page.evaluate(() => {
    window.__diag = { domMut: 0, attrMut: 0, rafCount: 0, rafDts: [], setDataCalls: 0, triggerRepaintCalls: 0, running: true };
    const mo = new MutationObserver((list) => {
      for (const m of list) {
        if (m.type === 'attributes') window.__diag.attrMut++;
        else window.__diag.domMut++;
      }
    });
    mo.observe(document.documentElement, { subtree: true, childList: true, characterData: true, attributes: true });
    window.__diagMo = mo;

    if (window.__map) {
      const origRepaint = window.__map.triggerRepaint.bind(window.__map);
      window.__map.triggerRepaint = (...args) => {
        window.__diag.triggerRepaintCalls++;
        return origRepaint(...args);
      };
      const src = window.__map.getSource('cercanias-trains');
      if (src && src.setData) {
        const origSet = src.setData.bind(src);
        src.setData = (...args) => {
          window.__diag.setDataCalls++;
          return origSet(...args);
        };
      }
    }

    let last = performance.now();
    const tick = (now) => {
      if (!window.__diag.running) return;
      window.__diag.rafCount++;
      window.__diag.rafDts.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });

  // Start CDP tracing
  const traceChunks = [];
  cdp.on('Tracing.dataCollected', (data) => {
    traceChunks.push(...data.value);
  });
  const traceDone = new Promise((resolve) => cdp.once('Tracing.tracingComplete', resolve));
  await cdp.send('Tracing.start', {
    categories: 'devtools.timeline,v8.execute,blink.user_timing,gpu,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.frame',
    transferMode: 'ReportEvents',
  });

  // Pan the map continuously for DURATION_MS
  const mapEl = view === 'real' ? page.locator('#real-map') : page.locator('#network-map');
  const box = await mapEl.boundingBox();
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  const start = Date.now();
  let step = 0;
  while (Date.now() - start < DURATION_MS) {
    const dir = step % 2 === 0 ? 1 : -1;
    await page.mouse.move(cx - dir * 80, cy - dir * 40);
    await page.mouse.down();
    await page.mouse.move(cx + dir * 80, cy + dir * 40, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(150);
    step++;
  }

  await cdp.send('Tracing.end');
  await traceDone;

  const diag = await page.evaluate(() => {
    window.__diag.running = false;
    window.__diagMo.disconnect();
    const dts = window.__diag.rafDts.slice(1);
    const totalMs = dts.reduce((a, b) => a + b, 0);
    const avgFrameMs = dts.length ? totalMs / dts.length : 0;
    const maxFrameMs = dts.length ? Math.max(...dts) : 0;
    const fps = avgFrameMs ? 1000 / avgFrameMs : 0;
    const sorted = [...dts].sort((a, b) => a - b);
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;

    let mapInfo = null;
    if (window.__map) {
      const m = window.__map;
      const src = m.getSource('cercanias-trains');
      const trainFeatures = m.queryRenderedFeatures({ layers: m.getLayer('cercanias-trains-layer') ? ['cercanias-trains-layer'] : [] });
      const webglLayer = Boolean(m.getLayer('cercanias-trains-webgl'));
      const webglTrainCount = window.__trainLayer?.getRenderedCount?.() ?? 0;
      const webglLastError = window.__trainLayer?.getLastError?.() ?? null;
      const layers = m.getStyle().layers.map((l) => l.id);
      const sampleTrains = typeof window.__getRealTrains === 'function' ? window.__getRealTrains().slice(0, 6) : trainFeatures.slice(0, 5).map((f) => ({
        id: f.properties?.id,
        line: f.properties?.lineShort,
        coords: f.geometry?.coordinates,
      }));
      mapInfo = {
        center: m.getCenter(),
        zoom: m.getZoom(),
        webglLayer,
        webglTrainCount,
        webglLastError,
        hasTrainSource: Boolean(src),
        renderedTrainCount: webglLayer ? webglTrainCount : trainFeatures.length,
        renderedTrainSample: sampleTrains,
        layers,
      };
    }

    return {
      rafCount: window.__diag.rafCount,
      measuredMs: Number(totalMs.toFixed(0)),
      fps: Number(fps.toFixed(1)),
      avgFrameMs: Number(avgFrameMs.toFixed(2)),
      p95FrameMs: Number(p95.toFixed(2)),
      maxFrameMs: Number(maxFrameMs.toFixed(2)),
      domMutations: window.__diag.domMut,
      attrMutations: window.__diag.attrMut,
      setDataCalls: window.__diag.setDataCalls,
      triggerRepaintCalls: window.__diag.triggerRepaintCalls,
      mapInfo,
    };
  });

  const traceAnalysis = analyzeTrace(traceChunks);

  // Save screenshot of the final state of this scenario
  const shotPath = path.join(OUT_DIR, `${PREFIX}-${id}.png`);
  await page.screenshot({ path: shotPath, fullPage: false, timeout: 60000, animations: 'disabled' }).catch((e) => {
    console.warn(`screenshot skipped for ${id}: ${e.message}`);
  });

  // Save compact summary trace (raw CDP events can be huge; keep timeline events relevant to perf)
  const tracePath = path.join(OUT_DIR, `${PREFIX}-trace-${id}.json`);
  const slimEvents = traceChunks.filter((e) =>
    e.cat?.includes('devtools.timeline') || e.cat?.includes('v8.execute') || e.name === 'GPUTask'
  );
  fs.writeFileSync(tracePath, JSON.stringify({ traceEvents: slimEvents }), 'utf8');
  const traceMB = (fs.statSync(tracePath).size / 1024 / 1024).toFixed(2);

  await context.close();
  return {
    id,
    view,
    speed: speedLabel,
    hudBefore,
    diag,
    traceAnalysis,
    tracePath: path.relative(process.cwd(), tracePath),
    traceMB,
    shotPath: path.relative(process.cwd(), shotPath),
    consoleErrors,
    consoleWarnings: consoleWarnings.slice(0, 5),
  };
}

async function main() {
  console.log(`Profiling ${URL} (${DURATION_MS}ms per scenario)...`);
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=swiftshader',
      '--enable-unsafe-swiftshader',
      '--ignore-gpu-blocklist',
    ],
  });

  const filter = process.env.SCENARIOS ? process.env.SCENARIOS.split(',') : null;
  const scenarios = [
    { id: 'real-pause', view: 'real', speedLabel: 'pause', speedSelector: '[data-speed="0"]' },
    { id: 'real-8x', view: 'real', speedLabel: '8x', speedSelector: '[data-speed="8"]' },
    { id: 'schematic-pause', view: 'schematic', speedLabel: 'pause', speedSelector: '[data-speed="0"]' },
    { id: 'schematic-8x', view: 'schematic', speedLabel: '8x', speedSelector: '[data-speed="8"]' },
  ].filter((s) => !filter || filter.includes(s.id));

  const results = [];
  for (const s of scenarios) {
    console.log(`Running ${s.id}...`);
    const res = await runScenario(browser, s);
    console.log(JSON.stringify({
      id: res.id,
      hudBefore: res.hudBefore,
      fps: res.diag.fps,
      avgFrameMs: res.diag.avgFrameMs,
      p95FrameMs: res.diag.p95FrameMs,
      maxFrameMs: res.diag.maxFrameMs,
      domMut: res.diag.domMutations,
      attrMut: res.diag.attrMutations,
      setDataCalls: res.diag.setDataCalls,
      triggerRepaintCalls: res.diag.triggerRepaintCalls,
      traceMB: res.traceMB,
      scriptMs: res.traceAnalysis.scriptMs,
      styleMs: res.traceAnalysis.styleMs,
      layoutMs: res.traceAnalysis.layoutMs,
      paintMs: res.traceAnalysis.paintMs,
      gcMs: res.traceAnalysis.gcMs,
      gpuMs: res.traceAnalysis.gpuMs,
      mapInfo: res.diag.mapInfo,
      errors: res.consoleErrors,
    }, null, 2));
    results.push(res);
  }

  fs.writeFileSync(path.join(OUT_DIR, `${PREFIX}-summary.json`), JSON.stringify(results, null, 2), 'utf8');
  await browser.close();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
