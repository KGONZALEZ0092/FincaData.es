"""Carga motor.catastro_parcelas a partir de public.cat_tiles (los municipios que FincaData ya descargó).

Cada tesela guarda: p = [refcat, superficie, anillos], b = [refcat, uso, año, viviendas, inmuebles,
superficie, estado, plantas sobre rasante, plantas bajo rasante, anillos], a = {refcat: dirección}.
Los anillos van empaquetados: enteros en millonésimas de grado, lat/lng, en diferencias.

Uso:  python -m fincadata_motor.catastro_carga            (todas las teselas)
      python -m fincadata_motor.catastro_carga 4145_223   (una tesela)
"""
from __future__ import annotations

import asyncio
import json
import sys

USOS = ["", "residential", "agriculture", "industrial", "office", "retail", "publicServices"]
ESTADOS = ["", "functional", "declined", "ruin"]


def desempaquetar(a: list[int]) -> list[tuple[float, float]]:
    out: list[tuple[float, float]] = []
    la = lo = 0
    for i in range(0, len(a) - 1, 2):
        if i == 0:
            la, lo = a[0], a[1]
        else:
            la += a[i]
            lo += a[i + 1]
        out.append((la / 1e6, lo / 1e6))
    return out


def wkt_multipolygon(anillos: list[list[tuple[float, float]]]) -> str | None:
    polys = []
    for r in anillos:
        if len(r) < 3:
            continue
        if r[0] != r[-1]:
            r = r + [r[0]]
        if len(r) < 4:
            continue
        polys.append("((" + ",".join(f"{lo:.6f} {la:.6f}" for la, lo in r) + "))")
    return f"MULTIPOLYGON({','.join(polys)})" if polys else None


def parcelas_de_tesela(t: dict) -> list[tuple]:
    edif: dict[str, dict] = {}
    for b in t.get("b", []):
        rc, uso, anyo, viv, inm, sup, estado, sobre, bajo = b[:9]
        e = edif.setdefault(rc[:14], {"anyo": None, "sobre": 0, "bajo": 0, "viv": 0, "inm": 0, "sup": 0.0, "uso": {}, "estado": ""})
        if anyo and (e["anyo"] is None or anyo < e["anyo"]):
            e["anyo"] = anyo
        e["sobre"] = max(e["sobre"], sobre or 0)
        e["bajo"] = max(e["bajo"], bajo or 0)
        e["viv"] += viv or 0
        e["inm"] += inm or 0
        e["sup"] += float(sup or 0)
        u = USOS[uso] if isinstance(uso, int) and 0 <= uso < len(USOS) else ""
        e["uso"][u] = e["uso"].get(u, 0) + float(sup or 0)
        if isinstance(estado, int) and 0 < estado < len(ESTADOS):
            e["estado"] = ESTADOS[estado]
    addr = t.get("a", {})
    filas = []
    for rc, area, anillos in t.get("p", []):
        wkt = wkt_multipolygon([desempaquetar(r) for r in anillos])
        if not wkt:
            continue
        e = edif.get(rc[:14])
        uso = max(e["uso"], key=e["uso"].get) if e and e["uso"] else None
        d = addr.get(rc)
        if isinstance(d, (list, dict)):
            d = json.dumps(d, ensure_ascii=False)
        filas.append((rc[:14], wkt, float(area) if area else None,
                      e["anyo"] if e else None, e["sobre"] if e else None, e["bajo"] if e else None,
                      e["viv"] if e else None, e["inm"] if e else None, e["sup"] if e else None,
                      uso, e["estado"] if e else None, d))
    return filas


SQL_UPSERT = """
insert into motor.catastro_parcelas (refcat, geom, sup_parcela, anyo_constr, plantas_sobre, plantas_bajo, viviendas, inmuebles,
                                     sup_construida, uso, estado, direccion, actualizado)
values ($1, st_multi(st_collectionextract(st_makevalid(st_geomfromtext($2, 4326)), 3))::geometry(MultiPolygon, 4326), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, now())
on conflict (refcat) do update set geom = excluded.geom, sup_parcela = excluded.sup_parcela, anyo_constr = excluded.anyo_constr,
  plantas_sobre = excluded.plantas_sobre, plantas_bajo = excluded.plantas_bajo, viviendas = excluded.viviendas,
  inmuebles = excluded.inmuebles, sup_construida = excluded.sup_construida, uso = excluded.uso, estado = excluded.estado,
  direccion = excluded.direccion, actualizado = now()
"""


async def cargar(conn, claves: list[str] | None = None) -> int:
    q = "select k, data from public.cat_tiles" + (" where k = any($1)" if claves else "")
    rows = await conn.fetch(q, claves) if claves else await conn.fetch(q)
    n = 0
    for r in rows:
        filas = parcelas_de_tesela(json.loads(r["data"]))
        if filas:
            await conn.executemany(SQL_UPSERT, filas)
            n += len(filas)
    return n


async def _main() -> None:
    from .db import cerrar, pool
    p = await pool()
    async with p.acquire() as conn:
        n = await cargar(conn, sys.argv[1:] or None)
    print(f"{n} parcelas cargadas")
    await cerrar()


if __name__ == "__main__":
    asyncio.run(_main())
