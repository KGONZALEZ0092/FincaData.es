#!/usr/bin/env python3
"""Descarga en bruto las fuentes abiertas de precio de cierre y número de compraventas.

Se ejecuta en GitHub Actions (tarea «Precios de cierre»), porque varios portales
rechazan las descargas desde otros entornos. Guarda cada archivo en la carpeta
de salida y un manifest.json con lo que se ha conseguido, para procesarlo después.

Fuentes (todas de datos abiertos):
- Ministerio de Vivienda: transacciones inmobiliarias de vivienda (datos.gob.es, CC BY 4.0)
- Comunidad de Madrid: transacciones inmobiliarias de viviendas (datos.gob.es, CC BY 4.0)
- Colegio de Registradores: compraventas de vivienda por provincia (ODbL)
- Ayuntamiento de Barcelona: compraventas ante notario por uso y superficie (CC BY 4.0)

Uso: python3 cierre_descarga.py <carpeta_salida>
"""
import json, os, re, sys, time, urllib.parse, urllib.request

OUT = sys.argv[1] if len(sys.argv) > 1 else "cierre_raw"
os.makedirs(OUT, exist_ok=True)
UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 FincaData-datos-abiertos"
EXT = (".csv", ".xlsx", ".xls", ".json", ".zip", ".px")
manifest = []


def get(url, timeout=120):
    for i in range(3):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA, "Accept": "*/*"})
            with urllib.request.urlopen(req, timeout=timeout) as r:
                return r.status, r.read(), r.headers.get("Content-Type", "")
        except urllib.error.HTTPError as e:
            if e.code in (403, 404):
                return e.code, b"", ""
            err = e
        except Exception as e:  # noqa: BLE001
            err = e
        time.sleep(5 * (i + 1))
    return f"error: {err}", b"", ""


def save(source, title, url, limit_mb=60):
    name = re.sub(r"[^A-Za-z0-9._-]+", "_", f"{source}__{os.path.basename(urllib.parse.urlparse(url).path) or 'archivo'}")[:150]
    st, body, ctype = get(url)
    rec = {"source": source, "title": title, "url": url, "status": st, "bytes": len(body), "type": ctype, "file": None, "head": None}
    if st == 200 and body and len(body) < limit_mb * 1e6 and not body[:200].lstrip().lower().startswith(b"<html"):
        open(os.path.join(OUT, name), "wb").write(body)
        rec["file"] = name
        if name.lower().endswith((".csv", ".json", ".px")):
            rec["head"] = body[:600].decode("utf-8", "replace")
    manifest.append(rec)
    print(source, st, len(body), url[:110], flush=True)


def datosgob(source, dataset_id):
    url = f"https://datos.gob.es/apidata/catalog/distribution/dataset/{dataset_id}.json?_pageSize=100"
    st, body, _ = get(url)
    manifest.append({"source": source, "title": "catálogo", "url": url, "status": st, "bytes": len(body)})
    if st != 200:
        return
    try:
        items = json.loads(body)["result"]["items"]
    except Exception:  # noqa: BLE001
        return
    for it in items:
        u = it.get("accessURL")
        u = u if isinstance(u, str) else (u or {}).get("_about") if isinstance(u, dict) else None
        if not u:
            continue
        t = it.get("title")
        t = t if isinstance(t, str) else (t[0].get("_value") if isinstance(t, list) and t and isinstance(t[0], dict) else str(t))
        if u.lower().split("?")[0].endswith(EXT) or "download" in u.lower():
            save(source, t, u)
        else:
            manifest.append({"source": source, "title": t, "url": u, "status": "enlace (no descargado)"})


def ckan(source, bases, query=None, ids=None, keep=None):
    for base in bases:
        pkgs = []
        if ids:
            for i in ids:
                st, body, _ = get(f"{base}/api/3/action/package_show?id={i}")
                if st == 200:
                    pkgs.append(json.loads(body)["result"])
        if query:
            st, body, _ = get(f"{base}/api/3/action/package_search?q={urllib.parse.quote(query)}&rows=50")
            manifest.append({"source": source, "title": f"búsqueda {query}", "url": base, "status": st, "bytes": len(body)})
            if st == 200:
                pkgs += json.loads(body)["result"]["results"]
        if not pkgs:
            continue
        for p in pkgs:
            if keep and not keep(p):
                continue
            manifest.append({"source": source, "title": p.get("title"), "url": f"{base}/dataset/{p.get('name')}", "status": "dataset", "license": p.get("license_id"), "notes": (p.get("notes") or "")[:400]})
            for r in p.get("resources", []):
                u = r.get("url") or ""
                if u.lower().split("?")[0].endswith(EXT) or (r.get("format") or "").lower() in ("csv", "xlsx", "xls", "json"):
                    save(source, f"{p.get('title')} · {r.get('name')}", u)
        return


# 1. Ministerio de Vivienda y Comunidad de Madrid (datos.gob.es)
datosgob("mivau", "e05233601-transacciones-inmobiliarias-de-vivienda")
datosgob("madrid_cm", "a13002908-transacciones-inmobiliarias-de-viviendas")

# 2. Colegio de Registradores (CKAN)
ckan("registradores", ["https://opendata.registradores.org/dataset", "https://opendata.registradores.org"],
     query="compraventas vivienda",
     keep=lambda p: re.search(r"compraventa|precio", (p.get("title") or "") + (p.get("name") or ""), re.I))

# 3. Ayuntamiento de Barcelona (CKAN): compraventas ante notario, solo los dos últimos años y el histórico reciente
ckan("barcelona", ["https://opendata-ajuntament.barcelona.cat/data"],
     ids=["notaris_compravendes_trans_tip_us", "notaris_compravendes_trans_tip_us_sup"],
     keep=None)
# Contornos de los barrios de Barcelona (para saber en qué barrio cae cada punto)
ckan("barcelona_barris", ["https://opendata-ajuntament.barcelona.cat/data"], ids=["20170706-districtes-barris"])
# Ficheros de barrios: solo el de barrios
manifest[:] = [m for m in manifest if not (m.get("source") == "barcelona_barris" and m.get("file") and "Barris" not in m["file"])]

# Contornos de los barrios de Barcelona desde OpenStreetMap (ODbL): el portal municipal rechaza la descarga automática
q = '[out:json][timeout:120];area["name"="Barcelona"]["admin_level"="8"]->.a;rel(area.a)["boundary"="administrative"]["admin_level"="10"];out geom;'
for srv in ("https://overpass-api.de/api/interpreter", "https://overpass.private.coffee/api/interpreter", "https://overpass.kumi.systems/api/interpreter"):
    try:
        req = urllib.request.Request(srv, data=urllib.parse.urlencode({"data": q}).encode(), headers={"User-Agent": "FincaData/1.0 (+https://fincadata.es)", "Accept": "application/json"})
        body = urllib.request.urlopen(req, timeout=180).read()
        json.loads(body)
        open(os.path.join(OUT, "osm_barris_bcn.json"), "wb").write(body)
        manifest.append({"source": "osm", "title": "Barrios de Barcelona (OpenStreetMap)", "url": srv, "status": 200, "bytes": len(body), "file": "osm_barris_bcn.json"})
        print("osm", len(body), flush=True)
        break
    except Exception as e:  # noqa: BLE001
        manifest.append({"source": "osm", "url": srv, "status": f"error: {e}"})

json.dump(manifest, open(os.path.join(OUT, "manifest.json"), "w"), ensure_ascii=False, indent=1)
ok = sum(1 for m in manifest if m.get("file"))
print(f"\n{ok} archivos descargados", flush=True)
