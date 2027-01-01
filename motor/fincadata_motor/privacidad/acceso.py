"""Desbloqueo auditado del teléfono de un anunciante particular.

Condiciones (todas):
  1. El usuario pertenece a la agencia y la agencia tiene la suscripción activa.
  2. La agencia ha aceptado la versión vigente del contrato de encargado/corresponsable del tratamiento.
  3. El anuncio está activo y su estado RGPD es 'apto_contacto'.
  4. Se vuelve a comprobar en el momento la Lista Robinson/oposición (por si entró después).
  5. No se supera el límite diario de desbloqueos de la agencia.
Cada intento, aceptado o denegado, queda en log_accesos_contacto (que no se puede editar ni borrar).
"""
from __future__ import annotations

import os
from dataclasses import dataclass

from ..config import CFG
from .cifrado import descifrar
from .robinson import verificar_apto_prospeccion

BASE_LEGITIMADORA = ("Interés legítimo (art. 6.1.f RGPD) de la agencia en contactar con quien anuncia públicamente "
                     "la venta o alquiler de un inmueble, para ofrecer servicios de intermediación (prospección comercial B2C "
                     "directa, con derecho de oposición)")
EXIGIR_SUSCRIPCION = os.environ.get("MOTOR_EXIGIR_SUSCRIPCION", "1") != "0"


class AccesoDenegado(Exception):
    def __init__(self, codigo: int, motivo: str):
        super().__init__(motivo)
        self.codigo, self.motivo = codigo, motivo


@dataclass
class Desbloqueo:
    telefono: str
    fuente: str
    url: str | None
    fecha_captura: str | None
    aviso_art14: str
    base_legitimadora: str


async def _log(conn, agencia_id, usuario_id, anuncio_id, accion, motivo, ip, ua):
    await conn.execute(
        """insert into motor.log_accesos_contacto (agencia_id, usuario_id, anuncio_fuente_id, accion, motivo_denegacion, base_legitimadora, ip, user_agent)
           values ($1, $2, $3, $4, $5, $6, $7::inet, $8)""",
        agencia_id, usuario_id, anuncio_id, accion, motivo, BASE_LEGITIMADORA, ip, (ua or "")[:300])


async def comprobar_agencia(conn, usuario_id, agencia_id) -> None:
    miembro = await conn.fetchval("select 1 from public.agency_members where agency_id = $1 and user_id = $2", agencia_id, usuario_id)
    if not miembro:
        raise AccesoDenegado(403, "No perteneces a esa agencia")
    if EXIGIR_SUSCRIPCION:
        activa = await conn.fetchval(
            """select exists (select 1 from public.agencies a join public.subscriptions s on s.user_id = a.owner_id
                 where a.id = $1 and s.status in ('active', 'trialing') and s.plan in ('pro', 'agencia')
                   and (s.current_period_end is null or s.current_period_end > now()))""", agencia_id)
        if not activa:
            raise AccesoDenegado(402, "La agencia no tiene una suscripción activa")
    c = await conn.fetchrow("select contrato_version, contrato_aceptado from motor.agencias_cumplimiento where agencia_id = $1", agencia_id)
    if not c or not c["contrato_aceptado"] or c["contrato_version"] != CFG.contrato_version:
        raise AccesoDenegado(428, "Falta aceptar el contrato de corresponsabilidad del tratamiento (versión vigente)")


async def desbloquear_contacto(conn, usuario_id, agencia_id, anuncio_id: int, ip: str | None, ua: str | None) -> Desbloqueo:
    try:
        async with conn.transaction():
            await comprobar_agencia(conn, usuario_id, agencia_id)
            a = await conn.fetchrow(
                """select id, fuente, url, estado, estado_rgpd, telefono_cifrado, fecha_captura_contacto, tipo_anunciante
                     from motor.anuncios_fuente where id = $1 for update""", anuncio_id)
            if not a:
                raise AccesoDenegado(404, "Anuncio no encontrado")
            if a["estado"] != "activo":
                raise AccesoDenegado(410, "El anuncio ya no está activo")
            if a["tipo_anunciante"] == "agencia":
                raise AccesoDenegado(409, "Lo publica una agencia: contacta a través del anuncio")
            if a["estado_rgpd"] != "apto_contacto" or not a["telefono_cifrado"]:
                raise AccesoDenegado(451, {"bloqueado_robinson": "Teléfono inscrito en la Lista Robinson",
                                           "baja_solicitada": "El titular ha pedido que no se le contacte",
                                           "anonimizado": "El dato de contacto ya no se conserva"}.get(a["estado_rgpd"], "Contacto no verificado todavía"))
            tel = descifrar(a["telefono_cifrado"])
            ok, motivo = await verificar_apto_prospeccion(conn, tel)
            if not ok:
                raise AccesoDenegado(451, f"No se puede contactar: {motivo}")
            hoy = await conn.fetchval(
                """select count(*) from motor.log_accesos_contacto where agencia_id = $1 and accion = 'desbloqueo'
                     and fecha_utc > (now() at time zone 'utc') - interval '1 day'""", agencia_id)
            limite = await conn.fetchval("select limite_desbloqueos_dia from motor.agencias_cumplimiento where agencia_id = $1", agencia_id) or 30
            if hoy >= limite:
                raise AccesoDenegado(429, f"Límite de {limite} desbloqueos al día alcanzado")
            await _log(conn, agencia_id, usuario_id, anuncio_id, "desbloqueo", None, ip, ua)
    except AccesoDenegado as e:
        # Fuera de la transacción deshecha: el intento denegado también queda registrado
        if e.codigo != 404:
            await _log(conn, agencia_id, usuario_id, anuncio_id, "denegado", e.motivo, ip, ua)
        raise
    fecha = a["fecha_captura_contacto"].strftime("%d/%m/%Y") if a["fecha_captura_contacto"] else None
    origen = "anuncio publicado" + (f" en {a['url'].split('/')[2]}" if a["url"] and "//" in a["url"] else "")
    aviso = (f"Obtuvimos su teléfono del {origen}" + (f" el {fecha}" if fecha else "") +
             ". Le llamo de [AGENCIA] para ofrecerle nuestros servicios. Puede oponerse ahora o en fincadata.es/privacidad "
             "y no volveremos a contactarle.")
    return Desbloqueo(tel, a["fuente"], a["url"], fecha, aviso, BASE_LEGITIMADORA)
