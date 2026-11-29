# Orbit3DM · Bereinigung R1

Ausgangsstand `e64bec5` auf `main`, Node 22, QWC2 `2026.0.30` und Orbit SDK `26.2.0`. Im frischen Arbeitsbaum liefen `npm run setup`, `npm test` (9 Tests), `npm run build` und `ORBIT_PROFILE=fixture QWC_PORT=8088 npm run dev`. Im Browser öffneten Kameraknopf und Kartenmitte eine Fixture-Aufnahme. Webpack meldete die vorhandenen Bundle-Grössenwarnungen. Die frühere Safari-Abnahme dokumentiert die echte Solothurner Publikation und GitHub Pages.

| Befund | Betroffene Stellen und kleine Korrektur | Regressionsrisiko |
| --- | --- | --- |
| Plugin und Demo sind vermischt | `frontend/js/Orbit3DM.jsx`, `js/orbit/`, `appConfig.js` und die eigenständige SDK-Seite. Das Plugin als kopierbaren Ordner mit einem Einstiegspunkt anordnen. | Fixture, Bentley und die SDK-Testseite verlieren ihre Einstiege. |
| Das Menü aktiviert eine künstliche URL | `OrbitAppMenu.jsx` und `appConfig.js`. Für den zusätzlichen Menüeintrag den QWC2-Menüpfad mit einem kleinen Host-Anschluss verwenden. | Ein normales exklusives Werkzeug schliesst den Viewer oder beendet das bereits aktive Werkzeug. |
| Webpack verändert QWC2-Quellcode | `qwc-compat-loader.cjs`. Native Fenster- und Portal-API für den Wechsel des Dockrands prüfen. | Veraltete Kartenränder beim Wechsel der Bildschirmbreite, verlorene Viewer-Sitzung bei Remount. |
| SDK-Interna und überholte Suchanfragen | `js/orbit/sdk.js`. Öffentliche Methoden und Events bevorzugen, verbleibende Ausnahmen prüfen und eingrenzen. | Veralteter Keil, fehlerhafte Lupe, Sitzungswechsel während einer Fotoanfrage. |
| Konfiguration, Projektion und Build hängen an Demo-Annahmen | Plugin, `scripts/setup.cjs`, `webpack.config.js`, Sprachdatei. Host-Properties und vorhandene QWC2-Transformation verwenden, npm-Setup vereinfachen. | Falsche Marker ausserhalb LV95, Start oder Pages-Build schlägt fehl. |
| Die Host-Einbindung ist separat unbelegt | `frontend/dev/`, README und Pages-Workflow. Echte SOGIS-App im temporären Checkout bauen und prüfen. | Abhängigkeit von einem versteckten Bestandteil des Entwicklungsclients. |

Panoramax und Cyclomedia verwenden QWC2-Kartenwerkzeuge; Cyclomedia nutzt auch das native Fenster. View3D und ObliqueView zeigen, wie zusätzliche Kartenansichten integriert werden. `AppMenu` ruft normalerweise `setCurrentTask` auf. Für eine dauerhafte Nebenansicht muss Sichtbarkeit vom aktiven Werkzeug getrennt bleiben. `ResizeableWindow` stellt über ein Portal den Viewer-DOM bereit und koppelt die Karteneinrückung an Fensterzustand und Sichtbarkeit. Sourcepoles PlotInfoTool und die Solothurner App verwenden gewöhnliche `pluginsDef.plugins`-Einträge. Die Referenzen wurden in den Zweigen `2026-lts` von QWC2 (`8a1eb79`) und SOGIS (`fc0e440`) sowie in qwc2-extra (`e2e351e`) geprüft.

Erhalten bleiben die Kartenmitte und einzelne Kartenwahl, die sphärische Suche innerhalb von 50 m, die vorherige Aufnahme bei fehlendem Treffer, Kamerapunkt und Blickkeil, die Detail- und 3D-Wechsel, Zentrieren, Sidebar und Übersichtskarte. Rechts und unten andocken, Abdocken und Ausblenden müssen die Sitzung erhalten. Der Entwicklerclient behält Solothurn, Fixture und Bentley sowie den eigenständigen SDK-Versuch.

R1.1 · Der separat registrierbare Plugin-Ordner enthält Komponente, CSS, Adapter und Geometrien. Fixture und Bentley-Konfiguration liegen in der Dev-App, die unveränderte Testseite in `examples/sdk/`. Alle 9 Tests, der Produktionsbuild und das Öffnen einer Fixture-Aufnahme nach Dev-Server-Neustart waren erfolgreich. Der Diff enthält keine zusätzlichen Laufzeitabhängigkeiten.
