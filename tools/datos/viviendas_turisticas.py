#!/usr/bin/env python3
"""Viviendas turísticas por municipio (INE, medición experimental VTE, operación 410).

Uso: python3 tools/datos/viviendas_turisticas.py 39363.csv 39366.csv data/viviendas_turisticas.json
Salida: {"meta": {"periodo", "periodo_prev", "pct_nacional"}, "mun": {INE: [viviendas, plazas, % sobre viviendas, viviendas un año antes]}, "prov": {PP: [viviendas, %]}}
Tablas: https://www.ine.es/jaxiT3/files/t/es/csv_bdsc/39363.csv y .../39366.csv
"""
import csv, json, sys

def num(s):
    s = (s or "").strip().replace(".", "").replace(",", ".")
    try: return float(s) if s and s != "." else None
    except ValueError: return None

f_viv, f_pct, out = sys.argv[1:4]
viv, pct, periods = {}, {}, set()
def key(row):
    tot, ca, prov, mun = row[:4]
    if mun.strip(): return mun.split(" ")[0]
    if prov.strip(): return "P" + prov.split(" ")[0]
    if not ca.strip(): return "ES"
    return None
for row in csv.reader(open(f_viv, encoding="utf-8-sig"), delimiter=";"):
    if len(row) != 7 or row[0] == "Total Nacional" and row[4] == "Viviendas y plazas": continue
    k = key(row)
    if not k or row[4] not in ("Viviendas turísticas", "Plazas"): continue
    periods.add(row[5]); viv.setdefault(k, {}).setdefault(row[5], {})[row[4]] = num(row[6])
for row in csv.reader(open(f_pct, encoding="utf-8-sig"), delimiter=";"):
    if len(row) != 6: continue
    k = key(row)
    if k: pct.setdefault(k, {})[row[4]] = num(row[5])
ps = sorted(p for p in periods if "M" in p)
last = ps[-1]; prev = next((p for p in ps if p[:4] == str(int(last[:4]) - 1) and p[4:] == last[4:]), ps[0])
mun, prov = {}, {}
for k, d in viv.items():
    cur = d.get(last, {})
    if cur.get("Viviendas turísticas") is None: continue
    rec = [int(cur["Viviendas turísticas"]), int(cur.get("Plazas") or 0), pct.get(k, {}).get(last), int(d.get(prev, {}).get("Viviendas turísticas") or 0) or None]
    if k.startswith("P"): prov[k[1:]] = [rec[0], rec[2]]
    elif k != "ES" and len(k) == 5: mun[k] = rec
meta = {"periodo": last, "periodo_prev": prev, "pct_nacional": pct.get("ES", {}).get(last), "viviendas_nacional": int(viv.get("ES", {}).get(last, {}).get("Viviendas turísticas") or 0),
        "fuente": "INE · Medición del número de viviendas turísticas en España (estadística experimental)"}
json.dump({"meta": meta, "mun": mun, "prov": prov}, open(out, "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(meta, len(mun), len(prov))
