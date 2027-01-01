"""Alertas de captación en tiempo real (Telegram, WhatsApp Business Cloud API o webhook propio).

Se disparan en el mismo momento en que el monitor o el feed guardan el anuncio (menos de 2 minutos
desde que aparece en la fuente, según la frecuencia de esa fuente):
  · particular_nuevo: particular real (no agencia) nuevo en un código postal vigilado;
  · bajada_precio:    el inmueble baja más del % configurado (por defecto 5 %);
  · quemado:          lleva más de N días en el mercado (por defecto 150). Se revisa cada hora.
Cada alerta se envía una sola vez por vigilancia (tabla alertas_enviadas). El mensaje nunca lleva el
teléfono del anunciante: el agente lo desbloquea en FincaData, donde queda registrado (RGPD).
"""
from __future__ import annotations

import asyncio
import logging

import httpx

from .config import CFG

log = logging.getLogger("fincadata.alertas")
WEB = "https://fincadata.es"

SQL_INMUEBLE = """
select i.id, i.codigo_postal, i.operacion, i.tipo, i.precio_actual, i.superficie_m2, i.habitaciones, i.municipio,
       i.referencia_catastral_probable as refcat, i.confianza_catastral as conf, i.tiene_particular, i.n_fuentes,
       extract(day from now() - i.primera_deteccion)::int as dias,
       st_y(i.geom) as lat, st_x(i.geom) as lng
  from motor.inmuebles_unicos i where i.id = $1
"""


def _eur(n) -> str:
    return f"{int(n):,} €".replace(",", ".") if n else "—"


def texto_alerta(tipo: str, i: dict, extra: dict) -> str:
    base = f"{i['tipo'].capitalize()} en {i['municipio'] or i['codigo_postal'] or 'tu zona'}"
    datos = " · ".join(x for x in (_eur(i["precio_actual"]), f"{i['superficie_m2']:.0f} m²" if i["superficie_m2"] else "",
                                    f"{i['habitaciones']} hab." if i["habitaciones"] else "") if x)
    parcela = f"\nParcela probable: {i['refcat']} ({i['conf']} %)" if i["refcat"] else ""
    enlace = f"\n{WEB}/?inmueble={i['id']}"
    if tipo == "particular_nuevo":
        return f"🟢 Particular nuevo · CP {i['codigo_postal']}\n{base}\n{datos}{parcela}{enlace}"
    if tipo == "bajada_precio":
        return f"📉 Bajada de {extra['pct']:.1f} % ({_eur(extra['antes'])} → {_eur(i['precio_actual'])})\n{base}\n{datos}{parcela}{enlace}"
    return f"⏳ {i['dias']} días en el mercado\n{base}\n{datos}{parcela}{enlace}"


async def enviar(client: httpx.AsyncClient, canal: str, destino: str, texto: str, payload: dict) -> str:
    try:
        if canal == "telegram":
            if not CFG.telegram_token:
                return "sin TELEGRAM_BOT_TOKEN"
            r = await client.post(f"https://api.telegram.org/bot{CFG.telegram_token}/sendMessage",
                                  json={"chat_id": destino, "text": texto, "disable_web_page_preview": True}, timeout=15)
        elif canal == "whatsapp":
            if not (CFG.whatsapp_token and CFG.whatsapp_phone_id):
                return "sin credenciales de WhatsApp"
            # Fuera de la ventana de 24 h, WhatsApp exige una plantilla aprobada: se usa la plantilla «alerta_captacion»
            r = await client.post(f"https://graph.facebook.com/v21.0/{CFG.whatsapp_phone_id}/messages",
                                  headers={"Authorization": f"Bearer {CFG.whatsapp_token}"},
                                  json={"messaging_product": "whatsapp", "to": destino, "type": "template",
                                        "template": {"name": "alerta_captacion", "language": {"code": "es"},
                                                     "components": [{"type": "body", "parameters": [{"type": "text", "text": texto[:1000]}]}]}},
                                  timeout=15)
        else:
            r = await client.post(destino, json=payload, timeout=15)
        return f"http {r.status_code}"
    except httpx.HTTPError as e:
        return f"error: {e}"[:200]


async def _disparar(conn, client, tipo: str, inmueble: dict, clave: str, extra: dict | None = None) -> int:
    extra = extra or {}
    vigs = await conn.fetch(
        "select * from motor.vigilancias where activo and operacion = $1 and $2 = any(codigos_postales)",
        inmueble["operacion"], inmueble["codigo_postal"])
    n = 0
    for v in vigs:
        if tipo == "bajada_precio" and extra.get("pct", 0) < float(v["bajada_min_pct"]):
            continue
        if tipo == "quemado" and inmueble["dias"] < v["dias_quemado"]:
            continue
        if tipo != "particular_nuevo" and v["solo_particulares"] and not inmueble["tiene_particular"]:
            continue
        nueva = await conn.fetchval(
            """insert into motor.alertas_enviadas (vigilancia_id, inmueble_id, tipo, clave) values ($1, $2, $3, $4)
               on conflict do nothing returning id""", v["id"], inmueble["id"], tipo, clave)
        if not nueva:
            continue                       # ya avisada
        texto = texto_alerta(tipo, inmueble, extra)
        payload = {"tipo": tipo, "inmueble": {k: inmueble[k] for k in ("id", "codigo_postal", "precio_actual", "superficie_m2",
                                                                          "habitaciones", "refcat", "conf", "dias", "lat", "lng")},
                   "texto": texto, **extra}
        res = await enviar(client, v["canal"], v["destino"], texto, payload)
        await conn.execute("update motor.alertas_enviadas set resultado = $2 where id = $1", nueva, res)
        n += 1
    return n


async def procesar_resultado(conn, client: httpx.AsyncClient, res) -> int:
    """Llamado justo después de guardar cada anuncio."""
    if not res.inmueble_id:
        return 0
    row = await conn.fetchrow(SQL_INMUEBLE, res.inmueble_id)
    if not row or not row["codigo_postal"]:
        return 0
    i = dict(row)
    n = 0
    if res.nuevo and res.tipo_anunciante == "particular" and not res.unido_a_existente:
        n += await _disparar(conn, client, "particular_nuevo", i, "nuevo")
    if res.precio_anterior and i["precio_actual"] and i["precio_actual"] < res.precio_anterior:
        pct = (res.precio_anterior - i["precio_actual"]) * 100 / res.precio_anterior
        if pct > 0:
            n += await _disparar(conn, client, "bajada_precio", i, str(i["precio_actual"]), {"pct": round(pct, 1), "antes": res.precio_anterior})
    return n


async def revisar_quemados(conn, client: httpx.AsyncClient) -> int:
    """Cada hora: inmuebles activos que cruzan el umbral de días de alguna vigilancia."""
    minimo = await conn.fetchval("select min(dias_quemado) from motor.vigilancias where activo") or 150
    ids = await conn.fetch(
        """select i.id from motor.inmuebles_unicos i where i.estado = 'activo' and i.codigo_postal is not null
             and i.primera_deteccion < now() - make_interval(days => $1)""", int(minimo))
    n = 0
    for r in ids:
        row = await conn.fetchrow(SQL_INMUEBLE, r["id"])
        n += await _disparar(conn, client, "quemado", dict(row), "quemado")
    return n


async def _main() -> None:
    from .db import cerrar, pool
    p = await pool()
    async with httpx.AsyncClient() as client, p.acquire() as conn:
        log.info("quemados avisados: %d", await revisar_quemados(conn, client))
    await cerrar()


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    asyncio.run(_main())
