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
    locale: s.locale, origin: s.origin, pathPrefix: s.pathPrefix ?? '', phone: s.phone ?? '',
    currency: s.currency ?? 'EUR', extractor: s.extractor ?? null, strictSingleFrom: s.strictSingleFrom ?? false,
    fromWords: s.fromWords ?? ['ab'],
    proseTrap: s.proseTrap ?? ['Anschaffung', 'Scanner', 'teuer', 'aufwärts', 'kostet', 'Gerät'],
    units: s.units, global: s.global ?? null, mediaTypes: s.mediaTypes,
  };
}

const strip = (h) => h
  .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
  .replace(/&euro;/g, '€').replace(/&#8364;/g, '€').replace(/&#215;/g, 'x')
  .replace(/&pound;/g, '£').replace(/&#163;/g, '£')
  .replace(/\s+/g, ' ').trim();

// Währungs-Profile: Symbol-Erkennung + Zahlenformat + Anzeige.
const CURRENCY = {
  EUR: { symRe: '€', num: '[0-9]{1,4}(?:\\.[0-9]{3})*,[0-9]{2}', display: (v) => `${v} €` },
  CHF: { symRe: "CHF|Fr\\.?", num: "[0-9]{1,4}(?:['’][0-9]{3})*\\.[0-9]{2}", display: (v) => `CHF ${v}` },
  GBP: { symRe: '£', num: '[0-9]{1,4}(?:,[0-9]{3})*\\.[0-9]{2}', display: (v) => `£${v}` },
};
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// "ab/from/à partir de/da"-Preis finden; DIY-Scanner-Kostenprosa verwerfen.
function extractPrice(text, { currency, fromWords, proseTrap }) {
  const c = CURRENCY[currency] || CURRENCY.EUR;
  const re = new RegExp(`(?:(?:${c.symRe})\\s*(${c.num})|(${c.num})\\s*(?:${c.symRe}))`, 'gi');
  const fromRe = new RegExp('(?:' + fromWords.map(esc).join('|') + ')', 'i');
  const trapRe = proseTrap.length ? new RegExp(proseTrap.map(esc).join('|'), 'i') : null;
  for (const mm of text.matchAll(re)) {
    const idx = mm.index ?? 0;
    if (!fromRe.test(text.slice(Math.max(0, idx - 30), idx))) continue;          // nur "ab/from…"-Preise
    if (trapRe && trapRe.test(text.slice(Math.max(0, idx - 48), idx))) continue; // DIY-Prosa
    return mm[1] || mm[2];
  }
  return null;
}

// Englische Mediafix-Site (UK £ / US €): Betrag inkl. Pence ("17p") → Major-Dezimal "0.17".
function normEn(tok, symbol) {
  tok = String(tok).trim();
  if (/p$/i.test(tok)) return (parseInt(tok, 10) / 100).toFixed(2); // nur UK-Pence
  return parseFloat(tok.replace(/[£€$\s]/g, '').replace(',', '.')).toFixed(2);
}

// Extraktor für die englischsprachigen Sites (mediafix.co.uk £, mediafix.com €). Reihenfolge:
// 1) JSON-LD NUR wenn der Produktname zur Seite passt (entry.ldMatch) – fängt Banner-/Copy-Fehler (Fotos).
// 2) Hero "from <Symbol>X / Xp" – der seiteneigene Einstiegspreis.
// 3) Staffeltabelle "<Symbol>X per …" – günstigste Stufe (seltene Videoformate).
function extractPriceEn(html, entry, currency, strict) {
  const sym = currency === 'GBP' ? '£' : '€';
  if (entry.ldMatch) {
    for (const b of html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
      const block = b[1];
      const name = (block.match(/"name"\s*:\s*"([^"]{0,60})"/) || [])[1] || '';
      const price = (block.match(/"price"\s*:\s*"?([0-9][0-9.]*)"?/) || [])[1];
      if (price && name.toLowerCase().includes(entry.ldMatch.toLowerCase())) return parseFloat(price).toFixed(2);
    }
  }
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&pound;/g, '£').replace(/&#163;/g, '£').replace(/&euro;/g, '€').replace(/&#8364;/g, '€').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
  const heroRe = currency === 'GBP'
    ? /from\s*(£\s*[0-9][0-9.,]*|[0-9]{1,3}\s*p)\b/gi
    : /from\s*(€\s*[0-9][0-9.,]*)/gi;
  const heroes = [...text.matchAll(heroRe)].map((m) => normEn(m[1], sym));
  if (strict) {
    // Nur eindeutige Seiten: genau ein "from"-Wert. Mehrere = geteilter Cross-Sell-Block → verwerfen.
    const distinct = [...new Set(heroes)];
    if (distinct.length === 1) return distinct[0];
    if (distinct.length > 1) return null;
  } else if (heroes.length) {
    return heroes[0];
  }
  const perRe = new RegExp(`${esc(sym)}\\s*([0-9]{1,3}[.,][0-9]{2})\\s*(?:per|each|/)`, 'gi');
  const pers = [...text.matchAll(perRe)].map((m) => parseFloat(m[1].replace(',', '.')));
  if (pers.length) return Math.min(...pers).toFixed(2);
  return null;
}

async function fetchPage(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; mediafix-factbase)' } });
  return { status: r.status, html: r.ok ? await r.text() : '' };
}

const GERMAN_GLOBAL = {
  outputFormats: 'MP4 (Standard); auf Wunsch zusätzlich DVD, USB-Stick oder Download',
  counterShortcode: '[mf-counter show="media" round="on"]',
  bestpreisgarantie: true,
  hinweis: 'Preise sind Headline-ab-Preise der jeweiligen Hubseite, Staffel-/Qualitätspreise siehe Preis-Leistungs-Verzeichnis. Nur verifizierte Werte verwenden, nichts hinzuerfinden.',
};

async function build(cfg) {
  const disp = (CURRENCY[cfg.currency] || CURRENCY.EUR).display;
  const out = {
    locale: cfg.locale, origin: cfg.origin, phone: cfg.phone, currency: cfg.currency,
    generatedAt: new Date().toISOString(),
    source: `${cfg.origin.replace(/^https?:\/\//, '')}${cfg.pathPrefix} Hubseiten (Headline-ab-Preis), automatisch gecrawlt`,
    global: cfg.global ?? GERMAN_GLOBAL,
    mediaTypes: [],
  };
  for (const m of cfg.mediaTypes) {
    const url = `${cfg.origin}${cfg.pathPrefix}/${m.slug}/`;
    let abPrice = null, status = 0;
    try {
      const { status: st, html } = await fetchPage(url);
      status = st;
      if (html) abPrice = cfg.extractor === 'en' ? extractPriceEn(html, m, cfg.currency, cfg.strictSingleFrom) : extractPrice(strip(html), cfg);
    } catch (e) { status = -1; }
    // Datenrettung ist immer individuell (Staffel simple/komplex × Kapazität) – nie ein ab-Preis.
    if (m.group === 'datenrettung') abPrice = null;
    out.mediaTypes.push({
      key: m.key, label: m.label, url,
      abPrice, priceUnit: abPrice ? (cfg.units[m.group] ?? null) : null, group: m.group, httpStatus: status,
    });
    process.stdout.write(`  ${m.label.padEnd(22)} ${abPrice ? 'ab ' + disp(abPrice) : (m.group === 'datenrettung' ? 'individuell' : 'KEIN PREIS')} (${status})\n`);
    await new Promise((r) => setTimeout(r, 200)); // höflich: kurze Pause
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
