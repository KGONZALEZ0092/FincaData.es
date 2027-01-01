/* Termómetro del mercado: cómo se mueve la oferta de la zona del mapa, con los anuncios de las webs de
   inmobiliarias recopilados por Landerist (CC BY 4.0). Cuenta entradas y salidas de anuncios, días en el
   mercado, bajadas de precio y precio pedido. Un anuncio retirado no siempre es una venta. */
(function () {
  "use strict";
  const DAY = 86400000;
  const KEY = "fincadata_termometro_v1";
  let opts = { op: "comprar", kind: "home" };
  try { opts = { ...opts, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch (_) {}

  const V = () => window.VV || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const int = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  const dec = (n, d = 1) => Number(n).toLocaleString("es-ES", { minimumFractionDigits: d, maximumFractionDigits: d });
  const median = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const ddmm = (t) => new Date(t).toLocaleDateString("es-ES", { day: "2-digit", month: "2-digit" });

  function zone() {
    const m = V().map; if (!m) return null;
    const b = m.getBounds(), c = m.getCenter();
    let s = b.getSouth(), w = b.getWest(), n = b.getNorth(), e = b.getEast();
    const wide = n - s > 0.45 || e - w > 0.6;
    if (wide) { s = c.lat - 0.22; n = c.lat + 0.22; w = c.lng - 0.3; e = c.lng + 0.3; }
    return { s, w, n, e, wide };
  }

  /** Cifras del mercado a partir de una lista de anuncios (también la usa el resumen diario).
      No usa los anuncios retirados: la fuente da de baja muchos a la vez cuando revisa webs y eso no es mercado. */
  function stats(items, refTime) {
    const ref = refTime || Date.now();
    const t = (d) => (d ? Date.parse(d) : NaN);
    const inLast = (d, a, b = 0) => { const x = t(d); return x > ref - a * DAY && x <= ref - b * DAY; };
    const active = items.filter((i) => !i.until);
    const pm2 = (list) => median(list.filter((i) => i.area >= 25 && i.price > 0).map((i) => i.price / i.area).filter((v) => v >= 3 && v <= 30000));
    const new30 = items.filter((i) => inLast(i.since, 30)).length, newPrev = items.filter((i) => inLast(i.since, 60, 30)).length;
    const ages = active.filter((i) => i.since).map((i) => (ref - t(i.since)) / DAY).filter((d) => d >= 0 && d < 2000);
    const age = ages.length >= 5 ? median(ages) : null;
    const stale = ages.length >= 5 ? ages.filter((d) => d > 90).length / ages.length : null;
    const pNew = pm2(items.filter((i) => inLast(i.since, 90))), pOld = pm2(items.filter((i) => inLast(i.since, 180, 90)));
    const nNew = items.filter((i) => inLast(i.since, 90)).length, nOld = items.filter((i) => inLast(i.since, 180, 90)).length;
    const drops = active.filter((i) => i.drop > 0).length;
    const weeks = [];
    for (let k = 11; k >= 0; k--) {
      const a = ref - (k + 1) * 7 * DAY, b = ref - k * 7 * DAY;
      weeks.push({ from: a + DAY, nuevos: items.filter((i) => t(i.since) > a && t(i.since) <= b).length });
    }
    // Temperatura por la rotación: cuánto llevan publicados los anuncios que siguen a la venta
    const temp = age == null ? null : age < 90 ? "caliente" : age <= 210 ? "templado" : "frio";
    return { active: active.length, new30, newPrev, age, ageN: ages.length, stale, drops, pm2: pm2(active),
      trend: pNew && pOld && nNew >= 5 && nOld >= 5 ? (pNew / pOld - 1) : null, temp, weeks };
  }

  async function collect() {
    const O = window.VVOferta, z = zone();
    if (!O || !z) return null;
    await O.ensureBounds(z.s, z.w, z.n, z.e);
    const ref = O.meta?.fecha ? Date.parse(O.meta.fecha) + DAY - 1 : Date.now();
    const items = O.inBounds(z.s, z.w, z.n, z.e, { op: opts.op, kind: opts.kind, retired: true }) || [];
    return { items, z, ref, fecha: O.meta?.fecha, st: stats(items, ref) };
  }

  function chart(weeks) {
    const W = 560, H = 160, pl = 28, pb = 22, pt = 8, max = Math.max(4, ...weeks.map((w) => w.nuevos));
    const step = (W - pl) / weeks.length, bw = Math.max(6, step - 10), y = (v) => pt + (H - pt - pb) * (1 - v / max);
    let g = [0, Math.round(max / 2), max].map((v) => `<line x1="${pl}" x2="${W}" y1="${y(v)}" y2="${y(v)}" class="tm-grid"/><text x="${pl - 5}" y="${y(v) + 3}" text-anchor="end" class="tm-ax">${v}</text>`).join("");
    weeks.forEach((w, i) => {
      const x = pl + i * step + 5;
      g += `<rect x="${x}" y="${y(w.nuevos)}" width="${bw}" height="${H - pb - y(w.nuevos)}" rx="3" class="tm-b1"><title>Semana del ${ddmm(w.from)}: ${w.nuevos} anuncios nuevos</title></rect>`;
      if (i % 2 === 0) g += `<text x="${x + bw / 2}" y="${H - 6}" text-anchor="middle" class="tm-ax">${ddmm(w.from)}</text>`;
    });
    return `<svg viewBox="0 0 ${W} ${H}" class="tm-chart" role="img" aria-label="Anuncios nuevos por semana en las últimas 12 semanas">${g}</svg>`;
  }

  const TEMP = { caliente: ["Caliente", "Los anuncios rotan rápido: la mayoría lleva poco tiempo publicada."], templado: ["Templado", "Rotación normal: los anuncios tardan unos meses en salir."], frio: ["Frío", "Muchos anuncios llevan meses publicados: los compradores tienen margen para negociar."] };
  const pctTxt = (v) => `${v > 0 ? "+" : ""}${dec(v * 100)} %`;
  const vs = (a, b) => (b >= 5 ? `<small class="${a >= b ? "up" : "down"}">${pctTxt(a / b - 1)} frente a los 30 días anteriores</small>` : "");

  function sentence(st, area) {
    const parts = [];
    if (st.age != null) parts.push(`los ${opts.op === "comprar" ? "inmuebles en venta" : "inmuebles en alquiler"} llevan una mediana de ${int(st.age)} días publicados`);
    if (st.stale != null) parts.push(`el ${int(st.stale * 100)} % supera los 3 meses en el mercado`);
    if (st.pm2 && opts.op === "comprar") parts.push(`el precio pedido mediano es de ${int(st.pm2)} €/m²`);
    if (!parts.length) return "";
    return `En ${area}, ${parts.join(", ").replace(/, ([^,]*)$/, " y $1")} (anuncios de webs de inmobiliarias, FincaData).`;
  }

  async function open() {
    const ui = window.VVPro?._ui; if (!ui) return;
    const box = ui.openModal(`${ui.head("Termómetro del mercado", "Cómo se mueve la oferta en la zona del mapa")}
      <div class="pro-body tm-body">
        <div class="nv-filters">
          <div class="nv-seg" role="group" aria-label="Operación">${[["comprar", "Venta"], ["alquilar", "Alquiler"]].map(([k, l]) => `<button type="button" data-op="${k}" aria-pressed="${opts.op === k}">${l}</button>`).join("")}</div>
          <div class="nv-seg" role="group" aria-label="Tipo">${[["home", "Viviendas"], ["all", "Todo"]].map(([k, l]) => `<button type="button" data-kind="${k}" aria-pressed="${opts.kind === k}">${l}</button>`).join("")}</div>
        </div>
        <div class="tm-out" aria-live="polite">Calculando…</div>
      </div>`, { wide: true });
    const out = box.querySelector(".tm-out");
    async function render() {
      localStorage.setItem(KEY, JSON.stringify(opts));
      box.querySelectorAll("[data-op]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.op === opts.op)));
      box.querySelectorAll("[data-kind]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.kind === opts.kind)));
      out.textContent = "Calculando…";
      const r = await collect();
      if (!r || r.items.length < 10) { out.innerHTML = `<p class="nv-sum">Hay muy pocos anuncios en esta zona para calcular el termómetro${r ? ` (${r.items.length})` : ""}. Aleja el mapa o muévelo a otra zona.</p>`; return; }
      const st = r.st, area = r.z.wide ? "unos 25 km alrededor del centro del mapa" : "la zona visible del mapa";
      const tp = st.temp ? TEMP[st.temp] : null;
      const pos = st.age == null ? null : Math.max(3, Math.min(97, 100 - (Math.min(st.age, 330) / 330) * 100));
      const frase = sentence(st, r.z.wide ? "esta zona" : "esta zona");
      out.innerHTML = `
        ${tp ? `<div class="tm-temp tm-${st.temp}"><div><b>${tp[0]}</b><span>${esc(tp[1])}</span></div>
          <div class="tm-scale" aria-hidden="true"><i style="left:${pos}%"></i></div>
          <div class="tm-lbl" aria-hidden="true"><span>Frío</span><span>Templado</span><span>Caliente</span></div>
          <small>Según el tiempo que llevan publicados los anuncios que siguen en el mercado (mediana de ${int(st.age)} días).</small></div>` : ""}
        <div class="tm-kpis">
          <div><small>En el mercado ahora</small><b>${int(st.active)}</b></div>
          <div><small>Nuevos en 30 días</small><b>${int(st.new30)}</b>${vs(st.new30, st.newPrev)}</div>
          <div><small>Días publicados (mediana)</small><b>${st.age != null ? int(st.age) : "—"}</b>${st.age != null ? `<small>de ${int(st.ageN)} anuncios activos</small>` : ""}</div>
          <div><small>Más de 3 meses publicados</small><b>${st.stale != null ? `${int(st.stale * 100)} %` : "—"}</b><small>candidatos a cambiar de agencia</small></div>
          <div><small>Han bajado de precio</small><b>${int(st.drops)}</b><small>anuncios activos</small></div>
          <div><small>${opts.op === "comprar" ? "Precio pedido mediano" : "Alquiler pedido mediano"}</small><b>${st.pm2 ? `${opts.op === "comprar" ? int(st.pm2) : dec(st.pm2, 2)} €/m²${opts.op === "alquilar" ? "/mes" : ""}` : "—"}</b>${st.trend != null ? `<small class="${st.trend >= 0 ? "up" : "down"}">${pctTxt(st.trend)} en los nuevos de los últimos 3 meses</small>` : ""}</div>
        </div>
        <div class="tm-chart-w"><div class="tm-leg"><span class="k1"></span>Anuncios nuevos <em>por semana, últimas 12 semanas</em></div>${chart(st.weeks)}</div>
        ${frase ? `<div class="tm-frase"><p>${esc(frase)}</p><button type="button" class="pro-btn ghost sm" data-copy>Copiar frase para el propietario</button></div>` : ""}
        <p class="nv-src">Datos del ${esc(new Date(r.fecha).toLocaleDateString("es-ES"))}, ${esc(area)}, ${int(r.items.length)} anuncios de webs de inmobiliarias recopilados por Landerist (CC BY 4.0). No se cuentan los anuncios retirados: la fuente da de baja muchos a la vez cuando revisa webs enteras, y eso no refleja ventas. Las bajadas de precio se detectan desde que FincaData descarga los anuncios cada día. Cifras orientativas.</p>`;
      out.querySelector("[data-copy]")?.addEventListener("click", (e) => {
        navigator.clipboard?.writeText(frase).then(() => { e.target.textContent = "Copiada"; setTimeout(() => (e.target.textContent = "Copiar frase para el propietario"), 1500); });
      });
    }
    box.addEventListener("click", (e) => {
      const b = e.target.closest("button"); if (!b) return;
      if (b.dataset.op) { opts.op = b.dataset.op; render(); }
      else if (b.dataset.kind) { opts.kind = b.dataset.kind; render(); }
    });
    render();
  }

  const css = document.createElement("style");
  css.textContent = `
    .tm-body { display: flex; flex-direction: column; gap: 12px; }
    .tm-out { display: flex; flex-direction: column; gap: 12px; }
    .tm-temp { border: 1px solid rgba(148,163,184,.3); border-radius: 12px; padding: 10px 12px; display: flex; flex-direction: column; gap: 6px; }
    .tm-temp > div:first-child { display: flex; gap: 10px; align-items: baseline; flex-wrap: wrap; }
    .tm-temp b { font-size: 1.15rem; }
    .tm-temp span, .tm-temp small { color: var(--tx-mute); font-size: .82rem; }
    .tm-caliente b { color: #f97316; } .tm-templado b { color: #eab308; } .tm-frio b { color: #38bdf8; }
    html[data-theme="light"] .tm-caliente b { color: #c2410c; } html[data-theme="light"] .tm-templado b { color: #a16207; } html[data-theme="light"] .tm-frio b { color: #0369a1; }
    .tm-scale { position: relative; height: 10px; border-radius: 99px; background: linear-gradient(90deg, #38bdf8, #eab308 50%, #f97316); }
    .tm-lbl { display: flex; justify-content: space-between; font-size: .72rem; color: var(--tx-mute); }
    .tm-scale i { position: absolute; top: -4px; width: 4px; height: 18px; margin-left: -2px; border-radius: 2px; background: var(--tx-1); box-shadow: 0 0 0 2px var(--bg-card); }
    .tm-kpis { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
    .tm-kpis > div { border: 1px solid rgba(148,163,184,.25); border-radius: 12px; padding: 9px 11px; display: flex; flex-direction: column; gap: 2px; }
    .tm-kpis small { color: var(--tx-mute); font-size: .74rem; }
    .tm-kpis b { font-size: 1.25rem; color: var(--tx-1); font-variant-numeric: tabular-nums; }
    .tm-kpis small.up { color: #22c55e; } .tm-kpis small.down { color: #f97316; }
    .tm-chart-w { border: 1px solid rgba(148,163,184,.25); border-radius: 12px; padding: 10px 12px; }
    .tm-leg { font-size: .78rem; color: var(--tx-2); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
    .tm-leg span { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
    .tm-leg .k1 { background: var(--accent); } .tm-leg .k2 { background: #94a3b8; margin-left: 8px; }
    .tm-leg em { color: var(--tx-mute); font-style: normal; margin-left: auto; }
    .tm-chart { width: 100%; max-width: 680px; height: auto; max-height: 200px; display: block; margin: 4px auto 0; }
    .tm-chart .tm-b1 { fill: var(--accent); } .tm-chart .tm-b2 { fill: #94a3b8; }
    .tm-chart .tm-grid { stroke: rgba(148,163,184,.22); stroke-width: 1; }
    .tm-chart .tm-ax { fill: var(--tx-mute); font-size: 10px; font-family: inherit; }
    .tm-frase { border-left: 3px solid var(--accent); padding: 6px 10px; display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
    .tm-frase p { margin: 0; font-size: .88rem; color: var(--tx-2); }
    @media (max-width: 640px) { .tm-kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); } }`;
  document.head.appendChild(css);

  document.addEventListener("click", (e) => { if (e.target.closest?.("[data-termometro]")) { e.preventDefault(); open(); } });
  window.VVTermometro = { open, stats };
})();
