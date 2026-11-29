# Orbit3DM in den Solothurner Web GIS Client integrieren

Der Plugin-Code gehört ins SO!GIS-Viewer-Repository. Die Freischaltung für
`geo.so.ch/map` erfolgt im Pipeline-Repository über das QWC-Konfigurationstemplate.

## 1. Prototyp bauen und prüfen

Die folgenden Befehle laufen im Repository `qwc2-orbit3dm` mit Node.js 22.

```sh
npm run setup
npm test
npm run build
```

`setup` installiert die gepinnten Frontend-Abhängigkeiten und erzeugt die
QWC-Iconfont. Der Build erstellt die statische Demo in `frontend/prod/`.
Sie lässt sich über einen Webserver öffnen und verwendet die öffentlichen
Solothurner Kartendienste sowie die bestehende Orbit-Publikation. Für SO!GIS
wird der Plugin-Quellcode beim Build des bestehenden Viewers mitgebündelt.

## 2. Plugin in SO!GIS einbauen

Der geprüfte Ausgangspunkt ist der Viewer-Tag `v2026.15-lts`. Das
Pipeline-Archiv referenziert ihn für Test, Integration und Produktion. Er
verwendet wie der Prototyp `qwc2-lts` in Version `2026.0.30`.
[SO!GIS-Viewer am Release-Tag](https://github.com/qwc-services/sogis-qwc2-app/tree/v2026.15-lts)

| Quelle in diesem Repo | Ziel im SO!GIS-Viewer |
| --- | --- |
| [`frontend/js/Orbit3DM.jsx`](../frontend/js/Orbit3DM.jsx) | `js/plugins/Orbit3DM.jsx` |
| [`frontend/js/Orbit3DM.css`](../frontend/js/Orbit3DM.css) | `js/plugins/Orbit3DM.css` |
| [`frontend/js/orbit/sdk.js`](../frontend/js/orbit/sdk.js) | `js/plugins/orbit/sdk.js` |
| [`frontend/js/orbit/geometry.mjs`](../frontend/js/orbit/geometry.mjs) | `js/plugins/orbit/geometry.mjs` |
| [`messages.orbit3dm` aus `de-CH_overrides.json`](../frontend/static/translations/de-CH_overrides.json) | In `static/translations/de-CH.json` unter `messages` ergänzen |

In `js/appConfig.js` eine Wrapper-Komponente als `Orbit3DMPlugin` unter
`pluginsDef.plugins` eintragen. In `js/app.jsx` den gemeinsamen
Sichtbarkeitszustand über einen React-Context um `StandardApp` bereitstellen.
Der Wrapper reicht `visible` und `onVisibilityChange` an `Orbit3DM` weiter.
In der bestehenden `SoTopBarPlugin`-Registrierung den `AppMenu`-Anschlusspunkt
mit einem Wrapper belegen, der in `openExternalUrl` den Befehl
`orbit3dm:open` abfängt und den Viewer öffnet. Die Menüeinträge stammen aus
der Laufzeitkonfiguration in Schritt 3. Andere URLs gehen an den bisherigen
Handler. So verwenden Kameraknopf und Menü denselben Zustand.
[Plugin-Registrierung im SO!GIS-Viewer](https://github.com/qwc-services/sogis-qwc2-app/blob/v2026.15-lts/js/appConfig.js) · [Context und Menüanbindung im Prototyp](../frontend/js/app.jsx)

Im SO!GIS-Build die Solothurner Standardpublikation verwenden. Die
Fixture- und Bentley-Profile dienen der lokalen Entwicklung. Für den Wechsel
zwischen rechter und unterer Dockseite die
[Korrektur für `ResizeableWindow`](../frontend/server/qwc-compat-loader.cjs)
als gezielte Webpack-Loader-Regel für diese QWC-Komponente übernehmen.

Der SO!GIS-Build läuft im Viewer-Repository. Die Pipeline des geprüften
Release-Tags verwendet Node.js 24.

```sh
npm ci
npm run prod
```

Das bestehende Dockerfile kopiert `prod/` ins Image unter `/qwc2`.
Den Build mit einem neuen Release-Tag in der vom Deployment verwendeten
Registry veröffentlichen.
[Viewer-Build-Pipeline](https://github.com/qwc-services/sogis-qwc2-app/blob/v2026.15-lts/.github/workflows/main.yml) · [Viewer-Dockerfile](https://github.com/qwc-services/sogis-qwc2-app/blob/v2026.15-lts/Dockerfile)

## 3. Plugin für `geo.so.ch/map` freischalten

Im Pipeline-Repository
[`api_webgisclient/qwc-service/sql2json/template.json`](https://github.com/sogis/pipelines/blob/master/api_webgisclient/qwc-service/sql2json/template.json)
bearbeiten. Unter `resources.qwc2_config.config.plugins` kommt je ein
Eintrag zu den vorhandenen Listen hinzu.

| Liste | Eintrag |
| --- | --- |
| `desktop` | `{"name": "Orbit3DM", "cfg": {"buttonPosition": 5}}` |
| `mobile` | `{"name": "Orbit3DM", "cfg": {"buttonPosition": 3}}` |

In beiden Listen gehört der folgende Menüeintrag unter
`TopBar → cfg.menuItems → Tools → subitems`. Er erscheint als
**Werkzeuge → Strassenbilder**.

```json
{
  "key": "Orbit3DM",
  "icon": "camera",
  "title": "orbit3dm.title",
  "url": "orbit3dm:open"
}
```

`template.json` gilt für den Tenant `default` auf `geo.so.ch/map`.
`mysoch_template.json` steuert separat den Tenant `mysoch`. Jenkins
erzeugt pro Tenant eine `mapViewerConfig.json`. Der Browser erhält die
Konfiguration von `qwc-service` unter `/map/config.json`.
[Konfigurationserzeugung in Jenkins](https://github.com/sogis/jenkins-shared-libs/blob/7274c4ab439d5513919036c411b9a8187199b1c6/vars/createConfigs.groovy)

## 4. Ausrollen und prüfen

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
