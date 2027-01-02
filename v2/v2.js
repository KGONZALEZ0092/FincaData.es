// FincaData · interfaz nueva (por defecto): menú lateral, ficha con resumen y pestañas, capas rápidas.
// Reutiliza la web actual: los botones del menú pulsan los botones que ya existen.
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const click = (sel) => { const b = $(sel); if (b) b.click(); return !!b; };
  document.body.classList.add("ui-v2");

  // ---- Aviso de versión de prueba ----
  const flag = document.createElement("div");
  flag.className = "v2-flag";
  flag.innerHTML = `Nueva interfaz <a href="./?clasica">Usar la clásica</a><button type="button" aria-label="Ocultar este aviso">✕</button>`;
  flag.querySelector("button").onclick = () => { flag.remove(); sessionStorage.setItem("fincadata_v2_flag_off", "1"); };
  // Ya no es una prueba: el aviso solo sale en /v2 y la interfaz clásica está en Ajustes
  if (/\/v2(\.html)?\/?$/.test(location.pathname) && !sessionStorage.getItem("fincadata_v2_flag_off")) document.body.appendChild(flag);

  // ---- Iconos de línea ----
  const I = {
    map: '<path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2z"/><path d="M9 4v14M15 6v14"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    target: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/><path d="M8 11h6M11 8v6"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
    case: '<rect x="3" y="7" width="18" height="13" rx="2"/><path d="M8 7V5a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>',
    tools: '<path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3 18l3 3 6.3-6.3a4 4 0 0 0 5.4-5.4l-2.5 2.5-2.4-.6-.6-2.4z"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21h4"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  };
  const svg = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;

  // ---- Menú lateral ----
  const rail = document.createElement("nav");
  rail.className = "v2-rail";
  rail.setAttribute("aria-label", "Secciones de FincaData Data");
  const item = (id, ic, label, extra = "") => `<button type="button" id="${id}">${svg(ic)}${label}${extra}</button>`;
  rail.innerHTML =
    item("v2Map", "map", "Mapa") +
    item("v2Layers", "layers", "Capas") +
    item("v2Capt", "target", "Captar") +
    item("v2Reports", "doc", "Informes") +
    item("v2Tools", "tools", "Herram.") +
    item("v2Office", "case", "Oficina") +
    item("v2Bell", "bell", "Avisos", `<span class="v2-badge" data-bell-count hidden></span>`) +
    `<div class="v2-sp"></div>` +
    item("v2Settings", "gear", "Ajustes");
  document.body.appendChild(rail);
  $("#v2Map").classList.add("on");

  const menu = document.createElement("div");
  menu.className = "v2-menu"; menu.hidden = true; menu.setAttribute("role", "menu");
  document.body.appendChild(menu);
  let menuFor = null;
  function openMenu(btn, entries) {
    if (!menu.hidden && menuFor === btn) { closeMenu(); return; }
    menuFor = btn;
    menu.innerHTML = entries.filter((e) => !e.sel || $(e.sel) || e.fn).map((e, i) => `<button type="button" role="menuitem" data-i="${i}">${esc(e.label)}</button>`).join("");
    const list = entries.filter((e) => !e.sel || $(e.sel) || e.fn);
    menu.onclick = (ev) => { const b = ev.target.closest("[data-i]"); if (!b) return; const e = list[+b.dataset.i]; closeMenu(); e.fn ? e.fn() : click(e.sel); };
    const r = btn.getBoundingClientRect();
    menu.hidden = false;
    menu.style.top = Math.min(r.top, innerHeight - menu.offsetHeight - 12) + "px";
    menu.querySelector("button")?.focus();
  }
  function closeMenu() { menu.hidden = true; menuFor = null; }
  document.addEventListener("click", (e) => { if (!menu.hidden && !menu.contains(e.target) && !e.target.closest(".v2-rail")) closeMenu(); });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !menu.hidden) { const b = menuFor; closeMenu(); b?.focus(); } });

  $("#v2Map").onclick = () => { closeMenu(); window.VV?.map?.invalidateSize?.(); };
  $("#v2Layers").onclick = () => { closeMenu(); click("#btnLayersPanel"); };
  $("#v2Capt").onclick = (e) => openMenu(e.currentTarget, [
    { label: "Prospección por filtros", sel: "#btnProspect" },
    { label: "Mi panel de captación", fn: () => window.VVCaptacion?.openPanel?.() },
    { label: "Anuncios nuevos", fn: () => window.VVNovedades?.open?.() },
    { label: "Termómetro del mercado", fn: () => window.VVTermometro?.open?.() },
    { label: "Informe de zona", sel: "#btnZoneReportDesktop" },
  ]);
  $("#v2Reports").onclick = (e) => openMenu(e.currentTarget, [
    { label: "Informe PDF de la parcela", sel: "#btnInformePdf" },
    { label: "Nota simple", sel: "#btnNotaSimple" },
    { label: "Informe de zona", sel: "#btnZoneReportDesktop" },
    { label: "Pasaporte del inmueble", sel: "#btnPassport" },
  ]);
  $("#v2Tools").onclick = (e) => openMenu(e.currentTarget, [
    { label: "Valoración", sel: "#btnOpenTechDesktop" },
    { label: "Comparador", sel: "#btnOpenCompareDesktop" },
    { label: "Medir", sel: "#btnToggleRulerDesktop" },
    { label: "Ruta de A a B", sel: "#btnRouteDesktop" },
    { label: "Fotos aéreas antiguas", sel: "#btnOrtoDesktop" },
    { label: "Calculadoras", sel: "#btnProCalc" },
  ]);
  $("#v2Office").onclick = () => { closeMenu(); window.VVPro?.openOffice?.("resumen"); };
  $("#v2Bell").onclick = () => { closeMenu(); window.VVAvisos?.open?.(); };
  $("#v2Settings").onclick = () => { closeMenu(); click("#btnSettings"); };

  // ---- Capas rápidas (personalizables) ----
  // «catastro» es la capa de parcelas del Catastro (su botón estaba en la barra de arriba); el resto, las del panel de capas.
  const QKEY = "fincadata_v2_quick_v1";
  const DEF = ["catastro", "precio", "antiguedad", "inund_t100", "cacheadas"];
  let quick = (() => { try { const v = JSON.parse(localStorage.getItem(QKEY)); return Array.isArray(v) && v.length ? v : DEF; } catch (_) { return DEF; } })();
  const catPill = () => document.querySelector('.layer-pill[data-layer="catastro"]');
  const layerCb = (k) => document.querySelector(`[data-thematic="${k}"]`);
  const SHORT = { precio: "Precio €/m²", alquiler: "Alquiler €/m²", comps: "Comparables", rentab: "Rentabilidad", antiguedad: "Antigüedad", edif_nuevos: "Edificios nuevos", obra_nueva: "Obra nueva", vpo: "VPO", siu_clases: "Clase de suelo", inund_t10: "Inundable 10 años", inund_t100: "Inundable 100 años", inund_t500: "Inundable 500 años", inund_mar: "Inundable costa", radon: "Radón", ruido_road: "Ruido carreteras", ruido_rail: "Ruido tren", ruido_air: "Ruido aviones", pob_renta: "Renta", pob_edad: "Edad media", cpostal: "Códigos postales", cacheadas: "Descargadas", sigpac: "SIGPAC", curvas: "Curvas de nivel" };
  const fullLabel = (k) => {
    if (k === "catastro") return "Catastro (parcelas)";
    const span = layerCb(k)?.nextElementSibling; if (!span) return k;
    let t = ""; span.childNodes.forEach((n) => { if (n.nodeType === 3) t += n.textContent; });
    return t.trim() || k;
  };
  const shortLabel = (k) => {
    if (SHORT[k]) return SHORT[k];
    if (k === "catastro") return "Catastro";
    const span = layerCb(k)?.nextElementSibling; if (!span) return k;
    let t = ""; span.childNodes.forEach((n) => { if (n.nodeType === 3) t += n.textContent; });
    return t.replace(/\s*\([^)]*\)\s*$/, "").trim() || k;
  };
  const isOn = (k) => k === "catastro" ? !!catPill()?.classList.contains("active") : !!layerCb(k)?.checked;
  const exists = (k) => k === "catastro" ? !!catPill() : !!layerCb(k);
  const chips = document.createElement("div");
  chips.className = "v2-chips"; chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Capas rápidas");
  document.body.appendChild(chips);
  function renderChips() {
    chips.innerHTML = quick.filter(exists).map((k) => `<button type="button" data-k="${esc(k)}" aria-pressed="false">${esc(shortLabel(k))}</button>`).join("")
      + `<button type="button" class="more" data-edit title="Elegir qué capas salen aquí">Personalizar</button>`
      + `<button type="button" class="more" data-all>+ Todas las capas</button>`;
    syncChips();
  }
  function syncChips() {
    chips.querySelectorAll("[data-k]").forEach((b) => { const on = isOn(b.dataset.k); b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); });
  }
  function toggleLayer(k) {
    if (k === "catastro") { catPill()?.click(); }
    else { const cb = layerCb(k); if (!cb) return; cb.checked = !cb.checked; cb.dispatchEvent(new Event("change", { bubbles: true })); }
    setTimeout(syncChips, 50);
  }
  // Panel para elegir las capas rápidas
  const pick = document.createElement("div");
  pick.className = "v2-pick"; pick.hidden = true; pick.setAttribute("role", "dialog"); pick.setAttribute("aria-label", "Capas rápidas");
  document.body.appendChild(pick);
  function openPick() {
    const keys = ["catastro", ...Array.from(document.querySelectorAll("[data-thematic]")).map((c) => c.dataset.thematic)];
    pick.innerHTML = `<div class="v2-pick-h"><strong>Capas rápidas</strong><span>Marca las que quieras tener siempre a mano sobre el mapa</span></div>
      <div class="v2-pick-l">${keys.map((k) => `<label><input type="checkbox" value="${esc(k)}" ${quick.includes(k) ? "checked" : ""}> ${esc(fullLabel(k))}</label>`).join("")}</div>
      <div class="v2-pick-f"><button type="button" data-reset>Restablecer</button><button type="button" data-ok class="ok">Hecho</button></div>`;
    pick.hidden = false;
    pick.querySelector("input")?.focus();
  }
  pick.addEventListener("change", (e) => {
    if (!e.target.matches("input[type=checkbox]")) return;
    const k = e.target.value;
    quick = e.target.checked ? [...quick.filter((x) => x !== k), k] : quick.filter((x) => x !== k);
    localStorage.setItem(QKEY, JSON.stringify(quick)); renderChips();
  });
  pick.addEventListener("click", (e) => {
    if (e.target.closest("[data-ok]")) { pick.hidden = true; chips.querySelector("[data-edit]")?.focus(); }
    if (e.target.closest("[data-reset]")) { quick = DEF.slice(); localStorage.setItem(QKEY, JSON.stringify(quick)); renderChips(); openPick(); }
  });
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !pick.hidden) pick.hidden = true; });
  document.addEventListener("click", (e) => { if (!pick.hidden && !pick.contains(e.target) && !e.target.closest("[data-edit]")) pick.hidden = true; });
  chips.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.hasAttribute("data-all")) { click("#btnLayersPanel"); return; }
    if (b.hasAttribute("data-edit")) { pick.hidden ? openPick() : (pick.hidden = true); return; }
    toggleLayer(b.dataset.k);
  });
  document.addEventListener("change", (e) => { if (e.target?.matches?.("[data-thematic]")) syncChips(); });
  document.addEventListener("click", (e) => { if (e.target.closest?.('.layer-pill[data-layer="catastro"]')) setTimeout(syncChips, 50); });
  setTimeout(renderChips, 800);

  // ---- Ficha: resumen y pestañas ----
  const TABS = [["resumen", "Resumen"], ["valor", "Valor"], ["entorno", "Entorno"], ["riesgos", "Riesgos"], ["urbanismo", "Urbanismo"], ["catastro", "Catastro"]];
  const BY_ID = {
    anBlock: "resumen", ceeInlineBlock: "resumen", catFachadaBlock: "resumen",
    marketBlock: "valor", compBlock: "valor",
    isoBlock: "entorno", vsBlock: "entorno",
    afeccionesBlock: "riesgos",
    urbanBlock: "urbanismo",
    catBasicBlock: "catastro", catUnitsBlock: "catastro", catCropsBlock: "catastro", ibiBlock: "catastro", tramiteBlock: "catastro",
  };
  const BY_TEXT = [
    [/notas/, "resumen"],
    [/rentabilidad|precio|valor|mercado|comparable|oferta/, "valor"],
    [/riesgo|radón|ruido|inund|sísm|seguridad|criminal/, "riesgos"],
    [/urban|edificab|planeamiento/, "urbanismo"],
    [/construcciones|cultivos|inmuebles|ibi|documentos|catastr/, "catastro"],
    [/entorno|distancias|minutos|colegio|escuela|solar|vistas|población|demograf/, "entorno"],
  ];
  function tabOf(el) {
    if (BY_ID[el.id]) return BY_ID[el.id];
    if (el.classList.contains("nt-block")) return "resumen";
    const t = (el.querySelector(".data-extra-heading, .tramite-section-title")?.textContent || "").toLowerCase();
    for (const [re, tab] of BY_TEXT) if (re.test(t)) return tab;
    return "resumen";
  }
  let current = "resumen";
  let body, tabsEl, sumEl;

  function classify() {
    if (!body) return;
    $$(":scope > .data-extra-block, :scope > .tramite-section", body).forEach((el) => {
      if (!el.dataset.v2tab) el.dataset.v2tab = tabOf(el);
      el.classList.toggle("v2-off", el.dataset.v2tab !== current);
    });
    // Los datos sueltos del Catastro (dirección, municipio, superficies) van con la pestaña Catastro
    const basics = $("#catBasicBlock");
    if (basics) { basics.dataset.v2tab = "catastro"; basics.classList.toggle("v2-off", current !== "catastro"); }
    $$(":scope > .data-cell:not(:first-of-type), :scope > .popup-grid-2", body).forEach((el) => {
      if (el.contains($("#pubRc"))) return;
      el.dataset.v2tab = "catastro"; el.classList.toggle("v2-off", current !== "catastro");
    });
  }
  function select(tab, focus) {
    current = tab;
    $$("button", tabsEl).forEach((b) => { const on = b.dataset.tab === tab; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; if (on && focus) b.focus(); });
    classify();
  }

  const txt = (sel) => { const v = ($(sel)?.textContent || "").trim(); return v && v !== "—" ? v : ""; };
  function renderSummary() {
    if (!sumEl) return;
    const rc = txt("#pubRc");
    const has = rc && !/pincha/i.test(rc);
    sumEl.hidden = !has;
    if (!has) return;
    const addr = txt("#pubDir");
    const tags = [txt("#pubClase"), txt("#pubUsoSup"), txt("#pubYear"), txt("#pubSupConstruida") && `${txt("#pubSupConstruida")} construidos`, txt("#pubSupParcela") && `Parcela ${txt("#pubSupParcela")}`].filter(Boolean);
    let val = null;
    const row = $$("#marketList .afeccion-row").find((r) => /^valor aproximado/i.test(r.querySelector(".afeccion-label")?.textContent || ""));
    const strong = row?.querySelector(".afeccion-val strong");
    if (strong) {
      const all = row.querySelector(".afeccion-val").textContent;
      val = { n: strong.textContent.trim(), r: (all.match(/\(([^)]+)\)/) || [])[1] || "", m2: (all.match(/([\d.]+\s*€\/m²)/) || [])[1] || "" };
    }
    const html = `${addr ? `<div class="v2-addr">${esc(addr)}</div>` : ""}
      ${tags.length ? `<div class="v2-tags">${tags.map((t) => `<span>${esc(t)}</span>`).join("")}</div>` : ""}
      <div class="v2-val" ${val ? "" : "hidden"}>
        <div class="l"><span>Valor aproximado</span><span>${esc(val?.m2 || "")}</span></div>
        <div class="n">${esc(val?.n || "")}</div>
        <div class="r">${val?.r ? `Horquilla: ${esc(val.r)}` : ""} · estimación orientativa</div>
      </div>`;
    if (sumEl.dataset.h !== html) { sumEl.innerHTML = html; sumEl.dataset.h = html; }
  }

  let raf = 0;
  const refresh = () => { if (raf) return; raf = requestAnimationFrame(() => { raf = 0; classify(); renderSummary(); }); };

  function mount() {
    body = $("#popupBodyContent");
    const rcCell = $("#pubRc")?.closest(".data-cell");
    if (!body || !rcCell) return false;
    sumEl = document.createElement("div"); sumEl.className = "v2-sum"; sumEl.hidden = true;
    tabsEl = document.createElement("div"); tabsEl.className = "v2-tabs"; tabsEl.setAttribute("role", "tablist"); tabsEl.setAttribute("aria-label", "Apartados de la ficha");
    tabsEl.innerHTML = TABS.map(([k, l]) => `<button type="button" role="tab" data-tab="${k}" aria-selected="${k === current}" tabindex="${k === current ? 0 : -1}">${l}</button>`).join("");
    rcCell.after(sumEl, tabsEl);
    tabsEl.addEventListener("click", (e) => { const b = e.target.closest("[data-tab]"); if (b) select(b.dataset.tab); });
    tabsEl.addEventListener("keydown", (e) => {
      if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
      const i = TABS.findIndex(([k]) => k === current), n = TABS.length;
      select(TABS[(i + (e.key === "ArrowRight" ? 1 : n - 1)) % n][0], true); e.preventDefault();
    });
    new MutationObserver(refresh).observe(body, { childList: true, subtree: true, characterData: true });
    classify(); renderSummary();
    return true;
  }
  if (!mount()) { const t = setInterval(() => { if (mount()) clearInterval(t); }, 400); }

  // Otro apartado pide mostrarse (p. ej. «Inmuebles de la parcela»): se abre su pestaña
  document.addEventListener("vv:reveal", (e) => {
    const el = document.getElementById(e.detail?.id || ""); if (!el || !tabsEl) return;
    if (!el.dataset.v2tab) el.dataset.v2tab = tabOf(el);
    select(el.dataset.v2tab);
  });

  // Al abrir otra parcela se vuelve al Resumen
  let lastRc = "";
  setInterval(() => { const rc = txt("#pubRc"); if (rc && rc !== lastRc) { lastRc = rc; if (tabsEl) select("resumen"); } }, 700);
})();

// =====================================================================
// Móvil (hasta 768 px): buscador arriba, capas rápidas y herramientas abajo, ficha como panel arrastrable
// =====================================================================
(function () {
  "use strict";
  const $ = (s, r = document) => r.querySelector(s);
  const click = (sel) => { const b = $(sel); if (b) b.click(); return !!b; };
  const mq = window.matchMedia("(max-width: 768px)");
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const ico = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const IC = {
    search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
    bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10 21h4"/>',
    layers: '<path d="m12 3 9 5-9 5-9-5z"/><path d="m3 13 9 5 9-5"/>',
    grid: '<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
    doc: '<path d="M6 3h9l4 4v14H6z"/><path d="M14 3v5h5M9 13h7M9 17h5"/>',
  };

  // ---- Buscador y campana ----
  const top = document.createElement("form");
  top.className = "v2m-top"; top.setAttribute("role", "search");
  top.innerHTML = `<label class="v2m-search">${ico(IC.search)}<input type="search" enterkeyhint="search" autocomplete="off" placeholder="Dirección o ref. catastral" aria-label="Buscar dirección, referencia catastral o coordenadas"></label>
    <button type="button" class="v2m-bell" aria-label="Avisos">${ico(IC.bell)}<span class="v2m-badge" data-bell-count hidden></span></button>`;
  document.body.appendChild(top);
  const inp = top.querySelector("input");
  top.addEventListener("submit", (e) => {
    e.preventDefault();
    const q = inp.value.trim(); if (!q) return;
    const real = $("#inpDataSearch"); if (!real) return;
    real.value = q; real.dispatchEvent(new Event("input", { bubbles: true }));
    click("#btnDataSearch"); inp.blur();
  });
  top.querySelector(".v2m-bell").addEventListener("click", () => window.VVAvisos?.open?.());

  // ---- Herramientas: panel con botones grandes ----
  const TOOLS = [
    ["🏠", "Mi panel", () => window.VVCaptacion?.openPanel?.()],
    ["🎯", "Prospección", () => click("#btnProspect")],
    ["🆕", "Anuncios nuevos", () => window.VVNovedades?.open?.() ?? click("#btnNovedadesMobile")],
    ["🌡", "Termómetro", () => click("#btnTermometroMobile")],
    ["📊", "Informe de zona", () => click("#btnZoneReportMobile")],
    ["🧊", "Vista 3D", () => click("#btnOpen3dMobile")],
    ["💶", "Valoración", () => click("#btnDataMobileValor")],
    ["⚖️", "Comparador", () => click("#btnOpenCompareMobile")],
    ["📏", "Medir", () => click("#btnToggleRulerMobile")],
    ["🧭", "Ruta de A a B", () => click("#btnRouteMobile")],
    ["⏳", "Fotos antiguas", () => click("#btnOrtoDesktop")],
    ["🧮", "Calculadoras", () => click("#btnProCalc") || window.VVPro?.openCalculators?.()],
  ];
  const sheet = document.createElement("div");
  sheet.className = "v2m-sheet"; sheet.hidden = true; sheet.setAttribute("role", "dialog"); sheet.setAttribute("aria-label", "Herramientas");
  sheet.innerHTML = `<div class="v2m-sheet-h"><strong>Herramientas</strong><button type="button" data-close aria-label="Cerrar">✕</button></div>
    <div class="v2m-grid">${TOOLS.map(([e, l], i) => `<button type="button" data-t="${i}"><span class="e">${e}</span><span>${esc(l)}</span></button>`).join("")}</div>`;
  const veil = document.createElement("div"); veil.className = "v2m-veil"; veil.hidden = true;
  document.body.append(veil, sheet);
  const closeSheet = () => { sheet.hidden = true; veil.hidden = true; };
  const openSheet = () => { sheet.hidden = false; veil.hidden = false; try { window.VVIcons?.apply?.(sheet); } catch (_) {} sheet.querySelector("[data-t]")?.focus(); };
  sheet.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) { closeSheet(); return; }
    const b = e.target.closest("[data-t]"); if (!b) return;
    closeSheet(); TOOLS[+b.dataset.t][2]();
  });
  veil.addEventListener("click", closeSheet);
  document.addEventListener("keydown", (e) => { if (e.key === "Escape" && !sheet.hidden) closeSheet(); });

  // ---- Botones fijos delante de las capas rápidas ----
  function addLead() {
    const chips = $(".v2-chips"); if (!chips) return false;
    if (!chips.querySelector(".v2m-lead")) {
      const lead = document.createElement("span"); lead.className = "v2m-lead";
      lead.innerHTML = `<button type="button" data-m="tools" class="lead">${ico(IC.grid)}Herramientas</button>
        <button type="button" data-m="layers" class="lead">${ico(IC.layers)}Capas</button>
        <button type="button" data-m="ficha" class="lead" hidden>${ico(IC.doc)}Ver ficha</button>`;
      chips.prepend(lead);
      lead.addEventListener("click", (e) => {
        const b = e.target.closest("[data-m]"); if (!b) return;
        e.stopPropagation();
        if (b.dataset.m === "tools") openSheet();
        if (b.dataset.m === "layers") click("#btnLayersPanel");
        if (b.dataset.m === "ficha") click("#btnShowPopupMobile");
      });
    }
    return true;
  }
  // Las capas rápidas se vuelven a pintar al personalizarlas: se vuelven a poner los botones fijos
  new MutationObserver(() => { const c = $(".v2-chips"); if (c && !c.querySelector(".v2m-lead")) addLead(); }).observe(document.body, { childList: true, subtree: false });
  const waitChips = setInterval(() => { if (addLead()) { clearInterval(waitChips); new MutationObserver(() => { const c = $(".v2-chips"); if (c && !c.querySelector(".v2m-lead")) addLead(); }).observe($(".v2-chips"), { childList: true }); } }, 400);
  // «Ver ficha» cuando hay una ficha cerrada que se puede volver a abrir
  setInterval(() => {
    const b = $('.v2m-lead [data-m="ficha"]'), box = $("#leftPublicBox");
    if (b && box) b.hidden = !(box.classList.contains("hidden-popup") && window.VV?.state?.catastro);
  }, 800);

  // ---- Ficha: panel inferior arrastrable (resumen, media pantalla, completa) ----
  const box = $("#leftPublicBox");
  if (box) {
    const grab = document.createElement("div");
    grab.className = "v2m-grab"; grab.setAttribute("role", "button"); grab.tabIndex = 0;
    grab.setAttribute("aria-label", "Cambiar el tamaño de la ficha");
    grab.innerHTML = "<span></span>";
    box.prepend(grab);
    const STATES = ["peek", "half", "full"];
    let st = "half";
    const setState = (s) => {
      st = s; box.style.height = "";
      document.body.classList.toggle("v2m-peek", s === "peek");
      document.body.classList.toggle("v2m-full", s === "full");
      grab.setAttribute("aria-label", s === "full" ? "Reducir la ficha" : "Ampliar la ficha");
    };
    let y0 = null, h0 = 0, moved = false;
    const startDrag = (e) => {
      if (!mq.matches) return;
      y0 = e.clientY; h0 = box.getBoundingClientRect().height; moved = false;
      box.classList.add("v2m-drag");
      // Mientras se arrastra manda la altura del dedo, no la del estado
      box.style.height = h0 + "px";
      document.body.classList.remove("v2m-peek", "v2m-full");
      e.target.setPointerCapture?.(e.pointerId);
    };
    const onMove = (e) => {
      if (y0 == null) return;
      const dy = y0 - e.clientY;
      if (Math.abs(dy) > 6) moved = true;
      if (moved) box.style.height = Math.max(120, Math.min(innerHeight - 90, h0 + dy)) + "px";
    };
    const endDrag = () => {
      if (y0 == null) return;
      box.classList.remove("v2m-drag");
      const h = box.getBoundingClientRect().height, H = innerHeight;
      y0 = null;
      if (!moved) { setState(STATES[(STATES.indexOf(st) + 1) % 3]); return; }
      setState(h < H * 0.34 ? "peek" : h > H * 0.68 ? "full" : "half");
    };
    grab.addEventListener("pointerdown", startDrag);
    grab.addEventListener("pointermove", onMove);
    grab.addEventListener("pointerup", endDrag);
    grab.addEventListener("pointercancel", endDrag);
    grab.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setState(STATES[(STATES.indexOf(st) + 1) % 3]); }
      if (e.key === "ArrowUp") setState(st === "peek" ? "half" : "full");
      if (e.key === "ArrowDown") setState(st === "full" ? "half" : "peek");
    });
    // Al abrir otra parcela, la ficha vuelve a media pantalla (si estaba en resumen)
    let lastRc = "";
    setInterval(() => { const rc = ($("#pubRc")?.textContent || "").trim(); if (rc && rc !== lastRc) { lastRc = rc; if (st === "peek") setState("half"); } }, 700);
    // En pantalla completa del botón de la ficha manda ese modo
    mq.addEventListener?.("change", () => setState("half"));
  }
})();
