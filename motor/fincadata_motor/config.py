"""Configuración por variables de entorno (nunca claves en el código ni en el repositorio)."""
from __future__ import annotations

import os
from dataclasses import dataclass, field


def _env(k: str, d: str = "") -> str:
    return os.environ.get(k, d).strip()


@dataclass(frozen=True)
class Config:
    # Conexión directa a Postgres (en Supabase: Settings → Database → Connection string, rol con acceso al esquema motor)
    database_url: str = field(default_factory=lambda: _env("MOTOR_DATABASE_URL"))
    # Clave para la huella HMAC de teléfonos (contar anuncios por anunciante sin guardar el número)
    hmac_key: str = field(default_factory=lambda: _env("MOTOR_HMAC_KEY"))
    # Clave Fernet para cifrar el teléfono que se puede desbloquear (python -c "from cryptography.fernet import Fernet;print(Fernet.generate_key().decode())")
    fernet_key: str = field(default_factory=lambda: _env("MOTOR_FERNET_KEY"))
    # Supabase: para validar la sesión del usuario que llama a la API
    supabase_url: str = field(default_factory=lambda: _env("SUPABASE_URL"))
    supabase_jwt_secret: str = field(default_factory=lambda: _env("SUPABASE_JWT_SECRET"))
    # Alertas
    telegram_token: str = field(default_factory=lambda: _env("TELEGRAM_BOT_TOKEN"))
    whatsapp_token: str = field(default_factory=lambda: _env("WHATSAPP_TOKEN"))
    whatsapp_phone_id: str = field(default_factory=lambda: _env("WHATSAPP_PHONE_NUMBER_ID"))
    # SMS para verificar solicitudes de supresión (cualquier proveedor con API HTTP; ver privacidad/supresion.py)
    sms_webhook_url: str = field(default_factory=lambda: _env("SMS_WEBHOOK_URL"))
    sms_webhook_token: str = field(default_factory=lambda: _env("SMS_WEBHOOK_TOKEN"))
    # Web permitida para llamar a la API desde el navegador
    cors_origins: tuple[str, ...] = field(default_factory=lambda: tuple(o for o in _env("MOTOR_CORS", "https://fincadata.es,https://www.fincadata.es").split(",") if o))
    user_agent: str = field(default_factory=lambda: _env("MOTOR_USER_AGENT", "FincaDataBot/0.1 (+https://fincadata.es/bot)"))
    # Versión vigente del contrato de encargado/corresponsable que deben aceptar las agencias
    contrato_version: str = field(default_factory=lambda: _env("MOTOR_CONTRATO_VERSION", "2027-01"))


CFG = Config()
