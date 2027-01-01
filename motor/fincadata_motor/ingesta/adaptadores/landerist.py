"""Datos abiertos de Landerist (CC BY 4.0) ya publicados por FincaData en /data/oferta (se actualizan cada noche).

No hay teléfonos ni descripciones (la licencia y el origen no los incluyen): sirve para detectar
anuncios nuevos, bajas y bajadas de precio de webs de inmobiliarias del AMB.
"""
from __future__ import annotations

import math
import os

from ...modelos import Anuncio
from .base import Adaptador, Zona

BASE = os.environ.get("FINCADATA_DATA_URL", "https://fincadata.es/data/oferta")
KINDS = ["vivienda", "terreno", "local", "oficina", "nave", "garaje", "edificio", "trastero"]


class Landerist(Adaptador):
    nombre = "landerist"
    intervalo_min = 360              # la fuente cambia una vez al día
    paginas = 1
    espera_entre_peticiones_s = 0.5

    def __init__(self) -> None:
        self._meta: dict | None = None
        self._vistas: set[str] = set()

    async def _tesela(self, client, la2: int, lo2: int) -> list[dict]:
        if self._meta is None:
            self._meta = (await client.get(f"{BASE}/meta.json", timeout=60)).json()
        k = f"c_{la2}_{lo2}"
        r = await client.get(f"{BASE}/{k}.json", timeout=120)
        if r.status_code == 404:
            return []
        r.raise_for_status()
        j = r.json()
        campos = self._meta.get("campos") or j.get("campos")
        filas = j.get("r") or []
        campos = j.get("c") or campos
        return [dict(zip(campos, f, strict=False)) for f in filas] if campos and isinstance(filas, list) else []

    async def recientes(self, client, zona: Zona, pagina: int) -> list[Anuncio]:
        la2, lo2 = math.floor(zona.lat * 2), math.floor(zona.lng * 2)
        k = f"{la2}_{lo2}"
        if k in self._vistas:          # una tesela cubre muchas zonas: se lee una vez por ronda
            return []
        self._vistas.add(k)
        hosts = (self._meta or {}).get("hosts") or []
        out = []
        for o in await self._tesela(client, la2, lo2):
            if o.get("until"):
                continue
            host = hosts[o["host"]] if isinstance(o.get("host"), int) and o["host"] < len(hosts) else o.get("host")
            out.append(Anuncio(
                fuente=self.nombre, id_externo=f"{host}{o.get('path')}", url=f"https://{host}{o.get('path')}",
                operacion="alquiler" if o.get("op") in (1, "rent") else "venta",
                tipo=KINDS[o["k"]] if isinstance(o.get("k"), int) and o["k"] < len(KINDS) else "vivienda",
                precio=o.get("price"), superficie_m2=o.get("m2"), habitaciones=o.get("beds"), banos=o.get("baths"),
                lat=o.get("lat"), lng=o.get("lng"), precision_m=250 if o.get("approx") else 60, nombre_agencia=host,
            ))
        return out

    def nueva_ronda(self) -> None:
        self._vistas.clear()
        self._meta = None
