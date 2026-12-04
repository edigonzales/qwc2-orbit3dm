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

Die [SO!GIS-Integrationsanleitung](docs/sogis-integration.md) beschreibt den
Build, den Einbau in den Web GIS Client und die Freischaltung für `geo.so.ch/map`.

## GitHub Pages

`npm run build` erstellt die statische Website in `frontend/prod/`.
Der Build bezieht Konfiguration und Themen von `geo.so.ch`. Karte und Suche
fragen die öffentlichen Solothurner Dienste direkt aus dem Browser ab.
Die Anmeldung für Strassenbilder erfolgt im eingebetteten Orbit-Viewer.

GitHub Actions veröffentlicht den Build bei Änderungen auf `main`.
[Solothurner Prototyp auf GitHub Pages](https://edigonzales.github.io/qwc2-orbit3dm/)

## Standalone-SDK-Prototyp in Safari

Starte im Repository einen lokalen HTTP-Server mit Python 3.

```sh
python3 -m http.server 8765 --bind 127.0.0.1
```

1. Öffne [http://127.0.0.1:8765/](http://127.0.0.1:8765/) in Safari.
2. Melde dich im eingebetteten Orbit Viewer mit deinem Digital-Survey-Konto an.
   Der Publisher ist vorausgefüllt. Falls Orbit eine Publikationsauswahl zeigt,
   wähle `150449_Kantonsstrassen_Solothurn`.
3. Warte auf **Publikation geladen**. Klicke auf **Panorama öffnen** oder gib
   zuerst andere LV95-Koordinaten ein. Das Beispiel liegt an der Rötistrasse in
   Solothurn. Orbit sucht zur Zielkoordinate ein passendes sphärisches Panorama.
   Sobald das Bild geöffnet ist, zeigt die Seite dessen Kameraposition und
   Foto-ID an.

**GeoJSON-Testpunkt anzeigen** setzt einen temporären Punkt etwa zehn Meter in
die aktuelle Blickrichtung. Mit **GeoJSON-Testpunkt ausblenden** lässt er sich
wieder entfernen.

**Foto per SDK speichern** ruft das angezeigte Foto über `getPhoto()` ab. Die
Methode ist in SDK 26.2.0 vorhanden. Der Server und das Bildformat bestimmen,
welche Bilddaten zurückkommen. Den Download im Orbit-Ansichtsmenü kannst du
für dieselbe Foto-ID separat testen, sofern er in der Publikation verfügbar ist.

**WMS in 3D laden** importiert die farbige Landeskarte von swisstopo als
WMS-Rasterressource der aktuellen Viewer-Sitzung und öffnet die 3D-Ansicht an
den eingegebenen LV95-Koordinaten. Ein erneuter Klick verwendet dieselbe
Ressource. **Panorama öffnen** führt zurück zum Strassenbild. Der Prototyp
nutzt dafür den internen lokalen Dateiimport des Orbit SDK 26.2.0.

Die Seite lädt das SDK vom Orbit-CDN. Gib deine Zugangsdaten im Orbit-Dialog
erneut ein, damit der Viewer eine eigene Sitzung vom lokalen Origin aus
öffnet. Für die spätere Integration den Login und das Streaming auch vom
Origin des QWC2-Clients prüfen.

### Fotoindex und T12-Pilot

Für den Exportversuch startet der folgende lokale Server die gleiche SDK-Seite.
Wähle einen Ausgabeordner ausserhalb des Repositorys.

```sh
python3 scripts/serve-photo-export.py ~/Downloads/achse.gpkg ~/Downloads/orbit-panorama-export
```

Öffne in Safari `http://127.0.0.1:8765/` und melde dich im Orbit-Dialog an.
**Fotopositionen zählen** erstellt einen Fotoindex für die ausgewählte Achse
oder für das gesamte Netz. Die SQLite-Datei speichert abgeschlossene Kacheln.
Nach einem Unterbruch setzt derselbe Knopf mit den fehlenden Kacheln fort.
Die Netzabfrage lädt überlappende Befahrungsläufe aus den sichtbaren
Orbit-Ressourcengruppen, bevor sie deren Fotopositionen liest.
`network-focused/fotoindex.csv` enthält Treffer bis 20 m Abstand zur Achse.
Für die Zählung und den Export gelten 10 m. `achsabdeckung.csv` schätzt die
Fahrtrichtung aus der Fotoreihenfolge und der Station entlang der Achse.
Kurze oder uneindeutige Folgen stehen in der Spalte `unklar`.

**Pilotbilder abrufen** speichert auf der T12 je zehn JPEGs aus einem
Befahrungslauf pro Richtung. Die Foto-ID und der Orbit-Rohzeitwert stehen
in `pilotbilder.csv`. Die Zeitbasis lässt sich an den Metadaten einer
identischen Aufnahme im Viewer prüfen.

### Netzpakete speichern und auszeichnen

Nach der Zählung speichert **Nächstes Netzpaket abrufen** bis zu 100 JPEGs
unter `network-jpeg/000001`, `network-jpeg/000002` usw. Foto-ID, Ressource,
Kameraposition und Orbit-Rohzeitwert bleiben in der SQLite-Datei. Nach einem
Unterbruch setzt derselbe Knopf das Paket fort.
**Alle Netzpakete abrufen** lädt die Pakete fortlaufend. Mit **Netzexport
pausieren** hält der Abruf nach dem laufenden Bild an.

Zum Schreiben der Metadaten benötigt das Skript `gdaltransform` (QGIS oder
GDAL) und das lokal gebaute Docker-Image `panoramax-exif:local`. Beispiel
für das erste vollständige Netzpaket, wenn der Rohwert als GPS-Zeit
bestätigt ist:

```sh
python3 scripts/tag-panorama-export.py ~/Downloads/orbit-panorama-export 1 --time-basis gps
```

Die Kopien und `panoramax.csv` landen unter `panoramax-gps/000001`. Das Skript
schreibt WGS84, die Aufnahmezeit und `GPano:ProjectionType=equirectangular`.
Mit `all` statt der Paketnummer verarbeitet es alle bereits vollständigen
Pakete und überspringt vorhandene Ausgaben mit demselben Index.
Für den Vergleich mit dem Viewer verwende `--time-basis orbit-display`.
Orbit berücksichtigt bei der Anzeige von GPS-Zeit keine Schaltsekunden.

[Orbit JavaScript SDK](https://kb.orbitgt.com/262/viewer/sdk/initialize_js)
· [Viewer-API](https://sdk.3dmapping.cloud/26.2.0/reference_docs/classes/Viewer3DM.html)

## Panoramen nach Strassenachse exportieren

Der Export liest das GeoPackage und den vollständigen SQLite-Fotoindex. Die
Standardpfade sind `~/Downloads/achse.gpkg` und
`~/Downloads/orbit-panorama-export/fotoindex.sqlite`. Andere Pfade lassen
sich mit `--gpkg` und `--index` angeben. Das Skript prüft, ob Index und
GeoPackage zusammengehören und alle Kacheln erfasst wurden. Jede Foto-ID
bleibt der im Index zugeordneten, nächstgelegenen Achse zugewiesen. Die
Exportgrenze beträgt horizontal 10 m.

```sh
cd ~/sources/qwc2-orbit3dm
python3 scripts/road-export.py list
python3 scripts/road-export.py plan --axes 110
python3 scripts/road-export.py plan --axes 1,110
```

`list` zeigt die 356 FIDs aus dem GeoPackage samt Anzahl. `plan` zeigt
die Bildzahl, den geschätzten Platzbedarf, die Abdeckung nach Fahrtrichtung
und die Ressourcen mit fehlender UTC-Referenz. Die Richtung ergibt sich aus
der Bildreihenfolge und der Station entlang der Achse. Kurze oder
uneindeutige Läufe werden unter `unklar` mit exportiert.

### UTC je Orbit-Ressource bestätigen

Die Orbit-Anzeigezeit wurde bei den Testpaketen provisorisch verwendet.
Für den Serienexport benötigt jede Orbit-Ressource eine unabhängig
bestätigte UTC-Aufnahmezeit für dieselbe Foto-ID, zum Beispiel aus der
Originaltrajektorie mit dokumentierter Zeitbasis. Vergleiche sie mit dem
Orbit-Rohzeitwert des Fotos. Die Referenzdatei heisst standardmässig
`utc-ressourcen.json` neben `fotoindex.sqlite`. Mit `--utc-config` kannst
du einen anderen Pfad übergeben.

Für bereits abgerufene Netzpakete stehen die Rohwerte in `network_image`.
Die Rohwerte des T12-Piloten liegen in `pilot`.

```sh
sqlite3 -header -column "$HOME/Downloads/orbit-panorama-export/fotoindex.sqlite" \
  "SELECT id, orbit_timestamp FROM pilot WHERE resource='1054' LIMIT 10;"
```

Das Beispiel zeigt das Format mit fiktiver Ressourcen- und Foto-ID.

```json
{
  "Ressourcen-ID": {
    "basis": "gps",
    "photo_id": "Foto-ID der Referenzaufnahme",
    "orbit_timestamp": "1425734001.005",
    "utc": "2025-03-11T13:13:03.005Z",
    "source": "Bezeichnung der unabhängigen UTC-Quelle"
  }
}
```

`gps` zieht für die Befahrung 2025 18 Sekunden vom GPS-Zeitwert ab.
`orbit-display` übernimmt den Rohwert ohne diese Korrektur und setzt
voraus, dass er mit der unabhängigen UTC-Referenz übereinstimmt.
Das Skript prüft die Rechnung anhand des Referenzeintrags. Ressourcen
ohne Bestätigung bleiben im Prüfbericht offen.

### Lokal schreiben oder Docker wiederverwenden

Das Skript braucht Python 3.9 oder neuer und `gdaltransform`. Es findet
`gdaltransform` im Suchpfad oder in der QGIS-App unter `/Applications`.
Bei Bedarf kannst du mit `--gdaltransform` den vollständigen Pfad angeben.

ExifTool kann direkt aus der entpackten Perl-Distribution laufen. Lass
`exiftool` und `lib` zusammen und gib den vollständigen Pfad mit
`--exiftool` an. Für die lokale Variante genügt der vorhandene Perl-Interpreter.
[Offizielle ExifTool-Installationsanleitung](https://github.com/exiftool/exiftool/blob/master/html/install.html)

```sh
output="$HOME/Downloads/orbit-panorama-export/strassen"
exiftool_path="$HOME/Downloads/Image-ExifTool-VERSION/exiftool"
"$exiftool_path" -ver
python3 scripts/road-export.py export --axes 110 --workers 2 \
  --output "$output" --metadata-backend local --exiftool "$exiftool_path"
```

Mit `--metadata-backend auto` verwendet das Skript ein verfügbares
lokales ExifTool, sonst das vorhandene Docker-Image `panoramax-exif:local`.
`--metadata-backend docker` wählt das Image explizit. Der Export verwendet
einen ExifTool-Prozess für den gesamten Lauf. Im Docker-Modus bleibt
derselbe Container auch über Achswechsel und Kontrollpausen hinweg offen.
Der Container braucht Schreibzugriff auf den Ausgabeordner.
[ExifTool mit dauerhaftem Prozess](https://github.com/exiftool/exiftool/blob/master/html/exiftool_pod.html)

```sh
output="$HOME/Downloads/orbit-panorama-export/strassen"
python3 scripts/road-export.py export --axes 110,1 --workers 2 \
  --pause-between-axes --output "$output" --metadata-backend docker
```

Öffne in Safari die URL, die das Terminal ausgibt
(`http://127.0.0.1:8765/?road-export`), und melde dich im eingebetteten
Orbit Viewer an. Das Skript startet nach dem Öffnen der Publikation.
`--pause-between-axes` hält vor der nächsten Achse an. Verwende in Safari
**Export fortsetzen**, nachdem du den Prüfbericht kontrolliert hast.
Der Export verarbeitet die Achsen in der angegebenen Reihenfolge.
Ist der Port belegt, wähle beispielsweise `--port 8766`.

Bei einer abgelaufenen Sitzung versucht der Viewer, die Orbit-Sitzung
über das SDK zu erneuern. Falls Orbit eine erneute Anmeldung verlangt,
bleibt der Fortschritt erhalten. Melde dich im selben Safari-Tab erneut
an oder lade ihn neu. Falls das Terminal gestoppt wurde, starte denselben
Exportbefehl erneut und öffne die ausgegebene URL. Das Skript verwendet
die persönliche Anmeldung im Viewer und speichert keine Zugangsdaten.

### Kontrolle und Wiederholung

Pro FID gibt es einen Ordner mit `fotoindex.csv` und `pruefbericht.json`.
Jeder Befahrungslauf enthält die JPEGs in Originalauflösung und seine
eigene `panoramax.csv`. Das Skript prüft die EXIF- und XMP-Werte und
vergleicht die komprimierten Bilddaten mit dem Orbit-SDK-JPEG. Es schreibt
WGS84-Koordinaten, bestätigte UTC, `equirectangular` und `GPSImgDirection`
mit geografischem Nordbezug. Rundet der gemessene Bildmittenwinkel auf
0°, schreibt es für die getestete Panoramax-Version 1°. Der gemessene
Winkel bleibt in `fotoindex.csv` erhalten. Die Ausgaben bleiben lokal.

```sh
python3 scripts/road-export.py status --output "$output"
python3 scripts/road-export.py retry --axes 110,1 --workers 2 \
  --output "$output" --metadata-backend docker
```

`export` setzt bei ausstehenden Bildern fort. `retry` holt gemeldete Fehler
sowie zuvor geprüfte JPEGs, die fehlen oder deren SHA-256-Prüfsumme sich
geändert hat. Bestätigst du eine zuvor fehlende UTC-Referenz, starte
`export` für die betreffenden FIDs. Beide Befehle nutzen denselben
Ausgabeordner und dieselbe Fortschrittsdatenbank.

`--workers` erlaubt bis zu vier gleichzeitige Orbit-Abrufe innerhalb einer
Ressource. Die Metadaten schreibt ein einzelner ExifTool-Prozess. Miss
die Rate vor dem Netzlauf mit gleich vielen Fotos und getrennten
Ausgabeordnern. Der Browser meldet Bilder pro Minute und die Menge
abgerufener JPEG-Daten.

```sh
for workers in 1 2 4; do
  python3 scripts/road-export.py export --axes 110 --workers "$workers" --limit 30 \
    --output "$HOME/Downloads/orbit-panorama-export/benchmark-$workers"
done
```

Der Index enthält 304’507 Panoramen. Bei durchschnittlich 2,18 MB pro
JPEG ergibt das ungefähr 665 GB. Mit der früher beobachteten seriellen
Rate von rund 4,3 Sekunden pro Bild würde der reine Abruf ungefähr
15 Tage dauern. Die Geschwindigkeit mit mehreren Abrufen hängt von
Orbit, Netzwerk und Safari ab.
