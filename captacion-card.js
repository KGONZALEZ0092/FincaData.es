// =====================================================================
// FincaData · Tarjeta «Oportunidad de captación» en la ficha de la parcela
// ---------------------------------------------------------------------
// Con el motor de anuncios (config.motorApiUrl): anuncios cuya parcela probable es esta, con
// particular/agencia, bajadas, días en el mercado, nº de agencias, selector de las 3 parcelas
// candidatas y desbloqueo auditado del teléfono (RGPD) con guion de llamada.
// Sin motor: los anuncios de Landerist a pocos metros de la parcela (sin particulares ni teléfonos).
// =====================================================================
(() => {
  const V = () => window.VV;
  const CFG = () => window.FINCADATA_CONFIG || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const eur = (n) => (n ? `${Math.round(n).toLocaleString("es-ES")} €` : "—");
  const keur = (n) => (n >= 1e6 ? `${(n / 1e6).toLocaleString("es-ES", { maximumFractionDigits: 2 })} M€` : `${Math.round(n / 1000)}k`);
  const RADIO_M = 70;           // anuncios de Landerist a esta distancia cuentan como «en la parcela»
  let seq = 0, highlight = null, lastKey = "";

  const css = `
  .cap-card { margin: 10px 0 12px; border: 1px solid color-mix(in srgb, var(--accent) 45%, transparent); border-radius: 14px;
    background: color-mix(in srgb, var(--accent) 7%, var(--bg-card, #0f172a)); padding: 12px 12px 10px; }
  .cap-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 8px; }
  .cap-head h4 { margin: 0; font-size: .95rem; font-weight: 800; color: var(--tx-1); }
  .cap-src { font-size: .72rem; color: var(--tx-mute); }
  .cap-badges { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 10px; }
  .cap-b { display: inline-flex; align-items: center; gap: 5px; font-size: .78rem; font-weight: 700; padding: 4px 9px; border-radius: 999px;
    background: color-mix(in srgb, var(--tx-1) 7%, transparent); color: var(--tx-1); border: 1px solid color-mix(in srgb, var(--tx-1) 12%, transparent); }
  .cap-b.ok { background: rgba(34,197,94,.14); border-color: rgba(34,197,94,.4); color: #4ade80; }
  .cap-b.down { background: rgba(59,130,246,.14); border-color: rgba(59,130,246,.4); color: #93c5fd; }
  .cap-b.hot { background: rgba(245,158,11,.14); border-color: rgba(245,158,11,.45); color: #fbbf24; }
  html[data-theme="light"] .cap-b.ok { color: #15803d; } html[data-theme="light"] .cap-b.down { color: #1d4ed8; } html[data-theme="light"] .cap-b.hot { color: #b45309; }
  .cap-sub { font-size: .74rem; font-weight: 700; color: var(--tx-mute); text-transform: uppercase; letter-spacing: .04em; margin: 8px 0 5px; }
  .cap-cands { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
  .cap-cand { text-align: left; border-radius: 10px; padding: 7px 8px; border: 1px solid color-mix(in srgb, var(--tx-1) 14%, transparent);
    background: transparent; color: var(--tx-1); cursor: pointer; min-height: 44px; font: inherit; }
  .cap-cand b { display: block; font-size: .95rem; } .cap-cand span { display: block; font-size: .7rem; color: var(--tx-mute); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .cap-cand[aria-pressed="true"] { border-color: var(--accent); box-shadow: inset 0 0 0 1px var(--accent); }
  .cap-cand.here b::after { content: " · esta"; font-size: .7rem; color: var(--accent); }
  .cap-list { display: grid; gap: 6px; }
  .cap-ad { display: grid; grid-template-columns: 1fr auto; gap: 4px 8px; align-items: center; padding: 7px 9px; border-radius: 10px;
    background: color-mix(in srgb, var(--tx-1) 4%, transparent); }
  .cap-ad-t { font-size: .84rem; font-weight: 700; color: var(--tx-1); } .cap-ad-m { font-size: .74rem; color: var(--tx-mute); grid-column: 1 / -1; }
  .cap-ad a { font-size: .78rem; color: var(--accent); font-weight: 700; text-decoration: none; }
  .cap-actions { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 10px; }
  .cap-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; min-height: 40px; padding: 8px 12px; border-radius: 10px;
    border: 1px solid color-mix(in srgb, var(--tx-1) 16%, transparent); background: transparent; color: var(--tx-1); font: inherit; font-size: .84rem; font-weight: 700; cursor: pointer; }
  a.cap-btn { text-decoration: none; }
  .cap-btn.primary { background: var(--accent); border-color: var(--accent); color: #052e16; }
  .cap-btn:focus-visible, .cap-cand:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  .cap-note { font-size: .72rem; color: var(--tx-mute); margin-top: 8px; line-height: 1.45; }
  .cap-legal { font-size: .82rem; line-height: 1.5; color: var(--tx-2); } .cap-legal ul { margin: 6px 0 8px 18px; padding: 0; }
  .cap-phone { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 1.5rem; font-weight: 800; letter-spacing: .02em; color: var(--tx-1); margin: 4px 0 8px; }
  .cap-script { white-space: pre-wrap; font-size: .86rem; line-height: 1.55; background: color-mix(in srgb, var(--tx-1) 5%, transparent);
    border-radius: 10px; padding: 10px 12px; color: var(--tx-1); }
  .cap-err { color: #f87171; font-size: .82rem; margin-top: 6px; }
  `;

  function ensureCss() {
    if (document.getElementById("capCss")) return;
    const st = document.createElement("style");
    st.id = "capCss"; st.textContent = css; document.head.appendChild(st);
  }

  function box() {
    let el = document.getElementById("capCard");
    if (!el) {
      const anchor = document.getElementById("catBasicBlock");
      if (!anchor) return null;
      el = document.createElement("section");
      el.id = "capCard"; el.className = "cap-card"; el.hidden = true; el.setAttribute("aria-label", "Oportunidad de captación");
      anchor.parentNode.insertBefore(el, anchor);
    }
    return el;
  }

  // ---------------------------------------------------------------- datos
  async function token() {
    const sb = V()?.sb;
    if (!sb?.auth) return "";
    const { data } = await sb.auth.getSession();
    return data?.session?.access_token || "";
  }

  async function api(path, opts = {}) {
    const base = (CFG().motorApiUrl || "").replace(/\/$/, "");
    const r = await fetch(base + path, { ...opts, headers: { "Content-Type": "application/json", Authorization: `Bearer ${await token()}`, ...(opts.headers || {}) } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok) throw Object.assign(new Error(j.detail || `Error ${r.status}`), { status: r.status });
    return j;
  }

  function median(a) {
    const s = a.filter((x) => Number.isFinite(x)).sort((x, y) => x - y);
    return s.length ? s[Math.floor(s.length / 2)] : null;
  }

  // Contexto de la zona para el guion: precio pedido y días publicados medianos en 1 km (Landerist)
  function zona(lat, lng) {
    const O = window.VVOferta;
    if (!O) return {};
    const items = (O.near(lat, lng, { op: "comprar", maxKm: 1, limit: 400, retired: false, strict: true }) || []).filter((x) => x.area > 25);
    return { pm2: median(items.map((x) => x.pm2)), dias: median(items.map((x) => x.days)), n: items.length };
  }

  function desdeLanderist(st) {
    const O = window.VVOferta;
    if (!O) return [];
    const all = [];
    for (const op of ["comprar", "alquilar"]) {
      (O.near(st.lat, st.lng, { op, maxKm: 0.2, limit: 60, retired: false, strict: false, kind: "home" }) || [])
        .filter((x) => x.km * 1000 <= (x.approx ? RADIO_M * 1.6 : RADIO_M)).forEach((x) => all.push(x));
    }
    return all.sort((a, b) => (a.days ?? 9999) - (b.days ?? 9999));
  }

  // ---------------------------------------------------------------- pintar
  function badges(b) {
    const out = [];
    if (b.particular) out.push(`<span class="cap-b ok">🟢 Particular directo${b.hace ? ` · ${esc(b.hace)}` : ""}</span>`);
    if (b.bajada) out.push(`<span class="cap-b down">📉 Bajada ${esc(b.bajada.pct)} % (${esc(keur(b.bajada.antes))} → ${esc(keur(b.bajada.ahora))})</span>`);
    if (b.dias != null) out.push(`<span class="cap-b${b.dias >= 150 ? " hot" : ""}">⏳ ${esc(b.dias)} días en mercado</span>`);
    if (b.agencias) out.push(`<span class="cap-b">🏢 En ${esc(b.agencias)} ${b.agencias === 1 ? "agencia" : "agencias"}</span>`);
    return out.join("");
  }

  function hace(min) {
    if (min == null) return "";
    if (min < 60) return `hace ${Math.max(1, Math.round(min))} min`;
    if (min < 60 * 48) return `hace ${Math.round(min / 60)} h`;
    return `hace ${Math.round(min / 1440)} días`;
  }

  function candHtml(cands, rcActual) {
    if (!cands?.length) return "";
    return `<div class="cap-sub">Parcela probable del anuncio</div>
      <div class="cap-cands" role="group" aria-label="Parcelas candidatas">${cands.slice(0, 3).map((c, i) => `
        <button type="button" class="cap-cand${c.refcat === rcActual ? " here" : ""}" data-cand="${i}" aria-pressed="${i === 0}"
          title="${esc((c.motivos || []).join(" · "))}">
          <b>${esc(c.confianza)} %</b><span>${esc(c.direccion || c.refcat)}</span><span>${c.anyo_constr ? `${esc(c.anyo_constr)} · ` : ""}${c.plantas ? `${esc(c.plantas)} pl.` : ""}</span>
        </button>`).join("")}</div>`;
  }

  function render(el, m) {
    const st = V().state;
    el.innerHTML = `
      <div class="cap-head"><h4>🎯 Oportunidad de captación</h4><span class="cap-src">${esc(m.fuente)}</span></div>
      <div class="cap-badges">${badges(m.badges)}</div>
      ${candHtml(m.cands, (st.rc || "").slice(0, 14))}
      <div class="cap-sub">${m.anuncios.length === 1 ? "Anuncio" : `${m.anuncios.length} anuncios`}</div>
      <div class="cap-list">${m.anuncios.slice(0, 4).map((a) => `
        <div class="cap-ad">
          <div class="cap-ad-t">${esc(eur(a.precio))}${a.op === "alquilar" ? "/mes" : ""} · ${esc(a.titulo)}</div>
          ${a.url ? `<a href="${esc(a.url)}" target="_blank" rel="noopener">Ver anuncio ↗</a>` : "<span></span>"}
          <div class="cap-ad-m">${esc(a.meta)}</div>
        </div>`).join("")}</div>
      <div class="cap-actions">
        ${m.desbloqueable ? `<button type="button" class="cap-btn primary" data-cap="unlock">🔒 Desbloquear teléfono (verificado RGPD)</button>` : ""}
        <button type="button" class="cap-btn" data-cap="script">📞 Guion de llamada</button>
        <button type="button" class="cap-btn" data-cap="dossier">📄 Dossier para el propietario</button>
      </div>
      <div class="cap-note">${esc(m.nota)}</div>`;
    el.hidden = false;
    el.querySelectorAll("[data-cand]").forEach((b) => b.addEventListener("click", () => {
      el.querySelectorAll("[data-cand]").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
      resaltar(m.cands[+b.dataset.cand], true);
    }));
    el.querySelector('[data-cap="unlock"]')?.addEventListener("click", () => abrirDesbloqueo(m));
    el.querySelector('[data-cap="script"]')?.addEventListener("click", () => abrirGuion(m, null));
    el.querySelector('[data-cap="dossier"]')?.addEventListener("click", abrirDossier);
    if (m.cands?.length) resaltar(m.cands[0], false);
  }

  // Ilumina la parcela candidata en el mapa (polígono si el municipio está descargado; si no, un círculo)
  function resaltar(c, centrar) {
    const map = V()?.map;
    if (!map || !c || !window.L) return;
    if (highlight) { map.removeLayer(highlight); highlight = null; }
    const color = getComputedStyle(document.body).getPropertyValue("--accent").trim() || "#4ade80";
    const p = window.VVCatLocal?.parcel?.(c.refcat);
    highlight = p?.polygons?.length
      ? L.polygon(p.polygons, { color, weight: 3, fillOpacity: 0.18, dashArray: "6 4" })
      : L.circle([c.lat, c.lng], { radius: 16, color, weight: 3, fillOpacity: 0.2, dashArray: "6 4" });
    highlight.bindTooltip(`${c.confianza} % · ${c.direccion || c.refcat}`, { sticky: true }).addTo(map);
    if (centrar) map.flyTo([c.lat, c.lng], Math.max(map.getZoom(), 18), { duration: 0.6 });
  }

  // ---------------------------------------------------------------- carga
  async function cargar() {
    const el = box();
    const st = V()?.state;
    if (!el || !st) return;
    const rc = (st.rc || "").slice(0, 14);
    const key = `${rc}|${(+st.lat).toFixed(5)},${(+st.lng).toFixed(5)}`;
    if (!rc || !st.lat) { el.hidden = true; return; }
    if (key === lastKey) return;
    lastKey = key;
    const my = ++seq;
    if (highlight && V().map) { V().map.removeLayer(highlight); highlight = null; }
    let m = null;
    if (CFG().motorApiUrl && V().user) {
      try {
        const rows = await api(`/api/v1/captacion/por-parcela/${encodeURIComponent(rc)}`);
        if (rows.length) m = await desdeMotor(rows[0], rows.length);
      } catch (_) { /* el motor no responde: se usa Landerist */ }
    }
    if (!m) {
      await window.VVOferta?.ensure?.(+st.lat, +st.lng, 1.5).catch?.(() => {});
      m = desdeLanderistModelo(st);
    }
    if (my !== seq) return;
    if (!m) { el.hidden = true; el.innerHTML = ""; return; }
    render(el, m);
  }

  async function desdeMotor(i, total) {
    let det = i;
    try { det = await api(`/api/v1/inmuebles/${i.id}`); } catch (_) {}
    const v = det.ultima_variacion;
    const anuncios = (det.anuncios || []).filter((a) => a.estado === "activo").map((a) => ({
      id: a.id, precio: a.precio, op: det.operacion === "alquiler" ? "alquilar" : "comprar", url: a.url, contacto: a.contacto_disponible,
      titulo: a.tipo_anunciante === "particular" ? "Particular" : a.nombre_agencia || a.fuente,
      meta: `${det.superficie_m2 ? `${Math.round(det.superficie_m2)} m² · ` : ""}${det.habitaciones ? `${det.habitaciones} hab. · ` : ""}detectado ${hace((Date.now() - Date.parse(a.primera_deteccion)) / 60000)}${a.motivo_clasificacion ? ` · ${a.motivo_clasificacion}` : ""}`
    }));
    return {
      fuente: "Motor FincaData", inmueble: det, anuncios, cands: det.candidatas_catastro || [],
      badges: { particular: det.tiene_particular, hace: hace(det.minutos_mercado), dias: det.dias_mercado,
        bajada: v && v.pct < 0 ? { pct: Math.abs(v.pct).toLocaleString("es-ES", { maximumFractionDigits: 1 }), antes: v.antes, ahora: v.ahora } : null,
        agencias: det.n_agencias || 0 },
      desbloqueable: anuncios.some((a) => a.contacto),
      nota: `Parcela probable por ubicación aproximada, superficie, planta y época${total > 1 ? ` · ${total} inmuebles anunciados apuntan a esta parcela` : ""}. Confírmala antes de llamar.`
    };
  }

  function desdeLanderistModelo(st) {
    const items = desdeLanderist(st);
    if (!items.length) return null;
    const hosts = new Set(items.map((x) => x.host));
    const drop = items.find((x) => x.drop > 0);
    const viejo = Math.max(...items.map((x) => x.days || 0));
    return {
      fuente: "Landerist · CC BY 4.0", anuncios: items.map((x) => ({
        precio: x.price, op: x.op, url: x.url, titulo: x.title,
        meta: `${x.area ? `${Math.round(x.area)} m² · ` : ""}${x.host} · ${x.days ?? "?"} días publicado · a ${Math.round(x.km * 1000)} m${x.approx ? " (ubicación aproximada)" : ""}`
      })),
      cands: [], desbloqueable: false,
      badges: { dias: viejo || null, agencias: hosts.size, bajada: drop ? { pct: drop.drop.toLocaleString("es-ES"), antes: drop.p0, ahora: drop.price } : null },
      nota: "Anuncios de webs de inmobiliarias a pocos metros de esta parcela. Los particulares y el desbloqueo de teléfono llegan con el motor de anuncios."
    };
  }

  // ---------------------------------------------------------------- guion de llamada
  function guion(m, tel) {
    const st = V().state;
    const i = m.inmueble || {};
    const ad = m.anuncios[0] || {};
    const z = zona(+st.lat, +st.lng);
    const years = (st.catastro?.units || []).map((u) => parseInt(u.ant, 10)).filter((y) => y > 1500);
    const anyo = years.length ? Math.min(...years) : null;
    const ite = st.ite;
    const calle = (st.direccion || "").split(/\s{2,}| Es:| Pl:/)[0] || "la finca";
    const l = [];
    l.push(`1. Presentación (obligatoria, art. 14 RGPD)\n«Hola, ¿hablo con el propietario del piso de ${calle}? Soy [nombre], de [agencia]. Le llamo porque vi su anuncio${m.fechaCaptura ? ` publicado el ${m.fechaCaptura}` : ""}; de ahí obtuvimos su número. Si prefiere que no le llamemos, me lo dice y no volveremos a hacerlo.»`);
    const datos = [];
    if (anyo) datos.push(`la finca es de ${anyo}${anyo < 1936 ? " (finca regia, muy buscada en la zona)" : ""}`);
    if (ite?.level === "warn") datos.push(`al edificio le toca la inspección técnica (${ite.text.toLowerCase()}): conviene tenerla al día para vender sin sorpresas`);
    if (z.pm2) datos.push(`los pisos en venta a menos de 1 km piden una mediana de ${eur(z.pm2)}/m²${i.superficie_m2 || ad.precio ? "" : ""}`);
    if (z.dias) datos.push(`y llevan unos ${Math.round(z.dias)} días publicados de mediana`);
    if (datos.length) l.push(`2. Aporte valor con datos\n«He preparado algunos datos de su inmueble: ${datos.join("; ")}.»`);
    const pm2Anuncio = ad.precio && (i.superficie_m2 || 0) > 0 ? ad.precio / i.superficie_m2 : null;
    if (pm2Anuncio && z.pm2) {
      const dif = Math.round((pm2Anuncio / z.pm2 - 1) * 100);
      l.push(`3. Precio\nSu anuncio sale a ${eur(pm2Anuncio)}/m² (${dif > 0 ? "+" : ""}${dif} % frente a la zona). ${dif > 8 ? "«Con ese precio es normal que tarde; con un buen dossier podemos justificarlo o ajustarlo.»"
        : dif < -15 ? "«Está por debajo de lo que se pide en la zona: con una buena presentación podría venderse rápido o incluso a mejor precio.»"
        : "«Está bien posicionado: el reto es llegar al comprador adecuado rápido.»"}`);
    }
    if (m.badges?.dias >= 90) l.push(`4. Tiempo en el mercado\n«Veo que lleva ${m.badges.dias} días publicado. ¿Le han llamado muchos compradores o sobre todo agencias?»`);
    l.push(`${l.length + 1}. Cierre\n«Le propongo pasar 20 minutos, ver el piso y dejarle un dossier gratuito con la ficha catastral, el estado del edificio y una valoración con comparables reales. ¿Le va mejor mañana o pasado?»`);
    if (tel) l.push(`Si dice que no quiere llamadas: «Entendido, no le volveremos a llamar.» Márcalo en FincaData (fincadata.es/privacidad).`);
    return l.join("\n\n");
  }

  function modal(html) {
    const P = window.VVPro?._ui;
    if (P?.openModal) return P.openModal(html, { wide: false });
    const d = document.createElement("dialog");
    d.innerHTML = html; document.body.appendChild(d); d.showModal();
    d.addEventListener("close", () => d.remove());
    d.querySelector("[data-pro-close]")?.addEventListener("click", () => d.close());
    return d;
  }
  const head = (t, s) => window.VVPro?._ui?.head ? window.VVPro._ui.head(t, s, "") : `<h3>${esc(t)}</h3><p>${esc(s)}</p><button data-pro-close>✕</button>`;

  function abrirGuion(m, tel) {
    const texto = guion(m, tel);
    const b = modal(`${head("📞 Guion de llamada", "Generado con los datos de FincaData de esta parcela")}
      <div class="pro-body"><div class="cap-script" id="capScript">${esc(texto)}</div>
      <div class="cap-actions"><button type="button" class="cap-btn" id="capCopyScript">📋 Copiar guion</button></div></div>`);
    b.querySelector("#capCopyScript")?.addEventListener("click", () => { navigator.clipboard?.writeText(texto); V().showToast?.("Guion copiado"); });
  }

  // ---------------------------------------------------------------- desbloqueo auditado
  function abrirDesbloqueo(m) {
    const ad = m.anuncios.find((a) => a.contacto);
    if (!ad) return;
    const b = modal(`${head("🔒 Desbloquear teléfono", "Verificado con la Lista Robinson y las oposiciones recibidas")}
      <div class="pro-body cap-legal">
        <p><strong>Vas a ver el teléfono de un particular.</strong> Lo publicó él mismo en su anuncio y solo puedes usarlo para ofrecerle tus servicios sobre <strong>este inmueble</strong>.</p>
        <ul>
          <li>Tu agencia pasa a ser corresponsable del tratamiento (contrato aceptado en Oficina → Agencia).</li>
          <li>Queda registrado: tu usuario, tu agencia, la fecha, la hora y la IP.</li>
          <li>En la primera llamada debes decirle de dónde sacaste su número y que puede oponerse (art. 14 RGPD).</li>
          <li>Si te dice que no quiere llamadas, no vuelvas a contactarle.</li>
        </ul>
        <label class="pro-check"><input type="checkbox" id="capAcepto" /> Entiendo estas condiciones y usaré el dato solo para este fin.</label>
        <div class="cap-actions"><button type="button" class="cap-btn primary" id="capGo" disabled>Desbloquear</button></div>
        <div id="capOut" aria-live="polite"></div>
      </div>`);
    const chk = b.querySelector("#capAcepto"), go = b.querySelector("#capGo"), out = b.querySelector("#capOut");
    chk.addEventListener("change", () => { go.disabled = !chk.checked; });
    go.addEventListener("click", async () => {
      go.disabled = true; go.textContent = "Comprobando…";
      try {
        const r = await api(`/api/v1/prospeccion/desbloquear-contacto/${ad.id}`, { method: "POST", body: "{}" });
        m.fechaCaptura = r.origen?.fecha_captura;
        const texto = guion(m, r.telefono);
        out.innerHTML = `
          <div class="cap-phone">${esc(r.telefono.replace(/^\+34(\d{3})(\d{3})(\d{3})$/, "+34 $1 $2 $3"))}
            <button type="button" class="cap-btn" id="capCopyTel">📋 Copiar</button>
            <a class="cap-btn" href="tel:${esc(r.telefono)}">📞 Llamar</a>
            <a class="cap-btn" href="${esc(r.whatsapp)}" target="_blank" rel="noopener">💬 WhatsApp</a></div>
          <p><strong>Cómo presentarte (obligatorio):</strong> ${esc(r.aviso_art14)}</p>
          <p class="cap-note">Origen del dato: anuncio público${r.origen?.url ? ` (${esc(new URL(r.origen.url).host)})` : ""}${r.origen?.fecha_captura ? ` · capturado el ${esc(r.origen.fecha_captura)}` : ""} · base legal: interés legítimo.</p>
          <div class="cap-sub">Guion de llamada</div><div class="cap-script">${esc(texto)}</div>`;
        go.remove(); chk.closest("label").remove();
        out.querySelector("#capCopyTel").addEventListener("click", () => { navigator.clipboard?.writeText(r.telefono); V().showToast?.("Teléfono copiado"); });
      } catch (e) {
        go.disabled = false; go.textContent = "Desbloquear";
        out.innerHTML = `<div class="cap-err">${esc(e.message)}</div>`;
      }
    });
  }

  // ---------------------------------------------------------------- dossier
  function abrirDossier() {
    const P = window.VVPro;
    if (!P?.openReport) { document.getElementById("btnInformePdf")?.click(); return; }
    Promise.resolve(P.openReport()).then(() => setTimeout(() => document.querySelector('[data-quick="capt"]')?.click(), 60));
  }

  // ---------------------------------------------------------------- arranque
  ensureCss();
  let t = null;
  const schedule = () => { clearTimeout(t); t = setTimeout(() => cargar().catch(() => {}), 350); };
  window.addEventListener("vv:parcel", schedule);
  document.addEventListener("vv:auth", () => { lastKey = ""; schedule(); });
  window.VVCaptacionCard = { reload: () => { lastKey = ""; return cargar(); }, guion };
})();
