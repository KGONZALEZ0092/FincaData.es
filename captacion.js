/* FincaData · Alertas de captación, panel del agente y visita guiada
   - Captación: anuncios en venta de la zona del agente (Landerist, CC BY 4.0) que han bajado de precio,
     llevan mucho tiempo publicados o piden bastante más que las viviendas de alrededor.
   - Panel: resumen al entrar (captación, parcelas seguidas, últimos informes y accesos rápidos).
   - Visita guiada: 6 pasos la primera vez, repetible desde Ajustes.
   Todo se guarda en este dispositivo. */
(function () {
  "use strict";
  const ZKEY = "fincadata_capt_zone_v1";
  const SEEN = "fincadata_capt_seen_v1";
  const RECENT = "fincadata_recent_reports_v1";
  const DASH = "fincadata_dash_v1";
  const TOUR = "fincadata_tour_done_v1";
  const LS = {
    get: (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } },
    set: (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }
  };
  const V = () => window.VV || {};
  const UI = () => window.VVPro?._ui;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const int = (n) => Number(n).toLocaleString("es-ES", { useGrouping: "always", maximumFractionDigits: 0 });
  const eur = (n) => `${int(n)} €`;
  const icons = (h) => (window.VVIconsInline ? window.VVIconsInline(h) : h);
  const median = (a) => { if (!a.length) return null; const b = [...a].sort((x, y) => x - y); const m = b.length >> 1; return b.length % 2 ? b[m] : (b[m - 1] + b[m]) / 2; };

  // ------------------------------------------------------------------ Captación
  function zone() { return LS.get(ZKEY, null); }
  function mapZone(km) {
    const m = V().map;
    if (!m) return null;
    const c = m.getCenter();
    return { lat: +c.lat.toFixed(5), lng: +c.lng.toFixed(5), km: km || zone()?.km || 2 };
  }

  /** Oportunidades de captación de la zona (síncrono tras ensure). */
  async function scan(z = zone()) {
    const O = window.VVOferta;
    if (!z || !O) return null;
    await O.ensure(z.lat, z.lng, z.km).catch(() => {});
    const all = (O.near(z.lat, z.lng, { op: "comprar", maxKm: z.km, limit: 20000, retired: false, strict: true }) || [])
      .filter((x) => x.pm2 > 300 && x.pm2 < 25000 && x.area >= 25);
    if (!all.length) return { z, items: [], ref: null, total: 0 };
    // Referencia de precio: mediana €/m² de su cuadrícula de ~500 m (o de toda la zona si hay pocos)
    const zoneMed = median(all.map((x) => x.pm2));
    const cell = (x) => `${Math.round(x.lat / 0.0045)}_${Math.round(x.lng / 0.006)}`;
    const groups = new Map();
    for (const x of all) { const k = cell(x); if (!groups.has(k)) groups.set(k, []); groups.get(k).push(x.pm2); }
    const cellMed = new Map([...groups].map(([k, v]) => [k, v.length >= 5 ? median(v) : zoneMed]));
    // «Mucho tiempo»: el 15 % más antiguo de la zona y al menos 120 días (muchos anuncios comparten
    // la fecha en que se empezaron a recoger, así que un umbral fijo marcaría casi todos)
    const ds = all.map((x) => x.days).filter((d) => d != null).sort((a, b) => a - b);
    const staleMin = Math.max(120, ds.length ? ds[Math.floor(ds.length * 0.85)] + 1 : 120);
    // «Caros»: frente a viviendas de tamaño parecido de su entorno; más de un 60 % suele ser otro producto (lujo)
    const refOf = (x) => {
      const near = all.filter((y) => cell(y) === cell(x) && y.area >= x.area * 0.7 && y.area <= x.area * 1.4).map((y) => y.pm2);
      return near.length >= 5 ? median(near) : (cellMed.get(cell(x)) || zoneMed);
    };
    const seen = new Set(LS.get(SEEN, []));
    const items = [];
    for (const x of all) {
      const ref = refOf(x);
      const over = Math.round((x.pm2 / ref - 1) * 100);
      const why = [];
      if (x.drop >= 1) why.push("drop");
      if (x.days != null && x.days >= staleMin) why.push("stale");
      if (over >= 20 && over <= 60) why.push("over");
      if (!why.length) continue;
      const score = (x.drop || 0) * 2 + Math.min(x.days || 0, 365) / 30 + Math.max(0, over) / 2 + (why.length - 1) * 4;
      items.push({ ...x, ref, over, why, score, fresh: !seen.has(x.id) });
    }
    items.sort((a, b) => b.score - a.score);
    return { z, items, ref: zoneMed, total: all.length, staleMin };
  }

  function markSeen(items) {
    const s = new Set(LS.get(SEEN, []));
    items.forEach((x) => s.add(x.id));
    LS.set(SEEN, [...s].slice(-5000));
  }

  const WHY = {
    drop: (x) => `<span class="cp-tag drop">📉 Bajada ${String(x.drop).replace(".", ",")} %${x.p0 ? ` (antes ${eur(x.p0)})` : ""}</span>`,
    stale: (x) => `<span class="cp-tag stale">⏳ ${int(x.days)} días publicado</span>`,
    over: (x) => `<span class="cp-tag over">💸 +${x.over} % sobre la zona</span>`
  };

  let capBox = null, capFilter = "all", capData = null;
  async function openCaptacion() {
    const ui = UI();
    if (!ui) return;
    capBox = ui.openModal(icons(`${ui.head("🔔 Alertas de captación", "Propietarios a los que merece la pena llamar")}<div class="pro-body cp-body"><div class="pro-muted">Buscando oportunidades…</div></div>`), { wide: true, onClose: () => { if (capData) markSeen(capData.items); capBox = null; syncBadge(); } });
    if (!zone()) LS.set(ZKEY, mapZone(2));
    await renderCaptacion();
  }

  async function renderCaptacion() {
    if (!capBox) return;
    const body = capBox.querySelector(".cp-body");
    const z = zone();
    capData = await scan(z);
    if (!capBox) return;
    const items = capData?.items || [];
    const by = (k) => items.filter((x) => x.why.includes(k));
    const list = capFilter === "all" ? items : by(capFilter);
    const fresh = items.filter((x) => x.fresh).length;
    const chip = (k, t, n) => `<button type="button" class="cp-chip${capFilter === k ? " on" : ""}" data-cp-f="${k}">${t} <b>${int(n)}</b></button>`;
    body.innerHTML = icons(`
      <div class="cp-zone">
        <div>📍 Zona: radio de <select id="cpKm">${[1, 2, 3, 5, 8].map((k) => `<option value="${k}"${k === z.km ? " selected" : ""}>${k} km</option>`).join("")}</select>
          alrededor de ${esc(z.name || `${z.lat.toFixed(4)}, ${z.lng.toFixed(4)}`)}</div>
        <button type="button" class="pro-btn sm ghost" id="cpHere">Usar la vista actual del mapa</button>
      </div>
      <div class="cp-sum">${int(capData?.total || 0)} viviendas en venta en la zona · <b>${int(items.length)}</b> oportunidades${fresh ? ` · <span class="cp-new">${int(fresh)} nuevas</span>` : ""}${capData?.ref ? ` · mediana ${eur(Math.round(capData.ref))}/m²` : ""}</div>
      <div class="cp-chips">${chip("all", "Todas", items.length)}${chip("drop", "📉 Bajadas", by("drop").length)}${chip("stale", `⏳ +${int(capData?.staleMin || 120)} días`, by("stale").length)}${chip("over", "💸 Caras", by("over").length)}
        <button type="button" class="pro-btn sm ghost" id="cpCsv" ${list.length ? "" : "disabled"}>⬇ Excel</button></div>
      <div class="cp-list">${list.length ? list.slice(0, 80).map((x, i) => `
        <div class="cp-item${x.fresh ? " fresh" : ""}">
          <div class="cp-h"><b>${esc(x.title)}${x.area ? ` · ${int(x.area)} m²` : ""}</b><span class="cp-price">${eur(x.price)} <small>${eur(Math.round(x.pm2))}/m²</small></span></div>
          <div class="cp-tags">${x.fresh ? `<span class="cp-tag new">Nueva</span>` : ""}${x.why.map((k) => WHY[k](x)).join("")}</div>
          <div class="cp-meta">${esc(x.host)} · a ${String(x.km.toFixed(1)).replace(".", ",")} km${x.approx ? ` · ${esc(window.VVOferta.locText(x))}` : ""}</div>
          <div class="cp-act"><a class="pro-btn sm ghost" href="${esc(x.url)}" target="_blank" rel="noopener">Ver anuncio</a>
            <button type="button" class="pro-btn sm" data-cp-map="${i}">Ver en la ficha</button></div>
        </div>`).join("") : `<div class="pro-muted">No hay anuncios que cumplan estos criterios en la zona${capData?.total ? "" : ": todavía no hay anuncios descargados aquí. Prueba con un radio mayor o con otra zona"}.</div>`}</div>
      <details class="pro-muted cp-how"><summary>¿Cómo se detectan?</summary>Bajadas: anuncios cuyo precio ha bajado desde que se descargaron por primera vez (se comprueba cada noche). Mucho tiempo: el 15 % de anuncios más antiguos de la zona (fecha en que se detectó el anuncio). Caras: piden entre un 20 % y un 60 % más por m² que viviendas de tamaño parecido de su entorno (≈500 m). Fuente: ${esc(window.VVOferta?.SOURCE || "")}. Contacta siempre a través del anuncio o de la inmobiliaria que lo publica.</details>`);
    body.querySelectorAll("[data-cp-f]").forEach((b) => b.addEventListener("click", () => { capFilter = b.dataset.cpF; renderCaptacion(); }));
    body.querySelector("#cpKm").addEventListener("change", (e) => { LS.set(ZKEY, { ...zone(), km: +e.target.value }); renderCaptacion(); });
    body.querySelector("#cpHere").addEventListener("click", () => { LS.set(ZKEY, mapZone()); renderCaptacion(); });
    body.querySelector("#cpCsv")?.addEventListener("click", () => csv(list));
    body.querySelectorAll("[data-cp-map]").forEach((b) => b.addEventListener("click", () => {
      const x = list[+b.dataset.cpMap];
      UI()?.closeModal();
      const VV = V();
      VV.setAppMode?.("data");
      VV.map?.setView([x.lat, x.lng], 18);
      VV.inspectPointData?.(x.lat, x.lng);
      VV.showToast?.("Cuando cargue la ficha, pulsa «Informe PDF» y elige el nivel «Propietario» para preparar la visita.");
    }));
  }

  function csv(list) {
    const rows = [["Tipo", "m²", "Precio (€)", "€/m²", "Precio anterior (€)", "Bajada (%)", "Días publicado", "Sobre la zona (%)", "Web", "Enlace", "Latitud", "Longitud"]]
      .concat(list.map((x) => [x.title, x.area || "", x.price, Math.round(x.pm2), x.p0 || "", x.drop || "", x.days ?? "", x.over, x.host, x.url, x.lat, x.lng]));
    const txt = "\ufeff" + rows.map((r) => r.map((c) => `"${String(c).replace(/"/g, '""')}"`).join(";")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([txt], { type: "text/csv;charset=utf-8" }));
    a.download = `captacion-fincadata-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 3000);
  }

  async function syncBadge() {
    const z = zone();
    const els = document.querySelectorAll("[data-capt-count]");
    if (!z || !els.length) return;
    const d = await scan(z).catch(() => null);
    const n = d ? d.items.filter((x) => x.fresh).length : 0;
    els.forEach((el) => { el.textContent = n > 99 ? "99+" : String(n); el.hidden = !n; });
  }

  // ------------------------------------------------------------------ Últimos informes
  function hookReports() {
    const P = window.VVPro;
    if (!P || P.__recentHooked) return;
    const orig = P.openReport;
    P.openReport = function (...args) {
      try {
        const st = V().state || {};
        if (st.lat != null) {
          const name = st.catastro?.direccion || st.direccion || (st.rc ? `Ref. ${String(st.rc).slice(0, 14)}` : `${(+st.lat).toFixed(5)}, ${(+st.lng).toFixed(5)}`);
          const l = LS.get(RECENT, []).filter((r) => !(r.rc && r.rc === st.rc) && !(Math.abs(r.lat - st.lat) < 1e-5 && Math.abs(r.lng - st.lng) < 1e-5));
          l.unshift({ rc: st.rc || "", name, lat: +st.lat, lng: +st.lng, at: Date.now() });
          LS.set(RECENT, l.slice(0, 12));
        }
      } catch (_) {}
      return orig.apply(this, args);
    };
    P.__recentHooked = true;
  }

  // ------------------------------------------------------------------ Panel del agente
  async function openPanel() {
    const ui = UI();
    if (!ui) return;
    const box = ui.openModal(icons(`${ui.head("🏠 Mi panel", new Date().toLocaleDateString("es-ES", { weekday: "long", day: "numeric", month: "long" }))}<div class="pro-body db-body"><div class="pro-muted">Cargando…</div></div>`), { wide: true });
    const body = box.querySelector(".db-body");
    const watch = window.VVWatch?.list?.() || [];
    const changed = watch.filter((w) => !w.seen && (w.changes || []).length);
    const recent = LS.get(RECENT, []);
    const cmp = LS.get("fincadata_compare_v3", []);
    const pref = LS.get(DASH, { auto: true });
    const z = zone();
    const cap = z ? await scan(z).catch(() => null) : null;
    const top = cap ? cap.items.slice(0, 4) : [];
    const fresh = cap ? cap.items.filter((x) => x.fresh).length : 0;
    const fmtD = (t) => new Date(t).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
    body.innerHTML = icons(`
      <div class="db-grid">
        <section class="db-card">
          <h4><span class="db-t">🔔 Captación</span> <button type="button" class="pro-btn sm" data-db="capt">Ver todas</button></h4>
          ${z ? `<div class="db-big">${int(cap?.items.length || 0)} <small>oportunidades en tu zona${fresh ? ` · <b class="cp-new">${int(fresh)} nuevas</b>` : ""}</small></div>
            ${top.map((x) => `<div class="db-row"><span>${esc(x.title)}${x.area ? ` · ${int(x.area)} m²` : ""}</span><span>${x.why.map((k) => ({ drop: `📉 −${String(x.drop).replace(".", ",")} %`, stale: `⏳ ${int(x.days)} d`, over: `💸 +${x.over} %` }[k])).join(" ")}</span></div>`).join("")}`
            : `<div class="pro-muted">Elige tu zona de trabajo para recibir cada día los anuncios que bajan de precio, llevan meses publicados o están caros.</div><button type="button" class="pro-btn sm" data-db="capt">Elegir mi zona</button>`}
        </section>
        <section class="db-card">
          <h4><span class="db-t">👁 Parcelas seguidas</span> <button type="button" class="pro-btn sm ghost" data-db="watch">Abrir</button></h4>
          <div class="db-big">${int(watch.length)} <small>${changed.length ? `<b class="cp-new">${int(changed.length)} con cambios</b>` : "sin cambios nuevos"}</small></div>
          ${changed.slice(0, 3).map((w) => `<div class="db-row"><span>${esc(w.name)}</span><span>${esc((w.changes[0]?.items || []).join(" · ").slice(0, 60))}</span></div>`).join("")}
          ${watch.length ? "" : `<div class="pro-muted">Abre la ficha de una parcela y pulsa «👁 Seguir» para recibir avisos de altas en el Catastro o certificados energéticos nuevos.</div>`}
        </section>
        <section class="db-card">
          <h4><span class="db-t">📄 Últimos informes</span></h4>
          ${recent.length ? recent.slice(0, 5).map((r, i) => `<div class="db-row"><button type="button" class="db-link" data-db-open="${i}">${esc(r.name)}</button><span>${fmtD(r.at)}</span></div>`).join("") : `<div class="pro-muted">Aquí aparecerán las fichas para las que generes un informe.</div>`}
        </section>
        <section class="db-card">
          <h4><span class="db-t">⚡ Accesos rápidos</span></h4>
          <div class="db-quick">
            <button type="button" class="pro-btn sm ghost" data-db="search">🔎 Buscar inmueble</button>
            <button type="button" class="pro-btn sm ghost" data-db="prospect">🎯 Prospección</button>
            <button type="button" class="pro-btn sm ghost" data-db="zone">📊 Informe de zona</button>
            <button type="button" class="pro-btn sm ghost" data-db="compare">⚖️ Comparador${cmp.length ? ` (${cmp.length})` : ""}</button>
            <button type="button" class="pro-btn sm ghost" data-db="tour">🎓 Visita guiada</button>
          </div>
        </section>
      </div>
      <label class="db-auto"><input type="checkbox" id="dbAuto" ${pref.auto ? "checked" : ""}/> Abrir este panel al entrar (una vez al día)</label>`);
    body.querySelector("#dbAuto").addEventListener("change", (e) => LS.set(DASH, { ...LS.get(DASH, {}), auto: e.target.checked }));
    body.querySelectorAll("[data-db-open]").forEach((b) => b.addEventListener("click", () => {
      const r = recent[+b.dataset.dbOpen];
      ui.closeModal();
      const VV = V();
      VV.setAppMode?.("data");
      VV.map?.setView([r.lat, r.lng], 18);
      VV.inspectPointData?.(r.lat, r.lng, r.rc || "");
    }));
    body.querySelectorAll("[data-db]").forEach((b) => b.addEventListener("click", () => {
      const k = b.dataset.db;
      if (k === "capt") return openCaptacion();
      if (k === "watch") return window.VVWatch?.openPanel?.();
      ui.closeModal();
      V().setAppMode?.("data");
      if (k === "search") setTimeout(() => document.getElementById("inpDataSearch")?.focus(), 150);
      if (k === "prospect") document.getElementById("btnProspect")?.click();
      if (k === "zone") (document.querySelector("[data-zone-report]") || {}).click?.();
      if (k === "compare") (document.getElementById("btnOpenCompareDesktop") || document.getElementById("btnOpenCompareMobile"))?.click();
      if (k === "tour") setTimeout(() => startTour(true), 250);
    }));
    LS.set(DASH, { ...LS.get(DASH, { auto: true }), last: new Date().toISOString().slice(0, 10) });
  }

  // ------------------------------------------------------------------ Visita guiada
  const STEPS = [
    { sel: "#inpDataSearch, #btnDataMobileExpand", title: "Busca cualquier inmueble", text: "Escribe una dirección, una referencia catastral o unas coordenadas. También puedes tocar directamente cualquier parcela del mapa." },
    { sel: "#map", title: "Toca una parcela", text: "Se abre la ficha con todos los datos públicos: Catastro, urbanismo, riesgos, certificado energético, precios, servicios y mucho más." },
    { sel: "#btnLayersPanel, #btnDataMobileExpand", title: "Capas del mapa", text: "Activa capas como el precio por zona, los anuncios reales, el radón, el ruido o las zonas inundables para ver la zona de un vistazo." },
    { sel: "#btnCaptacion, #btnDataMobileExpand", title: "Alertas de captación", text: "Cada día, los anuncios de tu zona que bajan de precio, llevan meses publicados o piden demasiado: propietarios a los que llamar con un informe en la mano.", mob: "Cada día, los anuncios de tu zona que bajan de precio, llevan meses publicados o piden demasiado. En el móvil las tienes en Ajustes, junto a «Mi panel»." },
    { sel: "#btnInformePdf", title: "Informe PDF en un clic", text: "Desde la ficha, genera el informe con tu marca: completo para técnicos, para compradores o la versión «Propietario» para captar." },
    { sel: "#btnDashboard, #btnDashboardMobile", title: "Mi panel", text: "Tus oportunidades de captación, las parcelas que sigues con sus cambios, tus notas y recordatorios y tus últimos informes, todo en un sitio. La visita guiada se puede repetir desde Ajustes." }
  ];
  let tourEl = null, tourIdx = 0;
  const visible = (el) => {
    if (!el) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4 || r.bottom < 0 || r.right < 0 || r.top > innerHeight || r.left > innerWidth) return false;
    const cs = getComputedStyle(el);
    return cs.visibility !== "hidden" && cs.display !== "none" && !el.closest("[hidden]");
  };

  // La visita se marca como vista en el dispositivo y en la cuenta: no vuelve a salir al entrar de nuevo ni en otro dispositivo
  const tourSeen = () => LS.get(TOUR, false) || V().user?.user_metadata?.tour_done === true;
  function markTourSeen() {
    LS.set(TOUR, true);
    const sb = V().sb, u = V().user;
    if (sb && u && u.user_metadata?.tour_done !== true) sb.auth.updateUser({ data: { tour_done: true } }).catch(() => {});
  }
  function startTour(force) {
    if (!force && tourSeen()) return;
    if (document.documentElement.classList.contains("fd-locked")) return;
    markTourSeen();
    V().setAppMode?.("data");
    tourIdx = 0;
    if (!tourEl) {
      tourEl = document.createElement("div");
      tourEl.className = "tg-wrap";
      tourEl.innerHTML = `<div class="tg-spot"></div><div class="tg-card" role="dialog" aria-live="polite"></div>`;
      document.body.appendChild(tourEl);
      window.addEventListener("resize", () => tourEl?.classList.contains("on") && showStep());
      document.addEventListener("keydown", (e) => { if (tourEl?.classList.contains("on") && e.key === "Escape") endTour(); });
    }
    tourEl.classList.add("on");
    setTimeout(showStep, 200);
  }

  function showStep() {
    const pick = (sel) => [...document.querySelectorAll(sel)].find(visible) || null;
    const steps = STEPS.filter((s) => s.sel === "#map" || pick(s.sel));
    if (tourIdx >= steps.length) return endTour();
    const s = steps[tourIdx];
    const el = s.sel === "#map" ? document.querySelector("#map") : pick(s.sel);
    const mobile = innerWidth < 760;
    const spot = tourEl.querySelector(".tg-spot"), card = tourEl.querySelector(".tg-card");
    let r = el ? el.getBoundingClientRect() : { left: innerWidth / 2 - 60, top: innerHeight / 2 - 60, width: 120, height: 120 };
    if (s.sel === "#map" && el) { const w = Math.min(220, r.width / 2), h = Math.min(150, r.height / 3), cy = mobile ? innerHeight * 0.3 : r.top + r.height / 2; r = { left: r.left + r.width / 2 - w / 2, top: cy - h / 2, width: w, height: h }; }
    const pad = 6;
    Object.assign(spot.style, { left: `${r.left - pad}px`, top: `${r.top - pad}px`, width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px` });
    card.innerHTML = `<div class="tg-step">Paso ${tourIdx + 1} de ${steps.length}</div><h4><span class="db-t">${esc(s.title)}</span></h4><p>${esc(mobile && s.mob ? s.mob : s.text)}</p>
      <div class="tg-btns"><button type="button" class="tg-skip">Saltar</button><span>${tourIdx ? `<button type="button" class="tg-prev">Atrás</button>` : ""}<button type="button" class="tg-next">${tourIdx === steps.length - 1 ? "Empezar" : "Siguiente"}</button></span></div>`;
    const cw = Math.min(330, innerWidth - 24);
    card.style.width = `${cw}px`;
    const below = r.top + r.height + pad + 12;
    const ch = card.offsetHeight || 170;
    const top = below + ch < innerHeight ? below : Math.max(12, r.top - pad - 12 - ch);
    card.style.top = `${Math.max(12, Math.min(top, innerHeight - ch - 12))}px`;
    card.style.left = `${Math.min(Math.max(12, r.left + r.width / 2 - cw / 2), innerWidth - cw - 12)}px`;
    card.querySelector(".tg-skip").onclick = endTour;
    card.querySelector(".tg-next").onclick = () => { tourIdx++; showStep(); };
    const prev = card.querySelector(".tg-prev");
    if (prev) prev.onclick = () => { tourIdx = Math.max(0, tourIdx - 1); showStep(); };
  }

  function endTour() {
    tourEl?.classList.remove("on");
    markTourSeen();
  }

  // ------------------------------------------------------------------ Botones y arranque
  function mountButtons() {
    const tb = document.getElementById("btnProspect");
    if (tb && !document.getElementById("btnCaptacion")) {
      const c = document.createElement("button");
      c.type = "button"; c.id = "btnCaptacion"; c.className = "btn-mini-pill";
      c.innerHTML = icons(`🔔 Captación <span class="cmp-count" data-capt-count hidden>0</span>`);
      c.addEventListener("click", openCaptacion);
      tb.after(c);
      const d = document.createElement("button");
      d.type = "button"; d.id = "btnDashboard"; d.className = "btn-mini-pill";
      d.innerHTML = icons("🏠 Mi panel");
      d.addEventListener("click", openPanel);
      tb.before(d);
    }
    const help = document.querySelector(".set-help-btns");
    if (help && !help.querySelector("[data-fd-tour]")) {
      help.insertAdjacentHTML("beforeend", icons(`<button type="button" class="set-link" data-fd-tour>🎓 Visita guiada</button>`));
      const closeSet = () => document.getElementById("btnSettingsClose")?.click();
      help.querySelector("[data-fd-tour]").addEventListener("click", () => { closeSet(); setTimeout(() => startTour(true), 300); });
    }
  }

  const css = document.createElement("style");
  css.textContent = `
    .cp-body, .db-body { display: grid; gap: 10px; font-size: .85rem; }
    .cp-zone { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; align-items: center; }
    .cp-zone select { background: transparent; color: inherit; border: 1px solid var(--accent-border, #334155); border-radius: 8px; padding: 2px 6px; }
    .cp-sum { color: var(--tx-2, #94a3b8); }
    .cp-new { color: var(--tx-green, #4ade80); font-weight: 700; }
    .cp-chips { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
    .cp-chip { border: 1px solid var(--accent-border, #334155); background: transparent; color: inherit; border-radius: 999px; padding: 4px 10px; font: inherit; font-size: .8rem; cursor: pointer; }
    .cp-chip.on { border-color: var(--tx-green, #4ade80); color: var(--tx-green, #4ade80); }
    .cp-list { display: grid; gap: 8px; max-height: 56vh; overflow: auto; padding-right: 2px; }
    @media (max-width: 760px) { .cp-list { max-height: none; overflow: visible; } }
    .cp-how summary { cursor: pointer; }
    .cp-item { border: 1px solid var(--accent-border, #334155); border-radius: 12px; padding: 9px 11px; display: grid; gap: 5px; }
    .cp-item.fresh { border-color: var(--tx-green, #4ade80); }
    .cp-h { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .cp-price { font-weight: 700; } .cp-price small { font-weight: 500; color: var(--tx-2, #94a3b8); margin-left: 4px; }
    .cp-tags { display: flex; gap: 5px; flex-wrap: wrap; }
    .cp-tag { font-size: .74rem; padding: 2px 7px; border-radius: 999px; background: rgba(148,163,184,.14); display: inline-flex; gap: 4px; align-items: center; }
    .cp-tag.drop { background: rgba(34,197,94,.16); color: #4ade80; }
    .cp-tag.stale { background: rgba(245,158,11,.16); color: #fbbf24; }
    .cp-tag.over { background: rgba(239,68,68,.16); color: #f87171; }
    html[data-theme="light"] .cp-tag.drop { color: #15803d; }
    html[data-theme="light"] .cp-tag.stale { color: #b45309; }
    html[data-theme="light"] .cp-tag.over { color: #b91c1c; }
    .cp-tag.new { background: var(--tx-green, #4ade80); color: #0b1220; font-weight: 700; }
    .cp-meta { font-size: .76rem; color: var(--tx-2, #94a3b8); }
    .cp-act { display: flex; gap: 6px; flex-wrap: wrap; }
    .db-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
    .db-card { align-self: start; border: 1px solid var(--accent-border, #334155); border-radius: 14px; padding: 10px 12px; display: grid; gap: 6px; align-content: start; }
    .db-t { display: inline-flex; gap: 6px; align-items: center; }
    .db-card h4 { margin: 0; display: flex; justify-content: space-between; align-items: center; gap: 6px; font-size: .92rem; }
    .db-big { font-size: 1.6rem; font-weight: 800; } .db-big small { font-size: .8rem; font-weight: 500; color: var(--tx-2, #94a3b8); }
    .db-row { display: flex; justify-content: space-between; gap: 8px; font-size: .8rem; border-top: 1px dashed rgba(148,163,184,.25); padding-top: 4px; }
    .db-row span:last-child { color: var(--tx-2, #94a3b8); text-align: right; }
    .db-link { background: none; border: 0; color: var(--tx-green, #4ade80); font: inherit; text-align: left; cursor: pointer; padding: 0; }
    .db-quick { display: flex; gap: 6px; flex-wrap: wrap; }
    .db-auto { font-size: .8rem; color: var(--tx-2, #94a3b8); display: flex; gap: 6px; align-items: center; }
    .tg-wrap { position: fixed; inset: 0; z-index: 99990; display: none; }
    .tg-wrap.on { display: block; }
    /* Colores de la guía: los mismos del tema (claro/oscuro) y de la sección (verde en Data, lila en Anuncios) */
    .tg-wrap { --tg-c: var(--accent, #4ade80); --tg-on: #06210F; }
    html[data-theme="light"] .tg-wrap { --tg-on: #fff; }
    body:not(.mode-data) .tg-wrap { --tg-c: #c084fc; --tg-on: #1e0736; }
    html[data-theme="light"] body:not(.mode-data) .tg-wrap { --tg-c: #7e22ce; --tg-on: #fff; }
    .tg-spot { position: fixed; border-radius: 12px; box-shadow: 0 0 0 9999px rgba(2,6,23,.62); border: 2px solid var(--tg-c); transition: all .25s ease; pointer-events: none; }
    html[data-theme="light"] .tg-spot { box-shadow: 0 0 0 9999px rgba(15,23,42,.45); }
    .tg-card { position: fixed; background: var(--bg-card, #0b1220); -webkit-backdrop-filter: blur(14px); backdrop-filter: blur(14px); color: var(--tx-1, #e2e8f0); border: 1px solid var(--tg-c); border-radius: 14px; padding: 12px 14px; box-shadow: 0 12px 32px rgba(0,0,0,.35); transition: top .25s ease, left .25s ease; font-size: .86rem; }
    .tg-card h4 { margin: 2px 0 4px; font-size: 1rem; color: var(--tg-c); }
    .tg-card p { margin: 0 0 10px; line-height: 1.45; color: var(--tx-2, #cbd5e1); }
    .tg-step { font-size: .72rem; color: var(--tx-mute, #94a3b8); }
    .tg-btns { display: flex; justify-content: space-between; align-items: center; gap: 8px; }
    .tg-btns button { border: 1px solid transparent; border-radius: 9px; padding: 6px 12px; font: inherit; cursor: pointer; min-height: 32px; }
    .tg-btns button:focus-visible { outline: 2px solid var(--tg-c); outline-offset: 2px; }
    .tg-skip { background: transparent; color: var(--tx-mute, #94a3b8); }
    .tg-skip:hover { color: var(--tx-1, #e2e8f0); }
    .tg-prev { background: transparent; border-color: rgba(148,163,184,.4) !important; color: var(--tx-1, #e2e8f0); margin-right: 6px; }
    .tg-prev:hover { border-color: var(--tg-c) !important; }
    .tg-next { background: var(--tg-c); color: var(--tg-on); font-weight: 700; }
    .tg-next:hover { filter: brightness(1.08); }`;
  document.head.appendChild(css);

  function boot() {
    hookReports();
    mountButtons();
    syncBadge();
    // Primera vez: visita guiada. Después: panel una vez al día (si el agente no lo ha desactivado)
    const waitSplash = (fn, n = 0) => {
      const sp = document.getElementById("splashScreen");
      if (sp && sp.isConnected && getComputedStyle(sp).display !== "none" && getComputedStyle(sp).opacity !== "0" && n < 20) return setTimeout(() => waitSplash(fn, n + 1), 500);
      fn();
    };
    setTimeout(() => waitSplash(() => {
      if (document.documentElement.classList.contains("fd-locked")) return;
      if (!tourSeen()) return startTour(false);
      const pref = LS.get(DASH, { auto: true });
      const today = new Date().toISOString().slice(0, 10);
      if (pref.auto !== false && pref.last !== today && !document.querySelector(".pro-modal.open")) openPanel();
    }), 2500);
  }
  window.addEventListener("vv:oferta", () => { if (!capBox) syncBadge(); });
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", () => setTimeout(boot, 600));
  else setTimeout(boot, 600);
  // Tras iniciar sesión en la pantalla de acceso
  new MutationObserver(() => { if (!document.documentElement.classList.contains("fd-locked") && !boot.done) { boot.done = true; setTimeout(boot, 800); } })
    .observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
  if (!document.documentElement.classList.contains("fd-locked")) boot.done = true;

  window.VVCaptacion = { open: openCaptacion, scan, openPanel, startTour: () => startTour(true) };
})();
