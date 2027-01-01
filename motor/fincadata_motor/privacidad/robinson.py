"""Lista Robinson (Adigital) y oposiciones ante FincaData.

Importación: los ficheros que descarga la empresa adherida al servicio de Lista Robinson (CSV con una
columna de teléfono, a veces ya con huella SHA-256). Cada teléfono se normaliza a +34XXXXXXXXX antes de
la huella, para que coincida con la que calculamos de los anuncios. Nunca se guarda el número.

Uso:  python -m fincadata_motor.privacidad.robinson fichero.csv [--columna telefono] [--ya-hasheado]
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import io
import re
from pathlib import Path

from ..normalizacion import normalizar_telefono, sha256_telefono

RX_SHA = re.compile(r"^[0-9a-f]{64}$")
COLUMNAS_TEL = ("telefono", "teléfono", "phone", "movil", "móvil", "numero", "número", "tlf", "tel", "msisdn")


def huellas_de_csv(texto: str, columna: str | None = None, ya_hasheado: bool = False) -> tuple[int, set[str]]:
    """Devuelve (filas leídas, huellas válidas). Detecta separador y columna si no se indican."""
    muestra = texto[:4096]
    try:
        dialecto = csv.Sniffer().sniff(muestra, delimiters=",;\t|")
    except csv.Error:
        dialecto = csv.excel
    filas = list(csv.reader(io.StringIO(texto), dialecto))
    if not filas:
        return 0, set()
    cab = [c.strip().lower() for c in filas[0]]
    idx = None
    if columna and columna.lower() in cab:
        idx = cab.index(columna.lower())
    else:
        idx = next((i for i, c in enumerate(cab) if c in COLUMNAS_TEL or "sha" in c or "hash" in c), None)
    datos = filas[1:] if idx is not None else filas
    idx = idx if idx is not None else 0
    out: set[str] = set()
    for f in datos:
        if idx >= len(f):
            continue
        v = f[idx].strip().lower()
        if ya_hasheado or RX_SHA.match(v):
            if RX_SHA.match(v):
                out.add(v)
            continue
        tel = normalizar_telefono(v)
        if tel:
            out.add(sha256_telefono(tel))
    return len(datos), out


async def importar(conn, huellas: set[str], fichero: str, filas_leidas: int) -> int:
    """Alta/actualización en bloque. El trigger bloquea al momento los anuncios con esos teléfonos."""
    antes = await conn.fetchval("select count(*) from motor.registro_exclusiones_robinson")
    lote = list(huellas)
    for i in range(0, len(lote), 5000):
        await conn.execute(
            """insert into motor.registro_exclusiones_robinson (telefono_sha256, origen, lote_importacion)
               select unnest($1::text[]), 'lista_robinson', $2
               on conflict (telefono_sha256) do update set fecha_actualizacion = now(), lote_importacion = excluded.lote_importacion
                 where registro_exclusiones_robinson.origen = 'lista_robinson'""",
            lote[i:i + 5000], fichero)
    altas = await conn.fetchval("select count(*) from motor.registro_exclusiones_robinson") - antes
    await conn.execute("insert into motor.importaciones_robinson (fichero, filas_leidas, filas_validas, altas) values ($1,$2,$3,$4)",
                       fichero, filas_leidas, len(huellas), altas)
    return altas


async def verificar_apto_prospeccion(conn, telefono: str | None) -> tuple[bool, str]:
    """¿Se puede mostrar este teléfono a una agencia? (False, motivo) si está excluido o no es válido."""
    tel = normalizar_telefono(telefono)
    if not tel:
        return False, "teléfono no válido"
    r = await conn.fetchrow("select origen from motor.registro_exclusiones_robinson where telefono_sha256 = $1", sha256_telefono(tel))
    if r:
        return False, {"lista_robinson": "inscrito en la Lista Robinson", "oposicion_fincadata": "se ha opuesto al tratamiento",
                       "supresion_fincadata": "ha pedido la supresión de sus datos"}[r["origen"]]
    return True, "apto"


async def _main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("fichero")
    ap.add_argument("--columna")
    ap.add_argument("--ya-hasheado", action="store_true")
    ap.add_argument("--codificacion", default="utf-8-sig")
    a = ap.parse_args()
    texto = Path(a.fichero).read_text(encoding=a.codificacion, errors="replace")
    leidas, huellas = huellas_de_csv(texto, a.columna, a.ya_hasheado)
    from ..db import cerrar, pool
    p = await pool()
    async with p.acquire() as conn:
        altas = await importar(conn, huellas, Path(a.fichero).name, leidas)
    await cerrar()
    print(f"{leidas} filas · {len(huellas)} teléfonos válidos · {altas} altas nuevas")


if __name__ == "__main__":
    asyncio.run(_main())
