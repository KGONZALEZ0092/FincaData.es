// Acceso privado de FincaData
// Con privateAccess activado en config.js, la web solo se puede usar con una cuenta invitada (Supabase Auth).
// Las cuentas se crean desde Supabase → Authentication → Users → «Invite user». No hay registro abierto.
(() => {
  "use strict";
  const CFG = window.FINCADATA_CONFIG || {};
  if (!CFG.privateAccess) return;

  const root = document.documentElement;
  root.classList.add("fd-locked");
  const css = document.createElement("style");
  css.textContent = `
    html.fd-locked body > *:not(#fdGate) { visibility: hidden !important; }
    html.fd-locked body { overflow: hidden !important; }
    #fdGate { position: fixed; inset: 0; z-index: 99999; display: flex; align-items: center; justify-content: center; padding: 20px;
      background: radial-gradient(1200px 600px at 20% 0%, rgba(74,222,128,.14), transparent 60%), radial-gradient(900px 500px at 100% 100%, rgba(192,132,252,.16), transparent 60%), #070d19;
      font-family: Inter, system-ui, -apple-system, Segoe UI, sans-serif; color: #f8fafc; }
    #fdGate[hidden] { display: none; }
    .fdg-card { width: 100%; max-width: 400px; background: rgba(15,23,42,.88); border: 1px solid rgba(148,163,184,.25); border-radius: 20px; padding: 28px 26px 22px; box-shadow: 0 20px 60px rgba(0,0,0,.45); }
    .fdg-brand { display: flex; align-items: center; gap: 10px; margin-bottom: 6px; }
    .fdg-brand b { font: 800 1.5rem "Space Grotesk", Inter, sans-serif; letter-spacing: -.02em; }
    .fdg-brand b span { color: #4ade80; }
    .fdg-sub { margin: 0 0 20px; color: #94a3b8; font-size: .9rem; line-height: 1.45; }
    .fdg-card label { display: block; font-size: .78rem; font-weight: 700; color: #cbd5e1; margin: 12px 0 5px; }
    .fdg-card input { width: 100%; box-sizing: border-box; font: inherit; font-size: .95rem; padding: 11px 12px; border-radius: 12px; border: 1px solid rgba(148,163,184,.35); background: #0b1220; color: #f8fafc; outline: none; }
    .fdg-card input:focus { border-color: #4ade80; box-shadow: 0 0 0 3px rgba(74,222,128,.18); }
    .fdg-btn { width: 100%; margin-top: 18px; font: inherit; font-weight: 800; font-size: .95rem; padding: 12px; border: 0; border-radius: 12px; cursor: pointer; background: #22c55e; color: #052e16; }
    .fdg-btn:disabled { opacity: .6; cursor: wait; }
    .fdg-link { background: none; border: 0; padding: 0; font: inherit; font-size: .82rem; color: #c084fc; cursor: pointer; text-decoration: underline; }
    .fdg-row { display: flex; justify-content: space-between; gap: 10px; margin-top: 14px; flex-wrap: wrap; }
    .fdg-msg { min-height: 1.2em; margin-top: 12px; font-size: .84rem; line-height: 1.4; }
    .fdg-msg.err { color: #fca5a5; } .fdg-msg.ok { color: #86efac; }
    .fdg-foot { margin-top: 18px; padding-top: 14px; border-top: 1px solid rgba(148,163,184,.18); font-size: .78rem; color: #94a3b8; line-height: 1.45; }
    .fdg-foot a { color: #4ade80; }
    @media (prefers-color-scheme: light) { html[data-theme="light"] #fdGate { color-scheme: dark; } }
  `;
  document.head.appendChild(css);

  const LOGO = '<svg viewBox="0 0 120 120" width="42" height="42" fill="none" aria-hidden="true"><rect width="120" height="120" rx="26" fill="#0b1220"/><polygon points="26,34 86,24 96,86 34,96" stroke="#4ade80" stroke-width="6" stroke-linejoin="round"/><path d="M48 76 V44 H70 M48 60 H64" stroke="#4ade80" stroke-width="7" stroke-linecap="round" stroke-linejoin="round"/><circle cx="26" cy="34" r="5" fill="#4ade80"/><circle cx="86" cy="24" r="5" fill="#4ade80"/><circle cx="96" cy="86" r="5" fill="#4ade80"/><circle cx="34" cy="96" r="5" fill="#4ade80"/></svg>';
  const contact = CFG.legal?.email || CFG.feedbackEmail || "";
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let sb = null;
  try {
    if (CFG.supabaseUrl && CFG.supabaseAnonKey && window.supabase?.createClient) {
      sb = window.supabase.createClient(CFG.supabaseUrl, CFG.supabaseAnonKey);
      window.FD_SB = sb; // la web reutiliza este cliente
    }
  } catch (_) {}

  let gate;
  function view(mode, msg = "", kind = "") {
    const forms = {
      login: `
        <form data-f="login" novalidate>
          <label for="fdgEmail">Correo</label>
          <input id="fdgEmail" type="email" autocomplete="username" required />
          <label for="fdgPass">Contraseña</label>
          <input id="fdgPass" type="password" autocomplete="current-password" required />
          <button class="fdg-btn" type="submit">Entrar</button>
          <div class="fdg-row">
            <button type="button" class="fdg-link" data-go="link">Entrar con un enlace por correo</button>
            <button type="button" class="fdg-link" data-go="reset">¿Has olvidado la contraseña?</button>
          </div>
        </form>`,
      link: `
        <form data-f="link" novalidate>
          <label for="fdgEmail">Correo de tu cuenta</label>
          <input id="fdgEmail" type="email" autocomplete="username" required />
          <button class="fdg-btn" type="submit">Enviarme el enlace</button>
          <div class="fdg-row"><button type="button" class="fdg-link" data-go="login">Volver</button></div>
        </form>`,
      reset: `
        <form data-f="reset" novalidate>
          <label for="fdgEmail">Correo de tu cuenta</label>
          <input id="fdgEmail" type="email" autocomplete="username" required />
          <button class="fdg-btn" type="submit">Enviar enlace para cambiarla</button>
          <div class="fdg-row"><button type="button" class="fdg-link" data-go="login">Volver</button></div>
        </form>`,
      setpass: `
        <form data-f="setpass" novalidate>
          <label for="fdgPass">Nueva contraseña (mínimo 8 caracteres)</label>
          <input id="fdgPass" type="password" autocomplete="new-password" minlength="8" required />
          <label for="fdgPass2">Repítela</label>
          <input id="fdgPass2" type="password" autocomplete="new-password" minlength="8" required />
          <button class="fdg-btn" type="submit">Guardar y entrar</button>
        </form>`,
      nosb: `<p class="fdg-msg err">No se puede conectar con el servidor de acceso. Revisa tu conexión y vuelve a cargar la página.</p>`
    };
    const sub = mode === "setpass" ? "Crea tu contraseña para entrar en FincaData." : "Versión privada para profesionales inmobiliarios. Entra con la cuenta que te hemos facilitado.";
    gate.innerHTML = `
      <div class="fdg-card" role="dialog" aria-modal="true" aria-labelledby="fdgTitle">
        <div class="fdg-brand">${LOGO}<b id="fdgTitle">Finca<span>Data</span></b></div>
        <p class="fdg-sub">${sub}</p>
        ${forms[mode] || forms.login}
        <div class="fdg-msg ${kind}" role="status">${esc(msg)}</div>
        <div class="fdg-foot">¿Eres una inmobiliaria y quieres probarla?${contact ? ` Escríbenos a <a href="mailto:${esc(contact)}?subject=${encodeURIComponent("Quiero probar FincaData")}">${esc(contact)}</a>.` : " Pide acceso a quien te ha enviado el enlace."}</div>
      </div>`;
    const f = gate.querySelector("form");
    gate.querySelectorAll("[data-go]").forEach((b) => b.addEventListener("click", () => {
      const email = gate.querySelector("#fdgEmail")?.value || "";
      view(b.dataset.go); const e = gate.querySelector("#fdgEmail"); if (e) e.value = email;
      (e || gate.querySelector("input"))?.focus();
    }));
    if (f) f.addEventListener("submit", (e) => { e.preventDefault(); submit(f.dataset.f); });
    setTimeout(() => gate.querySelector("input")?.focus(), 30);
  }

  const msg = (t, kind = "err") => { const m = gate.querySelector(".fdg-msg"); if (m) { m.className = `fdg-msg ${kind}`; m.textContent = t; } };
  const ERR = (e) => {
    const m = String(e?.message || e || "");
    if (/invalid login credentials/i.test(m)) return "Correo o contraseña incorrectos. Si tu cuenta se creó con un enlace por correo, todavía no tiene contraseña: usa «¿Has olvidado la contraseña?» para crear una.";
    if (/error sending|smtp|email rate/i.test(m)) return "No se ha podido enviar el correo ahora mismo (límite de envíos de Supabase). Prueba de nuevo en una hora o entra con tu contraseña.";
    if (/email not confirmed/i.test(m)) return "Todavía no has confirmado tu correo: abre el enlace de invitación que te enviamos.";
    if (/signups? not allowed|user not found|otp_disabled/i.test(m)) return "Ese correo no tiene acceso. Pide una invitación.";
    if (/rate limit|too many/i.test(m)) return "Demasiados intentos. Espera un minuto y vuelve a probar.";
    if (/password/i.test(m) && /(short|least|weak)/i.test(m)) return "La contraseña es demasiado corta o sencilla.";
    return `No se ha podido completar (${m || "error de conexión"}).`;
  };

  async function submit(kind) {
    const btn = gate.querySelector(".fdg-btn");
    const email = (gate.querySelector("#fdgEmail")?.value || "").trim();
    const pass = gate.querySelector("#fdgPass")?.value || "";
    if (kind !== "setpass" && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return msg("Escribe un correo válido.");
    btn.disabled = true;
    try {
      if (kind === "login") {
        if (!pass) { msg("Escribe tu contraseña."); return; }
        const { error } = await sb.auth.signInWithPassword({ email, password: pass });
        if (error) throw error;
      } else if (kind === "link") {
        const { error } = await sb.auth.signInWithOtp({ email, options: { shouldCreateUser: false, emailRedirectTo: location.origin + location.pathname } });
        if (error) throw error;
        msg(`Si ${email} tiene acceso, te llegará un enlace para entrar. Ábrelo desde este dispositivo.`, "ok");
      } else if (kind === "reset") {
        const { error } = await sb.auth.resetPasswordForEmail(email, { redirectTo: location.origin + location.pathname });
        if (error) throw error;
        msg(`Si ${email} tiene acceso, te llegará un enlace para crear una contraseña nueva.`, "ok");
      } else if (kind === "setpass") {
        const p2 = gate.querySelector("#fdgPass2")?.value || "";
        if (pass.length < 8) { msg("La contraseña debe tener al menos 8 caracteres."); return; }
        if (pass !== p2) { msg("Las dos contraseñas no coinciden."); return; }
        const { error } = await sb.auth.updateUser({ password: pass });
        if (error) throw error;
        needPass = false;
        unlock();
      }
    } catch (e) { msg(ERR(e)); } finally { btn.disabled = false; }
  }

  let unlocked = false, needPass = false;
  function unlock() {
    if (unlocked || needPass) return;
    unlocked = true;
    root.classList.remove("fd-locked");
    if (gate) gate.hidden = true;
    // El mapa se dibujó oculto: que recalcule su tamaño
    setTimeout(() => { try { window.VV?.map?.invalidateSize?.(); } catch (_) {} window.dispatchEvent(new Event("resize")); }, 60);
  }
  function lock() {
    unlocked = false;
    root.classList.add("fd-locked");
    if (gate) { gate.hidden = false; view("login"); }
  }

  // Enlaces de invitación y de cambio de contraseña llegan con #...type=invite|recovery
  const hash = new URLSearchParams(location.hash.replace(/^#/, ""));
  if (/^(invite|recovery|signup)$/.test(hash.get("type") || "")) needPass = true;

  function mount() {
    gate = document.createElement("div");
    gate.id = "fdGate";
    document.body.appendChild(gate);
    if (!sb) { view("nosb"); return; }
    view(needPass ? "setpass" : "login");
    sb.auth.onAuthStateChange((event, session) => {
      if (event === "PASSWORD_RECOVERY") { needPass = true; root.classList.add("fd-locked"); gate.hidden = false; view("setpass"); return; }
      if (session?.user) { if (needPass) { if (!gate.querySelector('[data-f="setpass"]')) view("setpass"); } else unlock(); }
      else if (event === "SIGNED_OUT") lock();
    });
    sb.auth.getSession().then(({ data }) => { if (data?.session?.user && !needPass) unlock(); });
  }
  if (document.body) mount(); else document.addEventListener("DOMContentLoaded", mount, { once: true });

  window.FDAcceso = { signOut: async () => { try { await sb?.auth.signOut(); } catch (_) {} lock(); } };
})();
