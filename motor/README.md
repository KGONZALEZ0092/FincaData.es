# FincaData · motor de anuncios (AMB)

Ingesta, normalización, deduplicación, cruce con el Catastro, alertas de captación y capa RGPD.
Python 3.12 + PostgreSQL/PostGIS (el mismo Supabase de FincaData, en el esquema `motor`, fuera de la API pública).

```
motor/
├── sql/
│   ├── 001_motor.sql           tablas, PostGIS, índices, historial de precios automático
│   └── 002_privacidad.sql      Lista Robinson, auditoría, estado RGPD, retención, supresión
├── fincadata_motor/
│   ├── config.py               variables de entorno
│   ├── normalizacion.py        teléfonos (+34), textos, CP, tipos; CP de Barcelona y primera corona
│   ├── modelos.py              Anuncio normalizado (lo que produce cualquier fuente)
│   ├── clasificacion.py        clasificar_anunciante(): falsos particulares
│   ├── duplicados.py           buscar_duplicado(): ST_DWithin + superficie ±8 % + habitaciones + pHash/precio
│   ├── catastro_cruce.py       cruce anuncio → top 3 parcelas con confianza
│   ├── catastro_carga.py       carga parcelas desde public.cat_tiles (lo ya descargado en FincaData)
│   ├── alertas.py              Telegram / WhatsApp / webhook: particular nuevo, bajada > 5 %, > 150 días
│   ├── ingesta/
│   │   ├── guardar.py          tubería común: huellas → clasificar → upsert → duplicado → Catastro
│   │   ├── xml_feeds.py        Módulo A: Kyero / formato idealista / Inmovilla / Witei cada 6 h
│   │   ├── monitor.py          Módulo B: 2 primeras páginas por «más recientes» cada 20 min
│   │   └── adaptadores/        idealista_api (oficial), landerist (datos abiertos)
│   ├── privacidad/
│   │   ├── cifrado.py          Fernet para el teléfono desbloqueable
│   │   ├── robinson.py         importar CSV de la Lista Robinson, verificar_apto_prospeccion()
│   │   ├── acceso.py           desbloqueo auditado
│   │   ├── supresion.py        derecho de supresión con código SMS
│   │   └── retencion.py        tarea diaria de anonimizado
│   └── api/main.py             FastAPI
├── tests/                      17 pruebas con PostgreSQL + PostGIS reales
├── TEXTOS_LEGALES.md
├── Dockerfile · docker-compose.yml · .env.ejemplo
```

## Puesta en marcha

1. **Supabase → SQL Editor:** activa PostGIS (Database → Extensions) y ejecuta `sql/001_motor.sql` y luego `sql/002_privacidad.sql`.
2. **Usuario de base de datos propio** para el motor (no uses el de la web):
   ```sql
   create role motor_rw login password '...';
   grant usage on schema motor to motor_rw;
   grant select, insert, update, delete on all tables in schema motor to motor_rw;
   grant usage, select on all sequences in schema motor to motor_rw;
   grant execute on all functions in schema motor to motor_rw;
   grant select on public.cat_tiles, public.agencies, public.agency_members, public.subscriptions to motor_rw;
   ```
3. **Servidor** (Hetzner CX22 o similar, ~5 €/mes): copia `.env.ejemplo` a `.env`, rellena las claves y `docker compose up -d`.
   Pon Caddy delante para `https://api.fincadata.es` → `127.0.0.1:8080`.
4. **Parcelas:** `docker compose run --rm api python -m fincadata_motor.catastro_carga` (repetir tras descargar municipios nuevos).
5. **Lista Robinson:** `docker compose run --rm -v $PWD/robinson.csv:/r.csv api python -m fincadata_motor.privacidad.robinson /r.csv` cada vez que descargues el fichero (el servicio exige consultarla al menos cada 30 días).
6. **Web:** en `config.js` de FincaData, `motorApiUrl: "https://api.fincadata.es"`.

## Pruebas

```
pip install -r requirements-dev.txt
MOTOR_TEST_DATABASE_URL=postgresql://postgres@localhost:5432/prueba pytest
```

## Coste aproximado (< 60 €/mes)

| Concepto | €/mes |
|---|---|
| Servidor 2 vCPU / 4 GB | 5 |
| Supabase (ya lo tienes; Pro si crece la base) | 0–25 |
| Dominio api.fincadata.es | 0 |
| SMS de verificación (pocas solicitudes) | 1–5 |
| Telegram | 0 |
| WhatsApp Business (conversaciones de utilidad) | ~0,03 por aviso |
| Proxies | 0: no se usan |

## Fuentes y límites

- Solo fuentes con permiso: feeds XML que ceden las agencias, API oficial de idealista (si dan acceso; su cuota gratuita es pequeña), datos abiertos de Landerist (CC BY 4.0, sin fotos ni descripciones).
- No se incluyen extractores de portales que lo prohíben ni rotación de IPs para saltar bloqueos. Añadir una fuente nueva con permiso = un adaptador nuevo en `ingesta/adaptadores/`.
- Los teléfonos solo se guardan cifrados, de particulares, fuera de la Lista Robinson y mientras el anuncio siga activo (y 30-60 días después). Las alertas nunca llevan el teléfono.
