#!/usr/bin/env python3
"""Capa de población por sección censal (INE).

Junta, por sección censal:
  - Indicadores del Censo de Población 2021 (último censo con datos por sección): población, % mujeres y hombres,
    edad media, % por grupos de edad (<16, 16-64, 65+), % extranjeros, viviendas (principales / no principales),
    régimen de tenencia (propiedad / alquiler) y hogares unipersonales.
    Fuente: https://www.ine.es/censos2021/C2021_Indicadores.csv
  - Indicadores demográficos del Atlas de Distribución de Renta (último año, data/demo_secc): población, edad media,
    % menores de 18 y % de 65 y más.
Geometría: secciones censales del INE (SECC_CE_20210101), simplificadas, en teselas de 0,25° como el alquiler.
Uso: python3 padron_tiles.py SECC_CE_20210101_INE_WM.shp C2021_Indicadores.csv data/demo_secc data/padron 0.0002
"""
import sys, json, os, math, csv, glob, numpy as np, pyogrio.raw, shapely, shapely.geometry
from pyproj import Transformer
shp, census_csv, demo_dir, out, tol = sys.argv[1], sys.argv[2], sys.argv[3], sys.argv[4], float(sys.argv[5])
S = 0.25

def f(v):
    try: return float(v)
    except Exception: return None

cen = {}
with open(census_csv, encoding="utf-8") as fh:
    for r in csv.DictReader(fh):
        code = r["cpro"] + r["cmun"] + r["dist"] + r["secc"]
        g = lambda k: f(r.get(k))
        viv, pri, nopri = g("t18_1"), g("t19_1"), g("t19_2")
        prop, alq, hog, uni = g("t20_1"), g("t20_2"), g("t21_1"), g("t22_1")
        d = {"p21": g("t1_1"), "mu": g("t2_1"), "ho": g("t2_2"), "em21": g("t3_1"),
             "a0": g("t4_1"), "a1": g("t4_2"), "a2": g("t4_3"), "ex": g("t5_1"),
             "nop": (nopri / viv) if viv and nopri is not None else None,
             "alq": (alq / pri) if pri and alq is not None else None,
             "own": (prop / pri) if pri and prop is not None else None,
             "uni": (uni / hog) if hog and uni is not None else None}
        cen[code] = d

demo, demo_year = {}, None
for fn in glob.glob(os.path.join(demo_dir, "*.json")):
    j = json.load(open(fn))
    demo_year = j.get("y", demo_year)
    for code, v in (j.get("s") or {}).items():
        # [edad media, % <18, % 65+, tamaño hogar, % unipersonales, población, % española]
        demo[code] = v

renta = {}
for fn in glob.glob(os.path.join(os.path.dirname(demo_dir.rstrip("/")), "renta_secc", "*.json")):
    j = json.load(open(fn))
    for code, v in (j.get("s") or {}).items(): renta[code] = v  # [renta media por hogar, por persona]

meta, _, geoms, fields = pyogrio.raw.read(shp)
ci = [i for i, c in enumerate(meta["fields"]) if c.upper() == "CUSEC"][0]
codes = fields[ci]
geoms = shapely.from_wkb(geoms)
tr = Transformer.from_crs(meta["crs"], "EPSG:4326", always_xy=True)
r1 = lambda v, k=1: None if v is None else round(v, k)
cells, n = {}, 0
for code, g in zip(codes, geoms):
    code = str(code)
    c, d = cen.get(code), demo.get(code)
    if g is None or (not c and not d and code not in renta): continue
    g = shapely.transform(g, lambda xy: np.column_stack(tr.transform(xy[:, 0], xy[:, 1])))
    g = shapely.simplify(g, tol, preserve_topology=True)
    g = shapely.transform(g, lambda xy: np.round(xy, 4))
    if g.is_empty: continue
    pr = {"c": code}
    if c:
        for k in ("mu", "ho", "a0", "a1", "a2", "ex", "nop", "alq", "own", "uni"):
            if c[k] is not None: pr[k] = r1(c[k] * 100)
        if c["p21"] is not None: pr["p21"] = int(c["p21"])
        if c["em21"] is not None: pr["em21"] = r1(c["em21"])
    if d:
        if d[0] is not None: pr["em"] = d[0]
        if d[1] is not None: pr["m18"] = d[1]
        if d[2] is not None: pr["s65"] = d[2]
        if d[5] is not None: pr["p"] = int(d[5])
        if d[3] is not None: pr["th"] = d[3]
        if d[4] is not None: pr["up"] = d[4]
    rr = renta.get(code)
    if rr:
        if rr[0]: pr["rh"] = int(rr[0])
        if len(rr) > 1 and rr[1]: pr["rp"] = int(rr[1])
    pt = g.representative_point(); key = (math.floor(pt.x / S), math.floor(pt.y / S))
    cells.setdefault(key, []).append({"type": "Feature", "properties": pr, "geometry": shapely.geometry.mapping(g)})
    n += 1
os.makedirs(out, exist_ok=True); total = 0; idx = []
for (i, j), fs in cells.items():
    s = json.dumps({"type": "FeatureCollection", "features": fs}, separators=(",", ":"))
    open(f"{out}/{i}_{j}.json", "w").write(s); total += len(s); idx.append([i, j])
json.dump({"size": S, "cells": idx, "years": {"censo": 2021, "padron": demo_year}}, open(f"{out}/index.json", "w"), separators=(",", ":"))
print("secciones", n, "teselas", len(idx), "MB", round(total / 1e6, 1), file=sys.stderr)
