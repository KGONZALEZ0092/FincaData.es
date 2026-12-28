#!/usr/bin/env python3
"""Oferta real de viviendas (Landerist, CC BY 4.0) para los comparables de la ficha.

Descarga cada día los anuncios publicados y retirados (últimos 90 días) de las webs de inmobiliarias
que recoge Landerist (https://landerist.com/downloads/es/), se queda solo con viviendas en venta o
alquiler con ubicación y datos razonables, y los guarda en teselas de 0,5° x 0,5°:

  data/oferta/meta.json            fuentes, fecha, campos y recuento
  data/oferta/c_<lat2>_<lng2>.json anuncios de la tesela (lat2 = floor(lat*2), lng2 = floor(lng*2))

No se guardan fotos, descripciones ni teléfonos: solo los datos para comparar y el enlace al anuncio
original de la inmobiliaria.

Uso: python3 tools/datos/oferta.py [--out data/oferta]
"""
import argparse, collections, datetime as dt, json, math, os, re, sys, unicodedata, urllib.request

INDEX = "https://landerist.com/downloads/es/"
UA = {"User-Agent": "FincaData-datos/1.0 (+https://github.com/KGONZALEZ0092/FincaData.es)"}
FIELDS = ["lat", "lng", "op", "price", "m2", "beds", "baths", "year", "host", "path", "since", "until", "approx", "sub", "p0", "t", "k"]
# Tipo de inmueble (k): las viviendas (0) son las únicas que se usan como comparables de valoración
KINDS = ["home", "land", "premise", "office", "industrial", "garage", "building", "storage"]
# Rangos válidos por tipo: superficie (m²), precio de venta, €/m² de venta, alquiler al mes, €/m² de alquiler
LIMITS = {
    "land": ((50, 5_000_000), (5_000, 50_000_000), (1, 6_000), (50, 100_000), (0.01, 60)),
    "premise": ((10, 20_000), (10_000, 30_000_000), (100, 20_000), (150, 150_000), (2, 200)),
    "office": ((10, 20_000), (15_000, 50_000_000), (300, 20_000), (150, 200_000), (3, 150)),
    "industrial": ((50, 200_000), (20_000, 60_000_000), (50, 5_000), (300, 300_000), (0.5, 40)),
    "garage": ((6, 2_000), (3_000, 3_000_000), (100, 15_000), (30, 10_000), (1, 60)),
    "building": ((80, 100_000), (60_000, 150_000_000), (150, 25_000), (500, 500_000), (2, 80)),
    "storage": ((1, 500), (1_000, 400_000), (100, 10_000), (15, 3_000), (1, 80)),
}
LAND_URL = re.compile(r"(^|[/_-])(terreno|terrenos|solar|solares|parcela|parcelas|finca|fincas|rustica|rustico|urbanizable|terreny|terrenys|land|plot|plots)([/_-]|$)")
SUBTYPES = ["", "apartment", "penthouse", "duplex", "studio", "house", "detached", "semidetached", "terraced", "rustic", "loft", "chalet", "villa"]


def get(url, timeout=180):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read()


def norm(s):
    s = unicodedata.normalize("NFD", str(s or "").lower())
    s = "".join(c for c in s if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def num(v):
    try:
        v = float(v)
        return v if math.isfinite(v) else None
    except (TypeError, ValueError):
        return None


HOME_URL = re.compile(r"(^|[/_-])(piso|pisos|casa|casas|chalet|chalets|atico|duplex|apartamento|apartamentos|vivienda|viviendas|estudio|adosado|pareado|unifamiliar|villa|flat|apartment|house|penthouse|townhouse|habitatge|pis|loft)([/_-]|$)")
NOT_HOME_URL = re.compile(r"(^|[/_-])(terreno|terrenos|solar|solares|parcela|finca-rustica|garaje|parking|plaza-de-garaje|trastero|local|locales|nave|naves|oficina|oficinas|edificio)([/_-]|$)")


def is_home(x):
    """Landerist clasifica mal muchos pisos (p. ej. como «land»): se recuperan por el enlace o los dormitorios."""
    if x.get("propertyType") not in ("land", "room", "building", None, ""):
        return False
    url = ((x.get("sources") or [{}])[0].get("sourceUrl") or "").lower()
    path = re.sub(r"^https?://[^/]+", "", url)
    if NOT_HOME_URL.search(path):
        return False
    beds = num(x.get("bedrooms"))
    return bool(HOME_URL.search(path)) or bool(beds and beds >= 1 and x.get("propertyType") != "room")


def valid(x):
    """Devuelve el registro limpio o None si el anuncio no sirve como comparable."""
    if x.get("operation") not in ("sell", "rent"):
        return None
    pt = x.get("propertyType")
    if pt == "home" or is_home(x):
        kind = "home"
    elif pt in LIMITS:
        kind = pt
        # Landerist etiqueta como «land» muchos anuncios que no lo son: terreno solo si el enlace lo dice
        url0 = ((x.get("sources") or [{}])[0].get("sourceUrl") or "").lower()
        if kind == "land" and not LAND_URL.search(re.sub(r"^https?://[^/]+", "", url0)):
            return None
    else:
        return None
    lat, lng = num(x.get("latitude")), num(x.get("longitude"))
    if lat is None or lng is None or not (27 <= lat <= 44.5 and -18.5 <= lng <= 4.6):
        return None
    rent = x["operation"] == "rent"
    price = num((x.get("price") or {}).get("amount"))
    m2 = num(x.get("propertySize"))
    if not price or not m2:
        return None
    pm2 = price / m2
    if kind == "home":
        if not (15 <= m2 <= 1500):
            return None
        if rent and not (150 <= price <= 25000 and 2 <= pm2 <= 80):
            return None
        if not rent and not (15000 <= price <= 30_000_000 and 250 <= pm2 <= 25000):
            return None
    else:
        (a0, a1), (sp0, sp1), (sm0, sm1), (rp0, rp1), (rm0, rm1) = LIMITS[kind]
        if not (a0 <= m2 <= a1):
            return None
        if rent and not (rp0 <= price <= rp1 and rm0 <= pm2 <= rm1):
            return None
        if not rent and not (sp0 <= price <= sp1 and sm0 <= pm2 <= sm1):
            return None
    src = (x.get("sources") or [{}])[0]
    url = src.get("sourceUrl") or ""
    if not url.startswith("http"):
        return None
    # Ubicación incoherente: el municipio del anuncio no aparece en su enlace ni en su texto,
    # pero el enlace nombra otra capital (p. ej. un piso de «malaga» situado en Madrid).
    lau = norm(x.get("lauName"))
    hay = norm(url) + " " + norm(x.get("description"))[:3000] + " " + norm(x.get("address"))
    if lau and lau not in hay and any(c in norm(url) for c in CAPITALES if c != lau):
        return None
    beds, baths, year = num(x.get("bedrooms")), num(x.get("bathrooms")), num(x.get("constructionYear"))
    since = (x.get("listingDate") or "")[:10]
    until = (x.get("unlistingDate") or "")[:10] if x.get("listingStatus") == "unpublished" else ""
    sub = x.get("propertySubtype") or ""
    accurate = bool(x.get("locationIsAccurate"))
    town = detect_town(lat, lng, url, f"{x.get('address') or ''} {x.get('description') or ''}")
    # El enlace nombra otro municipio lejano (p. ej. «illesbalears-islademallorca-inca» situado en Badalona)
    if far_town_in_url(lat, lng, url):
        return None
    if town is not None and not accurate:
        tl, tg = TOWNS[town][0], TOWNS[town][1]
        # Solo si el punto está claramente en otra población (su capital más cercana es otra): en las
        # ciudades grandes la ubicación aproximada dentro del propio municipio es mejor que su centro
        if km(lat, lng, tl, tg) > 1.5 and nearest_town(lat, lng) != town:
            lat, lng = tl, tg
    return {
        "lat": round(lat, 5), "lng": round(lng, 5), "op": 1 if rent else 0, "price": round(price), "m2": round(m2),
        "beds": int(beds) if beds and 0 < beds < 30 else None, "baths": int(baths) if baths and 0 < baths < 20 else None,
        "year": int(year) if year and 1700 <= year <= dt.date.today().year + 3 else None,
        "url": url, "since": since or None, "until": until or None,
        "approx": 0 if accurate else 1, "sub": SUBTYPES.index(sub) if sub in SUBTYPES else 0, "t": town, "k": KINDS.index(kind),
    }


# ---------------------------------------------------------------- municipio del anuncio
# Muchos anuncios no traen la ubicación exacta (locationIsAccurate = false): Landerist les pone la de la
# oficina de la inmobiliaria o la del centro del pueblo. Para no mezclar municipios (p. ej. pisos de Mataró
# situados en El Masnou) se busca el municipio en el enlace y en el texto del anuncio, entre los municipios
# a menos de 30 km, y los anuncios aproximados se colocan en el centro de ese municipio.
ARTICLES = ("el ", "la ", "las ", "los ", "l ", "es ", "sa ", "ses ", "a ", "o ", "os ", "as ")
TOWNS, TOWN_GRID = [], collections.defaultdict(list)
TOWN_NAMES = collections.defaultdict(list)  # nombre normalizado -> índices (para buscar en el enlace en toda España)
# Palabras habituales en los enlaces que coinciden con nombres de pueblos y no indican ubicación
URL_STOP = set("venta alquiler comprar piso pisos casa casas chalet vivienda viviendas inmueble inmuebles obra nueva "
               "atico duplex estudio local garaje terreno parcela playa centro norte sur este oeste mar sierra monte "
               "puerto villa nueva nuevo vista vistas jardin piscina residencial barrio ciudad pueblo".split())


def load_towns(path):
    try:
        data = json.load(open(path, encoding="utf-8"))
    except Exception as e:  # noqa: BLE001
        print(f"  (sin municipios: {e})", file=sys.stderr)
        return
    for lat, lng, name in data:
        n = norm(name)
        alts = {n}
        for a in ARTICLES:
            if n.startswith(a) and len(n) - len(a) >= 5:
                alts.add(n[len(a):])
        alts = {x for x in alts if len(x) >= 4}
        if not alts:
            continue
        i = len(TOWNS)
        for x in alts:
            if x not in URL_STOP:
                TOWN_NAMES[x].append(i)
        TOWNS.append((lat, lng, name, [re.compile(r"(?<![a-z0-9])" + re.escape(x).replace(r"\ ", r"[ -]") + r"(?![a-z0-9])") for x in sorted(alts, key=len, reverse=True)], sorted(alts, key=len)[0]))
        TOWN_GRID[(round(lat * 4), round(lng * 4))].append(i)


def km(a, b, c, d):
    return math.hypot((a - c) * 111.2, (b - d) * 111.2 * math.cos(math.radians(a)))


def far_town_in_url(lat, lng, url):
    """True si el enlace nombra un municipio a más de 30 km y ninguno cercano (coordenadas de otro sitio)."""
    toks = norm(re.sub(r"^https?://[^/]+", "", url)).split()
    far = near = False
    for n in (4, 3, 2, 1):
        for i in range(len(toks) - n + 1):
            g = " ".join(toks[i:i + n])
            for t in TOWN_NAMES.get(g, ()):
                if km(lat, lng, TOWNS[t][0], TOWNS[t][1]) <= 30:
                    near = True
                else:
                    far = True
    return far and not near


def nearest_town(lat, lng):
    best, bd = None, 1e9
    for di in range(-1, 2):
        for dj in range(-1, 2):
            for i in TOWN_GRID.get((round(lat * 4) + di, round(lng * 4) + dj), []):
                d = km(lat, lng, TOWNS[i][0], TOWNS[i][1])
                if d < bd:
                    best, bd = i, d
    return best


def detect_town(lat, lng, url, text):
    """Índice del municipio que nombra el anuncio (o None)."""
    if not TOWNS:
        return None
    cand = []
    for di in range(-2, 3):
        for dj in range(-2, 3):
            for i in TOWN_GRID.get((round(lat * 4) + di, round(lng * 4) + dj), []):
                if km(lat, lng, TOWNS[i][0], TOWNS[i][1]) <= 30:
                    cand.append(i)
    u = " " + norm(re.sub(r"^https?://[^/]+", "", url)) + " "
    t = " " + norm(text)[:1500] + " "
    best, bscore = None, 0
    for i in cand:
        if TOWNS[i][4] not in u and TOWNS[i][4] not in t:  # filtro rápido antes de las expresiones regulares
            continue
        pats = TOWNS[i][3]
        n_url = sum(len(p.findall(u)) for p in pats)
        n_txt = sum(len(p.findall(t)) for p in pats)
        n_en = sum(len(re.findall(r"(?:\ben|\bde|\bdel)\s+" + p.pattern, t)) for p in pats)
        score = n_url * 3 + n_txt + n_en * 2
        if score > bscore or (score == bscore and score and best is not None and km(lat, lng, TOWNS[i][0], TOWNS[i][1]) < km(lat, lng, TOWNS[best][0], TOWNS[best][1])):
            best, bscore = i, score
    return best


CAPITALES = [norm(c) for c in (
    "madrid barcelona valencia sevilla malaga zaragoza murcia palma bilbao alicante cordoba valladolid vigo gijon "
    "granada vitoria coruna elche oviedo badajoz cartagena terrassa jerez sabadell mostoles alcala pamplona almeria "
    "fuenlabrada leganes donostia santander castellon burgos albacete getafe alcorcon logrono salamanca huelva marbella "
    "lleida tarragona leon cadiz jaen ourense girona lugo caceres melilla ceuta guadalajara toledo pontevedra palencia "
    "ciudad real zamora avila cuenca huesca segovia soria teruel"
).split()]


def previous_prices(out):
    """Lee las teselas de la descarga anterior: (web, ruta) -> precio más alto visto (precio o p0)."""
    res = {}
    try:
        meta = json.load(open(os.path.join(out, "meta.json"), encoding="utf-8"))
        hosts = meta.get("hosts", [])
        for f in os.listdir(out):
            if not (f.startswith("c_") and f.endswith(".json")):
                continue
            d = json.load(open(os.path.join(out, f), encoding="utf-8"))
            cols = d.get("c", [])
            for row in d.get("r", []):
                r = dict(zip(cols, row))
                if r.get("host") is None or r["host"] >= len(hosts):
                    continue
                k = (hosts[r["host"]].replace("www.", ""), r.get("path"))
                hi = max(x for x in (r.get("price"), r.get("p0")) if x)
                res[k] = max(res.get(k, 0), hi)
    except Exception as e:  # noqa: BLE001  primera ejecución o formato antiguo
        print(f"  (sin precios anteriores: {e})", file=sys.stderr)
    return res


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/oferta")
    ap.add_argument("--towns", default="data/centros_municipio.json")
    a = ap.parse_args()
    load_towns(a.towns)
    page = get(INDEX).decode("utf-8", "ignore")
    files = sorted(set(re.findall(r'https://landerist-downloads\.s3\.amazonaws\.com/ES/Hosts/es-listings-(?:published|unpublished)-[^"]+\.json', page)))
    if len(files) < 10:
        sys.exit(f"Índice de Landerist inesperado: {len(files)} archivos")
    hosts, recs, seen, stats = [], [], set(), collections.Counter()
    for f in files:
        host = re.search(r"-(?:published|unpublished)-(.+)\.json$", f).group(1)
        try:
            data = json.loads(get(f))
        except Exception as e:  # una inmobiliaria caída no detiene el resto
            print(f"  ! {host}: {e}", file=sys.stderr)
            stats["error"] += 1
            continue
        n0 = len(recs)
        for x in data.get("listings", []):
            r = valid(x)
            stats["total"] += 1
            if not r:
                continue
            key = (round(r["lat"], 4), round(r["lng"], 4), r["op"], r["price"], r["m2"])
            if key in seen:
                stats["duplicado"] += 1
                continue
            seen.add(key)
            if host not in hosts:
                hosts.append(host)
            r["host"] = hosts.index(host)
            base = re.match(r"https?://[^/]+", r["url"]).group(0)
            r["path"] = r.pop("url")[len(base):] if base.replace("www.", "").endswith(host.replace("www.", "")) else r.pop("url")
            recs.append(r)
        print(f"  {host}: {len(recs) - n0} anuncios válidos", file=sys.stderr)
    # Muchas viviendas con las mismas coordenadas exactas: ubicación de centro de calle o municipio
    clus = collections.Counter((r["lat"], r["lng"]) for r in recs)
    for r in recs:
        if clus[(r["lat"], r["lng"])] >= 6:
            r["approx"] = 1
    # Bajadas de precio: el precio más alto con el que se vio el anuncio en descargas anteriores
    prev = previous_prices(a.out)
    drops = 0
    for r in recs:
        hi = prev.get((hosts[r["host"]].replace("www.", ""), r["path"]))
        r["p0"] = hi if hi and hi > r["price"] * 1.005 else None
        drops += 1 if r["p0"] else 0
    print(f"  bajadas de precio detectadas: {drops}", file=sys.stderr)
    # Solo los municipios que aparecen, con índices compactos
    used = sorted({r["t"] for r in recs if r.get("t") is not None})
    remap = {t: i for i, t in enumerate(used)}
    for r in recs:
        r["t"] = remap.get(r.get("t"))
    town_names = [TOWNS[t][2] for t in used]
    cells = collections.defaultdict(list)
    for r in recs:
        cells[(math.floor(r["lat"] * 2), math.floor(r["lng"] * 2))].append([r[k] for k in FIELDS])
    os.makedirs(a.out, exist_ok=True)
    for old in os.listdir(a.out):
        if old.startswith("c_") and old.endswith(".json"):
            os.remove(os.path.join(a.out, old))
    for (la, lo), rows in cells.items():
        rows.sort(key=lambda r: (r[0], r[1]))
        with open(os.path.join(a.out, f"c_{la}_{lo}.json"), "w", encoding="utf-8") as fh:
            json.dump({"c": FIELDS, "r": rows}, fh, ensure_ascii=False, separators=(",", ":"))
    meta = {
        "fuente": "Landerist (landerist.com), anuncios de webs de inmobiliarias. Licencia CC BY 4.0.",
        "fecha": dt.date.today().isoformat(), "campos": FIELDS, "subtipos": SUBTYPES, "tipos": KINDS,
        "hosts": hosts, "municipios": town_names, "teselas": sorted(f"{la}_{lo}" for la, lo in cells),
        "anuncios": len(recs), "venta": sum(1 for r in recs if r["op"] == 0), "alquiler": sum(1 for r in recs if r["op"] == 1),
        "por_tipo": {k: sum(1 for r in recs if r["k"] == i) for i, k in enumerate(KINDS)},
        "retirados": sum(1 for r in recs if r["until"]), "revisados": stats["total"], "duplicados": stats["duplicado"],
    }
    with open(os.path.join(a.out, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, indent=1)
    print(json.dumps({k: v for k, v in meta.items() if k not in ("teselas", "campos", "subtipos", "tipos", "municipios", "hosts")}, ensure_ascii=False), file=sys.stderr)
    if len(recs) < 1000:
        sys.exit("Demasiados pocos anuncios válidos: no se publican")


if __name__ == "__main__":
    main()
