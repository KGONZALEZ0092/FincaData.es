/* FincaData · Uso de la herramienta por las cuentas del piloto.
   Con la sesión iniciada se registra qué funciones se usan (botones, menús, fichas e informes), sin el contenido
   de las fichas. Solo el administrador de FincaData lo consulta, en Ajustes → Estadísticas del piloto. */
(function () {
  "use strict";
  const CFG = window.FINCADATA_CONFIG || {};
  const V = () => window.VV || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const enabled = CFG.usageTracking !== false;
  const queue = [];
  let timer = null, off = false;
  const device = () => (window.innerWidth >= 1024 ? "escritorio" : window.innerWidth >= 769 ? "tableta" : "movil");

  function log(name, detail) {
    if (!enabled || off || !V().user || !V().sb) return;
    queue.push({ name: String(name).slice(0, 60), detail: detail == null ? null : String(detail).slice(0, 80), device: device() });
    if (!timer) timer = setTimeout(flush, 8000);
  }
  async function flush() {
    timer = null;
    if (!queue.length || off || !V().sb || !V().user) { queue.length = 0; return; }
    const rows = queue.splice(0, 60);
    try {
      const { error } = await V().sb.from("usage_events").insert(rows);
      if (error && /relation|does not exist|schema cache|42P01/i.test(error.message || "")) off = true;
    } catch (_) {}
  }
  window.addEventListener("pagehide", flush);
  document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") flush(); });

  const label = (el) => (el.getAttribute("aria-label") || el.textContent || "").replace(/\s+/g, " ").trim().slice(0, 40);
  document.addEventListener("click", (e) => {
    const nav = e.target.closest("[data-nav]");
    if (nav) return log("menu", nav.dataset.nav);
    const b = e.target.closest("button, a.set-link, .pro-btn");
    if (!b) return;
    const id = b.id || "";
    if (/^(rbPrint|zrPdf|btnInformePdf)$/.test(id)) log("informe", id);
    const txt = label(b);
    if (txt) log("boton", id ? `${id}: ${txt}`.slice(0, 80) : txt);
  }, true);
  let lastRc = "";
  window.addEventListener("vv:parcel", () => {
    const rc = String(V().state?.rc || "").slice(0, 14);
    if (rc && rc !== lastRc) { lastRc = rc; log("ficha"); }
  });
  function session() {
    const k = "fincadata_usage_day";
    const d = new Date().toISOString().slice(0, 10);
    if (sessionStorage.getItem(k) === d) return;
    sessionStorage.setItem(k, d);
    log("sesion", document.body.classList.contains("mode-data") ? "data" : "portal");
  }
  document.addEventListener("vv:auth", (e) => { if (e.detail?.user) setTimeout(session, 1500); });

  // ---------------------------------------------------------------- panel del administrador
  const fmt = (n) => Number(n || 0).toLocaleString("es-ES");
  const when = (iso) => { if (!iso) return "—"; const d = (Date.now() - Date.parse(iso)) / 86400000; return d < 1 ? "hoy" : d < 2 ? "ayer" : `hace ${Math.floor(d)} días`; };
  async function openPanel(days = 30) {
    const ui = window.VVPro?._ui;
    if (!ui?.openModal) return;
    const box = ui.openModal(`${ui.head ? ui.head("📊 Estadísticas del piloto", "Uso de FincaData por las cuentas con sesión") : ""}<div class="pro-body"><div class="pro-card"><div class="pro-muted">Cargando…</div></div></div>`, { wide: true });
    if (!box) return;
    const [u, f] = await Promise.all([V().sb.rpc("admin_usage_users", { p_days: days }), V().sb.rpc("admin_usage_features", { p_days: days })]);
    const body = box.querySelector(".pro-body");
    if (u.error || f.error) {
      const m = (u.error || f.error).message || "";
      body.innerHTML = `<div class="pro-card"><div class="pro-muted">${/function|does not exist|schema cache/i.test(m) ? "Falta ejecutar en Supabase el último bloque de <code>supabase/schema_pro.sql</code> (uso del piloto)." : esc(m)}</div></div>`;
      return;
    }
    const users = u.data || [], feats = f.data || [];
    const active = users.filter((x) => x.events > 0);
    const totals = { fichas: active.reduce((a, x) => a + Number(x.fichas), 0), informes: active.reduce((a, x) => a + Number(x.informes), 0) };
    const byAgency = {};
    active.forEach((x) => { const k = x.agency || "Sin agencia"; byAgency[k] = byAgency[k] || { users: 0, fichas: 0, informes: 0, days: 0 }; byAgency[k].users++; byAgency[k].fichas += Number(x.fichas); byAgency[k].informes += Number(x.informes); byAgency[k].days = Math.max(byAgency[k].days, Number(x.days_active)); });
    const btns = feats.filter((x) => x.name === "boton").slice(0, 25);
    const menus = feats.filter((x) => x.name === "menu");
    body.innerHTML = `
      <div class="pro-card"><div class="pl-seg">${[7, 30, 90].map((d) => `<button type="button" class="pro-btn sm ${d === days ? "primary" : "ghost"}" data-pl-days="${d}">${d} días</button>`).join("")}
        <button type="button" class="pro-btn sm ghost" id="plCsv">⬇️ Descargar CSV</button></div>
        <div class="zr-kpis">
          <div class="zr-k"><small>Cuentas activas</small><b>${fmt(active.length)}</b><em>de ${fmt(users.length)} cuentas</em></div>
          <div class="zr-k"><small>Fichas abiertas</small><b>${fmt(totals.fichas)}</b></div>
          <div class="zr-k"><small>Informes</small><b>${fmt(totals.informes)}</b></div>
          <div class="zr-k"><small>Agencias activas</small><b>${fmt(Object.keys(byAgency).length)}</b></div>
        </div></div>
      <div class="pro-card"><h4>Inmobiliarias</h4><table class="pl-t"><tr><th>Agencia</th><th>Agentes activos</th><th>Fichas</th><th>Informes</th><th>Días con uso (máx.)</th></tr>
        ${Object.entries(byAgency).sort((a, b) => b[1].fichas - a[1].fichas).map(([k, v]) => `<tr><td>${esc(k)}</td><td>${fmt(v.users)}</td><td>${fmt(v.fichas)}</td><td>${fmt(v.informes)}</td><td>${fmt(v.days)}</td></tr>`).join("") || `<tr><td colspan="5">Sin uso en este periodo.</td></tr>`}</table></div>
      <div class="pro-card"><h4>Cuentas</h4><table class="pl-t"><tr><th>Usuario</th><th>Agencia</th><th>Último uso</th><th>Días</th><th>Fichas</th><th>Informes</th><th>Lo que más usa</th></tr>
        ${users.map((x) => `<tr${x.events ? "" : ' class="pl-idle"'}><td>${esc(x.name || x.email)}<small>${x.name ? esc(x.email) : ""}</small></td><td>${esc(x.agency || "—")}</td><td>${esc(when(x.last_at))}</td><td>${fmt(x.days_active)}</td><td>${fmt(x.fichas)}</td><td>${fmt(x.informes)}</td><td><small>${esc(x.top || "")}</small></td></tr>`).join("")}</table></div>
      <div class="pro-card"><h4>Funciones más usadas</h4><table class="pl-t"><tr><th>Botón</th><th>Veces</th><th>Cuentas</th></tr>
        ${btns.map((x) => `<tr><td>${esc(x.detail.replace(/^[A-Za-z0-9_-]+: /, ""))}</td><td>${fmt(x.events)}</td><td>${fmt(x.users)}</td></tr>`).join("") || `<tr><td colspan="3">Sin datos.</td></tr>`}</table>
        ${menus.length ? `<div class="pl-sub">Secciones: ${menus.map((x) => `${esc(x.detail)} (${fmt(x.events)})`).join(" · ")}</div>` : ""}</div>
      <div class="pro-muted">Solo se registran las acciones de las cuentas con sesión iniciada (qué botones y secciones se usan), no el contenido de las fichas.</div>`;
    body.querySelectorAll("[data-pl-days]").forEach((b) => b.addEventListener("click", () => { ui.closeModal?.(); openPanel(+b.dataset.plDays); }));
    body.querySelector("#plCsv").addEventListener("click", () => {
      const rows = [["usuario", "email", "agencia", "ultimo_uso", "dias_con_uso", "acciones", "fichas", "informes", "lo_que_mas_usa"],
        ...users.map((x) => [x.name, x.email, x.agency, x.last_at || "", x.days_active, x.events, x.fichas, x.informes, x.top || ""])];
      const csv = rows.map((r) => r.map((v) => `"${String(v ?? "").replace(/"/g, '""')}"`).join(";")).join("\n");
      const a = document.createElement("a");
      a.href = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
      a.download = `fincadata-piloto-${days}d.csv`; a.click();
    });
  }

  const css = document.createElement("style");
  css.textContent = `.pl-seg { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
    .pl-t { width: 100%; border-collapse: collapse; font-size: .8rem; } .pl-t th { text-align: left; font-size: .72rem; color: var(--tx-2, #94a3b8); padding: 4px; }
    .pl-t td { padding: 6px 4px; border-top: 1px solid rgba(148,163,184,.18); vertical-align: top; } .pl-t td small { display: block; color: var(--tx-2, #94a3b8); }
    .pl-t tr.pl-idle td { opacity: .55; } .pl-sub { font-size: .78rem; margin-top: 8px; }
    .pro-card .pl-t { display: block; overflow-x: auto; }`;
  document.head.appendChild(css);

  async function addAdminRow() {
    if (document.getElementById("setPilotRow") || !V().sb || !V().user) return;
    let isAdmin = false;
    try { const { data } = await V().sb.rpc("is_vv_admin"); isAdmin = data === true; } catch (_) {}
    if (!isAdmin || document.getElementById("setPilotRow")) return;
    const anchor = document.getElementById("setCacheInfo")?.closest(".set-row");
    if (!anchor) return;
    const row = document.createElement("div");
    row.className = "set-row"; row.id = "setPilotRow";
    row.innerHTML = `<b>Estadísticas del piloto</b><small>Solo para el administrador: qué inmobiliarias entran y qué funciones usan.</small>
      <div class="set-help-btns"><button type="button" class="set-link" id="btnPilotStats">📊 Ver estadísticas</button></div>`;
    anchor.parentNode.insertBefore(row, anchor);
    row.querySelector("#btnPilotStats").addEventListener("click", () => openPanel(30));
    // Descarga de los datos del Catastro (parcelas y edificios) de la zona visible, para todos los agentes
    const row2 = document.createElement("div");
    row2.className = "set-row"; row2.id = "setCatRow";
    row2.innerHTML = `<b>Datos del Catastro para las fichas</b><small id="setCatInfo">Descarga las parcelas y los edificios de la zona visible del mapa y los guarda en la cuenta: las fichas de esa zona abren al instante para todos los agentes, aunque el Catastro vaya lento. Conviene repetirlo cada pocos meses.</small>
      <div class="set-help-btns"><button type="button" class="set-link" id="btnCatImport">⬇️ Descargar la zona visible del mapa</button></div>`;
    anchor.parentNode.insertBefore(row2, anchor);
    row2.querySelector("#btnCatImport").addEventListener("click", importVisible);
    window.VVCatLocal?.loadMeta?.(true).then((m) => { const el = document.getElementById("setCatInfo"); if (el && m?.teselas?.length) el.insertAdjacentText("beforeend", ` Zonas guardadas: ${fmt(m.teselas.length)} (≈ ${fmt(m.teselas.length)} km²).`); });
  }

  let importing = false;
  async function importVisible() {
    if (importing) return;
    const map = V().map, C = window.VVCatLocal;
    if (!map || !C?.importArea) return;
    const b = map.getBounds();
    const s = b.getSouth(), w = b.getWest(), n = b.getNorth(), e = b.getEast();
    const nt = (Math.floor(n * 100) - Math.floor(s * 100) + 1) * (Math.floor(e * 100) - Math.floor(w * 100) + 1);
    if (nt > 160) { V().showToast?.(`La zona visible es muy grande (${nt} km² aprox.). Acerca el mapa a un municipio y vuelve a intentarlo.`); return; }
    if (!confirm(`Se descargarán del Catastro unos ${nt} km² (${nt} zonas). Puede tardar unos minutos; puedes seguir usando la web. ¿Continuar?`)) return;
    importing = true;
    let card = document.getElementById("catJob");
    if (!card) { card = document.createElement("div"); card.id = "catJob"; document.body.appendChild(card); }
    if (!document.getElementById("catJobCss")) {
      const st = document.createElement("style"); st.id = "catJobCss";
      st.textContent = "@media (max-width: 900px) { #catJob { left: 10px !important; right: 10px !important; width: auto !important; bottom: calc(96px + env(safe-area-inset-bottom, 0px)) !important; } }";
      document.head.appendChild(st);
    }
    card.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:2600;width:min(320px,calc(100vw - 32px));background:var(--bg-card,#fff);color:var(--tx,#0f172a);border:1px solid var(--accent,#7c3aed);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:12px 14px;font-size:.85rem";
    card.innerHTML = `<b>⬇️ Descargando datos del Catastro</b>
      <div style="display:flex;align-items:center;gap:8px;margin-top:8px"><div style="flex:1;height:8px;border-radius:99px;background:rgba(148,163,184,.25);overflow:hidden"><i id="catJobBar" style="display:block;height:100%;width:0;background:var(--accent,#7c3aed);border-radius:99px;transition:width .35s ease"></i></div><b id="catJobPct" style="min-width:38px;text-align:right;font-size:.8rem;font-variant-numeric:tabular-nums">0 %</b></div>
      <div id="catJobSt" style="margin-top:6px;color:var(--tx-2,#64748b)">Empezando…</div><div style="margin-top:4px;font-size:.75rem;color:var(--tx-2,#64748b)">Puedes seguir usando la web mientras tanto.</div>`;
    try {
      const r = await C.importArea(s, w, n, e, (p) => {
        const pct = Math.round((p.done / p.total) * 100);
        const bar = document.getElementById("catJobBar"), pc = document.getElementById("catJobPct"), el = document.getElementById("catJobSt");
        if (bar) bar.style.width = `${pct}%`;
        if (pc) pc.textContent = `${pct} %`;
        if (el) el.textContent = `${p.done} de ${p.total} zonas · ${fmt(p.parcels)} parcelas guardadas${p.failed ? ` · ${p.failed} sin respuesta` : ""}`;
      });
      card.innerHTML = `<b>✅ Datos del Catastro guardados</b><div style="margin-top:6px">${fmt(r.parcels)} parcelas en ${fmt(r.saved)} zonas${r.failed ? `. ${r.failed} zonas no respondieron: vuelve a descargar más tarde para completarlas.` : "."}</div><button type="button" class="pro-btn sm ghost" style="margin-top:8px" onclick="this.parentNode.remove()">Cerrar</button>`;
    } catch (err) {
      card.innerHTML = `<b>⚠️ No se pudo descargar</b><div style="margin-top:6px">${esc(err.message || err)}</div><button type="button" class="pro-btn sm ghost" style="margin-top:8px" onclick="this.parentNode.remove()">Cerrar</button>`;
    } finally { importing = false; }
  }
  function start() {
    if (V().user) { session(); addAdminRow(); }
    document.addEventListener("vv:auth", (e) => { if (e.detail?.user) addAdminRow(); else { document.getElementById("setPilotRow")?.remove(); document.getElementById("setCatRow")?.remove(); } });
  }
  window.VVPiloto = { openPanel, log };
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
})();
