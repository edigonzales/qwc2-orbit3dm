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

## Plugin für `geo.so.ch/map` freischalten

Im Pipeline-Repository
[`api_webgisclient/qwc-service/sql2json/template.json`](https://github.com/sogis/pipelines/blob/master/api_webgisclient/qwc-service/sql2json/template.json)
bearbeiten. Unter `resources.qwc2_config.config.plugins` kommt je ein
Eintrag zu den vorhandenen Listen hinzu.

| Liste | Eintrag |
| --- | --- |
| `desktop` | `{"name": "Orbit3DM", "cfg": {"publisher": "https://www.digitalmaps.ch", "publication": "150449_Kantonsstrassen_Solothurn", "buttonPosition": 5}}` |
| `mobile` | `{"name": "Orbit3DM", "cfg": {"publisher": "https://www.digitalmaps.ch", "publication": "150449_Kantonsstrassen_Solothurn", "buttonPosition": 3}}` |

In beiden Listen gehört der folgende Menüeintrag unter
`TopBar → cfg.menuItems → Tools → subitems`. Er erscheint als
**Werkzeuge → Strassenbilder**.

```json
{
  "key": "Orbit3DM",
  "icon": "camera",
  "title": "orbit3dm.title"
}
```

`template.json` gilt für den Tenant `default` auf `geo.so.ch/map`.
`mysoch_template.json` steuert separat den Tenant `mysoch`. Jenkins
erzeugt pro Tenant eine `mapViewerConfig.json`. Der Browser erhält die
Konfiguration von `qwc-service` unter `/map/config.json`.
[Konfigurationserzeugung in Jenkins](https://github.com/sogis/jenkins-shared-libs/blob/7274c4ab439d5513919036c411b9a8187199b1c6/vars/createConfigs.groovy)

## Ausrollen und prüfen

Den produktiven Build im Viewer-Repository ausführen. Der zuvor geprüfte
Release-Tag `v2026.15-lts` verwendet dafür Node.js 24.

```sh
npm ci
npm run prod
```

Das Dockerfile kopiert `prod/` nach `/qwc2` ins Image. Den Build mit einem
neuen Release-Tag in der Registry des Deployments veröffentlichen.
[Viewer-Build-Pipeline](https://github.com/qwc-services/sogis-qwc2-app/blob/v2026.15-lts/.github/workflows/main.yml) · [Viewer-Dockerfile](https://github.com/qwc-services/sogis-qwc2-app/blob/v2026.15-lts/Dockerfile)

1. Im Pipeline-Branch den neuen Image-Tag in
   [`api_webgisclient/qwc-service/deployment/qwc-service_deployment_integration.params`](https://github.com/sogis/pipelines/blob/master/api_webgisclient/qwc-service/deployment/qwc-service_deployment_integration.params)
   unter `TAG` setzen. Bei einem anderen Image-Repository auch `IMAGENAME`
   anpassen.
2. Den Jenkins-Job `gdi/qwc-service` mit diesem `branch`, dem
   `namespace=gdi-integration` und `deploymentType=Rollout` starten. Der Job
   erzeugt die Konfiguration und rollt das konfigurierte Viewer-Image aus.
   [Jenkinsfile für qwc-service](https://github.com/sogis/pipelines/blob/master/api_webgisclient/qwc-service/Jenkinsfile)
3. Auf der Integrationsadresse `/map/config.json` auf den Eintrag in
   `plugins.desktop` und `plugins.mobile` prüfen. Den Kameraknopf und
   **Werkzeuge → Strassenbilder** öffnen. Mit einem persönlichen
   Digital-Survey-Konto an der Rötistrasse ein echtes Solothurner Panorama
   laden und Kamerapunkt, Blickkeil sowie den Wechsel ins Detailbild prüfen.
   Bei der bestehenden Einstellung `globallyDisableDockableDialogs: true`
   bleibt das Fenster angedockt. Beim Wechsel zwischen breiter und schmaler
   Ansicht muss sich der Kartenrand mit der Dockseite ändern.
   [Safari-Abnahme des Prototyps](safari-abnahme.md)
4. Nach der Abnahme denselben Image-Tag in
   [`qwc-service_deployment_production.params`](https://github.com/sogis/pipelines/blob/master/api_webgisclient/qwc-service/deployment/qwc-service_deployment_production.params)
   übernehmen. Den Job mit `namespace=gdi-production` und
   `deploymentType=Rollout` ausführen. SDK-Laden, Anmeldung und Panorama auf
   `geo.so.ch/map` erneut prüfen.
