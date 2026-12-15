# MEDIAFIX-Faktenbasis — Checkliste & Status

Verifizierte MEDIAFIX-Preise je Medientyp, automatisch aus den eigenen Hubseiten gecrawlt.
Der Generator nennt **nur** diese Werte; fehlt ein verifizierter Preis, bleibt der Text qualitativ
(keine erfundene Zahl). Stand: 15.12.2026.

## Status je Markt — alle Länder live

| Markt | Domain | Währung | Typen | mit Preis | Drift-Check |
|---|---|---|---|---|---|
| 🇩🇪 Deutschland | mediafix.de | € | 41 | 35 | ✅ upToDate |
| 🇦🇹 Österreich | mediafix.at | € | 41 | 35 | ✅ upToDate |
| 🇨🇭 Schweiz (DE) | mediafix.ch/de | CHF | 38 | 35 | ✅ upToDate |
| 🇨🇭 Schweiz (FR) | mediafix.ch/fr | CHF | 34 | 29 | ✅ upToDate |
| 🇫🇷 Frankreich | mediafix.fr | € | 10 | 7 | ⚠️ promo-abhängig (behalten) |
| 🇮🇹 Italien | mediafixdigitale.it | € | 17 | 14 | ✅ upToDate |
| 🇬🇧 UK | mediafix.co.uk | £ / p | 37 | 33 | ✅ upToDate |
| 🇺🇸 USA | mediafix.com | € | 27 | 17 | ✅ upToDate |
| 🇳🇱 Niederlande | mediafix.nl | € | 34 | 32 | ✅ upToDate |
| 🇧🇪 Belgien (NL) | mediafix.be | € | 34 | 32 | ✅ upToDate |
| 🇧🇪 Belgien (FR) | mediafix.be | € | 33 | 28 | ✅ upToDate |

## Was getestet wurde (15.12.2026)

- [x] **Gespeicherte Basis lädt** in Produktion — alle 11 Märkte.
- [x] **Live-Drift-Check** gegen die echten Seiten — alle upToDate, 0 unerreichbar.
- [x] **Keyword-Matching mehrsprachig** — DE/FR/IT/EN/NL, 28/28 Testfälle treffen den
      richtigen Medientyp mit korrektem Preis (z. B. „convert vhs" → 8.89 €,
      „negatieven digitaliseren" → 0,25 €, „numériser diapositives" → 0,19 €).
- [x] **Währungs-/Pence-Ausgabe** — €, CHF, £ und Sub-£1 als Pence.
- [x] **Datenrettung** überall „individuelles Angebot" (kein Festpreis).

## Besonderheiten / bewusste Entscheidungen

- 🇺🇸 **US: 10 Medientypen ohne Preis** (Klein-/Mittelformate). mediafix.com teilt dort
  einen Cross-Sell-Block über alle Seiten; kein seiteneigener Preis sicher extrahierbar
  → „strict"-Modus lässt nur eindeutige Seiten durch (lieber keine Zahl als eine falsche).
- 🇫🇷 **fr-FR promo-abhängig:** mediafix.fr zeigt eine Rabatt-/Mengenstaffel, der „à partir de"-
  Wert kann schwanken. **Entscheidung (Julian, 15.12.2026): Promopreise behalten**, vor Nutzung
  per „Faktenbasis prüfen" kurz nach-validieren und bei Drift neu crawlen.
- 🇧🇪 **BE** bedient NL- und FR-Seiten an derselben Domain (mediafix.be); Preise = NL-Niveau.
- ℹ️ **UK CD/DVD £5.99**, **UK 16mm ausgelassen** (mehrdeutig), **CH Hasselblad** DE/FR-Differenz —
  alle von Julian abgenommen bzw. als egal eingestuft.

## Wie extrahiert wird

- **€/CHF-Seiten (DE/AT/CH/FR/IT/NL/BE):** Headline-Preiswort (`ab` / `à partir de` / `da` / `vanaf`)
  + Betrag; DIY-Scanner-Kostenprosa wird verworfen.
- **Englische Sites (UK £, US €):** eigener Extraktor — JSON-LD nur bei Produktnamens-Treffer
  (fängt geteilte/falsche JSON-LD), sonst Hero-„from", sonst günstigste Staffelstufe.
  US zusätzlich „strict" (nur eindeutige Seiten).
- **Datenrettung:** immer „individuell" (Staffeltabelle simple/komplex × Kapazität).

## Erneut prüfen / aktualisieren

- **Im Tool:** Button „Faktenbasis prüfen" (Schritt 1) je Markt — validiert live.
- **Per API (Diagnose):**
  - Basis: `/api/factbase?locale=nl-NL`
  - Drift: `/api/factbase?mode=check&locale=en-US`
  - Matching: `/api/factbase?mode=match&locale=nl-NL&seed=negatieven%20digitaliseren`
- **Neu crawlen (bei echten Preisänderungen):**
  `node scripts/buildFactBase.mjs de-DE de-AT de-CH fr-CH fr-FR it-IT en-GB en-US nl-NL nl-BE fr-BE`
  (einzelne Märkte: Locale-Kürzel als Argumente), dann committen + deployen.

## Nicht umgesetzt

- **it-CH** (Schweiz Italienisch) — gleiche Domain wie it-IT, kein eigener CHF-Auftritt gefunden.
