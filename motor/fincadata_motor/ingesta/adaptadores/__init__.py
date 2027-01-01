"""Adaptadores de fuentes para el monitor de novedades. Cada uno sabe pedir «lo más reciente» de una zona.

Solo fuentes que permiten este uso: la API oficial de idealista (con credenciales propias), los datos
abiertos de Landerist (CC BY 4.0) y, en el futuro, cualquier portal o CRM que dé permiso. No se
incluyen extractores de portales que lo prohíben ni técnicas para saltar sus bloqueos.
"""
from .base import Adaptador, Zona  # noqa: F401
