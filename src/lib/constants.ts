import constantsData from '@/data/mediafixConstants.json';

// Kuratierte, quellenbelegte technische Konstanten (VHS-Auflösung, PAL/NTSC, DVD-Kapazität,
// Schmalfilm-Bildraten, Baking-Temperatur …). Ziel: Der Generator nennt verifizierte Werte
// statt sie zu erfinden, und M6 markiert diese Zahlen nicht mehr als "unbelegt". Analog zur
// Preis-Faktenbasis (buildFactsSection). Inhärent variable Größen (Bitrate, Dateigröße) sind
// bewusst NICHT hinterlegt — dafür qualifiziert der Prompt eine Spanne.

type Region = 'all' | 'eu' | 'us';
interface ConstantEntry {
  id: string;
  label: string;
  value: string;
  source: string;
  regions: Region[];
  note?: string;
  match: string[];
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
