"""Cifrado del teléfono desbloqueable (Fernet, AES-128-CBC + HMAC). La clave solo vive en el servidor."""
from __future__ import annotations

from functools import lru_cache

from cryptography.fernet import Fernet, InvalidToken

from ..config import CFG


@lru_cache(maxsize=1)
def _f() -> Fernet:
    if not CFG.fernet_key:
        raise RuntimeError("Falta MOTOR_FERNET_KEY")
    return Fernet(CFG.fernet_key.encode())


def cifrar(tel_e164: str) -> str:
    return _f().encrypt(tel_e164.encode()).decode()


def descifrar(token: str) -> str | None:
    try:
        return _f().decrypt(token.encode()).decode()
    except (InvalidToken, ValueError):
        return None
