import pytest
from fastapi.testclient import TestClient

from fincadata_motor.api import main
from fincadata_motor.api.auth import Usuario, usuario_actual
from fincadata_motor.ingesta.guardar import guardar_anuncio

from .test_bd import _agencia, anuncio, cargar_parcelas

pytestmark = pytest.mark.asyncio
USER = "22222222-2222-2222-2222-222222222222"


@pytest.fixture
def cliente():
    main.app.dependency_overrides[usuario_actual] = lambda: Usuario(USER, "agente@test")
    with TestClient(main.app) as c:
        yield c
    main.app.dependency_overrides.clear()


async def test_api_flujo(conn, cliente):
    await cargar_parcelas(conn)
    ag, _ = await _agencia(conn)
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="fsbo", telefono="655 444 333",
                                            descripcion="Vendo mi piso en finca regia sin agencias", planta="5"))
    assert cliente.get("/api/v1/salud").json()["inmuebles_activos"] == 1
    rec = cliente.get("/api/v1/inmuebles/recientes", params=dict(s=41.3, w=2.0, n=41.5, e=2.3)).json()
    assert len(rec) == 1 and rec[0]["tiene_particular"] and "telefono" not in str(rec[0])
    por = cliente.get("/api/v1/captacion/por-parcela/0000001AA0000A").json()
    assert por and por[0]["id"] == r.inmueble_id and len(por[0]["candidatas_catastro"]) == 3
    det = cliente.get(f"/api/v1/inmuebles/{r.inmueble_id}").json()
    assert det["anuncios"][0]["contacto_disponible"] is True and "655" not in str(det)
    d = cliente.post(f"/api/v1/prospeccion/desbloquear-contacto/{r.anuncio_id}", json={"agencia_id": ag}).json()
    assert d["telefono"] == "+34655444333" and d["whatsapp"].endswith("34655444333") and d["aviso_art14"]
    assert cliente.post("/api/v1/vigilancias", json={"codigos_postales": ["08009"], "canal": "webhook", "destino": "http://x"}).status_code == 400
    assert cliente.post("/api/v1/vigilancias", json={"codigos_postales": ["08009"], "canal": "telegram", "destino": "123"}).status_code == 200
    assert len(cliente.get("/api/v1/vigilancias").json()) == 1
    fc = cliente.get("/api/v1/mapa/inmuebles", params=dict(s=41.3, w=2.0, n=41.5, e=2.3)).json()
    assert fc["features"][0]["properties"]["referencia_catastral_probable"] == "0000001AA0000A"
    assert cliente.post("/api/v1/privacidad/solicitar-supresion", json={"telefono": "123456789"}).status_code == 400


async def test_api_bajada_en_detalle(conn, cliente):
    await guardar_anuncio(conn, anuncio(fuente="web", id_externo="a", precio=380000))
    r = await guardar_anuncio(conn, anuncio(fuente="web", id_externo="a", precio=357000))
    d = cliente.get(f"/api/v1/inmuebles/{r.inmueble_id}").json()
    assert d["ultima_variacion"]["pct"] == pytest.approx(-6.05, abs=0.01) and d["ultima_variacion"]["antes"] == 380000
