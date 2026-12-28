#!/usr/bin/env python3
"""Centro de cada municipio: punto de su capital en el Nomenclátor Geográfico Básico del IGN (CC BY 4.0).
Salida: data/centros_municipio.json -> [[lat, lng, "Nombre"], ...]"""
import json, re, sys, time, urllib.parse, urllib.request
URL = "https://www.ign.es/wfs-inspire/ngbe"
F = ('<fes:Filter xmlns:fes="http://www.opengis.net/fes/2.0" xmlns:gn="http://inspire.ec.europa.eu/schemas/gn/4.0" '
     'xmlns:gmd="http://www.isotc211.org/2005/gmd"><fes:PropertyIsEqualTo><fes:ValueReference>gn:localType/gmd:LocalisedCharacterString'
     '</fes:ValueReference><fes:Literal>Capital de municipio</fes:Literal></fes:PropertyIsEqualTo></fes:Filter>')
out, seen, start, PAGE = [], set(), 0, 1000
while True:
    q = urllib.parse.urlencode({"service": "WFS", "version": "2.0.0", "request": "GetFeature", "typenames": "gn:NamedPlace",
                                "count": PAGE, "startIndex": start, "FILTER": F})
    for i in range(4):
        try:
            s = urllib.request.urlopen(urllib.request.Request(f"{URL}?{q}", headers={"User-Agent": "Mozilla/5.0 (FincaData datos abiertos)"}), timeout=180).read().decode("utf-8"); break
        except Exception as e:
            print("reintento", start, e, file=sys.stderr); time.sleep(5 * (i + 1))
    else:
        sys.exit("IGN no responde")
    members = s.split("<wfs:member>")[1:]
    for m in members:
        fid = re.search(r'gml:id="([^"]+)"', m).group(1)
        if fid in seen: continue
        seen.add(fid)
        pos = re.search(r"<gml:pos>([-\d.]+) ([-\d.]+)</gml:pos>", m)
        name = re.search(r"<gn:text>([^<]*)</gn:text>", m)
        if pos and name:
            out.append([round(float(pos.group(1)), 5), round(float(pos.group(2)), 5), name.group(1)])
    print(start, len(members), len(out), file=sys.stderr)
    if len(members) < PAGE: break
    start += PAGE
out.sort()
json.dump(out, open("data/centros_municipio.json", "w", encoding="utf-8"), ensure_ascii=False, separators=(",", ":"))
print(len(out), "centros")
