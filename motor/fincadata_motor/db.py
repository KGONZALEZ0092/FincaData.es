"""Conexión a PostgreSQL (asyncpg). Un único pool por proceso."""
from __future__ import annotations

import asyncpg

from .config import CFG

_pool: asyncpg.Pool | None = None


async def pool() -> asyncpg.Pool:
    global _pool
    if _pool is None:
        if not CFG.database_url:
            raise RuntimeError("Falta MOTOR_DATABASE_URL")
        # statement_cache_size=0: compatible con el pooler de Supabase (pgbouncer en modo transacción)
        _pool = await asyncpg.create_pool(CFG.database_url, min_size=1, max_size=8, statement_cache_size=0,
                                          server_settings={"search_path": "motor,public", "timezone": "UTC"})
    return _pool


async def cerrar() -> None:
    global _pool
    if _pool is not None:
        await _pool.close()
        _pool = None
