-- =====================================================================
-- FincaData · Capa de privacidad (RGPD / LOPDGDD)
-- Lista Robinson, oposición, auditoría de accesos a contactos y retención.
-- Ejecutar después de 001_motor.sql. Se puede repetir.
-- =====================================================================

-- ---------------------------------------------------------------------
-- Exclusiones: Lista Robinson (ficheros de la Adigital) y oposiciones ante FincaData.
-- Solo huellas SHA-256 del teléfono normalizado (+34XXXXXXXXX); nunca el número.
-- ---------------------------------------------------------------------
create table if not exists motor.registro_exclusiones_robinson (
  telefono_sha256  char(64) primary key,
  origen           text not null check (origen in ('lista_robinson', 'oposicion_fincadata', 'supresion_fincadata')),
  fecha_alta       timestamptz not null default now(),
  fecha_actualizacion timestamptz not null default now(),
  lote_importacion text                                   -- nombre del fichero Robinson del que viene
);
create index if not exists exclusiones_origen on motor.registro_exclusiones_robinson (origen, fecha_actualizacion);

-- Importaciones de la Lista Robinson (para saber qué versión se está usando)
create table if not exists motor.importaciones_robinson (
  id            bigint generated always as identity primary key,
  fichero       text not null,
  filas_leidas  integer not null,
  filas_validas integer not null,
  altas         integer not null,
  importado     timestamptz not null default now()
);

-- ---------------------------------------------------------------------
-- Estado RGPD del anuncio y teléfono cifrado
-- ---------------------------------------------------------------------
alter table motor.anuncios_fuente add column if not exists telefono_cifrado text;        -- Fernet (clave solo en el servidor)
alter table motor.anuncios_fuente add column if not exists telefono_sha256 char(64);     -- para cruzar con Robinson
alter table motor.anuncios_fuente add column if not exists estado_rgpd text not null default 'pendiente_verificacion';
alter table motor.anuncios_fuente drop constraint if exists anuncios_fuente_estado_rgpd_check;
alter table motor.anuncios_fuente add constraint anuncios_fuente_estado_rgpd_check
  check (estado_rgpd in ('pendiente_verificacion', 'apto_contacto', 'bloqueado_robinson', 'baja_solicitada', 'anonimizado'));
alter table motor.anuncios_fuente add column if not exists fecha_expiracion_dato timestamptz;
alter table motor.anuncios_fuente add column if not exists fecha_captura_contacto timestamptz;
create index if not exists anuncios_fuente_sha on motor.anuncios_fuente (telefono_sha256) where telefono_sha256 is not null;
create index if not exists anuncios_fuente_expira on motor.anuncios_fuente (fecha_expiracion_dato) where telefono_cifrado is not null;

-- Si el anuncio pasa a baja, el dato de contacto caduca en 60 días (y la tarea diaria lo borra a los 30
-- días de la baja si antes no ha caducado por esta vía)
create or replace function motor.fijar_expiracion_dato() returns trigger language plpgsql as $$
begin
  if new.estado = 'baja' and (old.estado is distinct from 'baja') then
    new.fecha_baja := coalesce(new.fecha_baja, now());
    new.fecha_expiracion_dato := least(coalesce(new.fecha_expiracion_dato, 'infinity'), now() + interval '60 days');
  elsif new.estado = 'activo' and old.estado = 'baja' then
    new.fecha_baja := null;
    new.fecha_expiracion_dato := null;
  end if;
  return new;
end $$;
drop trigger if exists anuncios_fuente_expira on motor.anuncios_fuente;
create trigger anuncios_fuente_expira before update of estado on motor.anuncios_fuente
  for each row execute function motor.fijar_expiracion_dato();

-- Una exclusión nueva bloquea al momento todos los anuncios con ese teléfono
create or replace function motor.aplicar_exclusion() returns trigger language plpgsql as $$
begin
  update motor.anuncios_fuente
     set estado_rgpd = case when new.origen = 'lista_robinson' then 'bloqueado_robinson' else 'baja_solicitada' end,
         telefono_cifrado = case when new.origen = 'supresion_fincadata' then null else telefono_cifrado end
   where telefono_sha256 = new.telefono_sha256
     and estado_rgpd not in ('baja_solicitada', 'anonimizado');
  return new;
end $$;
drop trigger if exists exclusiones_aplicar on motor.registro_exclusiones_robinson;
create trigger exclusiones_aplicar after insert or update on motor.registro_exclusiones_robinson
  for each row execute function motor.aplicar_exclusion();

-- ---------------------------------------------------------------------
-- Auditoría de accesos a datos de contacto (obligatoria, solo se añade: no se edita ni se borra)
-- ---------------------------------------------------------------------
create table if not exists motor.log_accesos_contacto (
  id                 bigint generated always as identity primary key,
  agencia_id         uuid not null,
  usuario_id         uuid not null,
  anuncio_fuente_id  bigint not null references motor.anuncios_fuente (id) on delete restrict,
  accion             text not null default 'desbloqueo' check (accion in ('desbloqueo', 'visualizacion', 'denegado')),
  motivo_denegacion  text,
  base_legitimadora  text not null,
  ip                 inet,
  user_agent         text,
  fecha_utc          timestamptz not null default (now() at time zone 'utc')
);
create index if not exists log_accesos_agencia on motor.log_accesos_contacto (agencia_id, fecha_utc desc);
create index if not exists log_accesos_anuncio on motor.log_accesos_contacto (anuncio_fuente_id);

create or replace function motor.log_inmutable() returns trigger language plpgsql as $$
begin
  raise exception 'El registro de accesos no se puede modificar ni borrar';
end $$;
drop trigger if exists log_accesos_inmutable on motor.log_accesos_contacto;
create trigger log_accesos_inmutable before update or delete on motor.log_accesos_contacto
  for each row execute function motor.log_inmutable();

-- ---------------------------------------------------------------------
-- Agencias: aceptación del contrato de encargado/corresponsable del tratamiento
-- ---------------------------------------------------------------------
create table if not exists motor.agencias_cumplimiento (
  agencia_id           uuid primary key,
  contrato_version     text,
  contrato_aceptado    timestamptz,
  contrato_aceptado_por uuid,
  contrato_ip          inet,
  limite_desbloqueos_dia smallint not null default 30
);

-- ---------------------------------------------------------------------
-- Solicitudes de supresión desde fincadata.es (verificación por SMS)
-- ---------------------------------------------------------------------
create table if not exists motor.solicitudes_supresion (
  id              uuid primary key default gen_random_uuid(),
  telefono_sha256 char(64) not null,
  codigo_sha256   char(64) not null,                 -- el código SMS, también con huella
  intentos        smallint not null default 0,
  creada          timestamptz not null default now(),
  expira          timestamptz not null default now() + interval '15 minutes',
  verificada      timestamptz,
  ip              inet
);
create index if not exists solicitudes_supresion_tel on motor.solicitudes_supresion (telefono_sha256, creada desc);

-- ---------------------------------------------------------------------
-- Retención: anonimiza contactos de anuncios dados de baja hace más de 30 días
-- o con el dato caducado. Devuelve cuántos ha limpiado.
-- ---------------------------------------------------------------------
create or replace function motor.purgar_contactos_caducados() returns integer language plpgsql as $$
declare n integer;
begin
  update motor.anuncios_fuente
     set telefono_cifrado = null,
         telefono_hash = null,
         telefono_sha256 = null,
         estado_rgpd = 'anonimizado'
   where (telefono_cifrado is not null or telefono_sha256 is not null)
     and ( (estado = 'baja' and fecha_baja < now() - interval '30 days')
        or (fecha_expiracion_dato is not null and fecha_expiracion_dato < now()) );
  get diagnostics n = row_count;
  delete from motor.solicitudes_supresion where creada < now() - interval '2 days';
  return n;
end $$;
