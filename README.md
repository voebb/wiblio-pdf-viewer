# Wiblio PDF Viewer

Die Discourse-Theme-Komponente ergänzt PDF-Anhänge in Beiträgen um **PDF öffnen**. Die Vollbildansicht bietet Suche, Zoom, Seitenminiaturen und einen Link zur aktuellen Seite. **Zurück zum Beitrag**, Browser-Zurück und `Esc` schließen sie. Beim Öffnen aus einem Beitrag bleiben Scrollposition und Fokus erhalten.

Die Komponente ruft die PDF-Datei über den vorhandenen Anhangslink im Browser ab. Private Uploads nutzen die bestehende Discourse-Sitzung. Ein Download bleibt auch bei einem Ladefehler verfügbar. Fremde Hosts müssen den Browserzugriff per CORS erlauben.

## Installation

Ein Archiv des Repositorys in **Administration → Erscheinungsbild → Komponenten** hochladen und **Wiblio PDF Viewer** dem Wiblio-Theme zuordnen. Das Archiv lässt sich in der VM aus dem Commit erzeugen.

```sh
git archive --format=tar.gz -o ../wiblio-pdf-viewer.tar.gz HEAD
```

## Entwicklung

Die beiden ausgelieferten Assets enthalten PDF.js samt Worker, Bilddecodern, PDF-Schriften und Zeichenkodierungen. Die Build-Abhängigkeiten sind im Lockfile festgeschrieben. Lizenztexte stehen in `vendor/`.

```sh
npm ci
npm run build:assets
npx playwright install chromium --only-shell
npm test
```

`WIBLIO_CHROME` kann auf ein vorhandenes Chromium zeigen. In `codex-lokal` stehen die gemeinsamen Chromium-Bibliotheken unter `$HOME/code/wiblio-umbau/.chat-browser/libs/usr/lib/x86_64-linux-gnu` zur Verfügung.
