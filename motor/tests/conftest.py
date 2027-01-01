import asyncio
import os
from pathlib import Path

import asyncpg
import pytest
import pytest_asyncio
from cryptography.fernet import Fernet

DSN = os.environ.get("MOTOR_TEST_DATABASE_URL", "postgresql://postgres@localhost:5433/fd?host=/tmp")
os.environ.setdefault("MOTOR_DATABASE_URL", DSN)
os.environ.setdefault("MOTOR_HMAC_KEY", "clave-de-pruebas")
os.environ.setdefault("MOTOR_FERNET_KEY", Fernet.generate_key().decode())
os.environ.setdefault("SMS_WEBHOOK_URL", "https://sms.test/enviar")
os.environ.setdefault("MOTOR_CONTRATO_VERSION", "2027-01")

SQL = Path(__file__).resolve().parent.parent / "sql"

# Lo mínimo de las tablas de FincaData (en Supabase ya existen)
STUBS = """
create table if not exists public.agencies (id uuid primary key, name text, owner_id uuid);
create table if not exists public.agency_members (agency_id uuid, user_id uuid, role text default 'agent', created_at timestamptz default now(), primary key (agency_id, user_id));
create table if not exists public.subscriptions (user_id uuid primary key, plan text, status text, current_period_end timestamptz);
create table if not exists public.cat_tiles (k text primary key, data text, updated_at timestamptz default now());
"""


@pytest.fixture(scope="session")
def event_loop():
    loop = asyncio.new_event_loop()
    yield loop
    loop.close()


@pytest_asyncio.fixture(scope="session")
async def esquema():
    c = await asyncpg.connect(DSN)
    await c.execute("drop schema if exists motor cascade")
    for f in ("001_motor.sql", "002_privacidad.sql"):
        await c.execute((SQL / f).read_text())
    await c.execute(STUBS)
    await c.close()


@pytest_asyncio.fixture
async def conn(esquema):
    c = await asyncpg.connect(DSN, server_settings={"search_path": "motor,public"})
    await c.execute("""truncate motor.alertas_enviadas, motor.vigilancias, motor.historial_precios, motor.anuncios_fuente,
                       motor.inmuebles_unicos, motor.catastro_parcelas, motor.fuentes_xml_agencias, motor.agencias_cumplimiento,
                       motor.solicitudes_supresion, motor.importaciones_robinson, public.agencies, public.agency_members,
                       public.subscriptions, public.cat_tiles restart identity cascade""")
    await c.execute("alter table motor.log_accesos_contacto disable trigger log_accesos_inmutable")
    await c.execute("truncate motor.log_accesos_contacto restart identity cascade; delete from motor.registro_exclusiones_robinson")
    await c.execute("alter table motor.log_accesos_contacto enable trigger log_accesos_inmutable")
    yield c
    await c.close()
