// Trennt inhaltliche Ratgeber-Wettbewerber von Shops, Marktplätzen, Preisvergleichen
// und Video-/Social-Plattformen. Für einen ARTIKEL-Generator taugen Shop- und
// Produktlisten (amazon, ebay, pearl …) nicht als Content-Benchmark — gegen sie zu
// "differenzieren" liefert kein sinnvolles Signal. Sie werden aus der Wettbewerber-
// Analyse (SERP-Titel/Snippets + Scrape) herausgefiltert.
const NON_CONTENT_HOSTS = [
  // Shops & Marktplätze
  'amazon.', 'ebay.', 'ebay-kleinanzeigen.', 'kleinanzeigen.de', 'pearl.de', 'otto.de',
  'kaufland.', 'real.de', 'conrad.', 'cyberport.', 'notebooksbilliger.', 'mediamarkt.',
  'saturn.', 'galaxus.', 'digitec.',
  // Preisvergleiche / Aggregatoren
  'idealo.', 'billiger.de', 'guenstiger.de', 'check24.', 'preisvergleich.', 'geizhals.',
  'shopping.google',
  // Video / Social (keine Textartikel)
  'youtube.com', 'youtu.be', 'tiktok.com', 'pinterest.', 'facebook.com', 'instagram.com',
  'reddit.com', 'x.com', 'twitter.com',
];

function hostOf(urlOrDomain: string): string {
  try {
    const u = /^https?:\/\//i.test(urlOrDomain) ? urlOrDomain : `https://${urlOrDomain}`;
    return new URL(u).hostname.replace(/^www\./i, '').toLowerCase();
  } catch {
    return (urlOrDomain || '').replace(/^www\./i, '').toLowerCase();
  }
}

export function isContentCompetitor(urlOrDomain: string): boolean {
  const host = hostOf(urlOrDomain);
  if (!host) return false;
  if (/(^|\.)google\.[a-z.]+$/i.test(host)) return false;
  return !NON_CONTENT_HOSTS.some((h) => host.includes(h));
}
