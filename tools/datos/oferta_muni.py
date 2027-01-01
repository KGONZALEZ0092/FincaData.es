#!/usr/bin/env python3
"""Precio pedido medio de la vivienda en venta por municipio (€/m²), a partir de data/oferta/.

Sirve para la rentabilidad del alquiler donde el Ministerio no publica el valor tasado (municipios de
menos de 25.000 habitantes). Solo anuncios activos de vivienda en venta con superficie, y solo municipios
con suficientes anuncios. Cuentan los anuncios activos y los retirados en el último año
(su precio pedido sigue siendo una referencia del mercado de la zona). Se asigna el código INE por el nombre del municipio (el del mapa de precios).
Salida: data/oferta_muni.json
"""
import datetime as dt, json, os, re, statistics, sys, unicodedata

BASE = os.path.join(os.path.dirname(__file__), "..", "..", "data")
MIN_N = 8

def norm(s):
    s = unicodedata.normalize("NFD", s or "").encode("ascii", "ignore").decode().lower()
    m = re.match(r"^(.*), *(el|la|los|las|l'|els|les|o|a|os|as|s'|es|sa|ses)$", s.strip())
    if m:
        s = f"{m.group(2)} {m.group(1)}".replace("' ", "'")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()

def main():
    meta = json.load(open(os.path.join(BASE, "oferta", "meta.json"), encoding="utf-8"))
    geo = json.load(open(os.path.join(BASE, "precios_mapa.json"), encoding="utf-8"))
    codes = {}
    for f in geo["features"]:
        p = f["properties"]
        codes.setdefault(norm(p["n"]), []).append(p["c"])
    towns = meta["municipios"]
    since = (dt.date.fromisoformat(meta["fecha"]) - dt.timedelta(days=365)).isoformat()
    vals = {}
    for t in meta["teselas"]:
        d = json.load(open(os.path.join(BASE, "oferta", f"c_{t}.json"), encoding="utf-8"))
        c = d["c"]; ix = {k: c.index(k) for k in c}
        for r in d["r"]:
            if r[ix["op"]] != 0 or r[ix["k"]] != 0 or (r[ix["until"]] and r[ix["until"]] < since) or r[ix["t"]] is None:
                continue
            m2, price = r[ix["m2"]], r[ix["price"]]
            if not m2 or not price or m2 < 25 or m2 > 1500:
                continue
            pm2 = price / m2
            if 300 <= pm2 <= 25000:
                vals.setdefault(r[ix["t"]], []).append(pm2)
    out, amb, miss = {}, 0, 0
    for t, v in vals.items():
        if len(v) < MIN_N:
            continue
        cs = codes.get(norm(towns[t]), [])
        if len(cs) != 1:
            amb += len(cs) > 1; miss += not cs
            continue
        out[cs[0]] = {"n": towns[t], "pm2": round(statistics.median(v)), "num": len(v)}
    res = {"fuente": meta["fuente"], "fecha": meta["fecha"], "desde": since, "min_anuncios": MIN_N, "muni": out}
    with open(os.path.join(BASE, "oferta_muni.json"), "w", encoding="utf-8") as fh:
        json.dump(res, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(out)} municipios con precio pedido (sin código: {miss}, ambiguos: {amb})", file=sys.stderr)

if __name__ == "__main__":
    main()
