"""Anuncio normalizado: lo que produce cualquier fuente antes de entrar en la base de datos."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime


@dataclass
class Anuncio:
    fuente: str                      # 'kyero:agencia-x', 'landerist', 'idealista_api'...
    id_externo: str
    operacion: str = "venta"         # venta | alquiler
    tipo: str = "vivienda"
    url: str | None = None
    titulo: str | None = None
    descripcion: str | None = None
    precio: int | None = None
    superficie_m2: float | None = None
    habitaciones: int | None = None
    banos: int | None = None
    planta: str | None = None
    codigo_postal: str | None = None
    municipio: str | None = None
    lat: float | None = None
    lng: float | None = None
    precision_m: int = 100           # radio de error de la ubicación publicada
    foto_principal_url: str | None = None
    phash: int | None = None         # hash perceptual de 64 bits de la foto principal
    telefono: str | None = None      # en claro solo en memoria; se guarda como huella/cifrado
    nombre_agencia: str | None = None
    es_feed_agencia: bool = False    # viene del feed XML de una agencia: es agencia seguro
    publicado: datetime | None = None
    extra: dict = field(default_factory=dict)

    @property
    def tiene_ubicacion(self) -> bool:
        return self.lat is not None and self.lng is not None and 40.0 < self.lat < 43.0 and 0.0 < self.lng < 3.5
