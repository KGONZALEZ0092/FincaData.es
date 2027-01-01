"""Módulo B · Monitor de novedades: cada 20 minutos, solo las 2 primeras páginas por «más recientes».

Para cada zona vigilada (códigos postales de Barcelona y primera corona, o los que tengan vigilancias
activas) pide a cada adaptador disponible la página 1; si todo lo que trae ya lo conocíamos, no pide la 2.
Reglas de buen vecino: respeta robots.txt, una petición cada pocos segundos por servidor con algo de
variación, y si la fuente responde 429/403 deja de preguntarle durante un tiempo (sin reintentos agresivos
ni cambios de IP para saltarse el bloqueo).
"""
from __future__ import annotations

import asyncio
import json
import logging
import os
import random
import time
import urllib.robotparser
from urllib.parse import urlsplit

import httpx

from ..alertas import procesar_resultado
from ..config import CFG
from ..normalizacion import CP_BCN_PRIMERA_CORONA
from .adaptadores.base import Adaptador, Zona
from .adaptadores.idealista_api import IdealistaAPI
from .adaptadores.landerist import Landerist
from .guardar import guardar_anuncio

log = logging.getLogger("fincadata.monitor")


class Cortesia:
    """robots.txt + ritmo por servidor + pausa tras 429/403."""

    def __init__(self) -> None:
        self._robots: dict[str, urllib.robotparser.RobotFileParser | None] = {}
        self._ultimo: dict[str, float] = {}
        self._pausa_hasta: dict[str, float] = {}

    async def permitido(self, client: httpx.AsyncClient, url: str) -> bool:
        host = urlsplit(url).netloc
        if self._pausa_hasta.get(host, 0) > time.time():
            return False
        if host not in self._robots:
            rp = urllib.robotparser.RobotFileParser()
            try:
                r = await client.get(f"https://{host}/robots.txt", timeout=15)
                rp.parse(r.text.splitlines() if r.status_code == 200 else [])
            except httpx.HTTPError:
                rp.parse([])
            self._robots[host] = rp
        rp = self._robots[host]
        return rp is None or rp.can_fetch(CFG.user_agent, url)

    async def esperar(self, host: str, segundos: float) -> None:
        falta = self._ultimo.get(host, 0) + segundos * random.uniform(1.0, 1.6) - time.time()
        if falta > 0:
            await asyncio.sleep(falta)
        self._ultimo[host] = time.time()

    def pausar(self, host: str, minutos: int) -> None:
        self._pausa_hasta[host] = time.time() + minutos * 60
        log.warning("%s pide que paremos: pausa de %d min", host, minutos)


async def zonas_vigiladas(conn) -> list[Zona]:
    """CPs con vigilancias activas (o la lista de Barcelona y primera corona). El centro de cada CP sale de
    los anuncios que ya tenemos con ese CP; si no hay, de MOTOR_ZONAS (JSON {"08001": [lat, lng], ...})."""
    cps = {r["cp"] for r in await conn.fetch("select distinct unnest(codigos_postales) as cp from motor.vigilancias where activo")}
    cps = cps or set(CP_BCN_PRIMERA_CORONA)
    extra = json.loads(os.environ.get("MOTOR_ZONAS", "{}") or "{}")
    rows = await conn.fetch(
        """select codigo_postal as cp, st_y(st_centroid(st_collect(geom))) as lat, st_x(st_centroid(st_collect(geom))) as lng
             from motor.anuncios_fuente where codigo_postal = any($1::text[]) and geom is not null group by codigo_postal""", list(cps))
    centros = {r["cp"]: (r["lat"], r["lng"]) for r in rows}
    out = []
    for cp in sorted(cps):
        c = centros.get(cp) or (tuple(extra[cp]) if cp in extra else None)
        if c:
            out.append(Zona(cp, float(c[0]), float(c[1])))
        else:
            log.debug("CP %s sin centro conocido: se salta hasta tener anuncios o MOTOR_ZONAS", cp)
    return out


async def ronda(conn, client: httpx.AsyncClient, adaptadores: list[Adaptador], cortesia: Cortesia, ultima: dict[str, float]) -> dict:
    stats = {"peticiones": 0, "nuevos": 0, "actualizados": 0, "alertas": 0}
    zonas = await zonas_vigiladas(conn)
    for ad in adaptadores:
        if not ad.disponible() or ultima.get(ad.nombre, 0) + ad.intervalo_min * 60 > time.time():
            continue
        ultima[ad.nombre] = time.time()
        if hasattr(ad, "nueva_ronda"):
            ad.nueva_ronda()
        for z in zonas:
            for pagina in range(1, ad.paginas + 1):
                await cortesia.esperar(ad.nombre, ad.espera_entre_peticiones_s)
                try:
                    anuncios = await ad.recientes(client, z, pagina)
                    stats["peticiones"] += 1
                except httpx.HTTPStatusError as e:
                    if e.response.status_code in (403, 429):
                        cortesia.pausar(ad.nombre, 60)
                        break
                    log.warning("%s %s p%d: %s", ad.nombre, z.codigo_postal, pagina, e)
                    break
                except httpx.HTTPError as e:
                    log.warning("%s %s p%d: %s", ad.nombre, z.codigo_postal, pagina, e)
                    break
                conocidos = 0
                for a in anuncios:
                    if not a.codigo_postal:
                        a.codigo_postal = z.codigo_postal if ad.nombre != "landerist" else None
                    try:
                        res = await guardar_anuncio(conn, a)
                    except Exception as e:
                        log.warning("%s/%s: %s", a.fuente, a.id_externo, e)
                        continue
                    if res.nuevo:
                        stats["nuevos"] += 1
                    else:
                        conocidos += 1
                        stats["actualizados"] += 1
                    stats["alertas"] += await procesar_resultado(conn, client, res)
                if not anuncios or conocidos == len(anuncios):
                    break                      # nada nuevo en esta página: no hace falta la siguiente
    return stats


async def bucle(cada_min: int = 20) -> None:
    from ..db import pool
    adaptadores: list[Adaptador] = [IdealistaAPI(), Landerist()]
    cortesia, ultima = Cortesia(), {}
    async with httpx.AsyncClient(headers={"User-Agent": CFG.user_agent}) as client:
        while True:
            t0 = time.time()
            p = await pool()
            async with p.acquire() as conn:
                try:
                    log.info("ronda: %s", await ronda(conn, client, adaptadores, cortesia, ultima))
                except Exception:
                    log.exception("ronda fallida")
            await asyncio.sleep(max(30, cada_min * 60 - (time.time() - t0)))


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(message)s")
    asyncio.run(bucle())
