"""Normalización de datos de anuncios: teléfonos, textos, códigos postales, tipos y superficies."""
from __future__ import annotations

import hashlib
import hmac
import re
import unicodedata

_PHONE_CLEAN = re.compile(r"[^\d+]")


def normalizar_telefono(raw: str | None) -> str | None:
    """Devuelve el teléfono español en formato E.164 (+34XXXXXXXXX) o None si no es válido.

    Acepta «+34 612 34 56 78», «0034612345678», «612-345-678», «(93) 123 45 67»...
    Solo números españoles de 9 cifras que empiezan por 6, 7, 8 o 9.
    """
    if not raw:
        return None
    s = _PHONE_CLEAN.sub("", str(raw))
    if s.startswith("00"):
        s = "+" + s[2:]
    if s.startswith("+"):
        if not s.startswith("+34"):
            return None
        s = s[3:]
    elif len(s) == 11 and s.startswith("34"):
        s = s[2:]
    if len(s) != 9 or s[0] not in "6789":
        return None
    return "+34" + s


def sha256_telefono(tel_e164: str) -> str:
    """Huella SHA-256 del teléfono ya normalizado (la misma que usa la Lista Robinson importada)."""
    return hashlib.sha256(tel_e164.encode("ascii")).hexdigest()


def hmac_telefono(tel_e164: str, key: str) -> str:
    """Huella con clave: sirve para contar anuncios por anunciante sin poder revertirla sin la clave."""
    if not key:
        raise RuntimeError("Falta MOTOR_HMAC_KEY")
    return hmac.new(key.encode(), tel_e164.encode("ascii"), hashlib.sha256).hexdigest()


def sin_acentos(s: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFD", s) if unicodedata.category(c) != "Mn")


def texto_plano(s: str | None) -> str:
    """Minúsculas, sin acentos ni etiquetas HTML y con espacios simples (para reglas léxicas)."""
    if not s:
        return ""
    s = re.sub(r"<[^>]+>", " ", s)
    s = sin_acentos(s).lower()
    return re.sub(r"\s+", " ", s).strip()


def codigo_postal(s: str | None) -> str | None:
    m = re.search(r"\b(0[1-9]|[1-4]\d|5[0-2])\d{3}\b", str(s or ""))
    return m.group(0) if m else None


def entero(v) -> int | None:
    if v is None:
        return None
    s = re.sub(r"[^\d,.\-]", "", str(v))
    if not s:
        return None
    # «350.000» y «350,000» → 350000; «85,5» → 85
    if re.fullmatch(r"-?\d{1,3}([.,]\d{3})+", s):
        s = re.sub(r"[.,]", "", s)
    else:
        s = s.replace(",", ".")
    try:
        return int(float(s))
    except ValueError:
        return None


def decimal(v) -> float | None:
    if v is None:
        return None
    s = str(v).strip().replace(",", ".")
    try:
        x = float(re.sub(r"[^\d.\-]", "", s))
    except ValueError:
        return None
    return x if x > 0 else None


TIPOS = {
    "vivienda": ("apartment", "flat", "piso", "pis", "apartamento", "atico", "penthouse", "duplex", "estudio", "studio", "loft", "homes", "vivienda"),
    "casa": ("house", "villa", "chalet", "casa", "adosado", "adosada", "townhouse", "pareado", "detached", "semidetached", "country house", "finca rustica"),
    "local": ("commercial", "local", "shop", "premises", "retail"),
    "oficina": ("office", "oficina", "despacho"),
    "garaje": ("garage", "parking", "garaje", "plaza de aparcamiento"),
    "terreno": ("land", "plot", "terreno", "solar", "parcela"),
    "nave": ("industrial", "warehouse", "nave"),
    "trastero": ("storage", "trastero"),
    "edificio": ("building", "edificio"),
}


def tipo_inmueble(raw: str | None) -> str:
    t = texto_plano(raw)
    for tipo, pals in TIPOS.items():
        if any(p in t for p in pals):
            return "vivienda" if tipo == "casa" else tipo
    return "vivienda"


def operacion(raw: str | None) -> str:
    t = texto_plano(raw)
    return "alquiler" if any(p in t for p in ("rent", "alquiler", "lloguer", "long_term", "short_term")) else "venta"


# Municipios del Área Metropolitana de Barcelona (36) para acotar la ingesta
AMB_MUNICIPIOS = {
    "08015", "08019", "08056", "08068", "08072", "08077", "08089", "08101", "08123", "08125", "08126", "08157", "08158",
    "08169", "08180", "08184", "08194", "08196", "08200", "08205", "08211", "08217", "08221", "08244", "08245", "08252",
    "08263", "08266", "08282", "08289", "08301", "08904", "08073", "08054", "08124", "08279",
}
# Códigos postales de Barcelona ciudad y primera corona (Hospitalet, Badalona, Sant Adrià, Esplugues, Cornellà, Santa Coloma)
CP_BCN_PRIMERA_CORONA = tuple(
    [f"080{n:02d}" for n in range(1, 43)]
    + ["08901", "08902", "08903", "08904", "08905", "08906", "08907", "08908"]
    + ["08911", "08912", "08913", "08914", "08915", "08916", "08917", "08918", "08930", "08950", "08940", "08921", "08922", "08923", "08924"]
)
