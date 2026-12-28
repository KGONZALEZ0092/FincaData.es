#!/usr/bin/env python3
"""Procesa las fuentes de precio de cierre descargadas por cierre_descarga.py.

Salida: data/cierre.json
  periodo         "2T 2026"
  nac / prov[cc]  {n, pm2, imp, num, pm2_yoy, num_yoy, s: [[año, trim, num, pm2], ...]}
                  num = compraventas de vivienda en los últimos 12 meses (cifra anual móvil del Registro)
  bcn             {periodo, barris: {codi: {n, d, num12, prev12, m: [... 24 meses]}}}
y data/bcn_barris.json con los contornos simplificados de los barrios de Barcelona.

Uso: python3 cierre_procesa.py <carpeta_bruta> <carpeta_data>
"""
import csv, glob, json, os, re, sys

RAW, DATA = sys.argv[1], sys.argv[2]


def num(v):
    v = (v or "").strip().replace(".", "").replace(",", ".") if "," in (v or "") else (v or "").strip()
    try:
        return float(v)
    except ValueError:
        return None


# Si una fuente falla en esta ejecución se conserva lo que ya había
prev = {}
try:
    prev = json.load(open(os.path.join(DATA, "cierre.json")))
except Exception:  # noqa: BLE001
    pass
out = {"fuente": "Colegio de Registradores (Estadística Registral Inmobiliaria, datos abiertos, ODbL) y Ayuntamiento de Barcelona (compraventas ante notario, CC BY 4.0)"}

# ---- Registradores: compraventas de vivienda por provincia, trimestral (cifras anuales móviles) ----
reg = sorted(glob.glob(os.path.join(RAW, "registradores__*.csv")))
if reg:
    rows = list(csv.DictReader(open(reg[-1], encoding="utf-8-sig"), delimiter=";"))
    series = {}
    for r in rows:
        if r["geo"] not in ("Nacional", "Provincia"):
            continue
        key = "nac" if r["geo"] == "Nacional" else str(int(r["cod-prv"])).zfill(2)
        series.setdefault(key, {"n": r["prv"].strip().title() if key != "nac" else "España", "s": []})
        series[key]["s"].append([int(r["ano"]), int(r["trim"]), num(r["viv-num"]), num(r["viv-pm2"]), num(r["viv-imp"])])
    last_y = last_q = None
    for key, v in series.items():
        s = sorted((x for x in v["s"] if x[2] and x[3]), key=lambda x: (x[0], x[1]))
        if not s:
            continue
        y, q, n, pm2, imp = s[-1]
        prev = next((x for x in s if x[0] == y - 1 and x[1] == q), None)
        last_y, last_q = max((last_y or 0, last_q or 0), (y, q))
        rec = {"n": v["n"], "pm2": round(pm2), "imp": round(imp) if imp else None, "num": int(n),
               "pm2_yoy": round((pm2 / prev[3] - 1) * 100, 1) if prev and prev[3] else None,
               "num_yoy": round((n / prev[2] - 1) * 100, 1) if prev and prev[2] else None,
               "s": [[x[0], x[1], int(x[2]), round(x[3])] for x in s[-20:]]}
        if key == "nac":
            out["nac"] = rec
        else:
            out.setdefault("prov", {})[key] = rec
    out["periodo"] = f"{last_q}T {last_y}"

# ---- Barcelona: compraventas de vivienda ante notario por barrio y mes ----
bcn = {}
for f in sorted(glob.glob(os.path.join(RAW, "barcelona__*_notaris_compravendes_trans_tip_us.csv"))):
    for r in csv.DictReader(open(f, encoding="utf-8-sig")):
        if not re.match(r"residencial|habitatge", r.get("Tipologia_Us_Desc", ""), re.I):
            continue
        n = r["Nombre"].strip().strip('"')
        k = r["Codi_Barri"].strip()
        b = bcn.setdefault(k, {"n": r["Nom_Barri"].strip(), "d": r["Nom_Districte"].strip(), "m": {}})
        b["m"][(int(r["Any"]), int(r["Mes"]))] = int(n) if n.isdigit() else None  # ".." = menos de 5 (secreto estadístico)
if bcn:
    months = sorted({m for b in bcn.values() for m in b["m"]})
    last = months[-1]
    last24 = months[-24:]
    barris = {}
    for k, b in bcn.items():
        vals = [b["m"].get(m) for m in last24]
        v12, p12 = vals[-12:], vals[:-12]
        barris[k] = {"n": b["n"], "d": b["d"], "num12": sum(x or 0 for x in v12), "prev12": sum(x or 0 for x in p12) if len(p12) == 12 else None,
                     "m": [x if x is not None else -1 for x in vals]}
    out["bcn"] = {"periodo": f"{last[1]:02d}/{last[0]}", "desde": f"{last24[0][1]:02d}/{last24[0][0]}", "barris": barris,
                  "nota": "Compraventas de vivienda ante notario geolocalizadas. -1 = menos de 5 en el mes (dato protegido)."}

for k in ("nac", "prov", "periodo", "bcn"):
    if k not in out and k in prev:
        out[k] = prev[k]
json.dump(out, open(os.path.join(DATA, "cierre.json"), "w"), ensure_ascii=False, separators=(",", ":"))
print("cierre.json", out.get("periodo"), len(out.get("prov", {})), "provincias,", len(out.get("bcn", {}).get("barris", {})), "barrios BCN")

# ---- Contornos de los barrios de Barcelona (OpenStreetMap, ODbL): tramos del borde exterior ----
osm = os.path.join(RAW, "osm_barris_bcn.json")
if os.path.exists(osm):
    feats = []
    for e in json.load(open(osm))["elements"]:
        ref = (e.get("tags", {}).get("ref") or "").strip()
        if not ref.isdigit() or not (1 <= int(ref) <= 73):
            continue
        lines = []
        for m in e.get("members", []):
            if m.get("type") != "way" or m.get("role") not in ("outer", "") or not m.get("geometry"):
                continue
            pts = [[round(g["lon"], 5), round(g["lat"], 5)] for g in m["geometry"]]
            step = max(1, len(pts) // 120)
            lines.append(pts[::step] + ([pts[-1]] if (len(pts) - 1) % step else []))
        if lines:
            feats.append({"c": ref, "n": e["tags"].get("name", ""), "l": lines})
    if len(feats) >= 70:
        json.dump(feats, open(os.path.join(DATA, "bcn_barris.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    print("bcn_barris.json", len(feats), "barrios")
