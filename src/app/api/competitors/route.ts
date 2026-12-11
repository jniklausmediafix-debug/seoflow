import { NextRequest, NextResponse } from 'next/server';
import { isContentCompetitor } from '@/lib/serpFilter';

const TIMEOUT_MS = 10000;
const MAX_CHARS = 5000;
const MAX_COMPETITORS = 5;
const MIN_WORDS = 90; // weniger = Consent-/Bot-Wall oder leere Seite, kein echter Wettbewerbertext

// Realistischer Browser-User-Agent
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

// Nur echte Wettbewerber-Artikelseiten scrapen. Google-Redirects (goto),
// Google-Hosts und reine Startseiten (keine Ranking-Unterseite) werden
// übersprungen — so landet nie eine Bot-/Consent-Seite als "Wettbewerbertext"
// bei Claude.
function isScrapable(raw: string): boolean {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (!/^https?:$/.test(u.protocol)) return false;
  if (/(^|\.)google\.[a-z.]+$/i.test(u.hostname.replace(/^www\./i, ''))) return false;
  if (/\/goto\b/i.test(u.pathname)) return false;
  if (u.pathname === '/' || u.pathname === '') return false; // Startseite ≠ Ranking-Seite
  return true;
}

// Erkennt typische Consent-/Bot-Wall-Seiten, die trotz 200er-Status kommen.
function looksLikeWall(text: string): boolean {
  const t = text.toLowerCase();
  const markers = ['enable javascript', 'javascript is disabled', 'unusual traffic',
    'are you a robot', 'verifying you are human', 'captcha', 'cf-browser-verification'];
  return markers.some((m) => t.includes(m));
}

function extractText(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<nav[\s\S]*?<\/nav>/gi, '')
    .replace(/<header[\s\S]*?<\/header>/gi, '')
    .replace(/<footer[\s\S]*?<\/footer>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .slice(0, MAX_CHARS);
}

async function fetchPage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml',
        'Accept-Language': 'de-DE,de;q=0.9,en;q=0.8',
      },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;
    // Landete die Anfrage per Redirect doch auf einer Google-/goto-Seite? → verwerfen.
    if (!isScrapable(res.url || url)) return null;
    const html = await res.text();
    const text = extractText(html);
    if (looksLikeWall(text)) return null;
    if (text.split(/\s+/).filter(Boolean).length < MIN_WORDS) return null; // zu wenig echter Text
    return text;
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  try {
    const { urls }: { urls: string[] } = await req.json();
    if (!urls?.length) return NextResponse.json({ competitors: [] });

    // Nur echte Ratgeber-Seiten scrapen — Shops/Marktplätze/Video sind als Artikel-
    // Wettbewerber wertlos und würden die Content-Gap-Analyse verzerren.
    const topUrls = urls.filter((u) => isScrapable(u) && isContentCompetitor(u)).slice(0, MAX_COMPETITORS);
    const results = await Promise.all(
      topUrls.map(async (url: string) => {
        const text = await fetchPage(url);
        return text ? { url, text } : null;
      })
    );

    const competitors = results.filter(Boolean) as Array<{ url: string; text: string }>;
    return NextResponse.json({ competitors });
  } catch (err) {
    console.error('[/api/competitors]', err);
    return NextResponse.json({ competitors: [] });
  }
}
