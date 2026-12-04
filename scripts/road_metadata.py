"""UTC, camera orientation and the long-running ExifTool process for road exports."""

from datetime import datetime, timedelta, timezone
from decimal import Decimal
import json
from math import atan2, cos, degrees, isclose, isfinite, radians, sin
import os
from pathlib import Path
from queue import Empty, Queue
import re
import shutil
import subprocess
from threading import Thread
from time import monotonic


PROJECTION = "equirectangular"
CSV_COLUMNS = (
    "file", "lon", "lat", "capture_time", "Xmp.GPano.ProjectionType",
    "Exif.GPSInfo.GPSImgDirection", "Exif.GPSInfo.GPSImgDirectionRef",
)
EPOCH = datetime(1980, 1, 6, tzinfo=timezone.utc)


def utc_time(raw, basis):
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]+)?", raw):
        raise ValueError("Orbit-Zeitwert fehlt oder ist ungültig.")
    value = EPOCH + timedelta(microseconds=int(Decimal(raw) * 1_000_000))
    if basis == "gps":
        value -= timedelta(seconds=18)
        if value.year != 2025:
            raise ValueError("Die GPS–UTC-Umrechnung ist für die Befahrung 2025 validiert.")
    return value


def load_utc_config(path, required=False):
    if not path.is_file() and not required:
        return {}
    config = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(config, dict):
        raise ValueError("Die UTC-Konfiguration muss ein Objekt pro Orbit-Ressourcen-ID enthalten.")
    for resource, entry in config.items():
        keys = {"basis", "photo_id", "orbit_timestamp", "utc", "source"}
        if not isinstance(entry, dict) or any(
                not isinstance(entry.get(key), str) or not entry[key].strip() for key in keys):
            raise ValueError(f"UTC-Referenz für Ressource {resource} ist unvollständig.")
        if entry["basis"] not in ("gps", "orbit-display"):
            raise ValueError(f"Ressource {resource} braucht als Zeitbasis gps oder orbit-display.")
        reference = datetime.fromisoformat(entry["utc"].replace("Z", "+00:00"))
        if reference.utcoffset() is None or reference != utc_time(entry["orbit_timestamp"], entry["basis"]):
            raise ValueError(f"UTC-Referenz für Ressource {resource} passt nicht zur Zeitbasis.")
    return config


def camera_angles(position, ray, gdal):
    if not all(isfinite(v) for v in (*position, *ray)) or not isclose(sum(v*v for v in ray), 1, abs_tol=1e-6):
        raise ValueError("Kameraposition oder Richtungsvektor ungültig.")
    end = [origin + 100 * delta for origin, delta in zip(position, ray)]
    env = os.environ.copy()
    proj = gdal.parent.parent / "Resources/qgis/proj"
    if proj.is_dir():
        env.setdefault("PROJ_DATA", str(proj))
    result = subprocess.run(
        [str(gdal), "-s_srs", "EPSG:2056", "-t_srs", "EPSG:4326"],
        input="".join(" ".join(map(str, point)) + "\n" for point in (position, end)),
        text=True, capture_output=True, check=True, env=env, timeout=15,
    )
    start, finish = [tuple(map(float, line.split()[:2])) for line in result.stdout.splitlines()]
    if not all(-180 <= lon <= 180 and -90 <= lat <= 90 for lon, lat in (start, finish)) or start == finish:
        raise ValueError("Die Kameraprojektion ergibt keinen gültigen WGS84-Winkel.")
    lon, lat, end_lon, end_lat = map(radians, (*start, *finish))
    step = end_lon - lon
    heading = degrees(atan2(sin(step) * cos(end_lat),
                             cos(lat) * sin(end_lat) - sin(lat) * cos(end_lat) * cos(step))) % 360
    return (*start, heading)


def make_metadata(name, lon, lat, time, heading):
    written = 1 if round(heading) % 360 == 0 else round(heading, 4)
    timespec = "milliseconds" if time.microsecond % 1000 == 0 else "microseconds"
    return dict(zip(CSV_COLUMNS, (
        name, f"{lon:.8f}", f"{lat:.8f}", time.isoformat(timespec=timespec).replace("+00:00", "Z"),
        PROJECTION, str(written), "T",
    )))


def exif_tags(row):
    lon, lat = float(row["lon"]), float(row["lat"])
    time = datetime.fromisoformat(row["capture_time"].replace("Z", "+00:00"))
    fraction = f"{time.microsecond:06d}".rstrip("0") or "0"
    return {
        "GPS:GPSLatitude": abs(lat), "GPS:GPSLatitudeRef": "N" if lat >= 0 else "S",
        "GPS:GPSLongitude": abs(lon), "GPS:GPSLongitudeRef": "E" if lon >= 0 else "W",
        "GPS:GPSDateStamp": f"{time:%Y:%m:%d}", "GPS:GPSTimeStamp": f"{time:%H:%M:%S}.{fraction}",
        "ExifIFD:DateTimeOriginal": f"{time:%Y:%m:%d %H:%M:%S}",
        "ExifIFD:OffsetTimeOriginal": "+00:00", "ExifIFD:SubSecTimeOriginal": fraction,
        "GPS:GPSImgDirection": float(row["Exif.GPSInfo.GPSImgDirection"]),
        "GPS:GPSImgDirectionRef": "T", "XMP-GPano:ProjectionType": PROJECTION,
    }


def jpeg_scan(path):
    data = path.read_bytes()
    offset = 2
    # EXIF and XMP are APP segments before the JPEG start-of-scan marker.
    while data[offset:offset + 1] == b"\xff":
        while data[offset:offset + 1] == b"\xff":
            offset += 1
        marker = data[offset:offset + 1]
        if marker == b"\xda":
            return data[offset:]
        length = int.from_bytes(data[offset + 1:offset + 3], "big")
        if length < 2:
            break
        offset += 1 + length
    raise ValueError("JPEG-Bilddaten sind unvollständig.")


class ExifToolError(RuntimeError):
    pass


class ExifTool:
    def __init__(self, root, backend, executable, image):
        self.root = root
        local = shutil.which(executable or "exiftool")
        self.command = None
        if backend != "docker" and local:
            try:
                subprocess.run([local, "-ver"], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                               check=True, timeout=15)
                self.command = [str(Path(local).resolve())]
            except (OSError, subprocess.SubprocessError):
                if backend == "local":
                    raise ValueError(f"Lokales ExifTool konnte nicht gestartet werden: {local}")
        if backend == "local" and not self.command:
            raise ValueError("Lokales ExifTool mit --exiftool angeben oder Docker wählen.")
        self.backend = "local" if self.command else "docker"
        if self.backend == "docker":
            if not shutil.which("docker"):
                raise ValueError("ExifTool oder Docker installieren.")
            check = subprocess.run(["docker", "image", "inspect", image], capture_output=True, timeout=15)
            if check.returncode:
                raise ValueError(f"Docker starten und das ExifTool-Image {image} lokal bereitstellen.")
            self.command = ["docker", "run", "--rm", "-i", "--network", "none", "--mount",
                            f"type=bind,source={root},target=/work", "--entrypoint", "exiftool", image]
        self.process = None
        self.sequence = 0

    def name(self, path):
        return str(path) if self.backend == "local" else f"/work/{path.relative_to(self.root).as_posix()}"

    def _start(self):
        self.process = subprocess.Popen(
            [*self.command, "-stay_open", "True", "-@", "-"],
            stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
            encoding="utf-8", errors="replace", bufsize=1,
        )
        self.lines = Queue()
        pipe, lines = self.process.stdout, self.lines

        def read():
            for line in pipe:
                lines.put(line.rstrip("\r\n"))
            lines.put(None)

        Thread(target=read, daemon=True).start()

    def execute(self, args):
        if any("\n" in arg or "\r" in arg for arg in args):
            raise ValueError("ExifTool-Argumente dürfen keine Zeilenumbrüche enthalten.")
        if self.process is None:
            self._start()
        self.sequence += 1
        seq = self.sequence
        try:
            self.process.stdin.write("\n".join([*args, "-echo3", f"status{seq} ${{status}}", f"-execute{seq}", ""]))
            self.process.stdin.flush()
            response = []
            end = monotonic() + 90
            while True:
                line = self.lines.get(timeout=max(0, end - monotonic()))
                if line is None:
                    raise ExifToolError("ExifTool wurde unterbrochen.")
                if line == f"{{ready{seq}}}":
                    break
                response.append(line)
        except (BrokenPipeError, Empty, ExifToolError) as error:
            self.close()
            raise ExifToolError("Keine vollständige Antwort von ExifTool.") from error
        if f"status{seq} 0" not in response:
            details = " ".join(line for line in response if not line.startswith(f"status{seq}"))
            raise ValueError(f"ExifTool konnte das JPEG nicht verarbeiten. {details}")
        return "\n".join(line for line in response if line != f"status{seq} 0")

    def close(self):
        process, self.process = self.process, None
        if process is None:
            return
        try:
            process.stdin.write("-stay_open\nFalse\n")
            process.stdin.close()
        except BrokenPipeError:
            pass
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()
        process.stdout.close()

    def write_and_verify(self, source, output, row):
        expected = exif_tags(row)
        self.execute([*(f"-{tag}={value}" for tag, value in expected.items()), "-o", self.name(output), self.name(source)])
        response = self.execute([
            "-G1", "-n", "-j", "-FileType", "-ImageWidth", "-ImageHeight",
            *(f"-{tag}" for tag in expected), self.name(output),
        ])
        raw = response[response.find("["):response.rfind("]") + 1]
        try:
            actual, = json.loads(raw)
            if (actual["File:FileType"] != "JPEG" or actual["File:ImageHeight"] <= 0
                    or actual["File:ImageWidth"] != 2 * actual["File:ImageHeight"]):
                raise ValueError("Kein equirektangulares JPEG im Seitenverhältnis 2:1.")
            for tag, value in expected.items():
                observed = actual[tag]
                if isinstance(value, float):
                    equal = isclose(float(observed), value, rel_tol=0, abs_tol=1e-7)
                elif tag == "GPS:GPSTimeStamp":
                    actual_seconds, _, actual_fraction = str(observed).partition(".")
                    seconds, _, fraction = value.partition(".")
                    equal = actual_seconds == seconds and actual_fraction.rstrip("0") == fraction.rstrip("0")
                else:
                    equal = str(observed) == value
                if not equal:
                    raise ValueError(f"ExifTool-Prüfung für {tag} fehlgeschlagen.")
        except (KeyError, TypeError, json.JSONDecodeError) as error:
            raise ValueError("ExifTool-Prüfung lieferte unvollständige Metadaten.") from error
        if jpeg_scan(output) != jpeg_scan(source):
            raise ValueError("JPEG-Bilddaten haben sich beim Schreiben der Metadaten verändert.")
