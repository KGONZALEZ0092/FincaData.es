/* Viviendia · «Enviar comentario»: errores, sugerencias y datos que faltan.
   Se guarda en la tabla feedback de Supabase (ver supabase/feedback.sql). Si no está disponible,
   abre el correo con el texto preparado (feedbackEmail o el email del aviso legal en config.js). */
(function () {
  const V = () => window.VV || {};
  const CFG = () => window.VIVIENDIA_CONFIG || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
  const toast = (t) => (window.showToast || V().showToast || ((m) => alert(m)))(t);
  const KINDS = [["error", "🐞 Algo no funciona"], ["dato", "📊 Un dato está mal o falta"], ["sugerencia", "💡 Sugerencia"], ["otro", "💬 Otro"]];
  const QUEUE = "viviendia_feedback_pending";

  function context() {
    const st = V().state || {};
    const rc = (st.rc || "").trim();
    const mode = document.body.classList.contains("mode-data") ? "Data" : "Anuncios";
    return { rc: rc || null, page: `${location.pathname}${location.hash ? location.hash.slice(0, 200) : ""} · ${mode}${st.catastro?.municipio ? ` · ${st.catastro.municipio}` : ""}`,
      device: `${navigator.userAgent.slice(0, 300)} · ${innerWidth}×${innerHeight}` };
  }

  function mailto(row) {
    const to = CFG().feedbackEmail || CFG().legal?.email || "";
    if (!to) return false;
    const body = `${row.message}\n\n— Tipo: ${row.kind}${row.rc ? `\n— Referencia catastral: ${row.rc}` : ""}\n— Página: ${row.page || ""}\n— Dispositivo: ${row.device || ""}`;
    location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent("Comentario sobre Viviendia")}&body=${encodeURIComponent(body)}`;
    return true;
  }

  async function send(row) {
    const sb = V().sb;
    if (sb) {
      const { error } = await sb.from("feedback").insert(row);
      if (!error) return "ok";
      console.warn("feedback", error.message);
    }
    if (mailto(row)) return "mail";
    try { const q = JSON.parse(localStorage.getItem(QUEUE) || "[]"); q.push({ ...row, at: new Date().toISOString() }); localStorage.setItem(QUEUE, JSON.stringify(q.slice(-20))); } catch (_) {}
    return "local";
  }

  function open(preset = {}) {
    const ui = window.VVPro?._ui;
    if (!ui?.openModal) { toast("No se puede abrir la ventana ahora mismo"); return; }
    const ctx = context();
    const email = V().user?.email || "";
    const box = ui.openModal(`${ui.head("💬 Enviar comentario", "Cuéntanos qué falla, qué dato falta o qué te gustaría que hiciera Viviendia")}
      <div class="pro-body"><div class="pro-card fb-card">
        <div class="fb-kinds">${KINDS.map(([k, l]) => `<label class="fb-kind"><input type="radio" name="fbKind" value="${k}" ${k === (preset.kind || "sugerencia") ? "checked" : ""}/> <span>${l}</span></label>`).join("")}</div>
        <label class="pro-field">Tu comentario<textarea id="fbMsg" maxlength="4000" rows="6" placeholder="Por ejemplo: en esta parcela la superficie no coincide con la de la nota simple… / Me gustaría poder…">${esc(preset.message || "")}</textarea></label>
        <label class="pro-field">Tu email (opcional, para contestarte)<input id="fbEmail" type="email" maxlength="200" value="${esc(email)}" placeholder="nombre@inmobiliaria.es" /></label>
        <label class="fb-ctx"><input type="checkbox" id="fbCtx" checked /> <span>Incluir ${ctx.rc ? `la referencia catastral <b>${esc(ctx.rc)}</b>, ` : ""}la pantalla y el tipo de dispositivo, para encontrar el problema más rápido</span></label>
        <div class="of-item-actions"><button type="button" class="pro-btn primary" id="fbSend">Enviar</button></div>
        <div class="pro-muted">Solo lo lee el equipo de Viviendia. No incluyas datos personales de terceros. <a href="guia.html" target="_blank" rel="noopener">Guía rápida ↗</a></div>
      </div></div>`);
    if (!box) return;
    const q = (s) => box.querySelector(s);
    setTimeout(() => q("#fbMsg")?.focus(), 50);
    q("#fbSend").addEventListener("click", async (e) => {
      const message = q("#fbMsg").value.trim();
      if (message.length < 3) { toast("Escribe tu comentario"); q("#fbMsg").focus(); return; }
      const mail = q("#fbEmail").value.trim();
      if (mail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(mail)) { toast("Revisa el email"); q("#fbEmail").focus(); return; }
      const withCtx = q("#fbCtx").checked;
      const row = { kind: box.querySelector("input[name=fbKind]:checked")?.value || "otro", message, email: mail || null, rc: withCtx ? ctx.rc : null, page: withCtx ? ctx.page : null, device: withCtx ? ctx.device : null };
      const btn = e.currentTarget; btn.disabled = true; btn.textContent = "Enviando…";
      const res = await send(row).catch(() => "local");
      if (res === "ok") { ui.closeModal(); toast("¡Gracias! Hemos recibido tu comentario"); }
      else if (res === "mail") { ui.closeModal(); toast("Se ha abierto tu correo con el comentario preparado"); }
      else { btn.disabled = false; btn.textContent = "Enviar"; toast("No se ha podido enviar ahora. Lo guardamos en este dispositivo; vuelve a intentarlo más tarde"); }
    });
  }

  const css = document.createElement("style");
  css.textContent = `.fb-card { display: grid; gap: 10px; }
    .fb-kinds { display: grid; grid-template-columns: 1fr 1fr; gap: 6px; }
    .fb-kind { display: flex; gap: 6px; align-items: center; padding: 8px 10px; border: 1px solid rgba(148,163,184,.3); border-radius: 10px; cursor: pointer; font-size: .82rem; }
    .fb-kind:has(input:checked) { border-color: var(--accent, #a855f7); background: rgba(168,85,247,.12); }
    .fb-ctx { display: flex; gap: 8px; align-items: flex-start; font-size: .78rem; color: var(--tx-2, #94a3b8); }
    .fb-ctx input { margin-top: 2px; }
    @media (max-width: 520px) { .fb-kinds { grid-template-columns: 1fr; } }`;
  document.head.appendChild(css);
  document.addEventListener("click", (e) => { const b = e.target.closest("[data-feedback]"); if (b) { e.preventDefault(); open({ kind: b.dataset.feedback || undefined }); } });
  window.VVFeedback = { open, _send: send };
})();
