/* FincaData · Valor aproximado de un solar urbano (método residual, Orden ECO/805/2003, simplificado)
   Valor del suelo ≈ m² edificables × (valor de venta del m² × (1 − beneficio y gastos) − coste de construcción)
   - Edificabilidad: la que tienen las parcelas edificadas de alrededor según el Catastro (ajustable)
   - Referencia: precio medio del suelo urbano vendido (Ministerio de Vivienda, notarios) */
(function () {
  "use strict";
  const VV = () => window.VV || {};
  const RADIUS = 140; // m alrededor de la parcela
  const KEY = "viviendia_suelo_params";
  let seq = 0, cache = null;

  const params = () => { try { return Object.assign({ coste: 1250, benef: 0.2 }, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch { return { coste: 1250, benef: 0.2 }; } };
  const saveParams = (p) => { try { localStorage.setItem(KEY, JSON.stringify({ coste: p.coste, benef: p.benef })); } catch {} };

  function areaM2(pts, lat) {
    const mLat = 111320, mLng = 111320 * Math.cos((lat * Math.PI) / 180);
    let a = 0;
    for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) a += (pts[j][1] * mLng) * (pts[i][0] * mLat) - (pts[i][1] * mLng) * (pts[j][0] * mLat);
    return Math.abs(a / 2);
  }
  function posList(el) {
    const n = (el?.textContent || "").trim().split(/\s+/).map(Number);
    const pts = [];
    for (let i = 0; i + 1 < n.length; i += 2) pts.push([n[i], n[i + 1]]); // lat, lng (EPSG::4326)
    return pts;
  }

  // Edificabilidad de la zona: m² construidos / m² de parcela, en las parcelas edificadas cercanas
  async function neighbourFar(lat, lng, ownRc) {
    const V = VV();
    const dLat = RADIUS / 111320, dLng = RADIUS / (111320 * Math.cos((lat * Math.PI) / 180));
    const bbox = `${(lat - dLat).toFixed(6)},${(lng - dLng).toFixed(6)},${(lat + dLat).toFixed(6)},${(lng + dLng).toFixed(6)}`;
    const [bt, pt] = await Promise.all([
      V.catFetch(`${V.CAT_INSPIRE_BASE}/wfsBU.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=BU:Building&bbox=${bbox}&srsname=EPSG::4326`, { json: false, timeout: 20000, retries: 1 }),
      V.catFetch(`${V.CAT_INSPIRE_BASE}/wfsCP.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=CP:CadastralParcel&bbox=${bbox}&srsname=EPSG::4326`, { json: false, timeout: 20000, retries: 1 })
    ]);
    const built = {};
    V.xmlAll(V.parseXml(bt), "Building").forEach((b) => {
      const rc = (V.xmlFirst(b, "localId")?.textContent || "").trim().slice(0, 14);
      const a = parseFloat(V.xmlFirst(V.xmlFirst(b, "officialArea") || b, "value")?.textContent || "");
      if (rc && a > 0) built[rc] = (built[rc] || 0) + a;
    });
    const ratios = [];
    V.xmlAll(V.parseXml(pt), "CadastralParcel").forEach((p) => {
      const rc = (V.xmlFirst(p, "localId")?.textContent || V.xmlFirst(p, "nationalCadastralReference")?.textContent || "").trim().slice(0, 14);
      if (!rc || rc === ownRc || !built[rc]) return;
      let a = parseFloat(V.xmlFirst(p, "areaValue")?.textContent || "");
      if (!(a > 0)) { const pts = posList(V.xmlFirst(p, "posList")); if (pts.length > 2) a = areaM2(pts, lat); }
      if (a > 30) ratios.push(built[rc] / a);
    });
    if (ratios.length < 3) return null;
    ratios.sort((x, y) => x - y);
    const q = (f) => ratios[Math.min(ratios.length - 1, Math.floor(f * (ratios.length - 1)))];
    return { med: q(0.5), p25: q(0.25), p75: q(0.75), n: ratios.length };
  }

  async function officialLand(codes) {
    const V = VV();
    const d = await V.fetchJsonCached(`${V.DATA_BASE}suelo.json`).catch(() => null);
    if (!d || !codes?.prov) return null;
    const t = codes.muni ? d.m?.[codes.muni] : null;
    const byT = t && d.t?.[codes.prov]?.[t];
    const TR = { 1: "menos de 1.000 hab.", 2: "1.000 a 5.000 hab.", 3: "5.000 a 10.000 hab.", 4: "10.000 a 50.000 hab.", 5: "más de 50.000 hab." };
    if (byT) return { v: byT, label: `municipios de ${TR[t]} de la provincia`, periodo: d.periodo };
    if (d.prov?.[codes.prov]) return { v: d.prov[codes.prov], label: "media de la provincia", periodo: d.periodo };
    return null;
  }

  function fmtQ(p) { const m = /^(\d{4})T(\d)$/.exec(p || ""); return m ? `${m[2]}.º trimestre de ${m[1]}` : p || ""; }

  function compute(ctx) {
    const p = params();
    const rep = Math.max(0, ctx.pm2 * (1 - p.benef) - p.coste * 1.15); // €/m² de techo
    const techo = ctx.land * ctx.far;
    return { p, rep, techo, v: techo * rep };
  }
  const r1k = (x) => Math.round(x / 1000) * 1000;

  function update(slot, ctx) {
    const V = VV(), esc = V.esc, eur = V.fmtEur, int = V.fmtInt;
    const { p, rep, techo, v } = compute(ctx);
    slot.querySelector("#slOut").innerHTML = v > 0
      ? `<strong>≈ ${esc(eur(r1k(v)))}</strong> (${esc(eur(r1k(v * 0.8)))} – ${esc(eur(r1k(v * 1.2)))}) · ${esc(int(Math.round(v / ctx.land)))} €/m² de suelo`
      : `<span class="muted">Con estos valores construir no sale rentable: el valor residual del suelo sería 0 €.</span>`;
    slot.querySelector("#slFarTxt").textContent = `${ctx.far.toFixed(2).replace(".", ",")} m²/m²`;
    slot.querySelector("#slCalc").innerHTML = `${esc(int(Math.round(ctx.land)))} m² de parcela × ${esc(ctx.far.toFixed(2).replace(".", ","))} = <b>${esc(int(Math.round(techo)))} m² construibles</b> × ${esc(int(Math.round(rep)))} €/m² (venta ${esc(int(Math.round(ctx.pm2)))} €/m² − ${esc(Math.round(p.benef * 100))} % beneficio y gastos − construcción ${esc(int(Math.round(p.coste * 1.15)))} €/m²)`;
  }

  function render(slot, ctx) {
    const V = VV(), esc = V.esc, eur = V.fmtEur, int = V.fmtInt;
    const p = params(), off = ctx.off, nb = ctx.nb;
    const dec = (x) => x.toFixed(2).replace(".", ",");
    slot.innerHTML = `
      <div class="afeccion-row"><span class="afeccion-label">Valor aproximado del suelo</span><span class="afeccion-val" id="slOut"></span></div>
      <div class="sl-box">
        <label class="sl-row"><span>Edificabilidad <b id="slFarTxt"></b></span>
          <input type="range" id="slFar" min="0.1" max="3" step="0.05" value="${ctx.far}" aria-label="Edificabilidad en m² construibles por m² de suelo"></label>
        <div class="sl-hint">${nb ? `Por defecto, la de las ${esc(int(nb.n))} parcelas edificadas de alrededor (Catastro): mediana ${esc(dec(nb.med))}, la mitad entre ${esc(dec(nb.p25))} y ${esc(dec(nb.p75))}. Si conoces la del planeamiento, ajústala.` : `No se ha podido leer lo construido alrededor: se usa 1 m²/m². Ajústala con la del planeamiento.`}</div>
        <div class="sl-calc" id="slCalc"></div>
        <label class="sl-row sl-cost"><span>Coste de construcción</span><span><input type="number" id="slCoste" min="400" max="4000" step="50" value="${p.coste}"> €/m² <small>(+15 % honorarios y licencias)</small></span></label>
      </div>
      ${off ? `<div class="afeccion-row"><span class="afeccion-label">Precio oficial del suelo urbano</span><span class="afeccion-val">${esc(int(Math.round(off.v)))} €/m² · ${esc(off.label)} · ${esc(fmtQ(off.periodo))} → ${esc(eur(r1k(off.v * ctx.land)))} para esta parcela</span></div>
        <div class="afeccion-row muted">Precio medio de las compraventas de suelo urbano ante notario (Ministerio de Vivienda). Mezcla solares de todo tipo (también industriales y de poca edificabilidad), por eso suele quedar por debajo del cálculo residual de un solar residencial.</div>` : ""}
      <div class="afeccion-row muted">Estimación orientativa por el método residual. El valor real depende del planeamiento de la parcela (edificabilidad, usos, alturas, cesiones) y de su estado; para comprar o vender hace falta una tasación.</div>`;
    update(slot, ctx);
    const far$ = slot.querySelector("#slFar"), cost$ = slot.querySelector("#slCoste");
    far$.addEventListener("input", () => { ctx.far = parseFloat(far$.value); update(slot, ctx); });
    cost$.addEventListener("input", () => { const c = parseFloat(cost$.value); if (c >= 300 && c <= 6000) { const q = params(); q.coste = c; saveParams(q); update(slot, ctx); } });
    window.VVIcons?.apply?.(slot);
  }

  async function run(slot) {
    const V = VV(), st = V.state || {};
    const cat = st.catastro, land = cat?.parcel?.area, pm2 = st.market?.price;
    if (!slot || !cat || !(land > 0) || !pm2) return;
    const rc = String(st.rc || cat.rc || "").slice(0, 14);
    const key = `${rc}|${pm2}`;
    if (cache?.key === key) return render(slot, cache.ctx);
    const my = ++seq;
    slot.innerHTML = `<div class="afeccion-row muted">Calculando el valor del suelo con lo construido alrededor…</div>`;
    const lat = st.market.lat, lng = st.market.lng;
    const [nb, off] = await Promise.all([neighbourFar(lat, lng, rc).catch(() => null), officialLand(await V.zoneCodes(lat, lng).catch(() => null)).catch(() => null)]);
    if (my !== seq || !slot.isConnected) return;
    const ctx = { land, pm2, nb, off, far: nb ? Math.max(0.1, Math.min(3, Math.round(nb.med * 20) / 20)) : 1 };
    cache = { key, ctx };
    render(slot, ctx);
  }

  const css = document.createElement("style");
  css.textContent = `
    .sl-box { margin: 6px 0 8px; padding: 10px 12px; border: 1px dashed var(--accent-border); border-radius: 12px; display: grid; gap: 8px; font-size: .82rem; }
    .sl-row { display: grid; gap: 4px; }
    .sl-row input[type=range] { width: 100%; accent-color: var(--accent); }
    .sl-row b { color: var(--accent-light, var(--accent)); }
    .sl-hint, .sl-calc { color: var(--tx-2, #94a3b8); font-size: .76rem; line-height: 1.4; }
    .sl-cost { grid-template-columns: 1fr auto; align-items: center; }
    .sl-cost input { width: 82px; padding: 4px 6px; border-radius: 8px; border: 1px solid var(--accent-border); background: transparent; color: inherit; font: inherit; }
    .sl-cost small { color: var(--tx-2, #94a3b8); }`;
  document.head.appendChild(css);
  // La ficha inserta el hueco más tarde (tras otras consultas): se busca durante unos segundos
  let kickT = null;
  function kick(tries = 40) {
    clearTimeout(kickT);
    const slot = [...document.querySelectorAll("#sueloSlot")].find((el) => !el.dataset.run);
    if (slot) { slot.dataset.run = "1"; run(slot); }
    if (tries > 0) kickT = setTimeout(() => kick(tries - 1), 150);
  }
  // ---------- Edificabilidad restante de una parcela edificada ----------
  // Lo que permite la zona (estimado con las parcelas vecinas o el dato del planeamiento que ponga el usuario)
  // menos lo que ya hay construido según el Catastro.
  const FAR_KEY = "viviendia_edif_plan";
  const planFar = (rc) => { try { return JSON.parse(localStorage.getItem(FAR_KEY) || "{}")[rc] || null; } catch { return null; } };
  const savePlanFar = (rc, v) => { try { const o = JSON.parse(localStorage.getItem(FAR_KEY) || "{}"); if (v) o[rc] = v; else delete o[rc]; localStorage.setItem(FAR_KEY, JSON.stringify(o)); } catch {} };
  let edifSeq = 0, edifCache = null;
  function builtOf(cat) {
    const units = cat?.units || [];
    const sum = units.reduce((a, u) => a + (u.sfc || 0), 0);
    return cat?.building?.area || sum || 0;
  }
  function edifRender(slot, ctx) {
    const V = VV(), esc = V.esc, int = V.fmtInt;
    const dec = (x) => x.toFixed(2).replace(".", ",");
    const own = planFar(ctx.rc);
    const far = own || (ctx.nb ? ctx.nb.p75 : null);
    const cur = ctx.built / ctx.land;
    let out;
    if (!far) out = `<span class="muted">No hay suficientes parcelas edificadas alrededor para estimarla. Escribe la edificabilidad del planeamiento.</span>`;
    else {
      const spare = Math.round(far * ctx.land - ctx.built);
      out = spare > 20
        ? `<strong>≈ ${esc(int(spare))} m² más construibles</strong> · ${esc(int(Math.round(far * ctx.land)))} m² permitidos − ${esc(int(Math.round(ctx.built)))} m² construidos`
        : `<strong>Agotada</strong> · lo construido (${esc(int(Math.round(ctx.built)))} m²) ya alcanza ${own ? "la edificabilidad indicada" : "lo habitual en la zona"}`;
    }
    slot.innerHTML = `
      <div class="afeccion-row"><span class="afeccion-label">Edificabilidad restante</span><span class="afeccion-val">${out}</span></div>
      <div class="sl-box">
        <div class="sl-hint">Construido ahora: ${esc(int(Math.round(ctx.built)))} m² en ${esc(int(Math.round(ctx.land)))} m² de parcela = <b>${esc(dec(cur))} m²/m²</b>.
          ${ctx.nb ? `Parcelas edificadas de alrededor (${esc(int(ctx.nb.n))}): mediana ${esc(dec(ctx.nb.med))}, las más aprovechadas ${esc(dec(ctx.nb.p75))} m²/m².` : ""}
          ${own ? "Se usa la edificabilidad del planeamiento que has indicado." : ctx.nb ? "Se toma como máximo lo que tienen las parcelas más aprovechadas de la zona." : ""}</div>
        <label class="sl-row sl-cost"><span>Edificabilidad del planeamiento</span><span><input type="text" inputmode="decimal" id="edPlan" placeholder="${far ? esc(dec(far)) : "m²/m²"}" value="${own ? own : ""}"> m²/m²</span></label>
        ${ctx.qual ? `<div class="sl-hint">Calificación urbanística: <b>${esc(ctx.qual)}</b>. Busca su edificabilidad en las normas del plan.</div>` : ""}
      </div>
      <div class="afeccion-row muted">Estimación orientativa: la edificabilidad real la fija el planeamiento del ayuntamiento (y puede haber alturas máximas, ocupación o retranqueos que la limiten).</div>`;
    const inp = slot.querySelector("#edPlan");
    inp.addEventListener("change", () => { const v = parseFloat(String(inp.value).replace(",", ".")); savePlanFar(ctx.rc, v > 0 && v <= 20 ? v : null); edifRender(slot, ctx); });
  }
  async function edif() {
    const V = VV(), st = V.state || {}, cat = st.catastro;
    const block = document.getElementById("urbanBlock");
    if (!block || !cat) return;
    let slot = document.getElementById("edifSlot");
    const land = cat.parcel?.area, built = builtOf(cat);
    if (!(land > 0) || !(built > 0) || cat.clase === "RU") { if (slot) slot.remove(); return; }
    if (!slot) { slot = document.createElement("div"); slot.id = "edifSlot"; block.appendChild(slot); }
    const rc = String(st.rc || cat.rc || "").slice(0, 14);
    const lat = st.lat, lng = st.lng;
    const qualOf = () => (st.afecciones?.urban || []).find((r) => r[0] === "Calificación")?.[1] || "";
    if (edifCache?.rc === rc) { edifCache.ctx.qual = qualOf(); return edifRender(slot, edifCache.ctx); }
    const my = ++edifSeq;
    slot.innerHTML = `<div class="afeccion-row muted">Calculando la edificabilidad con lo construido alrededor…</div>`;
    const nb = await neighbourFar(lat, lng, rc).catch(() => null);
    if (my !== edifSeq || !slot.isConnected) return;
    const ctx = { rc, land, built, nb, qual: qualOf() };
    edifCache = { rc, ctx };
    edifRender(slot, ctx);
  }
  // Datos para el informe PDF
  function report() {
    const V = VV(), int = V.fmtInt, eur = V.fmtEur, st = V.state || {};
    const rc = String(st.rc || st.catastro?.rc || "").slice(0, 14);
    const dec = (x) => x.toFixed(2).replace(".", ",");
    const out = { suelo: [], edif: [] };
    if (cache?.ctx && cache.key.startsWith(rc + "|")) {
      const c = cache.ctx, { v, techo } = compute(c);
      out.suelo.push(["Valor aproximado del suelo", v > 0 ? `≈ ${eur(r1k(v))} (${eur(r1k(v * 0.8))} – ${eur(r1k(v * 1.2))})` : "0 € (construir no sale rentable con estos valores)"]);
      out.suelo.push(["Edificabilidad usada", `${dec(c.far)} m²/m² → ${int(Math.round(techo))} m² construibles`]);
      if (c.off) out.suelo.push(["Precio oficial del suelo urbano", `${int(Math.round(c.off.v))} €/m² · ${c.off.label}`]);
    }
    if (edifCache?.rc === rc) {
      const c = edifCache.ctx, own = planFar(rc), far = own || c.nb?.p75;
      out.edif.push(["Construido ahora", `${int(Math.round(c.built))} m² en ${int(Math.round(c.land))} m² (${dec(c.built / c.land)} m²/m²)`]);
      if (c.nb) out.edif.push(["Edificabilidad de la zona", `mediana ${dec(c.nb.med)} · máximo habitual ${dec(c.nb.p75)} m²/m² (${int(c.nb.n)} parcelas)`]);
      if (own) out.edif.push(["Edificabilidad del planeamiento", `${dec(own)} m²/m² (indicada por el agente)`]);
      if (far) { const sp = Math.round(far * c.land - c.built); out.edif.push(["Edificabilidad restante", sp > 20 ? `≈ ${int(sp)} m² más construibles` : "Agotada"]); }
    }
    return out;
  }
  window.VVSuelo = { run, kick, edif, neighbourFar, report };
})();
