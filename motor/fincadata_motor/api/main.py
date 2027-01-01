"""API mínima del motor para fincadata.es.

Arranque:  uvicorn fincadata_motor.api.main:app --host 0.0.0.0 --port 8080
Todas las rutas (salvo salud y privacidad) piden la sesión de Supabase del agente.
"""
from __future__ import annotations

import ipaddress
import json
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from ..config import CFG
from ..db import cerrar, pool
from ..privacidad.acceso import AccesoDenegado, desbloquear_contacto
from ..privacidad.supresion import SupresionError, confirmar, solicitar
from .auth import Usuario, usuario_actual


@asynccontextmanager
async def vida(app: FastAPI):
    app.state.http = httpx.AsyncClient()
    yield
    await app.state.http.aclose()
    await cerrar()


app = FastAPI(title="FincaData · motor de anuncios", version="0.1.0", lifespan=vida)
app.add_middleware(CORSMiddleware, allow_origins=list(CFG.cors_origins), allow_methods=["GET", "POST", "DELETE"],
                   allow_headers=["Authorization", "Content-Type"], max_age=600)
U = Annotated[Usuario, Depends(usuario_actual)]


async def conn():
    p = await pool()
    async with p.acquire() as c:
        yield c


C = Annotated[object, Depends(conn)]


def ip_de(req: Request) -> str | None:
    """IP del cliente (la primera de X-Forwarded-For si hay proxy delante). Si no es una IP válida, None."""
    fwd = req.headers.get("x-forwarded-for", "")
    cand = fwd.split(",")[0].strip() if fwd else (req.client.host if req.client else "")
    try:
        return str(ipaddress.ip_address(cand))
    except ValueError:
        return None


async def agencia_de(c, usuario_id: str, agencia_id: str | None) -> str:
    if agencia_id:
        ok = await c.fetchval("select 1 from public.agency_members where agency_id = $1::uuid and user_id = $2::uuid", agencia_id, usuario_id)
        if not ok:
            raise HTTPException(403, "No perteneces a esa agencia")
        return agencia_id
    a = await c.fetchval("select agency_id::text from public.agency_members where user_id = $1::uuid order by created_at limit 1", usuario_id)
    if not a:
        raise HTTPException(403, "Tu usuario no está en ninguna agencia")
    return a


def fila_inmueble(r) -> dict:
    d = dict(r)
    for k in ("primera_deteccion", "ultima_actividad"):
        if d.get(k):
            d[k] = d[k].isoformat()
    for k in ("candidatas_catastro", "ultima_variacion"):
        if isinstance(d.get(k), str):
            d[k] = json.loads(d[k])
    d.pop("geom", None)
    d.pop("phash_principal", None)
    return d


# ---------------------------------------------------------------- salud
@app.get("/api/v1/salud")
async def salud(c: C):
    n = await c.fetchval("select count(*) from motor.inmuebles_unicos where estado = 'activo'")
    return {"ok": True, "inmuebles_activos": n}


# ---------------------------------------------------------------- inmuebles
COLS = """i.*, st_y(i.geom) as lat, st_x(i.geom) as lng,
  extract(epoch from now() - i.primera_deteccion)::bigint / 60 as minutos_mercado,
  extract(day from now() - i.primera_deteccion)::int as dias_mercado,
  (select count(distinct coalesce(a.nombre_agencia, a.fuente)) from motor.anuncios_fuente a
    where a.inmueble_id = i.id and a.estado = 'activo' and a.tipo_anunciante = 'agencia') as n_agencias,
  (select json_build_object('antes', h.precio_anterior, 'ahora', h.precio_nuevo, 'pct', h.variacion_pct, 'fecha', h.fecha)
     from motor.historial_precios h where h.inmueble_id = i.id and h.variacion_pct is not null order by h.fecha desc limit 1) as ultima_variacion"""


@app.get("/api/v1/inmuebles/recientes")
async def recientes(c: C, u: U, s: float, w: float, n: float, e: float,
                    horas: int = Query(48, le=24 * 30), operacion: str = "venta", solo_particulares: bool = False,
                    limite: int = Query(150, le=500)):
    rows = await c.fetch(
        f"""select {COLS} from motor.inmuebles_unicos i
             where i.estado = 'activo' and i.operacion = $5
               and i.geom && st_makeenvelope($2, $1, $4, $3, 4326)
               and i.primera_deteccion > now() - make_interval(hours => $6)
               and (not $7 or i.tiene_particular)
             order by i.primera_deteccion desc limit $8""", s, w, n, e, operacion, horas, solo_particulares, limite)
    return [fila_inmueble(r) for r in rows]


@app.get("/api/v1/inmuebles/{inmueble_id}")
async def inmueble(inmueble_id: int, c: C, u: U):
    r = await c.fetchrow(f"select {COLS} from motor.inmuebles_unicos i where i.id = $1", inmueble_id)
    if not r:
        raise HTTPException(404, "No encontrado")
    d = fila_inmueble(r)
    d["anuncios"] = [dict(x) | {"primera_deteccion": x["primera_deteccion"].isoformat()} for x in await c.fetch(
        """select id, fuente, url, precio, tipo_anunciante, motivo_clasificacion, nombre_agencia, estado, primera_deteccion,
                  (estado_rgpd = 'apto_contacto' and telefono_cifrado is not null and tipo_anunciante <> 'agencia') as contacto_disponible
             from motor.anuncios_fuente where inmueble_id = $1 order by primera_deteccion""", inmueble_id)]
    d["historial_precios"] = [{"fecha": x["fecha"].isoformat(), "precio": x["precio_nuevo"], "pct": float(x["variacion_pct"]) if x["variacion_pct"] is not None else None}
                              for x in await c.fetch("select fecha, precio_nuevo, variacion_pct from motor.historial_precios where inmueble_id = $1 order by fecha", inmueble_id)]
    return d


@app.get("/api/v1/captacion/por-parcela/{refcat}")
async def por_parcela(refcat: str, c: C, u: U):
    """Inmuebles anunciados cuya parcela probable (o una de sus 3 candidatas) es esta: alimenta la tarjeta de la ficha."""
    rc = refcat.strip().upper()[:14]
    rows = await c.fetch(
        f"""select {COLS} from motor.inmuebles_unicos i
             where i.estado = 'activo' and (i.referencia_catastral_probable = $1 or i.candidatas_catastro @> $2::jsonb)
             order by (i.referencia_catastral_probable = $1) desc, i.primera_deteccion desc limit 10""",
        rc, json.dumps([{"refcat": rc}]))
    return [fila_inmueble(r) for r in rows]


@app.get("/api/v1/mapa/inmuebles")
async def mapa(c: C, u: U, s: float, w: float, n: float, e: float, operacion: str = "venta"):
    rows = await c.fetch(
        """select id, st_y(geom) lat, st_x(geom) lng, precio_actual, tiene_particular, n_fuentes, referencia_catastral_probable
             from motor.inmuebles_unicos where estado = 'activo' and operacion = $5 and geom && st_makeenvelope($2, $1, $4, $3, 4326)
             limit 3000""", s, w, n, e, operacion)
    return {"type": "FeatureCollection", "features": [
        {"type": "Feature", "geometry": {"type": "Point", "coordinates": [r["lng"], r["lat"]]},
         "properties": {k: r[k] for k in ("id", "precio_actual", "tiene_particular", "n_fuentes", "referencia_catastral_probable")}}
        for r in rows]}


# ---------------------------------------------------------------- RGPD: contrato y desbloqueo
class ContratoIn(BaseModel):
    agencia_id: str | None = None
    version: str
    acepto: bool


@app.post("/api/v1/agencias/contrato")
async def aceptar_contrato(body: ContratoIn, req: Request, c: C, u: U):
    if not body.acepto or body.version != CFG.contrato_version:
        raise HTTPException(400, f"Hay que aceptar la versión vigente ({CFG.contrato_version})")
    ag = await agencia_de(c, u.id, body.agencia_id)
    duena = await c.fetchval("select 1 from public.agency_members where agency_id = $1::uuid and user_id = $2::uuid and role = 'owner'", ag, u.id)
    if not duena:
        raise HTTPException(403, "Solo la persona responsable de la agencia puede aceptar el contrato")
    await c.execute(
        """insert into motor.agencias_cumplimiento (agencia_id, contrato_version, contrato_aceptado, contrato_aceptado_por, contrato_ip)
           values ($1::uuid, $2, now(), $3::uuid, $4::inet)
           on conflict (agencia_id) do update set contrato_version = excluded.contrato_version, contrato_aceptado = now(),
             contrato_aceptado_por = excluded.contrato_aceptado_por, contrato_ip = excluded.contrato_ip""",
        ag, body.version, u.id, ip_de(req))
    return {"ok": True, "version": body.version}


class DesbloqueoIn(BaseModel):
    agencia_id: str | None = None


@app.post("/api/v1/prospeccion/desbloquear-contacto/{anuncio_id}")
async def desbloquear(anuncio_id: int, req: Request, c: C, u: U, body: DesbloqueoIn | None = None):
    ag = await agencia_de(c, u.id, body.agencia_id if body else None)
    try:
        d = await desbloquear_contacto(c, u.id, ag, anuncio_id, ip_de(req), req.headers.get("user-agent"))
    except AccesoDenegado as e:
        raise HTTPException(e.codigo, e.motivo) from None
    return {"telefono": d.telefono, "whatsapp": f"https://wa.me/{d.telefono.lstrip('+')}",
            "origen": {"fuente": d.fuente, "url": d.url, "fecha_captura": d.fecha_captura},
            "aviso_art14": d.aviso_art14, "base_legitimadora": d.base_legitimadora}


# ---------------------------------------------------------------- RGPD: supresión (público, sin sesión)
class SupresionIn(BaseModel):
    telefono: str = Field(min_length=9, max_length=20)


class ConfirmacionIn(BaseModel):
    solicitud_id: str
    codigo: str = Field(min_length=6, max_length=6)


@app.post("/api/v1/privacidad/solicitar-supresion")
async def solicitar_supresion(body: SupresionIn, req: Request, c: C):
    try:
        sid = await solicitar(c, req.app.state.http, body.telefono, ip_de(req))
    except SupresionError as e:
        raise HTTPException(400, str(e)) from None
    return {"solicitud_id": sid, "mensaje": "Te hemos enviado un código por SMS. Caduca en 15 minutos."}


@app.post("/api/v1/privacidad/confirmar-supresion")
async def confirmar_supresion(body: ConfirmacionIn, c: C):
    try:
        await confirmar(c, body.solicitud_id, body.codigo)
    except SupresionError as e:
        raise HTTPException(400, str(e)) from None
    return {"ok": True, "mensaje": "Listo. Tu teléfono queda bloqueado en FincaData: ninguna agencia podrá verlo ni recibir alertas con él."}


# ---------------------------------------------------------------- vigilancias (alertas)
class VigilanciaIn(BaseModel):
    agencia_id: str | None = None
    codigos_postales: list[str] = Field(min_length=1, max_length=60)
    operacion: str = "venta"
    solo_particulares: bool = True
    bajada_min_pct: float = Field(5, ge=1, le=50)
    dias_quemado: int = Field(150, ge=30, le=730)
    canal: str = Field("telegram", pattern="^(telegram|whatsapp|webhook)$")
    destino: str = Field(min_length=3, max_length=300)


@app.get("/api/v1/vigilancias")
async def listar_vigilancias(c: C, u: U):
    rows = await c.fetch("""select v.* from motor.vigilancias v where v.agencia_id in
                              (select agency_id from public.agency_members where user_id = $1::uuid) order by v.creado desc""", u.id)
    return [dict(r) | {"creado": r["creado"].isoformat(), "agencia_id": str(r["agencia_id"]), "usuario_id": str(r["usuario_id"]) if r["usuario_id"] else None} for r in rows]


@app.post("/api/v1/vigilancias")
async def crear_vigilancia(body: VigilanciaIn, c: C, u: U):
    ag = await agencia_de(c, u.id, body.agencia_id)
    cps = sorted({cp.strip()[:5] for cp in body.codigos_postales if cp.strip().isdigit()})
    if not cps:
        raise HTTPException(400, "Indica códigos postales válidos")
    if body.canal == "webhook" and not body.destino.startswith("https://"):
        raise HTTPException(400, "El webhook debe ser https")
    vid = await c.fetchval(
        """insert into motor.vigilancias (agencia_id, usuario_id, codigos_postales, operacion, solo_particulares, bajada_min_pct, dias_quemado, canal, destino)
           values ($1::uuid, $2::uuid, $3::char(5)[], $4, $5, $6, $7, $8, $9) returning id""",
        ag, u.id, cps, body.operacion, body.solo_particulares, body.bajada_min_pct, body.dias_quemado, body.canal, body.destino)
    return {"id": vid}


@app.delete("/api/v1/vigilancias/{vid}")
async def borrar_vigilancia(vid: int, c: C, u: U):
    n = await c.execute("""delete from motor.vigilancias where id = $1 and agencia_id in
                             (select agency_id from public.agency_members where user_id = $2::uuid)""", vid, u.id)
    if n.endswith(" 0"):
        raise HTTPException(404, "No encontrada")
    return {"ok": True}


# ---------------------------------------------------------------- feeds XML de la agencia
class FeedIn(BaseModel):
    agencia_id: str | None = None
    url_feed: str = Field(pattern=r"^https://")
    formato: str = Field("auto", pattern="^(kyero|idealista|inmovilla|witei|auto)$")


@app.post("/api/v1/fuentes-xml")
async def alta_feed(body: FeedIn, c: C, u: U):
    ag = await agencia_de(c, u.id, body.agencia_id)
    nombre = await c.fetchval("select name from public.agencies where id = $1::uuid", ag)
    fid = await c.fetchval(
        """insert into motor.fuentes_xml_agencias (agencia_id, nombre_agencia, url_feed, formato) values ($1::uuid, $2, $3, $4)
           on conflict (url_feed) do update set activo = true, formato = excluded.formato returning id""",
        ag, nombre, body.url_feed, body.formato)
    return {"id": fid, "mensaje": "Feed guardado: se leerá en la próxima ronda (cada 6 horas)"}
