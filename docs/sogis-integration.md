# Orbit3DM in der Solothurner QWC2-App

Die Integration wurde mit `qwc-services/sogis-qwc2-app` auf `2026-lts`
(`fc0e440`), QWC2 `2026.0.30` und Node 22 geprüft.
[Solothurner QWC2-Anwendung](https://github.com/qwc-services/sogis-qwc2-app/tree/2026-lts)

## Plugin einbinden

Den Ordner `frontend/plugins/Orbit3DM/` in der Host-App unter
`js/plugins/Orbit3DM/` ablegen. Die Komponente lädt ihr CSS über den
vorhandenen Webpack-Loader. In `js/appConfig.js` ergänzen.

```js
import Orbit3DMPlugin from './plugins/Orbit3DM/Orbit3DM';

// In pluginsDef.plugins neben den bestehenden Plugins
// Orbit3DMPlugin,
```

Diesen Eintrag an `plugins.common` in `static/config.json` anhängen.

```json
{
  "name": "Orbit3DM",
  "cfg": {
    "publisher": "https://www.digitalmaps.ch",
    "publication": "150449_Kantonsstrassen_Solothurn",
    "searchRadius": 50,
    "buttonPosition": 5
  }
}
```

Die Sprachdateien `de-CH_overrides.json` und `en-US_overrides.json` aus
`frontend/static/translations/` nach `static/translations/` übernehmen.
Existieren gleichnamige Dateien, den Block `messages.orbit3dm` ergänzen.
`loadTranslationOverrides` in der Host-Konfiguration auf `true` setzen.
Damit ist die Integration über den Kameraknopf vollständig.

Für den zusätzlichen Eintrag **Werkzeuge → Strassenbilder** den vorhandenen
`AppMenu`-Import in `js/appConfig.js` durch den optionalen Anschluss ersetzen.
Der bestehende `SoTopBarPlugin({AppMenu: AppMenu, …})` kann so bleiben.

```js
import AppMenu from './plugins/Orbit3DM/OrbitAppMenu';
```

In der Desktop-TopBar `cfg.appMenuClearsTask` auf `false` setzen und in
`cfg.menuItems` unter `Tools.subitems` ergänzen.

```json
{"key": "Orbit3DM", "title": "orbit3dm.title", "icon": "camera"}
```

## Temporäre Fixture-Abnahme

1. Den genannten Host-Zweig in einem temporären Verzeichnis klonen und die Änderungen oben anwenden.
2. `frontend/js/fixture.js` und `fixture.css` nach `js/` im Host kopieren. Im kopierten JavaScript den Geometrieimport auf `./plugins/Orbit3DM/geometry.mjs` ändern. In `js/appConfig.js` testweise `import {createFixtureViewer} from './fixture';` und `pluginsDef.cfg.Orbit3DMPlugin: {createViewer: createFixtureViewer}` ergänzen.
3. Im lokalen Checkout den Matomo-Scriptblock aus `index.html` entfernen. `npm ci --include=dev` ausführen. Für die Themen-Generierung ohne SOGIS-Backend eine Datei `themesConfig.audit.json` mit `{"themes":{"items":[],"subdirs":[],"backgroundLayers":[]}}` anlegen und `QWC2_THEMES_CONFIG=themesConfig.audit.json npm run build` ausführen.
4. Das bereits erzeugte `frontend/prod/themes.json` aus dem Orbit3DM-Repository nach `prod/themes.json` im Host kopieren. Es enthält das öffentliche Solothurner Thema mit Rötistrasse als Kartenmitte. Den Host mit `python3 -m http.server 8092 --bind 127.0.0.1 --directory prod` lokal bereitstellen.
5. In der Karte über den Kameraknopf öffnen und **Kartenmitte** wählen. Unter **Werkzeuge** das Messwerkzeug öffnen. Die Kartenwahl im Plugin bleibt gesperrt. Schliessen und über **Werkzeuge → Strassenbilder** wieder öffnen. Das Bild und das aktive Messwerkzeug bleiben erhalten.

Der echte Host baute erfolgreich und zeigte das Fixture an der Rötistrasse.
Kameraknopf, Menüeintrag, konkurrierendes Messwerkzeug und Wiederöffnen
wurden im lokalen Host geprüft. Die geschützte Publikation wurde separat in
Safari mit dem Prototyp geprüft. [R1-Abnahme](r1-audit.md)
