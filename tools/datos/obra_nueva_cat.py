#!/usr/bin/env python3
"""Obra nueva y VPO por municipio en Cataluña (Generalitat, datos abiertos, CC BY 4.0).
- Habitatges iniciats i acabats (anual, txkt-yjtq; año en curso parcial en j8h8-vxug)
- Habitatges amb protecció oficial iniciats i acabats (v8i4-fa4q)
Salida: data/obra_nueva_cat.json  {years:{...}, m:{ine:[nombre, lat, lng, {año:[iniciadas, acabadas]}, {año:[hpo_ini, hpo_acab]}]}}
"""
import json, urllib.request, urllib.parse
B = "https://analisi.transparenciacatalunya.cat/resource/"
def get(ds, where, select):
    q = urllib.parse.urlencode({"$select": select, "$where": where, "$limit": 50000})
    return json.load(urllib.request.urlopen(f"{B}{ds}.json?{q}", timeout=120))
n = lambda v: int(str(v).replace(".", "").replace(",", "")) if v not in (None, "") else 0  # vienen con punto de miles: "1.199"
m = {}
def base(r):
    k = r["codi_ine"].zfill(5)
    if k not in m: m[k] = [r["municipi"], round(float(r["latitud_municipi"]), 5), round(float(r["longitud_municipi"]), 5), {}, {}]
    return m[k]
tot = get("txkt-yjtq", "`any` >= '2019'", "codi_ine,municipi,latitud_municipi,longitud_municipi,`any`,iniciats_totals,acabats_totals")
for r in tot: base(r)[3][r["any"]] = [n(r.get("iniciats_totals")), n(r.get("acabats_totals"))]
cur = get("j8h8-vxug", "`any` >= '2026'", "codi_ine,municipi,latitud_municipi,longitud_municipi,`any`,iniciats_anuals,anuals_acabats")
for r in cur:
    if r["any"] in base(r)[3]: continue
    base(r)[3].setdefault(r["any"], [n(r.get("iniciats_anuals")), n(r.get("anuals_acabats"))])
hpo = get("v8i4-fa4q", "`any` >= '2019'", "codi_ine,municipi,latitud_municipi,longitud_municipi,`any`,iniciats_hpo,acabats_hpo")
for r in hpo: base(r)[4][r["any"]] = [n(r.get("iniciats_hpo")), n(r.get("acabats_hpo"))]
ys = sorted({y for v in m.values() for y in v[3]}); yh = sorted({y for v in m.values() for y in v[4]})
out = {"years": {"total": ys, "hpo": yh, "parcial": "2026" if cur else None}, "m": m}
json.dump(out, open("data/obra_nueva_cat.json", "w"), separators=(",", ":"), ensure_ascii=False)
print(len(m), ys, yh)
