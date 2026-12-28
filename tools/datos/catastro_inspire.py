#!/usr/bin/env python3
"""Parcelas y edificios del Catastro por municipio (descarga oficial INSPIRE, gratuita).

Descarga de la Dirección General del Catastro los archivos INSPIRE de parcelas (CP) y edificios (BU)
de los municipios indicados y los guarda en teselas de 0,01° en data/catastro/. La web los usa para
abrir la ficha al instante (referencia, contorno y datos del edificio) sin esperar al Catastro.

Uso:
  python3 tools/datos/catastro_inspire.py --out data/catastro
  python3 tools/datos/catastro_inspire.py --gml-cp cp.xml --gml-bu bu.xml --out /tmp/prueba   (prueba local)

La lista de municipios está en tools/datos/catastro_municipios.txt (provincia;nombre).
"""
import argparse, io, json, math, os, re, sys, time, unicodedata, urllib.request, zipfile
import xml.etree.ElementTree as ET
from collections import defaultdict

BASE = "https://www.catastro.hacienda.gob.es/INSPIRE"
UA = "Mozilla/5.0 (compatible; FincaData/1.0; +https://fincadata.es)"
TILE = 100  # 0,01°


def norm(s):
    s = unicodedata.normalize("NFD", s).encode("ascii", "ignore").decode().upper()
    return re.sub(r"[^A-Z ]+", " ", s).split()


def get(url, tries=4):
    last = None
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers={"User-Agent": UA})
            with urllib.request.urlopen(req, timeout=180) as r:
                return r.read()
        except Exception as e:  # noqa: BLE001
            last = e
            time.sleep(5 * (i + 1))
    raise last


# ---------------------------------------------------------------- proyección UTM (ETRS89) → grados
def utm2ll(x, y, zone):
    a, f = 6378137.0, 1 / 298.257222101
    e2 = f * (2 - f); ep2 = e2 / (1 - e2); k0 = 0.9996
    x -= 500000.0
    m = y / k0
    mu = m / (a * (1 - e2 / 4 - 3 * e2 ** 2 / 64 - 5 * e2 ** 3 / 256))
    e1 = (1 - math.sqrt(1 - e2)) / (1 + math.sqrt(1 - e2))
    p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * math.sin(4 * mu) \
        + (151 * e1 ** 3 / 96) * math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * math.sin(8 * mu)
    n1 = a / math.sqrt(1 - e2 * math.sin(p1) ** 2)
    t1 = math.tan(p1) ** 2; c1 = ep2 * math.cos(p1) ** 2
    r1 = a * (1 - e2) / (1 - e2 * math.sin(p1) ** 2) ** 1.5
    d = x / (n1 * k0)
    lat = p1 - (n1 * math.tan(p1) / r1) * (d ** 2 / 2 - (5 + 3 * t1 + 10 * c1 - 4 * c1 ** 2 - 9 * ep2) * d ** 4 / 24
                                         + (61 + 90 * t1 + 298 * c1 + 45 * t1 ** 2 - 252 * ep2 - 3 * c1 ** 2) * d ** 6 / 720)
    lng = (d - (1 + 2 * t1 + c1) * d ** 3 / 6 + (5 - 2 * c1 + 28 * t1 - 3 * c1 ** 2 + 8 * ep2 + 24 * t1 ** 2) * d ** 5 / 120) / math.cos(p1)
    return math.degrees(lat), (zone - 1) * 6 - 180 + 3 + math.degrees(lng)


def local(tag):
    return tag.rsplit("}", 1)[-1]


def converter(srs):
    m = re.search(r"(\d{4,5})\s*$", srs or "")
    code = int(m.group(1)) if m else 4326
    if 25828 <= code <= 25831:
        z = code - 25800
        return lambda a, b: utm2ll(a, b, z)
    if code in (4258, 4326):
        return lambda a, b: (a, b)  # latitud, longitud
    raise ValueError(f"Sistema de coordenadas no previsto: {srs}")


def rings_of(el):
    """Anillos exteriores (lat, lng) de una geometría GML."""
    out = []
    for g in el.iter():
        if local(g.tag) not in ("MultiSurface", "Surface", "Polygon"):
            continue
        conv = converter(g.get("srsName"))
        for ext in g.iter():
            if local(ext.tag) != "exterior":
                continue
            for pl in ext.iter():
                if local(pl.tag) == "posList" and pl.text:
                    v = [float(t) for t in pl.text.split()]
                    pts = [conv(v[i], v[i + 1]) for i in range(0, len(v) - 1, 2)]
                    if len(pts) >= 3:
                        out.append(pts)
        break
    return out


def pack(ring):
    """Anillo en enteros (1e-6 grados) con diferencias: [lat0, lng0, dlat, dlng, ...]."""
    out, pl, pg = [], None, None
    for la, lo in ring:
        a, b = round(la * 1e6), round(lo * 1e6)
        if pl is None:
            out += [a, b]
        else:
            if a == pl and b == pg:
                continue
            out += [a - pl, b - pg]
        pl, pg = a, b
    return out


def centroid(ring):
    return sum(p[0] for p in ring) / len(ring), sum(p[1] for p in ring) / len(ring)


def text_of(el, name):
    for x in el.iter():
        if local(x.tag) == name:
            return (x.text or "").strip()
    return ""


def parse_cp(data):
    out = []
    for _, el in ET.iterparse(io.BytesIO(data), events=("end",)):
        if local(el.tag) != "CadastralParcel":
            continue
        rc = text_of(el, "nationalCadastralReference") or text_of(el, "localId")
        rings = rings_of(el)
        if rc and rings:
            try:
                area = round(float(text_of(el, "areaValue")))
            except ValueError:
                area = None
            out.append((rc[:14].upper(), area, rings))
        el.clear()
    return out


def parse_bu(data):
    out = []
    for _, el in ET.iterparse(io.BytesIO(data), events=("end",)):
        if local(el.tag) != "Building":
            continue
        rc = text_of(el, "localId")
        rings = rings_of(el)
        if rc and rings:
            def ival(n):
                try:
                    return int(text_of(el, n))
                except ValueError:
                    return None
            area = None
            for x in el.iter():
                if local(x.tag) == "officialArea":
                    v = text_of(x, "value")
                    try:
                        area = round(float(v))
                    except ValueError:
                        pass
                    break
            year = text_of(el, "beginning")[:4]
            out.append({"rc": rc[:14].upper(), "use": text_of(el, "currentUse"), "year": int(year) if year.isdigit() else None,
                        "dw": ival("numberOfDwellings"), "un": ival("numberOfBuildingUnits"), "area": area,
                        "cond": text_of(el, "conditionOfConstruction"), "rings": rings})
        el.clear()
    return out


def parse_parts(data):
    """Plantas sobre y bajo rasante por referencia (BuildingPart)."""
    fl = {}
    for _, el in ET.iterparse(io.BytesIO(data), events=("end",)):
        if local(el.tag) != "BuildingPart":
            continue
        lid = text_of(el, "localId")
        rc = lid[:14].upper()
        try:
            up = int(text_of(el, "numberOfFloorsAboveGround"))
        except ValueError:
            up = None
        try:
            dn = int(text_of(el, "numberOfFloorsBelowGround"))
        except ValueError:
            dn = None
        a, b = fl.get(rc, (None, None))
        if up is not None:
            a = max(a or 0, up)
        if dn is not None:
            b = max(b or 0, dn)
        fl[rc] = (a, b)
        el.clear()
    return fl


USES = {"1_residential": 1, "2_agriculture": 2, "3_industrial": 3, "4_1_office": 4, "4_2_retail": 5, "4_3_publicServices": 6}
CONDS = {"functional": 1, "declined": 2, "ruin": 3}


def feed_links(kind, prov):
    """{nombre normalizado: (código, url del zip)} del índice ATOM provincial."""
    url = f"{BASE}/{kind}/{prov}/ES.SDGC.{'CP' if kind == 'CadastralParcels' else 'BU'}.atom_{prov}.xml"
    xml = get(url).decode("utf-8", "replace")
    out = {}
    for m in re.finditer(r"<entry>(.*?)</entry>", xml, re.S):
        e = m.group(1)
        t = re.search(r"<title>([^<]*)</title>", e)
        z = re.search(r'href="([^"]+\.zip)"', e)
        if not (t and z):
            continue
        tm = re.match(r"\s*(\d{5})\s*-\s*(.+?)\s*$", t.group(1))
        if not tm:
            continue
        out[" ".join(norm(tm.group(2)))] = (tm.group(1), z.group(1).replace("&amp;", "&"))
    if not out:
        raise RuntimeError(f"Índice vacío: {url}")
    return out


def find_muni(links, name):
    want = norm(name)
    for k, v in links.items():
        words = k.split()
        if all(w in words for w in want):
            return k, v
    return None, None


def unzip_gml(data, pick):
    z = zipfile.ZipFile(io.BytesIO(data))
    names = [n for n in z.namelist() if n.lower().endswith(".gml")]
    for n in names:
        if pick(n.lower()):
            return z.read(n)
    return None


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default="data/catastro")
    ap.add_argument("--list", default=os.path.join(os.path.dirname(__file__), "catastro_municipios.txt"))
    ap.add_argument("--gml-cp"); ap.add_argument("--gml-bu"); ap.add_argument("--gml-parts")
    a = ap.parse_args()

    parcels, buildings, floors, munis = [], [], {}, []
    if a.gml_cp or a.gml_bu:
        if a.gml_cp:
            parcels += parse_cp(open(a.gml_cp, "rb").read())
        if a.gml_bu:
            buildings += parse_bu(open(a.gml_bu, "rb").read())
        if a.gml_parts:
            floors.update(parse_parts(open(a.gml_parts, "rb").read()))
        munis.append({"nombre": "prueba"})
    else:
        wanted = defaultdict(list)
        for line in open(a.list, encoding="utf-8"):
            line = line.split("#", 1)[0].strip()
            if ";" in line:
                prov, name = [x.strip() for x in line.split(";", 1)]
                wanted[prov.zfill(2)].append(name)
        for prov, names in wanted.items():
            cp_links = feed_links("CadastralParcels", prov)
            bu_links = feed_links("Buildings", prov)
            for name in names:
                k, cp = find_muni(cp_links, name)
                _, bu = find_muni(bu_links, name)
                if not cp:
                    print(f"  ! {name}: no aparece en el índice del Catastro", file=sys.stderr)
                    continue
                print(f"{name}: {k} ({cp[0]})", flush=True)
                n0, b0 = len(parcels), len(buildings)
                gml = unzip_gml(get(cp[1]), lambda n: "cadastralparcel" in n)
                if gml:
                    parcels += parse_cp(gml)
                if bu:
                    zdata = get(bu[1])
                    g1 = unzip_gml(zdata, lambda n: n.endswith(".building.gml"))
                    g2 = unzip_gml(zdata, lambda n: n.endswith(".buildingpart.gml"))
                    if g1:
                        buildings += parse_bu(g1)
                    if g2:
                        floors.update(parse_parts(g2))
                print(f"   {len(parcels) - n0} parcelas, {len(buildings) - b0} edificios", flush=True)
                munis.append({"nombre": name, "catastro": cp[0]})

    tiles = defaultdict(lambda: {"p": [], "b": []})
    key = lambda la, lo: f"{math.floor(la * TILE)}_{math.floor(lo * TILE)}"
    for rc, area, rings in parcels:
        big = max(rings, key=len)
        c = centroid(big)
        tiles[key(*c)]["p"].append([rc, area, [pack(r) for r in rings]])
    for b in buildings:
        big = max(b["rings"], key=len)
        c = centroid(big)
        up, dn = floors.get(b["rc"], (None, None))
        tiles[key(*c)]["b"].append([b["rc"], USES.get(b["use"], 0), b["year"], b["dw"], b["un"], b["area"], CONDS.get(b["cond"], 0), up, dn, [pack(r) for r in b["rings"]]])

    os.makedirs(a.out, exist_ok=True)
    for f in os.listdir(a.out):
        if f.startswith("t_") and f.endswith(".json"):
            os.remove(os.path.join(a.out, f))
    for k, t in tiles.items():
        with open(os.path.join(a.out, f"t_{k}.json"), "w", encoding="utf-8") as fh:
            json.dump(t, fh, separators=(",", ":"))
    meta = {"fecha": time.strftime("%Y-%m-%d"), "fuente": "Dirección General del Catastro (INSPIRE)", "tesela": 1 / TILE,
            "municipios": munis, "parcelas": len(parcels), "edificios": len(buildings), "teselas": sorted(tiles)}
    with open(os.path.join(a.out, "meta.json"), "w", encoding="utf-8") as fh:
        json.dump(meta, fh, ensure_ascii=False, separators=(",", ":"))
    print(f"{len(parcels)} parcelas, {len(buildings)} edificios en {len(tiles)} teselas")


if __name__ == "__main__":
    main()
