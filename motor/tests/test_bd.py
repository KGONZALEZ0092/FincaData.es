import json

import asyncpg
import httpx
import pytest

from fincadata_motor.alertas import procesar_resultado, revisar_quemados
from fincadata_motor.catastro_carga import cargar
from fincadata_motor.ingesta.guardar import guardar_anuncio, marcar_bajas
from fincadata_motor.modelos import Anuncio
from fincadata_motor.privacidad.acceso import AccesoDenegado, desbloquear_contacto
from fincadata_motor.privacidad.robinson import huellas_de_csv, importar
from fincadata_motor.privacidad.supresion import SupresionError, confirmar, solicitar

pytestmark = pytest.mark.asyncio
LAT, LNG = 41.39540, 2.16180


def pack(ring):
    out, pl, pg = [], None, None
    for la, lo in ring:
        a, b = round(la * 1e6), round(lo * 1e6)
        out += [a, b] if pl is None else [a - pl, b - pg]
        pl, pg = a, b
    return out


def cuadrado(lat, lng, d=0.00013):
    return [(lat - d, lng - d), (lat - d, lng + d), (lat + d, lng + d), (lat + d, lng - d)]


async def cargar_parcelas(conn):
    """Tres edificios junto al punto del anuncio: 1920 (7 plantas), 2022 (4 plantas) y 1975 (8 plantas)."""
    specs = [("0000001AA0000A", LAT + 0.0004, LNG, 1920, 7, 14, 1600),
             ("0000002AA0000A", LAT - 0.0004, LNG, 2022, 4, 8, 760),
             ("0000003AA0000A", LAT, LNG + 0.0005, 1975, 8, 24, 2100)]
    t = {"p": [], "b": [], "a": {}}
    for rc, la, lo, anyo, pl, viv, sup in specs:
        r = pack(cuadrado(la, lo))
        t["p"].append([rc, 900, [r]])
        t["b"].append([rc, 1, anyo, viv, viv + 1, sup, 1, pl, 1, [r]])
        t["a"][rc] = f"Calle prueba {rc[6]}"
    await conn.execute("insert into public.cat_tiles (k, data) values ('4139_216', $1)", json.dumps(t))
    return await cargar(conn)


def anuncio(**kw):
    base = dict(fuente="prueba", id_externo="1", operacion="venta", precio=365000, superficie_m2=92, habitaciones=3,
                lat=LAT, lng=LNG, precision_m=90, codigo_postal="08009")
    base.update(kw)
    return Anuncio(**base)


async def test_carga_y_cruce_catastral(conn):
    assert await cargar_parcelas(conn) == 3
    res = await guardar_anuncio(conn, anuncio(descripcion="Piso en finca regia, techos altos", planta="5"))
    i = await conn.fetchrow("select * from motor.inmuebles_unicos where id = $1", res.inmueble_id)
    cands = json.loads(i["candidatas_catastro"])
    assert len(cands) == 3
    assert i["referencia_catastral_probable"] == "0000001AA0000A"       # 1920, 7 plantas: encaja con «finca regia» y 5ª
    assert cands[0]["confianza"] > cands[1]["confianza"]
    # Obra nueva en planta 3 → el edificio de 2022
    res2 = await guardar_anuncio(conn, anuncio(id_externo="2", descripcion="Obra nueva a estrenar", planta="3", superficie_m2=80, habitaciones=2))
    rc2 = await conn.fetchval("select referencia_catastral_probable from motor.inmuebles_unicos where id = $1", res2.inmueble_id)
    assert rc2 == "0000002AA0000A"


async def test_duplicados_y_precios(conn):
    a = await guardar_anuncio(conn, anuncio(fuente="xml:1", id_externo="K-101", es_feed_agencia=True, nombre_agencia="Agencia A"))
    b = await guardar_anuncio(conn, anuncio(fuente="landerist", id_externo="otra.web/piso-9", lat=LAT + 0.0006, lng=LNG + 0.0003,
                                            superficie_m2=95, precio=359000, nombre_agencia="otra.web"))
    assert b.inmueble_id == a.inmueble_id and b.unido_a_existente
    # Otro piso en el mismo edificio pero con distinta superficie: no se une
    c = await guardar_anuncio(conn, anuncio(fuente="landerist", id_externo="x/3", superficie_m2=60, habitaciones=1, precio=250000))
    assert c.inmueble_id != a.inmueble_id
    # Bajada de precio: historial con porcentaje y precio del inmueble recalculado
    await guardar_anuncio(conn, anuncio(fuente="xml:1", id_externo="K-101", precio=340000, es_feed_agencia=True, nombre_agencia="Agencia A"))
    h = await conn.fetch("select variacion_pct from motor.historial_precios where anuncio_id = $1 order by id", a.anuncio_id)
    assert float(h[-1]["variacion_pct"]) == pytest.approx(-6.85, abs=0.01)
    assert await conn.fetchval("select precio_actual from motor.inmuebles_unicos where id = $1", a.inmueble_id) == 340000
    assert await conn.fetchval("select n_fuentes from motor.inmuebles_unicos where id = $1", a.inmueble_id) == 2
    # El feed deja de traerlo → baja
    assert await marcar_bajas(conn, "xml:1", set()) == 1


async def test_falso_particular_por_telefono(conn):
    for k in range(3):
        r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo=f"p{k}", lat=LAT + k * 0.01, telefono="612 000 111",
                                                descripcion="Vendo mi piso"))
    assert r.tipo_anunciante == "agencia"
    primero = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="solo", lat=LAT + 0.05, telefono="699 555 444",
                                                  descripcion="Vendo mi piso sin intermediarios"))
    assert primero.tipo_anunciante == "particular"
    fila = await conn.fetchrow("select telefono_cifrado, telefono_hash, estado_rgpd from motor.anuncios_fuente where id_externo = 'solo'")
    assert fila["telefono_cifrado"] and "699" not in fila["telefono_cifrado"] and fila["estado_rgpd"] == "apto_contacto"


async def test_alertas_webhook(conn):
    enviados = []
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: enviados.append(json.loads(req.content)) or httpx.Response(200)))
    await conn.execute("""insert into motor.vigilancias (agencia_id, codigos_postales, canal, destino, solo_particulares)
                          values (gen_random_uuid(), '{08009}', 'webhook', 'https://hook.test/a', true)""")
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", descripcion="Vendo mi piso, trato directo"))
    assert await procesar_resultado(conn, client, r) == 1 and enviados[0]["tipo"] == "particular_nuevo"
    assert "655" not in json.dumps(enviados[0])                       # la alerta nunca lleva el teléfono
    r2 = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", precio=340000,
                                             descripcion="Vendo mi piso, trato directo"))
    assert await procesar_resultado(conn, client, r2) == 1 and enviados[1]["tipo"] == "bajada_precio" and enviados[1]["pct"] == 6.8
    assert await procesar_resultado(conn, client, r2) == 0          # no se repite
    await conn.execute("update motor.inmuebles_unicos set primera_deteccion = now() - interval '160 days'")
    assert await revisar_quemados(conn, client) == 1 and enviados[2]["tipo"] == "quemado"
    assert await revisar_quemados(conn, client) == 0


async def _agencia(conn, contrato=True, suscripcion=True):
    ag, user = "11111111-1111-1111-1111-111111111111", "22222222-2222-2222-2222-222222222222"
    await conn.execute("insert into public.agencies values ($1::uuid, 'Agencia Test', $2::uuid)", ag, user)
    await conn.execute("insert into public.agency_members (agency_id, user_id, role) values ($1::uuid, $2::uuid, 'owner')", ag, user)
    if suscripcion:
        await conn.execute("insert into public.subscriptions values ($1::uuid, 'agencia', 'active', null)", user)
    if contrato:
        await conn.execute("insert into motor.agencias_cumplimiento (agencia_id, contrato_version, contrato_aceptado) values ($1::uuid, '2027-01', now())", ag)
    return ag, user


async def test_desbloqueo_auditado(conn):
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="+34 655 444 333", descripcion="Vendo mi piso sin agencias"))
    ag, user = await _agencia(conn, contrato=False)
    with pytest.raises(AccesoDenegado) as e:
        await desbloquear_contacto(conn, user, ag, r.anuncio_id, "83.1.2.3", "test")
    assert e.value.codigo == 428
    await conn.execute("insert into motor.agencias_cumplimiento (agencia_id, contrato_version, contrato_aceptado) values ($1::uuid, '2027-01', now())", ag)
    d = await desbloquear_contacto(conn, user, ag, r.anuncio_id, "83.1.2.3", "test")
    assert d.telefono == "+34655444333" and "Obtuvimos su teléfono" in d.aviso_art14
    log = await conn.fetch("select accion, base_legitimadora, ip::text from motor.log_accesos_contacto order by id")
    assert [x["accion"] for x in log] == ["denegado", "desbloqueo"]
    assert log[1]["ip"].split("/")[0] == "83.1.2.3" and "Interés legítimo" in log[1]["base_legitimadora"]
    with pytest.raises(asyncpg.RaiseError, match="no se puede modificar"):
        await conn.execute("delete from motor.log_accesos_contacto")
    # Sin suscripción activa
    await conn.execute("update public.subscriptions set status = 'canceled'")
    with pytest.raises(AccesoDenegado) as e:
        await desbloquear_contacto(conn, user, ag, r.anuncio_id, None, None)
    assert e.value.codigo == 402


async def test_robinson_bloquea(conn):
    ag, user = await _agencia(conn)
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", descripcion="Vendo mi piso sin agencias"))
    leidas, h = huellas_de_csv("telefono\n655444333\n600000000\n")
    assert await importar(conn, h, "robinson-2027-01.csv", leidas) == 2
    assert await conn.fetchval("select estado_rgpd from motor.anuncios_fuente where id = $1", r.anuncio_id) == "bloqueado_robinson"
    with pytest.raises(AccesoDenegado) as e:
        await desbloquear_contacto(conn, user, ag, r.anuncio_id, None, None)
    assert e.value.codigo == 451
    # Un anuncio nuevo con ese teléfono nace bloqueado y sin número guardado
    r2 = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo2", lat=LAT + 0.02, telefono="655-444-333"))
    f = await conn.fetchrow("select estado_rgpd, telefono_cifrado from motor.anuncios_fuente where id = $1", r2.anuncio_id)
    assert f["estado_rgpd"] == "bloqueado_robinson" and f["telefono_cifrado"] is None


async def test_supresion_sms(conn):
    sms = []
    client = httpx.AsyncClient(transport=httpx.MockTransport(lambda req: sms.append(json.loads(req.content)) or httpx.Response(200)))
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", descripcion="Vendo mi piso sin agencias"))
    sid = await solicitar(conn, client, "+34 655 44 43 33", "83.1.2.3")
    codigo = sms[0]["text"].split("es ")[1][:6]
    fila = json.dumps(dict(await conn.fetchrow("select * from motor.solicitudes_supresion")), default=str)
    assert "655444333" not in fila and codigo not in fila          # ni el teléfono ni el código en claro
    with pytest.raises(SupresionError, match="incorrecto"):
        await confirmar(conn, sid, "000000" if codigo != "000000" else "111111")
    await confirmar(conn, sid, codigo)
    f = await conn.fetchrow("select estado_rgpd, telefono_cifrado from motor.anuncios_fuente where id = $1", r.anuncio_id)
    assert f["estado_rgpd"] == "baja_solicitada" and f["telefono_cifrado"] is None
    # Aunque la fuente lo vuelva a publicar, no se guarda
    await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", descripcion="Vendo mi piso sin agencias"))
    assert await conn.fetchval("select telefono_cifrado from motor.anuncios_fuente where id = $1", r.anuncio_id) is None


async def test_retencion(conn):
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333", descripcion="Vendo mi piso sin agencias"))
    await conn.execute("update motor.anuncios_fuente set estado = 'baja' where id = $1", r.anuncio_id)
    f = await conn.fetchrow("select fecha_expiracion_dato - now() as falta from motor.anuncios_fuente where id = $1", r.anuncio_id)
    assert 59 <= f["falta"].days <= 60
    assert await conn.fetchval("select motor.purgar_contactos_caducados()") == 0
    await conn.execute("update motor.anuncios_fuente set fecha_baja = now() - interval '31 days' where id = $1", r.anuncio_id)
    assert await conn.fetchval("select motor.purgar_contactos_caducados()") == 1
    f = await conn.fetchrow("select estado_rgpd, telefono_cifrado, telefono_sha256 from motor.anuncios_fuente where id = $1", r.anuncio_id)
    assert f["estado_rgpd"] == "anonimizado" and f["telefono_cifrado"] is None and f["telefono_sha256"] is None
