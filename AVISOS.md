# Avisos por email a compradores

Cuando un agente marca en un comprador **«Enviarle por email los inmuebles nuevos que encajen»**, la función `buyer-alerts` le envía un email con los anuncios nuevos del portal que cumplen sus criterios (operación, tipo, zona, precio máximo, metros y habitaciones). Cada email:

- lleva el nombre, el color y el teléfono del agente, y las respuestas le llegan a él;
- enlaza a cada anuncio (`?anuncio=<id>`);
- incluye un enlace para darse de baja (`baja.html`) y la cabecera `List-Unsubscribe`;
- queda apuntado en el historial del comprador.

Mientras no actives los envíos automáticos, el agente puede mandar las coincidencias desde su propio correo con el botón **«✉️ Enviar por email»** de cada comprador.

## 1. Base de datos

Vuelve a ejecutar `supabase/schema_pro.sql` en **SQL Editor** (se puede ejecutar las veces que haga falta). Añade las columnas de avisos, la tabla de la agenda, la de fichas compartidas y la función de baja.

## 2. Cuenta de envío (Resend)

1. Crea una cuenta en <https://resend.com> (el plan gratuito permite 3.000 emails al mes).
2. En **Domains**, añade tu dominio (p. ej. `fincadata.es`) y crea los registros DNS que te indica. Sin dominio propio solo puedes enviarte emails a ti mismo, para probar.
3. En **API Keys**, crea una clave con permiso de envío.

## 3. Publicar la función

Con la [CLI de Supabase](https://supabase.com/docs/guides/cli):

```bash
supabase login
supabase link --project-ref fcgxrvohfaofrzvqtsbc
supabase secrets set RESEND_API_KEY=re_xxx ALERT_FROM="FincaData <avisos@tudominio.es>" \
  SITE_URL=https://fincadata.es/ CRON_SECRET=una-contraseña-larga-inventada
supabase functions deploy buyer-alerts --no-verify-jwt
```

Las claves **solo** se guardan en los secretos de Supabase: nunca en `config.js` ni en el repositorio.

Prueba sin enviar nada (`dry=1` dice a quién se enviaría):

```bash
curl -X POST "https://fcgxrvohfaofrzvqtsbc.supabase.co/functions/v1/buyer-alerts?dry=1" -H "x-cron-secret: una-contraseña-larga-inventada"
```

## 4. Programarla (una vez al día)

En Supabase → **Integrations → Cron** activa `pg_cron` y `pg_net`, y en **SQL Editor** ejecuta (cambia la contraseña por la tuya):

```sql
select cron.schedule('avisos-compradores', '0 9 * * *', $$
  select net.http_post(
    url := 'https://fcgxrvohfaofrzvqtsbc.supabase.co/functions/v1/buyer-alerts',
    headers := '{"Content-Type": "application/json", "x-cron-secret": "una-contraseña-larga-inventada"}'::jsonb
  );
$$);
```

(La hora está en UTC: `0 9` son las 10:00 en invierno en la España peninsular.)

## 5. Activarlo en la web

En `config.js` pon `alertsEnabled: true`. Así desaparece la nota que dice que los envíos automáticos aún no están activados.

## Protección de datos

- El agente es el responsable de los datos de sus compradores y debe tener su permiso para enviarle avisos. La web guarda la fecha en que se activó (`alert_consent_at`).
- Al pulsar «Darme de baja», los avisos de ese comprador se desactivan al momento.
- Resend aparece como encargado del tratamiento en `privacidad.html`.

## Avisos de bajada de precio

Cualquier usuario con sesión puede pulsar «🔔 Avisarme si baja» en un anuncio. La misma función `buyer-alerts` comprueba cada día los anuncios seguidos (tabla `price_watches`) y envía un email con los que han bajado. El enlace de baja del email (`baja.html?w=…`) deja de seguir ese anuncio. Vuelve a ejecutar `supabase/schema_pro.sql` y a publicar la función para activarlo. Sin sesión, el aviso aparece en la propia web al volver a entrar.

## Resumen diario por email para agentes

Cada agente puede activar en **Avisos → 📧 Resumen diario por email** un email por la mañana con:

- los anuncios nuevos de su zona de captación (webs de inmobiliarias, Landerist);
- las bajadas de precio de la zona que aún no se le han enviado;
- los anuncios nuevos que encajan con sus compradores;
- su agenda del día;
- el termómetro de la zona (oferta, nuevos de la semana, días publicados y precio pedido).

Elige la hora (de 7:00 a 11:00) y qué apartados quiere. Si un día no hay nada nuevo, no se envía. El botón «Enviarme uno de prueba ahora» se lo manda al momento.

Para activarlo (usa los mismos secretos que `buyer-alerts`):

1. En **SQL Editor** ejecuta `supabase/resumen_diario.sql`.
2. Publica la función:

   ```bash
   supabase functions deploy daily-digest --no-verify-jwt
   ```

3. Prográmala **cada hora** (ella decide a quién le toca según la hora de Madrid):

   ```sql
   select cron.schedule('resumen-diario', '5 * * * *', $$
     select net.http_post(
       url := 'https://fcgxrvohfaofrzvqtsbc.supabase.co/functions/v1/daily-digest',
       headers := '{"Content-Type": "application/json", "x-cron-secret": "una-contraseña-larga-inventada"}'::jsonb
     );
   $$);
   ```

4. Con `alertsEnabled: true` en `config.js` desaparece el aviso de que los envíos aún no están activos.

El enlace «Darme de baja» del email (`baja.html?d=…`) desactiva el resumen al momento.
