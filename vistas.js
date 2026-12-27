/* Viviendia Data · Placas solares y vistas desde cada planta
   - Placas solares: superficie útil de cubierta (huella del edificio del Catastro) y producción por kWp
     de PVGIS (Comisión Europea, JRC). Si PVGIS no responde, se usa una estimación por latitud.
   - Vistas: relieve (AWS Terrain Tiles, con batimetría: el mar tiene cota negativa) analizado en 72
     direcciones hasta 9 km, desde la altura de cada planta. No tiene en cuenta edificios ni árboles. */
(function () {
  "use strict";
  const V = () => window.VV || {};
  const PVGIS = "https://re.jrc.ec.europa.eu/api/v5_3/PVcalc";
  const DEM = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png";
  const KEY = "viviendia_solar_params";
  const params = () => { try { return Object.assign({ precio: 0.16, autoc: 0.45, excedente: 0.06, coste: 1300 }, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { return { precio: 0.16, autoc: 0.45, excedente: 0.06, coste: 1300 }; } };
  const DIRS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSO", "SO", "OSO", "O", "ONO", "NO", "NNO"];
  const dirName = (deg) => DIRS[Math.round(((deg % 360) + 360) % 360 / 22.5) % 16];
  let seqS = 0, seqV = 0;

  // ---------------- Placas solares ----------------
  async function pvYield(lat, lng) {
    try {
      const d = await V().catFetch(`${PVGIS}?lat=${lat.toFixed(4)}&lon=${lng.toFixed(4)}&peakpower=1&loss=14&optimalangles=1&outputformat=json`, { timeout: 15000, retries: 1 });
      const y = d?.outputs?.totals?.fixed?.E_y;
      const ang = d?.inputs?.mounting_system?.fixed?.slope?.value;
      if (y > 300) return { y, angle: ang, src: "PVGIS (Comisión Europea)" };
    } catch (_) {}
    // Estimación aproximada para España si PVGIS no responde (kWh por kWp y año)
    const y = lat < 30 ? 1700 : Math.max(1100, Math.min(1750, 1600 - 55 * (lat - 40)));
    return { y, angle: 33, src: "estimación por latitud (PVGIS no respondía)" };
  }
  function solarCalc(ctx) {
    const p = params();
    const roof = ctx.footprint * (ctx.flat ? 0.55 : 0.45); // cubierta aprovechable: sombras, pasillos, chimeneas, orientación
    const kwpRoof = Math.max(0, Math.floor((roof / 5.2) * 10) / 10); // ≈ 5,2 m² por kWp con paneles actuales
    const kwp = ctx.units > 1 ? kwpRoof : Math.min(kwpRoof, ctx.kwpWanted || 5);
    const kwh = kwp * ctx.y;
    const ahorro = kwh * p.autoc * p.precio + kwh * (1 - p.autoc) * p.excedente;
    const coste = kwp * p.coste;
    return { p, roof, kwpRoof, kwp, kwh, ahorro, coste, pay: ahorro > 0 ? coste / ahorro : null };
  }
  function solarRender(slot, ctx) {
    const VV = V(), esc = VV.esc, int = VV.fmtInt, eur = VV.fmtEur;
    const c = solarCalc(ctx);
    const dec = (x, d = 1) => x.toFixed(d).replace(".", ",");
    slot.innerHTML = c.kwpRoof < 0.8
      ? `<div class="afeccion-row"><span class="afeccion-label">Placas solares</span><span class="afeccion-val muted">La cubierta es demasiado pequeña para una instalación útil (≈ ${esc(int(Math.round(c.roof)))} m² aprovechables).</span></div>`
      : `<div class="afeccion-row"><span class="afeccion-label">Placas solares</span><span class="afeccion-val"><strong>≈ ${esc(int(Math.round(c.kwh / 10) * 10))} kWh/año</strong> con ${esc(dec(c.kwp))} kWp · ahorro ≈ ${esc(eur(Math.round(c.ahorro / 10) * 10))}/año</span></div>
      <div class="sl-box">
        <div class="sl-hint">Cubierta del edificio ≈ ${esc(int(ctx.footprint))} m² en planta → ≈ ${esc(int(Math.round(c.roof)))} m² aprovechables → caben hasta <b>${esc(dec(c.kwpRoof))} kWp</b>${ctx.units > 1 ? ` (cubierta comunitaria, ${esc(int(ctx.units))} inmuebles: ≈ ${esc(int(Math.round(c.kwh / ctx.units)))} kWh/año por inmueble)` : ""}.</div>
        ${ctx.units > 1 ? "" : `<label class="sl-row"><span>Potencia a instalar <b id="pvKwpTxt">${esc(dec(c.kwp))} kWp</b></span><input type="range" id="pvKwp" min="1" max="${Math.max(1, c.kwpRoof).toFixed(1)}" step="0.1" value="${c.kwp.toFixed(1)}"></label>`}
        <div class="sl-hint">Producción: ${esc(int(Math.round(ctx.y)))} kWh por kWp y año, con inclinación óptima (${esc(int(Math.round(ctx.angle || 33)))}°) hacia el sur · fuente: ${esc(ctx.src)}.</div>
        <div class="sl-calc">Inversión ≈ <b>${esc(eur(Math.round(c.coste / 100) * 100))}</b> (${esc(int(c.p.coste))} €/kWp instalado) · <b>amortización ≈ ${c.pay ? esc(dec(c.pay)) : "—"} años</b> · ${esc(int(Math.round(c.p.autoc * 100)))} % autoconsumido a ${esc(dec(c.p.precio, 2))} €/kWh y el resto compensado a ${esc(dec(c.p.excedente, 2))} €/kWh.</div>
      </div>
      <div class="afeccion-row muted">Estimación orientativa: la orientación e inclinación reales de la cubierta, las sombras y el consumo de la vivienda cambian el resultado. Puede haber ayudas y bonificaciones del IBI o del ICIO según el municipio.</div>`;
    const r = slot.querySelector("#pvKwp");
    r?.addEventListener("input", () => { ctx.kwpWanted = parseFloat(r.value); solarRender(slot, ctx); slot.querySelector("#pvKwp")?.focus(); });
  }
  async function solar(slot) {
    const VV = V(), st = VV.state || {}, b = st.catastro?.building;
    const my = ++seqS;
    if (!b?.footprint) { slot.innerHTML = `<div class="afeccion-row muted">Sin contorno del edificio en el Catastro: no se puede calcular la cubierta.</div>`; return; }
    slot.innerHTML = `<div class="afeccion-row muted">Consultando la radiación solar (PVGIS)…</div>`;
    const lat = st.lat, lng = st.lng;
    const yd = await pvYield(lat, lng);
    if (my !== seqS || !slot.isConnected) return;
    const units = Math.max(1, b.dwellings || st.catastro.units?.length || 1);
    solarRender(slot, { footprint: b.footprint, units, flat: (b.floorsAbove || 1) >= 3, y: yd.y, angle: yd.angle, src: yd.src, kwpWanted: units > 1 ? null : Math.min(5, Math.max(2, Math.round((b.area || 120) / 40))) });
  }

  // ---------------- Vistas desde cada planta ----------------
  const tileCache = new Map();
  function lonLatToTile(lng, lat, z) {
    const n = 2 ** z;
    const x = ((lng + 180) / 360) * n;
    const y = ((1 - Math.log(Math.tan((lat * Math.PI) / 180) + 1 / Math.cos((lat * Math.PI) / 180)) / Math.PI) / 2) * n;
    return [x, y];
  }
  function loadTile(z, x, y) {
    const k = `${z}/${x}/${y}`;
    if (tileCache.has(k)) return tileCache.get(k);
    const p = new Promise((res) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => {
        try {
          const c = document.createElement("canvas"); c.width = c.height = 256;
          const g = c.getContext("2d", { willReadFrequently: true }); g.drawImage(img, 0, 0);
          res(g.getImageData(0, 0, 256, 256).data);
        } catch (_) { res(null); }
      };
      img.onerror = () => res(null);
      img.src = DEM.replace("{z}", z).replace("{x}", x).replace("{y}", y);
    });
    tileCache.set(k, p);
    return p;
  }
  async function demSampler(lat, lng, z) {
    const [cx, cy] = lonLatToTile(lng, lat, z);
    const tx = Math.floor(cx), ty = Math.floor(cy);
    const tiles = {};
    await Promise.all([-1, 0, 1].flatMap((dx) => [-1, 0, 1].map(async (dy) => { tiles[`${tx + dx}/${ty + dy}`] = await loadTile(z, tx + dx, ty + dy); })));
    if (!tiles[`${tx}/${ty}`]) return null;
    return (la, ln) => {
      const [x, y] = lonLatToTile(ln, la, z);
      const t = tiles[`${Math.floor(x)}/${Math.floor(y)}`];
      if (!t) return undefined;
      const px = Math.min(255, Math.floor((x % 1) * 256)), py = Math.min(255, Math.floor((y % 1) * 256));
      const i = (py * 256 + px) * 4;
      return t[i] * 256 + t[i + 1] + t[i + 2] / 256 - 32768;
    };
  }
  function viewsFrom(sample, lat, lng, ground, eyeH) {
    const R = 6371000, mLat = 111320, mLng = 111320 * Math.cos((lat * Math.PI) / 180);
    const eye = ground + eyeH;
    const out = [];
    for (let a = 0; a < 360; a += 5) {
      const s = Math.sin((a * Math.PI) / 180), c = Math.cos((a * Math.PI) / 180);
      let maxAng = -Infinity, sea = null, peak = null;
      for (let d = 60; d <= 9000; d += d < 1000 ? 30 : 60) {
        const h = sample(lat + (c * d) / mLat, lng + (s * d) / mLng);
        if (h === undefined) break;
        const hs = Math.max(h, 0) - (d * d) / (2 * R) * 0.87; // curvatura y refracción
        const ang = Math.atan2(hs - eye, d);
        if (ang >= maxAng) {
          if (h <= 0.5 && !sea) sea = d;
          if (ang > 0.035 && (!peak || ang > peak.ang)) peak = { ang, d, h };
        }
        if (ang > maxAng) maxAng = ang;
      }
      out.push({ a, sea, peak, open: maxAng < 0.02 });
    }
    return out;
  }
  function sectors(list, pred) {
    // Agrupa direcciones contiguas que cumplen la condición: [{from, to}]
    const on = list.map(pred);
    if (on.every(Boolean)) return [{ from: 0, to: 355, all: true }];
    const res = [];
    let start = null;
    const n = on.length;
    const first = on.indexOf(false);
    for (let k = 1; k <= n; k++) {
      const i = (first + k) % n;
      if (on[i] && start == null) start = i;
      if ((!on[i] || k === n) && start != null) { res.push({ from: list[start].a, to: list[on[i] ? i : (i - 1 + n) % n].a }); start = null; }
    }
    return res;
  }
  const sectorTxt = (sc) => sc.all ? "en todas las direcciones" : sc.from === sc.to ? `hacia el ${dirName(sc.from)}` : `del ${dirName(sc.from)} al ${dirName(sc.to)}`;
  async function views(slot) {
    const VV = V(), st = VV.state || {}, b = st.catastro?.building, esc = VV.esc, int = VV.fmtInt;
    const my = ++seqV;
    slot.innerHTML = `<div class="afeccion-row muted">Analizando el relieve en 72 direcciones…</div>`;
    const lat = st.lat, lng = st.lng;
    const sample = await demSampler(lat, lng, 12);
    if (my !== seqV || !slot.isConnected) return;
    if (!sample) { slot.innerHTML = `<div class="afeccion-row muted">No se ha podido cargar el relieve ahora mismo.</div>`; return; }
    const fine = await demSampler(lat, lng, 14);
    const ground = Math.max(0, (fine || sample)(lat, lng) ?? 0);
    const floors = Math.max(1, Math.min(40, b?.floorsAbove || 1));
    const levels = [...new Set([0, Math.floor(floors / 2), floors - 1])].filter((x) => x >= 0);
    const rows = levels.map((f) => {
      const v = viewsFrom(sample, lat, lng, ground, f * 3 + 1.6);
      const seaSc = sectors(v, (x) => x.sea != null);
      const nearSea = Math.min(...v.map((x) => x.sea ?? Infinity));
      const top = v.filter((x) => x.peak).sort((p, q) => q.peak.ang - p.peak.ang)[0];
      const openPct = Math.round((v.filter((x) => x.open).length / v.length) * 100);
      const label = f === 0 ? "Planta baja" : f === floors - 1 && floors > 1 ? `Planta ${f} (última)` : `Planta ${f}`;
      const txt = [
        seaSc.length ? `🌊 <b>mar visible</b> ${seaSc.map(sectorTxt).join(", ")} (a ${int(Math.round(nearSea / 100) * 100)} m)` : "sin vistas al mar",
        top ? `⛰ montaña al ${dirName(top.a)} (${int(Math.round(top.peak.h))} m de altitud, a ${int(Math.round(top.peak.d / 100) / 10)} km)` : "",
        `horizonte despejado en el ${openPct} % de las direcciones`
      ].filter(Boolean).join(" · ");
      return `<div class="afeccion-row"><span class="afeccion-label">${esc(label)}</span><span class="afeccion-val">${txt}</span></div>`;
    });
    slot.innerHTML = rows.join("") + `<div class="afeccion-row muted">Calculado solo con el relieve (cota del suelo ≈ ${esc(int(Math.round(ground)))} m, ≈ 3 m por planta) hasta 9 km. No tiene en cuenta los edificios ni los árboles de alrededor, que en ciudad suelen tapar las plantas bajas: compruébalo en la Vista 3D o en la visita.</div>`;
    window.VVIcons?.apply?.(slot);
  }

  // ---------------- Bloque de la ficha ----------------
  function mount() {
    const urban = document.getElementById("urbanBlock");
    if (!urban || document.getElementById("vsBlock")) return;
    const el = document.createElement("div");
    el.className = "data-extra-block"; el.id = "vsBlock";
    el.innerHTML = `<div class="data-extra-heading"><span>Placas solares y vistas</span><span class="mini-pill-tag">PVGIS · relieve</span></div>
      <div class="afecciones-list"><div class="vs-btns"><button type="button" class="btn-mini-pill" id="vsSolarBtn">☀️ Placas solares</button><button type="button" class="btn-mini-pill" id="vsViewBtn">🌊 Vistas desde cada planta</button></div>
      <div id="vsSolar"></div><div id="vsViews"></div></div>`;
    urban.after(el);
    el.querySelector("#vsSolarBtn").addEventListener("click", () => solar(el.querySelector("#vsSolar")));
    el.querySelector("#vsViewBtn").addEventListener("click", () => views(el.querySelector("#vsViews")));
    window.VVIcons?.apply?.(el);
  }
  function reset() {
    seqS++; seqV++;
    const a = document.getElementById("vsSolar"), b = document.getElementById("vsViews");
    if (a) a.innerHTML = ""; if (b) b.innerHTML = "";
  }
  const css = document.createElement("style");
  css.textContent = `.vs-btns { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 4px; }`;
  document.head.appendChild(css);
  function start() {
    mount();
    const pc = document.getElementById("pubCoords");
    if (pc) new MutationObserver(reset).observe(pc, { childList: true, characterData: true, subtree: true });
  }
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
  window.VVVistas = { solar, views, _viewsFrom: viewsFrom };
})();
