// FincaData · Informe de una zona dibujada en el mapa
// El agente dibuja un contorno y obtiene precios oficiales, anuncios de FincaData,
// edificios del Catastro (antigüedad, usos, ITE, estado) y oportunidades de captación,
// con un PDF con su marca listo para enviar a un propietario.
(function () {
  "use strict";
  const start = () => {
    const VV = window.VV;
    if (!VV) return;
    const { map, esc, fmtInt, showToast } = VV;
    const $ = (s, r = document) => r.querySelector(s);
    const fmtEur = (n) => (n == null ? "—" : `${fmtInt(Math.round(n))} €`);
    const fmtDec = (n, d = 1) => (n == null ? "—" : Number(n).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d }));
    const median = (a) => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); if (!v.length) return null; const m = Math.floor(v.length / 2); return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
    const USES = { "1_residential": "Residencial", "2_agriculture": "Agrario", "3_industrial": "Industrial", "4_1_office": "Oficinas", "4_2_retail": "Comercial", "4_3_publicServices": "Servicios públicos" };
    const R = 6371000, rad = Math.PI / 180;
    const distM = (a, b) => { const dLat = (b[0] - a[0]) * rad, dLng = (b[1] - a[1]) * rad; const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLng / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(s)); };
    function pointIn(pt, poly) {
      let inside = false;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const [yi, xi] = poly[i], [yj, xj] = poly[j];
        if ((yi > pt[0]) !== (yj > pt[0]) && pt[1] < ((xj - xi) * (pt[0] - yi)) / (yj - yi) + xi) inside = !inside;
      }
      return inside;
    }
    function areaM2(poly) {
      const lat0 = poly.reduce((a, p) => a + p[0], 0) / poly.length;
      const kx = 111320 * Math.cos(lat0 * rad), ky = 110540;
      let s = 0;
      for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) s += (poly[j][1] * kx) * (poly[i][0] * ky) - (poly[i][1] * kx) * (poly[j][0] * ky);
      return Math.abs(s / 2);
    }
    const centroid = (poly) => [poly.reduce((a, p) => a + p[0], 0) / poly.length, poly.reduce((a, p) => a + p[1], 0) / poly.length];

    let zoneLayer = null;
    let last = null;

    // ---------- Dibujo ----------
    function simplify(pts) {
      const out = [pts[0]];
      for (let i = 1; i < pts.length - 1; i++) { const l = out[out.length - 1]; if (Math.hypot(pts[i].x - l.x, pts[i].y - l.y) >= 8) out.push(pts[i]); }
      out.push(pts[pts.length - 1]);
      return out;
    }
    function startDraw() {
      const ui = window.VVPro?._ui;
      if (ui?.requirePro && !ui.requirePro("Informe de zona")) return;
      if (document.body.classList.contains("mode-data") === false) VV.setAppMode("data");
      VV.setDataPopupVisible?.(false);
      const cont = map.getContainer();
      const r = cont.getBoundingClientRect();
      const ov = document.createElement("div");
      ov.className = "draw-overlay zr-draw";
      Object.assign(ov.style, { left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
      ov.innerHTML = `<div class="draw-hint">✏️ Dibuja con el dedo o el ratón el contorno de la zona del informe (máx. ≈ 6 km² para incluir los edificios del Catastro) <span class="zr-size" style="font-weight:800"></span> <button type="button">Cancelar</button></div><svg><polyline /></svg>`;
      document.body.appendChild(ov);
      const line = $("polyline", ov);
      let pts = [], down = false;
      const onKey = (e) => { if (e.key === "Escape") finish(true); };
      const finish = (cancel) => {
        ov.remove();
        document.removeEventListener("keydown", onKey);
        if (cancel) return;
        const simple = simplify(pts).slice(0, 200);
        if (simple.length < 3) { showToast("Dibuja una zona algo más grande"); return; }
        const poly = simple.map((p) => { const x = map.containerPointToLatLng([p.x, p.y]); return [x.lat, x.lng]; });
        if (areaM2(poly) < 2000) { showToast("Dibuja una zona algo más grande"); return; }
        const km2 = bboxKm2Of(poly);
        if (km2 > 6 && confirm(`La zona mide unos ${fmtDec(km2)} km² y el máximo para consultar los edificios del Catastro es de unos 6 km².\n\nAceptar: dibujar una zona más pequeña.\nCancelar: hacer el informe sin los edificios (solo precios y anuncios).`)) { setTimeout(startDraw, 50); return; }
        runReport(poly);
      };
      document.addEventListener("keydown", onKey);
      $(".draw-hint button", ov).addEventListener("click", (e) => { e.stopPropagation(); finish(true); });
      const pos = (e) => { const b = ov.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
      ov.addEventListener("pointerdown", (e) => {
        if (e.target.closest(".draw-hint")) return;
        e.preventDefault(); ov.setPointerCapture(e.pointerId); down = true; pts = [pos(e)];
      });
      ov.addEventListener("pointermove", (e) => {
        if (!down) return;
        const p = pos(e), l = pts[pts.length - 1];
        if (Math.hypot(p.x - l.x, p.y - l.y) < 4) return;
        pts.push(p);
        line.setAttribute("points", pts.map((q) => `${q.x},${q.y}`).join(" "));
        // Tamaño en directo: en rojo si supera el máximo
        if (pts.length % 4 === 0) {
          const km2 = bboxKm2Of(pts.map((q) => { const x = map.containerPointToLatLng([q.x, q.y]); return [x.lat, x.lng]; }));
          const sz = $(".zr-size", ov); const big = km2 > 6;
          if (sz) { sz.textContent = `· ${fmtDec(km2)} km²${big ? " — demasiado grande" : ""}`; sz.style.color = big ? "#f87171" : ""; }
          line.style.stroke = big ? "#f87171" : "";
        }
      });
      const up = () => { if (!down) return; down = false; finish(false); };
      ov.addEventListener("pointerup", up);
      ov.addEventListener("pointercancel", up);
    }

    function bboxKm2Of(poly) {
      const lats = poly.map((p) => p[0]), lngs = poly.map((p) => p[1]);
      const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lngs), e = Math.max(...lngs);
      return (distM([s, w], [n, w]) / 1000) * (distM([s, w], [s, e]) / 1000);
    }
    function clearZone() { if (zoneLayer) { map.removeLayer(zoneLayer); zoneLayer = null; } }
    function showZone(poly) {
      if (zoneLayer) map.removeLayer(zoneLayer);
      zoneLayer = L.polygon(poly, { color: "#a855f7", weight: 3, fillColor: "#a855f7", fillOpacity: 0.08, dashArray: "6 5" }).addTo(map);
    }

    // ---------- Datos ----------
    async function zonePrice(lat, lng) {
      const out = {};
      try {
        const d = await VV.fetchJsonCached(`${VV.DATA_BASE}precios_mapa.json`, 30000);
        const m = (d.features || []).find((f) => VV.pointInGeometry(f.geometry, lng, lat));
        if (m?.properties?.v) out.sale = { v: m.properties.v, name: m.properties.n, kind: m.properties.k };
      } catch (_) {}
      try {
        const sec = await VV.rentSectionAt(lat, lng);
        const v = sec?.vc ?? sec?.vu;
        if (v) out.rent = { v, y: sec.y };
      } catch (_) {}
      try { out.zone = await VV.zoneCodes(lat, lng, { ignoreCatastro: true }); } catch (_) {}
      return out;
    }
    async function zoneBuildings(poly, onStep) {
      const tile = window.VVPro?._internals?.fetchBuildingsTile || window.VVBuildingsTile;
      if (!tile) return { error: "no disponible" };
      const lats = poly.map((p) => p[0]), lngs = poly.map((p) => p[1]);
      const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lngs), e = Math.max(...lngs);
      const bboxKm2 = (distM([s, w], [n, w]) / 1000) * (distM([s, w], [s, e]) / 1000);
      if (bboxKm2 > 6) return { tooBig: true, bboxKm2 };
      const per = Math.max(1, Math.ceil(Math.sqrt(bboxKm2 / 0.8)));
      const byRc = new Map();
      let failed = 0;
      for (let i = 0; i < per; i++) for (let j = 0; j < per; j++) {
        onStep?.(`Consultando los edificios del Catastro… ${i * per + j + 1}/${per * per}`, i * per + j, per * per);
        try {
          (await tile(s + (n - s) * i / per, w + (e - w) * j / per, s + (n - s) * (i + 1) / per, w + (e - w) * (j + 1) / per)).forEach((b) => byRc.set(b.rc, b));
        } catch (_) { failed++; }
      }
      if (failed === per * per) return { error: "El Catastro no responde ahora mismo" };
      const list = [...byRc.values()].filter((b) => b.c && pointIn(b.c, poly));
      return { list, partial: failed > 0 };
    }
    function analyseBuildings(list, zone) {
      const now = new Date().getFullYear();
      const resid = list.filter((b) => b.use === "1_residential");
      const byUse = {};
      list.forEach((b) => { const k = USES[b.use] || "Otros"; byUse[k] = (byUse[k] || 0) + 1; });
      const bands = [["Antes de 1960", (y) => y < 1960], ["1960–1979", (y) => y >= 1960 && y < 1980], ["1980–1999", (y) => y >= 1980 && y < 2000], ["2000–2009", (y) => y >= 2000 && y < 2010], ["Desde 2010", (y) => y >= 2010]];
      const years = resid.map((b) => b.year).filter(Boolean);
      const byAge = bands.map(([label, f]) => [label, years.filter(f).length]);
      const dwellings = resid.reduce((a, b) => a + (b.dwellings || 0), 0);
      const houses = resid.filter((b) => (b.dwellings ?? 0) === 1).length;
      const ite = [];
      if (VV.iteStatus && zone?.prov) {
        for (const b of resid) {
          if (!b.year || (b.dwellings ?? 0) < 2) continue;
          const st = VV.iteStatus({ prov: zone.prov, muni: zone.muni, year: b.year, units: b.dwellings || 0, resid: true });
          if (!st?.due) continue;
          let when = st.due; while (when < now) when += 10;
          if (when <= now + 1) ite.push({ ...b, iteYear: when });
        }
      }
      const bad = list.filter((b) => b.cond === "ruin" || b.cond === "declined");
      const bigOld = resid.filter((b) => (b.dwellings ?? 0) === 1 && (b.area || 0) >= 200 && b.year && b.year <= 1985);
      const oneOwner = resid.filter((b) => (b.dwellings ?? 0) >= 2 && b.units && b.units <= b.dwellings + 2 && b.year && b.year <= 1990);
      return { total: list.length, resid: resid.length, dwellings, houses, byUse, byAge, medianYear: median(years), ite, bad, bigOld, oneOwner };
    }
    function analyseListings(poly) {
      const all = (VV.getAllListings?.() || []).filter((it) => Number.isFinite(it.lat) && pointIn([it.lat, it.lng], poly));
      const pack = (op) => {
        const l = all.filter((it) => it.op === op && Number(it.price) > 0);
        const m2 = l.filter((it) => Number(it.area) > 0).map((it) => it.price / it.area);
        return { list: l, n: l.length, medM2: median(m2), medPrice: median(l.map((it) => +it.price)), min: l.length ? Math.min(...l.map((it) => +it.price)) : null, max: l.length ? Math.max(...l.map((it) => +it.price)) : null };
      };
      return { sale: pack("comprar"), rent: pack("alquilar"), demo: all.some((it) => it.demo) };
    }

    // ---------- Resultado ----------
    function openPanel(html) {
      const ui = window.VVPro?._ui;
      // Al cerrar la ventana (✕, fondo, Escape o cualquier botón) se quita también el contorno dibujado
      if (ui?.openModal) return ui.openModal(html, { wide: true, onClose: clearZone });
      showToast("No se puede abrir la ventana del informe");
      return null;
    }
    const headHtml = (t, s) => (window.VVPro?._ui?.head ? window.VVPro._ui.head(t, s) : `<h3>${esc(t)}</h3>`);
    const kpi = (label, value, sub = "") => `<div class="zr-k"><small>${esc(label)}</small><b>${value}</b>${sub ? `<em>${sub}</em>` : ""}</div>`;
    const bar = (rows) => {
      const max = Math.max(1, ...rows.map((r) => r[1]));
      return `<div class="zr-bars">${rows.map(([l, v]) => `<div class="zr-bar"><span>${esc(l)}</span><i style="width:${Math.round((v / max) * 100)}%"></i><b>${fmtInt(v)}</b></div>`).join("")}</div>`;
    };

    // El informe se prepara en segundo plano: una tarjeta abajo a la derecha muestra el progreso y avisa al terminar
    let job = 0;
    function jobCard() {
      let el = document.getElementById("zrJob");
      if (!el) {
        el = document.createElement("div");
        el.id = "zrJob";
        el.setAttribute("role", "status");
        el.setAttribute("aria-live", "polite");
        document.body.appendChild(el);
        const st = document.createElement("style");
        st.textContent = `
          #zrJob { position: fixed; right: 64px; bottom: 16px; z-index: 2600; width: min(340px, calc(100vw - 32px));
            background: var(--bg-card, #fff); color: var(--tx-1, #0f172a); border: 1px solid var(--accent, #7c3aed);
            border-radius: 14px; box-shadow: 0 10px 30px rgba(0,0,0,.25); padding: 12px 14px; font-size: .85rem; }
          #zrJob[hidden] { display: none; }
          #zrJob .zj-h { display: flex; align-items: center; gap: 8px; font-weight: 800; }
          #zrJob .zj-s { margin: 6px 0 8px; color: var(--tx-2, #64748b); font-size: .8rem; }
          #zrJob .zj-prog { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
          #zrJob .zj-bar { flex: 1; height: 8px; border-radius: 99px; background: rgba(148,163,184,.25); overflow: hidden; }
          #zrJob .zj-bar i { display: block; height: 100%; width: 0; background: var(--accent, #7c3aed); border-radius: 99px; transition: width .35s ease; }
          #zrJob .zj-pct { font-weight: 800; font-size: .8rem; min-width: 38px; text-align: right; font-variant-numeric: tabular-nums; }
          #zrJob.done .zj-prog.main { display: none; }
          #zrJob .zj-a { display: flex; gap: 8px; flex-wrap: wrap; }
          #zrJob .zj-spin { width: 14px; height: 14px; border-radius: 50%; border: 2px solid var(--accent, #7c3aed); border-top-color: transparent; animation: zjSpin .8s linear infinite; }
          #zrJob.done .zj-spin { display: none; }
          @keyframes zjSpin { to { transform: rotate(360deg); } }
          @media (max-width: 900px) { #zrJob { bottom: calc(96px + env(safe-area-inset-bottom, 0px)); right: 10px; left: 10px; width: auto; } }`;
        document.head.appendChild(st);
      }
      el.hidden = false;
      return el;
    }
    function hideJob() { const el = document.getElementById("zrJob"); if (el) el.hidden = true; }

    // Tras el informe, guarda en segundo plano los datos del Catastro de las parcelas de la zona
    // (de dos en dos, para no saturar el Catastro): luego cada ficha de la zona abre sin volver a consultar
    const PREFETCH_MAX = 150;
    let prefetchRun = 0;
    async function prefetchZone(rcs, onProgress) {
      const pf = window.VV?.prefetchParcel;
      if (!pf) return;
      const my = ++prefetchRun;
      const list = [...new Set(rcs.filter(Boolean).map((r) => String(r).slice(0, 14)))].slice(0, PREFETCH_MAX);
      let i = 0, ok = 0, done = 0;
      if (!list.length) return;
      const worker = async () => {
        while (i < list.length && my === prefetchRun) {
          const rc = list[i++];
          try { if (await pf(rc)) ok++; } catch (_) {}
          done++;
          if (my === prefetchRun) onProgress?.(done, list.length, ok);
          await new Promise((r) => setTimeout(r, 250));
        }
      };
      await Promise.all([worker(), worker()]);
      if (my === prefetchRun && ok) showToast(`💾 Guardadas las fichas de ${fmtInt(ok)} parcelas de la zona: se abrirán al momento`);
    }

    function setPct(barId, pctId, pct) {
      const b = document.getElementById(barId), t = document.getElementById(pctId);
      if (b) b.style.width = `${pct}%`;
      if (t) t.textContent = `${pct} %`;
    }

    async function runReport(poly) {
      const my = ++job;
      showZone(poly);
      map.fitBounds(L.latLngBounds(poly), { padding: [40, 40], maxZoom: 18 });
      const card = jobCard();
      card.classList.remove("done");
      card.innerHTML = `<div class="zj-h"><span class="zj-spin"></span>📊 Preparando el informe de zona</div>
        <div class="zj-s" id="zjStatus">Analizando la zona…</div><div class="zj-prog main"><div class="zj-bar"><i id="zjBar"></i></div><span class="zj-pct" id="zjPct">0 %</span></div>
        <div class="zj-a"><button type="button" class="pro-btn sm ghost" id="zjCancel">Cancelar</button></div>
        <div class="zj-s" style="margin:6px 0 0">Puedes seguir usando el mapa: te avisaremos cuando esté listo.</div>`;
      card.querySelector("#zjCancel").addEventListener("click", () => { job++; hideJob(); clearZone(); showToast("Informe de zona cancelado"); });
      const status = (t, done, total) => {
        if (my !== job) return;
        const el = document.getElementById("zjStatus"); if (el) el.textContent = t;
        if (Number.isFinite(done) && total > 0) setPct("zjBar", "zjPct", Math.min(95, Math.round((done / total) * 100)));
      };
      const c = centroid(poly);
      const area = areaM2(poly);
      let price, bRes;
      try {
        [price, bRes] = await Promise.all([zonePrice(c[0], c[1]), zoneBuildings(poly, status)]);
      } catch (e) {
        if (my !== job) return;
        card.classList.add("done");
        card.innerHTML = `<div class="zj-h">⚠️ No se pudo preparar el informe</div><div class="zj-s">${esc(e?.message || "Error al consultar los datos")}</div>
          <div class="zj-a"><button type="button" class="pro-btn sm primary" id="zjRetry">Reintentar</button><button type="button" class="pro-btn sm ghost" id="zjClose">Cerrar</button></div>`;
        card.querySelector("#zjRetry").addEventListener("click", () => runReport(poly));
        card.querySelector("#zjClose").addEventListener("click", () => { hideJob(); clearZone(); });
        return;
      }
      if (my !== job) return; // cancelado o sustituido por otro informe
      setPct("zjBar", "zjPct", 100);
      const listings = analyseListings(poly);
      const builds = bRes.list ? analyseBuildings(bRes.list, price.zone) : null;
      const d = { poly, area, c, price, bRes, builds, listings, date: new Date() };
      last = d;
      const name = zoneName(d) || "la zona dibujada";
      card.classList.add("done");
      card.innerHTML = `<div class="zj-h">✅ Informe de zona listo</div>
        <div class="zj-s">${esc(name)}${builds ? ` · ${fmtInt(builds.total)} edificios` : ""}</div>
        <div class="zj-a"><button type="button" class="pro-btn sm primary" id="zjOpen">Ver informe</button><button type="button" class="pro-btn sm ghost" id="zjClose">Cerrar</button></div>
        ${builds && bRes.list?.length ? `<div class="zj-s" id="zjPf" style="margin:10px 0 4px">💾 Guardando las fichas de la zona para abrirlas al momento…</div>
        <div class="zj-prog"><div class="zj-bar"><i id="zjPfBar"></i></div><span class="zj-pct" id="zjPfPct">0 %</span></div>` : ""}`;
      const openIt = () => {
        hideJob();
        showZone(poly);
        const box = openPanel(`${headHtml("📊 Informe de zona", "Zona dibujada en el mapa")}<div class="pro-body"></div>`);
        if (box) renderPanel(box, d);
      };
      card.querySelector("#zjOpen").addEventListener("click", openIt);
      card.querySelector("#zjClose").addEventListener("click", () => { hideJob(); clearZone(); });
      window.VVIcons?.apply?.(card);
      showToast("📊 El informe de zona está listo");
      if (builds && bRes.list?.length) prefetchZone(bRes.list.map((b) => b.rc), (done, total, ok) => {
        setPct("zjPfBar", "zjPfPct", Math.round((done / total) * 100));
        if (done === total) { const t = document.getElementById("zjPf"); if (t) t.textContent = `💾 Fichas guardadas: ${fmtInt(ok)} parcelas de la zona se abrirán al momento.`; }
      });
      try {
        if (document.hidden && "Notification" in window && Notification.permission === "granted") {
          const n = new Notification("FincaData · Informe de zona listo", { body: name, icon: "icons/icon-192.png" });
          n.onclick = () => { window.focus(); openIt(); n.close(); };
        }
      } catch (_) {}
    }

    function zoneName(d) { return d.price.zone?.name || d.price.sale?.name || ""; }

    function renderPanel(box, d) {
      const { price, builds, listings, bRes } = d;
      const areaTxt = d.area >= 1e6 ? `${fmtDec(d.area / 1e6, 2)} km²` : `${fmtDec(d.area / 1e4, 1)} ha`;
      const saleRef = price.sale?.v;
      const saleLbl = price.sale ? (price.sale.kind === "o" ? `Valor tasado medio de ${price.sale.name}` : price.sale.kind === "e" ? `Valor estimado de ${price.sale.name}` : "Media de la provincia") : "";
      const vsZone = listings.sale.medM2 && saleRef ? (listings.sale.medM2 - saleRef) / saleRef : null;
      const body = $(".pro-body", box);
      body.innerHTML = `
        <div class="pro-card">
          <div class="zr-kpis">
            ${kpi("Zona", esc(zoneName(d) || "Zona dibujada"), esc(areaTxt))}
            ${kpi("Precio de la vivienda", saleRef ? `${fmtInt(Math.round(saleRef))} €/m²` : "—", esc(saleLbl))}
            ${kpi("Alquiler de referencia", price.rent ? `${fmtDec(price.rent.v)} €/m²·mes` : "—", price.rent ? `Ministerio de Vivienda · ${esc(String(price.rent.y))}` : "")}
            ${kpi("Rentabilidad bruta", saleRef && price.rent ? `${fmtDec((price.rent.v * 12 / saleRef) * 100)} %` : "—", "Alquiler anual ÷ precio")}
          </div>
        </div>
        <div class="pro-card">
          <h4>🏷️ Anuncios de FincaData en la zona</h4>
          ${listings.sale.n || listings.rent.n ? `<div class="zr-kpis">
            ${kpi("En venta", fmtInt(listings.sale.n), listings.sale.n ? `${fmtEur(listings.sale.min)} – ${fmtEur(listings.sale.max)}` : "")}
            ${kpi("Mediana venta", listings.sale.medM2 ? `${fmtInt(Math.round(listings.sale.medM2))} €/m²` : "—", vsZone != null ? `${vsZone >= 0 ? "+" : "−"}${fmtDec(Math.abs(vsZone) * 100)} % frente a la zona` : "")}
            ${kpi("En alquiler", fmtInt(listings.rent.n), listings.rent.medPrice ? `mediana ${fmtEur(listings.rent.medPrice)}/mes` : "")}
            ${kpi("Mediana alquiler", listings.rent.medM2 ? `${fmtDec(listings.rent.medM2)} €/m²·mes` : "—")}
          </div>${listings.demo ? `<div class="pro-muted">Incluye anuncios de ejemplo.</div>` : ""}` : `<div class="pro-muted">No hay anuncios publicados dentro de la zona.</div>`}
        </div>
        <div class="pro-card">
          <h4>🏢 Edificios del Catastro</h4>
          ${builds ? `<div class="zr-kpis">
              ${kpi("Edificios", fmtInt(builds.total), `${fmtInt(builds.resid)} residenciales`)}
              ${kpi("Viviendas", fmtInt(builds.dwellings), `${fmtInt(builds.houses)} casas unifamiliares`)}
              ${kpi("Año mediano", builds.medianYear ? String(Math.round(builds.medianYear)) : "—", "de los edificios de viviendas")}
              ${kpi("ITE este año o el próximo", fmtInt(builds.ite.length), "edificios de viviendas")}
            </div>
            <div class="zr-cols">
              <div><div class="zr-sub">Antigüedad (edificios de viviendas)</div>${bar(builds.byAge)}</div>
              <div><div class="zr-sub">Usos</div>${bar(Object.entries(builds.byUse).sort((a, b) => b[1] - a[1]))}</div>
            </div>
            <div class="zr-sub" style="margin-top:8px;">Oportunidades de captación</div>
            <ul class="zr-ops">
              <li><b>${fmtInt(builds.ite.length)}</b> edificios a los que les toca la inspección técnica (posibles derramas)</li>
              <li><b>${fmtInt(builds.bad.length)}</b> edificios en ruina o en estado deficiente</li>
              <li><b>${fmtInt(builds.bigOld.length)}</b> casas grandes construidas antes de 1986</li>
              <li><b>${fmtInt(builds.oneOwner.length)}</b> edificios de viviendas de un solo propietario</li>
            </ul>${bRes.partial ? `<div class="pro-muted">Parte de la zona no respondió en el Catastro: las cifras pueden ser algo menores.</div>` : ""}`
          : `<div class="pro-muted">${bRes.tooBig ? `La zona es demasiado grande para consultar los edificios (${fmtDec(bRes.bboxKm2)} km²). Dibuja un barrio o una urbanización (máx. ≈ 6 km²).` : `${esc(bRes.error || "Sin datos")}. El resto del informe sí está disponible.`}${bRes.error ? ` <button type="button" class="pro-btn sm ghost" id="zrRetry">Reintentar</button>` : ""}</div>`}
        </div>
        <div class="of-item-actions">
          <button type="button" class="pro-btn primary" id="zrPdf">🖨️ Descargar informe PDF</button>
          <button type="button" class="pro-btn ghost" id="zrRedraw">✏️ Dibujar otra zona</button>
          <button type="button" class="pro-btn ghost" id="zrClear">Quitar la zona del mapa</button>
        </div>
        <div class="pro-muted">Datos oficiales (Catastro, Ministerio de Vivienda, Ministerio de Transportes) y anuncios de FincaData. Estimación orientativa, no es una tasación.</div>`;
      window.VVIcons?.apply?.(body);
      $("#zrPdf", box).addEventListener("click", () => printReport(d));
      $("#zrRedraw", box).addEventListener("click", () => { window.VVPro?._ui?.closeModal?.(); startDraw(); });
      $("#zrClear", box).addEventListener("click", () => { clearZone(); window.VVPro?._ui?.closeModal?.(); });
      $("#zrRetry", box)?.addEventListener("click", () => { window.VVPro?._ui?.closeModal?.(); runReport(d.poly); });
    }

    // ---------- Plano esquemático (SVG) ----------
    function zoneSvg(d, color) {
      const W = 700, H = 380, pad = 16;
      const pts = d.poly.slice();
      const lats = pts.map((p) => p[0]), lngs = pts.map((p) => p[1]);
      const s = Math.min(...lats), n = Math.max(...lats), w = Math.min(...lngs), e = Math.max(...lngs);
      const kx = Math.cos(((s + n) / 2) * rad);
      const sc = Math.min((W - 2 * pad) / ((e - w) * kx || 1e-9), (H - 2 * pad) / ((n - s) || 1e-9));
      const ox = (W - (e - w) * kx * sc) / 2, oy = (H - (n - s) * sc) / 2;
      const P = (la, lo) => `${(ox + (lo - w) * kx * sc).toFixed(1)},${(oy + (n - la) * sc).toFixed(1)}`;
      const yearCol = (y) => (!y ? "#cbd5e1" : y < 1960 ? "#7c2d12" : y < 1980 ? "#c2410c" : y < 2000 ? "#f59e0b" : y < 2010 ? "#84cc16" : "#16a34a");
      const blds = (d.bRes.list || []).slice(0, 2500).filter((b) => b.pts?.length >= 3)
        .map((b) => `<polygon points="${b.pts.map((p) => P(p[0], p[1])).join(" ")}" fill="${b.use === "1_residential" ? yearCol(b.year) : "#94a3b8"}" fill-opacity=".75" stroke="#ffffff" stroke-width=".6"/>`).join("");
      const dots = [...d.listings.sale.list, ...d.listings.rent.list].map((it) => { const [x, y] = P(it.lat, it.lng).split(","); return `<circle cx="${x}" cy="${y}" r="5" fill="${it.op === "alquilar" ? "#2563eb" : color}" stroke="#fff" stroke-width="1.5"/>`; }).join("");
      // Foto de satélite (IGN, PNOA) que cubre todo el recuadro, con la misma proyección que el dibujo
      const bw = w - ox / (kx * sc), be = w + (W - ox) / (kx * sc), bn = n + oy / sc, bs = n - (H - oy) / sc;
      const sat = `https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&SRS=EPSG:4326&BBOX=${[bw, bs, be, bn].map((x) => x.toFixed(6)).join(",")}&WIDTH=${W * 2}&HEIGHT=${H * 2}&FORMAT=image/jpeg`;
      const ring = pts.map((p) => P(p[0], p[1])).join(" ");
      return `<div class="zmap"><img src="${sat}" alt="Foto de satélite de la zona" /><svg viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${blds}<polygon points="${ring}" fill="none" stroke="#ffffff" stroke-width="5" stroke-linejoin="round"/><polygon points="${ring}" fill="none" stroke="#7c3aed" stroke-width="3" stroke-dasharray="8 5" stroke-linejoin="round"/>${dots}</svg></div>`;
    }

    function printReport(d) {
      const P = window.VVPro?._p;
      if (!P?.printInWindow) { showToast("No se puede generar el PDF ahora"); return; }
      const win = window.open("", "_blank");
      if (!win) { showToast("Permite las ventanas emergentes para descargar el informe"); return; }
      const a = P.getAgent?.() || {};
      const free = P.currentPlan?.() === "free";
      const brand = !free && (a.name || a.agency);
      const color = brand && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color : P.VV_GREEN || "#15803d";
      const { price, builds, listings } = d;
      const areaTxt = d.area >= 1e6 ? `${fmtDec(d.area / 1e6, 2)} km²` : `${fmtDec(d.area / 1e4, 1)} ha`;
      const saleRef = price.sale?.v;
      const today = d.date.toLocaleDateString("es-ES", { day: "numeric", month: "long", year: "numeric" });
      const row = (l, v) => `<tr><td>${esc(l)}</td><td>${v}</td></tr>`;
      const hdr = brand
        ? `<div class="hd"><div>${a.logo ? `<img src="${esc(a.logo)}" alt="">` : ""}<b>${esc(a.agency || a.name)}</b></div><div class="ct">${esc([a.agency && a.name ? a.name : "", a.phone, a.email, a.web].filter(Boolean).join(" · "))}</div></div>`
        : `<div class="hd"><div class="vv">${P.VV_LOGO_SVG || ""}<b>FincaData</b></div><div class="ct">Portal inmobiliario y datos catastrales<br>${esc(P.VV_SITE || "")}</div></div>`;
      const html = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Informe de zona · ${esc(zoneName(d) || "FincaData")}</title><style>
        @page { size: A4; margin: 14mm; } * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
        body { font-family: Arial, Helvetica, sans-serif; color: #0f172a; margin: 0 auto; max-width: 190mm; padding: 0 4mm; font-size: 12.5px; }
        .hd { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 3px solid ${color}; padding-bottom: 8px; }
        .hd b { color: ${color}; font-size: 20px; } .hd img { max-height: 48px; max-width: 170px; display: block; } .hd .vv { display: flex; align-items: center; gap: 8px; } .hd .vv svg { width: 30px; height: 30px; color: ${color}; }
        .ct { font-size: 11px; color: #475569; text-align: right; }
        h1 { font-size: 22px; margin: 16px 0 2px; } .sub { color: #475569; margin: 0 0 12px; }
        h2 { font-size: 14px; color: ${color}; margin: 16px 0 6px; border-bottom: 1px solid #e2e8f0; padding-bottom: 3px; }
        .kp { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; } .kp div { border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px; } .kp small { display: block; color: #64748b; font-size: 10.5px; } .kp b { font-size: 16px; } .kp em { display: block; font-style: normal; color: #64748b; font-size: 10px; }
        table { width: 100%; border-collapse: collapse; } td { padding: 4px 2px; border-bottom: 1px solid #f1f5f9; } td:last-child { text-align: right; font-weight: 700; }
        .two { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
        .zmap { position: relative; width: 100%; aspect-ratio: 700 / 380; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; background: #e2e8f0; }
        .zmap img, .zmap svg { position: absolute; inset: 0; width: 100%; height: 100%; display: block; }
        .lg { display: flex; flex-wrap: wrap; gap: 10px; font-size: 10.5px; color: #475569; margin-top: 4px; } .lg i { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 3px; vertical-align: -1px; }
        .note { color: #64748b; font-size: 10px; margin-top: 14px; }
        .print-bar { position: sticky; top: 0; background: #0f172a; color: #fff; padding: 10px; text-align: center; z-index: 2; }
        @media print { .print-bar { display: none; } }
      </style></head><body>
        ${hdr}
        <h1>Informe de zona${zoneName(d) ? ` · ${esc(zoneName(d))}` : ""}</h1>
        <p class="sub">${esc(areaTxt)} · ${esc(today)}</p>
        <div class="kp">
          <div><small>Precio de la vivienda</small><b>${saleRef ? `${fmtInt(Math.round(saleRef))} €/m²` : "—"}</b><em>${price.sale?.kind === "o" ? "Valor tasado medio" : price.sale ? "Valor estimado" : ""}</em></div>
          <div><small>Alquiler de referencia</small><b>${price.rent ? `${fmtDec(price.rent.v)} €/m²·mes` : "—"}</b><em>${price.rent ? `Año ${esc(String(price.rent.y))}` : ""}</em></div>
          <div><small>Rentabilidad bruta</small><b>${saleRef && price.rent ? `${fmtDec((price.rent.v * 12 / saleRef) * 100)} %` : "—"}</b></div>
          <div><small>Anuncios en la zona</small><b>${fmtInt(listings.sale.n + listings.rent.n)}</b><em>${fmtInt(listings.sale.n)} venta · ${fmtInt(listings.rent.n)} alquiler</em></div>
        </div>
        <h2>Plano de la zona</h2>
        <div class="mapbox">${zoneSvg(d, color)}</div>
        <div class="lg"><span><i style="background:#7c2d12"></i>Antes de 1960</span><span><i style="background:#c2410c"></i>1960–1979</span><span><i style="background:#f59e0b"></i>1980–1999</span><span><i style="background:#84cc16"></i>2000–2009</span><span><i style="background:#16a34a"></i>Desde 2010</span><span><i style="background:#94a3b8"></i>Otros usos</span><span><i style="background:${color};border-radius:50%"></i>En venta</span><span><i style="background:#2563eb;border-radius:50%"></i>En alquiler</span></div>
        <div class="two">
          <div><h2>Mercado</h2><table>
            ${row("Anuncios en venta", fmtInt(listings.sale.n))}
            ${row("Mediana venta", listings.sale.medM2 ? `${fmtInt(Math.round(listings.sale.medM2))} €/m²` : "—")}
            ${row("Precio mediano en venta", fmtEur(listings.sale.medPrice))}
            ${row("Anuncios en alquiler", fmtInt(listings.rent.n))}
            ${row("Mediana alquiler", listings.rent.medM2 ? `${fmtDec(listings.rent.medM2)} €/m²·mes` : "—")}
          </table></div>
          <div><h2>Edificios</h2>${builds ? `<table>
            ${row("Edificios", fmtInt(builds.total))}
            ${row("Edificios de viviendas", fmtInt(builds.resid))}
            ${row("Viviendas", fmtInt(builds.dwellings))}
            ${row("Casas unifamiliares", fmtInt(builds.houses))}
            ${row("Año mediano", builds.medianYear ? String(Math.round(builds.medianYear)) : "—")}
            ${builds.byAge.map(([l, v]) => row(`Construidos ${l.toLowerCase()}`, fmtInt(v))).join("")}
          </table>` : `<p class="sub">${d.bRes.tooBig ? "La zona es demasiado grande para consultar los edificios del Catastro (máx. ≈ 6 km²)." : d.bRes.error ? `El Catastro no respondió al preparar el informe (${esc(d.bRes.error)}). Vuelve a generarlo más tarde.` : "Sin datos de edificios del Catastro para esta zona."}</p>`}</div>
        </div>
        ${builds ? `<h2>Oportunidades</h2><table>
          ${row("Edificios con inspección técnica (ITE) este año o el próximo", fmtInt(builds.ite.length))}
          ${row("Edificios en ruina o en estado deficiente", fmtInt(builds.bad.length))}
          ${row("Casas grandes anteriores a 1986", fmtInt(builds.bigOld.length))}
          ${row("Edificios de viviendas de un solo propietario", fmtInt(builds.oneOwner.length))}
        </table>` : ""}
        <p class="note">Fuentes: Dirección General del Catastro, Ministerio de Vivienda y Agenda Urbana, Ministerio de Transportes y anuncios publicados en FincaData. Las cifras son una estimación orientativa y no constituyen una tasación oficial.${brand ? "" : " Generado con FincaData."}</p>
      </body></html>`;
      P.printInWindow(win, html);
    }

    // ---------- Botones ----------
    const css = document.createElement("style");
    css.textContent = `
      .zr-kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 8px; }
      .zr-k { border: 1px solid rgba(var(--slate-rgb), .25); border-radius: 12px; padding: 9px 11px; }
      .zr-k small { display: block; font-size: .7rem; color: var(--tx-mute); } .zr-k b { display: block; font-size: 1.05rem; color: var(--tx-1); }
      .zr-k em { display: block; font-style: normal; font-size: .68rem; color: var(--tx-mute); }
      .zr-cols { display: grid; grid-template-columns: 1fr 1fr; gap: 14px; margin-top: 10px; }
      @media (max-width: 640px) { .zr-cols { grid-template-columns: 1fr; } }
      .zr-sub { font-size: .74rem; font-weight: 800; color: var(--tx-2); margin-bottom: 4px; }
      .zr-bar { display: grid; grid-template-columns: 110px 1fr 40px; align-items: center; gap: 6px; font-size: .72rem; margin: 3px 0; }
      .zr-bar i { display: block; height: 9px; border-radius: 5px; background: var(--accent, #a855f7); min-width: 2px; } .zr-bar b { text-align: right; }
      .zr-ops { margin: 4px 0 0 18px; padding: 0; font-size: .8rem; line-height: 1.6; }
    `;
    document.head.appendChild(css);
    document.addEventListener("click", (e) => {
      if (!e.target.closest("[data-zone-report]")) return;
      e.preventDefault();
      document.getElementById("dataTopBar")?.classList.remove("expanded");
      startDraw();
    });
    window.VVZona = { startDraw, runReport, _last: () => last };
  };
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
})();
