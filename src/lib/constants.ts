import constantsData from '@/data/mediafixConstants.json';

// Kuratierte, quellenbelegte technische Konstanten (VHS-Auflösung, PAL/NTSC, DVD-Kapazität,
// Schmalfilm-Bildraten, Baking-Temperatur …). Ziel: Der Generator nennt verifizierte Werte
// statt sie zu erfinden, und M6 markiert diese Zahlen nicht mehr als "unbelegt". Analog zur
// Preis-Faktenbasis (buildFactsSection). Inhärent variable Größen (Bitrate, Dateigröße) sind
// bewusst NICHT hinterlegt — dafür qualifiziert der Prompt eine Spanne.

type Region = 'all' | 'eu' | 'us';
interface SourceRef { lang: 'de' | 'en'; url: string; }
interface ConstantEntry {
  id: string;
  label: string;
  value: string;
  source: string;
  regions: Region[];
  note?: string;
  match: string[];
  sources?: SourceRef[];
}

const ENTRIES = (constantsData.constants ?? []) as ConstantEntry[];

// Akzentfrei + klein, damit "à partir"/Umlaute matchen.
function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

// en-US = NTSC, alle anderen Märkte (DE/AT/CH/FR/IT/UK/NL/BE) = PAL.
function localeRegion(locale: string): Exclude<Region, 'all'> {
  return locale === 'en-US' ? 'us' : 'eu';
}

export function selectConstants(
  seedKeyword: string,
  cluster: { name?: string; keywords?: string[] } | undefined,
  locale: string,
): ConstantEntry[] {
  const haystack = norm([seedKeyword, cluster?.name ?? '', ...(cluster?.keywords ?? [])].join(' '));
  const region = localeRegion(locale);
  return ENTRIES.filter((e) => {
    const regionOk = e.regions.includes('all') || e.regions.includes(region);
    if (!regionOk) return false;
    return e.match.some((tok) => haystack.includes(norm(tok)));
  });
}

// Prompt-Block mit den relevanten Konstanten. Leerstring, wenn nichts passt.
export function buildConstantsSection(
  seedKeyword: string,
  cluster: { name?: string; keywords?: string[] } | undefined,
  locale: string,
): string {
  const sel = selectConstants(seedKeyword, cluster, locale);
  if (!sel.length) return '';
  const lines = ['VERIFIZIERTE TECHNISCHE KONSTANTEN (quellenbelegt — bei Nennung EXAKT diese Werte verwenden, in der Artikelsprache ausdrücken):'];
  for (const e of sel) {
    lines.push(`- ${e.label}: ${e.value}${e.note ? ` (${e.note})` : ''}`);
  }
  lines.push('REGEL: Nenne technische Zahlen (Auflösung, Bildrate, Kapazität, Temperatur) nur, wenn sie hier stehen — sonst keine harte Zahl erfinden.');
  lines.push('Für inhärent variable Werte (Bitrate, Dateigröße pro Stunde) nenne eine Spanne und kennzeichne sie als "je nach Qualität/Encoder", nicht als festen Wert.');
  // Region-Norm (PAL/NTSC): die hier gelistete Norm ist die der Zielregion. Verhindert, dass
  // ein US-Artikel PAL-Werte (576i/25) der eigenen Region zuordnet oder umgekehrt.
  if (sel.some((e) => e.id === 'pal-spec' || e.id === 'ntsc-spec')) {
    lines.push('Die oben gelistete Videonorm ist die der Zielregion — nenne primär diese. Eine andere Norm (PAL vs. NTSC) höchstens kurz als ausdrücklich gekennzeichneten Kontrast erwähnen, niemals der Zielregion zuordnen und ihre Werte nicht mit denen der Zielregion vermischen.');
  }
  return '\n' + lines.join('\n') + '\n';
}

// Kurze Wertliste für M6: diese Angaben sind hausgeprüft und dürfen NICHT als unbelegt
// gemeldet werden.
export function vettedConstantValues(
  seedKeyword: string,
  cluster: { name?: string; keywords?: string[] } | undefined,
  locale: string,
): string[] {
  return selectConstants(seedKeyword, cluster, locale).map((e) => `${e.label}: ${e.value}`);
}

// ── E-E-A-T: Quellen, Byline, Datum ──────────────────────────────────────────

function lang2(locale: string): string {
  return locale.slice(0, 2).toLowerCase();
}

// Verifizierte Referenzquellen zum Thema. Bevorzugt die Quelle in der Artikelsprache,
// sonst die englische (de/en sind kuratiert; für nl/fr/it dient Englisch als Fallback).
// Dedupliziert nach URL. Die URLs werden beim Generieren zusätzlich live geprüft.
export function selectSources(
  seedKeyword: string,
  cluster: { name?: string; keywords?: string[] } | undefined,
  locale: string,
): Array<{ url: string; label: string }> {
  const lg = lang2(locale);
  const seen = new Set<string>();
  const out: Array<{ url: string; label: string }> = [];
  for (const e of selectConstants(seedKeyword, cluster, locale)) {
    const srcs = e.sources ?? [];
    if (!srcs.length) continue;
    const pick = srcs.find((s) => s.lang === lg) ?? srcs.find((s) => s.lang === 'en') ?? srcs[0];
    if (!pick || seen.has(pick.url)) continue;
    seen.add(pick.url);
    out.push({ url: pick.url, label: e.label });
  }
  return out;
}

const EEAT_L10N: Record<string, { byline: string; updated: string; sources: string; dateLocale: string }> = {
  de: { byline: 'Von der MEDIAFIX-Redaktion', updated: 'Zuletzt aktualisiert am', sources: 'Quellen & weiterführende Informationen', dateLocale: 'de-DE' },
  en: { byline: 'By the MEDIAFIX editorial team', updated: 'Last updated', sources: 'Sources & further reading', dateLocale: 'en-US' },
  nl: { byline: 'Door de MEDIAFIX-redactie', updated: 'Laatst bijgewerkt op', sources: 'Bronnen & meer informatie', dateLocale: 'nl-NL' },
  fr: { byline: 'Par la rédaction MEDIAFIX', updated: 'Dernière mise à jour le', sources: 'Sources et informations complémentaires', dateLocale: 'fr-FR' },
  it: { byline: 'A cura della redazione MEDIAFIX', updated: 'Ultimo aggiornamento il', sources: 'Fonti e approfondimenti', dateLocale: 'it-IT' },
};

function eeatStrings(locale: string) {
  return EEAT_L10N[lang2(locale)] ?? EEAT_L10N.de;
}

function formatDate(isoDate: string, locale: string): string {
  const s = eeatStrings(locale);
  try {
    return new Date(isoDate).toLocaleDateString(s.dateLocale, { year: 'numeric', month: 'long', day: 'numeric' });
  } catch {
    return isoDate;
  }
}

// Sichtbare Autor-/Aktualitätszeile (E-E-A-T + CTR). Ehrlich: Organisations-Autorschaft
// (MEDIAFIX ist real), kein erfundener Personenname. VC-konform (schließt/öffnet Textblock
// wie buildExpertBox), damit es zwischen TOC und Inhalt passt.
export function buildBylineBlock(locale: string, isoDate: string): string {
  const s = eeatStrings(locale);
  const line = `${s.byline} · ${s.updated} ${formatDate(isoDate, locale)}`;
  return `[/vc_column_text][/vc_column][/vc_row]
[vc_row][vc_column][vc_column_text css=""]
<p class="mfx-byline" style="font-size:0.9em;color:#64748b;margin:0 0 1em">${line}</p>
[/vc_column_text][/vc_column][/vc_row]
[vc_row][vc_column][vc_column_text css=""]`;
}

// Sichtbarer Quellen-Block am Artikelende. Nur die (live geprüften) URLs werden gerendert.
export function buildSourcesBlock(
  locale: string,
  sources: Array<{ url: string; label: string }>,
): string {
  if (!sources.length) return '';
  const s = eeatStrings(locale);
  const items = sources
    .map((src) => `<li><a href="${src.url}" target="_blank" rel="noopener">${src.label} – ${hostOf(src.url)}</a></li>`)
    .join('\n');
  return `[vc_row][vc_column][vc_column_text css=""]
<div class="mfx-sources">
<h2 id="quellen">${s.sources}</h2>
<ul>
${items}
</ul>
</div>
[/vc_column_text][/vc_column][/vc_row]`;
}

function hostOf(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}
