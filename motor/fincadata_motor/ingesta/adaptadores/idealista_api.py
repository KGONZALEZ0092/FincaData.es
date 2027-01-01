"""API oficial de idealista (https://developers.idealista.com). Requiere clave y secreto propios.

Ojo con la cuota: el acceso gratuito suele ser de pocas peticiones al mes. Con IDEALISTA_MAX_MES se
limita el gasto; el monitor reparte las peticiones entre las zonas vigiladas.
"""
from __future__ import annotations

import base64
import os
import time

from ...modelos import Anuncio
from ...normalizacion import codigo_postal, decimal, entero
from .base import Adaptador, Zona

TOKEN_URL = "https://api.idealista.com/oauth/token"
SEARCH_URL = "https://api.idealista.com/3.5/es/search"


class IdealistaAPI(Adaptador):
    nombre = "idealista_api"
    intervalo_min = int(os.environ.get("IDEALISTA_INTERVALO_MIN", "20"))
    espera_entre_peticiones_s = 1.5

    def __init__(self) -> None:
        self.key = os.environ.get("IDEALISTA_API_KEY", "")
        self.secret = os.environ.get("IDEALISTA_API_SECRET", "")
        self._token: tuple[str, float] | None = None

    def disponible(self) -> bool:
        return bool(self.key and self.secret)

    async def _bearer(self, client) -> str:
        if self._token and self._token[1] > time.time() + 60:
            return self._token[0]
        basic = base64.b64encode(f"{self.key}:{self.secret}".encode()).decode()
        r = await client.post(TOKEN_URL, data={"grant_type": "client_credentials", "scope": "read"},
                              headers={"Authorization": f"Basic {basic}"}, timeout=30)
        r.raise_for_status()
        j = r.json()
        self._token = (j["access_token"], time.time() + int(j.get("expires_in", 3600)))
        return self._token[0]

    async def recientes(self, client, zona: Zona, pagina: int) -> list[Anuncio]:
        tok = await self._bearer(client)
        params = {"operation": "sale", "propertyType": "homes", "center": f"{zona.lat:.6f},{zona.lng:.6f}",
                  "distance": str(zona.radio_m), "order": "publicationDate", "sort": "desc",
                  "maxItems": "50", "numPage": str(pagina), "locale": "es"}
        r = await client.post(SEARCH_URL, data=params, headers={"Authorization": f"Bearer {tok}"}, timeout=30)
        r.raise_for_status()
        out = []
        for e in r.json().get("elementList", []):
            contacto = e.get("contactInfo") or {}
            tel = (contacto.get("phone1") or {}).get("phoneNumber") if isinstance(contacto.get("phone1"), dict) else contacto.get("phone1")
            es_prof = (contacto.get("userType") or "").lower() in ("professional", "developer")
            out.append(Anuncio(
                fuente=self.nombre, id_externo=str(e["propertyCode"]), operacion="venta",
                url=e.get("url"), titulo=e.get("suggestedTexts", {}).get("title"), descripcion=e.get("description"),
                precio=entero(e.get("price")), superficie_m2=decimal(e.get("size")),
                habitaciones=entero(e.get("rooms")), banos=entero(e.get("bathrooms")), planta=e.get("floor"),
                codigo_postal=codigo_postal(e.get("postalCode")) or zona.codigo_postal, municipio=e.get("municipality"),
                lat=decimal(e.get("latitude")), lng=decimal(e.get("longitude")),
                precision_m=30 if e.get("showAddress") else 120,
                foto_principal_url=e.get("thumbnail"), telefono=tel,
                nombre_agencia=(contacto.get("commercialName") or "agencia") if es_prof else None,
            ))
        return out
