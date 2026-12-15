import { NextRequest, NextResponse } from 'next/server';
import { loadStoredFacts, checkDrift, getFactsForKeyword, formatPrice } from '@/lib/factbase';

export const dynamic = 'force-dynamic';
export const maxDuration = 120; // Live-Crawl von ~41 Seiten

// GET /api/factbase            → eingefrorene Faktenbasis (Zusammenfassung)
// GET /api/factbase?mode=check → live gegen mediafix.de prüfen, Drift zurückgeben
export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get('mode');
  const locale = req.nextUrl.searchParams.get('locale') || 'de-DE';

  if (mode === 'match') {
    const seed = req.nextUrl.searchParams.get('seed') || '';
    const facts = loadStoredFacts(locale);
    const fact = getFactsForKeyword(seed, locale);
    return NextResponse.json({
      locale, seed,
      matchedKey: fact?.key ?? null,
      label: fact?.label ?? null,
      price: fact?.abPrice ? formatPrice(fact.abPrice, facts?.currency) : null,
      priceUnit: fact?.priceUnit ?? null,
    });
  }

  if (mode === 'check') {
    if (!loadStoredFacts(locale)) {
      return NextResponse.json({ locale, hasFactbase: false });
    }
    try {
      const report = await checkDrift(locale);
      return NextResponse.json({ ...report, hasFactbase: true });
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Faktencheck fehlgeschlagen' },
        { status: 500 },
      );
    }
  }

  const facts = loadStoredFacts(locale);
  if (!facts) return NextResponse.json({ error: `Keine Faktenbasis für ${locale}` }, { status: 404 });
  return NextResponse.json({
    locale: facts.locale,
    generatedAt: facts.generatedAt,
    count: facts.mediaTypes.length,
    withPrice: facts.mediaTypes.filter((m) => m.abPrice).length,
    mediaTypes: facts.mediaTypes,
  });
}
