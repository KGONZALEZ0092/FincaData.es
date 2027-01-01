from __future__ import annotations

import abc
from dataclasses import dataclass

from ...modelos import Anuncio


@dataclass(frozen=True)
class Zona:
    codigo_postal: str
    lat: float
    lng: float
    radio_m: int = 900


class Adaptador(abc.ABC):
    nombre: str = "base"
    intervalo_min: int = 20           # cada cuánto tiene sentido preguntar
    paginas: int = 2                  # solo las primeras páginas por «más recientes»
    espera_entre_peticiones_s: float = 4.0

    @abc.abstractmethod
    async def recientes(self, client, zona: Zona, pagina: int) -> list[Anuncio]:
        """Anuncios de la página indicada, ordenados del más reciente al más antiguo."""

    def disponible(self) -> bool:
        return True
