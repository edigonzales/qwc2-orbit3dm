"""Shared GeoPackage geometry and photo-index tile coverage."""

from contextlib import closing
from math import floor, hypot
import sqlite3
import struct


CANDIDATE_DISTANCE = 20


def read_axes(path):
    with closing(sqlite3.connect(f"{path.resolve().as_uri()}?mode=ro", uri=True)) as gpkg:
        if gpkg.execute("SELECT srs_id FROM gpkg_geometry_columns WHERE table_name='achse'").fetchone() != (2056,):
            raise ValueError("Das GeoPackage braucht den Layer achse in LV95 (EPSG:2056).")
        for fid, geometry in gpkg.execute("SELECT fid, geom FROM achse ORDER BY fid"):
            envelope = {0: 0, 1: 32, 2: 48, 3: 48, 4: 64}[(geometry[3] >> 1) & 7]
            offset = 8 + envelope
            endian = "<" if geometry[offset] else ">"
            kind, count = struct.unpack_from(endian + "II", geometry, offset + 1)
            if kind != 2 or len(geometry) != offset + 9 + count * 16:
                raise ValueError(f"Achse {fid} ist kein 2D-LineString.")
            yield fid, list(struct.iter_unpack(endian + "dd", geometry[offset + 9:]))


def tile_segments(axes, size):
    tiles = {}
    for fid, vertices in axes:
        station = 0
        for (x, y), (end_x, end_y) in zip(vertices, vertices[1:]):
            dx, dy = end_x - x, end_y - y
            length = hypot(dx, dy)
            if not length:
                continue
            segment = fid, station, x, y, dx, dy, length
            station += length
            for left in range(floor((min(x, end_x) - CANDIDATE_DISTANCE) / size),
                              floor((max(x, end_x) + CANDIDATE_DISTANCE) / size) + 1):
                for bottom in range(floor((min(y, end_y) - CANDIDATE_DISTANCE) / size),
                                    floor((max(y, end_y) + CANDIDATE_DISTANCE) / size) + 1):
                    tiles.setdefault((left * size, bottom * size), []).append(segment)
    return tiles


def distance_and_station(point, segment):
    fid, station, x, y, dx, dy, length = segment
    fraction = min(1, max(0, ((point[0] - x) * dx + (point[1] - y) * dy) / (length * length)))
    return hypot(point[0] - x - fraction * dx, point[1] - y - fraction * dy), fid, station + fraction * length


def station_direction(stations):
    movement = sum(abs(right - left) for left, right in zip(stations, stations[1:]))
    delta = stations[-1] - stations[0]
    if abs(delta) >= max(20, 0.6 * movement):
        return "aufsteigend" if delta > 0 else "absteigend"
    return "unklar"
