#!/usr/bin/env python3
"""Población oficial por municipio y año (INE, Cifras oficiales del Padrón: tablas 2854–2909, una por provincia).
Salida: data/poblacion_mun.json  {y:[años], m:{ine5:[pob por año, mismo orden]}}"""
import json, urllib.request, time
out, years = {}, None
for prov in range(1, 57):  # tablas 2854–2909 (en orden alfabético de provincia)
    t = 2853 + prov
    for intento in range(3):
        try:
            d = json.load(urllib.request.urlopen(f"https://servicios.ine.es/wstempus/js/ES/DATOS_TABLA/{t}?nult=11&tip=AM", timeout=180)); break
        except Exception as e:
            print("reintento", t, e); time.sleep(5)
    else: continue
    for s in d:
        md = {m.get("T3_Variable"): m for m in s.get("MetaData", [])}
        mun = md.get("Municipios"); sexo = md.get("Sexo")
        if not mun or not sexo or sexo.get("Codigo") != "0" or not str(mun.get("Codigo", "")).isdigit() or len(mun["Codigo"]) != 5: continue
        vals = {x["Anyo"]: x["Valor"] for x in s["Data"] if x.get("Valor") is not None}
        ys = sorted(vals)
        years = years or ys
        out[mun["Codigo"]] = [int(vals[y]) if y in vals else None for y in years]
    print(prov, len(out))
json.dump({"y": years, "m": out}, open("data/poblacion_mun.json", "w"), separators=(",", ":"))
