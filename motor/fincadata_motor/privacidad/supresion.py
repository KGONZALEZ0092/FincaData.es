"""Derecho de supresión y oposición desde fincadata.es/privacidad, con verificación por SMS.

1. El particular escribe su teléfono → se envía un código de 6 cifras por SMS (el teléfono no se guarda:
   solo su huella SHA-256 y la del código, que caduca a los 15 minutos; máximo 5 intentos).
2. Introduce el código → su huella entra en registro_exclusiones_robinson como 'supresion_fincadata':
   el trigger borra al momento el teléfono cifrado de todos los anuncios y bloquea cualquier contacto futuro.
Se responde lo mismo exista o no el teléfono en nuestros datos (no revela si lo teníamos).
"""
from __future__ import annotations

import hashlib
import secrets

import httpx

from ..config import CFG
from ..normalizacion import normalizar_telefono, sha256_telefono

MAX_INTENTOS = 5
MAX_SOLICITUDES_HORA = 3


class SupresionError(Exception):
    pass


def _h(codigo: str) -> str:
    return hashlib.sha256(codigo.encode()).hexdigest()


async def enviar_sms(client: httpx.AsyncClient, tel: str, texto: str) -> None:
    """Proveedor genérico por webhook (Twilio, MessageBird, Altiria... a través de una función propia)."""
    if not CFG.sms_webhook_url:
        raise SupresionError("El envío de SMS no está configurado")
    r = await client.post(CFG.sms_webhook_url, json={"to": tel, "text": texto},
                          headers={"Authorization": f"Bearer {CFG.sms_webhook_token}"}, timeout=20)
    r.raise_for_status()


async def solicitar(conn, client: httpx.AsyncClient, telefono: str, ip: str | None) -> str:
    tel = normalizar_telefono(telefono)
    if not tel:
        raise SupresionError("Escribe un teléfono español válido")
    sha = sha256_telefono(tel)
    recientes = await conn.fetchval(
        "select count(*) from motor.solicitudes_supresion where telefono_sha256 = $1 and creada > now() - interval '1 hour'", sha)
    por_ip = await conn.fetchval(
        "select count(*) from motor.solicitudes_supresion where ip = $1::inet and creada > now() - interval '1 hour'", ip) if ip else 0
    if recientes >= MAX_SOLICITUDES_HORA or por_ip >= 10:
        raise SupresionError("Demasiadas solicitudes. Inténtalo dentro de una hora")
    codigo = f"{secrets.randbelow(10**6):06d}"
    sid = await conn.fetchval(
        "insert into motor.solicitudes_supresion (telefono_sha256, codigo_sha256, ip) values ($1, $2, $3::inet) returning id",
        sha, _h(codigo), ip)
    await enviar_sms(client, tel, f"FincaData: tu código para dejar de recibir contactos es {codigo}. Caduca en 15 minutos.")
    return str(sid)


async def confirmar(conn, solicitud_id: str, codigo: str) -> None:
    async with conn.transaction():
        s = await conn.fetchrow("select * from motor.solicitudes_supresion where id = $1::uuid for update", solicitud_id)
        if not s or s["verificada"] or s["expira"] < await conn.fetchval("select now()"):
            raise SupresionError("La solicitud ha caducado. Pide un código nuevo")
        if s["intentos"] >= MAX_INTENTOS:
            raise SupresionError("Demasiados intentos. Pide un código nuevo")
        await conn.execute("update motor.solicitudes_supresion set intentos = intentos + 1 where id = $1", s["id"])
        if not secrets.compare_digest(_h(codigo.strip()), s["codigo_sha256"]):
            raise SupresionError("Código incorrecto")
        await conn.execute("update motor.solicitudes_supresion set verificada = now() where id = $1", s["id"])
        await conn.execute(
            """insert into motor.registro_exclusiones_robinson (telefono_sha256, origen) values ($1, 'supresion_fincadata')
               on conflict (telefono_sha256) do update set origen = 'supresion_fincadata', fecha_actualizacion = now()""",
            s["telefono_sha256"])
