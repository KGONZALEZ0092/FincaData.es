"""Deduplicación: agrupa el mismo inmueble aunque se anuncie en varias webs o agencias.

Candidatos: inmuebles activos a menos de 150 m (más el error de ubicación de ambos, hasta 300 m),
misma operación y tipo, superficie ±8 % y mismas habitaciones. Entre ellos se confirma con:
  · foto principal casi idéntica (distancia de Hamming del hash perceptual ≤ 10 de 64 bits), o
  · precio parecido (±10 %) cuando no hay fotos que comparar.
"""
from __future__ import annotations

from dataclasses import dataclass

from .modelos import Anuncio

RADIO_BASE_M = 150
RADIO_MAX_M = 300
TOL_SUPERFICIE = 0.08
TOL_PRECIO = 0.10
HAMMING_MAX = 10


@dataclass
class Duplicado:
    inmueble_id: int
    distancia_m: float
    motivo: str
    score: float


def phash_bits(h: int | None) -> str | None:
    """Entero de 64 bits → literal para la columna bit(64)."""
    return None if h is None else format(h & ((1 << 64) - 1), "064b")


SQL_CANDIDATOS = """
select i.id, i.precio_actual, i.superficie_m2, i.habitaciones,
       st_distance(i.geom::geography, p.g) as dist,
       case when $8::bit(64) is not null and i.phash_principal is not null
            then bit_count(i.phash_principal # $8::bit(64)) end as hamming
  from motor.inmuebles_unicos i,
       (select st_setsrid(st_makepoint($1, $2), 4326)::geography as g) p
 where i.estado = 'activo'
   and i.operacion = $3 and i.tipo = $4
   and st_dwithin(i.geom::geography, p.g, least($9::float, $5::float + i.precision_m))
   and ($6::real is null or i.superficie_m2 is null or abs(i.superficie_m2 - $6) <= $6 * $10)
   and ($7::smallint is null or i.habitaciones is null or i.habitaciones = $7)
 order by dist
 limit 20
"""


async def buscar_duplicado(conn, a: Anuncio) -> Duplicado | None:
    if not a.tiene_ubicacion:
        return None
    radio = RADIO_BASE_M + min(a.precision_m or 0, RADIO_MAX_M - RADIO_BASE_M)
    rows = await conn.fetch(SQL_CANDIDATOS, a.lng, a.lat, a.operacion, a.tipo, float(radio), a.superficie_m2,
                            a.habitaciones, phash_bits(a.phash), float(RADIO_MAX_M), TOL_SUPERFICIE)
    mejor: Duplicado | None = None
    for r in rows:
        ham = r["hamming"]
        precio_ok = bool(a.precio and r["precio_actual"]) and abs(r["precio_actual"] - a.precio) <= a.precio * TOL_PRECIO
        if ham is not None:
            if ham > HAMMING_MAX:
                continue                        # fotos distintas: es otro piso aunque esté cerca
            motivo, score = f"misma foto (Hamming {ham})", 100 - ham * 2
        elif precio_ok:
            motivo, score = "ubicación, superficie, habitaciones y precio", 70.0
        else:
            continue
        # Cuanto más cerca y más parecida la superficie, más seguro
        score -= float(r["dist"]) / 20
        if a.superficie_m2 and r["superficie_m2"]:
            score -= abs(r["superficie_m2"] - a.superficie_m2) / a.superficie_m2 * 50
        if not mejor or score > mejor.score:
            mejor = Duplicado(r["id"], float(r["dist"]), motivo, score)
    return mejor


def phash_de_imagen(datos: bytes) -> int | None:
    """Hash perceptual (pHash 8×8) de una imagen. Se calcula en memoria y la imagen no se guarda."""
    try:
        import io

        import imagehash
        from PIL import Image
        with Image.open(io.BytesIO(datos)) as im:
            return int(str(imagehash.phash(im.convert("RGB"))), 16)
    except Exception:
        return None
