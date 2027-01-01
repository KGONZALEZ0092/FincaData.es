-- =====================================================================
-- FincaData · Motor de anuncios (AMB)
-- Ingesta, normalización, deduplicación y cruce con el Catastro.
-- PostgreSQL 15+ con PostGIS (Supabase lo trae: Database → Extensions → postgis).
-- Se puede ejecutar varias veces sin romper nada.
-- Todo vive en el esquema «motor», fuera de la API pública de Supabase:
-- solo el microservicio (con su propia conexión) lee y escribe aquí.
-- =====================================================================

create extension if not exists postgis;
create extension if not exists pg_trgm;
create extension if not exists pgcrypto;

create schema if not exists motor;
revoke all on schema motor from public;
-- En Supabase, que anon/authenticated no vean nada de este esquema
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then execute 'revoke all on schema motor from anon, authenticated'; end if;
end $$;

-- ---------------------------------------------------------------------
-- Parcelas del Catastro (se cargan de cat_tiles, ver fincadata_motor/catastro_carga.py)
-- ---------------------------------------------------------------------
create table if not exists motor.catastro_parcelas (
  refcat        char(14) primary key,
  geom          geometry(MultiPolygon, 4326) not null,
  sup_parcela   real,
  anyo_constr   smallint,               -- año del edificio principal (el más antiguo de la parcela)
  plantas_sobre smallint,
  plantas_bajo  smallint,
  viviendas     smallint,
  inmuebles     smallint,
  sup_construida real,                  -- suma de la superficie construida de los edificios
  uso           text,                   -- residential, retail, office...
  estado        text,                   -- functional, declined, ruin
  direccion     text,
  municipio_ine char(5),
  actualizado   timestamptz not null default now()
);
create index if not exists catastro_parcelas_geom on motor.catastro_parcelas using gist (geom);
create index if not exists catastro_parcelas_geog on motor.catastro_parcelas using gist ((geom::geography));

-- ---------------------------------------------------------------------
-- Inmueble único: el mismo piso aunque se anuncie en varias webs o agencias
-- ---------------------------------------------------------------------
create table if not exists motor.inmuebles_unicos (
  id                  bigint generated always as identity primary key,
  geom                geometry(Point, 4326) not null,
  precision_m         smallint not null default 100,      -- radio de error estimado de la ubicación
  operacion           text not null check (operacion in ('venta', 'alquiler')),
  tipo                text not null default 'vivienda',
  superficie_m2       real,
  habitaciones        smallint,
  banos               smallint,
  planta              text,
  codigo_postal       char(5),
  municipio           text,
  precio_actual       integer,
  precio_inicial      integer,
  primera_deteccion   timestamptz not null default now(),
  ultima_actividad    timestamptz not null default now(),
  estado              text not null default 'activo' check (estado in ('activo', 'baja')),
  -- Cruce catastral: la más probable y el top 3 con su confianza (0-100)
  referencia_catastral_probable char(14),
  confianza_catastral smallint check (confianza_catastral between 0 and 100),
  candidatas_catastro jsonb not null default '[]'::jsonb,
  phash_principal     bit(64),
  n_fuentes           smallint not null default 1,
  tiene_particular    boolean not null default false
);
create index if not exists inmuebles_unicos_geom on motor.inmuebles_unicos using gist (geom);
create index if not exists inmuebles_unicos_geog on motor.inmuebles_unicos using gist ((geom::geography));
create index if not exists inmuebles_unicos_cp on motor.inmuebles_unicos (codigo_postal, operacion, estado);
create index if not exists inmuebles_unicos_refcat on motor.inmuebles_unicos (referencia_catastral_probable);
create index if not exists inmuebles_unicos_activos on motor.inmuebles_unicos (primera_deteccion) where estado = 'activo';

-- ---------------------------------------------------------------------
-- Anuncio en una fuente concreta (portal con permiso, web de agencia, feed XML)
-- ---------------------------------------------------------------------
create table if not exists motor.anuncios_fuente (
  id                  bigint generated always as identity primary key,
  inmueble_id         bigint references motor.inmuebles_unicos (id) on delete set null,
  fuente              text not null,                 -- 'kyero:<agencia>', 'landerist', 'idealista_api'...
  id_externo          text not null,                 -- id del anuncio en la fuente
  url                 text,
  titulo              text,
  descripcion         text,
  operacion           text not null check (operacion in ('venta', 'alquiler')),
  tipo                text not null default 'vivienda',
  precio              integer,
  superficie_m2       real,
  habitaciones        smallint,
  banos               smallint,
  planta              text,
  codigo_postal       char(5),
  municipio           text,
  geom                geometry(Point, 4326),
  precision_m         smallint not null default 100,
  foto_principal_url  text,
  phash_principal     bit(64),
  -- Anunciante. El teléfono nunca se guarda en claro: huella HMAC para contar y buscar,
  -- y el número cifrado (ver 002_privacidad.sql) solo si la fuente lo publica.
  telefono_hash       char(64),
  tipo_anunciante     text not null default 'desconocido' check (tipo_anunciante in ('particular', 'agencia', 'desconocido')),
  motivo_clasificacion text,
  nombre_agencia      text,
  estado              text not null default 'activo' check (estado in ('activo', 'baja')),
  primera_deteccion   timestamptz not null default now(),
  ultima_verificacion timestamptz not null default now(),
  fecha_baja          timestamptz,
  unique (fuente, id_externo)
);
create index if not exists anuncios_fuente_inmueble on motor.anuncios_fuente (inmueble_id);
create index if not exists anuncios_fuente_tel on motor.anuncios_fuente (telefono_hash) where telefono_hash is not null;
create index if not exists anuncios_fuente_geom on motor.anuncios_fuente using gist (geom);
create index if not exists anuncios_fuente_recientes on motor.anuncios_fuente (primera_deteccion desc);
create index if not exists anuncios_fuente_estado on motor.anuncios_fuente (fuente, estado, ultima_verificacion);
create index if not exists anuncios_fuente_desc_trgm on motor.anuncios_fuente using gin (descripcion gin_trgm_ops);

-- ---------------------------------------------------------------------
-- Historial de precios (por anuncio; el inmueble hereda el último)
-- ---------------------------------------------------------------------
create table if not exists motor.historial_precios (
  id               bigint generated always as identity primary key,
  anuncio_id       bigint not null references motor.anuncios_fuente (id) on delete cascade,
  inmueble_id      bigint references motor.inmuebles_unicos (id) on delete set null,
  precio_anterior  integer,
  precio_nuevo     integer not null,
  variacion_pct    numeric(6, 2),
  fecha            timestamptz not null default now()
);
create index if not exists historial_precios_inmueble on motor.historial_precios (inmueble_id, fecha desc);
create index if not exists historial_precios_anuncio on motor.historial_precios (anuncio_id, fecha desc);

-- El cambio de precio se apunta solo, pase por donde pase la actualización
create or replace function motor.apuntar_cambio_precio() returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.precio is not null then
      insert into motor.historial_precios (anuncio_id, inmueble_id, precio_anterior, precio_nuevo, variacion_pct)
      values (new.id, new.inmueble_id, null, new.precio, null);
    end if;
  elsif new.precio is distinct from old.precio and new.precio is not null then
    insert into motor.historial_precios (anuncio_id, inmueble_id, precio_anterior, precio_nuevo, variacion_pct)
    values (new.id, new.inmueble_id, old.precio, new.precio,
            case when old.precio > 0 then round((new.precio - old.precio) * 100.0 / old.precio, 2) end);
  end if;
  return new;
end $$;
drop trigger if exists anuncios_fuente_precio on motor.anuncios_fuente;
create trigger anuncios_fuente_precio after insert or update of precio on motor.anuncios_fuente
  for each row execute function motor.apuntar_cambio_precio();

-- ---------------------------------------------------------------------
-- Feeds XML que nos ceden las agencias (Kyero, formato idealista, Inmovilla, Witei...)
-- ---------------------------------------------------------------------
create table if not exists motor.fuentes_xml_agencias (
  id               bigint generated always as identity primary key,
  agencia_id       uuid,                              -- agencies.id de FincaData (si es cliente)
  nombre_agencia   text not null,
  url_feed         text not null unique,
  formato          text not null default 'kyero' check (formato in ('kyero', 'idealista', 'inmovilla', 'witei', 'auto')),
  activo           boolean not null default true,
  ultima_lectura   timestamptz,
  ultimo_estado    text,                              -- 'ok: 124 anuncios' o el error
  etag             text,
  last_modified    text,
  anuncios_leidos  integer not null default 0,
  creado           timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Vigilancia de captación y alertas
-- ---------------------------------------------------------------------
create table if not exists motor.vigilancias (
  id               bigint generated always as identity primary key,
  agencia_id       uuid not null,
  usuario_id       uuid,
  codigos_postales char(5)[] not null,
  operacion        text not null default 'venta',
  solo_particulares boolean not null default true,
  bajada_min_pct   numeric(4, 1) not null default 5,
  dias_quemado     smallint not null default 150,
  canal            text not null default 'telegram' check (canal in ('telegram', 'whatsapp', 'webhook')),
  destino          text not null,                     -- chat_id de Telegram, número de WhatsApp o URL
  activo           boolean not null default true,
  creado           timestamptz not null default now()
);
create index if not exists vigilancias_cps on motor.vigilancias using gin (codigos_postales) where activo;

create table if not exists motor.alertas_enviadas (
  id           bigint generated always as identity primary key,
  vigilancia_id bigint not null references motor.vigilancias (id) on delete cascade,
  inmueble_id  bigint not null references motor.inmuebles_unicos (id) on delete cascade,
  tipo         text not null check (tipo in ('particular_nuevo', 'bajada_precio', 'quemado')),
  clave        text not null,                          -- evita repetir la misma alerta (p. ej. el precio)
  enviada      timestamptz not null default now(),
  resultado    text,
  unique (vigilancia_id, inmueble_id, tipo, clave)
);

-- ---------------------------------------------------------------------
-- Vistas para la API
-- ---------------------------------------------------------------------
create or replace view motor.v_inmuebles as
select i.*,
       extract(day from now() - i.primera_deteccion)::int as dias_mercado,
       (select count(*) from motor.anuncios_fuente a where a.inmueble_id = i.id and a.estado = 'activo') as anuncios_activos,
       (select count(distinct coalesce(a.nombre_agencia, a.fuente)) from motor.anuncios_fuente a
         where a.inmueble_id = i.id and a.estado = 'activo' and a.tipo_anunciante = 'agencia') as n_agencias,
       (select h.variacion_pct from motor.historial_precios h where h.inmueble_id = i.id and h.variacion_pct is not null
         order by h.fecha desc limit 1) as ultima_variacion_pct
from motor.inmuebles_unicos i;
