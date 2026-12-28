/* FincaData · Fichas guardadas
   Copia de la ficha de cada inmueble que el agente guarda (Seguimiento o Cartera), en este dispositivo.
   Se puede revisar en cualquier momento, aunque el Catastro no responda o no haya conexión, y se
   actualiza sola cada vez que se vuelve a abrir la ficha de ese inmueble. */
(function () {
  "use strict";
  const DB = "fincadata-fichas", STORE = "fichas";
  const V = () => window.VV || {};
  const rc14 = (rc) => String(rc || "").replace(/\s+/g, "").slice(0, 14).toUpperCase();
  let dbp = null;
  const savedRcs = new Set();

  function db() {
    if (dbp) return dbp;
    dbp = new Promise((res, rej) => {
      if (!("indexedDB" in window)) return rej(new Error("sin IndexedDB"));
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: "rc" });
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    return dbp;
  }
  async function tx(mode, fn) {
    const d = await db();
    return new Promise((res, rej) => {
      const t = d.transaction(STORE, mode), s = t.objectStore(STORE);
      const req = fn(s);
      t.oncomplete = () => res(req?.result);
      t.onerror = () => rej(t.error);
    });
  }
  const get = (rc) => tx("readonly", (s) => s.get(rc14(rc))).catch(() => null);
  const all = () => tx("readonly", (s) => s.getAll()).catch(() => []);
  const del = (rc) => tx("readwrite", (s) => s.delete(rc14(rc))).catch(() => null);

  // Inmuebles guardados: los de Seguimiento y los de la Cartera
  async function refreshSaved() {
    savedRcs.clear();
    (window.VVWatch?.list?.() || []).forEach((w) => w.rc && savedRcs.add(rc14(w.rc)));
    try {
      const props = await window.VVPro?._internals?.Store?.list?.("crm_properties");
      (props || []).forEach((p) => p.rc && savedRcs.add(rc14(p.rc)));
    } catch (_) {}
    (await all()).forEach((f) => f.pinned && savedRcs.add(f.rc));
  }

  // Copia de la ficha abierta, sin botones ni campos (solo lectura)
  function captureHtml() {
    const src = document.getElementById("popupBodyContent");
    if (!src) return "";
    const c = src.cloneNode(true);
    c.querySelectorAll("button, input, select, textarea, script, iframe, .leaflet-container, [data-no-snapshot]").forEach((el) => el.remove());
    c.querySelectorAll("details").forEach((d) => d.setAttribute("open", ""));
    c.querySelectorAll("[id]").forEach((el) => el.removeAttribute("id"));
    return c.innerHTML;
  }
  async function saveCurrent({ pinned = false } = {}) {
    const st = V().state || {};
    const rc = rc14(st.rc || st.catastro?.rc);
    if (!rc || !st.catastro) return false;
    const html = captureHtml();
    if (html.length < 500) return false;
    const prev = await get(rc);
    const title = st.direccion || st.catastro?.direccion || document.getElementById("pubDireccion")?.textContent?.trim() || rc;
    await tx("readwrite", (s) => s.put({ rc, html, at: Date.now(), title, lat: +st.lat, lng: +st.lng, pinned: pinned || !!prev?.pinned })).catch(() => null);
    savedRcs.add(rc);
    return true;
  }

  // Al abrir la ficha de un inmueble guardado se actualiza su copia cuando ha terminado de cargar
  let timer = null;
  function watchFicha() {
    const box = document.getElementById("popupBodyContent");
    if (!box) return;
    new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        const st = V().state || {};
        const rc = rc14(st.rc || st.catastro?.rc);
        if (rc && savedRcs.has(rc) && st.catastro) saveCurrent();
      }, 6000);
    }).observe(box, { childList: true, subtree: true, characterData: true });
  }

  /** Guarda la ficha abierta en cuanto termine de cargar (al seguir o añadir a la cartera). */
  function saveSoon(rc) {
    if (rc) savedRcs.add(rc14(rc));
    clearTimeout(timer);
    timer = setTimeout(() => saveCurrent(), 6000);
  }

  async function open(rc) {
    const f = await get(rc);
    const VV = V(), ui = window.VVPro?._ui;
    if (!f) { VV.showToast?.("Todavía no hay una copia guardada de esta ficha: ábrela una vez con conexión"); return false; }
    if (!ui) return false;
    const esc = VV.esc || ((x) => x);
    const when = new Date(f.at).toLocaleString("es-ES", { dateStyle: "medium", timeStyle: "short" });
    const box = ui.openModal(`${ui.head(esc(f.title), `Ficha guardada el ${esc(when)}`)}
      <div class="pro-body fg-body">
        <div class="fg-note">Copia guardada en este dispositivo: se puede consultar sin conexión o si el Catastro no responde. Para ver los datos actuales, abre la ficha en el mapa.</div>
        <div class="fg-actions"><button type="button" class="pro-btn primary sm" data-fg-live>📍 Abrir en el mapa</button></div>
        <div class="fg-ficha">${f.html}</div>
      </div>`);
    box.querySelector("[data-fg-live]")?.addEventListener("click", () => {
      ui.closeModal();
      if (VV.state?.mode !== "data") VV.setAppMode?.("data", { noInspect: true });
      setTimeout(() => { VV.inspectPointData?.(f.lat, f.lng, f.rc); VV.setDataPopupVisible?.(true); }, 150);
    });
    window.VVIcons?.apply?.(box);
    return true;
  }

  /** Abre la ficha en vivo; sin conexión, o si no llega a cargar, enseña la copia guardada. */
  async function openSmart(lat, lng, rc) {
    const VV = V();
    if (!navigator.onLine && (await get(rc))) return open(rc);
    if (VV.state?.mode !== "data") VV.setAppMode?.("data", { noInspect: true });
    setTimeout(() => { VV.inspectPointData?.(+lat, +lng, rc14(rc)); VV.setDataPopupVisible?.(true); }, 150);
    const t0 = Date.now();
    while (Date.now() - t0 < 15000) {
      await new Promise((r) => setTimeout(r, 500));
      const st = VV.state || {};
      if (st.catastro && rc14(st.rc) === rc14(rc)) return true;
    }
    if (await get(rc)) { VV.showToast?.("El Catastro no responde: se muestra la ficha guardada"); return open(rc); }
    return false;
  }

  function css() {
    const s = document.createElement("style");
    s.textContent = `
      .fg-body { display: flex; flex-direction: column; gap: 10px; }
      .fg-note { font-size: .8rem; color: var(--tx-2, #64748b); background: var(--bg-2, rgba(148,163,184,.12)); border-radius: 10px; padding: 8px 10px; }
      .fg-actions { display: flex; gap: 8px; flex-wrap: wrap; }
      .fg-ficha { display: flex; flex-direction: column; gap: 7px; }
      .fg-ficha a { pointer-events: auto; }
      .fg-ficha .skeleton, .fg-ficha .loading { display: none; }`;
    document.head.appendChild(s);
  }

  function start() {
    css();
    watchFicha();
    refreshSaved();
    // La lista de guardados cambia al seguir parcelas o tocar la cartera
    document.addEventListener("click", () => setTimeout(refreshSaved, 1500), true);
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();

  window.VVFichas = { get, all, del, open, openSmart, saveCurrent, saveSoon, refreshSaved, has: (rc) => savedRcs.has(rc14(rc)) };
})();
