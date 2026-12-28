import fs from 'node:fs';
import path from 'node:path';

const prefix = process.argv[2] || 'cdp-before';
const dir = path.resolve('docs/auditoria');
const ids = ['real-pause', 'real-8x', 'schematic-pause', 'schematic-8x'];

function analyzeTrace(events) {
  let scriptMs = 0;
  let styleMs = 0;
  let layoutMs = 0;
  let paintMs = 0;
  let gpuMs = 0;
  let commitMs = 0;
  let gcMs = 0;
  let drawFrames = 0;
  const counts = {};

  for (const e of events) {
    if (e.ph !== 'X' && e.ph !== 'I' && e.ph !== 'i') continue;
    const durMs = (e.dur || 0) / 1000;
    const name = e.name || '';
    if (name === 'DrawFrame') drawFrames++;
    if (name === 'FireAnimationFrame' && e.ph === 'X') {
      scriptMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    } else if (name === 'UpdateLayoutTree' || name === 'RecalculateStyles') {
      styleMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    } else if (name === 'Layout') {
      layoutMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    } else if (name === 'Paint' || name === 'PrePaint' || name === 'Layerize') {
      paintMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    } else if (name === 'Commit') {
      commitMs += durMs;
    } else if (name === 'MajorGC' || name === 'MinorGC' || name === 'V8.GCScavenger' || name === 'V8.GCFinalizeMC') {
      gcMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    } else if (name === 'GPUTask' || name === 'CommandBuffer::Flush' || name === 'SwapBuffers') {
      gpuMs += durMs;
      counts[name] = (counts[name] || 0) + 1;
    }
  }

  return {
    scriptMs: Number(scriptMs.toFixed(1)),
    styleMs: Number(styleMs.toFixed(1)),
    layoutMs: Number(layoutMs.toFixed(1)),
    paintMs: Number(paintMs.toFixed(1)),
    commitMs: Number(commitMs.toFixed(1)),
    gcMs: Number(gcMs.toFixed(1)),
    gpuMs: Number(gpuMs.toFixed(1)),
    drawFrames,
    eventCount: events.length,
    counts,
  };
}

for (const id of ids) {
  const p = path.join(dir, `${prefix}-trace-${id}.json`);
  if (!fs.existsSync(p)) {
    console.log(id, 'MISSING');
    continue;
  }
  const raw = JSON.parse(fs.readFileSync(p, 'utf8'));
  const sizeMB = (fs.statSync(p).size / 1024 / 1024).toFixed(2);
  console.log(JSON.stringify({ id, sizeMB, ...analyzeTrace(raw.traceEvents || []) }));
}
