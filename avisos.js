/* FincaData · Avisos (campana)
   Reúne en un solo sitio:
   - Captación (anuncios de Landerist en la zona del agente): anuncios nuevos, retirados, bajadas de precio y anuncios estancados
   - Parcelas que sigues: cambios en el Catastro y certificados energéticos nuevos
   - Compradores de la cartera: anuncios nuevos que encajan con lo que buscan
   - Agenda: visitas, llamadas y tareas de hoy y de mañana
   Lo leído y las preferencias se guardan en este dispositivo. */
(function () {
  "use strict";
  const READ = "fincadata_avisos_read_v1";
  const CFG = "fincadata_avisos_cfg_v1";
  const ZONE = "fincadata_capt_zone_v1";
  const DAY = 86400000;
  const TYPES = {
    nuevo: { label: "Anuncios nuevos en tu zona", icon: "🆕" },
    retirado: { label: "Anuncios retirados en tu zona", icon: "📤" },
    bajada: { label: "Bajadas de precio", icon: "📉" },
    estancado: { label: "Anuncios estancados (más de 120 días)", icon: "⏳" },
    parcela: { label: "Cambios en parcelas que sigues", icon: "👁" },
    comprador: { label: "Anuncios para tus compradores", icon: "🤝" },
    agenda: { label: "Agenda de hoy y mañana", icon: "📅" },
    propietario: { label: "Informes al propietario pendientes", icon: "📧" }
  };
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
  const cfg = () => ({ nuevo: true, retirado: true, bajada: true, estancado: true, parcela: true, comprador: true, agenda: true, propietario: true, sistema: false, ...LS.get(CFG, {}) });

  let items = [], box = null, busy = false, lastNotified = new Set(LS.get("fincadata_avisos_notified_v1", []));

  // ------------------------------------------------------------------ recogida de avisos
  function fromOferta(c) {
    const z = LS.get(ZONE, null), O = window.VVOferta;
    if (!z || !O) return [];
    const out = [];
    const list = (O.near(z.lat, z.lng, { op: "comprar", maxKm: z.km || 2, limit: 20000, strict: true }) || []).filter((x) => x.price > 0);
    const now = Date.now();
    const where = (x) => [x.town, x.area ? `${int(x.area)} m²` : "", x.price ? eur(x.price) : ""].filter(Boolean).join(" · ");
    for (const x of list) {
      const since = x.since ? Date.parse(x.since) : null, until = x.until ? Date.parse(x.until) : null;
      if (c.nuevo && !x.retired && since && now - since <= 14 * DAY)
        out.push({ id: `nuevo:${x.id}`, type: "nuevo", at: since, title: `${x.title || "Vivienda"} publicada hace ${Math.max(0, Math.round((now - since) / DAY))} días`, text: where(x), go: { lat: x.lat, lng: x.lng, url: x.url } });
      if (c.retirado && until && now - until <= 14 * DAY)
        out.push({ id: `retirado:${x.id}`, type: "retirado", at: until, title: `${x.title || "Vivienda"} retirada tras ${int(x.days || 0)} días`, text: `${where(x)} · posible propietario sin vender`, go: { lat: x.lat, lng: x.lng, url: x.url } });
      if (c.bajada && !x.retired && x.drop >= 1)
        out.push({ id: `bajada:${x.id}:${x.price}`, type: "bajada", at: since || now, title: `Bajada de precio del ${String(x.drop).replace(".", ",")} %`, text: `${x.title || "Vivienda"} · ${where(x)}${x.p0 ? ` (antes ${eur(x.p0)})` : ""}`, go: { lat: x.lat, lng: x.lng, url: x.url } });
      if (c.estancado && !x.retired && x.days >= 120 && x.days <= 400)
        out.push({ id: `estancado:${x.id}`, type: "estancado", at: since || now, title: `${int(x.days)} días publicado sin venderse`, text: `${x.title || "Vivienda"} · ${where(x)}`, go: { lat: x.lat, lng: x.lng, url: x.url } });
    }
    return out;
  }

  function fromWatch() {
    const W = window.VVWatch;
    if (!W?.list) return [];
    const out = [];
    for (const w of W.list()) {
      for (const ch of (w.changes || []).slice(0, 3)) {
        out.push({ id: `parcela:${w.rc}:${ch.at}`, type: "parcela", at: ch.at, title: `Cambio en ${w.name || w.dir || w.rc}`, text: (ch.items || []).join(" · "), go: { lat: w.lat, lng: w.lng, watch: true } });
      }
    }
    return out;
  }

  async function fromCrm(c) {
    const P = window.VVPro, Store = P?._internals?.Store;
    if (!Store) return [];
    const out = [];
    if (c.comprador && P._p2?.buyerMatches) {
      const buyers = await Store.list("crm_buyers").catch(() => []);
      for (const b of buyers) {
        const seen = new Set((b.seen_ids || []).map(String));
        for (const it of P._p2.buyerMatches(b).filter((i) => !seen.has(String(i.id))).slice(0, 5)) {
          out.push({ id: `comprador:${b.id}:${it.id}`, type: "comprador", at: Date.parse(it.created_at || it.date || "") || Date.now(), title: `Encaja con ${b.name || "un comprador"}`, text: [it.title, it.city, it.price ? eur(it.price) : ""].filter(Boolean).join(" · "), go: { office: "compradores" } });
        }
      }
    }
    if (c.agenda) {
      const evs = await Store.list("crm_events").catch(() => []);
      const now = new Date(), start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime(), end = start + 2 * DAY;
      for (const e of evs) {
        const t = Date.parse(e.at);
        if (!t || e.done || e.kind === "nota" || t < start || t >= end) continue;
        const day = t < start + DAY ? "Hoy" : "Mañana";
        const hh = new Date(t).toLocaleTimeString("es-ES", { hour: "2-digit", minute: "2-digit" });
        out.push({ id: `agenda:${e.id}:${e.at}`, type: "agenda", at: t, title: `${day} a las ${hh}: ${e.title || e.kind}`, text: e.text || "", go: { office: "agenda" } });
      }
    }
    if (c.propietario && window.VVPropietario) {
      const [props, evs] = await Promise.all([Store.list("crm_properties").catch(() => []), Store.list("crm_events").catch(() => [])]);
      const mes = new Date().toISOString().slice(0, 7);
      for (const p of window.VVPropietario.pendientes(props, evs)) {
        out.push({ id: `propietario:${p.id}:${mes}`, type: "propietario", at: Date.now(), title: `Envía el informe mensual a ${p.owner_name || "la propiedad"}`, text: `${p.address || "Inmueble de tu cartera"}: hace más de 30 días que no le envías un informe`, go: { office: "cartera" } });
      }
    }
    return out;
  }

  async function refresh({ notifySystem = true } = {}) {
    if (busy) return items;
    busy = true;
    try {
      const c = cfg();
      const z = LS.get(ZONE, null);
      if (z && window.VVOferta && (c.nuevo || c.retirado || c.bajada || c.estancado)) await window.VVOferta.ensure(z.lat, z.lng, z.km || 2).catch(() => {});
      const all = [...fromOferta(c), ...(c.parcela ? fromWatch() : []), ...(await fromCrm(c))];
      const seen = new Set();
      items = all.filter((x) => !seen.has(x.id) && seen.add(x.id)).sort((a, b) => (b.type === "agenda") - (a.type === "agenda") || b.at - a.at).slice(0, 300);
      syncBadge();
      if (notifySystem && c.sistema && "Notification" in window && Notification.permission === "granted") {
        const fresh = items.filter((x) => !isRead(x) && !lastNotified.has(x.id));
        if (fresh.length) {
          try { new Notification("FincaData", { body: fresh.length === 1 ? `${fresh[0].title}` : `Tienes ${fresh.length} avisos nuevos`, icon: "./icons/icon-192.png", tag: "fincadata-avisos" }); } catch (_) {}
          fresh.forEach((x) => lastNotified.add(x.id));
          LS.set("fincadata_avisos_notified_v1", [...lastNotified].slice(-3000));
        }
      }
      if (box?.isConnected) render();
    } finally { busy = false; }
    return items;
  }

  // ------------------------------------------------------------------ leído / no leído
  const readSet = () => new Set(LS.get(READ, []));
  const isRead = (x, rs = readSet()) => rs.has(x.id);
  function markRead(ids) { const s = readSet(); ids.forEach((i) => s.add(i)); LS.set(READ, [...s].slice(-6000)); syncBadge(); }
  const unread = () => { const rs = readSet(); return items.filter((x) => !isRead(x, rs)).length; };

  function syncBadge() {
    const n = unread();
    document.querySelectorAll("[data-bell-count]").forEach((b) => { b.hidden = !n; b.textContent = n > 99 ? "99+" : String(n); });
  }

  // ------------------------------------------------------------------ panel
  let filter = "all";
  function render() {
    const body = box?.querySelector("#avBody");
    if (!body) return;
    const rs = readSet(), c = cfg(), z = LS.get(ZONE, null);
    const counts = {};
    items.forEach((x) => { if (!isRead(x, rs)) counts[x.type] = (counts[x.type] || 0) + 1; });
    const list = items.filter((x) => filter === "all" || (filter === "unread" ? !isRead(x, rs) : x.type === filter));
    body.innerHTML = icons(`
      ${!z ? `<div class="av-note">Para recibir avisos de anuncios nuevos, retirados y bajadas de precio, elige tu zona de captación. <button type="button" class="pro-btn sm" data-av="zone">Elegir zona</button></div>` : `<div class="av-note">Zona de captación: radio de ${esc(String(z.km || 2))} km · <button type="button" class="pro-btn sm ghost" data-av="zone">Cambiar</button></div>`}
      <div class="av-filters">
        <button type="button" class="pro-btn sm ${filter === "all" ? "" : "ghost"}" data-avf="all">Todos (${items.length})</button>
        <button type="button" class="pro-btn sm ${filter === "unread" ? "" : "ghost"}" data-avf="unread">Sin leer (${unread()})</button>
        ${Object.entries(TYPES).filter(([k]) => items.some((x) => x.type === k)).map(([k, t]) => `<button type="button" class="pro-btn sm ${filter === k ? "" : "ghost"}" data-avf="${k}">${t.icon} ${esc(t.label.split(" (")[0])}${counts[k] ? ` · ${counts[k]}` : ""}</button>`).join("")}
      </div>
      <div class="av-list">${list.length ? list.slice(0, 150).map((x) => `
        <div class="av-item ${isRead(x, rs) ? "" : "unread"}" data-avid="${esc(x.id)}">
          <div class="av-ic">${TYPES[x.type].icon}</div>
          <div class="av-main"><b>${esc(x.title)}</b>${x.text ? `<div class="av-sub">${esc(x.text)}</div>` : ""}<div class="av-when">${esc(TYPES[x.type].label)}${x.type !== "agenda" ? ` · ${esc(new Date(x.at).toLocaleDateString("es-ES"))}` : ""}</div></div>
          <div class="av-acts">${x.go?.url ? `<a class="pro-btn sm ghost" href="${esc(x.go.url)}" target="_blank" rel="noopener" data-av-ext>Anuncio ↗</a>` : ""}<button type="button" class="pro-btn sm" data-av-go>${x.go?.office ? "Abrir" : "Ver en el mapa"}</button></div>
        </div>`).join("") : `<div class="of-empty">${filter === "unread" ? "No tienes avisos sin leer." : "Sin avisos por ahora. Se comprueban solos cada 15 minutos."}</div>`}</div>
      <div class="av-dg" id="avDigest"></div>
      <details class="av-cfg"><summary>Qué avisos quiero recibir</summary>
        ${Object.entries(TYPES).map(([k, t]) => `<label class="set-switch"><span>${t.icon} ${esc(t.label)}</span><input type="checkbox" data-avc="${k}" ${c[k] ? "checked" : ""}/></label>`).join("")}
        <label class="set-switch"><span>🔔 Avisar también con notificaciones del sistema (con la web abierta o la app instalada)</span><input type="checkbox" data-avc="sistema" ${c.sistema ? "checked" : ""}/></label>
      </details>`);
    renderDigest();
  }

  // ------------------------------------------------------------------ resumen diario por email (Supabase)
  let digest = null;
  async function loadDigest() {
    const sb = V().sb, u = V().user;
    if (!sb || !u) return null;
    const { data } = await sb.from("digest_prefs").select("enabled, hour, zone_name, include_new, include_drops, include_buyers, include_agenda, include_market, last_sent_at").eq("user_id", u.id).maybeSingle();
    return data || { enabled: false, hour: 8, include_new: true, include_drops: true, include_buyers: true, include_agenda: true, include_market: true };
  }
  async function saveDigest(patch) {
    const sb = V().sb, u = V().user, z = LS.get(ZONE, null);
    if (!sb || !u) return false;
    digest = { ...digest, ...patch };
    const row = { user_id: u.id, enabled: !!digest.enabled, hour: digest.hour || 8,
      include_new: digest.include_new !== false, include_drops: digest.include_drops !== false, include_buyers: digest.include_buyers !== false,
      include_agenda: digest.include_agenda !== false, include_market: digest.include_market !== false,
      ...(z ? { zone_lat: z.lat, zone_lng: z.lng, zone_km: z.km || 2, zone_name: String(z.name || "").slice(0, 120) } : {}) };
    const { error } = await sb.from("digest_prefs").upsert(row, { onConflict: "user_id" });
    if (error) { V().showToast?.(/relation|does not exist|schema cache/i.test(error.message) ? "Falta preparar la base de datos del resumen diario (supabase/resumen_diario.sql)." : "No se han podido guardar las preferencias del resumen."); return false; }
    return true;
  }
  async function renderDigest() {
    const el = box?.querySelector("#avDigest");
    if (!el) return;
    if (!V().user) { el.innerHTML = icons(`<b>📧 Resumen diario por email</b><p>Inicia sesión para recibir cada mañana un email con lo nuevo de tu zona.</p>`); return; }
    if (!digest) {
      digest = await loadDigest().catch(() => null) || { enabled: false, hour: 8 };
      // Si la zona de captación ha cambiado en este dispositivo, se actualiza también la del resumen
      if (digest.enabled && LS.get(ZONE, null)) saveDigest({});
    }
    const z = LS.get(ZONE, null), live = !!(window.FINCADATA_CONFIG || {}).alertsEnabled;
    const chk = (k, l) => `<label><input type="checkbox" data-dgi="${k}" ${digest[k] !== false ? "checked" : ""}/> ${l}</label>`;
    el.innerHTML = icons(`
      <label class="set-switch"><span><b>📧 Resumen diario por email</b><br><small>Cada mañana: anuncios nuevos y bajadas de precio de tu zona, compradores que encajan, tu agenda y el termómetro de la zona.</small></span><input type="checkbox" data-dg="enabled" ${digest.enabled ? "checked" : ""}/></label>
      <div class="av-dg-opts" ${digest.enabled ? "" : "hidden"}>
        <label>Hora de envío <select data-dg="hour">${[7, 8, 9, 10, 11].map((h) => `<option value="${h}" ${+digest.hour === h ? "selected" : ""}>${h}:00</option>`).join("")}</select></label>
        <div class="av-dg-inc">${chk("include_new", "Anuncios nuevos")}${chk("include_drops", "Bajadas de precio")}${chk("include_buyers", "Compradores")}${chk("include_agenda", "Agenda")}${chk("include_market", "Termómetro")}</div>
        <p>Zona: ${z ? `${esc(z.name || "la que elegiste en captación")} · ${int((z.km || 2) * 1000)} m a la redonda` : `<b>sin elegir</b>`} <button type="button" class="pro-btn sm ghost" data-av="zone">${z ? "Cambiar zona" : "Elegir zona"}</button></p>
        <p><button type="button" class="pro-btn sm ghost" data-av="dgtest">Enviarme uno de prueba ahora</button>${digest.last_sent_at ? ` <small>Último enviado: ${esc(new Date(digest.last_sent_at).toLocaleString("es-ES"))}</small>` : ""}</p>
        ${live ? "" : `<p class="av-dg-warn">Los envíos automáticos se activarán cuando se configure el servidor de correo. Tus preferencias ya quedan guardadas.</p>`}
      </div>`);
  }
  async function digestTest() {
    const sb = V().sb;
    const { data: ses } = await sb.auth.getSession();
    const base = String(window.FINCADATA_CONFIG?.supabaseUrl || "").replace(/\/$/, "");
    V().showToast?.("Enviando el email de prueba…");
    try {
      const r = await fetch(`${base}/functions/v1/daily-digest?test=1`, { method: "POST", headers: { Authorization: `Bearer ${ses?.session?.access_token || ""}`, apikey: window.FINCADATA_CONFIG?.supabaseAnonKey || "" } });
      V().showToast?.(r.ok ? "Email de prueba enviado. Revisa tu bandeja de entrada (y el spam)." : r.status === 404 ? "El envío de emails aún no está activado en el servidor." : `No se ha podido enviar: ${(await r.text()).slice(0, 120)}`);
    } catch (_) { V().showToast?.("El envío de emails aún no está activado en el servidor."); }
  }

  async function openPanel() {
    digest = null;
    const ui = UI();
    if (!ui) return;
    box = ui.openModal(icons(`${ui.head("🔔 Avisos", "Captación, parcelas que sigues, compradores y agenda")}
      <div class="pro-body"><div class="av-top"><button type="button" class="pro-btn sm ghost" data-av="refresh">↻ Comprobar ahora</button><button type="button" class="pro-btn sm ghost" data-av="readall">✓ Marcar todo como leído</button></div><div id="avBody"><div class="of-empty">Buscando avisos…</div></div></div>`));
    box.addEventListener("click", onClick);
    box.addEventListener("change", onChange);
    render();
    refresh({ notifySystem: false });
  }

  function onClick(e) {
    const t = e.target;
    const f = t.closest("[data-avf]");
    if (f) { filter = f.dataset.avf; render(); return; }
    const a = t.closest("[data-av]")?.dataset.av;
    if (a === "refresh") { refresh({ notifySystem: false }); V().showToast?.("Comprobando avisos…"); return; }
    if (a === "readall") { markRead(items.map((x) => x.id)); render(); return; }
    if (a === "dgtest") { saveDigest({}).then((ok) => ok && digestTest()); return; }
    if (a === "zone") { UI()?.closeModal?.(); window.VVCaptacion?.open?.(); return; }
    const row = t.closest("[data-avid]");
    if (!row) return;
    const x = items.find((i) => i.id === row.dataset.avid);
    if (!x) return;
    markRead([x.id]);
    if (t.closest("[data-av-ext]")) { render(); return; }
    if (!t.closest("[data-av-go]")) { render(); return; }
    UI()?.closeModal?.();
    if (x.go?.office) { window.VVPro?.openOffice?.(x.go.office); return; }
    if (x.go?.watch && window.VVWatch?.openPanel && x.go.lat == null) { window.VVWatch.openPanel(); return; }
    if (x.go?.lat != null) {
      V().setAppMode?.("data", { noInspect: true });
      V().map?.setView([x.go.lat, x.go.lng], 18);
      if (x.type === "parcela") V().inspectPointData?.(x.go.lat, x.go.lng);
    }
  }

  function onChange(e) {
    const dg = e.target?.dataset?.dg, dgi = e.target?.dataset?.dgi;
    if (dg || dgi) {
      const patch = dg === "enabled" ? { enabled: e.target.checked } : dg === "hour" ? { hour: +e.target.value } : { [dgi]: e.target.checked };
      saveDigest(patch).then((ok) => { if (ok) { renderDigest(); if (dg === "enabled") V().showToast?.(e.target.checked ? "Resumen diario activado" : "Resumen diario desactivado"); } });
      return;
    }
    const k = e.target?.dataset?.avc;
    if (!k) return;
    const c = cfg();
    c[k] = e.target.checked;
    if (k === "sistema" && c.sistema && "Notification" in window && Notification.permission !== "granted") {
      Notification.requestPermission().then((p) => { if (p !== "granted") { const c2 = cfg(); c2.sistema = false; LS.set(CFG, c2); render(); V().showToast?.("El navegador no ha dado permiso para mostrar notificaciones."); } });
    }
    LS.set(CFG, c);
    refresh({ notifySystem: false });
  }

  // ------------------------------------------------------------------ botones
  function css() {
    const st = document.createElement("style");
    st.textContent = `
      .bell-btn { position: relative; }
      .av-dg { border: 1px solid rgba(148,163,184,.3); border-radius: 12px; padding: 10px 12px; margin: 10px 0; display: flex; flex-direction: column; gap: 6px; }
      .av-dg p { margin: 0; font-size: .82rem; color: var(--tx-2); }
      .av-dg small { color: var(--tx-mute); font-size: .76rem; }
      .av-dg-opts { display: flex; flex-direction: column; gap: 8px; padding-top: 4px; }
      .av-dg-opts[hidden] { display: none; }
      .av-dg-opts select { min-height: 32px; border-radius: 8px; margin-left: 6px; background: var(--bg-card); color: var(--tx-1); border: 1px solid rgba(148,163,184,.35); font: inherit; }
      .av-dg-inc { display: flex; flex-wrap: wrap; gap: 6px 14px; font-size: .82rem; color: var(--tx-2); }
      .av-dg-inc input { accent-color: var(--accent); }
      .av-dg-warn { color: #f59e0b !important; }
      .bell-count { position: absolute; top: -4px; right: -4px; min-width: 18px; height: 18px; padding: 0 5px; border-radius: 9px; background: #ef4444; color: #fff;
        font: 800 10.5px/18px system-ui, sans-serif; text-align: center; box-shadow: 0 0 0 2px rgba(var(--s0-rgb, 15,23,42), 1); pointer-events: none; }
      .bell-count[hidden] { display: none; }
      @media (min-width: 1024px) { #btnBell::after { content: "Avisos"; } }
      @media (max-width: 1023px) { body.mode-data #btnBell { display: none !important; } }
      .mb-ico.bell-btn .bell-count { top: -6px; right: -6px; min-width: 16px; height: 16px; font-size: 9.5px; line-height: 16px; }
      .av-top { display: flex; gap: 8px; flex-wrap: wrap; margin-bottom: 8px; }
      .av-note { font-size: .82rem; opacity: .85; margin-bottom: 8px; display: flex; gap: 8px; align-items: center; flex-wrap: wrap; }
      .av-filters { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }
      .av-list { display: grid; gap: 6px; }
      .av-item { display: grid; grid-template-columns: 28px 1fr auto; gap: 10px; align-items: center; padding: 9px 10px; border-radius: 10px;
        border: 1px solid rgba(148,163,184,.22); }
      .av-item.unread { border-color: var(--accent-border, #22c55e); background: color-mix(in srgb, var(--accent, #22c55e) 8%, transparent); }
      .av-item.unread .av-main b::before { content: ""; display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: #ef4444; margin-right: 6px; vertical-align: 1px; }
      .av-ic { font-size: 18px; text-align: center; }
      .av-sub { font-size: .8rem; opacity: .85; margin-top: 2px; }
      .av-when { font-size: .72rem; opacity: .6; margin-top: 2px; }
      .av-acts { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
      .av-cfg { margin-top: 12px; } .av-cfg summary { cursor: pointer; font-weight: 700; margin-bottom: 6px; } .av-cfg .set-switch { padding: 6px 0; }
      @media (max-width: 640px) { .av-item { grid-template-columns: 24px 1fr; } .av-acts { grid-column: 1 / -1; justify-content: flex-start; } }
    `;
    document.head.appendChild(st);
  }

  function mount() {
    css();
    const BELL = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/></svg>`;
    // escritorio y modo Anuncios en el móvil: junto a Mensajes, arriba a la derecha
    const right = document.querySelector(".top-nav-right");
    if (right && !document.getElementById("btnBell")) {
      right.insertAdjacentHTML("afterbegin", `<button type="button" id="btnBell" class="settings-btn bell-btn" aria-label="Avisos" title="Avisos: captación, parcelas, compradores y agenda">${BELL}<span class="bell-count" data-bell-count hidden></span></button>`);
    }
    // móvil en FincaData: primer icono de la barra
    const row = document.getElementById("btnToggleRulerMobile")?.parentElement;
    if (row && !document.getElementById("btnBellMobile")) {
      const first = row.querySelector(".mb-ico");
      const html = `<button type="button" class="btn-mini-pill mb-ico bell-btn" id="btnBellMobile" aria-label="Avisos" title="Avisos">🔔<span class="bell-count" data-bell-count hidden></span></button>`;
      if (first) first.insertAdjacentHTML("beforebegin", html); else row.insertAdjacentHTML("afterbegin", html);
    }
    document.addEventListener("click", (e) => { if (e.target.closest?.("#btnBell, #btnBellMobile")) { e.preventDefault(); openPanel(); } });
  }

  function boot() {
    mount();
    window.VVIconsApply?.();
    // primera comprobación cuando la web ya ha cargado la sesión y los módulos; después, cada 15 minutos
    setTimeout(() => refresh(), 6000);
    window.addEventListener("vv:auth", () => setTimeout(() => refresh(), 2500));
    setInterval(() => { if (!document.hidden) refresh(); }, 15 * 60000);
    document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot); else boot();

  window.VVAvisos = { open: openPanel, refresh, list: () => items, unread };
})();
