#!/usr/bin/env python3
"""Indicadores demográficos por sección censal y municipio (INE, Atlas de Distribución de Renta, operación 353).

Guarda por provincia, del último año disponible:
  data/demo_secc/PP.json -> {"y": 2024, "c": [campos], "s": {sección: [...]}, "m": {municipio: [...], "_10": {municipio: población hace 10 años o la más antigua}}}
Campos: edad media, % menores de 18, % de 65 y más, tamaño medio del hogar, % hogares unipersonales, población, % población española.
Uso: python3 tools/datos/demografia_secciones.py [carpeta_temporal]
"""
import csv, io, json, os, sys, time, urllib.request

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT = os.path.join(ROOT, "data", "demo_secc")
TMP = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, ".tmp_ine")
os.makedirs(OUT, exist_ok=True); os.makedirs(TMP, exist_ok=True)
FIELDS = ["Edad media de la población", "Porcentaje de población menor de 18 años", "Porcentaje de población de 65 y más años",
          "Tamaño medio del hogar", "Porcentaje de hogares unipersonales", "Población", "Porcentaje de población española"]

def get(url, tries=4):
    for i in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=240) as r:
                return r.read()
        except Exception:
            if i == tries - 1: raise
            time.sleep(5 * (i + 1))

def num(s):
    s = s.strip().replace(".", "").replace(",", ".")
    try: return float(s) if s and s != "." else None
    except ValueError: return None

MAX = 120 * 1024 * 1024  # las tablas provinciales ocupan pocos MB; la nacional, cientos: se descarta

def download(url, path):
    """Descarga en streaming y devuelve False si supera MAX (tabla nacional)."""
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"}), timeout=240) as r, open(path + ".part", "wb") as f:
                n = 0
                while True:
                    b = r.read(1 << 16)
                    if not b: break
                    n += len(b)
                    if n > MAX:
                        f.close(); os.remove(path + ".part"); open(path + ".skip", "w").close(); return False
                    f.write(b)
            os.replace(path + ".part", path); return True
        except Exception:
            if i == 3: raise
            time.sleep(5 * (i + 1))

tablas = json.loads(get("https://servicios.ine.es/wstempus/js/ES/TABLAS_OPERACION/353"))
ids = [t["Id"] for t in tablas if t["Nombre"].strip() == "Indicadores demográficos"]
print(len(ids), "tablas")
from concurrent.futures import ThreadPoolExecutor
def fetch(tid):
    path = os.path.join(TMP, f"demo_{tid}.csv")
    if os.path.exists(path) and os.path.getsize(path) > 0 or os.path.exists(path + ".skip"): return
    try: download(f"https://www.ine.es/jaxiT3/files/t/es/csv_bdsc/{tid}.csv", path)
    except Exception as e: print("fallo", tid, e)
with ThreadPoolExecutor(4) as ex: list(ex.map(fetch, ids))
total = 0
for tid in ids:
    path = os.path.join(TMP, f"demo_{tid}.csv")
    if not os.path.exists(path) or os.path.getsize(path) == 0: continue
    rows = csv.reader(io.StringIO(open(path, encoding="utf-8-sig").read()), delimiter=";")
    header = next(rows, [])
    if len(header) != 6: continue
    data, years = {}, set()
    for mun, dis, sec, ind, per, val in (r for r in rows if len(r) == 6):
        if ind not in FIELDS or not per.isdigit(): continue
        v = num(val)
        if v is None: continue
        code = (sec or ("" if dis else mun)).split(" ")[0]
        if not code: continue
        years.add(int(per))
        data.setdefault(code, {}).setdefault(int(per), {})[ind] = v
    if not data: continue
    y = max(years); y0 = min(years)
    pack = lambda d: [round(d[f], 1) if d.get(f) is not None else None for f in FIELDS]
    s = {c: pack(v[y]) for c, v in data.items() if len(c) == 10 and y in v}
    m = {c: pack(v[y]) for c, v in data.items() if len(c) == 5 and y in v}
    old = {c: v[y0].get("Población") for c, v in data.items() if len(c) == 5 and y0 in v and v[y0].get("Población")}
    provs = {c[:2] for c in list(m) + list(s)}
    if len(provs) != 1: print("tabla con varias provincias, se omite", tid); continue
    prov = provs.pop()
    json.dump({"y": y, "y0": y0, "c": FIELDS, "s": s, "m": m, "m0": old}, open(os.path.join(OUT, f"{prov}.json"), "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
    total += len(s); print(tid, prov, y0, y, len(s), len(m))
print("secciones:", total)
