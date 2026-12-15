'use client';

import { useState } from 'react';

interface DriftChange { key: string; label: string; url: string; stored: string | null; live: string | null }
interface DriftReport {
  locale: string;
  hasFactbase?: boolean;
  checkedAt: string;
  storedGeneratedAt: string | null;
  total: number;
  upToDate: boolean;
  changes: DriftChange[];
  unreachable: Array<{ key: string; label: string; status: number }>;
}

const LOCALE_LABELS: Record<string, string> = {
  'de-DE': 'Deutschland', 'de-AT': 'Österreich', 'de-CH': 'Schweiz (DE)',
  'fr-FR': 'Frankreich', 'fr-CH': 'Schweiz (FR)', 'fr-BE': 'Belgien (FR)',
  'nl-NL': 'Niederlande', 'nl-BE': 'Belgien (NL)', 'en-GB': 'UK', 'en-US': 'USA',
  'it-IT': 'Italien', 'it-CH': 'Schweiz (IT)',
};

function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch { return iso; }
}

const price = (p: string | null) => (p ? `ab ${p} €` : 'kein Festpreis');

export default function FactbaseCheck({ locale = 'de-DE' }: { locale?: string }) {
  const [status, setStatus] = useState<'idle' | 'checking' | 'done' | 'error'>('idle');
  const [report, setReport] = useState<DriftReport | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const marketLabel = LOCALE_LABELS[locale] ?? locale;

  const runCheck = async () => {
    setStatus('checking');
    setErrorMsg(null);
    try {
      const res = await fetch(`/api/factbase?mode=check&locale=${encodeURIComponent(locale)}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Prüfung fehlgeschlagen');
      setReport(data as DriftReport);
      setStatus('done');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Fehler');
      setStatus('error');
    }
  };

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">MEDIAFIX-Faktenbasis — {marketLabel}</h3>
          <p className="text-xs text-slate-500">
            ab-Preise &amp; Formate für diesen Markt — gegen die Live-Seiten prüfen, bevor du Texte erzeugst.
          </p>
        </div>
        <button
          type="button"
          onClick={runCheck}
          disabled={status === 'checking'}
          className="flex shrink-0 items-center gap-1.5 rounded-lg bg-brand-600 px-3 py-1.5 text-sm font-medium text-white transition-colors hover:bg-brand-700 disabled:opacity-50"
        >
          {status === 'checking' ? (
            <>
              <svg className="h-4 w-4 animate-spin" fill="none" viewBox="0 0 24 24">
                <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z" />
              </svg>
              Prüfe…
            </>
          ) : (
            <>
              <svg className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth={2} viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" d="M4 4v5h.582m15.356 2A8.001 8.001 0 004.582 9m0 0H9m11 11v-5h-.581m0 0a8.003 8.003 0 01-15.357-2m15.357 2H15" />
              </svg>
              Faktenbasis prüfen
            </>
          )}
        </button>
      </div>

      {status === 'error' && (
        <div className="mt-3 rounded-lg bg-red-50 p-2.5 text-xs text-red-700">{errorMsg}</div>
      )}

      {status === 'done' && report && report.hasFactbase === false && (
        <div className="mt-3 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
          Für den Markt <strong>{marketLabel}</strong> gibt es noch keine Faktenbasis — für diesen Markt werden
          vorsorglich keine MEDIAFIX-Preise in den Texten genannt.
        </div>
      )}

      {status === 'done' && report && report.hasFactbase !== false && (
        <div className="mt-3 space-y-2 text-xs">
          {report.upToDate ? (
            <div className="flex items-center gap-2 rounded-lg bg-emerald-50 p-2.5 text-emerald-800">
              <svg className="h-4 w-4 shrink-0" fill="currentColor" viewBox="0 0 20 20">
                <path fillRule="evenodd" d="M16.707 5.293a1 1 0 010 1.414l-8 8a1 1 0 01-1.414 0l-4-4a1 1 0 011.414-1.414L8 12.586l7.293-7.293a1 1 0 011.414 0z" clipRule="evenodd" />
              </svg>
              <span>
                Faktenbasis aktuell — alle {report.total} Medientypen stimmen mit mediafix.de überein.
                <span className="text-emerald-600"> (geprüft {fmtDate(report.checkedAt)})</span>
              </span>
            </div>
          ) : (
            <div className="rounded-lg bg-amber-50 p-2.5 text-amber-900">
              <p className="font-semibold">
                ⚠ Abweichungen gefunden ({report.changes.length} Preis{report.changes.length === 1 ? '' : 'e'}
                {report.unreachable.length ? `, ${report.unreachable.length} Seite(n) nicht erreichbar` : ''}):
              </p>
              {report.changes.length > 0 && (
                <ul className="mt-1.5 space-y-1">
                  {report.changes.map((c) => (
                    <li key={c.key} className="flex flex-wrap items-baseline gap-1.5">
                      <span className="font-medium text-amber-950">{c.label}:</span>
                      <span className="text-amber-700 line-through">{price(c.stored)}</span>
                      <span>→</span>
                      <span className="font-semibold text-amber-950">{price(c.live)}</span>
                    </li>
                  ))}
                </ul>
              )}
              {report.unreachable.length > 0 && (
                <p className="mt-1.5 text-amber-700">
                  Nicht erreichbar: {report.unreachable.map((u) => `${u.label} (${u.status})`).join(', ')}
                </p>
              )}
              <p className="mt-2 border-t border-amber-200 pt-2 text-amber-700">
                Zum Übernehmen: <code className="rounded bg-amber-100 px-1">node scripts/buildFactBase.mjs</code> neu laufen lassen und deployen.
              </p>
            </div>
          )}
          <p className="text-slate-400">
            Eingefrorene Basis vom {fmtDate(report.storedGeneratedAt)}.
          </p>
        </div>
      )}

      {status === 'idle' && (
        <p className="mt-2 text-[11px] text-slate-400">
          Noch nicht geprüft. Der Check lädt ~40 mediafix.de-Seiten und vergleicht die ab-Preise.
        </p>
      )}
    </div>
  );
}
