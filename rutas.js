// FincaData · rutas de A a B en el mapa (en coche, a pie o en bici)
// Servicio abierto Valhalla de la comunidad OpenStreetMap (FOSSGIS). Sin tráfico en tiempo real.
(() => {
  "use strict";
  const ROUTE_URL = "https://valhalla1.openstreetmap.de/route";
  const MODES = { auto: "🚗 Coche", pedestrian: "🚶 A pie", bicycle: "🚲 Bici" };
  const GMODE = { auto: "driving", pedestrian: "walking", bicycle: "bicycling" };
  const VV = () => window.VV || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

  let on = false, mode = localStorage.getItem("fincadata_route_mode") || "auto";
  let pts = [], layer = null, box = null, last = null, seq = 0;

  // Valhalla devuelve la línea codificada con 6 decimales
  function decode(str) {
    const out = [];
    let i = 0, lat = 0, lng = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let shift = 0, res = 0, b;
        do { b = str.charCodeAt(i++) - 63; res |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        const d = res & 1 ? ~(res >> 1) : res >> 1;
        if (k === 0) lat += d; else lng += d;
      }
      out.push([lat / 1e6, lng / 1e6]);
    }
    return out;
  }
  const fmtKm = (km) => (km < 1 ? `${Math.round(km * 1000)} m` : `${km.toLocaleString("es-ES", { maximumFractionDigits: km < 10 ? 1 : 0 })} km`);
  const fmtMin = (s) => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60 ? `${m % 60} min` : ""}`.trim(); };

  function css() {
    if (document.getElementById("rtCss")) return;
    const st = document.createElement("style");
    st.id = "rtCss";
    st.textContent = `
      #rtBox { position: fixed; left: 14px; bottom: 18px; z-index: 1150; width: min(330px, calc(100vw - 28px)); max-height: min(70vh, 560px); overflow: auto;
        background: #0f172a; color: #f1f5f9; border: 1px solid rgba(148,163,184,.3); border-radius: 14px; padding: 12px;
        box-shadow: 0 10px 30px rgba(0,0,0,.35); font-size: 13.5px; }
      #rtBox[hidden] { display: none; }
      #rtBox .rt-h { display: flex; align-items: center; justify-content: space-between; gap: 8px; font-weight: 800; margin-bottom: 8px; }
      #rtBox .rt-h, #rtBox .rt-h svg, #rtBox .rt-x svg { color: #f1f5f9; }
      #rtBox .rt-x { background: none; border: 0; color: inherit; font-size: 18px; cursor: pointer; line-height: 1; padding: 2px 6px; }
      #rtBox .rt-modes, #rtBox .rt-acts { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }
      #rtBox .rt-modes button.on { background: var(--accent, #22c55e); color: #04120a; border-color: transparent; }
      #rtBox .rt-pt { display: flex; gap: 8px; align-items: center; padding: 3px 0; }
      #rtBox .rt-pt i { width: 20px; height: 20px; border-radius: 50%; display: inline-grid; place-items: center; font-style: normal; font-weight: 800; font-size: 11px; color: #fff; flex: none; }
      #rtBox .rt-sum { margin: 8px 0; padding: 8px 10px; border-radius: 10px; background: rgba(34,197,94,.16); color: #f1f5f9; }
      #rtBox details summary { cursor: pointer; color: #cbd5e1; }
      #rtBox .rt-sum b { font-size: 18px; }
      #rtBox ol { margin: 6px 0 0; padding-left: 18px; display: grid; gap: 3px; font-size: 12.5px; opacity: .9; }
      #rtBox .rt-note { font-size: 11.5px; opacity: .7; margin-top: 6px; }
      .rt-pin { width: 26px; height: 26px; border-radius: 50% 50% 50% 0; transform: rotate(-45deg); display: grid; place-items: center; border: 2px solid #fff; box-shadow: 0 2px 6px rgba(0,0,0,.4); }
      .rt-pin span { transform: rotate(45deg); color: #fff; font: 800 12px system-ui, sans-serif; }
      @media (max-width: 760px) { #rtBox { left: 8px; right: 8px; width: auto; bottom: calc(76px + env(safe-area-inset-bottom, 0px)); max-height: 46vh; } }
    `;
    document.head.appendChild(st);
  }

  function ensureBox() {
    if (box) return box;
    css();
    box = document.createElement("div");
    box.id = "rtBox";
    box.hidden = true;
    document.body.appendChild(box);
    box.addEventListener("click", (e) => {
      const t = e.target.closest("button");
      if (!t) return;
      if (t.dataset.rtmode) { mode = t.dataset.rtmode; localStorage.setItem("fincadata_route_mode", mode); render(); calc(); }
      else if (t.dataset.rt === "close") setActive(false);
      else if (t.dataset.rt === "clear") { pts = []; last = null; draw(); render(); }
      else if (t.dataset.rt === "swap") { pts.reverse(); draw(); calc(); render(); }
      else if (t.dataset.rt === "parcel") {
        const s = VV().state || {};
        if (s.lat == null) return VV().showToast?.("Abre primero una parcela en el mapa.");
        pts = [[+s.lat, +s.lng], ...pts].slice(0, 2);
        draw(); calc(); render();
      } else if (t.dataset.rt === "me") {
        if (!navigator.geolocation) return;
        navigator.geolocation.getCurrentPosition((p) => { pts = [[p.coords.latitude, p.coords.longitude], ...pts].slice(0, 2); draw(); calc(); render(); },
          () => VV().showToast?.("No se pudo obtener tu ubicación."), { enableHighAccuracy: true, timeout: 10000 });
      }
    });
    return box;
  }

  function render() {
    ensureBox();
    const lbl = (i) => (pts[i] ? `${pts[i][0].toFixed(5)}, ${pts[i][1].toFixed(5)}` : i === 0 ? "Toca el mapa para marcar el origen" : "Toca el mapa para marcar el destino");
    const g = pts.length === 2 ? `https://www.google.com/maps/dir/?api=1&origin=${pts[0].join(",")}&destination=${pts[1].join(",")}&travelmode=${GMODE[mode]}` : "";
    box.innerHTML = `
      <div class="rt-h"><span>🧭 Ruta de A a B</span><button type="button" class="rt-x" data-rt="close" aria-label="Cerrar">✕</button></div>
      <div class="rt-modes">${Object.entries(MODES).map(([k, l]) => `<button type="button" class="btn-mini-pill ${k === mode ? "on" : ""}" data-rtmode="${k}">${l}</button>`).join("")}</div>
      <div class="rt-pt"><i style="background:#16a34a">A</i><span>${esc(lbl(0))}</span></div>
      <div class="rt-pt"><i style="background:#dc2626">B</i><span>${esc(lbl(1))}</span></div>
      <div class="rt-acts" style="margin-top:6px">
        <button type="button" class="btn-mini-pill" data-rt="parcel">📍 Desde la parcela</button>
        <button type="button" class="btn-mini-pill" data-rt="me">🎯 Desde mi ubicación</button>
        <button type="button" class="btn-mini-pill" data-rt="swap" ${pts.length === 2 ? "" : "disabled"}>⇅ Invertir</button>
        <button type="button" class="btn-mini-pill" data-rt="clear">🗑 Limpiar</button>
      </div>
      ${last === "loading" ? `<div class="rt-sum">Calculando la ruta…</div>` : ""}
      ${last && last.error ? `<div class="rt-sum">${esc(last.error)}</div>` : ""}
      ${last && last.km != null ? `<div class="rt-sum"><b>${esc(fmtMin(last.secs))}</b> · ${esc(fmtKm(last.km))} ${esc({ auto: "en coche", pedestrian: "a pie", bicycle: "en bici" }[mode])}</div>
        <details><summary>Indicaciones (${last.steps.length})</summary><ol>${last.steps.map((x) => `<li>${esc(x)}</li>`).join("")}</ol></details>` : ""}
      ${g ? `<div class="rt-acts" style="margin-top:8px"><a class="btn-mini-pill" href="${esc(g)}" target="_blank" rel="noopener">Abrir en Google Maps para navegar ↗</a></div>` : ""}
      <div class="rt-note">Ruta calculada con OpenStreetMap (Valhalla). No tiene en cuenta el tráfico en tiempo real.</div>`;
  }

  function pin(lat, lng, label, color) {
    return L.marker([lat, lng], { icon: L.divIcon({ className: "", html: `<div class="rt-pin" style="background:${color}"><span>${label}</span></div>`, iconSize: [26, 26], iconAnchor: [13, 26] }), draggable: true, zIndexOffset: 1000 });
  }

  function draw(line) {
    const map = VV().map;
    if (!map) return;
    if (!layer) layer = L.layerGroup();
    layer.clearLayers();
    if (!on) { map.removeLayer(layer); return; }
    layer.addTo(map);
    if (line) {
      L.polyline(line, { color: "#0f172a", weight: 9, opacity: 0.5, interactive: false }).addTo(layer);
      L.polyline(line, { color: "#3b82f6", weight: 5.5, opacity: 0.95, interactive: false }).addTo(layer);
    }
    pts.forEach((p, i) => {
      const m = pin(p[0], p[1], i ? "B" : "A", i ? "#dc2626" : "#16a34a").addTo(layer);
      m.on("dragend", () => { const ll = m.getLatLng(); pts[i] = [ll.lat, ll.lng]; calc(); render(); });
    });
  }

  async function calc() {
    if (pts.length < 2) return;
    const my = ++seq;
    last = "loading"; render();
    try {
      const body = { locations: pts.map(([lat, lon]) => ({ lat, lon })), costing: mode, directions_options: { language: "es-ES", units: "kilometers" } };
      const r = await fetch(`${ROUTE_URL}?json=${encodeURIComponent(JSON.stringify(body))}`);
      const d = await r.json();
      if (my !== seq) return;
      if (!r.ok || !d.trip) throw new Error(d.error || "sin ruta");
      const leg = d.trip.legs[0];
      const line = decode(leg.shape);
      last = { km: d.trip.summary.length, secs: d.trip.summary.time, steps: leg.maneuvers.map((m) => m.instruction).filter(Boolean) };
      draw(line);
      // deja libre la parte del mapa que tapa el panel (abajo en el móvil, a la izquierda en el ordenador)
      const r2 = box.getBoundingClientRect(), mob = window.innerWidth <= 760;
      VV().map?.fitBounds(L.latLngBounds(line), { maxZoom: 17, paddingTopLeft: [mob ? 20 : r2.right + 20, mob ? 140 : 40], paddingBottomRight: [20, mob ? window.innerHeight - r2.top + 20 : 40] });
    } catch (e) {
      if (my !== seq) return;
      last = { error: "No se ha encontrado una ruta entre esos puntos. Prueba a mover A o B cerca de una calle o camino." };
      draw();
    }
    render();
  }

  function setActive(v) {
    on = !!v;
    ensureBox().hidden = !on;
    document.querySelectorAll("[data-route]").forEach((b) => b.classList.toggle("active", on));
    if (on) {
      if (VV().state?.rulerActive) document.getElementById("btnToggleRulerDesktop")?.click();
      render();
      VV().showToast?.("Toca el mapa para marcar el origen (A) y el destino (B).");
    }
    draw();
  }

  function addPoint(lat, lng) {
    if (pts.length >= 2) { pts = []; last = null; }
    pts.push([lat, lng]);
    draw();
    render();
    if (pts.length === 2) calc();
  }

  document.addEventListener("click", (e) => {
    const b = e.target.closest?.("[data-route]");
    if (!b) return;
    e.preventDefault();
    setActive(!on);
  });

  window.VVRutas = { active: () => on, addPoint, open: () => setActive(true), close: () => setActive(false) };
})();
