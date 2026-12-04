# qwc2-orbit3dm

QWC2-Prototyp für die Solothurner Strassenbefahrung. Das Orbit-Panorama öffnet
neben der Karte. Auf der Karte zeigen ein Kamerapunkt und ein Blickkeil die
aktuelle Aufnahme und Blickrichtung.

## QWC2 lokal starten

Node 22 verwenden.

```sh
npm run dev
```

Beim ersten Start installiert npm die gepinnten Frontend-Abhängigkeiten und
erzeugt die QWC-Iconfont. Danach startet der Webpack-Dev-Server. Die Karte und
die Suche verwenden die öffentlichen Solothurner Dienste.

[Solothurner Karte öffnen](http://127.0.0.1:8082/map/). Über **Karte & Werkzeuge
→ Werkzeuge → Strassenbilder** oder den Kameraknopf die Split-View öffnen. Im
eingebetteten Orbit-Viewer anmelden und **Kartenmitte** oder **Aufnahme wählen**
verwenden. Die Kartenmitte liegt beim ersten Start an der Rötistrasse. Mit
dem Dockknopf kann das Panorama auch als schwebendes Fenster verwendet werden.
Das × blendet es aus und erhält die Sitzung bis zum Neuladen der Karte.

**Auf Karte zeigen** zentriert die Karte auf die aktuelle Panoramaaufnahme.
Beim Wechsel ins Originalbild oder in die Orbit-3D-Ansicht wird der
Panorama-Blickkeil ausgeblendet. Unter **Ansicht** lassen sich die
Orbit-Seitenleiste und die Übersichtskarte einzeln umschalten.

## Lokale Abnahmeprofile

| Startbefehl | Zweck |
| --- | --- |
| `ORBIT_PROFILE=fixture npm run dev` | Solothurner Karte mit reproduzierbaren Bildorten und simulierter Bildquelle |
| `ORBIT_PROFILE=bentley QWC_PORT=8084 npm run dev` | Öffentliches Orbit SDK in San Sebastián mit eigener lokaler Kartenansicht |

Beide Profile sind an den Dev-Server gebunden. Die Standardkonfiguration
verwendet die Solothurner Publikation. Der Webpack-Build verwendet ebenfalls
die Standardkonfiguration. `npm test` prüft die LV95-Suche, den Blickkeil,
die Konfiguration und das Routing der öffentlichen Dienste. Zum Vorbereiten
von Tests oder Build aus einer frischen Kopie lässt sich `npm run setup`
separat ausführen.

Die [Safari-Abnahme](docs/safari-abnahme.md) hält die Tests, Korrekturen und
die Sichtprüfung in der geschützten Solothurner Publikation fest.

## In eine QWC2-Anwendung integrieren

Der Plugin-Ordner `frontend/plugins/Orbit3DM/` enthält Komponente, Styles,
SDK-Adapter und LV95-Helfer. Den Einstieg `Orbit3DM.jsx` unter
`pluginsDef.plugins.Orbit3DMPlugin` registrieren und den Eintrag
`"name": "Orbit3DM"` in der normalen Host-Konfiguration ergänzen.
Die SOGIS-Anleitung zeigt die Registrierung, Sprachdateien und den optionalen
Menüeintrag vollständig. [SOGIS-Integration](docs/sogis-integration.md)

`publisher` und `publication` sind Pflichtfelder. `buttonPosition` bestimmt
die Reihenfolge unter den Kartenknöpfen (Standard 5). `searchRadius` ist
die maximale Entfernung in Metern (Standard 50). `boundedSearch` aktiviert
optional die räumliche SDK-Suche bei fehlenden sphärischen Footprints. Der
Adapter prüft auch dabei den Radius. Diese Option ist standardmässig aus.

Orbit kommuniziert in LV95 (`2056`). QWC2 transformiert Suchziele aus der
aktuellen Kartenprojektion nach `EPSG:2056` und stellt Kamerapunkt und
Blickkeil aus diesem CRS in der Kartenprojektion dar. `?lang=en-US` öffnet
den Entwicklungsclient auf Englisch.

## GitHub Pages

`npm run build` erstellt die statische Website in `frontend/prod/`.
Der Build bezieht Konfiguration und Themen von `geo.so.ch`. Karte und Suche
fragen die öffentlichen Solothurner Dienste direkt aus dem Browser ab.
Die Anmeldung für Strassenbilder erfolgt im eingebetteten Orbit-Viewer.

GitHub Actions veröffentlicht den Build bei Änderungen auf `main`.
[Solothurner Prototyp auf GitHub Pages](https://edigonzales.github.io/qwc2-orbit3dm/)

## Prüfung und SDK-Kompatibilität

```sh
npm run setup
npm test
npm --prefix frontend exec -- playwright-core install --only-shell chromium
npm run test:browser
npm run build
```

Der Browsertest startet für die Dauer des Tests einen lokalen Fixture-Client.
Er prüft das native QWC-Menü, responsive Kartenränder, den Erhalt der
Bildquelle, den Schutz bei einem konkurrierenden Werkzeug und die
Kamerakoordinaten in EPSG:3857. GitHub Actions führt die Prüfungen auch bei
Pull Requests aus.

Das Plugin verwendet Orbit SDK `26.2.0`. Aktive Ansicht und Bildübergänge,
Sidebar-Modus, Ausblenden der schwebenden Referenzkarte und die native Lupe
benötigen einzelne versionsgebundene Zugriffe. Die [R1-Prüfung](docs/r1-audit.md)
beschreibt die API-Grenzen und die Tests. Die [SOGIS-Abnahme](docs/sogis-integration.md)
beschreibt den Einbau in die Solothurner App. Den separaten
[SDK-Prototyp](examples/sdk/README.md) gibt es weiterhin für GeoJSON, Bildabruf
und WMS-Experimente.

Der SDK-Prototyp kann Panoramen lokal aus Orbit exportieren und für Panoramax
mit Metadaten versehen. [Export nach Strassenachse](examples/sdk/README.md#panoramen-nach-strassenachse-exportieren)
