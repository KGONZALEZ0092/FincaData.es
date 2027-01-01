"""Cruce anuncio → parcela catastral (top 3 con confianza 0-100).

Los portales publican una ubicación aproximada (50-150 m de error) y casi nunca el número. Con la
geometría del Catastro se buscan las parcelas residenciales cercanas y se puntúa cada una por:

  · distancia al punto publicado (40 %): caída gaussiana con el radio de error como sigma;
  · encaje de la superficie (25 %): un piso de 85 m² no cabe en una casa de 60 m² construidos, y en
    un edificio de viviendas la superficie media por vivienda debe parecerse a la del anuncio;
  · encaje de la planta (15 %): un «6º» no está en un edificio de 3 plantas;
  · pistas del texto sobre la época (20 %): «finca regia» → antes de 1936, «obra nueva» → después de
    2020, «años 70»... contra el año de construcción del Catastro.

Los pesos se reparten entre las señales disponibles: sin superficie o sin planta en el anuncio, esas
señales no cuentan ni a favor ni en contra. La confianza final combina la puntuación de la parcela con
lo destacada que queda frente a la segunda (si tres edificios puntúan igual, ninguno es seguro).
"""
from __future__ import annotations

import math
import re
from dataclasses import asdict, dataclass

from .modelos import Anuncio
from .normalizacion import texto_plano

SQL_PARCELAS_CERCANAS = """
select c.refcat, c.anyo_constr, c.plantas_sobre, c.viviendas, c.inmuebles, c.sup_construida, c.uso, c.direccion,
       st_distance(c.geom::geography, p.g) as dist,
       st_y(st_pointonsurface(c.geom)) as lat, st_x(st_pointonsurface(c.geom)) as lng
  from motor.catastro_parcelas c,
       (select st_setsrid(st_makepoint($1, $2), 4326)::geography as g) p
 where st_dwithin(c.geom::geography, p.g, $3)
   and (c.uso is null or c.uso in ('residential', '') or $4)
 order by dist
 limit 60
"""

# Pistas de época en el texto (minúsculas sin acentos) → (año mínimo, año máximo)
PISTAS_EPOCA: list[tuple[re.Pattern, tuple[int, int], str]] = [
    (re.compile(r"\bfinca regia\b|\bfinca senorial\b|\bmodernista\b|\bprincipal con techos altos\b"), (1850, 1936), "finca regia/modernista"),
    (re.compile(r"\bobra nueva\b|\bestrenar\b|\bnueva construccion\b|\bpromocion nueva\b|\bentrega (en )?20\d\d\b"), (2020, 2030), "obra nueva"),
    (re.compile(r"\bcasi nuevo\b|\bedificio (de )?(reciente construccion|moderno)\b"), (2005, 2030), "edificio reciente"),
    (re.compile(r"\banos? (50|cincuenta)\b|\bde los 50\b"), (1948, 1962), "años 50"),
    (re.compile(r"\banos? (60|sesenta)\b|\bde los 60\b"), (1958, 1972), "años 60"),
    (re.compile(r"\banos? (70|setenta)\b|\bde los 70\b"), (1966, 1982), "años 70"),
    (re.compile(r"\banos? (80|ochenta)\b|\bde los 80\b"), (1976, 1992), "años 80"),
    (re.compile(r"\bvigas de madera\b|\bbovedas? catalanas?\b|\bvoltas catalanes\b|\bsuelos hidraulicos\b"), (1880, 1960), "elementos de época"),
]
RX_ANYO = re.compile(r"\b(construid[oa]|construccion|edificio|finca|ano)\s+(en|de|del)?\s*(18[5-9]\d|19\d\d|20[0-2]\d)\b")
RX_PLANTA = re.compile(r"(\d{1,2})\s*(º|o|ª|a)?\s*(planta|piso)|planta\s+(\d{1,2})|\b(\d{1,2})(º|ª)\b")


@dataclass
class Candidata:
    refcat: str
    confianza: int
    score: float
    distancia_m: float
    anyo_constr: int | None
    plantas: int | None
    viviendas: int | None
    direccion: str | None
    lat: float
    lng: float
    motivos: list[str]


def planta_numero(planta: str | None, texto: str = "") -> int | None:
    """«3», «3º», «ático» (→ None: depende del edificio), «bajo» → 0, «entresuelo» → 0, «principal» → 1."""
    t = texto_plano(planta or "")
    if t in ("bajo", "bajos", "baja", "pb", "0", "entresuelo", "entlo", "en"):
        return 0
    if t in ("principal", "pral", "pr"):
        return 1
    m = re.search(r"-?\d+", t)
    if m:
        return int(m.group(0))
    m = RX_PLANTA.search(texto_plano(texto))
    if m:
        for g in (m.group(1), m.group(4), m.group(5)):
            if g:
                n = int(g)
                return n if n <= 40 else None
    return None


def rango_epoca(texto: str) -> tuple[tuple[int, int] | None, str | None]:
    t = texto_plano(texto)
    m = RX_ANYO.search(t)
    if m:
        y = int(m.group(3))
        return (y - 2, y + 2), f"año {y} en el texto"
    for rx, rango, motivo in PISTAS_EPOCA:
        if rx.search(t):
            return rango, motivo
    return None, None


def _s_distancia(d: float, sigma: float) -> float:
    return math.exp(-(d * d) / (2 * sigma * sigma))


def _s_superficie(m2: float, sup_constr: float | None, viviendas: int | None) -> float | None:
    if not m2 or not sup_constr:
        return None
    if m2 > sup_constr * 1.15:
        return 0.0                                  # no cabe
    if viviendas and viviendas > 1:
        media = sup_constr * 0.82 / viviendas        # descontando zonas comunes
        r = m2 / media
        return max(0.0, 1 - abs(math.log(r)) / 1.2)  # 1 si coincide; ~0 si es 3,5 veces mayor o menor
    # Unifamiliar o edificio de una vivienda: el anuncio debería ocupar casi todo
    r = m2 / sup_constr
    return max(0.0, 1 - abs(math.log(max(r, 0.05))) / 1.0)


def _s_planta(planta: int | None, plantas: int | None) -> float | None:
    if planta is None or not plantas:
        return None
    if planta > plantas:
        return 0.0
    return 1.0


def _s_epoca(rango: tuple[int, int] | None, anyo: int | None) -> float | None:
    if not rango or not anyo:
        return None
    a, b = rango
    if a <= anyo <= b:
        return 1.0
    fuera = a - anyo if anyo < a else anyo - b
    return max(0.0, 1 - fuera / 15)


def puntuar(a: Anuncio, parcelas: list[dict], sigma: float) -> list[Candidata]:
    texto = " ".join(x for x in (a.titulo, a.descripcion) if x)
    pl = planta_numero(a.planta, texto)
    rango, motivo_epoca = rango_epoca(texto)
    out: list[Candidata] = []
    for p in parcelas:
        senales = {
            "distancia": (0.40, _s_distancia(float(p["dist"]), sigma)),
            "superficie": (0.25, _s_superficie(a.superficie_m2 or 0, p["sup_construida"], p["viviendas"])),
            "planta": (0.15, _s_planta(pl, p["plantas_sobre"])),
            "epoca": (0.20, _s_epoca(rango, p["anyo_constr"])),
        }
        peso = sum(w for w, s in senales.values() if s is not None)
        score = sum(w * s for w, s in senales.values() if s is not None) / peso if peso else 0
        # Un descarte claro (no cabe / planta imposible) hunde la parcela aunque esté al lado
        if any(senales[k][1] == 0.0 for k in ("superficie", "planta")):
            score *= 0.25
        motivos = [f"a {p['dist']:.0f} m"]
        if senales["superficie"][1] is not None:
            motivos.append("superficie encaja" if senales["superficie"][1] > 0.6 else "superficie dudosa" if senales["superficie"][1] > 0 else "no cabe")
        if senales["planta"][1] == 0.0:
            motivos.append(f"el edificio no tiene planta {pl}")
        if senales["epoca"][1] is not None and motivo_epoca:
            motivos.append(f"{motivo_epoca} {'✓' if senales['epoca'][1] > 0.6 else '✗'} ({p['anyo_constr']})")
        out.append(Candidata(p["refcat"], 0, score, float(p["dist"]), p["anyo_constr"], p["plantas_sobre"], p["viviendas"],
                             p["direccion"], float(p["lat"]), float(p["lng"]), motivos))
    out.sort(key=lambda c: c.score, reverse=True)
    # Confianza: la puntuación propia, rebajada si la siguiente queda muy cerca (empate = incertidumbre)
    for i, c in enumerate(out[:3]):
        siguiente = out[i + 1].score if i + 1 < len(out) else 0.0
        ventaja = (c.score - siguiente) / c.score if c.score else 0
        total = sum(x.score for x in out[:5]) or 1
        cuota = c.score / total
        c.confianza = int(round(100 * min(1.0, c.score) * (0.45 + 0.35 * cuota + 0.20 * ventaja)))
    return out[:3]


async def cruzar_con_catastro(conn, a: Anuncio) -> list[Candidata]:
    if not a.tiene_ubicacion:
        return []
    sigma = max(40.0, float(a.precision_m or 100))
    radio = min(400.0, sigma * 2.2)
    rows = await conn.fetch(SQL_PARCELAS_CERCANAS, a.lng, a.lat, radio, a.tipo not in ("vivienda",))
    return puntuar(a, [dict(r) for r in rows], sigma)


def candidatas_json(cands: list[Candidata]) -> list[dict]:
    return [asdict(c) for c in cands]
