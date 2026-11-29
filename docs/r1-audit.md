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

R1.2 · Das optionale TopBar-Binding leitet genau einen nativen Menüeintrag zur QWC-Store-Aktion. Layerbaum und Panorama blieben gleichzeitig sichtbar. Die native Fenster-API aktualisierte im Browser Kartenbreite und -höhe beim Wechsel 1240 → 760 → 1240 px. Abdocken gab die ganze Kartenbreite frei, Schliessen und Kameraknopf erhielten die geöffnete Fixture-Aufnahme. Der Webpack-Quellpatch und sein textbasierter Test entfallen. Die 8 übrigen Tests und der Produktionsbuild waren erfolgreich.

## R1.3 · Orbit-SDK und asynchrone Suche

| Stelle | Entscheidung in SDK 26.2.0 |
| --- | --- |
| Bereitschaft und Kartenwerte | Das dokumentierte `isReady` schützt die Initialisierung. `getFieldOfViews2D()` und die SDK-Signale liefern Position, Modus, Richtung und Öffnungswinkel. |
| Aktive Ansicht, Maximierung und Bildübergang | Versionsgebundener, lesender Zugriff. `getFieldOfViews2D()` liefert alle Ansichten, `getViewVector()` keine eindeutige View-ID oder den Bildtyp. Das Workspace-Ereignis liefert einen verzögerten serialisierten Zustand. Der Adapter liest benötigte Layout- und Öffnungswerte einheitlich aus dem Workspace und ordnet Fokus-Ereignisse dem nativen View zu. |
| Orbit-Seitenleiste | Bentley dokumentiert Aktionen für Sichtbarkeit und Position. Ein kleiner lesender Zugriff prüft die Publikationsfreigabe. `setSidebarMode` stellt nach dem Einblenden den bisherigen Modus wieder her. |
| Übersichtskarte | Versionsgebundene CSS-Regel im Orbit-Root blendet nur die schwebende Referenzkarte samt Vergrösserungsknopf aus. Der SDK-Referenz sind Positionsänderung und Ansichtsabfragen zu entnehmen, aber kein Laufzeitschalter für die Anzeige. |
| Lupe | Die ausgelieferte native Aktion übergibt im genauen planaren Zweig keine Optionen, der anschliessende Zugriff auf `startupFocusPosition` löst den dokumentierten Fehler aus. `openPhoto(MapObject)` ersetzt den nativen Hotspot nicht. Der Adapter füllt die fehlende Option ausschliesslich für diesen Aufruf und SDK 26.2.0 auf, stellt Originalmethoden beim Workspace-Wechsel oder Schliessen wieder her und testet den Fehlerpfad mit und ohne Eingriff. |

Die Suche wird bereits vor den Footprints gesperrt. Beim Ausblenden, Workspace-Wechsel und Unmount endet die Wartezeit auf alte Antworten. Aufruf und Freigabe der Karte prüfen den jeweiligen Abbruch. Orbit bietet für bereits ausgelöste native Fotoöffnungen keinen Abbruchparameter. Deren verspätete Antworten schliessen keine neue QWC-Suche ab. Listener, Animation-Callbacks und Timer werden freigegeben.

13 Tests und der Produktionsbuild waren erfolgreich. Im öffentlichen Bentley-Profil erschienen eine sphärische Aufnahme und ihr Blickkeil. Beim Wechsel zu 3D verschwand die Kamerafunktion und bei der Rückkehr war sie wieder verfügbar. Die Orbit-Seitenleiste liess sich einblenden. Die Tests prüfen den Minimap-Stil und den Lupenfehler isoliert, einschliesslich Freigabe und Cleanup. Die geschützte Solothurner Publikation zeigte im neu geladenen Safari den Login. Ihre Lupen- und Minimap-Abnahme bleibt daher offen.

[Bentley Viewer3DM API](https://sdk.3dmapping.cloud/26.2.0/reference_docs/classes/Viewer3DM.html) · [ViewerActions](https://sdk.3dmapping.cloud/26.2.0/reference_docs/classes/ViewerActions.html) · [Viewer SDK 26.2.0](https://cdn.3dmapping.cloud/26.2.0/javascript/viewer_sdk_javascript.js)

Nachtrag nach der Anmeldung in Safari. Die geschützte Solothurner Publikation öffnete bei 2’618’463 / 1’240’128 ein Panorama. Die native Lupe öffnete das planare Bild ohne den früheren Laufzeitfehler. Zentrierung und Blickkeil waren im Detailbild ausgeblendet und standen nach der Rückkehr wieder zur Verfügung. Der Schalter blendete die schwebende Referenzkarte aus und wieder ein. Die dort freigegebene Seitenleiste liess sich unabhängig davon einblenden.

R1.4 · Publisher, Publikation, Suchradius und Kartenknopf sind reguläre Plugin-Properties. QWC2 übernimmt die nötigen Transformationen zur Kartenprojektion; Orbit bleibt bei LV95. Im englischen Fixture mit einem temporären EPSG:3857-Thema erschien die Aufnahme an der Rötistrasse und die Zentrierung folgte dem zweiten Kamerapunkt in EPSG:3857. Auf einer frischen Kopie erzeugte die normale npm-Installation die Iconfont. Der zweite Start installierte nichts nach. Die 13 Tests und der Produktionsbuild waren erfolgreich.
