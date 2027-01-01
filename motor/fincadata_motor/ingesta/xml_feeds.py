"""Módulo A · Ingesta de feeds XML de CRMs de agencias colaboradoras (cada 6 horas).

Formatos:
  · Kyero v3 (<root><property>...): el estándar de exportación de Inmovilla, Witei, Sooprema, eGO...
  · «idealista» (<ads>/<ad> o <properties>/<property> con <operation>, <typology>, <address>...): el formato de
    exportación a portales que usan muchos CRM. Se lee por nombres de campo habituales, sin esquema rígido.
  · auto: detecta el formato mirando las primeras etiquetas.

Tolerante a fallos: XML roto se lee con recover, un anuncio malo no para el resto, descarga condicional
(ETag / Last-Modified) para no bajar el feed si no ha cambiado, y los anuncios que desaparecen del feed
pasan a baja. Las fotos no se guardan: solo la URL de la principal y su hash perceptual.
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Iterator

import httpx
from lxml import etree

from ..config import CFG
from ..modelos import Anuncio
from ..normalizacion import codigo_postal, decimal, entero, operacion, tipo_inmueble
from .guardar import guardar_anuncio, marcar_bajas

log = logging.getLogger("fincadata.xml")
MAX_BYTES = 80 * 1024 * 1024


def _t(el, *rutas: str) -> str | None:
    """Primer texto no vacío entre varias rutas relativas (sin namespaces)."""
    for r in rutas:
        x = el.find(r)
        if x is not None and (x.text or "").strip():
            return x.text.strip()
    return None


def _desc(el) -> str | None:
    """Descripción en español (o catalán, o inglés) de Kyero: <desc><es>...</es></desc>."""
    d = el.find("desc")
    if d is not None:
        for lang in ("es", "ca", "en"):
            x = d.find(lang)
            if x is not None and (x.text or "").strip():
                return x.text.strip()
        if (d.text or "").strip():
            return d.text.strip()
    return _t(el, "description", "descripcion", "comments/es", "comment")


def _foto(el) -> str | None:
    return _t(el, "images/image/url", "images/image", "pictures/picture/url", "photos/photo/url", "fotos/foto", "multimedia/image/url")


def _limpiar_ns(root) -> None:
    for e in root.iter():
        if isinstance(e.tag, str) and "}" in e.tag:
            e.tag = e.tag.split("}", 1)[1]


def detectar_formato(root) -> str:
    if root.find("kyero") is not None or (root.find("property") is not None and root.find("property/price_freq") is not None):
        return "kyero"
    return "idealista"


def leer_kyero(root, fuente: str, agencia: str) -> Iterator[Anuncio]:
    for p in root.iter("property"):
        try:
            pid = _t(p, "id", "ref")
            if not pid:
                continue
            freq = (_t(p, "price_freq") or "sale").lower()
            lat, lng = decimal(_t(p, "location/latitude", "latitude")), decimal(_t(p, "location/longitude", "longitude"))
            yield Anuncio(
                fuente=fuente, id_externo=pid, es_feed_agencia=True, nombre_agencia=agencia,
                operacion="venta" if freq == "sale" else "alquiler",
                tipo=tipo_inmueble(_t(p, "type")),
                url=_t(p, "url/es", "url/en", "url"),
                titulo=_t(p, "title/es", "title"),
                descripcion=_desc(p),
                precio=entero(_t(p, "price")),
                superficie_m2=decimal(_t(p, "surface_area/built", "built", "surface")),
                habitaciones=entero(_t(p, "beds")), banos=entero(_t(p, "baths")),
                planta=_t(p, "floor"),
                codigo_postal=codigo_postal(_t(p, "postcode", "zip", "location_detail")),
                municipio=_t(p, "town"),
                lat=lat, lng=lng,
                precision_m=30 if _t(p, "location/exact") == "1" else 150,
                foto_principal_url=_foto(p),
            )
        except Exception as e:  # un anuncio malo no para el feed
            log.warning("kyero %s: anuncio ignorado (%s)", fuente, e)


def leer_idealista(root, fuente: str, agencia: str) -> Iterator[Anuncio]:
    nodos = [e for e in root.iter() if isinstance(e.tag, str) and e.tag.lower() in ("ad", "property", "inmueble", "anuncio")]
    for p in nodos:
        try:
            pid = _t(p, "id", "code", "reference", "referencia", "propertyCode", "ref")
            if not pid:
                continue
            lat = decimal(_t(p, "address/latitude", "latitude", "lat", "coordinates/latitude"))
            lng = decimal(_t(p, "address/longitude", "longitude", "lng", "lon", "coordinates/longitude"))
            visible = (_t(p, "address/visibility", "visibility", "showAddress") or "").lower()
            yield Anuncio(
                fuente=fuente, id_externo=pid, es_feed_agencia=True, nombre_agencia=agencia,
                operacion=operacion(_t(p, "operation/type", "operation", "operacion", "transaction")),
                tipo=tipo_inmueble(_t(p, "typology", "type", "tipo", "propertyType")),
                url=_t(p, "url", "link"),
                titulo=_t(p, "title", "titulo"),
                descripcion=_t(p, "descriptions/description/text", "description", "descripcion", "comments"),
                precio=entero(_t(p, "operation/price", "price", "precio")),
                superficie_m2=decimal(_t(p, "features/areaConstructed", "areaConstructed", "builtArea", "surface", "superficie", "size")),
                habitaciones=entero(_t(p, "features/rooms", "rooms", "bedrooms", "habitaciones")),
                banos=entero(_t(p, "features/bathroomNumber", "bathrooms", "banos")),
                planta=_t(p, "address/floor", "floor", "planta"),
                codigo_postal=codigo_postal(_t(p, "address/postalCode", "postalCode", "zip", "cp")),
                municipio=_t(p, "address/town", "town", "municipality", "municipio", "city"),
                lat=lat, lng=lng,
                precision_m=30 if visible in ("full", "exact", "true", "1") else 150,
                foto_principal_url=_foto(p),
            )
        except Exception as e:
            log.warning("idealista-xml %s: anuncio ignorado (%s)", fuente, e)


def parsear(xml: bytes, formato: str, fuente: str, agencia: str) -> list[Anuncio]:
    parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True, remove_comments=True)
    root = etree.fromstring(xml, parser)
    if root is None:
        raise ValueError("XML ilegible")
    _limpiar_ns(root)
    fmt = detectar_formato(root) if formato in ("auto", "inmovilla", "witei") else formato
    it = leer_kyero(root, fuente, agencia) if fmt == "kyero" else leer_idealista(root, fuente, agencia)
    return list(it)


async def procesar_feed(conn, client: httpx.AsyncClient, feed: dict) -> str:
    fuente = f"xml:{feed['id']}"
    headers = {"User-Agent": CFG.user_agent}
    if feed.get("etag"):
        headers["If-None-Match"] = feed["etag"]
    if feed.get("last_modified"):
        headers["If-Modified-Since"] = feed["last_modified"]
    try:
        r = await client.get(feed["url_feed"], headers=headers, follow_redirects=True, timeout=120)
        if r.status_code == 304:
            estado = "sin cambios"
            await conn.execute("update motor.fuentes_xml_agencias set ultima_lectura = now(), ultimo_estado = $2 where id = $1", feed["id"], estado)
            return estado
        r.raise_for_status()
        if len(r.content) > MAX_BYTES:
            raise ValueError("feed demasiado grande")
        anuncios = parsear(r.content, feed["formato"], fuente, feed["nombre_agencia"])
        vistos: set[str] = set()
        errores = 0
        for a in anuncios:
            try:
                await guardar_anuncio(conn, a)
                vistos.add(a.id_externo)
            except Exception as e:
                errores += 1
                log.warning("%s/%s: %s", fuente, a.id_externo, e)
        # Si el feed viene vacío o casi, no se dan de baja todos: puede ser un fallo del CRM
        bajas = await marcar_bajas(conn, fuente, vistos) if len(vistos) >= max(1, 0.2 * (feed.get("anuncios_leidos") or 0)) else 0
        estado = f"ok: {len(vistos)} anuncios, {bajas} bajas" + (f", {errores} con error" if errores else "")
        await conn.execute(
            """update motor.fuentes_xml_agencias set ultima_lectura = now(), ultimo_estado = $2, etag = $3, last_modified = $4,
                 anuncios_leidos = $5 where id = $1""",
            feed["id"], estado, r.headers.get("etag"), r.headers.get("last-modified"), len(vistos))
        return estado
    except Exception as e:
        estado = f"error: {e}"[:300]
        await conn.execute("update motor.fuentes_xml_agencias set ultima_lectura = now(), ultimo_estado = $2 where id = $1", feed["id"], estado)
        return estado


async def ejecutar_todos() -> None:
    from ..db import cerrar, pool
    p = await pool()
    async with httpx.AsyncClient() as client, p.acquire() as conn:
        feeds = await conn.fetch("select * from motor.fuentes_xml_agencias where activo order by ultima_lectura nulls first")
        for f in feeds:
            log.info("%s: %s", f["nombre_agencia"], await procesar_feed(conn, client, dict(f)))
    await cerrar()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(message)s")
    asyncio.run(ejecutar_todos())
