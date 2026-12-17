// Suchintent-Kalibrierung: klassifiziert Seed + Cluster als informativ, kommerziell oder
// gemischt und liefert eine Prompt-Direktive, die die Werbe-Tonalität + CTA-Prominenz steuert.
// Konservativ: nur bei EINDEUTIGEM Intent (nur Info- ODER nur Kommerz-Signale) wird gekippt;
// sobald beides vorkommt → gemischt (ausgewogen, bisheriges Verhalten). So wird ein
// informativer Ratgeber nicht zum Verkaufstext und ein Kosten/Anbieter-Thema nicht verschenkt.

export type Intent = 'informational' | 'commercial' | 'mixed';

// Tokens akzentfrei + klein. Mehrsprachig (DE/EN/NL/FR/IT).
const COMMERCIAL = [
  // de
  'lassen', 'kosten', 'preis', 'preise', 'guenstig', 'anbieter', 'dienstleister', 'service',
  'beauftragen', 'angebot', 'bestellen', 'kaufen', 'firma',
  // en
  'cost', 'price', 'cheap', 'company', 'order', 'buy', 'quote', 'near me',
  // nl
  'laten', 'prijs', 'goedkoop', 'dienst', 'bestellen', 'aanbieder',
  // fr
  'prix', 'cout', 'coute', 'tarif', 'prestataire', 'commander', 'pas cher',
  // it
  'prezzo', 'costo', 'costi', 'servizio', 'economico', 'ordinare', 'fornitore',
];
const INFORMATIONAL = [
  // de
  'wie', 'anleitung', 'selbst', 'selber', 'tipps', 'unterschied', 'vergleich', 'tutorial', 'diy', 'erklaerung', 'was ist',
  // en
  'how', 'guide', 'yourself', 'difference', 'tips', 'what is', 'vs',
  // nl
  'hoe', 'zelf', 'handleiding', 'uitleg', 'verschil', 'tips',
  // fr
  'comment', 'soi-meme', 'soi meme', 'guide', 'tutoriel', 'difference', 'conseils',
  // it
  'come', 'da soli', 'da solo', 'guida', 'differenza', 'consigli',
];

function norm(s: string): string {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

function countHits(hay: string, tokens: string[]): number {
  // Wortgrenzen-nah: Token als ganzes Wort oder am Wortanfang (deckt Flexion wie "kosten"/"kostet").
  let n = 0;
  for (const tok of tokens) {
    const t = norm(tok);
    const re = new RegExp(`(^|[^a-z0-9])${t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`, 'g');
    if (re.test(hay)) n++;
  }
  return n;
}

export function classifyIntent(
  seedKeyword: string,
  cluster: { name?: string; keywords?: string[] } | undefined,
): Intent {
  const hay = norm([seedKeyword, cluster?.name ?? '', ...(cluster?.keywords ?? [])].join(' '));
  const commercial = countHits(hay, COMMERCIAL);
  const info = countHits(hay, INFORMATIONAL);
  if (commercial > 0 && info === 0) return 'commercial';
  if (info > 0 && commercial === 0) return 'informational';
  return 'mixed';
}

const DIRECTIVE: Record<Intent, string> = {
  informational:
    'SUCHINTENT: rein informativ (Ratgeber/Anleitung). Führe mit echtem Hilfswert (Erklärung, Schritte, Vergleich). MEDIAFIX/Service nur DEZENT: genau EINE klare Service-Erwähnung plus den Abschluss-CTA am Ende — NICHT in Einleitung, Zwischenüberschriften oder "Auf einen Blick" mit Preisen/Werbung führen. Meta-Title und -Description nutzen-/fragenorientiert formulieren (wie/was/Vergleich), nicht preis- oder angebotsgetrieben.',
  commercial:
    'SUCHINTENT: kommerziell/transaktional (Service, Kosten, Anbieter). Service-Nutzen, der verifizierte ab-Preis und der CTA dürfen früh und prominent erscheinen; MEDIAFIX-Vorteile (Bestpreisgarantie, Ausgabeformate, Qualitätsprüfung) klar herausstellen. Dennoch sachlich und hilfreich bleiben, kein reiner Werbetext.',
  mixed:
    'SUCHINTENT: gemischt (DIY + Service). Ausgewogen: zuerst echter Hilfswert/Anleitung, dann der Dienstleister als sinnvolle Alternative mit ab-Preis und CTA. Weder reiner Ratgeber noch reiner Verkaufstext.',
};

export function buildIntentSection(intent: Intent): string {
  return '\n' + DIRECTIVE[intent] + '\n';
}

const LABEL: Record<Intent, string> = {
  informational: 'informativ',
  commercial: 'kommerziell',
  mixed: 'gemischt',
};

export function intentLabel(intent: Intent): string {
  return LABEL[intent];
}
