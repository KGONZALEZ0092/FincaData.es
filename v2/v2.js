// FincaData v2 (en prueba en /v2): menú lateral, ficha con resumen y pestañas, capas rápidas.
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
  flag.innerHTML = `Interfaz en prueba <a href="./">Volver a la actual</a><button type="button" aria-label="Ocultar este aviso">✕</button>`;
  flag.querySelector("button").onclick = () => { flag.remove(); sessionStorage.setItem("fincadata_v2_flag_off", "1"); };
  if (!sessionStorage.getItem("fincadata_v2_flag_off")) document.body.appendChild(flag);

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

  // ---- Capas rápidas ----
  const QUICK = [["precio", "Precio €/m²"], ["antiguedad", "Antigüedad"], ["inund_t100", "Inundable"], ["cacheadas", "Descargadas"]];
  const chips = document.createElement("div");
  chips.className = "v2-chips"; chips.setAttribute("role", "group"); chips.setAttribute("aria-label", "Capas rápidas");
  chips.innerHTML = QUICK.map(([k, l]) => `<button type="button" data-k="${k}" aria-pressed="false">${esc(l)}</button>`).join("") + `<button type="button" class="more">+ Más capas</button>`;
  document.body.appendChild(chips);
  function syncChips() {
    $$("[data-k]", chips).forEach((b) => {
      const cb = document.querySelector(`[data-thematic="${b.dataset.k}"]`);
      b.hidden = !cb;
      const on = !!cb?.checked; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
  }
  chips.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    if (b.classList.contains("more")) { click("#btnLayersPanel"); return; }
    const cb = document.querySelector(`[data-thematic="${b.dataset.k}"]`); if (!cb) return;
    cb.checked = !cb.checked; cb.dispatchEvent(new Event("change", { bubbles: true }));
    setTimeout(syncChips, 50);
  });
  document.addEventListener("change", (e) => { if (e.target?.matches?.("[data-thematic]")) syncChips(); });
  setTimeout(syncChips, 800);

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

  // Al abrir otra parcela se vuelve al Resumen
  let lastRc = "";
  setInterval(() => { const rc = txt("#pubRc"); if (rc && rc !== lastRc) { lastRc = rc; if (tabsEl) select("resumen"); } }, 700);
})();
