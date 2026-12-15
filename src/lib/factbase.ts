// MEDIAFIX-Faktenbasis: Zugriff auf die eingefrorene JSON + Live-Drift-Check gegen mediafix.de.
// Die eingefrorene Basis entsteht via `node scripts/buildFactBase.mjs`; diese Lib liest sie zur
// Laufzeit (kein Netz) und kann sie auf Knopfdruck gegen die Live-Seiten validieren.
import sourcesDe from '@/data/mediafixSources.de-DE.json';
import storedDe from '@/data/mediafixFacts.de-DE.json';
import sourcesAt from '@/data/mediafixSources.de-AT.json';
import storedAt from '@/data/mediafixFacts.de-AT.json';
import sourcesChDe from '@/data/mediafixSources.de-CH.json';
import storedChDe from '@/data/mediafixFacts.de-CH.json';
import sourcesChFr from '@/data/mediafixSources.fr-CH.json';
import storedChFr from '@/data/mediafixFacts.fr-CH.json';
import sourcesFr from '@/data/mediafixSources.fr-FR.json';
import storedFr from '@/data/mediafixFacts.fr-FR.json';
import sourcesIt from '@/data/mediafixSources.it-IT.json';
import storedIt from '@/data/mediafixFacts.it-IT.json';
import sourcesGb from '@/data/mediafixSources.en-GB.json';
import storedGb from '@/data/mediafixFacts.en-GB.json';
import sourcesUs from '@/data/mediafixSources.en-US.json';
import storedUs from '@/data/mediafixFacts.en-US.json';
import sourcesNl from '@/data/mediafixSources.nl-NL.json';
import storedNl from '@/data/mediafixFacts.nl-NL.json';
import sourcesNlBe from '@/data/mediafixSources.nl-BE.json';
import storedNlBe from '@/data/mediafixFacts.nl-BE.json';
import sourcesFrBe from '@/data/mediafixSources.fr-BE.json';
import storedFrBe from '@/data/mediafixFacts.fr-BE.json';

export interface MediaFact {
  key: string;
  label: string;
  url: string;
  abPrice: string | null;
  priceUnit: string | null;
  group: string;
  httpStatus?: number;
}

export interface Factbase {
  locale: string;
  origin: string;
  phone: string;
  currency?: string;
  generatedAt: string;
  source: string;
  global: {
    outputFormats: string;
    counterShortcode: string;
    bestpreisgarantie: boolean;
    hinweis: string;
  };
  mediaTypes: MediaFact[];
}

interface SourceEntry { key: string; label: string; slug: string; group: string; ldMatch?: string }
interface Sources {
  locale: string; origin: string; phone: string;
  pathPrefix?: string;
  currency?: string;
  extractor?: string;
  strictSingleFrom?: boolean;
  fromWords?: string[];
  proseTrap?: string[];
  units: Record<string, string | null>;
  mediaTypes: SourceEntry[];
}

const SOURCES: Record<string, Sources> = {
  'de-DE': sourcesDe as Sources,
  'de-AT': sourcesAt as Sources,
  'de-CH': sourcesChDe as Sources,
  'fr-CH': sourcesChFr as Sources,
  'fr-FR': sourcesFr as Sources,
  'it-IT': sourcesIt as Sources,
  'en-GB': sourcesGb as Sources,
  'en-US': sourcesUs as Sources,
  'nl-NL': sourcesNl as Sources,
  'nl-BE': sourcesNlBe as Sources,
  'fr-BE': sourcesFrBe as Sources,
};
const STORED: Record<string, Factbase> = {
  'de-DE': storedDe as Factbase,
  'de-AT': storedAt as Factbase,
  'de-CH': storedChDe as Factbase,
  'fr-CH': storedChFr as Factbase,
  'fr-FR': storedFr as Factbase,
  'it-IT': storedIt as Factbase,
  'en-GB': storedGb as Factbase,
  'en-US': storedUs as Factbase,
  'nl-NL': storedNl as Factbase,
  'nl-BE': storedNlBe as Factbase,
  'fr-BE': storedFrBe as Factbase,
};

export function loadStoredFacts(locale = 'de-DE'): Factbase | null {
  return STORED[locale] ?? null;
}

// ── Extraktion (identisch zu scripts/buildFactBase.mjs) ────────────────────────
function stripHtml(h: string): string {
  return h
    .replace(/<script[\s\S]*?<\/script>/gi, '').replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&')
    .replace(/&euro;/g, '€').replace(/&#8364;/g, '€').replace(/&#215;/g, 'x')
    .replace(/&pound;/g, '£').replace(/&#163;/g, '£')
    .replace(/\s+/g, ' ').trim();
}

// Währungs-Profile: Symbol-Erkennung, Zahlenformat, Anzeige.
const CURRENCY: Record<string, { symRe: string; num: string; display: (v: string) => string }> = {
  EUR: { symRe: '€', num: '[0-9]{1,4}(?:\\.[0-9]{3})*,[0-9]{2}', display: (v) => `${v} €` },
  CHF: { symRe: "CHF|Fr\\.?", num: "[0-9]{1,4}(?:['’][0-9]{3})*\\.[0-9]{2}", display: (v) => `CHF ${v}` },
  GBP: { symRe: '£', num: '[0-9]{1,4}(?:,[0-9]{3})*\\.[0-9]{2}', display: (v) => (parseFloat(v) < 1 ? `${Math.round(parseFloat(v) * 100)}p` : `£${v}`) },
};
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function formatPrice(value: string, currency = 'EUR'): string {
  return (CURRENCY[currency] || CURRENCY.EUR).display(value);
}

// "ab/from/à partir de/da"-Preis finden; DIY-Scanner-Kostenprosa verwerfen.
function extractPrice(text: string, src: Sources): string | null {
  const c = CURRENCY[src.currency || 'EUR'] || CURRENCY.EUR;
  const fromWords = src.fromWords ?? ['ab'];
  const proseTrap = src.proseTrap ?? ['Anschaffung', 'Scanner', 'teuer', 'aufwärts', 'kostet', 'Gerät'];
  const re = new RegExp(`(?:(?:${c.symRe})\\s*(${c.num})|(${c.num})\\s*(?:${c.symRe}))`, 'gi');
  const fromRe = new RegExp('(?:' + fromWords.map(esc).join('|') + ')', 'i');
  const trapRe = proseTrap.length ? new RegExp(proseTrap.map(esc).join('|'), 'i') : null;
  for (const mm of Array.from(text.matchAll(re))) {
    const idx = mm.index ?? 0;
    if (!fromRe.test(text.slice(Math.max(0, idx - 30), idx))) continue;
    if (trapRe && trapRe.test(text.slice(Math.max(0, idx - 48), idx))) continue;
    return mm[1] || mm[2];
  }
  return null;
}

// Englische Mediafix-Site (UK £ / US €): Betrag inkl. Pence ("17p") → Major-Dezimal "0.17".
function normEn(tok: string): string {
  tok = String(tok).trim();
  if (/p$/i.test(tok)) return (parseInt(tok, 10) / 100).toFixed(2);
  return parseFloat(tok.replace(/[£€$\s]/g, '').replace(',', '.')).toFixed(2);
}

// Extraktor für die englischsprachigen Sites (mediafix.co.uk £, mediafix.com €):
// JSON-LD nur bei Namens-Treffer (entry.ldMatch), sonst Hero "from <Symbol>X / Xp",
// sonst günstigste "<Symbol>X per …"-Staffelstufe. strict = nur bei genau einem "from"-Wert
// (US-Seiten teilen Cross-Sell-Blöcke; mehrere Werte = mehrdeutig → verwerfen).
function extractPriceEn(html: string, entry: SourceEntry, currency: string, strict: boolean): string | null {
  const sym = currency === 'GBP' ? '£' : '€';
  if (entry.ldMatch) {
    for (const b of Array.from(html.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi))) {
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
  const heroes = Array.from(text.matchAll(heroRe)).map((m) => normEn(m[1]));
  if (strict) {
    const distinct = Array.from(new Set(heroes));
    if (distinct.length === 1) return distinct[0];
    if (distinct.length > 1) return null;
  } else if (heroes.length) {
    return heroes[0];
  }
  const perRe = new RegExp(`${esc(sym)}\\s*([0-9]{1,3}[.,][0-9]{2})\\s*(?:per|each|/)`, 'gi');
  const pers = Array.from(text.matchAll(perRe)).map((m) => parseFloat(m[1].replace(',', '.')));
  if (pers.length) return Math.min(...pers).toFixed(2);
  return null;
}

async function fetchRaw(url: string): Promise<{ status: number; html: string }> {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; mediafix-factbase)' },
      signal: AbortSignal.timeout(12000),
      cache: 'no-store',
    });
    return { status: r.status, html: r.ok ? await r.text() : '' };
  } catch {
    return { status: -1, html: '' };
  }
}

// Mit begrenzter Parallelität (höflich zur eigenen Site) live crawlen.
export async function crawlLiveFacts(locale = 'de-DE'): Promise<MediaFact[]> {
  const src = SOURCES[locale];
  if (!src) return [];
  const results: MediaFact[] = new Array(src.mediaTypes.length);
  const CONC = 8;
  let i = 0;
  async function worker() {
    while (i < src.mediaTypes.length) {
      const idx = i++;
      const m = src.mediaTypes[idx];
      const url = `${src.origin}${src.pathPrefix ?? ''}/${m.slug}/`;
      const { status, html } = await fetchRaw(url);
      // Datenrettung ist immer individuell (Staffel simple/komplex × Kapazität) – nie ein ab-Preis.
      let abPrice: string | null = null;
      if (m.group !== 'datenrettung' && html) {
        abPrice = src.extractor === 'en'
          ? extractPriceEn(html, m, src.currency || 'EUR', !!src.strictSingleFrom)
          : extractPrice(stripHtml(html), src);
      }
      results[idx] = {
        key: m.key, label: m.label, url,
        abPrice, priceUnit: abPrice ? src.units[m.group] ?? null : null,
        group: m.group, httpStatus: status,
      };
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONC, src.mediaTypes.length) }, worker));
  return results;
}

export interface DriftChange { key: string; label: string; url: string; stored: string | null; live: string | null }
export interface DriftReport {
  locale: string;
  checkedAt: string;
  storedGeneratedAt: string | null;
  total: number;
  upToDate: boolean;
  changes: DriftChange[];
  unreachable: Array<{ key: string; label: string; status: number }>;
}

// Live gegen eingefrorene Basis prüfen. Meldet geänderte ab-Preise und nicht erreichbare Seiten.
export async function checkDrift(locale = 'de-DE'): Promise<DriftReport> {
  const stored = STORED[locale];
  const live = await crawlLiveFacts(locale);
  const storedByKey = new Map((stored?.mediaTypes ?? []).map((m) => [m.key, m]));

  const changes: DriftChange[] = [];
  const unreachable: DriftReport['unreachable'] = [];
  for (const l of live) {
    if (l.httpStatus !== undefined && (l.httpStatus < 200 || l.httpStatus >= 300)) {
      unreachable.push({ key: l.key, label: l.label, status: l.httpStatus });
      continue; // nicht erreichbar → nicht als Preisänderung werten
    }
    const s = storedByKey.get(l.key);
    const storedPrice = s?.abPrice ?? null;
    if ((storedPrice ?? null) !== (l.abPrice ?? null)) {
      changes.push({ key: l.key, label: l.label, url: l.url, stored: storedPrice, live: l.abPrice });
    }
  }
  return {
    locale,
    checkedAt: new Date().toISOString(),
    storedGeneratedAt: stored?.generatedAt ?? null,
    total: live.length,
    upToDate: changes.length === 0 && unreachable.length === 0,
    changes,
    unreachable,
  };
}

// ── Keyword → Medientyp-Fakt (für die spätere Prompt-Verdrahtung) ──────────────
function norm(s: string): string {
  return s.toLowerCase().replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[̀-ͯ]/g, '') // Akzente strippen: é→e, à→a, ì→i …
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// Alias-Tokens je Medientyp (DE/FR/IT/EN), um ein Seed-Keyword zuzuordnen. Nach norm() (akzentfrei).
const MATCH_TOKENS: Record<string, string[]> = {
  vhs: ['vhs'],
  videokassetten: ['videokassette', 'videokassetten', 'video kassette', 'videocassette', 'cassette video', 'cassettes video', 'video cassette', 'vcr', 'videoband', 'videobanden'],
  video8: ['video 8', 'video8'], hi8: ['hi8', 'hi 8'], digital8: ['digital8', 'digital 8'],
  minidv: ['minidv', 'mini dv'], 'vhs-c': ['vhs c', 'vhsc'], 's-vhs': ['s vhs', 'svhs'],
  betamax: ['betamax', 'betacam'], 'u-matic': ['u matic', 'umatic'], video2000: ['video 2000'],
  dvcam: ['dvcam'], super8: ['super 8', 'super8'], normal8: ['normal 8', 'normal8'],
  '16mm': ['16 mm', '16mm'],
  schmalfilme: ['schmalfilm', 'schmalfilme', 'cine film', 'pellicule', 'pellicules', 'smalfilm', 'smalfilms'],
  dias: ['dia', 'dias', 'diapositiv', 'diapositive', 'diapositives', 'slide', 'slides'],
  negative: ['negativ', 'negative', 'negatives', 'negatif', 'negatifs', 'negativi', 'negatief', 'negatieven'],
  fotos: ['foto', 'fotos', 'bilder', 'papierbilder', 'photo', 'photos', 'fotografie'],
  fotoalben: ['fotoalbum', 'fotoalben', 'album', 'albums photos', 'album photo', 'photo album', 'photo albums', 'album fotografici'],
  mittelformate: ['mittelformat', 'middenformaat', 'moyen format', 'medium format', 'medium formats', 'medio formato'],
  grossformate: ['grossformat', 'grossformate', 'grootformaat', 'grand format', 'large format', 'large formats', 'grande formato'],
  aps: ['aps film', 'aps'], instamatic: ['instamatic'],
  minox: ['minox'], panorama: ['panorama', 'panoramique', 'panoramaformaat'], pocket: ['pocketformat', 'pocket', 'pocketformaat'],
  halbformate: ['halbformat', 'halfformaat', 'demi format', 'half format'],
  sonderformate: ['sonderformat', 'speciale formaten', 'format special', 'formats speciaux', 'special format', 'formati speciali'],
  hasselblad: ['hasselblad'],
  musikkassetten: ['musikkassette', 'musikkassetten', 'audiokassette', 'tonkassette', 'cassettebandje', 'cassettebandjes', 'cassette audio', 'cassettes audio', 'audio cassette', 'musicassette', 'musicassetta'],
  tonbaender: ['tonband', 'tonbander', 'geluidsband', 'geluidsbanden', 'bande magnetique', 'bandes magnetiques', 'recording tape', 'reel to reel', 'nastro'],
  dat: ['dat kassette', 'dat tape'],
  'cd-dvd': ['cd', 'dvd'],
  dokumente: ['dokument', 'dokumente', 'akten', 'document'],
  visitenkarten: ['visitenkarte', 'visitenkarten', 'visitekaartje', 'visitekaartjes', 'carte de visite', 'cartes de visite', 'business card', 'business cards', 'biglietti da visita'],
  mikrofilme: ['mikrofilm', 'mikrofiche', 'microforme', 'microfilm', 'microfilms', 'microfiche'],
  archive: ['archiv', 'archive', 'archives', 'archieven', 'archivio', 'archivi'],
  'datenrettung-festplatte': ['datenrettung festplatte', 'festplatte datenrettung', 'festplatte', 'disque dur', 'hard drive', 'hard disk', 'recupero hard disk'],
  'datenrettung-usb': ['datenrettung usb', 'usb stick datenrettung', 'usb stick', 'cle usb', 'chiavetta usb', 'chiavetta'],
  'datenrettung-sd': ['datenrettung sd', 'sd karte datenrettung', 'sd karte', 'carte sd', 'sd card', 'scheda sd'],
};

export function getFactsForKeyword(seedKeyword: string, locale = 'de-DE'): MediaFact | null {
  const stored = STORED[locale];
  if (!stored) return null;
  const n = ` ${norm(seedKeyword)} `;
  let best: { key: string; score: number } | null = null;
  for (const [key, tokens] of Object.entries(MATCH_TOKENS)) {
    for (const t of tokens) {
      if (n.includes(` ${norm(t)} `) || n.includes(norm(t))) {
        const score = norm(t).length; // längster Treffer gewinnt (vhs-c vor vhs)
        if (!best || score > best.score) best = { key, score };
      }
    }
  }
  if (!best) return null;
  return stored.mediaTypes.find((m) => m.key === best!.key) ?? null;
}
