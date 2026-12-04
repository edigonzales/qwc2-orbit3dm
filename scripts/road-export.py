#!/usr/bin/env python3
"""Export selected Swiss road axes through an authenticated local Orbit viewer."""

import argparse
from collections import Counter, defaultdict
from contextlib import closing
import csv
from dataclasses import dataclass
from decimal import Decimal
import fcntl
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from itertools import islice
import json
from math import hypot
import os
from pathlib import Path
import re
import secrets
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory
from threading import Lock
from time import monotonic
import unicodedata
from urllib.parse import urlsplit

from orbit_inventory import read_axes, station_direction, tile_segments
from road_metadata import CSV_COLUMNS, ExifTool, ExifToolError, camera_angles, load_utc_config, make_metadata, utc_time


STATIC_ROOT = Path(__file__).resolve().parents[1] / "examples" / "sdk"
DOWNLOADS = Path.home() / "Downloads"
INDEX = DOWNLOADS / "orbit-panorama-export/fotoindex.sqlite"
ESTIMATED_BYTES = 2_180_000
ASSETS = {"index.html", "app.js", "photo-export.mjs", "road-export.mjs"}
PROVISIONAL_ORBIT_TIME = "orbit-display-provisional"


def readonly(path):
    return sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)


def axes_arg(value):
    if not re.fullmatch(r"[1-9][0-9]*(?:,[1-9][0-9]*)*", value):
        raise argparse.ArgumentTypeError("FIDs als Kommaliste angeben, z. B. 1,110.")
    return list(dict.fromkeys(map(int, value.split(","))))


def slug(value):
    plain = unicodedata.normalize("NFKD", value).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", plain.lower()).strip("-")[:64] or "unbenannt"


@dataclass(frozen=True)
class Photo:
    id: str
    resource: str
    x: float
    y: float
    station: float
    distance: float

    @property
    def key(self):
        return self.resource, self.id

    @property
    def track(self):
        # Solothurn IDs have a camera and resource prefix followed by a run and a numbered frame.
        prefix, _, frame = self.id.rpartition("-")
        return prefix if frame.isdecimal() and prefix else f"{self.resource}-unbekannt"

    @property
    def frame(self):
        frame = self.id.rpartition("-")[-1]
        return int(frame) if frame.isdecimal() else 0

    @property
    def filename(self):
        return hashlib.sha256(f"{self.resource}:{self.id}".encode()).hexdigest()[:20] + ".jpg"


class Catalog:
    def __init__(self, gpkg, index):
        self.gpkg, self.index = gpkg.resolve(), index.resolve()
        self.fingerprint = hashlib.sha256(self.gpkg.read_bytes()).hexdigest()
        with closing(readonly(index)) as db:
            if db.execute("SELECT sha256 FROM source").fetchone() != (self.fingerprint,):
                raise ValueError("GeoPackage und Fotoindex gehören zu unterschiedlichen Datenständen.")
            actual = set(db.execute("SELECT x,y FROM tile WHERE scope='network-focused'"))
            counts = dict(db.execute("SELECT axis,count(*) FROM photo WHERE scope='network-focused' AND distance<=10 GROUP BY axis"))
        if actual != set(tile_segments(read_axes(gpkg), 250)):
            raise ValueError("Der Fotoindex deckt noch nicht alle Kacheln des GeoPackages ab.")
        with closing(readonly(gpkg)) as db:
            self.axes = {fid: (number or "", name or "", counts.get(fid, 0)) for fid, number, name in db.execute(
                "SELECT fid,achsenumme,achsename FROM achse ORDER BY fid")}

    def folder(self, fid):
        number, name, _ = self.axes[fid]
        return f"{fid:04d}-{slug(f'{number} {name}')}"

    def photos(self, fid):
        with closing(readonly(self.index)) as db:
            return [Photo(*row) for row in db.execute("""
                SELECT id,resource,x,y,station,distance FROM photo
                WHERE scope='network-focused' AND axis=? AND distance<=10 ORDER BY resource,station,id
            """, (fid,))]


def photo_runs(photos):
    runs = defaultdict(list)
    for photo in photos:
        runs[(photo.resource, photo.track)].append(photo)
    for run, members in runs.items():
        members.sort(key=lambda photo: (photo.frame, photo.id))
        direction = "unklar" if run[1].endswith("-unbekannt") else station_direction([photo.station for photo in members])
        yield run, direction, members


def write_csv(path, columns, rows):
    temp = path.with_suffix(".csv.part")
    with temp.open("w", encoding="utf-8", newline="") as stream:
        writer = csv.writer(stream)
        writer.writerow(columns)
        writer.writerows(rows)
    temp.replace(path)


def write_json(path, value):
    temp = path.with_suffix(".json.part")
    temp.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    temp.replace(path)


class Progress:
    def __init__(self, output, catalog):
        self.output = output
        self.db = sqlite3.connect(output / "export.sqlite", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.executescript("""
            CREATE TABLE IF NOT EXISTS config (key TEXT PRIMARY KEY, value TEXT);
            CREATE TABLE IF NOT EXISTS axis (fid INTEGER PRIMARY KEY, name TEXT, expected INTEGER);
            CREATE TABLE IF NOT EXISTS image (
                resource TEXT, id TEXT, fid INTEGER, state TEXT, detail TEXT, relative_path TEXT,
                sha256 TEXT, metadata TEXT, PRIMARY KEY (resource,id)
            );
            CREATE INDEX IF NOT EXISTS image_fid ON image(fid);
        """)
        row = self.db.execute("SELECT value FROM config WHERE key='source'").fetchone()
        if row and row[0] != catalog.fingerprint:
            self.db.close()
            raise ValueError("Der Ausgabeordner gehört zu einem anderen GeoPackage.")
        self.set("source", catalog.fingerprint)

    def set(self, key, value):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO config VALUES (?,?)", (key, value))

    def records(self, fid):
        return {(row["resource"], row["id"]): row for row in self.db.execute("SELECT * FROM image WHERE fid=?", (fid,))}

    def record(self, photo, fid, state, detail="", path="", digest="", metadata=None):
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO image VALUES (?,?,?,?,?,?,?,?)", (
                *photo.key, fid, state, detail, path, digest, json.dumps(metadata or {}),
            ))


def digest(path):
    # All callers deal with a single full-resolution JPEG at a time.
    return hashlib.sha256(path.read_bytes()).hexdigest()


class Job:
    def __init__(self, args, catalog, progress, utc, gdal, exif, scratch):
        self.args, self.catalog, self.progress, self.utc = args, catalog, progress, utc
        self.gdal, self.exif, self.scratch = gdal, exif, scratch
        self.axes = iter(args.axes)
        self.photos = []
        self.pending = {}
        self.fid = None
        self.paths = {}
        self.phase, self.session = "wartet", "wartet auf Safari"
        self.owner, self.lease, self.last_contact = None, None, 0
        self.wave = set()
        self.written, self.failed, self.bytes = 0, 0, 0
        self.start = monotonic()
        self.last_note = None
        with progress.db:
            progress.db.executemany("INSERT OR REPLACE INTO axis VALUES (?,?,?)", (
                (fid, " ".join(catalog.axes[fid][:2]), catalog.axes[fid][2]) for fid in args.axes
            ))
        self.note()

    def note(self):
        current = self.session, self.phase
        if current != self.last_note:
            self.progress.set("session", self.session)
            self.progress.set("phase", self.phase)
            self.last_note = current

    def status(self):
        return {"phase": self.phase, "session": self.session, "axis": self.fid, "written": self.written,
                "failed": self.failed, "bytes": self.bytes, "perMinute": round(self.written * 60 / max(1, monotonic() - self.start), 1)}

    def claim(self, client):
        if not isinstance(client, str) or not re.fullmatch(r"[a-f0-9-]{36}", client):
            raise ValueError("Ungültiger Safari-Export-Tab.")
        now = monotonic()
        if self.owner not in (None, client) and now - self.last_contact < 160:
            return False
        self.owner, self.last_contact = client, now
        return True

    def select(self, photo, row):
        if photo.resource not in self.utc:
            return False
        if row is None:
            return self.args.command == "export"
        if row["state"] == "failed":
            return self.args.command == "retry"
        path = self.progress.output / row["relative_path"]
        if (not path.is_file()
                or json.loads(row["metadata"]).get("utc_basis") != self.utc[photo.resource]["basis"]):
            return True
        if self.args.command == "retry":
            try:
                return digest(path) != row["sha256"]
            except OSError:
                return True
        return False

    def prepare_axis(self, fid):
        self.fid, self.photos = fid, self.catalog.photos(fid)
        existing = self.progress.records(fid)
        self.paths = {}
        for (resource, track), direction, members in photo_runs(self.photos):
            title = track.rsplit("]", 1)[-1]
            name = f"{direction}-{slug(resource)}-{slug(title)}-{hashlib.sha256(track.encode()).hexdigest()[:10]}"
            for photo in members:
                self.paths[photo.key] = (self.catalog.folder(fid), name, photo.filename)
        candidates = (photo for photo in self.photos if self.select(photo, existing.get(photo.key)))
        if self.args.limit is not None:
            candidates = islice(candidates, max(0, self.args.limit - self.written - self.failed))
        self.pending = {photo.key: photo for photo in candidates}

    def report(self):
        if self.fid is None:
            return
        rows = self.progress.records(self.fid)
        destination = self.progress.output / self.catalog.folder(self.fid)
        destination.mkdir(exist_ok=True)
        status, details, coverage = Counter(), [], []
        provisional = {photo.resource for photo in self.photos
                       if self.utc.get(photo.resource, {}).get("basis") == PROVISIONAL_ORBIT_TIME}
        for (_, track), direction, photos in photo_runs(self.photos):
            written = []
            for photo in photos:
                record = rows.get(photo.key)
                good = (record and record["state"] == "ready"
                        and (self.progress.output / record["relative_path"]).is_file())
                metadata = json.loads(record["metadata"]) if good else {}
                new_basis = self.utc.get(photo.resource, {}).get("basis")
                if good and new_basis and metadata.get("utc_basis") != new_basis:
                    label, reason = "ausstehend", "UTC-Zeitbasis geändert"
                elif good:
                    label, reason = "geprüft", ""
                    written.append((photo, metadata["csv"]))
                    if metadata.get("utc_basis") == PROVISIONAL_ORBIT_TIME:
                        provisional.add(photo.resource)
                elif photo.resource not in self.utc:
                    label, reason = "wartet auf UTC", "UTC-Referenz fehlt"
                elif record is not None:
                    label, reason = "fehlgeschlagen", record["detail"] or "JPEG fehlt"
                else:
                    label, reason = "ausstehend", ""
                status[label] += 1
                details.append((photo.resource, photo.id, track, direction, photo.station, photo.distance, label, reason,
                                record["relative_path"] if good else "", metadata.get("orbit_timestamp", ""),
                                metadata.get("heading", ""), metadata.get("position", ["", "", ""])[2],
                                metadata.get("csv", {}).get("Exif.GPSInfo.GPSImgDirection", ""),
                                metadata.get("utc_basis", "")))
            coverage.append({"lauf": track, "richtung": direction, "erwartet": len(photos), "geprüft": len(written)})
            if written:
                group = self.progress.output.joinpath(*self.paths[written[0][0].key][:-1])
                write_csv(group / "panoramax.csv", CSV_COLUMNS, ([row[column] for column in CSV_COLUMNS] for _, row in written))
            else:
                # Clear a stale manifest if all images of a previously delivered group are missing.
                stale = self.progress.output.joinpath(*self.paths[photos[0].key][:-1], "panoramax.csv")
                if stale.is_file():
                    write_csv(stale, CSV_COLUMNS, ())
        write_csv(destination / "fotoindex.csv",
                  ("resource", "photo_id", "lauf", "richtung", "station_m", "abstand_m", "status", "grund",
                   "datei", "orbit_rohzeit", "winkel_gemessen", "z_lv95", "winkel_exif", "zeitbasis"), details)
        write_json(destination / "pruefbericht.json", {
            "fid": self.fid, "erwartet": len(self.photos), "vollstaendig": status["geprüft"] == len(self.photos),
            "status": dict(status), "befahrung": coverage,
            "utc_referenzen": {resource: self.utc[resource] for resource in sorted({photo.resource for photo in self.photos})
                                if resource in self.utc and resource not in provisional},
            "orbit_anzeigezeit_vorlaeufig": sorted(provisional),
        })

    def next(self, client, resume=False):
        if self.phase in ("beendet", "angehalten"):
            return self.status()
        if not self.claim(client):
            return {**self.status(), "busy": True}
        if self.phase == "pausiert" and not resume:
            return self.status()
        if self.phase == "pausiert":
            self.phase = "läuft"
        while not self.pending:
            previous = self.fid
            self.report()
            fid = next(self.axes, None)
            if fid is None or (self.args.limit is not None and self.written + self.failed >= self.args.limit):
                self.phase, self.session = "beendet", "fertig"
                self.note()
                return self.status()
            self.prepare_axis(fid)
            if previous is not None and self.args.pause_between_axes and self.pending:
                self.phase, self.session = "pausiert", "Kontrolle nach Achse"
                self.note()
                return self.status()
        self.phase, self.session = "läuft", "verbunden"
        self.note()
        head = next(iter(self.pending.values()))
        photos = list(islice((p for p in self.pending.values() if p.resource == head.resource), self.args.workers))
        self.wave = {photo.key for photo in photos}
        self.lease = secrets.token_hex(12)
        return {**self.status(), "lease": self.lease, "photos": [p.__dict__ for p in photos]}

    def connection(self, values):
        if not self.claim(values["client"]):
            return
        session = values["session"]
        if session not in ("wieder verbinden", "Anmeldung in Safari erforderlich"):
            raise ValueError("Ungültiger Sitzungszustand.")
        self.session = session
        self.wave.clear()
        self.lease = None
        self.note()

    def accept(self, header, image=None):
        key = header["resource"], header["id"]
        if (header["client"] != self.owner or header["lease"] != self.lease or key not in self.wave):
            return False
        self.last_contact = monotonic()
        photo = self.pending[key]
        if isinstance(header.get("error"), str):
            self.progress.record(photo, self.fid, "failed", header["error"][:700])
            self.failed += 1
        else:
            try:
                self.store(photo, header, image)
            except (ExifToolError, OSError, TypeError, ValueError, KeyError, OverflowError, subprocess.SubprocessError) as error:
                self.progress.record(photo, self.fid, "failed", str(error)[:700])
                self.failed += 1
        self.pending.pop(key)
        self.wave.remove(key)
        # Regenerate CSVs before a completed axis is offered for review and on graceful stop.
        if not self.wave and (self.written + self.failed) % 100 < self.args.workers:
            self.report()
        if not self.wave and ((self.written + self.failed) % 25 < self.args.workers or not self.pending):
            print(f"FID {self.fid} · {self.written} geprüft · {self.failed} Fehler · {self.status()['perMinute']} Bilder/min", flush=True)
        return True

    def store(self, photo, header, image):
        if not image or not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
            raise ValueError("Orbit lieferte kein vollständiges JPEG.")
        raw, position, ray = header["timestamp"], header["position"], header["ray"]
        if (header["crs"] != "2056" or len(position) != 3 or len(ray) != 3
                or hypot(position[0] - photo.x, position[1] - photo.y) > 1):
            raise ValueError("Die Kameraprojektion passt nicht zur Position im Fotoindex.")
        reference = self.utc[photo.resource]
        time = utc_time(raw, reference["basis"])
        if photo.id == reference.get("photo_id") and Decimal(raw) != Decimal(reference["orbit_timestamp"]):
            raise ValueError("Orbit-Rohwert dieses Fotos stimmt nicht mit der UTC-Referenz überein.")
        lon, lat, heading = camera_angles(position, ray, self.gdal)
        row = make_metadata(photo.filename, lon, lat, time, heading)
        source, tagged = self.scratch / "source.jpg", self.scratch / "tagged.jpg"
        target = self.progress.output.joinpath(*self.paths[photo.key])
        try:
            source.write_bytes(image)
            self.exif.write_and_verify(source, tagged, row)
            checksum = digest(tagged)
            target.parent.mkdir(parents=True, exist_ok=True)
            tagged.replace(target)
        finally:
            source.unlink(missing_ok=True)
            tagged.unlink(missing_ok=True)
        self.progress.record(photo, self.fid, "ready", path=str(target.relative_to(self.progress.output)), digest=checksum,
                             metadata={"orbit_timestamp": raw, "position": position, "heading": heading,
                                       "utc_basis": reference["basis"], "csv": row})
        self.written += 1
        self.bytes += len(image)


class ExportServer(ThreadingHTTPServer):
    daemon_threads = False
    timeout = 0.5

    def __init__(self, port, job):
        self.job = job
        self.job_lock = Lock()
        super().__init__(("127.0.0.1", port), Handler)


class Handler(BaseHTTPRequestHandler):
    timeout = 15

    def log_message(self, *args):
        pass

    def respond(self, status, body, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        try:
            self.wfile.write(body)
        except (BrokenPipeError, ConnectionResetError):
            pass

    def json(self, result, status=200):
        self.respond(status, json.dumps(result, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def local_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def do_GET(self):
        if not self.local_host():
            self.send_error(403)
            return
        path = urlsplit(self.path).path
        if path == "/api/road/status":
            with self.server.job_lock:
                result = self.server.job.status()
            self.json(result)
        elif (name := path.lstrip("/") or "index.html") in ASSETS:
            mime = "text/html" if name.endswith(".html") else "text/javascript"
            self.respond(200, (STATIC_ROOT / name).read_bytes(), f"{mime}; charset=utf-8")
        else:
            self.send_error(404)

    def do_POST(self):
        if not self.local_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return
        job = self.server.job
        try:
            size = int(self.headers.get("Content-Length", ""))
            action = urlsplit(self.path).path
            if not 0 < size <= (24_000_000 if action == "/api/road/image" else 4096):
                raise ValueError("Anfragegrösse ungültig.")
            body = self.rfile.read(size)
            image = None
            if action == "/api/road/image":
                header, _, image = body.partition(b"\n")
                if len(header) > 4096:
                    raise ValueError("Metadaten zu lang.")
            else:
                header = body
            values = json.loads(header)
            # Safari may open several connections in advance. Read them independently
            # and serialize only the job and its single ExifTool writer.
            with self.server.job_lock:
                if action in ("/api/road/image", "/api/road/failure"):
                    result = {"accepted": job.accept(values, image)}
                elif action == "/api/road/next":
                    result = job.next(values["client"], values.get("resume") is True)
                elif action == "/api/road/session":
                    job.connection(values)
                    result = job.status()
                else:
                    self.send_error(404)
                    return
            self.json(result)
        except (KeyError, TypeError, ValueError, OSError, sqlite3.Error) as error:
            self.json({"error": str(error)}, status=400)


def print_status(output):
    if not (output / "export.sqlite").is_file():
        raise ValueError(f"Kein Exportfortschritt unter {output} gefunden.")
    with closing(readonly(output / "export.sqlite")) as db:
        states = dict(db.execute("SELECT key,value FROM config WHERE key IN ('phase','session')"))
        print(f"{states.get('phase', 'wartet')} · {states.get('session', 'wartet auf Safari')}")
        missing = Counter(fid for fid, path in db.execute("SELECT fid,relative_path FROM image WHERE state='ready'")
                          if not (output / path).is_file())
        for fid, name, expected, ready, failed in db.execute("""
            SELECT a.fid,a.name,a.expected,coalesce(sum(i.state='ready'),0),coalesce(sum(i.state='failed'),0)
            FROM axis a LEFT JOIN image i ON i.fid=a.fid GROUP BY a.fid ORDER BY a.fid
        """):
            print(f"{fid:>3} {name} · {ready-missing[fid]}/{expected} geprüft · {failed} fehlgeschlagen"
                  f" · {missing[fid]} JPEGs fehlen · {expected-ready-failed} ausstehend")
        for fid, detail, number in db.execute("SELECT fid,detail,count(*) FROM image WHERE state='failed' GROUP BY fid,detail ORDER BY fid"):
            print(f"FID {fid} · {number} × {detail}")


def run(args, catalog, utc):
    output = args.output.resolve()
    if output == Path("/") or output == Path.home():
        raise ValueError("Einen eigenen Ausgabeordner wählen.")
    resources = {photo.resource for fid in args.axes for photo in catalog.photos(fid)}
    if not resources:
        print("Keine Panoramen auf den gewählten Achsen im Fotoindex.")
        return
    if not resources.intersection(utc):
        raise ValueError(f"UTC-Referenz fehlt für Orbit-Ressourcen {', '.join(sorted(resources))}. Siehe Anleitung.")
    output.mkdir(parents=True, exist_ok=True)
    with (output / ".export.lock").open("a") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise ValueError("Für diesen Ordner läuft bereits ein Export.") from error
        progress = Progress(output, catalog)
        try:
            gdal = args.gdaltransform or shutil.which("gdaltransform") or next(
                iter(sorted(Path("/Applications").glob("QGIS*.app/Contents/MacOS/gdaltransform"))), None)
            if not gdal or not os.access(gdal, os.X_OK):
                raise ValueError("gdaltransform aus QGIS oder GDAL mit --gdaltransform angeben.")
            backend = ExifTool(output, args.metadata_backend, args.exiftool, args.image)
            missing = resources.difference(utc)
            if missing:
                print(f"Wartet auf UTC-Referenz: {', '.join(sorted(missing))}", flush=True)
            provisional = sorted(resource for resource in resources & utc.keys()
                                 if utc[resource]["basis"] == PROVISIONAL_ORBIT_TIME)
            if provisional:
                print(f"Vorläufige Orbit-Anzeigezeit für Ressourcen: {', '.join(provisional)}", flush=True)
            with TemporaryDirectory(prefix=".road-", dir=output) as staging:
                job = Job(args, catalog, progress, utc, Path(gdal).resolve(), backend, Path(staging))
                server = ExportServer(args.port, job)
                url = f"http://127.0.0.1:{server.server_port}/?road-export"
                print(f"Safari: {url}\nExifTool: {backend.backend}", flush=True)
                try:
                    while job.phase != "beendet":
                        server.handle_request()
                except KeyboardInterrupt:
                    with server.job_lock:
                        job.phase, job.session = "angehalten", "Terminal gestoppt"
                        job.wave.clear()
                        job.note()
                    print("\nFortschritt gespeichert.", flush=True)
                finally:
                    try:
                        server.server_close()
                        job.report()
                    finally:
                        backend.close()
            print_status(output)
        finally:
            progress.db.close()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    for name in ("list", "plan", "export", "retry"):
        command = commands.add_parser(name)
        command.add_argument("--gpkg", type=Path, default=DOWNLOADS / "achse.gpkg")
        command.add_argument("--index", type=Path, default=INDEX)
        if name != "list":
            command.add_argument("--axes", type=axes_arg, required=True)
            command.add_argument("--utc-config", type=Path)
            command.add_argument("--use-orbit-display-time", metavar="RESSOURCEN-ID", action="append", default=[],
                                 help="Orbit-Anzeigezeit für diese Ressource vorläufig verwenden, falls keine UTC-Referenz vorliegt.")
        if name in ("export", "retry"):
            command.add_argument("--output", type=Path, required=True)
            command.add_argument("--metadata-backend", choices=("auto", "local", "docker"), default="auto")
            command.add_argument("--exiftool")
            command.add_argument("--image", default="panoramax-exif:local")
            command.add_argument("--gdaltransform", type=Path)
            command.add_argument("--port", type=int, default=8765)
            command.add_argument("--workers", type=int, choices=range(1, 5), default=1)
            command.add_argument("--limit", type=int, help="Höchstens so viele ausstehende Bilder bearbeiten.")
            command.add_argument("--pause-between-axes", action="store_true")
    commands.add_parser("status").add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    try:
        if args.command == "status":
            print_status(args.output)
            return
        catalog = Catalog(args.gpkg, args.index)
        if args.command == "list":
            print("FID\tNummer\tAchse\tPanoramen")
            for fid, (number, name, count) in catalog.axes.items():
                print(f"{fid}\t{number}\t{name}\t{count}")
            return
        unknown = set(args.axes).difference(catalog.axes)
        if unknown:
            raise ValueError(f"Unbekannte FIDs: {', '.join(map(str, sorted(unknown)))}")
        utc = load_utc_config(args.utc_config or args.index.parent / "utc-ressourcen.json", required=bool(args.utc_config))
        for resource in args.use_orbit_display_time:
            utc.setdefault(resource, {"basis": PROVISIONAL_ORBIT_TIME})
        if args.command == "plan":
            for fid in args.axes:
                photos = catalog.photos(fid)
                _, name, _ = catalog.axes[fid]
                coverage = Counter()
                for _, direction, members in photo_runs(photos):
                    coverage[direction] += len(members)
                print(f"FID {fid} · {name} · {len(photos)} JPEGs · ca. {len(photos)*ESTIMATED_BYTES / 1e9:.2f} GB")
                print("  " + " · ".join(f"{direction}: {coverage[direction]}"
                                        for direction in ("aufsteigend", "absteigend", "unklar")))
                resources = {photo.resource for photo in photos}
                missing = sorted(resources.difference(utc))
                if missing:
                    print(f"  UTC-Referenz fehlt: {', '.join(missing)}")
                provisional = sorted(resource for resource in resources & utc.keys()
                                     if utc[resource]["basis"] == PROVISIONAL_ORBIT_TIME)
                if provisional:
                    print(f"  Vorläufige Orbit-Anzeigezeit: {', '.join(provisional)}")
            return
        if args.limit is not None and args.limit < 1:
            raise ValueError("--limit muss positiv sein.")
        if not 0 < args.port <= 65535:
            raise ValueError("--port muss zwischen 1 und 65535 liegen.")
        run(args, catalog, utc)
    except (OSError, ValueError, sqlite3.Error, subprocess.SubprocessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
