"""Tarea diaria de retención: anonimiza los contactos de anuncios dados de baja hace más de 30 días
(o con el dato caducado a los 60) y limpia solicitudes de supresión viejas.

Programar una vez al día (cron del servidor, GitHub Actions o pg_cron):
    python -m fincadata_motor.privacidad.retencion
o directamente en la base de datos:   select motor.purgar_contactos_caducados();
"""
from __future__ import annotations

import asyncio


async def purgar(conn) -> int:
    return await conn.fetchval("select motor.purgar_contactos_caducados()")


async def _main() -> None:
    from ..db import cerrar, pool
    p = await pool()
    async with p.acquire() as conn:
        print(f"{await purgar(conn)} contactos anonimizados")
    await cerrar()


if __name__ == "__main__":
    asyncio.run(_main())
