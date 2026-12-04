#!/usr/bin/env python3
"""Serve the standalone Orbit SDK and keep the private export on local disk."""

import argparse
import csv
import hashlib
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from math import isfinite
from pathlib import Path
import re
import sqlite3
from urllib.parse import parse_qs, urlsplit

from orbit_inventory import CANDIDATE_DISTANCE, distance_and_station, read_axes, station_direction, tile_segments


STATIC_ROOT = Path(__file__).resolve().parents[1] / "examples" / "sdk"
STATIC_FILES = {"index.html", "app.js", "photo-export.mjs", "road-export.mjs"}
SCOPES = {"pilot": (110, 250), "pilot-check": (110, 125), "network-focused": (None, 250)}
BATCH_SIZE = 100


class PhotoIndex:
    def __init__(self, gpkg, output):
        self.output = output.resolve()
        self.output.mkdir(parents=True, exist_ok=True)
        self.db = sqlite3.connect(self.output / "fotoindex.sqlite")
        self.db.executescript("""
            PRAGMA journal_mode=WAL;
            CREATE TABLE IF NOT EXISTS source (sha256 TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS tile (
                scope TEXT, x INTEGER, y INTEGER, candidates INTEGER,
                PRIMARY KEY (scope, x, y)
            );
            CREATE TABLE IF NOT EXISTS photo (
                scope TEXT, resource TEXT, id TEXT, x REAL, y REAL,
                axis INTEGER, distance REAL, station REAL,
                PRIMARY KEY (scope, resource, id)
            );
            CREATE TABLE IF NOT EXISTS pilot (
                resource TEXT, id TEXT, direction TEXT, filename TEXT, orbit_timestamp TEXT,
                PRIMARY KEY (resource, id)
            );
            CREATE TABLE IF NOT EXISTS network_image (
                resource TEXT, id TEXT, batch INTEGER, filename TEXT, orbit_timestamp TEXT,
                PRIMARY KEY (resource, id)
            );
            CREATE INDEX IF NOT EXISTS photo_export_order
            ON photo(scope, axis, station, id, resource) WHERE distance<=10;
            CREATE INDEX IF NOT EXISTS network_image_batch ON network_image(batch);
        """)
        fingerprint = hashlib.sha256(gpkg.read_bytes()).hexdigest()
        previous = self.db.execute("SELECT sha256 FROM source").fetchone()
        if previous and previous[0] != fingerprint:
            raise ValueError("Für ein anderes GeoPackage einen neuen Ausgabeordner wählen.")
        if not previous:
            with self.db:
                self.db.execute("INSERT INTO source VALUES (?)", (fingerprint,))
        self.axes = list(read_axes(gpkg))
        self.tiles = {}

    def geometry(self, scope):
        axis, size = SCOPES[scope]
        if scope not in self.tiles:
            self.tiles[scope] = tile_segments(((fid, line) for fid, line in self.axes if axis is None or fid == axis), size)
        return self.tiles[scope]

    def plan(self, scope):
        tiles = self.geometry(scope)
        done = set(self.db.execute("SELECT x, y FROM tile WHERE scope=?", (scope,)))
        size = SCOPES[scope][1]
        return {"total": len(tiles), "done": len(done), "size": size,
                "tiles": sorted(tiles.keys() - done)}

    def save_tile(self, scope, x, y, photos):
        segments = self.geometry(scope)[x, y]
        size = SCOPES[scope][1]
        selected = []
        for resource, photo_id, east, north in photos:
            if (not isinstance(photo_id, str) or not photo_id or not isinstance(resource, str) or
                    not all(isfinite(value) for value in (east, north))):
                raise ValueError("Ungültige Fotoposition.")
            if not (x <= east <= x + size and y <= north <= y + size):
                continue
            distance, axis, station = min(distance_and_station((east, north), segment) for segment in segments)
            if distance <= CANDIDATE_DISTANCE:
                selected.append((scope, resource, photo_id, east, north, axis, distance, station))
        with self.db:
            self.db.executemany("""
                INSERT INTO photo VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT (scope, resource, id) DO UPDATE SET
                    x=excluded.x, y=excluded.y, axis=excluded.axis, distance=excluded.distance, station=excluded.station
                WHERE excluded.distance < photo.distance
            """, selected)
            self.db.execute("INSERT OR REPLACE INTO tile VALUES (?, ?, ?, ?)", (scope, x, y, len(photos)))

    def finish(self, scope):
        plan = self.plan(scope)
        if not plan["total"] or plan["tiles"]:
            raise ValueError("Der Fotoindex ist noch nicht vollständig abgefragt.")
        folder = self.output / scope
        folder.mkdir(exist_ok=True)
        counts = {}
        with (folder / "fotoindex.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("resource", "photo_id", "easting", "northing", "axis_fid", "distance_m", "station_m", "within_10m"))
            for row in self.db.execute("SELECT resource,id,x,y,axis,distance,station FROM photo WHERE scope=? ORDER BY axis,station,id", (scope,)):
                writer.writerow((*row, int(row[5] <= 10)))
                counts[row[4]] = counts.get(row[4], 0) + int(row[5] <= 10)
        total, empty = self.db.execute("SELECT count(*),sum(candidates=0) FROM tile WHERE scope=?", (scope,)).fetchone()
        axis_filter = SCOPES[scope][0]
        result = {"photos": sum(counts.values()), "tiles": total, "empty_tiles": empty or 0,
                  "axes_without_hits": [fid for fid, _ in self.axes if axis_filter in (None, fid) and not counts.get(fid)],
                  "review_10_to_20m": self.db.execute("SELECT count(*) FROM photo WHERE scope=? AND distance>10", (scope,)).fetchone()[0]}
        if axis_filter is not None:
            result["tracks"] = self.pilot_tracks(scope)
        else:
            result["axes_without_both_directions"] = self.write_coverage(scope, folder)
        (folder / "summary.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
        return result

    def pilot_tracks(self, scope):
        tracks = {}
        for resource, photo_id, station, x, y in self.db.execute(
                "SELECT resource,id,station,x,y FROM photo WHERE scope=? AND distance<=10", (scope,)):
            match = re.fullmatch(r"(.+)-(\d+)", photo_id)
            if match:
                tracks.setdefault((resource, match[1]), []).append((int(match[2]), station, photo_id, x, y))
        result = []
        for (resource, track), photos in sorted(tracks.items()):
            photos.sort()
            delta = photos[-1][1] - photos[0][1]
            direction = "unklar" if abs(delta) < 20 else ("aufsteigend" if delta > 0 else "absteigend")
            sample = [photos[round(i * (len(photos) - 1) / 9)][2:] for i in range(10)] if len(photos) >= 10 else []
            result.append({"resource": resource, "track": track, "direction": direction,
                           "count": len(photos), "station_delta": round(delta, 1), "sample": sample})
        return result

    def write_coverage(self, scope, folder):
        groups = {}
        counts = {fid: [0, 0, 0] for fid, _ in self.axes}
        for axis, resource, photo_id, station in self.db.execute(
                "SELECT axis,resource,id,station FROM photo WHERE scope=? AND distance<=10", (scope,)):
            match = re.fullmatch(r"(.+)-(\d+)", photo_id)
            if match:
                groups.setdefault((axis, resource, match[1]), []).append((int(match[2]), station))
            else:
                counts[axis][2] += 1
        for (axis, _, _), positions in groups.items():
            positions.sort()
            direction = station_direction([station for _, station in positions])
            counts[axis][("aufsteigend", "absteigend", "unklar").index(direction)] += len(positions)
        with (folder / "achsabdeckung.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("axis_fid", "aufsteigend", "absteigend", "unklar"))
            writer.writerows((axis, *values) for axis, values in sorted(counts.items()))
        return [axis for axis, (up, down, _) in counts.items() if not (up and down)]

    def plan_batch(self):
        plan = self.plan("network-focused")
        if not plan["total"] or plan["tiles"]:
            raise ValueError("Zähle zuerst alle Fotopositionen im Kantonsstrassennetz.")
        saved = self.db.execute("SELECT count(*) FROM network_image").fetchone()[0]
        rows = self.db.execute("""
            SELECT p.id,p.x,p.y,p.resource FROM photo p
            LEFT JOIN network_image i ON i.resource=p.resource AND i.id=p.id
            WHERE p.scope='network-focused' AND p.distance<=10 AND i.id IS NULL
            ORDER BY p.axis,p.station,p.id,p.resource LIMIT ?
        """, (BATCH_SIZE - saved % BATCH_SIZE,)).fetchall()
        return {"batch": saved // BATCH_SIZE + 1, "photos": rows}

    def save_image(self, scope, photo_id, directory, timestamp, image, resource=None):
        row = self.db.execute(
            "SELECT resource FROM photo WHERE scope=? AND id=? AND distance<=10 AND (? IS NULL OR resource=?)",
            (scope, photo_id, resource, resource),
        ).fetchone()
        if not row or not image.startswith(b"\xff\xd8") or not image.endswith(b"\xff\xd9"):
            raise ValueError("Foto-ID oder JPEG ungültig.")
        if scope == "pilot" and directory in ("aufsteigend", "absteigend"):
            filename = hashlib.sha256(photo_id.encode()).hexdigest()[:20] + ".jpg"
            folder = self.output / "pilot" / directory
        elif scope == "network-focused" and resource and re.fullmatch(r"[1-9][0-9]{0,5}", directory):
            if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", timestamp):
                raise ValueError(f"Orbit-Zeitwert fehlt oder ist ungültig für {photo_id}.")
            batch = int(directory)
            existing = self.db.execute("SELECT batch,filename FROM network_image WHERE resource=? AND id=?",
                                       (resource, photo_id)).fetchone()
            if existing:
                batch, filename = existing
            else:
                count = self.db.execute("SELECT count(*) FROM network_image").fetchone()[0]
                if batch != count // BATCH_SIZE + 1:
                    raise ValueError("Paketstand geändert. Ruf das nächste Netzpaket erneut ab.")
                filename = hashlib.sha256(f"{resource}:{photo_id}".encode()).hexdigest()[:20] + ".jpg"
            folder = self.output / "network-jpeg" / f"{batch:06d}"
        else:
            raise ValueError("Zielpaket oder Orbit-Zeitwert fehlt.")
        target = folder / filename
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            temporary = target.with_suffix(".part")
            temporary.write_bytes(image)
            temporary.replace(target)
        if scope == "network-focused":
            with self.db:
                self.db.execute("INSERT OR IGNORE INTO network_image VALUES (?, ?, ?, ?, ?)",
                                (resource, photo_id, batch, filename, timestamp))
            return
        with self.db:
            self.db.execute("INSERT OR REPLACE INTO pilot VALUES (?, ?, ?, ?, ?)",
                            (row[0], photo_id, directory, str(target.relative_to(self.output / "pilot")), timestamp))
        with (self.output / "pilot" / "pilotbilder.csv").open("w", encoding="utf-8", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(("resource", "photo_id", "direction", "file", "orbit_timestamp_raw"))
            writer.writerows(self.db.execute("SELECT * FROM pilot ORDER BY direction,id"))


class Handler(BaseHTTPRequestHandler):
    def local_host(self):
        return self.headers.get("Host") == f"127.0.0.1:{self.server.server_port}"

    def send(self, status, data, content_type):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def send_json(self, value, status=200):
        self.send(status, json.dumps(value, ensure_ascii=False).encode(), "application/json; charset=utf-8")

    def do_GET(self):
        if not self.local_host():
            self.send_error(403)
            return
        request = urlsplit(self.path)
        name = request.path.lstrip("/") or "index.html"
        if name in STATIC_FILES:
            mime = "text/html" if name.endswith(".html") else "text/javascript"
            self.send(200, (STATIC_ROOT / name).read_bytes(), f"{mime}; charset=utf-8")
            return
        if name not in ("api/photo-plan", "api/photo-batch"):
            self.send_error(404)
            return
        try:
            if name == "api/photo-plan":
                scope = parse_qs(request.query).get("scope", ["pilot"])[0]
                self.send_json(self.server.index.plan(scope))
            else:
                self.send_json(self.server.index.plan_batch())
        except (KeyError, ValueError) as error:
            self.send_json({"error": str(error)}, 400)

    def do_POST(self):
        if not self.local_host() or self.headers.get("Origin") != f"http://127.0.0.1:{self.server.server_port}":
            self.send_error(403)
            return
        request = urlsplit(self.path)
        parameters = parse_qs(request.query)
        try:
            size = int(self.headers["Content-Length"])
            if not 0 <= size <= 24_000_000:
                raise ValueError("Anfrage ist zu gross.")
            body = self.rfile.read(size)
            index = self.server.index
            if request.path == "/api/photo-tile":
                index.save_tile(parameters["scope"][0], int(parameters["x"][0]), int(parameters["y"][0]), json.loads(body))
                self.send_json({"saved": True})
            elif request.path == "/api/photo-finish":
                self.send_json(index.finish(parameters["scope"][0]))
            elif request.path == "/api/photo-image":
                index.save_image(parameters.get("scope", ["pilot"])[0], parameters["id"][0],
                                 parameters["directory"][0], parameters.get("timestamp", [""])[0],
                                 body, parameters.get("resource", [None])[0])
                self.send_json({"saved": True})
            else:
                self.send_error(404)
        except (KeyError, TypeError, ValueError, OSError, sqlite3.Error) as error:
            self.send_json({"error": str(error)}, 400)

    def log_message(self, format_string, *args):
        # The query string can contain non-public photo IDs.
        return


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("gpkg", type=Path)
    parser.add_argument("output", type=Path)
    parser.add_argument("--port", type=int, default=8765)
    args = parser.parse_args()
    server = HTTPServer(("127.0.0.1", args.port), Handler)
    server.index = PhotoIndex(args.gpkg, args.output)
    print(f"http://127.0.0.1:{args.port}/ · {server.index.output}", flush=True)
    server.serve_forever()
