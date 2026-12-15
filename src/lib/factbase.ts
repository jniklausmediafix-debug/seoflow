// MEDIAFIX-Faktenbasis: Zugriff auf die eingefrorene JSON + Live-Drift-Check gegen mediafix.de.
// Die eingefrorene Basis entsteht via `node scripts/buildFactBase.mjs`; diese Lib liest sie zur
// Laufzeit (kein Netz) und kann sie auf Knopfdruck gegen die Live-Seiten validieren.
import sourcesDe from '@/data/mediafixSources.de-DE.json';
import storedDe from '@/data/mediafixFacts.de-DE.json';
import sourcesAt from '@/data/mediafixSources.de-AT.json';
import storedAt from '@/data/mediafixFacts.de-AT.json';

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

interface SourceEntry { key: string; label: string; slug: string; group: string }
interface Sources {
  locale: string; origin: string; phone: string;
  units: Record<string, string | null>;
  mediaTypes: SourceEntry[];
}

const SOURCES: Record<string, Sources> = {
  'de-DE': sourcesDe as Sources,
  'de-AT': sourcesAt as Sources,
};
const STORED: Record<string, Factbase> = {
  'de-DE': storedDe as Factbase,
  'de-AT': storedAt as Factbase,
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
    .replace(/\s+/g, ' ').trim();
}

// Erster echter "ab X,XX €"-Preis; DIY-Scanner-Kostenprosa wird verworfen.
function extractAbPrice(text: string): string | null {
  const matches = Array.from(text.matchAll(/ab\s*([0-9]{1,3}(?:\.[0-9]{3})*,[0-9]{2})\s*€/gi));
  for (const mm of matches) {
    const before = text.slice(Math.max(0, (mm.index ?? 0) - 45), mm.index ?? 0);
    if (/Anschaffung|Scanner|teuer|aufwärts|kostet|Gerät/i.test(before)) continue;
    return mm[1];
  }
  return null;
}

async function fetchText(url: string): Promise<{ status: number; text: string }> {
  try {
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; mediafix-factbase)' },
      signal: AbortSignal.timeout(12000),
      cache: 'no-store',
    });
    return { status: r.status, text: r.ok ? stripHtml(await r.text()) : '' };
  } catch {
    return { status: -1, text: '' };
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
      const url = `${src.origin}/${m.slug}/`;
      const { status, text } = await fetchText(url);
      const abPrice = text ? extractAbPrice(text) : null;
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
  return s.toLowerCase().replace(/ß/g, 'ss').replace(/ä/g, 'a').replace(/ö/g, 'o').replace(/ü/g, 'u')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}

// Alias-Tokens je Medientyp, um ein Seed-Keyword zuzuordnen.
const MATCH_TOKENS: Record<string, string[]> = {
  vhs: ['vhs'], videokassetten: ['videokassette', 'videokassetten', 'video kassette'],
  video8: ['video 8', 'video8'], hi8: ['hi8', 'hi 8'], digital8: ['digital8', 'digital 8'],
  minidv: ['minidv', 'mini dv'], 'vhs-c': ['vhs c', 'vhsc'], 's-vhs': ['s vhs', 'svhs'],
  betamax: ['betamax', 'betacam'], 'u-matic': ['u matic', 'umatic'], video2000: ['video 2000'],
  dvcam: ['dvcam'], super8: ['super 8', 'super8'], normal8: ['normal 8', 'normal8'],
  '16mm': ['16 mm', '16mm'], schmalfilme: ['schmalfilm', 'schmalfilme'],
  dias: ['dia', 'dias'], negative: ['negativ', 'negative'], fotos: ['foto', 'fotos', 'bilder', 'papierbilder'],
  fotoalben: ['fotoalbum', 'fotoalben', 'album'], mittelformate: ['mittelformat'],
  grossformate: ['grossformat', 'großformat'], aps: ['aps film', 'aps'], instamatic: ['instamatic'],
  minox: ['minox'], panorama: ['panorama'], pocket: ['pocketformat', 'pocket'],
  halbformate: ['halbformat'], sonderformate: ['sonderformat'], hasselblad: ['hasselblad'],
  musikkassetten: ['musikkassette', 'musikkassetten', 'audiokassette', 'tonkassette'],
  tonbaender: ['tonband', 'tonbander'], dat: ['dat kassette', 'dat'],
  'cd-dvd': ['cd', 'dvd'], dokumente: ['dokument', 'dokumente', 'akten'],
  visitenkarten: ['visitenkarte', 'visitenkarten'], mikrofilme: ['mikrofilm', 'mikrofiche'],
  archive: ['archiv', 'archive'],
  'datenrettung-festplatte': ['datenrettung festplatte', 'festplatte datenrettung', 'festplatte'],
  'datenrettung-usb': ['datenrettung usb', 'usb stick datenrettung', 'usb stick'],
  'datenrettung-sd': ['datenrettung sd', 'sd karte datenrettung', 'sd karte'],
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
