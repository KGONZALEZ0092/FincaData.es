(function () { // Conserva los ajustes guardados con el nombre anterior de la web
  try { [localStorage, sessionStorage].forEach(function (st) {
    if (st.getItem("fincadata_migrated")) return;
    for (var i = st.length - 1; i >= 0; i--) { var k = st.key(i); var old = "viv" + "iendia";
      if (k && k.indexOf(old) === 0) { var nk = "fincadata" + k.slice(old.length); if (st.getItem(nk) === null) st.setItem(nk, st.getItem(k)); st.removeItem(k); } }
    st.setItem("fincadata_migrated", "1"); }); } catch (e) {}
})();
// =====================================================================
// Configuración pública de FincaData
// ---------------------------------------------------------------------
// Rellena supabaseUrl y supabaseAnonKey con los datos de tu proyecto:
//   Supabase → Project Settings → API (o "Connect")
//     · Project URL              → supabaseUrl
//     · anon / publishable key   → supabaseAnonKey
//
// La clave "anon" (o "publishable") está pensada para ir en el navegador:
// la seguridad la ponen las políticas de supabase/schema.sql.
// ⚠️ NUNCA pongas aquí la clave "service_role" (o "secret").
//
// Si se dejan vacíos, la web funciona en modo demo: los anuncios se
// guardan solo en este navegador.
// =====================================================================
window.FINCADATA_CONFIG = {
  supabaseUrl: "https://fcgxrvohfaofrzvqtsbc.supabase.co",
  supabaseAnonKey: "sb_publishable_X2LO-71W24K62CPkrElY3g_snuC14IY",

  // Acceso privado: la web solo se puede usar con una cuenta invitada desde Supabase
  // (Authentication → Users → «Invite user»). Ponlo en false para abrirla al público.
  privateAccess: true,

  // ---- Datos del titular de la web (aviso legal y privacidad) ----
  // Obligatorios por la LSSI y el RGPD antes de abrir la web al público o cobrar.
  // ---- Avisos por email a compradores (ver AVISOS.md) ----
  // Ponlo a true cuando hayas publicado la función buyer-alerts y su programación.
  alertsEnabled: false,

  // ---- Motor de anuncios (carpeta motor/ del repositorio) ----
  // Dirección de su API cuando esté desplegada (por ejemplo "https://api.fincadata.es"). Vacío: la tarjeta
  // de captación usa solo los anuncios de Landerist que ya tiene la web, sin particulares ni teléfonos.
  motorApiUrl: "",

  // Email al que llegan los comentarios si la tabla feedback de Supabase no está creada
  // (si lo dejas vacío se usa legal.email). Ver supabase/feedback.sql.
  feedbackEmail: "",

  legal: {
    titular: "",      // Nombre y apellidos, o razón social
    nif: "",          // NIF / CIF
    domicilio: "",    // Dirección completa
    email: "info@fincadata.es", // Email de contacto y para ejercer los derechos de privacidad
    registro: ""      // Solo empresas: datos del Registro Mercantil (opcional)
  },

  // ---- Planes de pago (ver PAGOS.md) ----
  // false: todas las funciones Pro están desbloqueadas para todos.
  // true: las funciones Pro piden una suscripción activa (tabla subscriptions).
  requirePlan: false,
  // Precios que se muestran en precios.html y en la Oficina (cámbialos por los tuyos)
  prices: { pro: "29 €/mes", agencia: "79 €/mes" },
  trialDays: 14,
  // Enlaces de pago de Stripe (Payment Links) y del portal de cliente
  stripe: {
    pro: "",
    agencia: "",
    portal: ""
  }
};
