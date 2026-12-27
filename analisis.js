/* Viviendia Data · Análisis del inmueble
   Junta los datos de la ficha en una puntuación de 0 a 100 (legal, estado físico, economía y entorno), alertas,
   riesgos según la época del edificio, coste orientativo de reforma, ayudas, seguridad (Ministerio del Interior),
   riesgo sísmico (IGN, NCSE-02 y mapa 2015), colegios cercanos y puntos para negociar. Todo orientativo. */
(function () {
  "use strict";
  const V = () => window.VV || {};
  const esc = (s) => (V().esc ? V().esc(s) : String(s ?? ""));
  const int = (n) => (V().fmtInt ? V().fmtInt(n) : String(n));
  const eur = (n) => (V().fmtEur ? V().fmtEur(n) : `${n} €`);
  const dec = (n, d = 1) => Number(n).toFixed(d).replace(".", ",");
  const IGN = "https://www.ign.es/wms-inspire/geofisica";
  const SCHOOLS_CAT = "https://analisi.transparenciacatalunya.cat/resource/kvmv-ahh4.json";
  const OVERPASS = "https://overpass-api.de/api/interpreter";
  let cache = { key: "", seismic: null, cee: null, schools: null, crime: null, demo: null };
  let crimeData = null, vteData = null, timer = null, last = null;

  const key = () => `${String(V().state?.rc || "").slice(0, 20)}@${(+V().state?.lat || 0).toFixed(5)}`;
  const latlng = () => { const st = V().state || {}; const r = st.catastro?.parcel?.ref; return r ? [r[0], r[1]] : [st.lat, st.lng]; };
  const dist = (a, b, c, d) => { const R = 6371000, toR = Math.PI / 180, x = (d - b) * toR * Math.cos(((a + c) / 2) * toR), y = (c - a) * toR; return Math.round(Math.sqrt(x * x + y * y) * R); };

  // ---------- datos externos ----------
  async function seismic(lat, lng) {
    const q = async (layer) => {
      const b = `${lat - 0.005},${lng - 0.005},${lat + 0.005},${lng + 0.005}`;
      const u = `${IGN}?service=WMS&version=1.3.0&request=GetFeatureInfo&layers=${layer}&query_layers=${layer}&crs=EPSG:4326&bbox=${b}&width=101&height=101&i=50&j=50&info_format=application/json&styles=`;
      const d = await V().catFetch(u, { timeout: 12000, retries: 1 });
      return d?.features?.[0]?.properties || null;
    };
    const [a, b] = await Promise.allSettled([q("HazardArea2002.NCSE-02"), q("HazardArea2015.PGA475_p")]);
    const ab = a.status === "fulfilled" && a.value ? parseFloat(a.value.aceleracion) : NaN;
    const pga = b.status === "fulfilled" && b.value ? parseFloat(b.value.pga0475) : NaN;
    if (a.status !== "fulfilled" && b.status !== "fulfilled") return null;
    return { ab: Number.isFinite(ab) ? ab : null, pga: Number.isFinite(pga) ? pga : null, muni: a.value?.nombre || "", ine: a.value?.ine_mun || "" };
  }
  const seisLevel = (s) => {
    if (!s) return null;
    // La norma vigente (NCSE-02) manda; el mapa de 2015 da valores algo mayores y solo se usa si falta la norma
    const v = s.ab != null ? s.ab : (s.pga || 0) * 0.8;
    return v >= 0.16 ? ["alta", "bad"] : v >= 0.08 ? ["moderada", "warn"] : v >= 0.04 ? ["baja", "ok"] : ["muy baja", "ok"];
  };
  async function ceeLetter(rc, lat, lng) {
    if (!V().inCatalonia?.(lat, lng) || !rc || !V().fetchCeeCatalonia) return null;
    try {
      const list = V().ceeLatestList(await V().fetchCeeCatalonia(rc), rc);
      if (list.length !== 1) return list.length ? { multi: list.length, letters: list.map((r) => r.qualificaci_de_consum_d).filter(Boolean) } : { none: true };
      return { letter: list[0].qualificaci_de_consum_d, kwh: list[0].energia_prim_ria_no_renovable };
    } catch { return null; }
  }
  async function crime(code) {
    if (!crimeData) crimeData = await V().fetchJsonCached(`${V().DATA_BASE}criminalidad.json`).catch(() => null);
    if (!crimeData || !code) return null;
    const m = crimeData.mun[code];
    const p = crimeData.prov[code.slice(0, 2)];
    return { m, p, meta: crimeData.meta };
  }
  const NIVEL_CAT = { einf1c: "Infantil 0-3", einf2c: "Infantil 3-6", epri: "Primaria", eso: "ESO", batx: "Bachillerato", cfpm: "FP grado medio", cfps: "FP grado superior", ee: "Educación especial", pfi: "PFI" };
  // Población y hogares: INE (Atlas de Distribución de Renta: indicadores demográficos y renta por sección censal)
  // y viviendas turísticas por municipio (INE, estadística experimental)
  async function demo(lat, lng, ine) {
    const B = V().DATA_BASE;
    const sec = await V().rentSectionAt?.(lat, lng).catch(() => null);
    const c = sec?.c && sec.c.length === 10 ? sec.c : null;
    const muni = ine || (c ? c.slice(0, 5) : null);
    const prov = (c || muni || "").slice(0, 2);
    const [d, renta] = await Promise.all([
      prov ? V().fetchJsonCached(`${B}demo_secc/${prov}.json`).catch(() => null) : null,
      V().rentaSeccionAt?.(lat, lng).catch(() => null)
    ]);
    if (!vteData) vteData = await V().fetchJsonCached(`${B}viviendas_turisticas.json`).catch(() => null);
    const out = { y: d?.y, y0: d?.y0, sec: c && d?.s?.[c] ? d.s[c] : null, mun: muni && d?.m?.[muni] ? d.m[muni] : null, mun0: muni ? d?.m0?.[muni] : null,
      renta: renta?.v ? { hogar: renta.v[0], persona: renta.v[1], y: renta.y } : null, code: c, muni,
      vte: muni && vteData?.mun?.[muni] ? { v: vteData.mun[muni], meta: vteData.meta, prov: vteData.prov?.[prov] } : (vteData ? { v: null, meta: vteData.meta, prov: vteData.prov?.[prov] } : null) };
    return out.sec || out.mun || out.renta || out.vte?.v ? out : null;
  }
  const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
  const periodo = (p) => { const m = /^(\d{4})M(\d{2})$/.exec(p || ""); return m ? `${MES[+m[2] - 1]} de ${m[1]}` : p || ""; };
  const demoSrc = (dm) => `Fuente: INE · ${dm.y ? `Atlas de Distribución de Renta de los Hogares (${dm.y}, sección censal${dm.code ? ` ${dm.code}` : ""})` : "Atlas de Distribución de Renta de los Hogares"}${dm.vte ? ` y Medición de viviendas turísticas (${periodo(dm.vte.meta?.periodo)}, estadística experimental)` : ""}.`;
  const DEMO = ["Edad media", "Menores de 18", "65 años o más", "Tamaño medio del hogar", "Hogares de una persona", "Población", "Población española"];
  function demoRows(dm) {
    if (!dm) return [];
    const rows = [], s = dm.sec, m = dm.mun;
    const pair = (i, fmt) => { const a = s?.[i], b = m?.[i]; if (a == null && b == null) return null; return a != null ? `${fmt(a)}${b != null ? ` · municipio ${fmt(b)}` : ""}` : `${fmt(b)} (municipio)`; };
    const pct = (v) => `${dec(v)} %`;
    if (dm.renta) rows.push(["Renta media del barrio", `${eur(dm.renta.hogar)} por hogar · ${eur(dm.renta.persona)} por persona (${dm.renta.y})`]);
    if (m?.[5] != null) {
      const ev = dm.mun0 ? ((m[5] - dm.mun0) / dm.mun0) * 100 : null;
      rows.push(["Población del municipio", `${int(m[5])} hab.${ev != null ? ` · ${ev >= 0 ? "+" : ""}${dec(ev)} % desde ${dm.y0}` : ""}${s?.[5] != null ? ` · ${int(s[5])} en la sección censal` : ""}`]);
    }
    let v;
    if ((v = pair(0, (x) => `${dec(x)} años`))) rows.push(["Edad media", v]);
    if ((v = pair(1, pct))) rows.push(["Menores de 18 años", v]);
    if ((v = pair(2, pct))) rows.push(["65 años o más", v]);
    if ((v = pair(3, (x) => `${dec(x)} personas`))) rows.push(["Tamaño medio del hogar", v]);
    if ((v = pair(4, pct))) rows.push(["Hogares de una persona", v]);
    if ((v = pair(6, (x) => `${dec(100 - x)} %`))) rows.push(["Población extranjera", v]);
    const t = dm.vte;
    if (t?.v) {
      const [n, plazas, p, prev] = t.v, var1 = prev ? ((n - prev) / prev) * 100 : null;
      rows.push(["Viviendas turísticas", `${int(n)} (${int(plazas)} plazas)${p != null ? ` · ${dec(p, 2)} % de las viviendas` : ""} · media nacional ${dec(t.meta.pct_nacional, 2)} %${var1 != null ? ` · ${var1 >= 0 ? "+" : ""}${dec(var1)} % en un año` : ""}`]);
    } else if (t) rows.push(["Viviendas turísticas", "Sin viviendas turísticas registradas en el municipio"]);
    return rows;
  }
  function demoProfile(dm) {
    const s = dm?.sec || dm?.mun;
    if (!s) return null;
    const tags = [];
    if (s[1] != null && s[1] >= 20) tags.push("barrio familiar, con muchos niños");
    if (s[2] != null && s[2] >= 25) tags.push("población mayor");
    if (s[0] != null && s[0] < 40) tags.push("población joven");
    if (s[4] != null && s[4] >= 35) tags.push("muchos hogares de una persona");
    if (dm.vte?.v?.[2] != null && dm.vte.v[2] >= 3) tags.push("presión turística alta");
    return tags.length ? tags.join(" · ") : "perfil de población en la media";
  }
  const demoHtml = (dm) => {
    const rows = demoRows(dm);
    if (!rows.length) return `<div class="an-muted">Sin datos de población para esta zona.</div>`;
    const prof = demoProfile(dm);
    return `${prof ? `<div class="an-row"><span>Perfil</span><b>${esc(prof[0].toUpperCase() + prof.slice(1))}</b></div>` : ""}${rows.map(([k, v]) => `<div class="an-row"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join("")}<div class="an-muted">${esc(demoSrc(dm))}</div>`;
  };

  async function schools(lat, lng) {
    const R = 1500, dLat = R / 111000, dLng = R / (111000 * Math.cos((lat * Math.PI) / 180));
    if (V().inCatalonia?.(lat, lng)) {
      try {
        const curs = new Date().getMonth() >= 8 ? `${new Date().getFullYear()}/${new Date().getFullYear() + 1}` : `${new Date().getFullYear() - 1}/${new Date().getFullYear()}`;
        const w = `curs='${curs}' AND coordenades_geo_y::number between ${(lat - dLat).toFixed(5)} and ${(lat + dLat).toFixed(5)} AND coordenades_geo_x::number between ${(lng - dLng).toFixed(5)} and ${(lng + dLng).toFixed(5)}`;
        const rows = await V().catFetch(`${SCHOOLS_CAT}?$where=${encodeURIComponent(w)}&$limit=80`, { timeout: 15000, retries: 1 });
        if (Array.isArray(rows) && rows.length) {
          return { src: "Directorio oficial de centros educativos (Generalitat de Catalunya)", list: rows.map((r) => ({
            name: r.denominaci_completa, tipo: r.nom_naturalesa === "Públic" ? "Público" : r.nom_naturalesa === "Privat" ? "Privado / concertado" : r.nom_naturalesa,
            niveles: Object.keys(NIVEL_CAT).filter((k) => r[k]).map((k) => NIVEL_CAT[k]), web: /^https?:/.test(r.url || "") ? r.url : "",
            dir: [r.adre_a, r.nom_municipi].filter(Boolean).join(", "), d: dist(lat, lng, +r.coordenades_geo_y, +r.coordenades_geo_x), muni: r.nom_municipi
          })).filter((s) => s.d <= R).sort((a, b) => a.d - b.d) };
        }
      } catch {}
    }
    try {
      const q = `[out:json][timeout:20];nwr(around:${R},${lat},${lng})[amenity~"^(school|kindergarten|college)$"];out center tags 80;`;
      const d = await V().catFetch(`${OVERPASS}?data=${encodeURIComponent(q)}`, { timeout: 25000, retries: 1 });
      const list = (d?.elements || []).map((e) => {
        const t = e.tags || {}, la = e.lat ?? e.center?.lat, lo = e.lon ?? e.center?.lon;
        const op = (t["operator:type"] || "").toLowerCase();
        return { name: t.name || (t.amenity === "kindergarten" ? "Escuela infantil" : "Centro educativo"), unnamed: !t.name,
          tipo: /public|government/.test(op) ? "Público" : /private|religious/.test(op) ? "Privado / concertado" : "",
          niveles: [t.amenity === "kindergarten" ? "Infantil" : t.amenity === "college" ? "FP / estudios superiores" : "", t["isced:level"] ? `ISCED ${t["isced:level"]}` : ""].filter(Boolean),
          web: /^https?:/.test(t.website || t["contact:website"] || "") ? t.website || t["contact:website"] : "", dir: [t["addr:street"], t["addr:housenumber"]].filter(Boolean).join(" "), d: dist(lat, lng, la, lo), muni: t["addr:city"] || "" };
      }).filter((s) => !s.unnamed).sort((a, b) => a.d - b.d);
      return { src: "OpenStreetMap (colaborativo; puede faltar algún centro)", list };
    } catch { return null; }
  }

  // Una sola consulta por punto: la usan el análisis y «Entorno y servicios a pie»
  const schoolMemo = new Map();
  function schoolsAt(lat, lng) {
    const k = `${lat.toFixed(4)},${lng.toFixed(4)}`;
    if (!schoolMemo.has(k)) {
      const pr = schools(lat, lng).then((r) => { if (!r) schoolMemo.delete(k); return r; }, () => { schoolMemo.delete(k); return null; });
      schoolMemo.set(k, pr);
      if (schoolMemo.size > 30) schoolMemo.delete(schoolMemo.keys().next().value);
    }
    return schoolMemo.get(k);
  }

  // ---------- reglas ----------
  function yearOf() {
    const cat = V().state?.catastro, st = V().state;
    const unit = cat?.units?.find((u) => u.rc === st.rc) || (cat?.units?.length === 1 ? cat.units[0] : null);
    const ys = (unit ? [unit] : cat?.units || []).map((u) => parseInt(u.ant, 10)).filter((y) => y > 1500);
    return (ys.length ? Math.min(...ys) : null) || parseInt(cat?.building?.year, 10) || null;
  }
  function epochRisks(y, floors) {
    if (!y) return [];
    const r = [];
    if (y < 1940) r.push(["Estructura antigua", "Muros de carga y forjados de madera o mixtos: revisar humedades, carcoma o termitas y el estado de las vigas."]);
    if (y >= 1950 && y <= 1980) r.push(["Posible aluminosis", "El cemento aluminoso se usó en viguetas entre 1950 y 1980 (sobre todo en Cataluña y Madrid). Pide el informe de la ITE o una revisión de forjados."]);
    if (y >= 1960 && y <= 2002) r.push(["Posible amianto", "Fibrocemento en cubiertas, bajantes o depósitos (prohibido en 2002). Su retirada la debe hacer una empresa inscrita en el RERA."]);
    if (y < 1980) r.push(["Tuberías antiguas", "Probables tuberías de plomo o hierro galvanizado si no se han cambiado: riesgo de fugas y de calidad del agua."]);
    if (y < 2002) r.push(["Instalación eléctrica", `Anterior al reglamento de 2002${y < 1973 ? " (y al de 1973)" : ""}: puede faltar toma de tierra, diferencial o potencia suficiente.`]);
    if (y < 1980) r.push(["Sin aislamiento térmico", "Anterior a la primera norma de aislamiento (NBE-CT-79): consumo alto en calefacción y refrigeración."]);
    else if (y < 2007) r.push(["Aislamiento escaso", "Anterior al Código Técnico (2006): aislamiento y ventanas por debajo de lo exigido hoy."]);
    if (y < 1975) r.push(["Norma sísmica", "Construido antes de las primeras normas sismorresistentes obligatorias (1974); relevante en zonas de peligrosidad moderada o alta."]);
    if (floors >= 4 && y < 1980) r.push(["Accesibilidad", "Edificio antiguo de 4 o más plantas: comprueba si tiene ascensor y si llega a cota cero."]);
    return r;
  }
  function reform(y, sfc, letter) {
    if (!y || !sfc) return null;
    const age = new Date().getFullYear() - y;
    const [lo, hi, scope] = age >= 45 ? [650, 1050, "reforma integral"] : age >= 25 ? [400, 750, "reforma completa de cocina, baños e instalaciones"] : age >= 12 ? [150, 400, "actualización (pintura, suelos, baño o cocina)"] : [0, 120, "mantenimiento"];
    const extra = /[EFG]/.test(letter || "") || (!letter && y < 1980) ? [6000, 14000] : [0, 0];
    return { lo: Math.round((lo * sfc + extra[0]) / 1000) * 1000, hi: Math.round((hi * sfc + extra[1]) / 1000) * 1000, scope, energy: extra[1] > 0 };
  }
  function grants(y, letter, floors, single) {
    const g = [];
    const old = y && y < 1990;
    if (old || /[EFG]/.test(letter || "")) {
      g.push(["Rehabilitación energética", "Programas de ayudas a la rehabilitación residencial (Plan de Recuperación, RD 853/2021), gestionados por cada comunidad autónoma: subvencionan entre el 40 % y el 80 % según el ahorro conseguido."]);
      g.push(["Deducción en el IRPF", "Deducciones del 20 %, 40 % o 60 % por obras que reducen la demanda o el consumo de energía (con certificado antes y después). Comprueba que sigan vigentes el año de la obra."]);
    }
    g.push(["Placas solares", "Muchos ayuntamientos bonifican el IBI (hasta el 50 % varios años) y el ICIO por instalar autoconsumo. Consulta la ordenanza fiscal del municipio."]);
    if (!single && floors >= 3 && y && y < 1985) g.push(["Accesibilidad y conservación", "Ayudas del Plan Estatal de Vivienda para instalar ascensor, rampas o reparar fachada y cubierta, a través de la comunidad de propietarios."]);
    return g;
  }

  // ---------- cálculo ----------
  function compute(ext) {
    const st = V().state || {}, cat = st.catastro;
    if (!cat) return null;
    const unit = cat.units?.find((u) => u.rc === st.rc) || (cat.units?.length === 1 ? cat.units[0] : null);
    const y = yearOf(), age = y ? new Date().getFullYear() - y : null;
    const floors = +cat.building?.floorsAbove || 0, single = Boolean(cat.singleFamily);
    const sfc = st.valSup || unit?.sfc || 0;
    const rows = (st.afecciones?.rows || []).map(([k, v]) => [k, String(v || "")]);
    const find = (re) => rows.find(([k]) => re.test(k))?.[1] || "";
    const alerts = [], good = [];
    const letter = ext.cee?.letter || "";
    const nota = (() => { try { return JSON.parse(localStorage.getItem("viviendia_nota_v1") || "{}")[String(st.rc || "").slice(0, 20)] || null; } catch { return null; } })();

    // Legal
    let legal = 85;
    if (nota) {
      legal = 95;
      nota.cargas?.forEach((c) => { if (c.nivel === "bad") { legal -= 30; alerts.push(["bad", `Nota simple: ${c.tipo}`]); } else if (c.nivel === "warn") { legal -= 8; alerts.push(["warn", `Nota simple: ${c.tipo}${c.tipo === "Hipoteca" ? " (normalmente se cancela en la firma)" : ""}`]); } });
      if (nota.libre) good.push("Libre de cargas según la nota simple");
    }
    const urb = (st.afecciones?.urban || []).map(([, v]) => String(v)).join(" ");
    if (/no urbanizable|rústic|rural/i.test(urb) && cat.clase !== "RU") { legal -= 20; alerts.push(["warn", "Suelo no urbanizable o rústico según el planeamiento: limita usos y obras"]); }
    if (/^(?!.*no consta|ninguno|fuera).*(red natura|ZEPA|LIC|ZEC)/i.test(find(/protegidos/))) { legal -= 8; alerts.push(["warn", "Dentro de un espacio protegido (Red Natura 2000)"]); }
    if (st.ite?.level === "warn") { legal -= 10; alerts.push(["warn", `Inspección técnica: ${st.ite.text}`]); }

    // Estado físico
    let fis = 100;
    if (age != null) fis -= age > 100 ? 40 : age > 70 ? 30 : age > 45 ? 22 : age > 25 ? 12 : age > 12 ? 5 : 0;
    const L = { A: 0, B: 0, C: 4, D: 8, E: 12, F: 17, G: 22 };
    if (letter && L[letter] != null) { fis -= L[letter]; if ("EFG".includes(letter)) alerts.push(["warn", `Certificado energético ${letter}: consumo alto`]); else if ("AB".includes(letter)) good.push(`Certificado energético ${letter}`); }
    else fis -= 5;
    if (st.ite?.level === "warn") fis -= 10;
    const epoch = epochRisks(y, floors);
    if (epoch.some(([t]) => /amianto|aluminosis/i.test(t))) alerts.push(["warn", `Edificio de ${y}: posible ${epoch.filter(([t]) => /amianto|aluminosis/i.test(t)).map(([t]) => t.replace("Posible ", "")).join(" y ")}`]);

    // Economía
    let eco = 65;
    const value = st.market?.price && sfc ? st.market.price * sfc : 0;
    let yieldPct = null;
    if (st.rentEst?.rate && st.market?.price) {
      yieldPct = (st.rentEst.rate * 12) / st.market.price * 100;
      eco = yieldPct >= 6 ? 90 : yieldPct >= 5 ? 82 : yieldPct >= 4 ? 72 : yieldPct >= 3 ? 62 : 52;
    }
    const hist = st.marketReport?.hist;
    let trend = null;
    try {
      // Variación del último año (series trimestrales)
      const vals = (hist?.zone?.values || []).filter((x) => x != null && x > 0);
      if (vals.length >= 5) { trend = (vals[vals.length - 1] - vals[vals.length - 5]) / vals[vals.length - 5] * 100; eco += trend > 3 ? 5 : trend < -3 ? -5 : 0; }
    } catch {}
    if (st.ibi?.anual && value && st.ibi.anual / value > 0.006) { eco -= 5; alerts.push(["info", `IBI alto para su valor: ≈ ${eur(Math.round(st.ibi.anual / 10) * 10)}/año`]); }

    // Entorno
    let ent = 100;
    const fl = find(/Inundable \(ríos\)/), fc = find(/Inundable \(costa\)/);
    if (/dentro|inundable en|zona inundable|periodo de retorno/i.test(fl) && !/^no|fuera/i.test(fl)) { ent -= 25; alerts.push(["bad", "Zona inundable por ríos"]); }
    if (/dentro|inundable en|zona inundable|periodo de retorno/i.test(fc) && !/^no|fuera/i.test(fc)) { ent -= 20; alerts.push(["bad", "Zona inundable por el mar"]); }
    const rz = find(/Radón · zona CTE/);
    if (/Zona II/.test(rz)) { ent -= 10; alerts.push(["warn", "Radón: zona II del Código Técnico"]); } else if (/Zona I\b/.test(rz)) ent -= 4;
    if (/(6\d|7\d|8\d) ?dB/.test(find(/Ruido/))) { ent -= 10; alerts.push(["warn", "Ruido de tráfico elevado (mapa europeo de ruido)"]); }
    const sl = seisLevel(ext.seismic);
    if (sl?.[1] === "bad") { ent -= 15; alerts.push(["warn", "Peligrosidad sísmica alta"]); } else if (sl?.[1] === "warn") ent -= 7;
    const cr = ext.crime?.m || null, nat = ext.crime?.meta?.tasa_nacional;
    if (cr && nat) { if (cr.tasa > nat * 1.3) { ent -= 10; alerts.push(["info", `Criminalidad por encima de la media: ${dec(cr.tasa)} por 1.000 hab.`]); } else if (cr.tasa < nat * 0.8) good.push("Criminalidad por debajo de la media nacional"); }
    const walk = st.walk?.cards || [];
    const n = (re) => { const c = walk.find(([k]) => re.test(k)); return c ? parseInt(c[1], 10) || 0 : null; };
    [[/Educación/, "colegios"], [/Salud/, "centros de salud o farmacias"], [/Supermerc/, "supermercados"]].forEach(([re, lbl]) => { if (n(re) === 0) { ent -= 5; } });
    if ((n(/Transporte/) || 0) >= 3) good.push("Transporte público a pie");
    const schoolsNear = (ext.schools?.list || []).filter((s) => s.d <= 800).length;
    if (schoolsNear >= 2) good.push(`${schoolsNear} colegios a menos de 800 m`);

    const clamp = (x) => Math.max(5, Math.min(100, Math.round(x)));
    const parts = { legal: clamp(legal), fisico: clamp(fis), economia: clamp(eco), entorno: clamp(ent) };
    const global = clamp(parts.legal * 0.25 + parts.fisico * 0.3 + parts.economia * 0.2 + parts.entorno * 0.25);
    const ref = reform(y, sfc, letter);
    const grantsL = grants(y, letter, floors, single);

    // Puntos para negociar
    const neg = [];
    if (value) neg.push(`Valor de referencia de la zona: ${eur(st.market.price)}/m² × ${int(sfc)} m² ≈ ${eur(Math.round(value / 1000) * 1000)}. Si el precio pedido está muy por encima, úsalo como argumento.`);
    if (ref && ref.hi > 10000) neg.push(`Coste estimado de reforma: ${eur(ref.lo)} – ${eur(ref.hi)} (${ref.scope}). Descuéntalo de la oferta si el piso no está reformado.`);
    if (st.ite?.level === "warn") neg.push("La ITE está pendiente o vencida: pide el informe y pregunta por obras y derramas aprobadas. Las derramas aprobadas antes de la venta las paga el vendedor salvo pacto.");
    else if (age > 45 && !single) neg.push("Pide el último informe de la ITE/IEE y las actas de la comunidad de los últimos 2 años (obras previstas y derramas).");
    if (!single) neg.push("Pide el certificado de deuda cero de la comunidad (art. 9 de la Ley de Propiedad Horizontal): el comprador responde de las deudas del año en curso y los tres anteriores.");
    if ("EFG".includes(letter)) neg.push(`El certificado energético ${letter} implica facturas altas y una mejora futura: es un argumento para rebajar el precio.`);
    if (!letter) neg.push("Pide el certificado energético: es obligatorio para vender y su letra influye en el precio.");
    if (nota?.cargas?.some((c) => c.tipo === "Hipoteca")) neg.push("Hay una hipoteca: pide el certificado de deuda pendiente al banco y que se cancele en la firma ante notario.");
    if (!nota) neg.push("Pide una nota simple actualizada antes de firmar arras para comprobar titulares y cargas.");
    if (nota?.supConst && unit?.sfc && Math.abs(nota.supConst - unit.sfc) / unit.sfc > 0.1) neg.push(`La superficie inscrita (${int(nota.supConst)} m²) no coincide con el Catastro (${int(unit.sfc)} m²): aclara si hay obras sin legalizar.`);
    if (epoch.some(([t]) => /amianto/i.test(t))) neg.push("Pregunta si se ha retirado el fibrocemento (amianto) de cubierta y bajantes y quién pagaría su retirada.");
    if (st.ibi?.anual) neg.push(`Ten en cuenta el IBI (≈ ${eur(Math.round(st.ibi.anual / 10) * 10)}/año) y pide el último recibo pagado.`);
    neg.push("Visita el inmueble a distintas horas y comprueba ruido, luz natural, humedades y el estado de las zonas comunes.");

    const vt = ext.demo?.vte?.v;
    if (vt?.[2] != null && vt[2] >= 3) alerts.push(["info", `Municipio con muchas viviendas turísticas (${dec(vt[2], 1)} %): revisa la normativa local de pisos turísticos`]);
    return { global, parts, alerts, good, y, age, epoch, ref, grants: grantsL, neg, seismic: ext.seismic, sl, crime: ext.crime, schools: ext.schools, cee: ext.cee, demo: ext.demo, yieldPct, trend, nota: Boolean(nota) };
  }

  // ---------- interfaz ----------
  const COL = (v) => (v >= 75 ? "#16a34a" : v >= 55 ? "#d97706" : "#dc2626");
  const label = (v) => (v >= 80 ? "Muy bueno" : v >= 65 ? "Bueno" : v >= 50 ? "Aceptable" : "Revisar");
  function ring(v, size = 74) {
    const r = size / 2 - 6, c = 2 * Math.PI * r;
    return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}"><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="rgba(148,163,184,.25)" stroke-width="7"/><circle cx="${size / 2}" cy="${size / 2}" r="${r}" fill="none" stroke="${COL(v)}" stroke-width="7" stroke-linecap="round" stroke-dasharray="${(c * v) / 100} ${c}" transform="rotate(-90 ${size / 2} ${size / 2})"/><text x="50%" y="54%" text-anchor="middle" font-size="${size / 3.4}" font-weight="800" fill="currentColor" font-family="Space Grotesk, Inter, sans-serif">${v}</text></svg>`;
  }
  const PARTS = [["legal", "Legal"], ["fisico", "Estado físico"], ["economia", "Economía"], ["entorno", "Entorno"]];
  const crimeHtml = (c) => {
    if (!c) return `<div class="an-muted">Sin datos de criminalidad ahora mismo.</div>`;
    const nat = c.meta.tasa_nacional;
    if (!c.m) return `<div class="an-row"><span>Criminalidad</span><b>Municipio de menos de 20.000 habitantes: el Ministerio solo publica la provincia${c.p ? ` (${esc(c.p.n)}: ${dec(c.p.tasa)} infracciones por 1.000 hab., media nacional ${dec(nat)})` : ""}</b></div>`;
    const m = c.m;
    return `<div class="an-row"><span>Criminalidad (${esc(m.n)})</span><b>${dec(m.tasa)} infracciones por 1.000 hab. · media nacional ${dec(nat)}${m.var != null ? ` · ${m.var > 0 ? "+" : ""}${dec(m.var)} % vs. año anterior` : ""}</b></div>
      <div class="an-row"><span>Desglose (${esc(c.meta.periodo)})</span><b>${[["hurtos", "hurtos"], ["domicilios", "robos en domicilios"], ["violencia", "robos con violencia"], ["vehiculos", "sustracción de vehículos"], ["ciber", "ciberdelitos"]].filter(([k]) => m[k] != null).map(([k, l]) => `${int(m[k])} ${l}`).join(" · ")}</b></div>`;
  };
  const seisHtml = (s, sl) => s ? `<div class="an-row"><span>Riesgo sísmico</span><b class="an-${sl[1]}">${esc(sl[0][0].toUpperCase() + sl[0].slice(1))} · aceleración básica ${s.ab != null ? `${dec(s.ab, 2)} g` : "< 0,04 g"} (NCSE-02)${s.pga != null ? ` · PGA ${dec(s.pga, 2)} g (mapa 2015)` : ""}</b></div>` : `<div class="an-muted">Riesgo sísmico: el servicio del IGN no responde ahora.</div>`;
  const schoolsHtml = (sc, max = 8) => {
    if (!sc) return `<div class="an-muted">No se han podido consultar los colegios ahora mismo.</div>`;
    if (!sc.list.length) return `<div class="an-muted">No hay centros educativos a menos de 1,5 km.</div>`;
    return `<div class="an-schools">${sc.list.slice(0, max).map((s) => {
      const q = encodeURIComponent(`${s.name} ${s.muni || V().state?.catastro?.municipio || ""}`);
      return `<div class="an-school"><div><b>${esc(s.name)}</b><small>${[s.tipo, s.niveles.join(", ")].filter(Boolean).map(esc).join(" · ")}</small></div><div class="an-school-r"><span>${int(s.d)} m</span><a href="https://www.google.com/maps/search/?api=1&query=${q}" target="_blank" rel="noopener">Opiniones ↗</a>${s.web ? `<a href="${esc(s.web)}" target="_blank" rel="noopener">Web ↗</a>` : ""}</div></div>`;
    }).join("")}</div><div class="an-muted">Fuente: ${esc(sc.src)}. No existe una valoración oficial pública de los colegios en España: el enlace «Opiniones» abre las reseñas de Google Maps de cada centro. Para conocer la oferta y la adscripción, consulta la web de educación de tu comunidad.</div>`;
  };

  function render(a) {
    const el = document.getElementById("anBody");
    if (!el) return;
    if (!a) { el.innerHTML = `<div class="an-muted">Calculando el análisis…</div>`; return; }
    document.getElementById("anScore").textContent = `${a.global}/100`;
    el.innerHTML = `<div class="an-top">${ring(a.global)}<div class="an-top-txt"><b style="color:${COL(a.global)}">${label(a.global)}</b>
        <div class="an-bars">${PARTS.map(([k, l]) => `<div class="an-bar"><span>${l}</span><i><em style="width:${a.parts[k]}%;background:${COL(a.parts[k])}"></em></i><b>${a.parts[k]}</b></div>`).join("")}</div></div></div>
      ${a.alerts.length ? `<div class="an-alerts">${a.alerts.map(([lv, t]) => `<div class="an-alert ${lv}">${lv === "bad" ? "⛔" : lv === "warn" ? "⚠️" : "ℹ️"} ${esc(t)}</div>`).join("")}</div>` : `<div class="an-alert ok">✓ Sin alertas importantes con los datos disponibles</div>`}
      ${a.good.length ? `<div class="an-good">${a.good.map((g) => `<span>✓ ${esc(g)}</span>`).join("")}</div>` : ""}
      <details class="an-det"><summary>🏚 Riesgos por la época del edificio${a.y ? ` (${a.y})` : ""}</summary>${a.epoch.length ? a.epoch.map(([t, d]) => `<div class="an-row"><span>${esc(t)}</span><b>${esc(d)}</b></div>`).join("") : `<div class="an-muted">Edificio reciente o sin año: sin riesgos específicos por época.</div>`}</details>
      <details class="an-det"><summary>🔨 Coste de reforma y ayudas</summary>${a.ref ? `<div class="an-row"><span>Reforma estimada</span><b>${eur(a.ref.lo)} – ${eur(a.ref.hi)} · ${esc(a.ref.scope)}${a.ref.energy ? " + mejora energética (ventanas, aislamiento)" : ""}</b></div>` : `<div class="an-muted">Falta el año o la superficie para estimarla.</div>`}
        ${a.grants.map(([t, d]) => `<div class="an-row"><span>${esc(t)}</span><b>${esc(d)}</b></div>`).join("")}<div class="an-muted">Costes orientativos de mercado según la antigüedad y la superficie. Pide siempre presupuesto a un profesional.</div></details>
      <details class="an-det"><summary>🛡 Seguridad y riesgo sísmico</summary>${crimeHtml(a.crime)}${seisHtml(a.seismic, a.sl)}<div class="an-muted">Fuentes: Ministerio del Interior (Balance de Criminalidad) e INE; Instituto Geográfico Nacional.</div></details>
      <details class="an-det"><summary>👥 Población y barrio</summary>${demoHtml(a.demo)}</details>
      <details class="an-det"><summary>🎓 Colegios cercanos${a.schools?.list?.length ? ` (${a.schools.list.length})` : ""}</summary>${schoolsHtml(a.schools)}</details>
      <details class="an-det"><summary>🤝 Puntos para negociar</summary><ol class="an-neg">${a.neg.map((t) => `<li>${esc(t)}</li>`).join("")}</ol></details>
      <div class="an-muted">Puntuación orientativa calculada con los datos públicos de la ficha${a.nota ? " y la nota simple subida" : ""}. No sustituye una inspección técnica ni el consejo de un profesional.</div>`;
    window.VVIcons?.apply?.(el);
  }

  async function run() {
    const st = V().state;
    if (!st?.catastro || st.noParcel) return;
    const block = document.getElementById("anBlock");
    if (block) block.hidden = false;
    const k = key();
    const [lat, lng] = latlng();
    if (cache.key !== k) {
      cache = { key: k, seismic: undefined, cee: undefined, schools: undefined, crime: undefined, demo: undefined };
      render(null);
      const set = (name) => (v) => { if (cache.key === k) { cache[name] = v; later(); } };
      // El código INE del municipio sale del mapa sísmico del IGN (los códigos del Catastro no siempre coinciden)
      const seisP = seismic(lat, lng).catch(() => null);
      seisP.then(set("seismic"));
      ceeLetter(st.rc, lat, lng).then(set("cee"), () => set("cee")(null));
      schoolsAt(lat, lng).then(set("schools"), () => set("schools")(null));
      const ineP = seisP.then(async (s) => s?.ine || (await V().zoneCodes?.(lat, lng).catch(() => null))?.muni || null);
      ineP.then((c) => crime(c)).then(set("crime"), () => set("crime")(null));
      ineP.then((c) => demo(lat, lng, c)).then(set("demo"), () => set("demo")(null));
    }
    last = compute(cache);
    render(last);
  }
  function later() { clearTimeout(timer); timer = setTimeout(run, 400); }

  // Informe PDF
  function report() {
    if (!last || cache.key !== key()) { try { last = compute(cache); } catch { return null; } }
    return last;
  }
  // Fotos de satélite (PNOA, IGN) con el contorno de la parcela
  function satHtml() {
    const st = V().state || {};
    let [lat, lng] = latlng();
    if (!lat) return "";
    const polys = st.catastro?.parcel?.polygons || [];
    // Centra las fotos en el centro de la parcela (el punto de referencia del Catastro puede estar en un borde)
    const pts = polys.flatMap((r) => (Array.isArray(r[0]?.[0]) ? r[0] : r));
    if (pts.length) { const la = pts.map((q) => q[0]), lo = pts.map((q) => q[1]); lat = (Math.min(...la) + Math.max(...la)) / 2; lng = (Math.min(...lo) + Math.max(...lo)) / 2; }
    const img = (s, title) => {
      const dLat = s, dLng = s / Math.cos((lat * Math.PI) / 180), W = 640;
      const b = [lng - dLng, lat - dLat, lng + dLng, lat + dLat];
      const url = `https://www.ign.es/wms-inspire/pnoa-ma?SERVICE=WMS&VERSION=1.1.1&REQUEST=GetMap&LAYERS=OI.OrthoimageCoverage&STYLES=&SRS=EPSG:4326&BBOX=${b.join(",")}&WIDTH=${W}&HEIGHT=${W}&FORMAT=image/jpeg`;
      const px = ([la, lo]) => `${(((lo - b[0]) / (b[2] - b[0])) * W).toFixed(1)},${(((b[3] - la) / (b[3] - b[1])) * W).toFixed(1)}`;
      const outline = polys.map((ring) => `<polygon points="${(Array.isArray(ring[0]?.[0]) ? ring[0] : ring).map(px).join(" ")}" fill="rgba(168,85,247,.18)" stroke="#e9d5ff" stroke-width="3"/>`).join("");
      return `<figure class="sat"><div class="sat-box"><img src="${url}" alt="${esc(title)}"/><svg viewBox="0 0 ${W} ${W}">${outline}${polys.length ? "" : `<circle cx="${W / 2}" cy="${W / 2}" r="9" fill="#a855f7" stroke="#fff" stroke-width="3"/>`}</svg></div><figcaption>${esc(title)}</figcaption></figure>`;
    };
    return `<div class="sat-grid">${img(0.0011, "Vista cercana de la parcela")}${img(0.0055, "Vista del entorno (≈ 1 km)")}</div><div class="muted" style="font-size:8pt">Ortofoto PNOA © Instituto Geográfico Nacional (CC BY 4.0). Contorno de la parcela según el Catastro.</div>`;
  }

  const css = document.createElement("style");
  css.textContent = `
    .an-top { display: flex; gap: 14px; align-items: center; }
    .an-top-txt { flex: 1; display: grid; gap: 6px; }
    .an-bars { display: grid; gap: 4px; }
    .an-bar { display: grid; grid-template-columns: 92px 1fr 28px; gap: 8px; align-items: center; font-size: .78rem; }
    .an-bar i { height: 7px; border-radius: 9px; background: rgba(148,163,184,.22); overflow: hidden; } .an-bar em { display: block; height: 100%; border-radius: 9px; }
    .an-bar b { text-align: right; }
    .an-alerts { display: grid; gap: 4px; margin-top: 10px; }
    .an-alert { padding: 6px 9px; border-radius: 9px; font-size: .8rem; background: rgba(148,163,184,.12); }
    .an-alert.bad { background: rgba(239,68,68,.13); } .an-alert.warn { background: rgba(245,158,11,.13); } .an-alert.ok { background: rgba(34,197,94,.12); margin-top: 10px; }
    .an-good { display: flex; flex-wrap: wrap; gap: 5px; margin-top: 8px; } .an-good span { font-size: .74rem; padding: 3px 8px; border-radius: 999px; background: rgba(34,197,94,.12); }
    .an-det { margin-top: 8px; border-top: 1px solid rgba(148,163,184,.2); padding-top: 6px; }
    .an-det summary { cursor: pointer; font-weight: 700; font-size: .84rem; padding: 3px 0; }
    .an-row { display: grid; grid-template-columns: 34% 1fr; gap: 8px; font-size: .78rem; padding: 4px 0; } .an-row span { color: var(--tx-2, #94a3b8); } .an-row b { font-weight: 500; }
    .an-row b.an-bad { color: #dc2626; font-weight: 700; } .an-row b.an-warn { color: #d97706; font-weight: 700; }
    .an-muted { font-size: .72rem; color: var(--tx-2, #94a3b8); margin-top: 6px; line-height: 1.4; }
    .an-schools { display: grid; gap: 4px; } .an-school { display: flex; justify-content: space-between; gap: 8px; font-size: .78rem; padding: 5px 0; border-bottom: 1px dashed rgba(148,163,184,.2); }
    .an-school small { display: block; color: var(--tx-2, #94a3b8); } .an-school-r { display: flex; gap: 8px; align-items: center; white-space: nowrap; } .an-school-r a { color: var(--accent, #a855f7); }
    .an-neg { margin: 4px 0 0 18px; padding: 0; font-size: .78rem; display: grid; gap: 4px; }`;
  document.head.appendChild(css);

  function init() {
    const coords = document.getElementById("pubCoords");
    if (coords) new MutationObserver(() => { cache.key = ""; last = null; const b = document.getElementById("anBlock"); if (b) b.hidden = true; later(); }).observe(coords, { childList: true, characterData: true, subtree: true });
    // Recalcula cuando llegan datos nuevos a la ficha
    setInterval(() => { if (V().state?.catastro && !V().state.noParcel) { const sig = JSON.stringify([V().state.afecciones?.rows?.length, V().state.ite?.level, V().state.ibi?.anual, V().state.rentEst?.rate, V().state.walk?.total, V().state.valSup, V().state.rc]); if (sig !== init.sig) { init.sig = sig; later(); } } }, 1500);
  }
  if (window.VV) init(); else window.addEventListener("vv:ready", init, { once: true });
  window.VVAnalisis = { schoolsAt, run: later, report, satHtml, schoolsHtml, crimeHtml, seisHtml, demoRows, demoProfile, demoSrc, ring, COL, label, PARTS, _compute: () => compute(cache) };
})();
