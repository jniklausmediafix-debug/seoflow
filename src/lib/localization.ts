import type { QualityCheck } from '@/types';

// ── M5: Lokalisierungsregeln je Markt ────────────────────────────────────────
// Die "sicheren" Felder (Währung, Anrede-Default, Schweizer ss) sind ableitbar und
// gefüllt. Die marktspezifischen Felder (quoteStyle, palDesignation, localCompetitors)
// sind Hauswissen — bewusst leer gelassen und von der Redaktion zu befüllen. Solange
// sie leer sind, lösen sie weder einen Prompt-Hinweis noch eine Prüfung aus.
export interface L10nRules {
  currencyCode: string;        // ISO: EUR / CHF / GBP
  currencySymbol: string;      // bevorzugtes Symbol im Markt
  forbiddenCurrency: string[]; // Symbole, die hier NICHT vorkommen dürfen
  noEszett: boolean;           // CH: niemals ß
  addressForm: string;         // Haus-Default-Anrede (konfigurierbar)
  // ── Marktspezifisch — BITTE BEFÜLLEN (sonst keine Wirkung): ──
  quoteStyle?: string;         // z. B. '„…"', '«…»', '« … »'
  palDesignation?: string;     // Video-/PAL-Standardbezeichnung im Markt
  localCompetitors?: string[]; // echte lokale Wettbewerber (OHNE Schwestermarken!)
}

// Schwestermarken von MEDIAFIX — NIE als Wettbewerber behandeln oder nennen.
// (scancorner.ch = CH, diafix.de = DE)
export const SISTER_BRANDS = ['scancorner', 'diafix'];

const EUR = (noEszett = false, addressForm = 'Sie (formell)'): L10nRules => ({
  currencyCode: 'EUR', currencySymbol: '€', forbiddenCurrency: ['CHF', '£', '$'], noEszett, addressForm,
});

export const LOCALE_L10N: Record<string, L10nRules> = {
  'de-DE': EUR(false, 'Sie (formell)'),
  'de-AT': EUR(false, 'Sie (formell)'),
  'de-CH': { currencyCode: 'CHF', currencySymbol: 'CHF', forbiddenCurrency: ['€', '£', '$'], noEszett: true, addressForm: 'Sie (formell)' },
  'en-GB': { currencyCode: 'GBP', currencySymbol: '£', forbiddenCurrency: ['€', 'CHF', '$'], noEszett: false, addressForm: 'formal "you"' },
  // en-US: MEDIAFIX-Preise in EUR (mediafix.com preist in €), aber $ ist die lokale
  // Marktwährung (DIY-Zubehör etc.) und darf im US-Text vorkommen — daher nicht sperren.
  'en-US': { currencyCode: 'EUR', currencySymbol: '€', forbiddenCurrency: ['CHF', '£'], noEszett: false, addressForm: 'formal "you"' },
  'nl-NL': EUR(false, 'u (formell)'),
  'nl-BE': EUR(false, 'u (formell)'),
  'fr-FR': EUR(false, 'vous (formell)'),
  'fr-BE': EUR(false, 'vous (formell)'),
  'fr-CH': { currencyCode: 'CHF', currencySymbol: 'CHF', forbiddenCurrency: ['€', '£', '$'], noEszett: false, addressForm: 'vous (formell)' },
  'it-IT': EUR(false, 'Lei (formell)'),
};

function rulesFor(locale: string): L10nRules {
  return LOCALE_L10N[locale] ?? LOCALE_L10N['de-DE'];
}

// Sichere, rein korrektheitsverbessernde Prompt-Hinweise (Preventiv-Teil von M5).
// BEWUSST OHNE Jahreszahl-Regel — die steht im Konflikt mit der bestehenden
// "Stand-Jahr"-Vorgabe in buildSystemBase und wird stattdessen nur als Prüflisten-
// Hinweis geführt (checkLocalization), bis die Richtung entschieden ist.
export function localizationPromptRules(locale: string): string {
  const r = rulesFor(locale);
  const lines = [
    `LOKALISIERUNG (${locale}) — zwingend:`,
    `- Preise/Beträge ausschließlich in ${r.currencyCode} (${r.currencySymbol}) angeben, keine andere Währung.`,
    `- Anrede durchgehend: ${r.addressForm}.`,
  ];
  if (r.noEszett) lines.push('- Schweizer Schreibweise: niemals "ß", immer "ss".');
  if (r.quoteStyle) lines.push(`- Anführungszeichen im Stil ${r.quoteStyle} verwenden.`);
  if (r.palDesignation) lines.push(`- Für den Videostandard im Markt die Bezeichnung "${r.palDesignation}" verwenden.`);
  if (r.localCompetitors?.length) {
    lines.push(`- Falls Wettbewerber thematisiert werden, nur echte lokale: ${r.localCompetitors.join(', ')}. scancorner und diafix sind MEDIAFIX-Schwestermarken und NIEMALS Wettbewerber.`);
  }
  return '\n\n' + lines.join('\n');
}

function snippetAround(text: string, needle: string): string {
  const i = text.indexOf(needle);
  if (i < 0) return '';
  const start = Math.max(0, i - 35);
  const end = Math.min(text.length, i + needle.length + 35);
  return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '');
}

// Detektiver Teil von M5: prüft den fertigen (bereits von Markup befreiten) Fließtext
// und meldet markierte Punkte für die Prüfliste in Schritt 5. Ändert NICHTS am Text.
export function checkLocalization(plainText: string, locale: string): QualityCheck[] {
  const r = rulesFor(locale);
  const out: QualityCheck[] = [];

  if (r.noEszett) {
    const cnt = (plainText.match(/ß/g) || []).length;
    if (cnt) out.push({
      category: 'localization', severity: 'warn',
      message: `Schweizer Markt: ${cnt}× „ß" im Text — in der Schweiz immer „ss".`,
      excerpt: snippetAround(plainText, 'ß'),
    });
  }

  for (const sym of r.forbiddenCurrency) {
    if (plainText.includes(sym)) out.push({
      category: 'localization', severity: 'warn',
      message: `Fremde Währung „${sym}" im ${locale}-Text — erwartet wird ${r.currencyCode} (${r.currencySymbol}).`,
      excerpt: snippetAround(plainText, sym),
    });
  }

  const now = new Date().getFullYear();
  for (const y of [now - 1, now, now + 1]) {
    const cnt = (plainText.match(new RegExp(`\\b${y}\\b`, 'g')) || []).length;
    if (cnt) out.push({
      category: 'localization', severity: 'info',
      message: `Jahreszahl „${y}" ${cnt}× im Fließtext — M5 empfiehlt evergreen (Jahr nur bei echten historischen Angaben).`,
      excerpt: snippetAround(plainText, String(y)),
    });
  }

  return out.slice(0, 10);
}

// HTML/Visual-Composer-Output in reinen Fließtext überführen (für die Prüfung).
export function htmlToPlainText(html: string): string {
  return html
    // Script/Style (inkl. JSON-LD-Schemas mit ISO-Datum) komplett raus — sonst würden
    // die Schema-Datumsangaben fälschlich als Jahreszahl im Fließtext gewertet.
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/\[[^\]]*\]/g, ' ')      // [vc_...]-Shortcodes
    .replace(/<[^>]+>/g, ' ')         // HTML-Tags
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&[a-z]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}
