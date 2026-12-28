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

  let adminChecking = false;
  async function addAdminRow() {
    if (document.getElementById("setPilotRow") || !V().sb || !V().user || adminChecking) return;
    adminChecking = true;
    let isAdmin = false;
    try {
      for (let i = 0; i < 3 && !isAdmin; i++) {
        const { data, error } = await V().sb.rpc("is_vv_admin");
        if (!error) { isAdmin = data === true; break; }
        await new Promise((r) => setTimeout(r, 1500));
      }
    } catch (_) {} finally { adminChecking = false; }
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
      <div class="set-help-btns"><button type="button" class="set-link" id="btnCatMuni">🏘️ Descargar municipios</button><button type="button" class="set-link" id="btnCatImport">⬇️ Descargar la zona visible del mapa</button></div>`;
    anchor.parentNode.insertBefore(row2, anchor);
    row2.querySelector("#btnCatImport").addEventListener("click", importVisible);
    row2.querySelector("#btnCatMuni").addEventListener("click", openMuniPicker);
    window.VVCatLocal?.loadMeta?.(true).then((m) => { const el = document.getElementById("setCatInfo"); if (el && m?.teselas?.length) el.insertAdjacentText("beforeend", ` Zonas guardadas: ${fmt(m.teselas.length)} (≈ ${fmt(m.teselas.length)} km²).`); });
  }

  // ---------------------------------------------------------------- descarga de datos del Catastro
  let importing = false, cancelReq = false;
  let munisP = null;
  // «Masnou, El» → «El Masnou», «Garriga, la» → «la Garriga», «Hospitalet de Llobregat, L'» → «L'Hospitalet de Llobregat»
  const niceName = (n) => { const m = String(n || "").match(/^(.*),\s*(El|La|Els|Les|Los|Las|L'|el|la|els|les|l')$/); return m ? (/'$/.test(m[2]) ? m[2] + m[1] : `${m[2]} ${m[1]}`) : n; };
  const loadMunis = () => (munisP = munisP || fetch("./data/precios_mapa.json").then((r) => r.json()).then((d) => d.features.map((f) => ({ c: f.properties.c, n: niceName(f.properties.n), g: f.geometry }))).catch(() => { munisP = null; return []; }));
  window.VVMunis = { load: loadMunis };
  const PROV = { "08": "Barcelona", "17": "Girona", "25": "Lleida", "43": "Tarragona", "28": "Madrid", "46": "Valencia", "03": "Alicante", "12": "Castellón", "07": "Baleares", "29": "Málaga", "41": "Sevilla", "48": "Bizkaia", "50": "Zaragoza" };
  const norm = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

  function jobCard() {
    let card = document.getElementById("catJob");
    if (!card) { card = document.createElement("div"); card.id = "catJob"; document.body.appendChild(card); }
    if (!document.getElementById("catJobCss")) {
      const st = document.createElement("style"); st.id = "catJobCss";
      st.textContent = "@media (max-width: 900px) { #catJob { left: 10px !important; right: 10px !important; width: auto !important; bottom: calc(96px + env(safe-area-inset-bottom, 0px)) !important; } }";
      document.head.appendChild(st);
    }
    card.style.cssText = "position:fixed;left:16px;bottom:16px;z-index:2600;width:min(340px,calc(100vw - 32px));background:var(--bg-card,#fff);color:var(--tx-1,#0f172a);border:1px solid var(--accent,#7c3aed);border-radius:14px;box-shadow:0 10px 30px rgba(0,0,0,.25);padding:12px 14px;font-size:.85rem";
    return card;
  }
  const closeBtn = `<button type="button" class="pro-btn sm ghost" style="margin-top:8px" onclick="this.parentNode.remove()">Cerrar</button>`;

  // jobs: [{ name, keys: [[a,b],...] }]
  async function runImport(jobs, opts = {}) {
    const C = window.VVCatLocal;
    if (importing || !C?.importTiles) return;
    importing = true; cancelReq = false;
    const total = jobs.reduce((t, j) => t + j.keys.length, 0);
    const card = jobCard();
    card.innerHTML = `<b>⬇️ Descargando datos del Catastro</b>
      <div style="display:flex;align-items:center;gap:8px;margin-top:8px"><div style="flex:1;height:8px;border-radius:99px;background:rgba(148,163,184,.25);overflow:hidden"><i id="catJobBar" style="display:block;height:100%;width:0;background:var(--accent,#7c3aed);border-radius:99px;transition:width .35s ease"></i></div><b id="catJobPct" style="min-width:38px;text-align:right;font-size:.8rem;font-variant-numeric:tabular-nums">0 %</b></div>
      <div id="catJobName" style="margin-top:6px;font-weight:700"></div>
      <div id="catJobSt" style="margin-top:2px;color:var(--tx-2,#64748b)">Empezando…</div>
      <div id="catJobPause" hidden style="margin-top:2px;color:#d97706;font-size:.8rem">⏸️ En pausa mientras se carga la ficha que has abierto</div>
      <div style="margin-top:4px;font-size:.75rem;color:var(--tx-2,#64748b)">Puedes seguir usando la web mientras tanto.</div>
      <button type="button" class="pro-btn sm ghost" style="margin-top:8px" id="catJobCancel">Cancelar</button>`;
    card.querySelector("#catJobCancel").addEventListener("click", (e) => { cancelReq = true; e.target.disabled = true; e.target.textContent = "Cancelando…"; });
    let base = 0, parcels = 0, saved = 0, failed = 0, skipped = 0;
    const doneNames = []; const retry = [];
    try {
      for (const [idx, job] of jobs.entries()) {
        if (cancelReq) break;
        const nm = document.getElementById("catJobName");
        if (nm) nm.textContent = jobs.length > 1 ? `${job.name} (${idx + 1} de ${jobs.length})` : job.name;
        const r = await C.importTiles(job.keys, (p) => {
          const done = base + p.done;
          const pct = Math.round((done / total) * 100);
          const bar = document.getElementById("catJobBar"), pc = document.getElementById("catJobPct"), el = document.getElementById("catJobSt");
          if (bar) bar.style.width = `${pct}%`;
          if (pc) pc.textContent = `${pct} %`;
          if (el) el.textContent = `${fmt(done)} de ${fmt(total)} zonas · ${fmt(parcels + p.parcels)} parcelas guardadas${failed + p.failed ? ` · ${failed + p.failed} sin respuesta` : ""}`;
        }, { cancelled: () => cancelReq, skipFreshMs: opts.skipFreshMs, onPause: (on) => { const el = document.getElementById("catJobName"); if (el) el.dataset.paused = on ? "1" : ""; const pz = document.getElementById("catJobPause"); if (pz) pz.hidden = !on; } });
        base += job.keys.length; parcels += r.parcels; saved += r.saved; failed += r.failed; skipped += r.skipped || 0;
        retry.push(...(r.failedKeys || []));
        if (!cancelReq) doneNames.push(job.name);
      }
      // Segundo intento de las zonas que no respondieron: más despacio, de una en una y tras una pausa
      if (retry.length && !cancelReq) {
        const nm = document.getElementById("catJobName"), el = document.getElementById("catJobSt");
        if (nm) nm.textContent = `Reintentando ${retry.length} zonas que no respondieron`;
        if (el) el.textContent = "Esperando unos segundos para no saturar el Catastro…";
        await new Promise((res) => setTimeout(res, 15000));
        const r2 = await C.importTiles(retry, (p) => {
          const pct = Math.round((p.done / retry.length) * 100);
          const bar = document.getElementById("catJobBar"), pc = document.getElementById("catJobPct"), st = document.getElementById("catJobSt");
          if (bar) bar.style.width = `${pct}%`;
          if (pc) pc.textContent = `${pct} %`;
          if (st) st.textContent = `${fmt(p.done)} de ${fmt(retry.length)} zonas reintentadas · ${fmt(p.saved)} recuperadas`;
        }, { cancelled: () => cancelReq, workers: 1 });
        parcels += r2.parcels; saved += r2.saved; failed = r2.failed;
      }
      card.innerHTML = `<b>${cancelReq ? "⏹️ Descarga cancelada" : "✅ Datos del Catastro guardados"}</b>
        <div style="margin-top:6px">${fmt(parcels)} parcelas en ${fmt(saved)} zonas${doneNames.length && jobs.length > 1 ? ` · ${doneNames.map(esc).join(", ")}` : ""}${skipped ? `. ${fmt(skipped)} zonas ya estaban al día` : ""}${failed ? `. ${failed} zonas no respondieron: vuelve a descargar más tarde para completarlas.` : "."}</div>${closeBtn}`;
      window.VV?.state && document.dispatchEvent(new CustomEvent("vv:catlocal"));
    } catch (err) {
      card.innerHTML = `<b>⚠️ No se pudo descargar</b><div style="margin-top:6px">${esc(err.message || err)}</div>${closeBtn}`;
    } finally { importing = false; }
  }

  async function importVisible() {
    if (importing) return V().showToast?.("Ya hay una descarga en marcha");
    const map = V().map;
    if (!map) return;
    const b = map.getBounds();
    const s = b.getSouth(), w = b.getWest(), n = b.getNorth(), e = b.getEast();
    const keys = [];
    for (let a = Math.floor(s * 100); a <= Math.floor(n * 100); a++) for (let c = Math.floor(w * 100); c <= Math.floor(e * 100); c++) keys.push([a, c]);
    if (keys.length > 160) { V().showToast?.(`La zona visible es muy grande (${keys.length} km² aprox.). Acerca el mapa o usa «Descargar municipios».`); return; }
    if (!confirm(`Se descargarán del Catastro unos ${keys.length} km² (${keys.length} zonas). Puedes seguir usando la web mientras tanto, pero tiene que seguir abierta. ¿Continuar?`)) return;
    runImport([{ name: "Zona visible del mapa", keys }]);
  }

  async function openMuniPicker() {
    if (importing) return V().showToast?.("Ya hay una descarga en marcha");
    const ui = window.VVPro?._ui, C = window.VVCatLocal;
    if (!ui?.openModal || !C) return;
    const box = ui.openModal(`${ui.head ? ui.head("⬇️ Descargar municipios", "Parcelas y edificios del Catastro para todos los agentes") : ""}<div class="pro-body"><p class="pro-muted">Cargando municipios…</p></div>`);
    if (!box) return;
    const [list] = await Promise.all([loadMunis(), C.loadMeta(true)]);
    const body = box.querySelector(".pro-body");
    if (!list.length) { body.innerHTML = `<p>No se ha podido cargar la lista de municipios.</p>`; return; }
    const sel = new Map();
    const tilesOf = (m) => (m._t = m._t || C.tilesForGeometry(m.g));
    const stateOf = (m) => { const t = tilesOf(m); const have = t.filter(([a, b]) => C.tileAge(`${a}_${b}`) < Infinity).length; return { n: t.length, have }; };
    // Por defecto, los municipios cercanos al centro del mapa
    const c = V().map?.getCenter();
    body.innerHTML = `
      <input type="search" id="mpQ" class="pro-input" placeholder="Busca un municipio (p. ej. Alella, Badalona…)" style="width:100%;margin-bottom:8px" autocomplete="off">
      <div id="mpSel" style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px"></div>
      <div id="mpList" style="max-height:46vh;overflow:auto;border:1px solid var(--border,#e2e8f0);border-radius:10px"></div>
      <label style="display:flex;gap:8px;align-items:center;margin:10px 0 4px;font-size:.85rem"><input type="checkbox" id="mpSkip" checked> Saltar las zonas descargadas hace menos de 30 días</label>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;margin-top:8px"><button type="button" class="pro-btn primary" id="mpGo" disabled>Descargar</button><span id="mpSum" class="pro-muted" style="font-size:.85rem"></span></div>`;
    const near = (m) => { if (!c) return 1e9; const p = (m.g.type === "Polygon" ? m.g.coordinates : m.g.coordinates[0])[0][0]; return (p[1] - c.lat) ** 2 + ((p[0] - c.lng) * 0.75) ** 2; };
    const byNear = list.slice().sort((a, b) => near(a) - near(b));
    const row = (m) => {
      const st = stateOf(m);
      const badge = st.have >= st.n ? `<span style="color:#16a34a;font-weight:700">✓ descargado</span>` : st.have ? `<span style="color:#d97706">${Math.round((st.have / st.n) * 100)} % descargado</span>` : "";
      return `<label style="display:flex;gap:10px;align-items:center;padding:8px 10px;border-bottom:1px solid var(--border,#e2e8f0);cursor:pointer">
        <input type="checkbox" data-c="${esc(m.c)}" ${sel.has(m.c) ? "checked" : ""}>
        <span style="flex:1"><b>${esc(m.n)}</b> <small class="pro-muted">${esc(PROV[m.c.slice(0, 2)] || "")} · ≈ ${fmt(st.n)} km²</small></span>${badge}</label>`;
    };
    const render = () => {
      const q = norm(document.getElementById("mpQ").value.trim());
      const items = (q ? list.filter((m) => norm(m.n).includes(q)).sort((a, b) => norm(a.n).indexOf(q) - norm(b.n).indexOf(q) || near(a) - near(b)) : byNear).slice(0, 40);
      document.getElementById("mpList").innerHTML = items.map(row).join("") || `<p class="pro-muted" style="padding:10px">Sin resultados</p>`;
      const tot = [...sel.values()].reduce((t, m) => t + tilesOf(m).length, 0);
      document.getElementById("mpSel").innerHTML = [...sel.values()].map((m) => `<span class="pro-chip" style="display:inline-flex;gap:6px;align-items:center;padding:4px 10px;border-radius:99px;background:rgba(124,58,237,.12);color:var(--accent,#7c3aed);font-size:.8rem;font-weight:700">${esc(m.n)}<button type="button" data-rm="${esc(m.c)}" aria-label="Quitar" style="border:0;background:none;color:inherit;cursor:pointer;font-weight:900">✕</button></span>`).join("");
      const go = document.getElementById("mpGo");
      go.disabled = !sel.size;
      go.textContent = sel.size ? `Descargar ${sel.size} municipio${sel.size > 1 ? "s" : ""}` : "Descargar";
      document.getElementById("mpSum").textContent = sel.size ? `≈ ${fmt(tot)} zonas para descargar` : "Elige uno o varios municipios";
    };
    body.addEventListener("input", (e) => { if (e.target.id === "mpQ") render(); });
    body.addEventListener("change", (e) => {
      const code = e.target.getAttribute?.("data-c"); if (!code) return;
      const m = list.find((x) => x.c === code);
      if (e.target.checked) sel.set(code, m); else sel.delete(code);
      render();
    });
    body.addEventListener("click", (e) => {
      const rm = e.target.closest?.("[data-rm]"); if (rm) { sel.delete(rm.getAttribute("data-rm")); render(); return; }
      if (e.target.id === "mpGo" && sel.size) {
        const tot = [...sel.values()].reduce((t, m) => t + tilesOf(m).length, 0);
        if (tot > 600 && !confirm(`Son ${fmt(tot)} zonas: la descarga puede tardar varias horas y la web tiene que seguir abierta. ¿Continuar?`)) return;
        const jobs = [...sel.values()].map((m) => ({ name: m.n, keys: tilesOf(m) }));
        const skip = document.getElementById("mpSkip").checked ? 30 * 86400000 : 0;
        ui.closeModal?.();
        runImport(jobs, { skipFreshMs: skip });
      }
    });
    render();
    setTimeout(() => document.getElementById("mpQ")?.focus(), 50);
  }

  function start() {
    if (V().user) { session(); addAdminRow(); }
    // Se vuelve a comprobar cada vez que se abren los Ajustes (por si la sesión llegó más tarde o falló la red)
    const setM = document.getElementById("settingsModal");
    if (setM) new MutationObserver(() => { if (setM.classList.contains("open")) addAdminRow(); }).observe(setM, { attributes: true, attributeFilter: ["class"] });
    document.addEventListener("vv:auth", (e) => { if (e.detail?.user) addAdminRow(); else { document.getElementById("setPilotRow")?.remove(); document.getElementById("setCatRow")?.remove(); } });
  }
  window.VVPiloto = { openPanel, log, openMuniPicker };
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
})();
