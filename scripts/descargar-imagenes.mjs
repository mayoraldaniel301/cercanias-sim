import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(process.cwd());
const IMG_DIR = path.join(ROOT, 'public', 'img', 'renfe');
const DOC_FILE = path.join(ROOT, 'docs', 'IMAGENES.md');

const TARGETS = [
  {
    key: 'cercanias-logo',
    filename: 'cercanias-logo.svg',
    title: 'File:Cercanias Logo.svg',
    isSvg: true,
    fallbackLabel: 'Cercanías',
  },
  {
    key: 'serie-446',
    filename: 'serie-446.jpg',
    search: 'Renfe 446 Cercanias Madrid',
    fallbackLabel: 'Serie 446',
  },
  {
    key: 'serie-447',
    filename: 'serie-447.jpg',
    search: 'Renfe 447 Cercanias',
    fallbackLabel: 'Serie 447',
  },
  {
    key: 'serie-450',
    filename: 'serie-450.jpg',
    search: 'Renfe 450 Cercanias Madrid',
    fallbackLabel: 'Serie 450',
  },
  {
    key: 'serie-451',
    filename: 'serie-451.jpg',
    search: 'Renfe 451 Cercanias',
    fallbackLabel: 'Serie 451',
  },
  {
    key: 'serie-465',
    filename: 'serie-465.jpg',
    search: 'UT465 Renfe Cercanías Civia',
    fallbackLabel: 'Serie 465 (Civia)',
  },
  {
    key: 'serie-470',
    filename: 'serie-470.jpg',
    search: 'Renfe 470',
    fallbackLabel: 'Serie 470',
  },
];

function createFallbackSvg(label, isLogo = false) {
  if (isLogo) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="${label}">
  <circle cx="60" cy="60" r="56" fill="#E30613"/>
  <path d="M84 36 A34 34 0 1 0 84 84" fill="none" stroke="#FFFFFF" stroke-width="14" stroke-linecap="round"/>
</svg>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 180" width="320" height="180" role="img" aria-label="${label}">
  <rect width="320" height="180" rx="12" fill="#1E293B"/>
  <rect x="28" y="54" width="264" height="72" rx="14" fill="#E2E8F0"/>
  <rect x="28" y="96" width="264" height="14" fill="#E30613"/>
  <rect x="48" y="66" width="44" height="24" rx="4" fill="#0F172A"/>
  <rect x="104" y="66" width="44" height="24" rx="4" fill="#0F172A"/>
  <rect x="160" y="66" width="44" height="24" rx="4" fill="#0F172A"/>
  <rect x="216" y="66" width="52" height="24" rx="4" fill="#0F172A"/>
  <circle cx="72" cy="134" r="10" fill="#475569"/>
  <circle cx="248" cy="134" r="10" fill="#475569"/>
  <text x="160" y="164" font-family="system-ui, sans-serif" font-size="14" font-weight="700" fill="#F8FAFC" text-anchor="middle">${label}</text>
</svg>`;
}

async function queryCommonsByTitle(title) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&titles=${encodeURIComponent(
    title
  )}&prop=imageinfo&iiprop=url|extmetadata&format=json&origin=*`;
  const res = await fetch(url, { headers: { 'User-Agent': 'cercanias-sim/0.1 (educational)' } });
  if (!res.ok) return null;
  const data = await res.json();
  const pages = Object.values(data?.query?.pages || {});
  const page = pages[0];
  if (!page || page.missing !== undefined || !page.imageinfo?.[0]) return null;
  return page.imageinfo[0];
}

async function searchCommons(query) {
  const url = `https://commons.wikimedia.org/w/api.php?action=query&list=search&srnamespace=6&srlimit=3&srsearch=${encodeURIComponent(
    query
  )}&format=json&origin=*`;
  const res = await fetch(url, { headers: { 'User-Agent': 'cercanias-sim/0.1 (educational)' } });
  if (!res.ok) return null;
  const data = await res.json();
  const first = data?.query?.search?.[0];
  if (!first) return null;
  return queryCommonsByTitle(first.title);
}

async function main() {
  fs.mkdirSync(IMG_DIR, { recursive: true });
  const rows = [];
  const today = new Date().toISOString().slice(0, 10);

  for (const t of TARGETS) {
    let info = null;
    try {
      info = t.title ? await queryCommonsByTitle(t.title) : await searchCommons(t.search);
    } catch {
      info = null;
    }

    if (info && info.url) {
      try {
        const imgUrl = info.url;
        const res = await fetch(imgUrl, { headers: { 'User-Agent': 'cercanias-sim/0.1 (educational)' } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(path.join(IMG_DIR, t.filename), buf);

        const meta = info.extmetadata || {};
        const author = (meta.Artist?.value || 'Desconocido').replace(/<[^>]+>/g, '').trim();
        const license = (meta.LicenseShortName?.value || 'No verificada').replace(/<[^>]+>/g, '').trim();
        rows.push({
          file: t.filename,
          url: info.descriptionurl || imgUrl,
          author,
          license,
          date: today,
          status: 'Descargada',
        });
        continue;
      } catch {
        // Fallback abajo
      }
    }

    const fallbackName = t.filename.replace(/\.(jpg|png)$/i, '.svg');
    fs.writeFileSync(path.join(IMG_DIR, fallbackName), createFallbackSvg(t.fallbackLabel, t.isSvg), 'utf8');
    rows.push({
      file: fallbackName,
      url: 'Respaldo propio generado localmente',
      author: 'cercanias-sim',
      license: 'CC0 / Propio',
      date: today,
      status: 'Respaldo SVG (no se pudo descargar o verificar)',
    });
  }

  const md = `# Imágenes y Logotipos

> Proyecto personal y no oficial, sin vinculación con Renfe, Adif ni Metro de Madrid. Las marcas pertenecen a sus propietarios.

| Archivo | Origen | Autor | Licencia / Derechos | Fecha | Estado |
|---|---|---|---|---|---|
${rows
  .map(
    (r) =>
      `| \`${r.file}\` | ${r.url} | ${r.author.replace(/\|/g, '/')} | ${r.license.replace(/\|/g, '/')} | ${r.date} | ${r.status} |`
  )
  .join('\n')}
`;

  fs.writeFileSync(DOC_FILE, md, 'utf8');
  console.log(`Imágenes procesadas: ${rows.length}. Documentado en docs/IMAGENES.md`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
