#!/usr/bin/env python3
"""Pipeline reproduzível para gerar assets OSM da Região Sul."""
import hashlib
import json
import os
import pathlib
import subprocess
import sys
import urllib.request
import ijson
from datetime import datetime, timezone

ROOT = pathlib.Path(__file__).resolve().parents[1]
DIST = ROOT / "dist"
PKG = DIST / "br-sul"
PBF_URL = "https://download.geofabrik.de/south-america/brazil/sul-latest.osm.pbf"
BOUNDS = [-57.65, -33.75, -48.02, -22.52]


def run(args):
    print("+", " ".join(map(str, args)), flush=True)
    subprocess.run(list(map(str, args)), check=True)


def sha(path):
    h = hashlib.sha256()
    with open(path, "rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            h.update(chunk)
    return h.hexdigest()


def build():
    DIST.mkdir(exist_ok=True)
    PKG.mkdir(parents=True, exist_ok=True)
    pbf = DIST / "sul-latest.osm.pbf"
    if not pbf.exists():
        print(f"Baixando {PBF_URL}", flush=True)
        urllib.request.urlretrieve(PBF_URL, pbf)
    run(["osmium", "fileinfo", "-e", pbf])
    (DIST / "osm-version.txt").write_text(datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"))

    geojson = DIST / "sul.geojson"
    run(["osmium", "export", pbf, "-o", geojson, "--overwrite", "--geometry-types=point,linestring,polygon"])
    # Tippecanoe constrói as camadas vetoriais a partir do GeoJSON exportado.
    mbtiles = DIST / "sul.mbtiles"
    run(["tippecanoe", "-o", mbtiles, "-zg", "--drop-densest-as-needed",
         "--extend-zooms-if-still-dropping", "--force", "--name=NEXUS OSM Sul",
         "--attribution=© OpenStreetMap contributors", geojson])
    run(["pmtiles", "convert", mbtiles, PKG / "map.pmtiles"])

    # Índice SQLite/FTS5 de nomes e POIs OSM, derivado do mesmo extrato.
    db_path = PKG / "search.sqlite"
    if db_path.exists():
        db_path.unlink()
    import sqlite3
    db = sqlite3.connect(db_path)
    db.execute("PRAGMA journal_mode=DELETE")
    db.execute("""CREATE TABLE places (
        osm_id TEXT PRIMARY KEY, name TEXT NOT NULL, category TEXT,
        lon REAL, lat REAL, properties TEXT NOT NULL
    )""")
    db.execute("CREATE VIRTUAL TABLE places_fts USING fts5(name, category, content='places', content_rowid='rowid', tokenize='unicode61 remove_diacritics 2')")
    count = 0
    with geojson.open(encoding="utf-8") as stream:
      for feature in ijson.items(stream, "features.item"):
        props = feature.get("properties") or {}
        name = props.get("name") or props.get("name:pt")
        geom = feature.get("geometry") or {}
        coords = geom.get("coordinates")
        if not name or not coords:
            continue
        while isinstance(coords, list) and coords and isinstance(coords[0], list):
            coords = coords[0]
        if not isinstance(coords, list) or len(coords) < 2 or not all(isinstance(v, (int, float)) for v in coords[:2]):
            continue
        osm_id = str(props.get("@id") or props.get("id") or f"feature-{count}")
        category = str(props.get("amenity") or props.get("shop") or props.get("tourism") or props.get("place") or props.get("highway") or "local")
        db.execute("INSERT OR REPLACE INTO places VALUES (?, ?, ?, ?, ?, ?)",
                   (osm_id, str(name), category, float(coords[0]), float(coords[1]), json.dumps(props, ensure_ascii=False)))
        count += 1
    db.execute("INSERT INTO places_fts(rowid, name, category) SELECT rowid, name, category FROM places")
    db.commit()
    db.close()
    if count == 0:
        raise RuntimeError("Índice de busca vazio; publicação cancelada.")
    report = {
        "source": PBF_URL, "generatedAt": datetime.now(timezone.utc).isoformat(),
        "featuresIndexed": count, "bounds": BOUNDS,
        "assets": {name: {"sizeBytes": (PKG / name).stat().st_size, "sha256": sha(PKG / name)}
                   for name in ("map.pmtiles", "search.sqlite")},
        "routingGraph": "not-generated: app has no compatible offline routing engine"
    }
    (DIST / "report.json").write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n")
    for name, meta in report["assets"].items():
        (PKG / f"{name}.sha256").write_text(meta["sha256"] + "  " + name + "\n")
    print(json.dumps(report, ensure_ascii=False, indent=2))


def manifest():
    base = os.environ["CDN_PUBLIC_BASE_URL"].rstrip("/")
    version = (DIST / "osm-version.txt").read_text().strip()
    files = {}
    for key, filename, fmt in (
        ("mapTiles", "map.pmtiles", "pmtiles"),
        ("searchIndex", "search.sqlite", "sqlite"),
    ):
        path = PKG / filename
        if not path.is_file():
            raise RuntimeError(f"Asset ausente: {path}")
        files[key] = {
            "url": f"{base}/nexus/osm/{version}/br-sul/{filename}",
            "sizeBytes": path.stat().st_size, "sha256": sha(path), "format": fmt
        }
    manifest_path = ROOT / "public/catalog/manifest.json"
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    package = next(item for item in data["packages"] if item["id"] == "br-sul")
    combined = hashlib.sha256((files["mapTiles"]["sha256"] + files["searchIndex"]["sha256"]).encode()).hexdigest()
    package.update({
        "name": "Região Sul (PR, SC e RS) — pacote em validação",
        "version": version, "status": "unavailable",
        "sizeBytes": sum(item["sizeBytes"] for item in files.values()),
        "sha256": combined, "files": {
            "mapTiles": files["mapTiles"], "searchIndex": files["searchIndex"], "routingGraph": None
        },
        "changelog": "Arquivos PMTiles e índice SQLite/FTS5 enviados e verificados no CDN. Instalação permanece bloqueada até a integração do leitor PMTiles no MapLibre, do índice no app e do roteamento offline; não declarar navegação offline pronta."
    })
    data["catalogVersion"] = version
    data["updatedAt"] = datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")
    manifest_path.write_text(json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Manifesto atualizado: {manifest_path}")


if __name__ == "__main__":
    if len(sys.argv) != 2 or sys.argv[1] not in ("build", "manifest"):
        raise SystemExit("Uso: processar_mapas_sul.py build|manifest")
    build() if sys.argv[1] == "build" else manifest()
