# Orbit3DM · Bereinigung R1

Ausgangsstand `e64bec5` auf `main`, Node 22, QWC2 `2026.0.30` und Orbit SDK `26.2.0`. Im frischen Arbeitsbaum liefen `npm run setup`, `npm test` (9 Tests), `npm run build` und `ORBIT_PROFILE=fixture QWC_PORT=8088 npm run dev`. Im Browser öffneten Kameraknopf und Kartenmitte eine Fixture-Aufnahme. Webpack meldete die vorhandenen Bundle-Grössenwarnungen. Die frühere Safari-Abnahme dokumentiert die echte Solothurner Publikation und GitHub Pages.

| Befund | Betroffene Stellen und kleine Korrektur | Regressionsrisiko |
| --- | --- | --- |
| Plugin und Demo sind vermischt | `frontend/js/Orbit3DM.jsx`, `js/orbit/`, `frontend/js/app.jsx` und die eigenständige SDK-Seite. Das Plugin als kopierbaren Ordner mit einem Einstiegspunkt anordnen. | Fixture, Bentley und die SDK-Testseite verlieren ihre Einstiege. |
| Das Menü aktiviert eine künstliche URL | `OrbitAppMenu` in `frontend/js/app.jsx`. Für den zusätzlichen Menüeintrag den QWC2-Menüpfad mit einem kleinen Host-Anschluss verwenden. | Ein normales exklusives Werkzeug schliesst den Viewer oder beendet das bereits aktive Werkzeug. |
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

13 Tests und der Produktionsbuild waren erfolgreich. Im öffentlichen Bentley-Profil erschienen eine sphärische Aufnahme und ihr Blickkeil. Beim Wechsel zu 3D verschwand die Kamerafunktion und bei der Rückkehr war sie wieder verfügbar. Die Orbit-Seitenleiste liess sich einblenden. Die Tests prüfen den Minimap-Stil und den Lupenfehler isoliert, einschliesslich Freigabe und Cleanup. Die geschützte Solothurner Publikation zeigte im neu geladenen Safari den Login. Vor der anschliessenden Anmeldung war die Live-Prüfung von Lupe und Übersichtskarte offen.

[Bentley Viewer3DM API](https://sdk.3dmapping.cloud/26.2.0/reference_docs/classes/Viewer3DM.html) · [ViewerActions](https://sdk.3dmapping.cloud/26.2.0/reference_docs/classes/ViewerActions.html) · [Viewer SDK 26.2.0](https://cdn.3dmapping.cloud/26.2.0/javascript/viewer_sdk_javascript.js)

Nachtrag nach der Anmeldung in Safari. Die geschützte Solothurner Publikation öffnete bei 2’618’463 / 1’240’128 ein Panorama. Die native Lupe öffnete das planare Bild ohne den früheren Laufzeitfehler. Zentrierung und Blickkeil waren im Detailbild ausgeblendet und standen nach der Rückkehr wieder zur Verfügung. Der Schalter blendete die schwebende Referenzkarte aus und wieder ein. Die dort freigegebene Seitenleiste liess sich unabhängig davon einblenden.

R1.4 · Publisher, Publikation, Suchradius und Kartenknopf sind reguläre Plugin-Properties. QWC2 übernimmt die nötigen Transformationen zur Kartenprojektion; Orbit bleibt bei LV95. Im englischen Fixture mit einem temporären EPSG:3857-Thema erschien die Aufnahme an der Rötistrasse und die Zentrierung folgte dem zweiten Kamerapunkt in EPSG:3857. Auf einer frischen Kopie erzeugte die normale npm-Installation die Iconfont. Der zweite Start installierte nichts nach. Die 13 Tests und der Produktionsbuild waren erfolgreich.

## R1.5 · Integration und Gesamtprüfung

Der unveränderte QWC2-Kern lief in der echten SOGIS-App mit dem separat registrierten Plugin. Im Browser blieben Messwerkzeug und Foto nach Schliessen und Wiederöffnen über das native Menü erhalten. Das reproduzierbare Vorgehen steht in der [SOGIS-Abnahme](sogis-integration.md). Die GitHub-Pages-Pipeline prüft Pull Requests und publiziert Builds von `main`.

Die Node-Suite prüft unter anderem sphärische Footprints, Distanzen und Gleichstand, Konfiguration, Renderingzustände, Workspace-Wechsel, späte Antworten und Freigabe von SDK-Ressourcen. Der Chromium-Test läuft mit dem echten QWC2 und dem Fixture. Er prüft konkurrierende Werkzeuge, einen einzelnen Kartenklick, rechts/unten andocken, Sitzungserhalt, Kamerazentrierung in EPSG:3857 und die Suche ausserhalb der Abdeckung. Die Browserabnahme mit Bentley und in der angemeldeten Solothurner Safari-Sitzung sind separat aufgeführt.

Der Menü-URL-Befehl, die Context-Wrappers der Demo, der Webpack-Quellpatch und der eigene SHA-256-Installationsstempel entfallen. Die produktiven Abhängigkeiten bleiben gleich. Playwright Core ist nur Werkzeug für den Browserregressionstest. Bei den angepassten Laufzeit- und Setup-Dateien steigt der Umfang von 1’105 auf 1’147 Zeilen. Der zusätzliche Code liegt vor allem in Abbruch und Cleanup des SDK sowie im optionalen Host-Anschluss. Der wiederverwendbare Kern hat 783 Zeilen gegenüber 764 im Ausgangsstand. Tests und Dokumentation machen den grössten Teil des Gesamtdiffs aus.

Der Abschlussreview ergänzt einen Regressionstest für den Wechsel zur einzigen verbleibenden Panoramaansicht nach Schliessen des aktiven nativen Views. Beim Wechsel der Plugin-Konfiguration werden Kamerastand und Kartenmarker bereits vor dem neuen Workspace zurückgesetzt.

### Unabhängige Reviews

OpenCode 2.3.0 mit Infomaniak Qwen 3.8 prüfte den produktiven Code-Diff. Drei Hinweise liessen sich am Code und mit der Browserabnahme entkräften. `adaptConfig` setzt Publisher und Publikation für den Standardstart. Ausblenden bricht die Auswahl ab und leert den aktiven Request vor dem nächsten Render. Die Dev-TopBar und der getestete SOGIS-Host übergeben `OrbitAppMenu` explizit an die native Menükomponente.

Ein zweiter, fokussierter OpenCode-Lauf hinterfragte `close()` und die Menüsemantik. `resetWorkspace(false)` bricht den laufenden Request ab und setzt den Bereitschaftszustand zurück. Ein zusätzlicher Test deckt das Schliessen während der Footprints-Abfrage ab. Der Menüeintrag öffnet die Nebenansicht absichtlich über den eigenen Sichtbarkeitszustand. Die exklusive QWC-Aufgabe bleibt dabei aktiv.

DeepSeek V4.1 Flash lieferte einen fokussierten Review des SDK-Cleanups. Der vermutete offene Promise wird über das Signal in `withTimeout` beendet. Die Bereinigung des nativen Hotspots entfernt den Eintrag jeweils in `restorePlanarPhotoHotspot`. Der SDK-Test prüft beide Freigaben. Die Anfragen zum vollständigen Diff endeten bei beiden Reviewern mit Timeout. Der vollständige Diff wurde im eigenen Abschlussreview geprüft.

Zum Abschluss waren `npm run setup`, 13 Node-Tests, der Chromium-Test und `npm run build` erfolgreich. Der separate SOGIS-Produktionsbuild war ebenfalls erfolgreich. Beide Builds meldeten die üblichen Webpack-Grössenwarnungen.

Der erste CI-Lauf erreichte den Chromium-Test, fand aber vor dem Dockwechsel keine verwendbare Kamera. Die Folgekorrektur gibt dem Test einen festen EPSG:3857-Startpunkt und wartet auf eine tatsächlich geöffnete Aufnahme, bevor er Docking und Wiederöffnen prüft. Sie ändert nur den Browsertest.
