#!/usr/bin/env python3
"""Tag an Orbit JPEG batch using the locally indexed camera positions and times."""

import argparse
from collections import defaultdict
import csv
from datetime import datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation
import os
from pathlib import Path
import shutil
import sqlite3
import subprocess
from tempfile import TemporaryDirectory


HEADER = ("file", "lon", "lat", "capture_time", "Xmp.GPano.ProjectionType")
GPS_EPOCH = datetime(1980, 1, 6, tzinfo=timezone.utc)
BATCH_SIZE = 100


def capture_time(raw, scale):
    try:
        seconds = Decimal(raw)
        if not seconds.is_finite():
            raise ValueError("Orbit-Zeitwert fehlt oder ist ungültig.")
        value = GPS_EPOCH + timedelta(microseconds=int(seconds * 1_000_000))
    except (InvalidOperation, OverflowError) as error:
        raise ValueError("Orbit-Zeitwert fehlt oder ist ungültig.") from error
    if scale == "gps":
        if value.year != 2025:
            raise ValueError("Die GPS–UTC-Korrektur dieses Exports gilt für die Befahrung 2025.")
        value -= timedelta(seconds=18)
    precision = "milliseconds" if value.microsecond % 1000 == 0 else "microseconds"
    return value.isoformat(timespec=precision).replace("+00:00", "Z")


def complete_batches(db, batch):
    if batch == "pilot":
        return [None]
    total = db.execute("SELECT count(*) FROM photo WHERE scope='network-focused' AND distance<=10").fetchone()[0]
    counts = db.execute("SELECT batch,count(*) FROM network_image GROUP BY batch ORDER BY batch")
    ready = [number for number, count in counts if count == min(BATCH_SIZE, total - (number - 1) * BATCH_SIZE)]
    if batch == "all" and ready:
        return ready
    if batch.isdecimal() and int(batch) in ready:
        return [int(batch)]
    raise ValueError("Das gewählte Netzpaket ist noch nicht vollständig oder fehlt.")


def records(db, number):
    if number is None:
        rows = db.execute("""
            SELECT p.direction,p.filename,p.orbit_timestamp,f.x,f.y
            FROM pilot p JOIN photo f ON f.scope='pilot' AND f.resource=p.resource AND f.id=p.id
            ORDER BY p.direction,p.id
        """).fetchall()
        if len(rows) != 20:
            raise ValueError("Der T12-Pilot ist noch nicht vollständig.")
        return rows
    return db.execute("""
        SELECT printf('%06d', p.batch),p.filename,p.orbit_timestamp,f.x,f.y
        FROM network_image p JOIN photo f ON f.scope='network-focused' AND f.resource=p.resource AND f.id=p.id
        WHERE p.batch=? ORDER BY f.axis,f.station,p.id,p.resource
    """, (number,)).fetchall()


def coordinates(rows, gdal):
    env = os.environ.copy()
    qgis_proj = gdal.parent.parent / "Resources" / "qgis" / "proj"
    if qgis_proj.is_dir():
        env.setdefault("PROJ_DATA", str(qgis_proj))
    transformed = subprocess.run(
        [str(gdal), "-s_srs", "EPSG:2056", "-t_srs", "EPSG:4326"],
        input="".join(f"{east} {north}\n" for _, _, _, east, north in rows),
        text=True, capture_output=True, check=True, env=env,
    )
    points = [tuple(map(float, line.split()[:2])) for line in transformed.stdout.splitlines()]
    if len(points) != len(rows) or any(not (-180 <= lon <= 180 and -90 <= lat <= 90) for lon, lat in points):
        raise ValueError("Die WGS84-Koordinaten konnten nicht vollständig transformiert werden.")
    return points


def tag(source, target, entries, image):
    expected_names = {filename for filename, *_ in entries}
    index = [list(HEADER), *entries]
    if target.exists():
        if target.is_dir() and {p.name for p in target.iterdir() if p.is_file()} == expected_names | {"panoramax.csv"}:
            with (target / "panoramax.csv").open(encoding="utf-8", newline="") as stream:
                if list(csv.reader(stream)) == index:
                    return
        raise ValueError(f"Ausgabe existiert bereits: {target}")
    if any(not (source / filename).is_file() for filename, *_ in entries):
        raise ValueError(f"JPEG-Dateien fehlen: {source}")
    target.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=target.parent) as temporary:
        staged_input = Path(temporary) / "input"
        staged_output = Path(temporary) / "output"
        staged_input.mkdir()
        staged_output.mkdir()
        for filename, *_ in entries:
            shutil.copyfile(source / filename, staged_input / filename)
        with (staged_input / "panoramax.csv").open("w", encoding="utf-8", newline="") as stream:
            csv.writer(stream).writerows(index)
        subprocess.run([
            "docker", "run", "--rm", "--network", "none",
            "--mount", f"type=bind,source={staged_input},target=/input,readonly",
            "--mount", f"type=bind,source={staged_output},target=/output",
            image, "/input", "/output",
        ], check=True)
        if {path.name for path in staged_output.iterdir()} != expected_names:
            raise ValueError("JPEG-Ausgabe und Fotoindex stimmen nicht überein.")
        shutil.copyfile(staged_input / "panoramax.csv", staged_output / "panoramax.csv")
        staged_output.rename(target)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument("batch", help="Netzpaketnummer, all oder pilot")
    parser.add_argument("--time-basis", choices=("gps", "orbit-display"), required=True)
    parser.add_argument("--gdaltransform", type=Path)
    parser.add_argument("--image", default="panoramax-exif:local")
    parser.add_argument("--output", type=Path)
    args = parser.parse_args()
    root = args.folder.resolve()
    gdal = args.gdaltransform or shutil.which("gdaltransform") or next(
        iter(sorted(Path("/Applications").glob("QGIS*.app/Contents/MacOS/gdaltransform"))), None)
    if not gdal:
        parser.error("gdaltransform aus QGIS oder GDAL angeben.")
    try:
        source = root / ("pilot" if args.batch == "pilot" else "network-jpeg")
        output = (args.output or root / f"panoramax-{args.time_basis}").resolve()
        with sqlite3.connect(f"{(root / 'fotoindex.sqlite').as_uri()}?mode=ro", uri=True) as db:
            for number in complete_batches(db, args.batch):
                rows = records(db, number)
                entries = defaultdict(list)
                for (group, filename, raw, _, _), (lon, lat) in zip(rows, coordinates(rows, Path(gdal))):
                    entries[group].append([Path(filename).name, f"{lon:.8f}", f"{lat:.8f}",
                                           capture_time(raw, args.time_basis), "equirectangular"])
                for group, photos in entries.items():
                    tag(source / group, output / group, photos, args.image)
    except (ValueError, OSError, sqlite3.Error, subprocess.CalledProcessError) as error:
        parser.exit(1, f"{error}\n")


if __name__ == "__main__":
    main()
