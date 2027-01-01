#!/usr/bin/env python3
"""Viviendas de uso turístico (HUT) con licencia en Barcelona, por edificio.

Fuente: Ajuntament de Barcelona, Open Data BCN, «Habitatges d'ús turístic» (CC BY 4.0), actualizado
cada trimestre. Se lee con la API de datos del portal (datastore_search), que funciona aunque la
descarga directa del CSV esté bloqueada.

No se guarda la planta ni la puerta de cada piso: solo cuántas viviendas turísticas y plazas hay en
cada portal (calle y número), con sus coordenadas y el barrio.

Uso: python3 tools/datos/bcn_hut.py [--out data/bcn_hut.json]
"""
import argparse, datetime as dt, json, time, urllib.parse, urllib.request

API = "https://opendata-ajuntament.barcelona.cat/data/api/3/action"
DATASET = "habitatges-us-turistic"
UA = {"User-Agent": "FincaData-datos/1.0 (+https://fincadata.es)"}


def get(url):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=120) as r:
                return json.load(r)
        except Exception:
            if i == 3:
                raise
            time.sleep(5 * (i + 1))


def recurso_actual():
    p = get(f"{API}/package_show?id={DATASET}")["result"]
    csv = [r for r in p["resources"] if (r.get("format") or "").upper() == "CSV" and r.get("datastore_active", True)]
    return csv[0]["id"], p.get("metadata_modified", "")[:10]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/bcn_hut.json")
    a = ap.parse_args()
    rid, fecha = recurso_actual()
    filas, off = [], 0
    while True:
        q = urllib.parse.urlencode({"resource_id": rid, "limit": 5000, "offset": off})
        res = get(f"{API}/datastore_search?{q}")["result"]
        filas += res["records"]
        off += 5000
        if off >= res.get("total", 0) or not res["records"]:
            break
    barrios, edif = [], {}
    for f in filas:
        try:
            lat, lng = float(f["LATITUD_Y"]), float(f["LONGITUD_X"])
        except (TypeError, ValueError):
            continue
        if not (41.3 < lat < 41.5 and 2.05 < lng < 2.25):
            continue
        num = (f.get("NUM1") or "").lstrip("0") + (f.get("LLETRA1") or "")
        if f.get("NUM2"):
            num += "-" + f["NUM2"].lstrip("0") + (f.get("LLETRA2") or "")
        calle = " ".join(x for x in ((f.get("TIPUS_CARRER") or "").strip(), (f.get("CARRER") or "").strip().title()) if x)
        k = f"{calle} {num}".strip()
        b = (f.get("NOM_BARRI") or "").strip()
        if b not in barrios:
            barrios.append(b)
        e = edif.setdefault(k, {"lat": [], "lng": [], "n": 0, "plazas": 0, "b": barrios.index(b)})
        e["lat"].append(lat); e["lng"].append(lng); e["n"] += 1
        try:
            e["plazas"] += int(f.get("NUMERO_PLACES") or 0)
        except ValueError:
            pass
    d = [[round(sum(e["lat"]) / len(e["lat"]), 6), round(sum(e["lng"]) / len(e["lng"]), 6), e["n"], e["plazas"], e["b"], k]
         for k, e in sorted(edif.items())]
    out = {"fuente": "Ajuntament de Barcelona · Open Data BCN, Habitatges d'ús turístic (CC BY 4.0)", "actualizado": fecha,
           "descargado": dt.date.today().isoformat(), "viviendas": sum(x[2] for x in d), "plazas": sum(x[3] for x in d),
           "campos": ["lat", "lng", "viviendas", "plazas", "barrio", "direccion"], "barrios": barrios, "d": d}
    with open(a.out, "w", encoding="utf-8") as fh:
        json.dump(out, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{out['viviendas']} viviendas turísticas en {len(d)} portales ({len(filas)} registros) · {fecha}")


if __name__ == "__main__":
    main()
