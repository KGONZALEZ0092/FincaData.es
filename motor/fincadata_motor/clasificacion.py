"""Clasificación anti-agencia: detecta «falsos particulares».

Señales (por orden de peso):
  1. Viene del feed XML de una agencia → agencia.
  2. El mismo teléfono (huella HMAC) aparece en más de 2 inmuebles distintos → agencia.
  3. Lenguaje típico de inmobiliaria en el texto (honorarios, AICAT, «ref.», estudio financiero...).
  4. Lenguaje típico de particular («sin intermediarios», «abstenerse agencias», «vendo mi piso»).
El resultado lleva el motivo, para poder revisarlo y para que el agente sepa por qué se marcó así.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

from .modelos import Anuncio
from .normalizacion import texto_plano

# Patrones de inmobiliaria (texto ya en minúsculas y sin acentos). Cada uno con su peso.
PATRONES_AGENCIA: list[tuple[re.Pattern, int, str]] = [
    (re.compile(r"\bhonorarios\b|\bhonoraris\b"), 3, "honorarios"),
    (re.compile(r"\baicat\b|\bapi\s*(n[ºo°]|num|colegiad)|\bcolegiado\b|\bregistro de agentes"), 3, "agente colegiado (AICAT/API)"),
    (re.compile(r"\bestudio financiero\b|\bfinanciacion (hasta|del) \d+\s?%|\bgestionamos (tu|su) hipoteca|\bbroker hipotecario"), 2, "estudio financiero"),
    (re.compile(r"\bref(\.|erencia)?\s*[:#]?\s*[a-z]{0,4}[-_]?\d{3,}"), 2, "referencia interna"),
    (re.compile(r"\b(nuestra|nuestro) (agencia|inmobiliaria|equipo|cartera)\b|\ben (nuestra|nuestras) oficinas?\b"), 3, "habla como agencia"),
    (re.compile(r"\bgastos de gestion\b|\bgestion integral\b|\bsin coste de gestion\b|\bcomision\b"), 2, "gestión/comisión"),
    (re.compile(r"\bexclusiva\b|\ben exclusiva\b"), 2, "exclusiva"),
    (re.compile(r"\binmobiliaria\b|\bimmobiliaria\b|\breal estate\b|\bfincas\s+[a-z]+\b"), 1, "menciona inmobiliaria"),
    (re.compile(r"\bvisitas? (concertadas?|virtual(es)?|en 3d)\b|\btour virtual\b"), 1, "visita virtual/concertada"),
    (re.compile(r"\bno incluye (itp|impuestos|gastos)\b|\bimpuestos no incluidos\b"), 1, "letra pequeña de agencia"),
]
PATRONES_PARTICULAR: list[tuple[re.Pattern, int, str]] = [
    (re.compile(r"\b(abstenerse|absteneros|no) (agencias|inmobiliarias|intermediarios)\b"), 3, "rechaza agencias"),
    (re.compile(r"\bsin (intermediarios|agencias|comisiones)\b|\bde particular a particular\b|\btrato directo\b"), 3, "trato directo"),
    (re.compile(r"\b(vendo|alquilo|venc|llogo) (mi|nuestro|el meu|el nostre)\b"), 2, "habla el propietario"),
    (re.compile(r"\bparticular\b"), 1, "se declara particular"),
]

UMBRAL_TELEFONO = 2  # más de 2 inmuebles distintos con el mismo teléfono → agencia


@dataclass
class Clasificacion:
    tipo: str      # particular | agencia | desconocido
    motivo: str
    puntos_agencia: int = 0
    puntos_particular: int = 0


def puntuar_texto(texto: str) -> tuple[int, int, list[str]]:
    t = texto_plano(texto)
    pa = pp = 0
    motivos: list[str] = []
    for rx, w, m in PATRONES_AGENCIA:
        if rx.search(t):
            pa += w
            motivos.append(m)
    for rx, w, m in PATRONES_PARTICULAR:
        if rx.search(t):
            pp += w
            motivos.append(m)
    return pa, pp, motivos


async def contar_inmuebles_telefono(conn, telefono_hash: str, excluir_fuente_id: tuple[str, str] | None = None) -> int:
    """En cuántos inmuebles distintos (o anuncios sueltos sin agrupar) aparece la huella del teléfono."""
    row = await conn.fetchrow(
        """select count(distinct coalesce(inmueble_id::text, fuente || ':' || id_externo)) as n
             from motor.anuncios_fuente
            where telefono_hash = $1 and estado = 'activo'
              and ($2::text is null or not (fuente = $2 and id_externo = $3))""",
        telefono_hash, excluir_fuente_id[0] if excluir_fuente_id else None, excluir_fuente_id[1] if excluir_fuente_id else None,
    )
    return int(row["n"]) if row else 0


def decidir(es_feed_agencia: bool, n_telefono: int, texto: str, nombre_agencia: str | None = None) -> Clasificacion:
    """Lógica pura (sin base de datos), para poder probarla aparte."""
    if es_feed_agencia:
        return Clasificacion("agencia", "feed XML de agencia")
    if nombre_agencia:
        return Clasificacion("agencia", f"publicado por {nombre_agencia}")
    pa, pp, motivos = puntuar_texto(texto)
    if n_telefono > UMBRAL_TELEFONO:
        return Clasificacion("agencia", f"teléfono en {n_telefono} inmuebles", pa + 5, pp)
    if pa >= 3 and pa > pp:
        return Clasificacion("agencia", "texto: " + ", ".join(motivos), pa, pp)
    if pp >= 2 and pa <= 1:
        return Clasificacion("particular", "texto: " + ", ".join(motivos), pa, pp)
    if pa == 0 and pp >= 1 and n_telefono <= 1:
        return Clasificacion("particular", "texto: " + ", ".join(motivos), pa, pp)
    return Clasificacion("desconocido", ", ".join(motivos) or "sin señales claras", pa, pp)


async def clasificar_anunciante(conn, anuncio: Anuncio, telefono_hash: str | None) -> Clasificacion:
    n = await contar_inmuebles_telefono(conn, telefono_hash, (anuncio.fuente, anuncio.id_externo)) + 1 if telefono_hash else 0
    texto = " ".join(x for x in (anuncio.titulo, anuncio.descripcion) if x)
    return decidir(anuncio.es_feed_agencia, n, texto, anuncio.nombre_agencia)
