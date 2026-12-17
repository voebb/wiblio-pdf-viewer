# Wiblio PDF Viewer

Das Discourse-Plugin zeigt hochgeladene PDFs in einem eingebetteten Viewer über die Beitragsbreite. Im Beitrag gibt es Seitenwahl, eine aufklappbare Seitenübersicht und **Vollbild**. Suche und Zoom stehen im Vollbild zur Verfügung. Direkt im Browser aufgerufene PDF-Kurzlinks führen zum zugehörigen Beitrag und starten den Vollbild-Viewer. Voraussetzung ist ein Beitrag, den das aktuelle Konto sehen darf. Der Viewer bietet Suche, Zoom, Seitenminiaturen und Links zu einzelnen Seiten. **Zurück zum Beitrag**, Browser-Zurück und `Esc` schließen ihn.

Auch geschützte PDF-Anhänge einer Wiblio-Community erscheinen direkt im Beitrag. Der Link muss als Anhang mit dem Dateinamen einschließlich `.pdf` beschriftet sein. Die Vorschau lädt das Dokument über die ursprüngliche Community-Adresse. Bei fehlendem Zugriff bleibt der Link sichtbar und die Vorschau entfällt.

Für reguläre Anhänge ruft die Komponente PDF-Daten über den bestehenden Discourse-Upload ab. **Herunterladen** verwendet den Discourse-Parameter `dl=1`. Bei einem Ladefehler bietet **Im Browser öffnen** den nativen PDF-Viewer an. Die Discourse-Zugriffsprüfungen gelten auch für direkte Links.

## Installation

Das Plugin aus dem [VÖBB-Repository](https://github.com/voebb/wiblio-pdf-viewer) installieren. Für einen lokalen Discourse-Checkout im Discourse-Verzeichnis ausführen:

```sh
git clone https://github.com/voebb/wiblio-pdf-viewer.git plugins/wiblio-pdf-viewer
```

Discourse neu starten und die Einstellung `wiblio_pdf_viewer_enabled` aktivieren. Wenn die ältere gleichnamige Theme-Komponente vorhanden ist, diese beim Wechsel vom Wiblio-Theme lösen.

## Discourse-Kompatibilität

Der Viewer setzt Discourse `2026.12.0-latest` oder neuer voraus. Der erste Kompatibilitätszweig ist `d-compat/2026.12`. Bei einem Checkout des Standardzweigs verwendet Discourse den passenden `d-compat/<Jahr>.<Monat>`-Zweig, sobald er am Remote existiert.

Der [Kompatibilitätsworkflow](.github/workflows/d-compat-branch.yml) läuft montags und kann manuell gestartet werden. Sobald ein stabiles Discourse-Release ab `2026.12` veröffentlicht ist, startet der Workflow die Tests auf dem passenden Kompatibilitätszweig. Fehlt der Zweig, prüft die CI zuerst den aktuellen Stand von `main` gegen das Release. Nur ein erfolgreicher Stand wird übernommen. Der Workflow wartet auf das Ergebnis der Zweigtests.

## Entwicklung

Die Build-Abhängigkeiten für die beiden mitgelieferten PDF.js-Assets stehen im Lockfile. Lizenztexte und Hinweise zu eingebundenen Komponenten liegen in `vendor/`.

```sh
npm ci
npm run build:assets
npx playwright install chromium --only-shell
npm test
```

Der [Plugin-Workflow](.github/workflows/discourse-plugin.yml) führt die Browser-Tests mit Chromium und Firefox aus und vergleicht die neu gebauten PDF.js-Assets mit den eingecheckten Dateien. Mit `WIBLIO_BROWSER=firefox npm test` lässt sich Firefox lokal auswählen.

Den Rails-Request-Test im Discourse-Checkout über `bin/rspec plugins/wiblio-pdf-viewer/spec/requests/pdf_navigation_spec.rb` ausführen. Der Systemtest unter `spec/system/pdf_viewer_spec.rb` prüft die Leiste im echten Discourse-Beitrag und die Rückkehr aus dem Vollbild. `WIBLIO_CHROME` kann auf ein vorhandenes Chromium zeigen. In `codex-lokal` liegen die gemeinsamen Chromium-Bibliotheken unter `$HOME/code/wiblio-umbau/.chat-browser/libs/usr/lib/x86_64-linux-gnu`.
