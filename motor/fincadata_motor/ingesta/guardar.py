"""Punto de entrada común de todas las fuentes: guarda un anuncio normalizado y lo procesa.

Pasos (en una transacción por anuncio):
  1. Teléfono → huella HMAC (contar), SHA-256 (Robinson) y cifrado (solo si la fuente lo publica).
  2. Clasificación particular / agencia.
  3. Upsert en anuncios_fuente (el trigger apunta los cambios de precio).
  4. Si es nuevo o aún no tiene inmueble: buscar duplicado → unir o crear inmueble único.
  5. Si el inmueble no tiene parcela: cruce con el Catastro (top 3).
  6. Recalcular el resumen del inmueble (precio actual, nº de fuentes, si hay particular).
Devuelve qué ha pasado, para que el servicio de alertas decida si avisa.
"""
from __future__ import annotations

import json
from dataclasses import dataclass

from ..catastro_cruce import candidatas_json, cruzar_con_catastro
from ..clasificacion import clasificar_anunciante
from ..config import CFG
from ..duplicados import buscar_duplicado, phash_bits
from ..modelos import Anuncio
from ..normalizacion import hmac_telefono, normalizar_telefono, sha256_telefono


@dataclass
class Resultado:
    anuncio_id: int
    inmueble_id: int | None
    nuevo: bool
    precio_anterior: int | None
    tipo_anunciante: str
    unido_a_existente: bool


SQL_UPSERT = """
insert into motor.anuncios_fuente (fuente, id_externo, url, titulo, descripcion, operacion, tipo, precio, superficie_m2, habitaciones,
  banos, planta, codigo_postal, municipio, geom, precision_m, foto_principal_url, phash_principal, telefono_hash, telefono_sha256,
  telefono_cifrado, fecha_captura_contacto, tipo_anunciante, motivo_clasificacion, nombre_agencia, estado, ultima_verificacion)
values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,
        case when $15::float is null then null else st_setsrid(st_makepoint($16, $15), 4326) end,
        $17,$18,$19::bit(64),$20,$21,$22, case when $22::text is null then null else now() end, $23,$24,$25,'activo', now())
on conflict (fuente, id_externo) do update set
  url = excluded.url, titulo = excluded.titulo, descripcion = excluded.descripcion, precio = excluded.precio,
  superficie_m2 = coalesce(excluded.superficie_m2, anuncios_fuente.superficie_m2),
  habitaciones = coalesce(excluded.habitaciones, anuncios_fuente.habitaciones),
  banos = coalesce(excluded.banos, anuncios_fuente.banos), planta = coalesce(excluded.planta, anuncios_fuente.planta),
  codigo_postal = coalesce(excluded.codigo_postal, anuncios_fuente.codigo_postal),
  geom = coalesce(excluded.geom, anuncios_fuente.geom), precision_m = excluded.precision_m,
  foto_principal_url = coalesce(excluded.foto_principal_url, anuncios_fuente.foto_principal_url),
  phash_principal = coalesce(excluded.phash_principal, anuncios_fuente.phash_principal),
  telefono_hash = coalesce(excluded.telefono_hash, anuncios_fuente.telefono_hash),
  telefono_sha256 = case when anuncios_fuente.estado_rgpd in ('baja_solicitada', 'anonimizado') then anuncios_fuente.telefono_sha256
                         else coalesce(excluded.telefono_sha256, anuncios_fuente.telefono_sha256) end,
  -- Quien pidió la baja o fue anonimizado no vuelve a tener teléfono guardado
  telefono_cifrado = case when anuncios_fuente.estado_rgpd in ('baja_solicitada', 'anonimizado') then null
                          else coalesce(excluded.telefono_cifrado, anuncios_fuente.telefono_cifrado) end,
  tipo_anunciante = excluded.tipo_anunciante, motivo_clasificacion = excluded.motivo_clasificacion,
  nombre_agencia = coalesce(excluded.nombre_agencia, anuncios_fuente.nombre_agencia),
  estado = 'activo', ultima_verificacion = now()
returning id, inmueble_id, (xmax = 0) as nuevo
"""


async def _estado_rgpd_inicial(conn, sha: str | None) -> str:
    if not sha:
        return "pendiente_verificacion"
    r = await conn.fetchrow("select origen from motor.registro_exclusiones_robinson where telefono_sha256 = $1", sha)
    if not r:
        return "apto_contacto"
    return "bloqueado_robinson" if r["origen"] == "lista_robinson" else "baja_solicitada"


async def guardar_anuncio(conn, a: Anuncio) -> Resultado:
    tel = normalizar_telefono(a.telefono)
    t_hmac = hmac_telefono(tel, CFG.hmac_key) if tel else None
    t_sha = sha256_telefono(tel) if tel else None
    async with conn.transaction():
        prev = await conn.fetchrow("select id, precio, inmueble_id from motor.anuncios_fuente where fuente = $1 and id_externo = $2",
                                   a.fuente, a.id_externo)
        clasif = await clasificar_anunciante(conn, a, t_hmac)
        estado_rgpd = await _estado_rgpd_inicial(conn, t_sha)
        # Solo se guarda el número (cifrado) de particulares que no están excluidos: de las agencias no hace falta
        t_cif = None
        if tel and clasif.tipo != "agencia" and estado_rgpd == "apto_contacto":
            from ..privacidad.cifrado import cifrar
            t_cif = cifrar(tel)
        row = await conn.fetchrow(SQL_UPSERT,
                                  a.fuente, a.id_externo, a.url, a.titulo, a.descripcion, a.operacion, a.tipo, a.precio, a.superficie_m2,
                                  a.habitaciones, a.banos, a.planta, a.codigo_postal, a.municipio,
                                  a.lat if a.tiene_ubicacion else None, a.lng if a.tiene_ubicacion else None,
                                  a.precision_m, a.foto_principal_url, phash_bits(a.phash), t_hmac, t_sha, t_cif,
                                  clasif.tipo, clasif.motivo, a.nombre_agencia)
        anuncio_id, inmueble_id, nuevo = row["id"], row["inmueble_id"], row["nuevo"]
        if tel:
            await conn.execute("update motor.anuncios_fuente set estado_rgpd = $2 where id = $1 and estado_rgpd not in ('baja_solicitada','anonimizado')",
                               anuncio_id, estado_rgpd)
        unido = False
        if inmueble_id is None and a.tiene_ubicacion:
            dup = await buscar_duplicado(conn, a)
            if dup:
                inmueble_id, unido = dup.inmueble_id, True
            else:
                inmueble_id = await conn.fetchval(
                    """insert into motor.inmuebles_unicos (geom, precision_m, operacion, tipo, superficie_m2, habitaciones, banos, planta,
                         codigo_postal, municipio, precio_actual, precio_inicial, phash_principal)
                       values (st_setsrid(st_makepoint($1, $2), 4326), $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $12, $13::bit(64))
                       returning id""",
                    a.lng, a.lat, a.precision_m, a.operacion, a.tipo, a.superficie_m2, a.habitaciones, a.banos, a.planta,
                    a.codigo_postal, a.municipio, a.precio, phash_bits(a.phash))
            await conn.execute("update motor.anuncios_fuente set inmueble_id = $2 where id = $1", anuncio_id, inmueble_id)
            await conn.execute("update motor.historial_precios set inmueble_id = $2 where anuncio_id = $1 and inmueble_id is null",
                               anuncio_id, inmueble_id)
        if inmueble_id is not None:
            sin_parcela = await conn.fetchval("select referencia_catastral_probable is null from motor.inmuebles_unicos where id = $1", inmueble_id)
            if sin_parcela:
                cands = await cruzar_con_catastro(conn, a)
                if cands:
                    await conn.execute(
                        """update motor.inmuebles_unicos set referencia_catastral_probable = $2, confianza_catastral = $3,
                             candidatas_catastro = $4::jsonb where id = $1""",
                        inmueble_id, cands[0].refcat, cands[0].confianza, json.dumps(candidatas_json(cands)))
            await recalcular_inmueble(conn, inmueble_id)
    return Resultado(anuncio_id, inmueble_id, nuevo, prev["precio"] if prev else None, clasif.tipo, unido)


async def recalcular_inmueble(conn, inmueble_id: int) -> None:
    await conn.execute(
        """update motor.inmuebles_unicos i set
             precio_actual = s.precio, n_fuentes = s.n, tiene_particular = s.part,
             estado = case when s.n > 0 then 'activo' else 'baja' end,
             ultima_actividad = now()
           from (select min(precio) filter (where estado = 'activo') as precio,
                        count(*) filter (where estado = 'activo') as n,
                        bool_or(tipo_anunciante = 'particular' and estado = 'activo') as part
                   from motor.anuncios_fuente where inmueble_id = $1) s
          where i.id = $1""", inmueble_id)


async def marcar_bajas(conn, fuente: str, ids_vistos: set[str]) -> int:
    """Los anuncios de una fuente completa (un feed) que ya no aparecen pasan a baja."""
    rows = await conn.fetch(
        """update motor.anuncios_fuente set estado = 'baja' where fuente = $1 and estado = 'activo' and not (id_externo = any($2::text[]))
           returning inmueble_id""", fuente, list(ids_vistos))
    for r in rows:
        if r["inmueble_id"]:
            await recalcular_inmueble(conn, r["inmueble_id"])
    return len(rows)
