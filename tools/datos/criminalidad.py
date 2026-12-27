"""Genera data/criminalidad.json a partir del Balance de Criminalidad del Ministerio del Interior
(municipios de más de 20.000 habitantes, enero-septiembre) y la población oficial del INE (tabla 29005).
Uso: python3 criminalidad.py mun.csv pob.json salida.json"""
import csv, json, re, sys
rows = list(csv.reader(open(sys.argv[1], encoding="utf-8-sig"), delimiter=";"))
pob = {}
for s in json.load(open(sys.argv[2])):
    md = {m["T3_Variable"]: m for m in s.get("MetaData") or []}
    if md.get("Sexo", {}).get("Codigo") != "0": continue
    c = md.get("Municipios", {}).get("Codigo")
    if c and s["Data"]: pob[c] = (s["Data"][0]["Valor"], s["Data"][0]["Anyo"])
num = lambda v: float(v.replace(".", "").replace(",", ".")) if v.strip() not in ("", "-", "..") else None
periods = sorted({r[2] for r in rows[1:] if r[2].startswith("enero")})
cur, prev = periods[-1], periods[0]
KEYS = {"III. TOTAL INFRACCIONES PENALES": "total", "I. CRIMINALIDAD CONVENCIONAL": "conv", "8. Hurtos": "hurtos",
        "7.1.-Robos con fuerza en domicilios": "domicilios", "6. Robos con violencia e intimidación": "violencia",
        "9. Sustracciones de vehículos": "vehiculos", "10. Tráfico de drogas": "drogas",
        "II. CIBERCRIMINALIDAD (infracciones penales cometidas en/por medio ciber)": "ciber",
        "3. Delitos graves y menos graves de lesiones y riña tumultuaria": "lesiones"}
out, nat, prov_rows, prov_code, last_prov = {}, {}, {}, {}, None
for g, t, p, v in rows[1:]:
    if t not in KEYS: continue
    m = re.match(r"^(\d{5}) (.+)$", g)
    k = KEYS[t]
    if g.strip().upper() in ("NACIONAL", "TOTAL NACIONAL"):
        if p == cur: nat[k] = num(v)
        continue
    if not m and not g.startswith("Provincia de ") and not g.startswith("Isla") and g == g.upper():
        # Comunidad autónoma: si es uniprovincial no tiene fila «Provincia de», se usa la de la comunidad
        prov_rows.setdefault(g, {})
        if p == cur: prov_rows[g][k] = num(v)
        elif p == prev and k == "total": prov_rows[g]["prev"] = num(v)
        last_prov = g
        continue
    if g.startswith("Provincia de "):
        prov_rows.setdefault(g, {})
        if p == cur: prov_rows[g][k] = num(v)
        elif p == prev and k == "total": prov_rows[g]["prev"] = num(v)
        last_prov = g
        continue
    if not m: continue
    code = m.group(1)
    prov_code.setdefault(last_prov, code[:2])
    d = out.setdefault(code, {"n": m.group(2)})
    if p == cur: d[k] = num(v)
    elif p == prev and k == "total": d["prev"] = num(v)
res = {}
for c, d in out.items():
    if c not in pob or not d.get("total"): continue
    hab = pob[c][0]
    e = {"n": d["n"], "hab": int(hab), "total": int(d["total"])}
    e["tasa"] = round(d["total"] / hab * 1000, 1)
    if d.get("prev"): e["var"] = round((d["total"] - d["prev"]) / d["prev"] * 100, 1)
    for k in ("hurtos", "domicilios", "violencia", "vehiculos", "drogas", "ciber", "lesiones"):
        if d.get(k) is not None: e[k] = int(d[k])
    res[c] = e
provs = {}
for g, d in prov_rows.items():
    c = prov_code.get(g)
    if c in provs and not g.startswith("Provincia de "): continue
    if not c or not d.get("total"): continue
    hab = sum(v[0] for k2, v in pob.items() if k2[:2] == c)
    e = {"n": re.sub(r"\s*\(.*\)", "", g.replace("Provincia de ", "")).title(), "hab": int(hab), "total": int(d["total"]), "tasa": round(d["total"] / hab * 1000, 1)}
    if d.get("prev"): e["var"] = round((d["total"] - d["prev"]) / d["prev"] * 100, 1)
    provs[c] = e
rates = sorted(v["tasa"] for v in res.values())
meta = {"periodo": cur, "fuente": "Ministerio del Interior, Balance de Criminalidad; población: INE (padrón)",
        "anyo_pob": max(p[1] for p in pob.values()), "mediana_tasa": rates[len(rates) // 2], "municipios": len(res)}
spain_pop = sum(v[0] for v in pob.values())
if nat.get("total"): meta["tasa_nacional"] = round(nat["total"] / spain_pop * 1000, 1)
json.dump({"meta": meta, "mun": res, "prov": provs}, open(sys.argv[3], "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(meta, len(res))
