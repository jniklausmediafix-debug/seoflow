import { NextRequest, NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import type { Cluster, SEOText, LocaleValue, LocaleConfig } from '@/types';
import { LOCALE_CONFIG } from '@/types';
import { parseClaudeJson } from '@/lib/parseJson';
import { getLocaleUrls, getLocaleDomain } from '@/lib/sitemap';
import { COMPONENT_CSS } from '@/lib/componentCss';
import { localizationPromptRules, checkLocalization, htmlToPlainText } from '@/lib/localization';
import { isContentCompetitor } from '@/lib/serpFilter';
import { getFactsForKeyword, loadStoredFacts, formatPrice } from '@/lib/factbase';
import { buildConstantsSection, vettedConstantValues, selectSources, buildBylineBlock, buildSourcesBlock } from '@/lib/constants';
import { classifyIntent, buildIntentSection, intentLabel } from '@/lib/intent';

// Verifizierte MEDIAFIX-Fakten als Prompt-Block. Nur echte ab-Preise/Formate aus der
// Faktenbasis — damit Claude keine Preise/Lieferzeiten mehr erfindet (M4).
function buildFactsSection(seedKeyword: string, locale: string): string {
  const fb = loadStoredFacts(locale);
  const fact = getFactsForKeyword(seedKeyword, locale);
  const formats = fb?.global.outputFormats ?? 'MP4 (Standard); auf Wunsch DVD, USB-Stick oder Download';
  const priceStr = fact?.abPrice ? formatPrice(fact.abPrice, fb?.currency) : '';
  // Sprachkorrektes "ab"-Wort je Locale — sonst leakt das deutsche "ab" in EN/NL/FR/IT-Texte
  // (z. B. "from ab 8.89 €" / "vanaf ab 6,99 €"). Claude nennt den Betrag mit diesem Prefix.
  const FROM_WORD: Record<string, string> = { de: 'ab', en: 'from', nl: 'vanaf', fr: 'à partir de', it: 'a partire da' };
  const fromW = FROM_WORD[locale.slice(0, 2)] ?? 'ab';
  const lines: string[] = ['VERIFIZIERTE MEDIAFIX-FAKTEN (NUR diese Werte verwenden — nichts hinzuerfinden):'];
  if (fact?.abPrice) {
    lines.push(`- Leistung: ${fact.label}`);
    lines.push(`- Preis: ${fromW} ${priceStr}${fact.priceUnit ? ' ' + fact.priceUnit : ''} — exakt diesen Betrag in der Artikelsprache als "${fromW} ${priceStr}" nennen, KEINE andere Zahl oder Preisspanne erfinden`);
  } else if (fact) {
    lines.push(`- Leistung: ${fact.label}`);
    lines.push('- Preis: kein fester ab-Preis (individuelles Angebot) — KEINE konkrete Preiszahl nennen, stattdessen auf kostenlose Beratung / individuelles Angebot verweisen');
  } else {
    lines.push('- Für dieses Thema liegt KEIN verifizierter MEDIAFIX-ab-Preis vor — nenne KEINE konkrete MEDIAFIX-Preiszahl, bleibe qualitativ oder verweise auf ein individuelles Angebot');
  }
  lines.push(`- Ausgabeformat: ${formats}`);
  if (fb?.global.bestpreisgarantie) lines.push('- MEDIAFIX gibt Bestpreisgarantie');
  lines.push('REGEL: Keine anderen konkreten MEDIAFIX-Preise, Lieferzeiten oder Zahlen nennen als die hier gelisteten. Fehlt etwas, qualitativ bleiben oder weglassen.');
  return '\n' + lines.join('\n') + '\n';
}

function getLocaleConfig(locale?: string): LocaleConfig {
  return LOCALE_CONFIG[locale as LocaleValue] ?? LOCALE_CONFIG['de-DE'];
}

const client = new Anthropic();

function findRelevantUrls(keywords: string[], urls: string[], limit = 12): string[] {
  const terms = keywords
    .join(' ')
    .toLowerCase()
    .split(/\s+/)
    .filter((t) => t.length > 3);

  if (!terms.length) return urls.slice(0, limit);

  return urls
    .map((url) => {
      const slug = url
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/\//g, ' ')
        .toLowerCase();
      const score = terms.reduce((s, t) => s + (slug.includes(t) ? 1 : 0), 0);
      return { url, score };
    })
    .filter((r) => r.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r) => r.url);
}

function buildLocaleStyleRules(locale: string): string {
  const rules: string[] = [];

  if (locale.startsWith('en')) {
    rules.push(
      'ENGLISCHE STILREGELN (zwingend):',
      '- Keine Em-Dashes (—) verwenden — stattdessen Kommas, Doppelpunkte oder neue Sätze. Em-Dashes gelten im EN-Raum als typisches KI-Signal.',
      '- Kein "delve", "crucial", "it\'s important to note", "game-changer", "landscape" — typische KI-Phrasen vermeiden',
    );
  }

  if (locale.startsWith('nl')) {
    rules.push(
      'NIEDERLÄNDISCHE STILREGELN (zwingend):',
      '- Keine Gedankenstriche (—) verwenden — stattdessen Kommas oder neue Sätze',
      "- Keine französischen Anführungszeichen («»): immer einfache Apostrophe (')",
      '- Doppelpunkte (:) in H2-Überschriften: maximal 1 pro Artikel erlaubt',
      '- Kein "Quelle:" am Ende von FAQ-Antworten',
    );
  }

  if (locale.startsWith('fr')) {
    rules.push(
      'FRANZÖSISCHE STILREGELN (zwingend):',
      '- Keine Gedankenstriche (—) verwenden — stattdessen Kommas oder neue Sätze',
      '- Keine englischen KI-Phrasen wie "guide complet", "pas à pas", "tout ce que vous devez savoir"',
      '- Kein "Source:" oder "Quelle:" am Ende von FAQ-Antworten',
    );
  }

  if (rules.length === 0) return '';
  return '\n\n' + rules.join('\n');
}

function buildSystemBase(locale: string, lc: LocaleConfig): string {
  const langInstruction = lc.contentLang !== 'Deutsch'
    ? `\n\nSPRACHE: Schreibe den GESAMTEN Content auf ${lc.contentLang}. Alle Fließtexte, Überschriften, FAQs, CTAs — konsequent auf ${lc.contentLang}. WordPress-Shortcodes [vc_row] und HTML-Attribute bleiben unverändert.`
    : '';

  const currentDate = new Date().toISOString().split('T')[0];

  return `AKTUELLES DATUM: ${currentDate} — Das aktuelle Jahr ist ${new Date().getFullYear()}. Verwende ausschließlich dieses Jahr für alle Zeitangaben, Statistiken, "Stand"-Angaben und Formulierungen wie "aktuell", "heute", "derzeit" im generierten Content. Niemals ein früheres oder späteres Jahr verwenden.

Du bist ein erfahrener SEO- und GEO-Texter für MEDIAFIX (Digitalisierung & Datenrettung). Du schreibst Texte auf ${lc.contentLang}, die echten Mehrwert liefern und von KI-Modellen wie ChatGPT, Perplexity und Google AI Overviews als zitierwürdige Quelle erkannt werden.

CONTENT-RICHTLINIEN (alle zwingend):
1. Suchintent dual abdecken: Ratgeber-Teil zuerst, Service-CTA am Ende — sowohl informational als auch kommerziell
2. Semantische Keywords natürlich einbauen: Hauptkeyword + Variationen + Long-Tail-Problemszenarien — keine mechanische Wiederholung
3. Konkret und spezifisch: Befehle, Prozentwerte, Produktnamen, Schwellenwerte — keine vagen Allgemeinaussagen (MEDIAFIX-Kostenangaben NUR laut den verifizierten MEDIAFIX-Fakten)
4. FAQ mit echten vollständigen Antworten: mindestens 5 Fragen mit substanziellem Inhalt
5. Externe Quellen sparsam verlinken: Maximal 3 externe Links pro Artikel, nur für quantitative Aussagen mit konkreten Zahlen oder Studiendaten. Format: <a href="URL" target="_blank" rel="noopener noreferrer">Quellentext</a>. Nur echte, erreichbare URLs verwenden.
6. Interne Verlinkungen vorschlagen: an relevanten Stellen auf verwandte MEDIAFIX-Servicepages hinweisen
7. Mindestens eine Schritt-für-Schritt-Anleitung pro Artikel (wo thematisch sinnvoll)
8. Alt-Texte keyword-relevant formulieren — kein generisches "Bild von..."
9. Direkte Antwort zuerst: erster Satz beantwortet Hauptfrage direkt (AI Direct Answer Signal)
10. keyTakeaways als 3-5 prägnante Fakten — direkt extrahierbar für AI-Snippets

MEDIAFIX-FAKTENTREUE (zwingend, hat Vorrang vor allem anderen):
- Konkrete MEDIAFIX-Preise, "ab"-Beträge, Lieferzeiten, Bearbeitungszeiten, Ausgabeformate und Garantien NUR nennen, wenn sie im Block "VERIFIZIERTE MEDIAFIX-FAKTEN" dieses Prompts stehen. Niemals eine solche Zahl erfinden, schätzen oder aus Wettbewerbertexten übernehmen.
- Fehlt ein Wert dort, bleibe qualitativ ("transparente Festpreise", "schnelle, sichere Bearbeitung", "individuelles Angebot") oder lass ihn weg. Lieber keine Zahl als eine falsche.
- Die Zahl der digitalisierten Medien wird separat per Zähler-Shortcode eingefügt — dafür keine eigene Zahl erfinden.

JSON-AUSGABEREGELN (strikt einhalten):
- Antworte AUSSCHLIESSLICH mit dem rohen JSON-Objekt, kein Text davor oder danach, keine Markdown-Codeblöcke
- Keine Anführungszeichen (") innerhalb von String-Werten — Guillemets («») oder einfache Anführungszeichen (') verwenden
- Keine echten Zeilenumbrüche innerhalb von String-Werten
- Keine Backslashes außer als JSON-Escape-Sequenz

HTML-AUSGABEREGELN (strikt einhalten):
- Keine Leerzeilen zwischen HTML-Tags — jeder Tag beginnt direkt in der nächsten Zeile nach dem vorherigen schließenden Tag
- Keine Leerzeilen zwischen WordPress-Shortcodes und HTML-Elementen
- Leerzeilen innerhalb von [vc_column_text]-Blöcken erzeugen in WordPress leere Absätze — konsequent vermeiden${langInstruction}${buildLocaleStyleRules(locale)}${localizationPromptRules(locale)}`;
}

function buildBlogMetaPrompt(seedKeyword: string, cluster: Cluster, voiceSection: string, lc: LocaleConfig): string {
  return `Erstelle hochoptimierte SEO-Metadaten für einen ${lc.contentLang}-sprachigen Blog-Artikel über: ${seedKeyword}
Keyword-Cluster: "${cluster.name}" | Keywords: ${cluster.keywords.slice(0, 20).join(', ')}
${voiceSection}

METADATEN-REGELN (strikt einhalten):

SEO-TITLE (max. 60 Zeichen):
- Haupt-Keyword in den ersten 30 Zeichen platzieren (Google fettet Keyword-Matches → höhere CTR)
- Konkreten Mehrwert hinzufügen: Zahl, Zeitangabe, "kostenlos", "schnell", "vollständig" o.ä.
- Wettbewerber-Titles aus den SERP-Daten analysieren: bewusst differenzieren — wenn alle "günstig" nutzen, setze auf "zuverlässig"; wenn alle Listen-Formate nutzen, setze auf Frage-Format
- Kein Keyword-Stuffing, kein generisches "Ratgeber" oder "Alles über"
- Suchintent erkennbar machen: informationale Absicht → "Wie...", "Was...", "X Methoden"; kommerzielle Absicht → "Jetzt...", "Kosten im Überblick"
- KEIN "Liste + Jahr"-Format (z.B. "10 Methoden 2025") — wirkt KI-generiert

SEO-DESCRIPTION (max. 155 Zeichen):
- Haupt-Keyword aus dem Title nochmals aufgreifen (fette Hervorhebung in Google)
- Sekundäres Keyword oder Long-Tail-Begriff aus dem Cluster einbauen
- Konkretes Versprechen oder Zahl nennen, die im Title noch fehlt
- Expliziter CTA am Ende: nicht "Erfahren Sie mehr" sondern "Jetzt lesen →", "Kostenlos prüfen →", "Alle Details hier →"
- Keine leeren Phrasen: "umfassender Ratgeber", "hier erfahren Sie alles" sind verboten

H1 (darf länger sein als Title, max. 80 Zeichen):
- Kann emotional ansprechender formuliert sein als der Title
- Darf Frageform nutzen oder ein konkretes Problem ansprechen
- Muss Haupt-Keyword enthalten, muss aber nicht 1:1 mit Title übereinstimmen

URL-SLUG: Haupt-Keyword, Bindestriche, keine Stopwörter, max. 60 Zeichen

KEYTAKEAWAYS: 4 prägnante Fakten als direkte Antworten — konkrete Zahlen/Werte bevorzugen, keine allgemeinen Aussagen

Antworte NUR mit diesem JSON (ausschließlich kurze Strings, kein Nesting):
{
  "seoTitle": "...",
  "seoDescription": "...",
  "h1": "...",
  "urlSlug": "...",
  "keyTakeaways": ["Fakt 1", "Fakt 2", "Fakt 3", "Fakt 4"]
}`;
}

function buildBlogHtmlPrompt(seedKeyword: string, cluster: Cluster, meta: { h1: string; keyTakeaways: string[] }, voiceSection: string, lc: LocaleConfig, relevantUrls: string[], primaryTarget?: string): string {
  const takeaways = (meta.keyTakeaways ?? []).join(', ');
  const targetLine = primaryTarget
    ? `\nWICHTIG — zentrale Leistungsseite: ${primaryTarget} mindestens ZWEIMAL an unterschiedlichen, thematisch passenden Stellen im Fließtext verlinken (natürlicher Ankertext, nicht erzwungen, nicht im MEDIAFIX-Block).`
    : '';
  const internalLinksSection = relevantUrls.length
    ? `\nINTERNE MEDIAFIX-LINKS (nur aus dieser Liste wählen, 2–4 Stück):
${relevantUrls.slice(0, 8).map(u => `- ${u}`).join('\n')}
Verlinke diese Seiten als echte HTML-Links (<a href="URL">natürlicher Ankertext</a>) an thematisch passenden Stellen im Fließtext — nicht im MEDIAFIX-Block.${targetLine}\n`
    : '';
  return `Schreibe einen vollständigen informativen Blog-Artikel auf ${lc.contentLang} für WordPress Visual Composer.

Thema: ${seedKeyword} | H1: "${meta.h1}"
Cluster: "${cluster.name}" | Keywords: ${cluster.keywords.slice(0, 20).join(', ')}
Key Facts: ${takeaways}
${voiceSection}
${internalLinksSection}
STIL: 80% informativer Ratgeber, 20% MEDIAFIX-Empfehlung am Ende. Kein Verkaufstext im Hauptteil.
GEO: Erster Satz beantwortet Hauptfrage direkt. Fachbegriffe definieren. Spezifische Zahlen.
MEDIAFIX: Experte für Digitalisierung und Datenrettung mit Millionen digitalisierten Medien (die genaue Zahl wird per Zähler-Shortcode eingefügt — keine eigene Zahl erfinden). Preise/Formate nur laut den verifizierten MEDIAFIX-Fakten.

AUSGABE: Nur WordPress-HTML-Quellcode — kein JSON, kein Markdown, keine FAQ, kein erklärender Text danach.

LÄNGENVORGABEN — Qualität vor Länge, keine Füllsätze:
- Orientiere dich an der Tiefe/Länge der Wettbewerber (Analysebasis im Kontext)
- Schreibe so ausführlich wie das Thema es erfordert — nicht kürzer, nicht länger
- 4–6 H2-Abschnitte + MEDIAFIX-Abschnitt (KEIN FAQ im HTML — wird separat ergänzt)
- Pro Abschnitt: so viele Wörter wie nötig für vollständige, nutzwertige Erklärung
- Mind. 1 Vergleichstabelle oder Schritt-Anleitung wo thematisch sinnvoll
- Artikel MUSS vollständig mit dem MEDIAFIX-Block und CTA-Button enden

STRUKTUR — H3-Unterüberschriften:
- Abschnitte mit mehr als ~250 Wörtern Fließtext MÜSSEN mit H3-Unterüberschriften gegliedert werden
- H3-Format: <h3 id="[slug]">[Unterüberschrift]</h3> — kurz, prägnant, keyword-nah
- Abschnitte unter ~150 Wörtern brauchen keine H3s
- H3s helfen der semantischen Indexierung und der Snippet-Extraktion durch KI-Systeme

ANTI-KI-MUSTER (zwingend vermeiden):
- Nicht jede H2 in exakt 2-3 H3 unterteilen — Struktur muss dem Inhalt folgen, nicht umgekehrt
- Nicht alle Themen auf einer Seite abhandeln — Keyword-Fokus halten
- Bullet-Listen: maximal 5 Punkte, unterschiedliche Länge, unterschiedliche Satzstruktur
- Keine sich wiederholenden oder inhaltlich leeren Phrasen

KEYWORD-VORGABEN:
- Das Haupt-Keyword oder direkte Varianten in mindestens 3 von 6 H2-Überschriften
- Keyword natürlich in den ersten 100 Wörtern nennen

QUELLENANGABEN (wichtig — immer als klickbare Links):
- Alle quantitativen Aussagen mit einem HTML-Link belegen: <a href="URL" target="_blank" rel="noopener noreferrer">Quellentext</a>
- Geeignete Quellen: Hersteller-Dokumentation (Seagate, WD, Samsung, Toshiba), IDEMA, NVMe Express, Bitkom, BSI, Fraunhofer, IEEE, University-Studien
- Nur echte, erreichbare URLs verwenden — keine erfundenen Links
- Für MEDIAFIX-eigene Erfahrungswerte: "nach unserer Erfahrung aus über X Mio. Aufträgen" (kein Link nötig)
- Keine unbelegten Prozentzahlen oder Zeitangaben ohne Quellenlink

FORMAT — NUR Artikelinhalt, KEIN Inhaltsverzeichnis und KEINE FAQ (werden automatisch eingefügt):
[vc_row][vc_column][vc_column_text css=""]
<strong>[1-2 Sätze fettgedruckter Teaser]</strong>

<hr />

<h2 id="[slug1]">[Abschnitt 1 — Keyword im Titel]</h2>
[280-400 Wörter. Tabellen, Listen, konkrete Details.]

[Für nummerierte Schritt-Abschnitte — EXAKT dieses Muster, WICHTIG: [vc_column_text] VOR dem [vc_row_inner] schließen:]
[/vc_column_text][vc_row_inner][vc_column_inner width="1/6"][vc_column_text css=""]
<p style="text-align: center;"><span style="font-size: 40px; color: #90ad25; font-weight: 800;">1</span></p>
[/vc_column_text][/vc_column_inner][vc_column_inner width="5/6"][vc_column_text css=""]
<strong>Schritt-Titel:</strong> Beschreibung mit praktischem Hinweis (2-3 Sätze).
[/vc_column_text][/vc_column_inner][/vc_row_inner][vc_row_inner][vc_column_inner width="1/6"][vc_column_text css=""]
<p style="text-align: center;"><span style="font-size: 40px; color: #90ad25; font-weight: 800;">2</span></p>
[/vc_column_text][/vc_column_inner][vc_column_inner width="5/6"][vc_column_text css=""]
<strong>Schritt-Titel:</strong> Beschreibung.
[/vc_column_text][/vc_column_inner][/vc_row_inner][vc_column_text css=""]
[weiterer Inhalt nach den Schritten...]

[Infoboxen:] [vc_message message_box_color="grey" css=""]Inhalt[/vc_message]
[Vergleiche:] <ul class="advantages"><li>Vorteil</li></ul> / <ul class="disadvantages"><li>Nachteil</li></ul>

<h2 id="mediafix">Wann lohnt sich professionelle Hilfe?</h2>
[Natürliche MEDIAFIX-Empfehlung, 80 Wörter]
MEDIAFIX hat Erfahrung aus über [mf-counter show="media" round="on"] Millionen digitalisierten Medien.

Haben Sie Fragen? Tel.: [cgv telefon_kundenservice]
Mo-Do [cgv öffnungszeiten1] | Fr [cgv öffnungszeiten2]

<a class="button" href="https://mediafix.de/">[passender CTA-Text]</a>
[/vc_column_text][/vc_column][/vc_row]

PFLICHT-STRUKTUR (wird automatisch geprüft — Fehlen bricht TOC und FAQ-Injektion):
1. <strong>[Teaser]</strong> direkt am Artikelanfang
2. <hr /> unmittelbar nach dem Teaser — NICHT weglassen, NICHT verschieben
3. Alle H2-Überschriften mit id-Attribut: <h2 id="[kebab-slug]">
4. Letzter H2 MUSS exakt lauten: <h2 id="mediafix"> — kein anderes id, kein anderer Text davor
5. Artikel endet mit: <a class="button" href="https://mediafix.de/">...</a>[/vc_column_text][/vc_column][/vc_row]`;
}

function buildServiceMetaPrompt(seedKeyword: string, cluster: Cluster, voiceSection: string, lc: LocaleConfig): string {
  return `Erstelle hochoptimierte SEO-Metadaten auf ${lc.contentLang} für eine Service-/Landingpage über: ${seedKeyword}
Keyword-Cluster: "${cluster.name}" | Keywords: ${cluster.keywords.slice(0, 20).join(', ')}
${voiceSection}

METADATEN-REGELN (strikt einhalten):

SEO-TITLE (max. 60 Zeichen):
- Haupt-Keyword in den ersten 30 Zeichen — Google fettet Matches, das steigert die CTR direkt
- Transaktionalen Mehrwert hinzufügen: den verifizierten ab-Preis (falls vorhanden, z.B. "ab 9,99 €"), "schnell", "professionell", Garantie — KEINE erfundene Preisspanne
- Wettbewerber-Titles aus den SERP-Daten analysieren: welches Muster dominiert? Davon abweichen
- Kein Keyword-Stuffing, kein generisches "Service" oder "Dienstleistung" als Füllwort
- Lokalen oder kommerziellen Intent klar signalisieren

SEO-DESCRIPTION (max. 155 Zeichen):
- Haupt-Keyword aufgreifen (fette Hervorhebung in der SERP steigert Klickrate)
- Konkretes USP nennen, das im Title nicht steht: Reaktionszeit, Preisvorteil, Erfahrungswert, Garantie
- Sekundäres Keyword oder Standort-Begriff einbauen wenn relevant
- Starker CTA am Ende: "Jetzt Angebot anfragen →", "Kostenlose Beratung →", "Direkt beauftragen →"
- Verboten: "Erfahren Sie mehr", "Klicken Sie hier", "umfangreiche Lösungen"

H1 (max. 70 Zeichen, darf anders formuliert sein als Title):
- Darf eine konkrete Kundennutzen-Aussage sein: "X Problem? Wir lösen es in Y Stunden"
- Muss Haupt-Keyword enthalten, kann aber emotionaler oder spezifischer sein als der Title

URL-SLUG: Haupt-Keyword, Bindestriche, keine Stopwörter, max. 60 Zeichen

KEYTAKEAWAYS: 4 konkrete Service-Fakten — Erfahrungswerte, Garantien, Ausgabeformate; eine Preisangabe NUR als verifizierter ab-Preis aus den Fakten, sonst keine Preiszahl

Antworte NUR mit diesem JSON (kurze Strings, kein Nesting):
{
  "seoTitle": "...",
  "seoDescription": "...",
  "h1": "...",
  "urlSlug": "...",
  "keyTakeaways": ["Fakt 1", "Fakt 2", "Fakt 3", "Fakt 4"]
}`;
}

function buildServiceContentPrompt(seedKeyword: string, contentType: string, cluster: Cluster, meta: Pick<SEOText, 'h1' | 'keyTakeaways'>, voiceSection: string, lc: LocaleConfig): string {
  return `Schreibe den Textinhalt auf ${lc.contentLang} für eine ${contentType}-Seite über: ${seedKeyword}
H1: "${meta.h1}" | Keywords: ${cluster.keywords.slice(0, 20).join(', ')}
Key Facts: ${(meta.keyTakeaways ?? []).join(', ')}
${voiceSection}

GEO: Erster Satz beantwortet Hauptfrage direkt. Spezifische Zahlen. Fachbegriffe definieren.

Antworte EXAKT in diesem Format mit den Trennzeichen (kein JSON, kein Markdown):

###INTRO###
[150-200 Wörter. Erster Satz = direkte Antwort auf die Hauptfrage.]

###USP###
[USP 1: konkreter messbarer Vorteil]

###USP###
[USP 2]

###USP###
[USP 3]

###USP###
[USP 4]

###USP###
[USP 5]

###PREISE###
[120-160 Wörter. Nenne als konkreten Preis AUSSCHLIESSLICH den verifizierten MEDIAFIX-ab-Preis aus den Fakten (falls vorhanden) — keine erfundenen Spannen. Liegt kein ab-Preis vor, bleibe qualitativ ("transparente Festpreise", "individuelles Angebot", kostenlose Beratung). 3-4 preisbeeinflussende Faktoren.]

###HOW###
[150-200 Wörter. 4-5 Schritte mit je einem praktischen Hinweis.]

###URSACHEN###
[150-200 Wörter. Sachlich, Fachbegriffe definieren.]

###FAQ_FRAGE###
[Conversational Query wie in ChatGPT/Perplexity]
###FAQ_ANTWORT###
[60-90 Wörter direkte Antwort mit konkreten Infos]

###FAQ_FRAGE###
[Frage 2]
###FAQ_ANTWORT###
[Antwort 2]

###FAQ_FRAGE###
[Frage 3]
###FAQ_ANTWORT###
[Antwort 3]

###FAQ_FRAGE###
[Frage 4]
###FAQ_ANTWORT###
[Antwort 4]

###FAQ_FRAGE###
[Frage 5]
###FAQ_ANTWORT###
[Antwort 5]

###IMAGE###
Position: Nach der Einleitung
Beschreibung: [Was zeigt das Bild konkret?]
AltText: [SEO-optimierter Alt-Text, max. 120 Zeichen]
Firefly: [English Firefly prompt: subject, style, lighting, background]

###IMAGE###
Position: Im Hauptteil
Beschreibung: [...]
AltText: [...]
Firefly: [...]

###IMAGE###
Position: Vor dem CTA
Beschreibung: [...]
AltText: [...]
Firefly: [...]

###CTA###
[60-80 Wörter. Konkreter nächster Schritt mit Zeitrahmen.]`;
}

// ── TOC + FAQ builder (server-side, data-driven) ─────────────────────────────

function estimateReadTime(html: string): number {
  const text = html
    .replace(/\[[^\]]+\]/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = text.split(' ').filter(w => w.length > 1).length;
  return Math.max(3, Math.round(words / 220));
}

// Single-Open-Akkordeon für die nativen <details>-FAQ-Items (article-faq).
// Beim Öffnen eines Items werden die übrigen geschlossen. Ohne JS bleibt die
// FAQ voll funktionsfähig (natives <details>), das Script ist reine Zutat.
const FAQ_JS = Buffer.from(
  `<script>document.addEventListener('toggle',function(e){var d=e.target;if(!d.matches||!d.matches('.article-faq .faq-item')||!d.open)return;d.parentNode.querySelectorAll('.faq-item[open]').forEach(function(o){if(o!==d)o.open=false;});},true);</script>`,
  'utf8'
).toString('base64');


function cleanArticleHtml(html: string): string {
  const delimIdx = html.indexOf('###');
  let text = delimIdx > 0 ? html.slice(0, delimIdx) : html;

  // Markdown-Überschriften entfernen
  text = text.replace(/^#{1,6}\s+/gm, '');

  // Leerzeilen zwischen HTML-Tags entfernen — WP rendert \n\n als leere <p>-Tags
  text = text.replace(/>\s*\n(\s*\n)+\s*</g, '>\n<');

  // Leerzeilen zwischen schließendem Tag und Shortcode / zwischen Shortcodes
  text = text.replace(/\]\s*\n(\s*\n)+\s*\[/g, ']\n[');
  text = text.replace(/\]\s*\n(\s*\n)+\s*</g, ']\n<');
  text = text.replace(/>\s*\n(\s*\n)+\s*\[/g, '>\n[');

  // Verbleibende 3+ Leerzeilen auf max. eine reduzieren
  text = text.replace(/\n{3,}/g, '\n\n');

  return text.trim();
}

function extractH2s(html: string): Array<{ id: string; text: string }> {
  const results: Array<{ id: string; text: string }> = [];
  const re = /<h2[^>]*\sid="([^"]+)"[^>]*>([\s\S]*?)<\/h2>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) !== null) {
    const text = m[2].replace(/<[^>]+>/g, '').trim();
    if (text) results.push({ id: m[1], text });
  }
  return results;
}

function buildTocHtml(headings: Array<{ id: string; text: string }>, faqCount: number, lc: LocaleConfig, readMins: number): string {
  const items = headings.map(
    (h) => `  <li><a href="#${h.id}">${h.text}</a></li>`
  );
  if (faqCount > 0) {
    items.push(`  <li><a href="#faq">${lc.faqHeadline}</a></li>`);
  }
  return `<nav class="article-component article-toc" aria-labelledby="toc-title">
<div class="component-heading">
<h2 id="toc-title" class="component-title">${lc.tocTitle}</h2>
</div>
<ol>
${items.join('\n')}
</ol>
</nav>`;
}

function buildFaqHtml(faq: Array<{ question: string; answer: string }>, lc: LocaleConfig): string {
  if (!faq.length) return '';
  // Natives <details>-Akkordeon (article-faq). Schema.org-Microdata bleibt
  // erhalten (zusätzlich zum FAQPage-JSON-LD), damit die SEO/GEO-Signale
  // gegenüber der alten mf-faq nicht schwächer werden. Erstes Item offen.
  const items = faq.map((f, i) => `<details class="faq-item"${i === 0 ? ' open=""' : ''} itemscope itemprop="mainEntity" itemtype="https://schema.org/Question"><summary itemprop="name">${f.question}</summary>
<div class="faq-answer" itemscope itemprop="acceptedAnswer" itemtype="https://schema.org/Answer"><div itemprop="text">${f.answer}</div></div>
</details>`).join('');

  return `<section id="faq" class="article-component article-faq" aria-labelledby="faq-title" itemscope itemtype="https://schema.org/FAQPage">
<div class="component-heading">
<h2 id="faq-title" class="component-title">${lc.faqHeadline}</h2>
</div>
<div class="faq-list">${items}</div>
</section>`;
}

// Zitat-/Testimonial-Box (mfx-tm) — ersetzt die frühere Expertenbox.
// Leere Vorlage nach RTF-Referenz, wird redaktionell befüllt (Personenfoto,
// Zitat, Name, Position). Bewusst KEIN KI-generierter Inhalt. Das dekorative
// quote.png wird automatisch aus der Mediathek der jeweiligen Länder-Domain
// gezogen (alle Domains: /wp-content/uploads/2026/07/quote.png).
// Platzhalter-Beschriftungen der (manuell befüllten) Testimonial-Box je Sprache.
// Die Box enthält bewusst keinen KI-Text — aber die Hinweis-Labels müssen zum Markt
// passen, sonst stehen deutsche Platzhalter ("Position bei MEDIAFIX") in IT/FR/NL-Artikeln.
const TM_LABELS: Record<string, { quote: string; name: string; role: string; photo: string }> = {
  German:  { quote: 'Zitat hier einfügen …',      name: 'Name', role: 'Position bei MEDIAFIX', photo: 'HIER BILD-URL EINFÜGEN' },
  English: { quote: 'Insert quote here …',        name: 'Name', role: 'Position at MEDIAFIX',   photo: 'INSERT IMAGE URL HERE' },
  Dutch:   { quote: 'Citaat hier invoegen …',     name: 'Naam', role: 'Functie bij MEDIAFIX',   photo: 'VOEG HIER DE AFBEELDINGS-URL IN' },
  French:  { quote: 'Insérer la citation ici …',  name: 'Nom',  role: 'Poste chez MEDIAFIX',    photo: "INSÉRER L'URL DE L'IMAGE ICI" },
  Italian: { quote: 'Inserire qui la citazione …', name: 'Nome', role: 'Ruolo presso MEDIAFIX',  photo: "INSERIRE QUI L'URL DELL'IMMAGINE" },
};

function buildExpertBox(_bio: string, lc: LocaleConfig, domain: string): string {
  const quoteMark = `${domain}/wp-content/uploads/2026/07/quote.png`;
  const t = TM_LABELS[lc.languageName] ?? TM_LABELS.German;
  return `[/vc_column_text][/vc_column][/vc_row]
[vc_row][vc_column][vc_column_text css=""]
<div class="mfx-tm">
<div class="mfx-tm__card">
<div class="mfx-tm__photo"><img src="${t.photo}" alt="${t.name}" /></div>
<div class="mfx-tm__content">
<div class="mfx-tm__mark" aria-hidden="true"><img src="${quoteMark}" alt="" width="118" height="94" /></div>
<p class="mfx-tm__quote">${t.quote}</p>
<p class="mfx-tm__name">${t.name}</p>
<p class="mfx-tm__role">${t.role}</p>
</div>
</div>
</div>
[/vc_column_text][/vc_column][/vc_row]
[vc_row][vc_column][vc_column_text css=""]`;
}

function vcImageBlock(img?: { altText?: string; fireflyPrompt?: string }): string {
  const alt = img?.altText ?? '';
  const firefly = img?.fireflyPrompt ?? '';
  return [
    `[/vc_column_text][/vc_column][/vc_row]`,
    firefly ? `<!-- Firefly Prompt: ${firefly} -->` : '',
    `[vc_row][vc_column][vc_single_image image="" img_size="full" alignment="center" css="" alt="${alt}"][/vc_column][/vc_row]`,
    `[vc_row][vc_column][vc_column_text css=""]`,
  ].filter(Boolean).join('\n');
}

function removeEmptyVcBlocks(html: string): string {
  let out = html;
  // Leere [vc_column_text ...][/vc_column_text]-Blöcke entfernen
  out = out.replace(/\[vc_column_text[^\]]*\]\s*\[\/vc_column_text\]/g, '');
  // Leere [vc_row][vc_column][/vc_column][/vc_row]-Blöcke entfernen
  out = out.replace(/\[vc_row[^\]]*\]\s*\[vc_column[^\]]*\]\s*\[\/vc_column\]\s*\[\/vc_row\]/g, '');
  // Aufeinderfolgende Leerzeilen normalisieren
  out = out.replace(/\n{3,}/g, '\n\n');
  return out;
}

// ── Shell-Transformationen (NUR Darstellung — Artikeltext bleibt unverändert) ─
// Infobox: el_class="mf-info" ergänzen, damit das MEDIAFIX-Box-CSS greift.
// (Klasse statt der nicht wiederholbaren #info-ID → beliebig viele Boxen pro Seite.)
function addInfoboxClass(html: string): string {
  return html.replace(/\[vc_message\b([^\]]*)\]/g, (full, attrs) => {
    if (/\bel_class=/.test(attrs)) return full; // schon gesetzt → nicht anfassen
    return `[vc_message${attrs} el_class="mf-info"]`;
  });
}

// Steps: die vc_row_inner-Spalten (große grüne Zahl) in die mf-steps-Timeline
// umbauen. WICHTIG: erst NACH dem HowTo-Schema-Build aufrufen, damit dessen
// Parser (extractHowToSteps) noch das originale vc_row_inner-Markup sieht.
// Der Textinhalt der 5/6-Spalte wird 1:1 übernommen.
function transformSteps(html: string): string {
  const runRe = /(?:\[vc_row_inner\][\s\S]*?\[\/vc_row_inner\]\s*)+/g;
  return html.replace(runRe, (run) => {
    if (!run.includes('font-size: 40px')) return run; // nur Step-Runs anfassen
    const blockRe = /\[vc_row_inner\]([\s\S]*?)\[\/vc_row_inner\]/g;
    const steps: string[] = [];
    let m: RegExpExecArray | null;
    while ((m = blockRe.exec(run)) !== null) {
      const block = m[1];
      const numMatch = block.match(/font-size:\s*40px[\s\S]*?>\s*(\d+)\s*</);
      const contentMatch = block.match(
        /width="5\/6"\]\[vc_column_text[^\]]*\]([\s\S]*?)\[\/vc_column_text\]/
      );
      if (!contentMatch) return run; // unerwartete Struktur → nichts verändern
      const num = numMatch ? numMatch[1] : String(steps.length + 1);
      const content = contentMatch[1].trim();
      steps.push(
        `  <div class="mf-step">\n` +
        `    <div class="mf-step__num">${num}</div>\n` +
        `    <div class="mf-step__content">${content}</div>\n` +
        `  </div>`
      );
    }
    if (!steps.length) return run;
    return `[vc_column_text css=""]\n<div class="mf-steps">\n${steps.join('\n')}\n</div>\n[/vc_column_text]`;
  });
}

// Leere-Block-Fix: Visual Composer wickelt losen Inhalt (HTML-Kommentare,
// Whitespace) ZWISCHEN zwei Rows in leere Textblöcke ein. Diese Funktion sorgt
// dafür, dass [/vc_row] und [vc_row] direkt aneinanderstoßen — entfernt dabei
// die losen Firefly-Kommentare und Zwischen-Whitespace. Nur Struktur, kein Text.
function normalizeVcRows(html: string): string {
  return html.replace(
    /\[\/vc_row\]\s*(?:<!--[\s\S]*?-->\s*)*\[vc_row\b/g,
    '[/vc_row][vc_row'
  );
}

function injectTocAndFaq(
  html: string,
  faq: Array<{ question: string; answer: string }>,
  lc: LocaleConfig,
  images: Array<{ position: string; altText: string; fireflyPrompt: string }> = [],
  expertBio?: string,
  domain = 'https://mediafix.de',
  bylineBlock = '',
  sourcesBlock = ''
): string {
  const headings = extractH2s(html);
  const toc = buildTocHtml(headings, faq.length, lc, estimateReadTime(html));

  // 1. Byline (E-E-A-T) + TOC + optionale Testimonial-Box nach <hr />
  const expertBlock = expertBio ? `\n\n${buildExpertBox(expertBio, lc, domain)}` : '';
  let result = html.replace('<hr />', `<hr />\n\n${bylineBlock}${toc}${expertBlock}`);

  // 2. Bild 1 nach <hr /> + TOC (vor erster H2)
  const img1 = images[0];
  if (img1) {
    result = result.replace(/(<h2\s+id="[^"]+">)/, `${vcImageBlock(img1)}\n$1`);
  }

  // 3. Bild 2 nach der 3. H2-Überschrift
  const img2 = images[1];
  if (img2) {
    let h2Count = 0;
    result = result.replace(/<h2\s+id="[^"]+">/g, (match) => {
      h2Count++;
      if (h2Count === 3) return `${vcImageBlock(img2)}\n${match}`;
      return match;
    });
  }

  // 4. FAQ + Bild 3 vor <h2 id="mediafix">
  const img3 = images[2];
  const faqHtml = faq.length > 0 ? buildFaqHtml(faq, lc) : '';
  const img3Block = img3 ? `${vcImageBlock(img3)}\n` : '';
  result = result.replace(
    /<h2[^>]*id="mediafix"[^>]*>/,
    `${faqHtml}\n\n${img3Block}<h2 id="mediafix">`
  );

  // 5. Quellen-Block (E-E-A-T) am Artikelende, danach der JS-Block (FAQ-Akkordeon)
  if (sourcesBlock) result += `\n\n${sourcesBlock}`;
  result += `\n[vc_row][vc_column][vc_raw_html]${FAQ_JS}[/vc_raw_html][/vc_column][/vc_row]`;

  return result;
}

// ── Schema.org server-seitig (Node.js Buffer — korrekte UTF-8 Base64, kein btoa-Bug) ─
function encodeSchemaBlock(obj: object): string {
  const json = JSON.stringify(obj, null, 2);
  const script = `<script type="application/ld+json">\n${json}\n</script>`;
  const b64 = Buffer.from(script, 'utf8').toString('base64');
  return `[vc_row][vc_column][vc_raw_html css=""]${b64}[/vc_raw_html][/vc_column][/vc_row]`;
}

function buildBlogSchemas(
  h1: string,
  seoDescription: string,
  faq: Array<{ question: string; answer: string }>,
  isoDate: string,
  articleHtml: string,
  lc: LocaleConfig,
  locale?: string,
  sourceUrls: string[] = []
): string {
  const blocks: string[] = [];
  const domain = getLocaleDomain(locale ?? 'de-DE');

  // FAQPage
  if (faq.length > 0) {
    blocks.push(encodeSchemaBlock({
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: faq.map((f) => ({
        '@type': 'Question',
        name: f.question,
        acceptedAnswer: { '@type': 'Answer', text: f.answer },
      })),
    }));
  }

  // HowTo — automatisch aus Step-Blöcken extrahiert
  const howToBlock = buildHowToSchema(articleHtml);
  if (howToBlock) blocks.push(howToBlock);

  // BlogPosting — mit E-E-A-T-Signalen: Sprache, Autor/Publisher, Daten und (wenn vorhanden)
  // belegten Fachquellen als citation.
  blocks.push(encodeSchemaBlock({
    '@context': 'https://schema.org',
    '@type': 'BlogPosting',
    headline: h1,
    description: seoDescription,
    inLanguage: locale ?? 'de-DE',
    datePublished: isoDate,
    dateModified: isoDate,
    author: {
      '@type': 'Person',
      name: 'Artem Honcharenko',
      jobTitle: lc.expertJobTitle,
      worksFor: { '@type': 'Organization', name: 'MEDIAFIX', url: domain },
    },
    publisher: { '@type': 'Organization', name: 'MEDIAFIX', url: domain },
    ...(sourceUrls.length ? { citation: sourceUrls.map((url) => ({ '@type': 'CreativeWork', url })) } : {}),
  }));

  return blocks.join('\n');
}

// ── HowTo-Schema: Step-Blöcke aus VC-HTML extrahieren ────────────────────────
// Erkennt das [vc_row_inner]-Muster mit nummerierten Spans und <strong>Titel:</strong>
function extractHowToSteps(html: string): Array<{ name: string; text: string }> {
  const steps: Array<{ name: string; text: string }> = [];
  // Jeder Step-Block: [vc_row_inner]...[/vc_row_inner]
  const rowInnerRe = /\[vc_row_inner\]([\s\S]*?)\[\/vc_row_inner\]/g;
  let m: RegExpExecArray | null;
  while ((m = rowInnerRe.exec(html)) !== null) {
    const block = m[1];
    // Muss eine Schrittnummer enthalten (font-size: 40px)
    if (!block.includes('font-size: 40px')) continue;
    // Inhaltsspalte (5/6): Text nach dem zweiten [vc_column_text]
    const contentCol = block.match(/width="5\/6"\]\[vc_column_text[^\]]*\]([\s\S]*?)\[\/vc_column_text\]/);
    if (!contentCol) continue;
    const inner = contentCol[1].trim();
    // Titel aus <strong>Titel:</strong>
    const titleMatch = inner.match(/<strong>([^<]+?):?<\/strong>/);
    const name = titleMatch ? titleMatch[1].replace(/:$/, '').trim() : `Schritt ${steps.length + 1}`;
    // Volltext ohne HTML-Tags
    const text = inner.replace(/<[^>]+>/g, ' ').replace(/\s{2,}/g, ' ').trim();
    if (text) steps.push({ name, text });
  }
  return steps;
}

// Findet die H2-Überschrift, die dem ersten Step-Block am nächsten vorausgeht
function findHowToName(html: string): string {
  const firstStep = html.search(/\[vc_row_inner\][\s\S]*?font-size: 40px/);
  if (firstStep === -1) return 'Schritt-für-Schritt-Anleitung';
  const before = html.slice(0, firstStep);
  const h2s: RegExpExecArray[] = [];
  const h2re = /<h2[^>]*>([\s\S]*?)<\/h2>/g;
  let h2m: RegExpExecArray | null;
  while ((h2m = h2re.exec(before)) !== null) h2s.push(h2m);
  if (!h2s.length) return 'Schritt-für-Schritt-Anleitung';
  const last = h2s[h2s.length - 1];
  return last[1].replace(/<[^>]+>/g, '').trim();
}

function buildHowToSchema(html: string, pageUrl = 'https://mediafix.de/'): string | null {
  const steps = extractHowToSteps(html);
  if (steps.length < 2) return null; // Kein HowTo ohne mind. 2 Schritte

  const schema = {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: findHowToName(html),
    step: steps.map((s, i) => ({
      '@type': 'HowToStep',
      position: i + 1,
      name: s.name,
      text: s.text,
      url: `${pageUrl}#schritt-${i + 1}`,
    })),
  };
  return encodeSchemaBlock(schema);
}

function parseImageBlock(block: string): import('@/types').ImagePlaceholder | null {
  const get = (label: string) => {
    const m = block.match(new RegExp(`${label}:\\s*(.+)`));
    return m ? m[1].trim() : '';
  };
  const position = get('Position');
  if (!position) return null;
  return {
    position,
    description: get('Beschreibung'),
    altText: get('AltText'),
    fireflyPrompt: get('Firefly'),
  };
}

function parseInternalLinkBlock(block: string): import('@/types').InternalLink | null {
  const get = (label: string) => {
    const m = block.match(new RegExp(`${label}:\\s*(.+)`));
    return m ? m[1].trim() : '';
  };
  const anchorText = get('Ankertext');
  if (!anchorText) return null;
  return {
    anchorText,
    urlSuggestion: get('URL-Vorschlag'),
    position: get('Position'),
  };
}

function parseContentBlocks(raw: string): Partial<SEOText> {
  const result: Partial<SEOText> = { usps: [], faq: [], images: [], internalLinks: [] };
  const blockRegex = /###([A-Z_]+)###\r?\n([\s\S]*?)(?=###[A-Z_]+###|$)/g;
  let match: RegExpExecArray | null;
  let pendingQuestion = '';

  while ((match = blockRegex.exec(raw)) !== null) {
    const key = match[1];
    const value = match[2].trim().replace(/\n{3,}/g, '\n\n');
    switch (key) {
      case 'INTRO':        result.intro = value; break;
      case 'USP':          result.usps!.push(value); break;
      case 'PREISE':       result.preise = value; break;
      case 'HOW':          result.howItWorks = value; break;
      case 'URSACHEN':     result.ursachen = value; break;
      case 'CTA':          result.cta = value; break;
      case 'EXPERT_BIO':   result.expertBio = value.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').trim(); break;
      case 'FAQ_FRAGE':    pendingQuestion = value.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').trim(); break;
      case 'FAQ_ANTWORT':
        result.faq!.push({
          question: pendingQuestion,
          answer: value.replace(/^#+\s*/gm, '').replace(/\*\*/g, '').trim(),
        });
        pendingQuestion = '';
        break;
      case 'IMAGE': {
        const img = parseImageBlock(value);
        if (img) result.images!.push(img);
        break;
      }
      case 'INTERNAL_LINK': {
        const link = parseInternalLinkBlock(value);
        if (link) result.internalLinks!.push(link);
        break;
      }
    }
  }
  return result;
}

function injectInternalLinks(
  html: string,
  links: Array<{ anchorText: string; urlSuggestion: string }>
): string {
  if (!links.length) return html;

  const usedUrls = new Set<string>();

  for (const link of links) {
    if (!link.anchorText || !link.urlSuggestion || usedUrls.has(link.urlSuggestion)) continue;

    const href = link.urlSuggestion.startsWith('http')
      ? link.urlSuggestion
      : `https://mediafix.de${link.urlSuggestion}`;

    const escaped = link.anchorText.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const anchorRe = new RegExp(`\\b${escaped}\\b`, 'i');

    // Split into HTML-tag segments and text segments, only replace in text nodes
    const parts = html.split(/(<[^>]+>)/);
    let injected = false;
    let insideAnchor = 0;

    const newParts = parts.map((part) => {
      if (injected) return part;
      if (/^<[^>]+>$/.test(part)) {
        if (/^<a\b/i.test(part)) insideAnchor++;
        else if (/^<\/a>/i.test(part)) insideAnchor = Math.max(0, insideAnchor - 1);
        return part;
      }
      if (insideAnchor > 0) return part;
      const match = part.match(anchorRe);
      if (match) {
        injected = true;
        return part.replace(anchorRe, `<a href="${href}">${match[0]}</a>`);
      }
      return part;
    });

    if (injected) {
      html = newParts.join('');
      usedUrls.add(link.urlSuggestion);
    }
  }

  return html;
}

async function removeDeadExternalLinks(html: string): Promise<string> {
  const linkRe = /<a\s+[^>]*href="(https?:\/\/(?!mediafix\.|mediafixdigitale\.)[^"]+)"[^>]*>[\s\S]*?<\/a>/gi;
  const matches: Array<{ full: string; url: string; innerText: string }> = [];

  let m: RegExpExecArray | null;
  const re = new RegExp(linkRe.source, linkRe.flags);
  while ((m = re.exec(html)) !== null) {
    const innerText = m[0].replace(/<[^>]+>/g, '').trim();
    matches.push({ full: m[0], url: m[1], innerText });
  }

  if (!matches.length) return html;

  const checks = await Promise.allSettled(
    matches.map(async ({ url }) => {
      const res = await fetch(url, {
        method: 'HEAD',
        signal: AbortSignal.timeout(5000),
        redirect: 'follow',
      });
      return { url, status: res.status };
    })
  );

  let result = html;
  checks.forEach((check, i) => {
    // Nur bei bestätigten HTTP-Fehlercodes entfernen.
    // Netzwerkfehler (ECONNREFUSED, Timeout etc.) = Link behalten — wir können nicht sicher sein.
    const DEAD_CODES = new Set([404, 410, 451]);
    const isDead = check.status === 'fulfilled' && DEAD_CODES.has(check.value.status);
    if (isDead) {
      result = result.replace(matches[i].full, matches[i].innerText);
    }
  });

  return result;
}

function isMediafixUrl(u: string): boolean {
  try {
    const h = new URL(u).hostname.replace(/^www\./i, '');
    return /(^|\.)mediafix\.[a-z.]+$/i.test(h) || /(^|\.)mediafixdigitale\.[a-z.]+$/i.test(h);
  } catch { return false; }
}

// M7: Jeden internen MEDIAFIX-Link vor der Ausgabe abrufen. Nur direkte 200er bleiben
// unverändert. Weiterleitungen werden auf ihr kanonisches Ziel umgeschrieben (kein
// Redirect-Hop im Artikel), bestätigte 404/410/451 werden zu reinem Text entwertet.
// Bei Netzwerkfehlern/Unklarheit bleibt der Link erhalten — keine falschen Entfernungen.
// Der CTA-Button (class="button") wird ausgelassen, er wird separat gesetzt.
async function validateInternalLinks(html: string): Promise<string> {
  const linkRe = /<a\s+[^>]*href="(https?:\/\/[^"]+)"[^>]*>[\s\S]*?<\/a>/gi;
  const matches: Array<{ full: string; url: string; innerText: string }> = [];
  let m: RegExpExecArray | null;
  const re = new RegExp(linkRe.source, linkRe.flags);
  while ((m = re.exec(html)) !== null) {
    if (/class="button"/i.test(m[0])) continue; // CTA separat behandelt
    if (!isMediafixUrl(m[1])) continue;
    matches.push({ full: m[0], url: m[1], innerText: m[0].replace(/<[^>]+>/g, '').trim() });
  }
  if (!matches.length) return html;

  const unique = Array.from(new Set(matches.map((x) => x.url)));
  const verdicts = new Map<string, { action: 'keep' | 'drop' | 'rewrite'; target?: string }>();

  const head = (u: string) =>
    fetch(u, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000) });

  await Promise.all(unique.map(async (url) => {
    try {
      let res = await head(url);
      if (res.status === 405 || res.status === 501) {
        res = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000) });
      }
      const s = res.status;
      if (s >= 200 && s < 300) { verdicts.set(url, { action: 'keep' }); return; }
      if (s >= 300 && s < 400) {
        const loc = res.headers.get('location');
        if (loc) {
          const target = new URL(loc, url).toString();
          if (isMediafixUrl(target)) {
            const t = await head(target).catch(() => null);
            if (t && t.status >= 200 && t.status < 300) {
              verdicts.set(url, { action: 'rewrite', target }); return;
            }
          }
        }
        verdicts.set(url, { action: 'drop' }); return;
      }
      if (s === 404 || s === 410 || s === 451) { verdicts.set(url, { action: 'drop' }); return; }
      verdicts.set(url, { action: 'keep' }); // unklarer Code → behalten
    } catch {
      verdicts.set(url, { action: 'keep' }); // Netzwerkfehler/Timeout → behalten
    }
  }));

  let result = html;
  for (const match of matches) {
    const v = verdicts.get(match.url);
    if (!v || v.action === 'keep') continue;
    if (v.action === 'drop') {
      result = result.replace(match.full, match.innerText);
    } else if (v.action === 'rewrite' && v.target) {
      result = result.replace(match.full, match.full.replace(`href="${match.url}"`, `href="${v.target}"`));
    }
  }
  return result;
}

// M7 für den CTA-Button: validateInternalLinks überspringt class="button" bewusst, und die
// gewählte Referenz-/Leistungsseite wird erst NACH der Link-Prüfung in den Button gesetzt.
// Darum hier separat prüfen: direktes 2xx behalten, Redirect aufs kanonische (MEDIAFIX-)Ziel
// umschreiben, bestätigt tote URL (404/410/451 bzw. Redirect ins Leere) auf die Länder-
// Startseite zurückfallen — kein 404 im wichtigsten Link. Bei Netzwerkfehler/unklarem Code
// bleibt die bewusste Wahl erhalten (wie bei den Inline-Links).
async function resolveCtaHref(url: string, fallback: string): Promise<string> {
  const head = (u: string) =>
    fetch(u, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(6000) });
  try {
    let res = await head(url);
    if (res.status === 405 || res.status === 501) {
      res = await fetch(url, { method: 'GET', redirect: 'manual', signal: AbortSignal.timeout(6000) });
    }
    const s = res.status;
    if (s >= 200 && s < 300) return url;
    if (s >= 300 && s < 400) {
      const loc = res.headers.get('location');
      if (loc) {
        const target = new URL(loc, url).toString();
        if (isMediafixUrl(target)) {
          const t = await head(target).catch(() => null);
          if (t && t.status >= 200 && t.status < 300) return target;
        }
      }
      return fallback;
    }
    if (s === 404 || s === 410 || s === 451) return fallback;
    return url; // unklarer Code → bewusste Wahl behalten
  } catch {
    return url; // Netzwerkfehler/Timeout → bewusste Wahl behalten
  }
}

// M6: Faktencheck-Durchlauf. Ein eigener, faktentreuer Claude-Pass prüft den fertigen
// Text auf prüfbare Aussagen (Zahlen, Maße, Jahre, Kompatibilität, MEDIAFIX-Aussagen),
// auf Widersprüche zwischen Box/Tabelle/FAQ und auf unbelegte externe Zahlen. Liefert
// höchstens 10 markierte Punkte für die Prüfliste in Schritt 5 — ändert den Text NICHT.
// Jeder Fehler (API/Parsing) ergibt eine leere Liste, bricht die Generierung nie ab.
async function runFactCheck(articleText: string, lc: LocaleConfig, vetted: string[] = [], citedSources: string[] = []): Promise<import('@/types').QualityCheck[]> {
  const text = articleText.slice(0, 8000);
  if (text.trim().length < 200) return [];
  const vettedBlock = vetted.length
    ? `\nHAUSGEPRÜFTE KONSTANTEN (quellenbelegt — NICHT als "Unbelegte Zahl" melden, auch wenn keine Quelle im Text steht):\n${vetted.map((v) => `• ${v}`).join('\n')}\n`
    : '';
  // Die im Artikel tatsächlich zitierten Quellen (Quellen-Block am Ende). Nennt der Text eine
  // Autorität/Institution/Studie als Beleg, die hier NICHT auftaucht, ist das eine unbelegte
  // Quellenzuschreibung (Hebel-4-Lücke: "laut Library of Congress", ohne dass die LoC zitiert wird).
  const sourcesList = citedSources.length
    ? citedSources.map((s) => `• ${s}`).join('\n')
    : '(KEINE Quellen im Artikel zitiert — JEDE Zuschreibung an eine benannte Autorität/Institution/Studie ist unbelegt)';
  try {
    const msg = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 1024,
      system: `Du bist ein kritischer, faktentreuer Prüfer. Du prüfst AUSSCHLIESSLICH den vorgelegten Text auf ${lc.contentLang}. Du erfindest nichts, holst kein Wissen von außen und schlägst keine Formulierungen vor. Melde nur Punkte, bei denen du dir sicher bist.`,
      messages: [{ role: 'user', content:
`Prüfe den folgenden Artikel und melde höchstens 10 belegbare Befunde. Achte auf:
1. WIDERSPRÜCHE im Text (z. B. Infobox, Tabelle und FAQ nennen unterschiedliche Zahlen/Preise/Maße/Fristen für dieselbe Sache).
2. UNBELEGTE EXTERNE ZAHLEN: quantitative Aussagen (Prozente, Statistiken, Studienzahlen) OHNE Quellenangabe/Link. MEDIAFIX-eigene Erfahrungswerte ("aus über X Mio. Aufträgen") zählen NICHT als unbelegt. Werte aus der Liste HAUSGEPRÜFTE KONSTANTEN zählen NICHT als unbelegt.
3. ZWEIFELHAFTE FAKTEN: Maße, technische Kompatibilität, Jahreszahlen oder Formatangaben, die sachlich falsch wirken.
4. UNBELEGTE QUELLENZUSCHREIBUNG: Der Text schreibt eine Aussage einer benannten externen Autorität, Institution, Behörde oder Studie zu (Formulierungen wie "laut X", "nach Angaben der X", "Schätzungen der X", "X zufolge", "eine Studie von X", "Daten der X"), aber diese Autorität steht NICHT in der Liste ZITIERTE QUELLEN unten. Reine Gattungsbegriffe ohne benannte Institution ("Experten", "Archivare", "Fachleute empfehlen") zählen NICHT. MEDIAFIX selbst zählt NICHT. Textstelle = die Zuschreibung samt Name der Autorität.

ZITIERTE QUELLEN (im Artikel verlinkt):
${sourcesList}
${vettedBlock}
Gib JEDEN Befund EXAKT in diesem Format aus, nichts davor/danach. Ohne Befund antworte NUR mit: KEINE

###BEFUND###
Typ: Widerspruch | Unbelegte Zahl | Zweifelhaft | Unbelegte Quellenzuschreibung
Problem: [max. 1 Satz, konkret]
Textstelle: [kurzes wörtliches Zitat aus dem Text]

ARTIKEL:
${text}` }],
    });
    const raw = msg.content[0].type === 'text' ? msg.content[0].text : '';
    if (/^\s*KEINE\s*$/i.test(raw)) return [];
    const out: import('@/types').QualityCheck[] = [];
    const re = /###BEFUND###\s*([\s\S]*?)(?=###BEFUND###|$)/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(raw)) !== null) {
      const block = m[1];
      const get = (k: string) => { const mm = block.match(new RegExp(`${k}:\\s*(.+)`)); return mm ? mm[1].trim() : ''; };
      const typ = get('Typ'), problem = get('Problem'), stelle = get('Textstelle');
      if (!problem) continue;
      out.push({
        category: 'facts',
        severity: /zweifelhaft/i.test(typ) ? 'info' : 'warn',
        message: `${typ || 'Befund'}: ${problem}`,
        excerpt: stelle || undefined,
      });
      if (out.length >= 10) break;
    }
    return out;
  } catch {
    return [];
  }
}

// M6b: Auto-Korrektur-Pass. Nimmt die von runFactCheck gemeldeten Befunde und lässt ein
// zweites Modell NUR die beanstandeten Stellen chirurgisch korrigieren — als exakte
// Ersetzungspaare (find→replace), die programmatisch angewandt werden. Dadurch ändert sich
// ausschließlich das Beanstandete; HTML-Struktur, Shortcodes und alles andere bleiben
// byte-identisch. Das Modell erfindet keine neuen Zahlen oder Quellen: Widersprüche werden
// auf EINEN Wert vereinheitlicht, sachlich Falsches gestrichen/korrigiert, unbelegte
// Superlative und harte Zahlen entschärft oder entfernt. Der volle Kontext (Fließtext +
// FAQ + Kernaussagen) liegt an, damit auch quer liegende Widersprüche aufgelöst werden.
async function runFactCorrection(
  parts: { articleHtml: string; faq: Array<{ question: string; answer: string }>; takeaways: string[] },
  findings: import('@/types').QualityCheck[],
  lc: LocaleConfig,
  vetted: string[] = [],
): Promise<{ articleHtml: string; faq: Array<{ question: string; answer: string }>; takeaways: string[]; applied: number }> {
  const result = {
    articleHtml: parts.articleHtml,
    faq: parts.faq.map((f) => ({ ...f })),
    takeaways: [...parts.takeaways],
    applied: 0,
  };
  if (!findings.length) return result;
  const context = [
    'ARTIKEL-HTML:', parts.articleHtml,
    '', 'FAQ:', ...parts.faq.map((f, i) => `F${i + 1}: ${f.question}\nA${i + 1}: ${f.answer}`),
    '', 'KERNAUSSAGEN:', ...parts.takeaways.map((t, i) => `K${i + 1}: ${t}`),
  ].join('\n').slice(0, 14000);
  const findingList = findings
    .map((f, i) => `${i + 1}. ${f.message}${f.excerpt ? `  (Stelle: "${f.excerpt}")` : ''}`)
    .join('\n');
  try {
    const msg = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 2000,
      system: `Du bist ein faktentreuer Redakteur für ${lc.contentLang}. Du korrigierst ausschließlich die gemeldeten Faktenprobleme und änderst sonst NICHTS. Du erfindest keine neuen Zahlen, Fakten oder Quellen.`,
      messages: [{ role: 'user', content:
`Unten stehen ein Artikel (HTML + FAQ + Kernaussagen) und eine Liste von Faktenbefunden. Gib NUR ein JSON-Array von Ersetzungen aus, nichts davor/danach:

[{"find":"...","replace":"..."}]

REGELN:
- "find" MUSS ein wortwörtlicher, eindeutiger Ausschnitt aus dem TEXT unten sein (inkl. etwaiger HTML-Tags), lang genug um eindeutig zu sein.
- Ändere NUR Stellen, die zu einem Befund gehören. Jede andere Stelle bleibt unangetastet.
- WIDERSPRUCH: Vereinheitliche widersprüchliche Angaben auf EINEN plausiblen Wert (bevorzugt den konservativeren/belegbaren); korrigiere dafür so viele Stellen wie nötig.
- SACHLICH FALSCH: korrigiere auf die richtige Aussage oder streiche sie (replace mit "").
- UNBELEGTE ZAHL / SUPERLATIV: entschärfe ("oft", "kann", "viele") oder entferne die harte Zahl bzw. den Superlativ — erfinde KEINE Quelle und KEINE neue Zahl.
- UNBELEGTE QUELLENZUSCHREIBUNG: Streiche den Namen der nicht-zitierten Autorität und formuliere die Aussage als allgemeine Fach-/Erfahrungsaussage um (z. B. "Schätzungen der Library of Congress gehen davon aus, dass" → "Archivarische Schätzungen gehen davon aus, dass"). Die Sachaussage/Zahl bleibt erhalten, nur die erfundene Beleg-Autorität entfällt. Erfinde KEINE andere Quelle.
- Behalte Sprache, Ton, HTML-Tags und Formatierung exakt bei. "replace":"" löscht die Stelle.
- Keine stilistischen Änderungen ohne Faktenbezug.
${vetted.length ? `- GESCHÜTZTE WERTE: Werte aus der Liste HAUSGEPRÜFTE KONSTANTEN unten NICHT entfernen oder entschärfen — sie sind belegt. Weicht der Text von einer hausgeprüften Konstante ab, korrigiere ihn AUF den hausgeprüften Wert.\n\nHAUSGEPRÜFTE KONSTANTEN:\n${vetted.map((v) => `• ${v}`).join('\n')}` : ''}

BEFUNDE:
${findingList}

TEXT:
${context}` }],
    });
    const raw = msg.content[0].type === 'text' ? msg.content[0].text : '';
    const jsonStart = raw.indexOf('[');
    const jsonEnd = raw.lastIndexOf(']');
    if (jsonStart < 0 || jsonEnd <= jsonStart) return result;
    let edits: Array<{ find?: unknown; replace?: unknown }>;
    try { edits = JSON.parse(raw.slice(jsonStart, jsonEnd + 1)); } catch { return result; }
    if (!Array.isArray(edits)) return result;
    const applyOnce = (s: string, find: string, replace: string): { s: string; hit: boolean } => {
      const idx = s.indexOf(find);
      if (idx < 0) return { s, hit: false };
      return { s: s.slice(0, idx) + replace + s.slice(idx + find.length), hit: true };
    };
    for (const e of edits) {
      const find = typeof e.find === 'string' ? e.find : '';
      const replace = typeof e.replace === 'string' ? e.replace : '';
      if (!find || find === replace) continue;
      let hit = false;
      const a = applyOnce(result.articleHtml, find, replace);
      if (a.hit) { result.articleHtml = a.s; hit = true; }
      if (!hit) {
        for (const f of result.faq) {
          const q = applyOnce(f.question, find, replace);
          if (q.hit) { f.question = q.s; hit = true; break; }
          const an = applyOnce(f.answer, find, replace);
          if (an.hit) { f.answer = an.s; hit = true; break; }
        }
      }
      if (!hit) {
        for (let i = 0; i < result.takeaways.length; i++) {
          const tk = applyOnce(result.takeaways[i], find, replace);
          if (tk.hit) { result.takeaways[i] = tk.s; hit = true; break; }
        }
      }
      if (hit) result.applied++;
    }
    return result;
  } catch { return result; }
}

export async function POST(req: NextRequest) {
  try {
    const { cluster, contentType, voiceTranscript, referenceUrl, seedKeyword, serpResults, competitorContent, locale, existingImages }: {
      cluster: Cluster;
      contentType: string;
      voiceTranscript: string;
      referenceUrl?: string;
      seedKeyword: string;
      serpResults?: Array<{ position: number; title: string; url: string; domain?: string; description: string }>;
      competitorContent?: Array<{ url: string; text: string }>;
      locale?: string;
      existingImages?: import('@/types').ImagePlaceholder[];
    } = await req.json();
    const lc = getLocaleConfig(locale);

    const voiceSection = voiceTranscript?.trim()
      ? `\nHINWEISE VOM NUTZER: "${voiceTranscript}"`
      : '';

    const safeHost = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return ''; } };

    // Nur inhaltliche Ratgeber-Wettbewerber als Benchmark — Shops/Marktplätze/Video raus.
    // Im goto-degradierten SERP-Zustand ist der Volltext der Ranking-Seiten meist nicht
    // beschaffbar; dann sind die echten Titel + Snippets das primäre Wettbewerber-Signal.
    const contentSerps = (serpResults ?? []).filter((r) => isContentCompetitor(r.url || r.domain || ''));
    const contentComps = (competitorContent ?? []).filter((c) => isContentCompetitor(c.url));

    const serpSection = contentSerps.length
      ? `\nAKTUELLE GOOGLE-ERGEBNISSE (echte Ratgeber-Wettbewerber, Titel + Snippet — Shops/Marktplätze ausgeschlossen):\n` +
        contentSerps.map((r) => {
          const host = safeHost(r.url) || r.domain;
          const snippet = r.description ? ` — ${r.description}` : '';
          return `#${r.position} ${r.title}${host ? ` (${host})` : ''}${snippet}`;
        }).join('\n')
      : '';

    const avgCompWords = contentComps.length
      ? Math.round(contentComps.reduce((s, c) => s + c.text.split(/\s+/).length, 0) / contentComps.length)
      : 0;

    const competitorSection = contentComps.length
      // Fall A: echter Volltext einzelner Wettbewerber vorhanden → als Tiefen-Benchmark nutzen.
      ? `\nCONTENT-GAP-ANALYSE (Volltext von ${contentComps.length} Ratgeber-Wettbewerbern — aktiver Arbeitsauftrag):\n` +
        `Ziel-Texttiefe: ~${avgCompWords} Wörter — nicht als Füllvorgabe, sondern als Mindestmaß für vollständige Abdeckung.\n\n` +
        contentComps.map((c, i) =>
          `--- Konkurrent ${i + 1}: ${safeHost(c.url) || c.url} ---\n${c.text.slice(0, 2000)}`
        ).join('\n\n') +
        `\n\nDEINE AUFGABE AUS DIESER ANALYSE:\n` +
        `1. Identifiziere Teilthemen und Nutzerfragen, die die Wettbewerber ansprechen, aber in deinem Artikel noch fehlen.\n` +
        `2. Integriere diese Lücken als eigenständige Inhalte — tiefer und konkreter als die Wettbewerber, nie oberflächlich.\n` +
        `3. Übernimm KEINEN Text wörtlich. Wo Wettbewerber vage bleiben, liefere spezifische Zahlen, Schritte oder Erklärungen.\n` +
        `4. Ergänze nur, was den Suchintent des Nutzers wirklich weiterbringt — kein Fülltext, kein Wiederholen bereits genannter Punkte.`
      : contentSerps.length
      // Fall B: kein Volltext (goto-SERP) → Titel + Snippets oben SIND die Gap-Basis.
      ? `\nCONTENT-GAP-ANALYSE (aktiver Arbeitsauftrag — Basis sind die Titel + Snippets oben; der Volltext der Ranking-Seiten ist nicht verfügbar):\n` +
        `1. Leite aus Titeln und Snippets die Teilthemen und Nutzerfragen ab, die die Ratgeber-Wettbewerber abdecken.\n` +
        `2. Decke diese Themen in deinem Artikel vollständiger und konkreter ab, als es die Snippets andeuten.\n` +
        `3. Übernimm keinen Text wörtlich; liefere spezifische Zahlen, Schritte und Erklärungen statt Allgemeinplätze.\n` +
        `4. Shops/Produktlisten sind KEINE inhaltliche Referenz — es geht um Ratgeber-Tiefe, nicht um Angebote.`
      : '';

    // M4: verifizierte MEDIAFIX-Fakten (ab-Preis/Format) je Seed-Keyword — gegen erfundene Preise.
    const factsSection = buildFactsSection(seedKeyword, locale ?? 'de-DE');
    // M4b: kuratierte, quellenbelegte technische Konstanten (Auflösung, PAL/NTSC, DVD-Kapazität,
    // Bildraten, Baking …) — damit Claude technische Zahlen nicht erfindet und M6 sie nicht
    // als unbelegt markiert. Dieselben Werte werden M6/M6b als "hausgeprüft" mitgegeben.
    const constantsSection = buildConstantsSection(seedKeyword, cluster, locale ?? 'de-DE');
    const vetted = vettedConstantValues(seedKeyword, cluster, locale ?? 'de-DE');
    // Nr. 4: Suchintent-Kalibrierung — steuert Werbe-Tonalität + CTA-Prominenz je nach
    // informativ/kommerziell/gemischt. Konservativ: nur bei eindeutigem Intent kippen.
    const intent = classifyIntent(seedKeyword, cluster);
    const intentSection = buildIntentSection(intent);
    const intentCheck: import('@/types').QualityCheck = {
      category: 'intent',
      severity: 'info',
      message: `Suchintent erkannt: ${intentLabel(intent)} — Werbe-Tonalität und CTA-Prominenz entsprechend kalibriert.`,
    };
    const factsBlock = factsSection + constantsSection + intentSection;

    const isBlog = contentType === 'blog_post';

    if (isBlog) {
      // Pass 1 + Sitemap parallel
      const [metaMsg, localeUrls] = await Promise.all([
        client.messages.create({
          model: 'claude-sonnet-4-6',
          max_tokens: 512,
          system: buildSystemBase(locale ?? 'de-DE', lc),
          messages: [{ role: 'user', content: buildBlogMetaPrompt(seedKeyword, cluster, factsBlock + voiceSection + serpSection + competitorSection, lc) }],
        }),
        getLocaleUrls(locale ?? 'de-DE'),
      ]);
      const metaRaw = metaMsg.content[0].type === 'text' ? metaMsg.content[0].text : '';
      const meta = parseClaudeJson<Pick<SEOText, 'seoTitle' | 'seoDescription' | 'urlSlug' | 'h1' | 'keyTakeaways'>>(metaRaw);
      const relevantUrls = findRelevantUrls([seedKeyword, ...cluster.keywords], localeUrls);

      // Pass 2: Artikel-HTML inkl. interner Links aus Sitemap
      const htmlMsg = await client.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 8192,
        system: buildSystemBase(locale ?? 'de-DE', lc) + '\n\nAUSGABEFORMAT: Nur WordPress Visual Composer HTML-Quellcode. Kein JSON, kein Markdown, kein erklärender Text.',
        messages: [{ role: 'user', content: buildBlogHtmlPrompt(seedKeyword, cluster, { h1: meta.h1 ?? '', keyTakeaways: meta.keyTakeaways ?? [] }, factsBlock + voiceSection + serpSection + competitorSection, lc, relevantUrls, referenceUrl?.trim() || relevantUrls[0]) }],
      });
      const rawHtml = htmlMsg.content[0].type === 'text' ? htmlMsg.content[0].text.trim() : '';

      // Pass 3: FAQ + Bildprompts (eigener Pass, garantiert vollständig)
      const faqMsg = await client.messages.create({
        model: 'claude-sonnet-4-6',
        max_tokens: 2048,
        system: `Du bist ein SEO-Texter und Bild-Redakteur. Schreibe auf ${lc.contentLang}. Antworte EXAKT im ###BLOCK###-Format. Kein JSON, kein Markdown.`,
        messages: [{
          role: 'user',
          content: `Thema: ${seedKeyword} | Cluster: "${cluster.name}"

RELEVANTE MEDIAFIX-SEITEN FÜR INTERNE VERLINKUNG (nur aus dieser Liste wählen):
${relevantUrls.map(u => `- ${u}`).join('\n')}

TEIL 0 — Expertenbox (1 Block):

###EXPERT_BIO###
[1-2 Sätze auf ${lc.contentLang} — themenspezifische Qualifikation des MEDIAFIX-Experten. Konkret: welche Geräte/Schäden er besonders oft behandelt, typische Fallzahlen. Kein Deutsch verwenden, wenn die Zielsprache nicht Deutsch ist.]

TEIL 1 — Interne Verlinkungsvorschläge (2-3 Stück):

###INTERNAL_LINK###
Ankertext: [sinnvoller Linktext]
URL-Vorschlag: /[relativer-pfad]
Position: [wo im Artikel]

###INTERNAL_LINK###
Ankertext: [...]
URL-Vorschlag: /[...]
Position: [...]

TEIL 2 — 5 FAQ-Einträge (Conversational Queries, Antworten 60-80 Wörter, KEINE Quellenangabe am Ende):

###FAQ_FRAGE###
[Frage 1]
###FAQ_ANTWORT###
[Antwort 1]

###FAQ_FRAGE###
[Frage 2]
###FAQ_ANTWORT###
[Antwort 2]

###FAQ_FRAGE###
[Frage 3]
###FAQ_ANTWORT###
[Antwort 3]

###FAQ_FRAGE###
[Frage 4]
###FAQ_ANTWORT###
[Antwort 4]

###FAQ_FRAGE###
[Frage 5]
###FAQ_ANTWORT###
[Antwort 5]

TEIL 2 — 3 Bildplatzhalter (Firefly-Prompts auf Englisch, professionell, kommerziell):

###IMAGE###
Position: Nach der Einleitung
Beschreibung: [Was zeigt das Bild konkret?]
AltText: [SEO Alt-Text max. 120 Zeichen]
Firefly: [professional photo, subject, lighting, background, style — max. 20 Wörter]

###IMAGE###
Position: Im Hauptteil
Beschreibung: [...]
AltText: [...]
Firefly: [...]

###IMAGE###
Position: Vor dem MEDIAFIX-Abschnitt
Beschreibung: [...]
AltText: [...]
Firefly: [...]`,
        }],
      });
      const faqRaw = faqMsg.content[0].type === 'text' ? faqMsg.content[0].text : '';
      const faqParsed = parseContentBlocks(faqRaw);

      // E-E-A-T-Quellen VOR dem Faktencheck ermitteln (live geprüft, tote raus), damit der
      // Faktencheck die tatsächlich zitierten Quellen kennt und Quellenzuschreibungen an
      // nicht-zitierte Autoritäten als unbelegt flaggen kann.
      const candidateSources = selectSources(seedKeyword, cluster, locale ?? 'de-DE');
      const liveSources = (await Promise.all(candidateSources.map(async (s) => {
        try {
          const r = await fetch(s.url, { method: 'HEAD', redirect: 'follow', signal: AbortSignal.timeout(6000) });
          return r.ok ? s : null;
        } catch { return null; }
      }))).filter((s): s is { url: string; label: string } => s !== null);
      // Zitierte Quellen für den Faktencheck: Label + Domain je Quelle.
      const citedSources = liveSources.map((s) => {
        let host = '';
        try { host = new URL(s.url).hostname.replace(/^www\./, ''); } catch { /* ignore */ }
        return host ? `${s.label} (${host})` : s.label;
      });

      // M6: Faktencheck. Geprüft wird der reine Artikeltext + FAQ + keyTakeaways — dort
      // stehen die prüfbaren Aussagen. Läuft jetzt VOR der Injektion, weil der nachgelagerte
      // M6b-Auto-Korrektur-Pass den Rohtext noch verändern darf.
      const initialFindings = await runFactCheck([
        htmlToPlainText(cleanArticleHtml(rawHtml)),
        ...(faqParsed.faq ?? []).flatMap((f) => [f.question, f.answer]),
        (meta.keyTakeaways ?? []).join(' '),
      ].filter(Boolean).join('\n'), lc, vetted, citedSources);

      // M6b: Auto-Korrektur. Korrigiert die beanstandeten Stellen chirurgisch im Rohtext,
      // bevor Links/TOC/Schema injiziert werden. Danach ein Re-Check auf dem korrigierten
      // Text → die Prüfliste in Schritt 5 zeigt den Zustand NACH der Korrektur plus eine
      // Zusammenfassung, wie viele Stellen automatisch behoben wurden.
      const corrected = await runFactCorrection(
        { articleHtml: rawHtml, faq: faqParsed.faq ?? [], takeaways: meta.keyTakeaways ?? [] },
        initialFindings,
        lc,
        vetted,
      );
      const correctedRawHtml = corrected.articleHtml;
      const correctedFaq = corrected.faq;
      const correctedTakeaways = corrected.takeaways;
      const residualFindings = corrected.applied
        ? await runFactCheck([
            htmlToPlainText(cleanArticleHtml(correctedRawHtml)),
            ...correctedFaq.flatMap((f) => [f.question, f.answer]),
            correctedTakeaways.join(' '),
          ].filter(Boolean).join('\n'), lc, vetted, citedSources)
        : initialFindings;
      const factChecks: import('@/types').QualityCheck[] = corrected.applied
        ? [
            {
              category: 'facts',
              severity: 'info',
              message: `M6 Auto-Korrektur: ${corrected.applied} Faktenstelle(n) automatisch korrigiert${
                residualFindings.length ? `, ${residualFindings.length} Hinweis(e) verbleibend` : ' — keine offenen Befunde mehr'
              }.`,
            },
            ...residualFindings,
          ]
        : residualFindings;

      // Bilder aus vorherigem Artikel wiederverwenden falls vorhanden (Locale-Rerun):
      // Das VISUELLE Bild (Firefly-Prompt, englisch = sprachneutral) bleibt identisch,
      // damit die Redaktion dieselbe Grafik nutzt. Alt-Text und Beschreibung sind aber
      // sprachspezifisch und werden aus den frisch in der Zielsprache generierten
      // Bildblöcken übernommen — sonst landen z. B. deutsche Alt-Texte im NL-Artikel.
      const freshImages = faqParsed.images ?? [];
      const images = existingImages?.length
        ? existingImages.map((img, i) => ({
            ...img,
            altText: freshImages[i]?.altText || img.altText,
            description: freshImages[i]?.description || img.description,
          }))
        : freshImages;

      // TOC, FAQ, Bilder und Expertenbox server-seitig injizieren
      const isoDate = new Date().toISOString().split('T')[0];

      // E-E-A-T: sichtbare Autor-/Aktualitätszeile + Quellen-Block am Artikelende. Die
      // live geprüften Quellen (liveSources) wurden bereits vor dem Faktencheck ermittelt.
      // Nur echte Signale: Organisations-Autorschaft + belegte Referenzen, keine erfundene Person.
      const bylineBlock = buildBylineBlock(locale ?? 'de-DE', isoDate);
      const sourcesBlock = buildSourcesBlock(locale ?? 'de-DE', liveSources);

      // Referenz-URL als höchstprioritären internen Link vorschalten
      const referenceLink = referenceUrl?.trim()
        ? await (async () => {
            try {
              const res = await fetch(referenceUrl, { signal: AbortSignal.timeout(5000) });
              const html = await res.text();
              const h1 = html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
              const title = html.match(/<title[^>]*>([^<]+)<\/title>/i);
              const anchor = (h1?.[1] ?? title?.[1]?.split(/[|–—-]/)[0] ?? '')
                .replace(/&amp;/g, '&').trim().slice(0, 60);
              return anchor ? [{ anchorText: anchor, urlSuggestion: referenceUrl, position: '' }] : [];
            } catch { return []; }
          })()
        : [];

      const linkedHtml = injectInternalLinks(
        await removeDeadExternalLinks(cleanArticleHtml(correctedRawHtml)),
        [...referenceLink, ...(faqParsed.internalLinks ?? [])]
      );
      // M7: interne Links real abrufen (200 direkt, keine Weiterleitung) — tote raus,
      // Redirects aufs kanonische Ziel. Läuft NACH der Injektion, prüft also auch die
      // von Claude inline gesetzten Links und die Referenz-URL.
      const checkedHtml = await validateInternalLinks(linkedHtml);
      let articleHtml = removeEmptyVcBlocks(injectTocAndFaq(
        checkedHtml,
        correctedFaq,
        lc,
        images,
        faqParsed.expertBio,
        getLocaleDomain(locale ?? 'de-DE'),
        bylineBlock,
        sourcesBlock
      ));
      // CTA-Button-Ziel quellen-unabhängig bestimmen und einsetzen. validateInternalLinks
      // überspringt class="button", also wird der FINALE Button-Link hier separat geprüft —
      // egal ob er aus dem Prompt-Template (mediafix.de), aus einer Referenz-URL oder von
      // Claude selbst gesetzt wurde. Priorität: explizite Referenz-/Leistungsseite > von
      // Claude gewählter Link (sofern nicht der mediafix.de-Platzhalter) > Länder-Startseite.
      // resolveCtaHref prüft den gewählten Link auf 200 (tot/Redirect ins Leere → Startseite).
      const localeHome = `${getLocaleDomain(locale ?? 'de-DE')}/`;
      const ctaBtn = articleHtml.match(/<a\s+class="button"\s+href="([^"]*)"/i);
      const claudeHref = ctaBtn?.[1]?.trim();
      const desiredCta = referenceUrl?.trim()
        || (claudeHref && claudeHref !== 'https://mediafix.de/' ? claudeHref : localeHome);
      const ctaHref = await resolveCtaHref(desiredCta, localeHome);
      if (ctaBtn) {
        articleHtml = articleHtml.replace(
          /(<a\s+class="button"\s+href=")[^"]*(")/i,
          `$1${ctaHref}$2`
        );
      }

      const schemas = buildBlogSchemas(
        meta.h1 ?? '',
        meta.seoDescription ?? '',
        correctedFaq,
        isoDate,
        articleHtml,
        lc,
        locale,
        liveSources.map((s) => s.url)
      );
      // Shell-Transformationen NACH der Schema-Extraktion (Artikeltext bleibt unverändert):
      // Infobox → .mf-info-Klasse, Steps → mf-steps-Timeline.
      articleHtml = transformSteps(addInfoboxClass(articleHtml));
      // normalizeVcRows als allerletzter Schritt: entfernt losen Inhalt (Firefly-Kommentare,
      // Whitespace) zwischen Rows, den Visual Composer sonst als leere Textblöcke rendert.
      const htmlOutput = normalizeVcRows(`${articleHtml}\n${schemas}`);

      // M5: Lokalisierung nach dem Schreiben prüfen (Fließtext + Meta-Felder), Ergebnis
      // als Prüfliste in Schritt 5 — der Text selbst wird nicht verändert.
      const checkText = [
        htmlToPlainText(htmlOutput),
        meta.seoTitle, meta.seoDescription, correctedTakeaways.join(' '),
      ].filter(Boolean).join(' ');
      // M5 (Lokalisierung) + M6/M6b (Fakten nach Auto-Korrektur) + Intent-Notiz — eine Prüfliste.
      const checks = [
        intentCheck,
        ...checkLocalization(checkText, locale ?? 'de-DE'),
        ...factChecks,
      ];

      return NextResponse.json({
        seoText: {
          seoTitle: meta.seoTitle ?? '',
          seoDescription: meta.seoDescription ?? '',
          urlSlug: meta.urlSlug ?? '',
          h1: meta.h1 ?? '',
          keyTakeaways: correctedTakeaways,
          intro: '',
          images,
          usps: [],
          preise: '',
          howItWorks: '',
          ursachen: '',
          faq: correctedFaq,
          expertBio: faqParsed.expertBio,
          internalLinks: faqParsed.internalLinks ?? [],
          cta: '',
          htmlOutput,
          checks,
        } satisfies SEOText,
      });
    }

    // Service-Seiten: Two-Pass (JSON für kurze Metadaten, Delimiter-Format für langen Inhalt)
    const metaMsg = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 2048,
      system: buildSystemBase(locale ?? 'de-DE', lc),
      messages: [{ role: 'user', content: buildServiceMetaPrompt(seedKeyword, cluster, factsBlock + voiceSection + serpSection + competitorSection, lc) }],
    });
    const metaRaw = metaMsg.content[0].type === 'text' ? metaMsg.content[0].text : '';
    const meta = parseClaudeJson<Pick<SEOText, 'seoTitle' | 'seoDescription' | 'urlSlug' | 'h1' | 'keyTakeaways'>>(metaRaw);

    const contentMsg = await client.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 6000,
      system: `Du bist ein SEO-Texter. Schreibe auf ${lc.contentLang}. Halte dich exakt an das vorgegebene Format mit ###BLOCK###-Trennzeichen. Kein JSON, kein Markdown.`,
      messages: [{ role: 'user', content: buildServiceContentPrompt(seedKeyword, contentType, cluster, meta, factsBlock + voiceSection + serpSection + competitorSection, lc) }],
    });
    const contentRaw = contentMsg.content[0].type === 'text' ? contentMsg.content[0].text : '';
    const content = parseContentBlocks(contentRaw);

    // M5 (Lokalisierung) + M6 (Fakten) über alle Textfelder der Service-Seite.
    const serviceCheckText = [
      meta.seoTitle, meta.seoDescription, (meta.keyTakeaways ?? []).join(' '),
      content.intro, ...(content.usps ?? []), content.preise, content.howItWorks,
      content.ursachen, content.cta,
      ...(content.faq ?? []).flatMap((f) => [f.question, f.answer]),
    ].filter(Boolean).join(' ');
    const serviceChecks = [
      intentCheck,
      ...checkLocalization(serviceCheckText, locale ?? 'de-DE'),
      ...(await runFactCheck(serviceCheckText, lc, vetted)),
    ];

    const seoText: SEOText = {
      seoTitle: meta.seoTitle ?? '',
      seoDescription: meta.seoDescription ?? '',
      urlSlug: meta.urlSlug ?? '',
      h1: meta.h1 ?? '',
      keyTakeaways: meta.keyTakeaways ?? [],
      images: content.images ?? [],
      intro: content.intro ?? '',
      usps: content.usps ?? [],
      preise: content.preise ?? '',
      howItWorks: content.howItWorks ?? '',
      ursachen: content.ursachen ?? '',
      faq: content.faq ?? [],
      cta: content.cta ?? '',
      checks: serviceChecks,
    };

    return NextResponse.json({ seoText });
  } catch (err) {
    console.error('[/api/generate]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Generierung fehlgeschlagen' },
      { status: 500 }
    );
  }
}
