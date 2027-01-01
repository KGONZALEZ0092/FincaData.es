"""Sesión del usuario: el frontend manda el token de Supabase (Authorization: Bearer ...) y aquí se valida
contra Supabase Auth. Sirve igual con claves de firma simétricas o asimétricas, y se cachea 60 s."""
from __future__ import annotations

import os
import time
from dataclasses import dataclass

import httpx
from fastapi import Header, HTTPException

from ..config import CFG

_cache: dict[str, tuple[float, "Usuario"]] = {}
ANON_KEY = os.environ.get("SUPABASE_ANON_KEY", "")


@dataclass
class Usuario:
    id: str
    email: str | None


async def usuario_actual(authorization: str = Header(default="")) -> Usuario:
    if not authorization.lower().startswith("bearer "):
        raise HTTPException(401, "Inicia sesión")
    tok = authorization[7:].strip()
    hit = _cache.get(tok)
    if hit and hit[0] > time.time():
        return hit[1]
    if not CFG.supabase_url:
        raise HTTPException(500, "Falta SUPABASE_URL")
    async with httpx.AsyncClient() as c:
        r = await c.get(f"{CFG.supabase_url}/auth/v1/user", headers={"Authorization": f"Bearer {tok}", "apikey": ANON_KEY}, timeout=10)
    if r.status_code != 200:
        raise HTTPException(401, "Sesión caducada")
    j = r.json()
    u = Usuario(j["id"], j.get("email"))
    if len(_cache) > 5000:
        _cache.clear()
    _cache[tok] = (time.time() + 60, u)
    return u
