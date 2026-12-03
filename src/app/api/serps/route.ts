import { NextRequest, NextResponse } from 'next/server';
import type { SerpResult, LocaleValue } from '@/types';
import { LOCALE_CONFIG } from '@/types';

const DATAFORSEO_BASE = 'https://api.dataforseo.com/v3';

function authHeader() {
  const creds = `${process.env.DATAFORSEO_LOGIN}:${process.env.DATAFORSEO_PASSWORD}`;
  return `Basic ${Buffer.from(creds).toString('base64')}`;
}

// Google liefert zeitweise statt der echten Ziel-URL einen verschlüsselten
// Redirect (google.com/goto?url=…) mit domain="google.com". Die echte Seite
// steckt dann nur noch im breadcrumb (Host) bzw. gelegentlich im title-Feld.
// Diese Helfer stellen Host/Domain daraus wieder her, damit weder die Anzeige
// noch die Wettbewerbsanalyse auf "google.com" zeigt.
function isGoogleRedirect(url: string, domain: string): boolean {
  return /\/goto\?/i.test(url)
    || !/^https?:\/\//i.test(url)
    || /(^|\.)google\.[a-z.]+$/i.test(domain.replace(/^www\./i, ''));
}

function originFromBreadcrumb(breadcrumb: string): string {
  const first = (breadcrumb || '').trim().split(/\s+/)[0] || '';
  if (!first) return '';
  const withScheme = /^https?:\/\//i.test(first) ? first : `https://${first}`;
  try { return new URL(withScheme).origin; } catch { return ''; }
}

function hostname(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./i, ''); } catch { return ''; }
}

export async function POST(req: NextRequest) {
  try {
    const { seedKeyword, locale }: { seedKeyword: string; locale?: LocaleValue } = await req.json();
    const lc = LOCALE_CONFIG[locale ?? 'de-DE'] ?? LOCALE_CONFIG['de-DE'];
    const { locationName, languageName } = lc;

    if (!seedKeyword?.trim()) {
      return NextResponse.json({ error: 'seedKeyword is required' }, { status: 400 });
    }

    const res = await fetch(
      `${DATAFORSEO_BASE}/serp/google/organic/live/advanced`,
      {
        method: 'POST',
        headers: {
          Authorization: authHeader(),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify([{
          keyword: seedKeyword.trim(),
          location_name: locationName,
          language_name: languageName,
          device: 'desktop',
          depth: 10,
        }]),
      }
    );

    if (!res.ok) throw new Error(`DataForSEO SERP error: ${res.status}`);

    const data = await res.json();

    if (data.status_code && data.status_code !== 20000) {
      throw new Error(data.status_message ?? 'DataForSEO error');
    }

    const items: unknown[] = data?.tasks?.[0]?.result?.[0]?.items ?? [];

    const results: SerpResult[] = items
      .filter((item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null &&
        (item as Record<string, unknown>).type === 'organic'
      )
      .map((item) => {
        const rawUrl = String(item.url ?? '');
        const rawDomain = String(item.domain ?? '');
        let title = String(item.title ?? '');
        let url = rawUrl;

        // Redirect-/Degradiert-Fall: echte URL aus title (falls dort eine URL
        // steht) oder sonst den Host aus dem breadcrumb rekonstruieren.
        if (isGoogleRedirect(rawUrl, rawDomain)) {
          const titleIsUrl = /^https?:\/\//i.test(title);
          url = (titleIsUrl ? title : '') || originFromBreadcrumb(String(item.breadcrumb ?? ''));
          if (titleIsUrl) title = String(item.website_name ?? '') || hostname(url);
        }

        const domain = hostname(url);
        return {
          position: Number(item.rank_group ?? 0),
          title,
          url,
          domain,
          description: String(item.description ?? ''),
        };
      })
      // Nur verwertbare Treffer mit echter Fremd-Domain (kein leeres/Google-Ergebnis)
      .filter((r) => r.url !== '' && r.domain !== '' && !/(^|\.)google\.[a-z.]+$/i.test(r.domain))
      .slice(0, 10);

    return NextResponse.json({ results });
  } catch (err) {
    console.error('[/api/serps]', err);
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'SERP-Abfrage fehlgeschlagen' },
      { status: 500 }
    );
  }
}
