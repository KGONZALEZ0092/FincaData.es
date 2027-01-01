/* FincaData · Informe de seguimiento para el propietario de un inmueble de la cartera.
   Cada mes, qué ha hecho la agencia (visitas, envíos, cambios de precio) y cómo se mueve la competencia
   de la zona (anuncios nuevos, retirados, bajadas y días publicados), con la marca de la agencia.
   Los datos de mercado son precios pedidos en anuncios (Landerist, CC BY 4.0), no precios de venta. */
(function () {
  "use strict";
  const DAY = 86400000;
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const int = (n) => Number(n).toLocaleString("es-ES", { useGrouping: "always", maximumFractionDigits: 0 });
  const eur = (n) => `${int(n)} €`;
  const dec = (v, n = 1) => (Math.round(v * 10 ** n) / 10 ** n).toFixed(n).replace(".", ",");
  const median = (a) => { const v = a.filter(Number.isFinite).sort((x, y) => x - y); if (!v.length) return null; const m = v.length >> 1; return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2; };
  const P = () => window.VVPro?._p;
  // Webs de bancos y servicers: suelen vender pisos ocupados o sin visita, a precios que no son comparables
  const BANCOS = /(^|\.)(alisedainmobiliaria\.com|aliseda\.es|hipoges\.com|servihabitat\.com|solvia\.es|haya\.es|hayarealestate\.com|altamirainmuebles\.com|anticipa\.com|casaktua\.com|bbvavivienda\.com|inmuebles\.bancosantander\.es|diglo\.com|uci\.com|aktua\.es|sareb\.es|divarian\.com|tuinmueble\.bancsabadell\.com|inmobiliariacajamar\.es|bankinter\.com)$/i;
  const V = () => window.VV || {};
  const fecha = (t) => new Date(t).toLocaleDateString("es-ES", { day: "numeric", month: "short" });
  const KIND = { visita: "Visita", hoja: "Hoja de visita firmada", email: "Ficha enviada a un comprador", informe: "Informe enviado", precio: "Cambio de precio",
    estado: "Cambio de estado", documento: "Documento preparado", venta: "Venta", captacion: "Captación" };
  // Solo estos tipos salen en el informe; las notas internas y los datos de compradores, nunca
  const PUBLIC = new Set(["visita", "hoja", "email", "precio", "estado", "documento"]);

  /** Reúne la actividad de la agencia y la competencia de la zona para un inmueble. */
  async function collect(prop, events, days) {
    const now = Date.now(), from = now - days * DAY;
    const evs = (events || []).filter((e) => e.property_id === prop.id && Date.parse(e.at) >= from && Date.parse(e.at) <= now && PUBLIC.has(e.kind))
      .sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
    const count = (k) => evs.filter((e) => e.kind === k).length;
    const price = +prop.price || null, sup = +prop.sup || null;
    const own = { price, sup, pm2: price && sup ? price / sup : null,
      days: prop.created_at ? Math.max(0, Math.round((now - Date.parse(prop.created_at)) / DAY)) : null };
    const mk = { ok: false };
    const O = window.VVOferta, lat = +prop.lat, lng = +prop.lng;
    if (O && Number.isFinite(lat) && lat && Number.isFinite(lng)) {
      await Promise.race([O.ensure(lat, lng, 2), new Promise((r) => setTimeout(r, 6000))]).catch(() => {});
      // Parecidas: viviendas en venta con ±25 % de superficie
      const sim = (l) => (sup ? l.filter((x) => x.area >= sup * 0.75 && x.area <= sup * 1.25) : l).filter((x) => !BANCOS.test(x.host || ""));
      let list = sim(O.near(lat, lng, { op: "comprar", maxKm: 1, limit: 800, retired: true, strict: true, area: sup || null }));
      // Con pocos parecidos, se amplía a 2 km
      if (list.filter((x) => !x.retired).length < 6) list = sim(O.near(lat, lng, { op: "comprar", maxKm: 2, limit: 1200, retired: true, strict: true, area: sup || null }));
      const act = list.filter((x) => !x.retired && x.price > 1000);
      const inPer = (t) => t && Date.parse(t) >= from;
      const nuevos = list.filter((x) => inPer(x.since));
      const retir = list.filter((x) => x.retired && inPer(x.until));
      const bajadas = act.filter((x) => x.drop > 0);
      mk.ok = act.length + retir.length > 0;
      mk.radio = list.some((x) => x.km > 1) ? 2 : 1;
      mk.act = act.length;
      mk.pm2 = median(act.map((x) => x.pm2));
      mk.dias = median(act.map((x) => x.days));
      mk.nuevos = nuevos.length;
      mk.retir = retir.length;
      mk.retirDias = median(retir.map((x) => x.days));
      mk.retirPm2 = median(retir.map((x) => x.pm2));
      mk.bajadas = bajadas.length;
      mk.bajadaMed = median(bajadas.map((x) => x.drop));
      mk.cercanos = act.slice().sort((a, b) => a.km - b.km).slice(0, 8);
    }
    return { prop, days, from, now, evs, n: { visitas: count("visita"), hojas: count("hoja"), envios: count("email") }, own, mk };
  }

  /** Lectura del mercado en frases neutras y orientativas. */
  function lectura(d) {
    const t = [], { own, mk, n } = d;
    if (mk.ok && own.pm2 && mk.pm2) {
      const dif = (own.pm2 / mk.pm2 - 1) * 100;
      if (dif > 8) t.push(`Su precio por metro cuadrado (${eur(Math.round(own.pm2))}/m²) está un ${dec(dif, 0)} % por encima de la mediana de las viviendas parecidas en venta en la zona (${eur(Math.round(mk.pm2))}/m²). Los compradores comparan precios: un precio por encima de la zona suele traducirse en menos visitas.`);
      else if (dif < -8) t.push(`Su precio por metro cuadrado (${eur(Math.round(own.pm2))}/m²) está un ${dec(-dif, 0)} % por debajo de la mediana de las viviendas parecidas en venta (${eur(Math.round(mk.pm2))}/m²), lo que le da ventaja frente a la competencia.`);
      else t.push(`Su precio por metro cuadrado (${eur(Math.round(own.pm2))}/m²) está en línea con la mediana de las viviendas parecidas en venta en la zona (${eur(Math.round(mk.pm2))}/m²).`);
      if (dif > 8 && own.sup) t.push(`Como referencia, un precio en la mediana de la zona serían unos ${eur(Math.round((mk.pm2 * own.sup) / 1000) * 1000)}. Es una estimación orientativa a partir de precios pedidos, no una tasación.`);
    }
    if (mk.ok && mk.retir) t.push(`En este periodo se ${mk.retir === 1 ? "ha retirado 1 anuncio parecido" : `han retirado ${int(mk.retir)} anuncios parecidos`}${mk.retirDias != null ? `, tras ${int(mk.retirDias)} días publicados de mediana` : ""}${mk.retirPm2 ? ` y con un precio pedido mediano de ${eur(Math.round(mk.retirPm2))}/m²` : ""}. Muchos corresponden a ventas, aunque algunos pueden haberse retirado sin vender.`);
    if (mk.ok && mk.nuevos) t.push(`${mk.nuevos === 1 ? "Ha salido 1 anuncio nuevo parecido" : `Han salido ${int(mk.nuevos)} anuncios nuevos parecidos`} en la zona: ${mk.nuevos > mk.retir * 1.3 ? "la competencia aumenta" : mk.nuevos < mk.retir * 0.7 ? "salen menos de los que se retiran, así que la oferta se reduce" : "la competencia se mantiene"}.`);
    if (mk.ok && mk.bajadas) t.push(`${int(mk.bajadas)} de las ${int(mk.act)} viviendas parecidas en venta ${mk.bajadas === 1 ? "ha" : "han"} bajado su precio${mk.bajadaMed ? `, un ${dec(mk.bajadaMed)} % de mediana` : ""}.`);
    if (own.days != null && mk.dias != null) t.push(own.days > mk.dias * 1.2 ? `Su vivienda lleva ${int(own.days)} días a la venta, más que la mediana de la zona (${int(mk.dias)} días).` : `Su vivienda lleva ${int(own.days)} días a la venta; la mediana de la zona es de ${int(mk.dias)} días.`);
    if (!n.visitas && d.days >= 30) t.push("No ha habido visitas en este periodo. Conviene revisar juntos el precio, las fotos o la descripción del anuncio.");
    return t;
  }

  function buildHtml(d, opt) {
    const p = P(), ag = p?.getAgent?.() || {};
    const brand = p?.currentPlan?.() !== "free" && (ag.name || ag.agency);
    const color = brand && /^#[0-9a-f]{6}$/i.test(ag.color) ? ag.color : p?.VV_GREEN || "#15803d";
    const { prop, own, mk, n } = d;
    const month = new Date().toLocaleDateString("es-ES", { month: "long", year: "numeric" });
    const kp = [
      own.price ? [eur(own.price), "Precio actual"] : null,
      own.pm2 ? [`${eur(Math.round(own.pm2))}/m²`, "Precio por m²"] : null,
      own.days != null ? [`${int(own.days)} días`, "A la venta con nosotros"] : null,
      [int(n.visitas), `Visitas en ${d.days} días`]
    ].filter(Boolean);
    const sec = (k, html) => (opt.sec[k] ? html : "");
    const filas = d.evs.map((e) => `<tr><td>${esc(fecha(e.at))}</td><td>${esc(KIND[e.kind] || e.kind)}</td><td>${["precio", "estado"].includes(e.kind) ? esc(e.title || "") : ""}</td></tr>`).join("");
    const comps = (mk.cercanos || []).map((x) => `<tr><td>${esc(x.title || x.type || "Vivienda")}${x.town ? `<br><small>${esc(x.town)}</small>` : ""}</td><td class="r">${x.area ? `${int(x.area)} m²` : "—"}</td><td class="r">${eur(x.price)}${x.drop ? `<br><small>−${dec(x.drop)} %</small>` : ""}</td><td class="r">${x.pm2 ? int(Math.round(x.pm2)) : "—"}</td><td class="r">${x.days != null ? int(x.days) : "—"}</td><td class="r">${x.km < 1 ? `${int(Math.round(x.km * 1000))} m` : `${dec(x.km)} km`}${x.approx ? "*" : ""}</td></tr>`).join("");
    const txt = lectura(d);
    const coment = String(opt.comment || "").trim();
    return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Informe de su inmueble · ${esc(prop.address || "")} · ${esc(month)}</title><style>
      @page { size: A4; margin: 14mm 14mm 16mm; } * { box-sizing: border-box; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
      body { margin: 0; font-family: "Plus Jakarta Sans", Arial, sans-serif; color: #0f172a; font-size: 10.5pt; line-height: 1.45; }
      .wrap { max-width: 182mm; margin: 0 auto; }
      .hd { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; border-bottom: 2px solid ${color}; padding-bottom: 8px; }
      .hd b { color: ${color}; font-size: 15pt; } .hd img { max-height: 15mm; max-width: 48mm; display: block; margin-bottom: 4px; }
      .ct { font-size: 8.5pt; color: #475569; text-align: right; }
      h1 { font-size: 16pt; margin: 14px 0 2px; color: ${color}; } .sub { color: #475569; font-size: 9.5pt; margin-bottom: 10px; }
      h2 { font-size: 11pt; text-transform: uppercase; letter-spacing: .04em; color: ${color}; margin: 16px 0 6px; break-after: avoid; }
      .kp { display: grid; grid-template-columns: repeat(${kp.length}, 1fr); gap: 8px; margin-top: 8px; }
      .kp div { border: 1px solid #e2e8f0; border-radius: 8px; padding: 8px 10px; break-inside: avoid; } .kp b { display: block; font-size: 13pt; } .kp span { font-size: 8.5pt; color: #64748b; }
      table { width: 100%; border-collapse: collapse; font-size: 9pt; } th { text-align: left; font-size: 8pt; color: #64748b; font-weight: 600; border-bottom: 1px solid #cbd5e1; padding: 4px 6px; }
      td { border-bottom: 1px solid #eef2f7; padding: 4px 6px; vertical-align: top; } tr { break-inside: avoid; } .r { text-align: right; white-space: nowrap; } small { color: #64748b; }
      .grid { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; } .grid div { background: #f8fafc; border-radius: 8px; padding: 8px 10px; break-inside: avoid; } .grid b { display: block; font-size: 12pt; } .grid span { font-size: 8.5pt; color: #64748b; }
      ul { margin: 4px 0 0; padding-left: 18px; } li { margin-bottom: 4px; }
      .nota { border-left: 3px solid ${color}; background: #f8fafc; padding: 8px 12px; border-radius: 0 8px 8px 0; white-space: pre-wrap; break-inside: avoid; }
      .empty { color: #64748b; font-size: 9.5pt; }
      .ft { margin-top: 18px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 7.5pt; color: #64748b; }
    </style></head><body><div class="wrap">
      <div class="hd"><div>${brand && ag.logo ? `<img src="${esc(ag.logo)}" alt="">` : ""}<b>${esc(brand ? ag.agency || ag.name : "FincaData")}</b></div>
        <div class="ct">${esc([brand && ag.agency && ag.name ? ag.name : "", ag.phone, ag.email, ag.web].filter(Boolean).join(" · "))}</div></div>
      <h1>Informe de seguimiento de su inmueble</h1>
      <div class="sub">${esc(prop.address || "Inmueble")}${prop.municipio ? `, ${esc(prop.municipio)}` : ""} · ${esc(month)}${prop.owner_name ? ` · Para ${esc(prop.owner_name)}` : ""}</div>
      <div class="kp">${kp.map(([v, l]) => `<div><b>${esc(v)}</b><span>${esc(l)}</span></div>`).join("")}</div>
      ${sec("actividad", `<h2>Lo que hemos hecho (últimos ${d.days} días)</h2>
        <div class="grid"><div><b>${int(n.visitas)}</b><span>Visitas</span></div><div><b>${int(n.hojas)}</b><span>Hojas de visita firmadas</span></div><div><b>${int(n.envios)}</b><span>Fichas enviadas a compradores</span></div></div>
        ${filas ? `<table style="margin-top:8px"><tr><th>Fecha</th><th>Acción</th><th>Detalle</th></tr>${filas}</table>` : `<p class="empty">No hay acciones registradas en este periodo.</p>`}`)}
      ${sec("mercado", mk.ok ? `<h2>Cómo se mueve la zona (viviendas parecidas a menos de ${mk.radio} km)</h2>
        <div class="grid">
          <div><b>${int(mk.act)}</b><span>En venta ahora</span></div>
          <div><b>${mk.pm2 ? `${eur(Math.round(mk.pm2))}/m²` : "—"}</b><span>Precio pedido mediano</span></div>
          <div><b>${mk.dias != null ? `${int(mk.dias)} días` : "—"}</b><span>Publicadas de mediana</span></div>
          <div><b>${int(mk.nuevos)}</b><span>Anuncios nuevos en ${d.days} días</span></div>
          <div><b>${int(mk.retir)}</b><span>Retirados en ${d.days} días</span></div>
          <div><b>${int(mk.bajadas)}</b><span>Han bajado el precio${mk.bajadaMed ? ` (−${dec(mk.bajadaMed)} %)` : ""}</span></div>
        </div>` : `<h2>Cómo se mueve la zona</h2><p class="empty">No hay suficientes anuncios parecidos cerca para comparar.</p>`)}
      ${sec("competencia", mk.ok && comps ? `<h2>La competencia más cercana</h2>
        <table><tr><th>Vivienda</th><th class="r">Superficie</th><th class="r">Precio</th><th class="r">€/m²</th><th class="r">Días</th><th class="r">Distancia</th></tr>${comps}</table>
        ${(mk.cercanos || []).some((x) => x.approx) ? `<p class="empty" style="font-size:8pt;margin-top:4px">* Ubicación aproximada publicada por el anunciante.</p>` : ""}` : "")}
      ${sec("lectura", txt.length ? `<h2>Nuestra lectura</h2><ul>${txt.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>` : "")}
      ${coment ? `<h2>Comentario de su agente</h2><div class="nota">${esc(coment)}</div>` : ""}
      <div class="ft">Datos de mercado: precios pedidos en anuncios de webs de inmobiliarias (Landerist, CC BY 4.0), no precios de venta. No se cuentan los pisos de bancos y servicers, que suelen venderse ocupados o sin visita. La actividad es la registrada por la agencia.
        Las cifras son orientativas y no constituyen una tasación. Informe preparado con FincaData (fincadata.es).</div>
    </div></body></html>`;
  }

  function resumenTexto(d) {
    const { prop, n, mk, own } = d;
    const l = [`Hola${prop.owner_name ? ` ${String(prop.owner_name).split(" ")[0]}` : ""}, le paso el resumen de su vivienda${prop.address ? ` en ${prop.address}` : ""} de los últimos ${d.days} días:`,
      `· Visitas: ${int(n.visitas)}${n.envios ? ` · fichas enviadas a compradores: ${int(n.envios)}` : ""}`];
    if (mk.ok) {
      l.push(`· En la zona hay ${int(mk.act)} viviendas parecidas en venta${mk.pm2 ? `, a ${eur(Math.round(mk.pm2))}/m² de mediana` : ""}${own.pm2 ? ` (la suya, ${eur(Math.round(own.pm2))}/m²)` : ""}.`);
      l.push(`· Este periodo han salido ${int(mk.nuevos)} anuncios nuevos y se han retirado ${int(mk.retir)}; ${int(mk.bajadas)} ${mk.bajadas === 1 ? "ha" : "han"} bajado el precio.`);
    }
    l.push("Le envío el informe completo. ¿Lo comentamos?");
    return l.join("\n");
  }

  async function open(prop, events) {
    const p = P(), ui = window.VVPro?._ui;
    if (!p || !ui) return;
    const box = ui.openModal(`${ui.head("📧 Informe al propietario", esc(prop.address || "Inmueble de tu cartera"))}
      <div class="pro-body"><div class="of-item">
        <div class="of-item-meta">Un resumen para enviar al propietario cada mes: lo que ha hecho la agencia y cómo se mueve la competencia. Nunca incluye tus notas internas ni los nombres de los compradores.</div>
        <label class="pro-label" style="margin-top:10px;">Periodo
          <select class="pro-input" id="owDays" style="max-width:200px;"><option value="30">Últimos 30 días</option><option value="60">Últimos 60 días</option><option value="90">Últimos 90 días</option></select></label>
        <div style="display:flex;flex-wrap:wrap;gap:6px 16px;margin-top:10px;">
          ${[["actividad", "Lo que hemos hecho"], ["mercado", "Cómo se mueve la zona"], ["competencia", "La competencia más cercana"], ["lectura", "Nuestra lectura"]].map(([k, l]) => `<label class="set-switch" style="gap:6px;"><input type="checkbox" data-owsec="${k}" checked/> <span>${esc(l)}</span></label>`).join("")}
        </div>
        <label class="pro-label" style="margin-top:10px;">Comentario para el propietario (opcional)
          <textarea class="pro-input" id="owCom" rows="4" placeholder="Ej.: Esta semana hemos tenido dos visitas con interés real. Le propongo revisar juntos el precio el jueves."></textarea></label>
        <div class="pro-muted" id="owStat" style="margin-top:6px;">Calculando la actividad y la competencia…</div>
        <div class="of-item-actions" style="margin-top:10px;">
          <button type="button" class="pro-btn primary" id="owPrint">🖨️ Ver e imprimir el informe</button>
          <button type="button" class="pro-btn sm ghost" id="owWa">💬 Enviar resumen por WhatsApp</button>
          <button type="button" class="pro-btn sm ghost" id="owMail">✉️ Por email</button>
        </div>
      </div></div>`);
    let d = null;
    const load = async () => {
      const st = box.querySelector("#owStat");
      st.textContent = "Calculando la actividad y la competencia…";
      d = await collect(prop, events, +box.querySelector("#owDays").value || 30);
      st.textContent = d.mk.ok
        ? `${int(d.n.visitas)} visitas registradas · ${int(d.mk.act)} viviendas parecidas en venta cerca · ${int(d.mk.nuevos)} nuevas y ${int(d.mk.retir)} retiradas en el periodo.`
        : `${int(d.n.visitas)} visitas registradas · no hay suficientes anuncios parecidos cerca${!(+prop.lat) ? " (el inmueble no tiene ubicación en el mapa)" : ""}.`;
    };
    const opts = () => ({ comment: box.querySelector("#owCom").value, sec: Object.fromEntries([...box.querySelectorAll("[data-owsec]")].map((c) => [c.dataset.owsec, c.checked])) });
    const mark = (via) => window.VVPro?.logEvent?.({ kind: "informe", property_id: prop.id, title: `Informe al propietario (${via})`, text: `Periodo: últimos ${d?.days || 30} días` });
    box.querySelector("#owDays").addEventListener("change", load);
    box.querySelector("#owPrint").addEventListener("click", async () => {
      const win = window.open("", "_blank");
      if (!win) { V().showToast?.("Permite las ventanas emergentes para ver el informe"); return; }
      win.document.write(`<p style="font-family:sans-serif;padding:20px;">Preparando el informe…</p>`);
      if (!d) await load();
      p.printInWindow(win, buildHtml(d, opts()));
      mark("PDF");
    });
    const text = async () => { if (!d) await load(); const c = opts().comment.trim(); return resumenTexto(d) + (c ? `\n\n${c}` : ""); };
    box.querySelector("#owWa").addEventListener("click", async () => {
      const phone = String(prop.owner_phone || "").replace(/\D/g, "");
      const num = phone.length === 9 ? `34${phone}` : phone;
      window.open(`https://wa.me/${num}?text=${encodeURIComponent(await text())}`, "_blank", "noopener");
      mark("WhatsApp");
    });
    box.querySelector("#owMail").addEventListener("click", async () => {
      location.href = `mailto:?subject=${encodeURIComponent(`Seguimiento de su vivienda${prop.address ? ` · ${prop.address}` : ""}`)}&body=${encodeURIComponent(await text())}`;
      mark("email");
    });
    load();
  }

  /** Inmuebles en venta sin informe al propietario en los últimos 30 días (para la campana de avisos). */
  function pendientes(props, events) {
    const lim = Date.now() - 30 * DAY;
    return (props || []).filter((p) => ["encargo", "en_venta", "reservado"].includes(p.status)).filter((p) => {
      const last = Math.max(0, ...(events || []).filter((e) => e.property_id === p.id && e.kind === "informe" && /propietario/i.test(e.title || "")).map((e) => Date.parse(e.at) || 0));
      const alta = Date.parse(p.created_at || "") || 0;
      return last < lim && alta < lim;
    });
  }

  window.VVPropietario = { open, pendientes, _t: { collect, lectura, buildHtml, resumenTexto } };
})();
