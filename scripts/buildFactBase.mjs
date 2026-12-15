// Baut die MEDIAFIX-Faktenbasis je Land aus der eigenen Live-Site.
// Quelle = die kanonischen Medientyp-Hubseiten (Headline-"ab"-Preis) + globale Fakten.
// Re-runnable: bei Preisänderungen einfach `node scripts/buildFactBase.mjs` neu laufen lassen.
// Schreibt src/data/mediafixFacts.<locale>.json. Reine Lese-Zugriffe auf öffentliche Seiten.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUT_DIR = join(__dirname, '..', 'src', 'data');

// Slug-Quelle = dieselbe Datei, die auch die Laufzeit-Lib (src/lib/factbase.ts) nutzt.
async function loadSources(locale) {
  const raw = await readFile(join(OUT_DIR, `mediafixSources.${locale}.json`), 'utf8');
  const s = JSON.parse(raw);
  return {
    locale: s.locale, origin: s.origin, phone: s.phone, units: s.units,
    mediaTypes: s.mediaTypes,
  };
}

const strip = (h) => h
  .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&euro;/g, '€').replace(/&#8364;/g, '€').replace(/&#215;/g, 'x')
  .replace(/\s+/g, ' ').trim();

async function fetchPage(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; mediafix-factbase)' } });
  return { status: r.status, html: r.ok ? await r.text() : '' };
}

async function build(cfg) {
  const out = {
    locale: cfg.locale, origin: cfg.origin, phone: cfg.phone,
    generatedAt: new Date().toISOString(),
    source: `${cfg.origin.replace(/^https?:\/\//, '')} Hubseiten (Headline-ab-Preis), automatisch gecrawlt`,
    global: {
      outputFormats: 'MP4 (Standard); auf Wunsch zusätzlich DVD, USB-Stick oder Download',
      counterShortcode: '[mf-counter show="media" round="on"]',
      bestpreisgarantie: true,
      hinweis: 'Preise sind Headline-ab-Preise der jeweiligen Hubseite, Staffel-/Qualitätspreise siehe Preis-Leistungs-Verzeichnis. Nur verifizierte Werte verwenden, nichts hinzuerfinden.',
    },
    mediaTypes: [],
  };
  for (const m of cfg.mediaTypes) {
    const url = `${cfg.origin}/${m.slug}/`;
    let abPrice = null, status = 0;
    try {
      const { status: st, html } = await fetchPage(url);
      status = st;
      if (html) {
        const txt = strip(html);
        // Alle "ab X,XX €" mit vorangehendem Kontext einsammeln, dann DIY-Scanner-Prosa
        // ("Ein guter Scanner ist teuer in der Anschaffung (ab 500,00 € aufwärts)") verwerfen.
        // Erster verbleibender Treffer = der echte MEDIAFIX-Headline-/ab-Preis.
        for (const mm of txt.matchAll(/ab\s*([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2})\s*€/gi)) {
          const before = txt.slice(Math.max(0, mm.index - 45), mm.index);
          if (/Anschaffung|Scanner|teuer|aufwärts|kostet|Gerät/i.test(before)) continue; // DIY-Kostenprosa
          abPrice = mm[1];
          break;
        }
      }
    } catch (e) { status = -1; }
    out.mediaTypes.push({
      key: m.key, label: m.label, url,
      abPrice, priceUnit: abPrice ? (cfg.units[m.group] ?? null) : null, group: m.group, httpStatus: status,
    });
    process.stdout.write(`  ${m.label.padEnd(22)} ${abPrice ? 'ab ' + abPrice + ' €' : (m.group === 'datenrettung' ? 'individuell' : 'KEIN PREIS')} (${status})\n`);
    await new Promise((r) => setTimeout(r, 250)); // höflich: kurze Pause
  }
  await mkdir(OUT_DIR, { recursive: true });
  const file = join(OUT_DIR, `mediafixFacts.${cfg.locale}.json`);
  await writeFile(file, JSON.stringify(out, null, 2), 'utf8');
  const withPrice = out.mediaTypes.filter((x) => x.abPrice).length;
  console.log(`\n✓ ${file}\n  ${out.mediaTypes.length} Medientypen, davon ${withPrice} mit ab-Preis.`);
}

// Locale(s) aus argv, Default de-DE. Beispiel: node scripts/buildFactBase.mjs de-AT de-DE
const locales = process.argv.slice(2).length ? process.argv.slice(2) : ['de-DE'];
for (const loc of locales) {
  console.log(`\n=== ${loc} ===`);
  await build(await loadSources(loc));
}
