# MEDIAFIX-Faktenbasis — Checkliste & Status

Verifizierte MEDIAFIX-Preise je Medientyp, automatisch aus den eigenen Hubseiten gecrawlt.
Der Generator nennt **nur** diese Werte; fehlt ein verifizierter Preis, bleibt der Text qualitativ
(keine erfundene Zahl). Stand: 15.12.2026.

## Status je Markt

| Markt | Domain | Währung | Typen | mit Preis | Drift-Check | Status |
|---|---|---|---|---|---|---|
| 🇩🇪 Deutschland | mediafix.de | € | 41 | 35 | ✅ upToDate | **live** |
| 🇦🇹 Österreich | mediafix.at | € | 41 | 35 | ✅ upToDate | **live** |
| 🇨🇭 Schweiz (DE) | mediafix.ch/de | CHF | 38 | 35 | ✅ upToDate | **live** |
| 🇨🇭 Schweiz (FR) | mediafix.ch/fr | CHF | 34 | 29 | ✅ upToDate | **live** |
| 🇫🇷 Frankreich | mediafix.fr | € | 10 | 7 | ⚠️ promo-abhängig | **live, mit Vorbehalt** |
| 🇮🇹 Italien | mediafixdigitale.it | € | 17 | 14 | ✅ upToDate | **live** |
| 🇬🇧 UK | mediafix.co.uk | £/p | 37 | 33 | ✅ upToDate | **live** |

NL/BE/US nicht umgesetzt (NL-Sitemap 500, BE gemischt, US offen).

## Was getestet wurde (15.12.2026)

- [x] **Gespeicherte Basis lädt** in Produktion — alle 7 Märkte (Typen/Preise s.o.).
- [x] **Live-Drift-Check** gegen die echten Seiten — 6/7 upToDate, 0 unerreichbar.
      Nur fr-FR weicht ab (Promo, s.u.).
- [x] **Keyword-Matching mehrsprachig** — 15/15 Testfälle in DE/FR/IT/EN treffen den
      richtigen Medientyp mit korrektem Preis (z. B. „convert slides" → 17p,
      „numériser diapositives" → CHF 0.25, „convertire super 8" → 6,99 €).
- [x] **Währungs-/Pence-Ausgabe** — €, CHF, £ und Sub-£1 als Pence („24p").
- [x] **Datenrettung** liefert überall „individuelles Angebot" (kein Festpreis).
- [x] **DE/AT unverändert** — Re-Crawl ergab identische Preise (keine Regression).

## Bekannte Vorbehalte / offene Entscheidungen

- ⚠️ **fr-FR ist promo-abhängig:** mediafix.fr zeigt eine aktive Rabatt-/Mengenstaffel,
  der „à partir de"-Wert schwankt zwischen Abrufen (z. B. Videokassetten 16,09 → 14,94 €).
  Der Drift-Check flaggt das bewusst. **Entscheidung nötig:** fr-FR-Preise mit regelmäßiger
  Nach-Validierung behalten, oder fr-FR (wie Datenrettung) als „individuell" führen?
- ℹ️ **UK CD/DVD = £5.99** steht sauber als „from £5.99" auf der Seite (zufällig = Video-Preis).
  Von Julian als „passt so" bestätigt.
- ℹ️ **UK 16mm bewusst ausgelassen** — Seite zeigt £5.00 *und* £22.99 in verschiedenen
  Einheiten, nicht eindeutig → lieber keine Zahl.
- ℹ️ **CH Hasselblad** DE CHF 4.00 vs. FR CHF 10.00 — von Julian als „egal" eingestuft.

## Wie extrahiert wird (je Markt)

- **€/CHF-Seiten:** Headline-„ab/à partir de/da"-Preis; DIY-Scanner-Kostenprosa wird verworfen.
- **UK (mediafix.co.uk):** eigener Extraktor — JSON-LD nur bei Produktnamens-Treffer
  (fängt die geteilten/falschen JSON-LD-Blöcke der Seite, z. B. Fotos korrekt = 24p),
  sonst Hero „from £X/Xp", sonst günstigste „£X per"-Staffelstufe.
- **Datenrettung:** immer „individuell" (Staffeltabelle simple/komplex × Kapazität).

## Erneut prüfen / aktualisieren

- **Im Tool:** Button „Faktenbasis prüfen" (Schritt 1) je Markt — validiert live.
- **Per API (Diagnose):**
  - Basis: `/api/factbase?locale=de-CH`
  - Drift: `/api/factbase?mode=check&locale=en-GB`
  - Matching: `/api/factbase?mode=match&locale=it-IT&seed=convertire%20super%208`
- **Neu crawlen (bei echten Preisänderungen):**
  `node scripts/buildFactBase.mjs de-DE de-AT de-CH fr-CH fr-FR it-IT en-GB`
  (einzelne Märkte: Locale-Kürzel als Argumente), dann committen + deployen.
