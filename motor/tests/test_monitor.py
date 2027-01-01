import httpx
import pytest

from fincadata_motor.ingesta.adaptadores.base import Adaptador
from fincadata_motor.ingesta.monitor import Cortesia, ronda

from .test_bd import LAT, LNG, anuncio

pytestmark = pytest.mark.asyncio


class Falso(Adaptador):
    nombre = "falso"
    espera_entre_peticiones_s = 0

    def __init__(self, fallar=False):
        self.llamadas, self.fallar = [], fallar

    async def recientes(self, client, zona, pagina):
        self.llamadas.append((zona.codigo_postal, pagina))
        if self.fallar:
            raise httpx.HTTPStatusError("429", request=httpx.Request("GET", "https://x"), response=httpx.Response(429))
        return [anuncio(fuente="falso", id_externo=f"{zona.codigo_postal}-{pagina}-{k}", lat=LAT + k * 0.01, precio=300000 + k)
                for k in range(3)]


async def test_ronda_dos_paginas_y_corte(conn, monkeypatch):
    monkeypatch.setenv("MOTOR_ZONAS", '{"08009": [%f, %f]}' % (LAT, LNG))
    await conn.execute("insert into motor.vigilancias (agencia_id, codigos_postales, canal, destino) values (gen_random_uuid(), '{08009}', 'telegram', '1')")
    ad = Falso()
    async with httpx.AsyncClient() as client:
        st = await ronda(conn, client, [ad], Cortesia(), {})
        assert ad.llamadas == [("08009", 1), ("08009", 2)] and st["nuevos"] == 6
        # Segunda ronda inmediata: respeta el intervalo del adaptador y no pregunta
        assert (await ronda(conn, client, [ad], Cortesia(), {"falso": 9e18}))["peticiones"] == 0
        malo, cort = Falso(fallar=True), Cortesia()
        await ronda(conn, client, [malo], cort, {})
        assert malo.llamadas == [("08009", 1)] and cort._pausa_hasta["falso"] > 0
