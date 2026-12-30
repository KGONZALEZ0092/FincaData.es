/* FincaData · Seguimiento de parcelas
   El usuario guarda parcelas y la web compara periódicamente lo que dicen los registros públicos:
   - Catastro: número de inmuebles, superficie construida, usos y años (altas, segregaciones, ampliaciones)
   - Certificados energéticos de Cataluña (ICAEN): certificados nuevos y su letra
   La lista y el historial de cambios se guardan en este dispositivo. */
(function () {
  "use strict";
  const KEY = "fincadata_watch_v1";
  const LAST = "fincadata_watch_checked";
  const DAY = 86400000;
  const CEE_API = "https://analisi.transparenciacatalunya.cat/resource/j6ii-t3w2.json";
  const V = () => window.VV || {};
  const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; } };
  const save = (l) => { try { localStorage.setItem(KEY, JSON.stringify(l)); } catch {} };
  const rc14 = (rc) => String(rc || "").slice(0, 14).toUpperCase();
  const find = (rc) => load().find((w) => w.rc === rc14(rc));
  let panel = null, checking = false;

  async function snapshot(w) {
    const VV = V();
    const snap = { at: Date.now() };
    try {
      const sum = VV.catSummarize(w.rc, await VV.catDnprc(w.rc));
      snap.units = sum.units.length;
      snap.sfc = Math.round(sum.units.reduce((a, u) => a + (u.sfc || 0), 0));
      snap.uses = [...new Set(sum.units.map((u) => u.uso).filter(Boolean))].sort().join(", ");
      snap.years = [...new Set(sum.units.map((u) => u.ant).filter(Boolean))].sort().join(", ");
      snap.dir = sum.direccion || "";
    } catch (e) { snap.catErr = e.notFound ? "notfound" : "down"; }
    if (VV.inCatalonia?.(w.lat, w.lng)) {
      try {
        const where = encodeURIComponent(`starts_with(referencia_cadastral,'${w.rc}')`);
        const rows = await VV.catFetch(`${CEE_API}?$select=referencia_cadastral,data_entrada,qualificaci_de_consum_d&$where=${where}&$order=data_entrada%20DESC&$limit=200`, { timeout: 15000, retries: 1 });
        snap.cee = rows.length;
        snap.ceeLast = rows[0]?.data_entrada ? rows[0].data_entrada.slice(0, 10) : "";
        snap.ceeLetter = rows[0]?.qualificaci_de_consum_d || "";
      } catch (_) { snap.ceeErr = 1; }
    }
    return snap;
  }

  function diff(a, b) {
    const VV = V(), int = VV.fmtInt || String;
    const out = [];
    if (!a || !b) return out;
    if (b.catErr === "notfound" && a.catErr !== "notfound") out.push("La referencia ya no existe en el Catastro (posible segregación, agrupación o cambio de referencia)");
    if (!b.catErr && !a.catErr) {
      if (b.units !== a.units) out.push(`Catastro: ${b.units > a.units ? "alta de" : "baja de"} ${int(Math.abs(b.units - a.units))} inmueble${Math.abs(b.units - a.units) === 1 ? "" : "s"} (${int(a.units)} → ${int(b.units)})`);
      if (Math.abs(b.sfc - a.sfc) >= 5) out.push(`Catastro: superficie construida ${int(a.sfc)} → ${int(b.sfc)} m²`);
      if (b.uses !== a.uses) out.push(`Catastro: usos «${a.uses || "—"}» → «${b.uses || "—"}»`);
      if (b.years !== a.years && b.units === a.units) out.push(`Catastro: año de construcción o reforma ${a.years || "—"} → ${b.years || "—"}`);
    }
    if (b.cee != null && a.cee != null && !b.ceeErr && !a.ceeErr && (b.cee > a.cee || b.ceeLast > a.ceeLast)) {
      out.push(`Certificado energético nuevo${b.ceeLetter ? ` (letra ${b.ceeLetter})` : ""} registrado el ${new Date(b.ceeLast).toLocaleDateString("es-ES")}`);
    }
    return out;
  }

  async function follow() {
    const VV = V(), st = VV.state || {};
    const rc = rc14(st.rc || st.catastro?.rc);
    if (!rc) { VV.showToast?.("Abre primero la ficha de una parcela"); return; }
    const list = load();
    if (list.some((w) => w.rc === rc)) { openPanel(); return; }
    const w = { rc, full: String(st.rc || rc), lat: +st.lat, lng: +st.lng, name: st.catastro?.direccion || document.getElementById("pubDireccion")?.textContent?.trim() || rc, added: Date.now(), changes: [], seen: true };
    list.unshift(w);
    save(list);
    syncButton();
    VV.showToast?.("Parcela añadida a Seguimiento. Te avisaremos si cambia en el Catastro o se registra un certificado energético. La ficha queda guardada en este dispositivo.");
    window.VVFichas?.saveSoon?.(rc);
    w.snap = await snapshot(w);
    const l2 = load(); const i = l2.findIndex((x) => x.rc === rc);
    if (i >= 0) { l2[i].snap = w.snap; save(l2); }
    if (panel?.isConnected) render();
  }
  function unfollow(rc) { save(load().filter((w) => w.rc !== rc)); window.VVFichas?.unwatch?.(rc); syncButton(); if (panel?.isConnected) render(); }

  async function checkAll({ manual = false } = {}) {
    if (checking) return;
    const list = load();
    if (!list.length) { if (manual) V().showToast?.("No sigues ninguna parcela todavía"); return; }
    checking = true;
    const status = panel?.querySelector("#wtStatus");
    let changed = 0, down = 0;
    for (let k = 0; k < list.length; k++) {
      if (status) status.textContent = `Comprobando ${k + 1} de ${list.length}…`;
      const w = list[k];
      const snap = await snapshot(w);
      if (snap.catErr === "down" && (snap.ceeErr || snap.cee == null)) { down++; continue; }
      const d = diff(w.snap, snap);
      if (d.length) { changed++; w.changes = [{ at: Date.now(), items: d }, ...(w.changes || [])].slice(0, 20); w.seen = false; }
      // Si un servicio no respondió, se conserva su dato anterior para la siguiente comparación
      if (snap.catErr === "down" && w.snap) Object.assign(snap, { units: w.snap.units, sfc: w.snap.sfc, uses: w.snap.uses, years: w.snap.years, catErr: w.snap.catErr });
      if (snap.ceeErr && w.snap) Object.assign(snap, { cee: w.snap.cee, ceeLast: w.snap.ceeLast, ceeLetter: w.snap.ceeLetter, ceeErr: w.snap.ceeErr });
      w.snap = snap;
    }
    save(list);
    try { localStorage.setItem(LAST, String(Date.now())); } catch {}
    checking = false;
    syncButton();
    const msg = changed
      ? `${changed} parcela${changed === 1 ? "" : "s"} seguida${changed === 1 ? " ha" : "s han"} cambiado`
      : down ? `No se ha podido comprobar ${down} parcela${down === 1 ? "" : "s"}: el Catastro no responde. Se reintentará más tarde.` : "Sin cambios en las parcelas que sigues";
    if (status) status.textContent = `${msg} · última comprobación: ahora`;
    if (changed && !panel?.isConnected) notify(msg);
    else if (manual && !panel?.isConnected) V().showToast?.(msg);
    if (panel?.isConnected) render();
  }

  function notify(msg) {
    const VV = V();
    VV.showToast?.(`👁 ${msg}. Abre Seguimiento para verlo.`);
    try { if ("Notification" in window && Notification.permission === "granted") new Notification("FincaData · Seguimiento", { body: msg, icon: "./icons/icon-192.png" }); } catch {}
  }

  function syncButton() {
    const VV = V(), st = VV.state || {};
    const on = !!find(st.rc || st.catastro?.rc);
    document.querySelectorAll("[data-watch-btn]").forEach((b) => {
      b.classList.toggle("on", on);
      b.textContent = on ? "👁 Siguiendo" : "👁 Seguir";
      b.title = on ? "Ver las parcelas que sigues" : "Seguir esta parcela: aviso si cambia en el Catastro o se registra un certificado energético";
      window.VVIcons?.apply?.(b);
    });
    const unseen = load().filter((w) => !w.seen).length;
    document.querySelectorAll("[data-watch-count]").forEach((c) => { c.hidden = !unseen; c.textContent = unseen; });
  }

  function render() {
    const VV = V(), esc = VV.esc, int = VV.fmtInt;
    const list = load();
    const last = +localStorage.getItem(LAST) || 0;
    const fmtD = (t) => new Date(t).toLocaleDateString("es-ES");
    panel.querySelector(".wt-body").innerHTML = `
      <div class="wt-top"><button type="button" class="pro-btn primary sm" id="wtCheck">🔄 Comprobar ahora</button>
        ${"Notification" in window && Notification.permission === "default" ? `<button type="button" class="pro-btn ghost sm" id="wtNotif">🔔 Activar avisos</button>` : ""}
        <button type="button" class="pro-btn ghost sm" id="wtCsv" ${list.length ? "" : "disabled"}>⬇ Excel</button></div>
      <div class="pro-muted" id="wtStatus">${last ? `Última comprobación: ${fmtD(last)}. Se comprueba sola una vez al día al abrir la web.` : "Se comprueba sola una vez al día al abrir la web."}</div>
      ${list.length ? list.map((w) => `<div class="wt-item${w.seen ? "" : " new"}" data-rc="${esc(w.rc)}">
          <div class="wt-h"><b>${esc(w.name)}</b><span class="wt-rc">${esc(w.rc)}</span></div>
          <div class="wt-snap">${w.snap && !w.snap.catErr ? `${int(w.snap.units)} inmueble${w.snap.units === 1 ? "" : "s"} · ${int(w.snap.sfc)} m² construidos${w.snap.years ? ` · ${esc(w.snap.years)}` : ""}` : w.snap?.catErr === "notfound" ? "No encontrada en el Catastro" : "Pendiente de comprobar"}${w.snap?.cee != null ? ` · ${int(w.snap.cee)} certificado${w.snap.cee === 1 ? "" : "s"} energético${w.snap.cee === 1 ? "" : "s"}` : ""} · desde ${fmtD(w.added)}</div>
          ${(w.changes || []).slice(0, 3).map((c) => `<div class="wt-ch"><span>${fmtD(c.at)}</span> ${c.items.map((i) => esc(i)).join(" · ")}</div>`).join("")}
          <div class="wt-act"><button type="button" class="pro-btn sm ghost" data-wt-open>Abrir ficha</button><button type="button" class="pro-btn sm ghost" data-wt-saved title="Copia guardada de la ficha, también sin conexión y en tus otros dispositivos">💾 Ficha guardada</button><button type="button" class="pro-btn sm ghost" data-wt-del>Dejar de seguir</button></div>
        </div>`).join("") : `<div class="pro-muted">Todavía no sigues ninguna parcela. Abre la ficha de una y pulsa «👁 Seguir».</div>`}
      <div class="pro-muted">Se vigilan el Catastro (altas, bajas, superficie, usos y años) y, en Cataluña, el registro de certificados energéticos. La lista se guarda en este dispositivo.</div>`;
    panel.querySelector("#wtCheck").addEventListener("click", () => checkAll({ manual: true }));
    panel.querySelector("#wtNotif")?.addEventListener("click", async () => { try { await Notification.requestPermission(); } catch {} render(); });
    panel.querySelector("#wtCsv")?.addEventListener("click", exportCsv);
    panel.querySelectorAll(".wt-item").forEach((el) => {
      const w = list.find((x) => x.rc === el.dataset.rc);
      el.querySelector("[data-wt-open]").addEventListener("click", () => {
        closePanel();
        if (VV.state.mode !== "data") VV.setAppMode("data");
        if (window.VVFichas) { window.VVFichas.openSmart(w.lat, w.lng, w.rc); return; }
        setTimeout(() => { VV.inspectPointData(w.lat, w.lng, w.rc); VV.setDataPopupVisible?.(true); }, 150);
      });
      el.querySelector("[data-wt-saved]")?.addEventListener("click", () => { closePanel(); window.VVFichas?.open(w.rc); });
      el.querySelector("[data-wt-del]").addEventListener("click", () => unfollow(w.rc));
    });
    // Al abrir la lista los cambios quedan vistos
    if (list.some((w) => !w.seen)) { list.forEach((w) => { w.seen = true; }); save(list); setTimeout(syncButton, 0); }
    window.VVIcons?.apply?.(panel);
  }

  function exportCsv() {
    const rows = [["referencia_catastral", "direccion", "lat", "lng", "inmuebles", "m2_construidos", "usos", "años", "certificados_energeticos", "ultimo_certificado", "ultimo_cambio", "cambios"]];
    load().forEach((w) => rows.push([w.rc, w.name, w.lat.toFixed(6), w.lng.toFixed(6), w.snap?.units ?? "", w.snap?.sfc ?? "", w.snap?.uses ?? "", w.snap?.years ?? "", w.snap?.cee ?? "", w.snap?.ceeLast ?? "",
      w.changes?.[0] ? new Date(w.changes[0].at).toISOString().slice(0, 10) : "", (w.changes || []).map((c) => c.items.join(" | ")).join(" || ")]));
    const csv = "\ufeff" + rows.map((r) => r.map((v) => `"${String(v).replace(/"/g, '""')}"`).join(";")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    a.download = `seguimiento-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
  }

  function openPanel() {
    const ui = window.VVPro?._ui;
    if (!ui) return;
    const box = ui.openModal(`${ui.head("👁 Seguimiento", "Parcelas que sigues")}<div class="pro-body wt-body"></div>`, { onClose: () => { panel = null; } });
    panel = box;
    render();
  }
  function closePanel() { window.VVPro?._ui?.closeModal(); panel = null; }

  // Botón «Seguir» junto a Pasaporte en la ficha
  function mountButton() {
    const pass = document.getElementById("btnPassport");
    if (!pass || document.getElementById("btnWatch")) return;
    const b = document.createElement("button");
    b.type = "button"; b.id = "btnWatch"; b.className = "btn-copy-rc"; b.dataset.watchBtn = "1";
    b.addEventListener("click", () => (find(V().state?.rc || V().state?.catastro?.rc) ? openPanel() : follow()));
    pass.after(b); // queda junto a Pasaporte, antes de Informe PDF y Nota simple
    // Acceso a la lista desde la barra de herramientas de Data (escritorio)
    const tb = document.getElementById("btnOrtoDesktop");
    if (tb && !document.getElementById("btnWatchList")) {
      const t = document.createElement("button");
      t.type = "button"; t.id = "btnWatchList"; t.className = "btn-mini-pill";
      t.innerHTML = `👁 Seguimiento <span class="cmp-count" data-watch-count hidden>0</span>`;
      t.addEventListener("click", openPanel);
      tb.after(t);
    }
    syncButton();
  }

  const css = document.createElement("style");
  css.textContent = `
    .wt-box { max-width: 620px; width: calc(100% - 24px); max-height: 86vh; overflow: auto; }
    .wt-body { display: grid; gap: 10px; padding: 4px 2px 6px; font-size: .84rem; }
    .wt-top { display: flex; gap: 6px; flex-wrap: wrap; }
    .wt-item { border: 1px solid var(--accent-border, #334155); border-radius: 12px; padding: 10px 12px; display: grid; gap: 4px; }
    .wt-item.new { border-color: var(--accent, #a855f7); box-shadow: 0 0 0 1px var(--accent, #a855f7) inset; }
    .wt-h { display: flex; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
    .wt-rc { font-family: ui-monospace, monospace; font-size: .76rem; color: var(--accent-light, #c4b5fd); }
    .wt-snap, .wt-ch span { color: var(--tx-2, #94a3b8); font-size: .78rem; }
    .wt-ch { font-size: .8rem; padding: 4px 8px; border-radius: 8px; background: rgba(168,85,247,.10); }
    .wt-act { display: flex; gap: 6px; flex-wrap: wrap; }
    #btnWatch.on { border-color: var(--accent, #a855f7); color: var(--accent-light, #c4b5fd); }`;
  document.head.appendChild(css);

  function start() {
    mountButton();
    // La ficha cambia de parcela: se actualiza el estado del botón
    const ref = document.getElementById("pubRc") || document.getElementById("leftPublicBox");
    if (ref) new MutationObserver(() => syncButton()).observe(ref, { childList: true, characterData: true, subtree: true });
    // Comprobación automática una vez al día
    const last = +localStorage.getItem(LAST) || 0;
    if (load().length && Date.now() - last > DAY) setTimeout(() => checkAll(), 8000);
  }
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
  window.VVWatch = { follow, unfollow, openPanel, checkAll, list: load, _diff: diff };
})();
