/* Novedades: anuncios nuevos publicados en las webs de inmobiliarias (recopilados por Landerist, CC BY 4.0).
   Solo se muestran precio, superficie, características y el enlace al anuncio original (sin fotos ni textos). */
(function () {
  "use strict";
  const DAY = 86400000;
  const KEY = "fincadata_novedades_v1";
  const KINDS = [["all", "Todo"], ["home", "Viviendas"], ["land", "Terrenos"], ["premise", "Locales"], ["office", "Oficinas"], ["industrial", "Naves"], ["garage", "Garajes"], ["building", "Edificios"]];
  let opts = { days: 7, op: "comprar", kind: "all" };
  try { opts = { ...opts, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (_) {}
  let mark = null;

  const V = () => window.VV || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const eur = (n) => Number(n).toLocaleString("es-ES", { maximumFractionDigits: 0 }) + " €";
  const ago = (d) => d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;

  // Zona: lo visible en el mapa; si está muy alejado, unos 25 km alrededor del centro
  function zone() {
    const m = V().map; if (!m) return null;
    const b = m.getBounds(), c = m.getCenter();
    let s = b.getSouth(), w = b.getWest(), n = b.getNorth(), e = b.getEast();
    const wide = n - s > 0.45 || e - w > 0.6;
    if (wide) { s = c.lat - 0.22; n = c.lat + 0.22; w = c.lng - 0.3; e = c.lng + 0.3; }
    return { s, w, n, e, wide };
  }

  async function collect() {
    const O = window.VVOferta, z = zone();
    if (!O || !z) return { items: [], z };
    await O.ensureBounds(z.s, z.w, z.n, z.e);
    const meta = O.meta;
    const ref = meta?.fecha ? Date.parse(meta.fecha) : Date.now();
    const items = (O.inBounds(z.s, z.w, z.n, z.e, { op: opts.op, kind: opts.kind }) || [])
      .filter((it) => it.since)
      .map((it) => ({ ...it, age: Math.max(0, Math.round((ref - Date.parse(it.since)) / DAY)) }))
      .filter((it) => it.age <= opts.days)
      .sort((a, b) => a.age - b.age || (b.drop || 0) - (a.drop || 0));
    return { items, z, fecha: meta?.fecha };
  }

  function card(it, i) {
    const feats = [it.area ? `${Math.round(it.area)} m²` : "", it.beds && !/hab\./.test(it.title) ? `${it.beds} hab.` : "", it.baths ? `${it.baths} ${it.baths === 1 ? "baño" : "baños"}` : "",
      it.op === "comprar" && it.area ? `${eur(Math.round(it.price / it.area))}/m²` : ""].filter(Boolean).join(" · ");
    return `<li class="nv-card">
      <div class="nv-top"><b>${esc(eur(it.price))}${it.op === "alquilar" ? "<small>/mes</small>" : ""}</b><span class="nv-age${it.age <= 1 ? " fresh" : ""}">${esc(ago(it.age))}</span></div>
      <div class="nv-t">${esc(it.title)}${it.town ? ` · ${esc(it.town)}` : ""}</div>
      ${feats ? `<div class="nv-f">${esc(feats)}</div>` : ""}
      ${it.drop ? `<div class="nv-drop">Ha bajado un ${esc(String(it.drop).replace(".", ","))} %</div>` : ""}
      <div class="nv-b"><span class="nv-host" title="${esc(it.host)}">${esc(it.host)}${it.approx ? `<br><i>ubicación aproximada</i>` : ""}</span>
        <span><button type="button" class="pro-btn ghost sm" data-nv-map="${i}">Ver en el mapa</button>
        <a class="pro-btn sm" href="${esc(it.url)}" target="_blank" rel="noopener">Abrir anuncio</a></span></div>
    </li>`;
  }

  function showOnMap(it) {
    const m = V().map; if (!m || !window.L) return;
    window.VVPro?._ui?.closeModal?.();
    if (mark) m.removeLayer(mark);
    mark = L.circleMarker([it.lat, it.lng], { radius: 11, color: "#fff", weight: 3, fillColor: "#a855f7", fillOpacity: 0.95 })
      .bindPopup(`<b>${esc(eur(it.price))}</b><br>${esc(it.title)}<br><a href="${esc(it.url)}" target="_blank" rel="noopener">Abrir anuncio</a>`).addTo(m);
    m.flyTo([it.lat, it.lng], Math.max(m.getZoom(), it.approx ? 15 : 17), { duration: 0.8 });
    setTimeout(() => mark?.openPopup(), 900);
  }

  async function open() {
    const ui = window.VVPro?._ui;
    if (!ui) return;
    const box = ui.openModal(`${ui.head("Anuncios nuevos", "Publicados en las webs de inmobiliarias de la zona del mapa")}
      <div class="pro-body nv-body">
        <div class="nv-filters">
          <div class="nv-seg" role="group" aria-label="Operación">${[["comprar", "Venta"], ["alquilar", "Alquiler"]].map(([k, l]) => `<button type="button" data-op="${k}" aria-pressed="${opts.op === k}">${l}</button>`).join("")}</div>
          <div class="nv-seg" role="group" aria-label="Publicados en">${[[2, "48 h"], [7, "7 días"], [30, "30 días"]].map(([k, l]) => `<button type="button" data-days="${k}" aria-pressed="${opts.days === k}">${l}</button>`).join("")}</div>
          <label class="nv-kind">Tipo <select data-kind>${KINDS.map(([k, l]) => `<option value="${k}" ${opts.kind === k ? "selected" : ""}>${l}</option>`).join("")}</select></label>
        </div>
        <div class="nv-sum" aria-live="polite">Cargando anuncios…</div>
        <ul class="nv-list"></ul>
        <p class="nv-src">Fuente: ${esc(window.VVOferta?.SOURCE || "Landerist (CC BY 4.0)")}. Se actualiza cada noche. FincaData no muestra fotos ni descripciones: abre el anuncio en la web de la inmobiliaria.</p>
      </div>`, { wide: true });
    const sum = box.querySelector(".nv-sum"), list = box.querySelector(".nv-list");
    let items = [];
    async function render() {
      localStorage.setItem(KEY, JSON.stringify(opts));
      box.querySelectorAll("[data-op]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.op === opts.op)));
      box.querySelectorAll("[data-days]").forEach((b) => b.setAttribute("aria-pressed", String(+b.dataset.days === opts.days)));
      sum.textContent = "Cargando anuncios…"; list.innerHTML = "";
      const r = await collect(); items = r.items.slice(0, 150);
      const when = opts.days === 2 ? "en las últimas 48 horas" : `en los últimos ${opts.days} días`;
      const upd = r.fecha ? ` · datos del ${new Date(r.fecha).toLocaleDateString("es-ES")}` : "";
      sum.textContent = r.items.length
        ? `${r.items.length} anuncio${r.items.length === 1 ? "" : "s"} nuevo${r.items.length === 1 ? "" : "s"} ${when}${r.z?.wide ? " (unos 25 km alrededor del centro del mapa)" : " en la zona visible"}${upd}${r.items.length > 150 ? ". Se muestran los 150 más recientes" : ""}`
        : `No hay anuncios nuevos ${when} en esta zona${upd}. Prueba con más días o mueve el mapa.`;
      list.innerHTML = items.map(card).join("");
    }
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.op) { opts.op = b.dataset.op; render(); }
      else if (b.dataset.days) { opts.days = +b.dataset.days; render(); }
      else if (b.dataset.nvMap != null) showOnMap(items[+b.dataset.nvMap]);
    });
    box.querySelector("[data-kind]").addEventListener("change", (e) => { opts.kind = e.target.value; render(); });
    render();
  }

  const css = document.createElement("style");
  css.textContent = `
    .nv-body { display: flex; flex-direction: column; gap: 10px; }
    .nv-filters { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
    .nv-seg { display: inline-flex; border: 1px solid rgba(148,163,184,.35); border-radius: 10px; overflow: hidden; }
    .nv-seg button { border: 0; background: transparent; color: var(--tx-2); font: inherit; font-size: .82rem; padding: 7px 12px; min-height: 34px; cursor: pointer; }
    .nv-seg button[aria-pressed="true"] { background: var(--accent); color: #06210F; font-weight: 700; }
    html[data-theme="light"] .nv-seg button[aria-pressed="true"] { color: #fff; }
    body:not(.mode-data) .nv-seg button[aria-pressed="true"] { background: #c084fc; color: #1e0736; }
    html[data-theme="light"] body:not(.mode-data) .nv-seg button[aria-pressed="true"] { background: #7e22ce; color: #fff; }
    body:not(.mode-data) .nv-age.fresh { color: #c084fc; }
    html[data-theme="light"] body:not(.mode-data) .nv-age.fresh { color: #7e22ce; }
    .nv-kind { font-size: .82rem; color: var(--tx-mute); display: inline-flex; gap: 6px; align-items: center; }
    .nv-kind select { min-height: 34px; border-radius: 10px; padding: 0 8px; background: var(--bg-card); color: var(--tx-1); border: 1px solid rgba(148,163,184,.35); font: inherit; }
    .nv-sum { font-size: .84rem; color: var(--tx-mute); }
    .nv-list { list-style: none; margin: 0; padding: 0; display: grid; grid-template-columns: repeat(auto-fill, minmax(260px, 1fr)); gap: 8px; max-height: 58vh; overflow: auto; }
    .nv-card { border: 1px solid rgba(148,163,184,.25); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 3px; background: rgba(148,163,184,.05); }
    .nv-top { display: flex; justify-content: space-between; align-items: baseline; gap: 8px; }
    .nv-top b { font-size: 1.05rem; color: var(--tx-1); }
    .nv-top small { font-weight: 500; color: var(--tx-mute); }
    .nv-age { font-size: .74rem; color: var(--tx-mute); white-space: nowrap; }
    .nv-age.fresh { color: var(--accent); font-weight: 700; }
    .nv-t { font-size: .86rem; color: var(--tx-2); }
    .nv-f { font-size: .8rem; color: var(--tx-mute); }
    .nv-drop { font-size: .78rem; color: #f59e0b; font-weight: 600; }
    .nv-b { display: flex; justify-content: space-between; align-items: center; gap: 6px; margin-top: 6px; flex-wrap: wrap; }
    .nv-b > span:last-child { display: inline-flex; gap: 6px; }
    .nv-host { font-size: .74rem; color: var(--tx-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 40%; line-height: 1.3; }
    .nv-host i { font-style: normal; opacity: .8; }
    .nv-src { font-size: .74rem; color: var(--tx-mute); margin: 0; }
    @media (max-width: 640px) { .nv-host { max-width: 100%; } .nv-list { max-height: none; } }`;
  document.head.appendChild(css);

  // Botones que abren la sección
  document.addEventListener("click", (e) => { if (e.target.closest?.("[data-novedades]")) { e.preventDefault(); open(); } });
  window.VVNovedades = { open };
})();
