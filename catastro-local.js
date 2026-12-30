/* FincaData · Datos del Catastro descargados por municipio (INSPIRE, actualizados cada mes).
   Permiten saber qué parcela hay en un punto, su contorno y los datos del edificio sin consultar al Catastro.
   Los archivos están en data/catastro/ (ver tools/datos/catastro_inspire.py). */
(function () {
  "use strict";
  const BASE = "./data/catastro/";
  const USES = ["", "1_residential", "2_agriculture", "3_industrial", "4_1_office", "4_2_retail", "4_3_publicServices"];
  const CONDS = ["", "functional", "declined", "ruin"];
  let meta = null, metaP = null;
  const tiles = new Map();
  const parcelsByRc = new Map(), buildingsByRc = new Map(), addrByRc = new Map();

  const key = (la, lo) => `${Math.floor(la * 100)}_${Math.floor(lo * 100)}`;

  // Teselas disponibles: las guardadas en la cuenta (tabla cat_tiles de Supabase, las descarga el administrador
  // desde su navegador) y, si existen, las publicadas con la web en data/catastro/
  const remote = new Set();
  const remoteAt = new Map();
  function loadMeta(force = false) {
    // Si se cargó sin sesión (o hace más de 10 minutos), se vuelve a pedir la lista de zonas de la cuenta:
    // así las zonas descargadas en otro dispositivo aparecen aquí también
    const stale = meta && ((!meta._user && window.VV?.user) || Date.now() - meta._at > 10 * 60000);
    if (meta && !force && !stale) return Promise.resolve(meta);
    if (stale && metaP && !metaP._done) return metaP;
    if (stale) force = true;
    if (!metaP || force) {
      metaP = (async () => {
        const keys = new Set();
        let info = null;
        try {
          const r = await fetch(`${BASE}meta.json`, { cache: "no-cache" });
          if (r.ok) { info = await r.json(); (info.teselas || []).forEach((k) => keys.add(k)); }
        } catch (_) {}
        remote.clear();
        const sb = window.VV?.sb;
        if (sb && window.VV?.user) {
          try {
            for (let from = 0; from < 20000; from += 1000) {
              const { data, error } = await sb.from("cat_tiles").select("k,updated_at").range(from, from + 999);
              if (error || !data?.length) break;
              data.forEach((r) => { remote.add(r.k); keys.add(r.k); remoteAt.set(r.k, Date.parse(r.updated_at) || 0); });
              if (data.length < 1000) break;
            }
          } catch (_) {}
        }
        meta = { ...(info || {}), teselas: [...keys], set: keys, _user: !!(sb && window.VV?.user), _at: Date.now() };
        metaP._done = true;
        return meta;
      })();
    }
    return metaP;
  }

  function unpack(a) {
    const pts = [];
    if (!Array.isArray(a) || a.length < 6) return pts;
    let la = a[0], lo = a[1];
    pts.push([la / 1e6, lo / 1e6]);
    for (let i = 2; i + 1 < a.length; i += 2) { la += a[i]; lo += a[i + 1]; pts.push([la / 1e6, lo / 1e6]); }
    return pts;
  }
  const bboxOf = (rings) => {
    let s = 90, n = -90, w = 180, e = -180;
    rings.forEach((r) => r.forEach(([la, lo]) => { if (la < s) s = la; if (la > n) n = la; if (lo < w) w = lo; if (lo > e) e = lo; }));
    return [s, w, n, e];
  };
  const centroid = (r) => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
  const biggest = (rings) => rings.reduce((a, r) => (r.length > a.length ? r : a), rings[0]);
  function areaM2(ring) {
    const lat0 = ring[0][0], mLat = 111320, mLng = 111320 * Math.cos((lat0 * Math.PI) / 180);
    let s2 = 0;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s2 += ring[j][1] * mLng * ring[i][0] * mLat - ring[i][1] * mLng * ring[j][0] * mLat;
    return Math.abs(s2 / 2);
  }
  function inRing(la, lo, ring) {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [yi, xi] = ring[i], [yj, xj] = ring[j];
      if ((yi > la) !== (yj > la) && lo < ((xj - xi) * (la - yi)) / (yj - yi) + xi) inside = !inside;
    }
    return inside;
  }

  function decode(t) {
    if (!t) return null;
    const parcels = (t.p || []).map(([rc, area, rs]) => {
      const rings = rs.map(unpack).filter((r) => r.length >= 3);
      return rings.length ? { rc, area, rings, bb: bboxOf(rings) } : null;
    }).filter(Boolean);
    const buildings = (t.b || []).map(([rc, use, year, dw, un, area, cond, up, dn, rs]) => {
      const rings = rs.map(unpack).filter((r) => r.length >= 3);
      return rings.length ? { rc, use: USES[use] || "", year, dw, un, area, cond: CONDS[cond] || "", up, dn, rings } : null;
    }).filter(Boolean);
    Object.entries(t.a || {}).forEach(([rc, a]) => addrByRc.set(rc, a));
    parcels.forEach((p) => parcelsByRc.set(p.rc, p));
    buildings.forEach((b) => buildingsByRc.set(b.rc, b));
    return { parcels, buildings };
  }

  // Copia de las teselas de la cuenta en el dispositivo: se vuelven a pedir solo si se han actualizado
  const DEV_CACHE = "fincadata-datos-catlocal-v1"; // el prefijo «fincadata-datos» hace que el service worker no la borre al actualizar
  async function devGet(k) {
    try {
      const c = await caches.open(DEV_CACHE);
      const r = await c.match(`/catlocal/${k}`);
      if (!r) return null;
      if ((+r.headers.get("x-at") || 0) < (remoteAt.get(k) || 0)) return null;
      return await r.json();
    } catch (_) { return null; }
  }
  async function devPut(k, obj) {
    try {
      const c = await caches.open(DEV_CACHE);
      await c.put(`/catlocal/${k}`, new Response(JSON.stringify(obj), { headers: { "content-type": "application/json", "x-at": String(remoteAt.get(k) || Date.now()) } }));
    } catch (_) {}
  }
  async function tile(k) {
    const m = await loadMeta();
    if (!m.set.has(k)) return null;
    if (!tiles.has(k)) {
      const sb = window.VV?.sb;
      const p = remote.has(k) && sb
        ? devGet(k).then((hit) => hit || Promise.resolve(sb.from("cat_tiles").select("data").eq("k", k).maybeSingle())
          .then(({ data }) => { const o = data?.data ? JSON.parse(data.data) : null; if (o) devPut(k, o); return o; }))
        : fetch(`${BASE}t_${k}.json`).then((r) => (r.ok ? r.json() : null));
      tiles.set(k, p.then(decode).catch(() => null));
    }
    return tiles.get(k);
  }
  // Edificios de una tesela de 1 km ya descargada (para pintar la antigüedad sin consultar al Catastro)
  async function buildingsInTile(k) {
    const t = await tile(k);
    if (!t) return null;
    return t.buildings.map((b) => ({ rc: b.rc, year: b.year || null, dwellings: b.dw, use: b.use, rings: b.rings }));
  }

  async function covers(lat, lng) { return (await loadMeta()).set.has(key(lat, lng)); }

  function toParcel(p) {
    const big = biggest(p.rings);
    return { rc14: p.rc, polygons: p.rings.map((r) => [r]), ref: centroid(big), area: Number.isFinite(p.area) ? p.area : null, local: true };
  }

  // Parcela que contiene el punto (la más pequeña, por si hay una dentro de otra)
  async function findParcel(lat, lng) {
    if (!(await covers(lat, lng))) return null;
    const la0 = Math.floor(lat * 100), lo0 = Math.floor(lng * 100);
    const keys = [`${la0}_${lo0}`];
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) if (a || b) keys.push(`${la0 + a}_${lo0 + b}`);
    let best = null, bestArea = Infinity;
    for (let i = 0; i < keys.length; i++) {
      const t = await tile(keys[i]);
      if (!t) continue;
      for (const p of t.parcels) {
        const [s, w, n, e] = p.bb;
        if (lat < s || lat > n || lng < w || lng > e) continue;
        if (!p.rings.some((r) => inRing(lat, lng, r))) continue;
        const a = areaM2(biggest(p.rings));
        if (a < bestArea) { best = p; bestArea = a; }
      }
      if (i === 0 && best) break; // encontrada en su propia tesela
    }
    return best ? toParcel(best) : null;
  }

  // Dirección oficial guardada con la descarga del municipio (calle y número), si la hay
  const address = (rc14) => addrByRc.get(String(rc14 || "").slice(0, 14).toUpperCase()) || "";
  function parcel(rc14) {
    const p = parcelsByRc.get(String(rc14 || "").slice(0, 14).toUpperCase());
    return p ? toParcel(p) : null;
  }

  function building(rc14) {
    const b = buildingsByRc.get(String(rc14 || "").slice(0, 14).toUpperCase());
    if (!b) return null;
    const foot = b.rings.reduce((a, r) => a + areaM2(r), 0);
    return {
      units: b.un, dwellings: b.dw, area: b.area, useCode: b.use,
      year: Number.isFinite(b.year) ? String(b.year) : "",
      floorsAbove: b.up ?? null, floorsBelow: b.dn ?? null,
      footprint: foot > 5 ? Math.round(foot) : null,
      cond: b.cond, local: true
    };
  }

  // Teselas que cubren un recuadro; null si alguna no está descargada (entonces se consulta al Catastro)
  async function tilesFor(s, w, n, e) {
    const m = await loadMeta();
    const out = [];
    for (let a = Math.floor(s * 100); a <= Math.floor(n * 100); a++) {
      for (let b = Math.floor(w * 100); b <= Math.floor(e * 100); b++) {
        const k = `${a}_${b}`;
        if (!m.set.has(k)) return null;
        out.push(k);
      }
    }
    if (out.length > 400) return null;
    return Promise.all(out.map(tile));
  }
  const inBox = (c, s, w, n, e) => c[0] >= s && c[0] <= n && c[1] >= w && c[1] <= e;

  async function buildingsInBbox(s, w, n, e) {
    const ts = await tilesFor(s, w, n, e);
    if (!ts) return null;
    const out = [];
    ts.forEach((t) => t && t.buildings.forEach((b) => {
      const pts = biggest(b.rings), c = centroid(pts);
      if (inBox(c, s, w, n, e)) out.push({ rc: b.rc, use: b.use, year: b.year || null, dwellings: b.dw, units: b.un, area: b.area, cond: b.cond, floors: b.up, pts, c });
    }));
    return out;
  }

  async function parcelsInBbox(s, w, n, e) {
    const ts = await tilesFor(s, w, n, e);
    if (!ts) return null;
    const out = [];
    ts.forEach((t) => t && t.parcels.forEach((p) => {
      const pts = biggest(p.rings), c = centroid(pts);
      if (inBox(c, s, w, n, e)) out.push({ rc: p.rc, area: p.area, pts, c });
    }));
    return out;
  }

  // ---------------------------------------------------------------- descarga desde el navegador del administrador
  // El Catastro solo acepta conexiones desde España: la descarga se hace desde el navegador y se guarda en la cuenta
  const WFS = "https://ovc.catastro.meh.es/INSPIRE";
  const USE_IDX = Object.fromEntries(USES.map((u, i) => [u, i]));
  const COND_IDX = Object.fromEntries(CONDS.map((c, i) => [c, i]));
  async function wfsText(url) {
    let last;
    for (let i = 0; i < 3; i++) {
      const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 45000);
      try {
        const r = await fetch(url, { signal: ctrl.signal });
        const text = await r.text();
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        if (/ExceptionReport|ExceptionText/i.test(text) && !/member/i.test(text)) {
          if (/No records|no se han encontrado/i.test(text)) return "";
          const e = new Error((text.match(/<ExceptionText>([^<]*)/i) || [])[1] || "El Catastro rechazó la consulta"); e.wfs = true; throw e;
        }
        return text;
      } catch (e) { last = e; if (e.wfs) throw e; await new Promise((r) => setTimeout(r, 1500 * (i + 1))); } finally { clearTimeout(t); }
    }
    throw last;
  }
  const lname = (el) => el.localName;
  const kids = (el, name) => [...el.getElementsByTagName("*")].filter((x) => lname(x) === name);
  const first = (el, name) => (kids(el, name)[0]?.textContent || "").trim();
  function ringsOf(el, conv) {
    return kids(el, "exterior").map((ex) => {
      const v = (kids(ex, "posList")[0]?.textContent || "").trim().split(/\s+/).map(Number);
      const pts = [];
      for (let i = 0; i + 1 < v.length; i += 2) pts.push(conv(v[i], v[i + 1]));
      return pts;
    }).filter((r) => r.length >= 3);
  }
  function pack(ring) {
    const out = []; let pl = null, pg = null;
    for (const [la, lo] of ring) {
      const a = Math.round(la * 1e6), b = Math.round(lo * 1e6);
      if (pl === null) out.push(a, b); else { if (a === pl && b === pg) continue; out.push(a - pl, b - pg); }
      pl = a; pg = b;
    }
    return out;
  }
  async function fetchLayer(type, s, w, n, e) {
    const U = window.VVUtm;
    const z = U.utmZone((w + e) / 2);
    const [x1, y1] = U.ll2utm(s, w, z), [x2, y2] = U.ll2utm(n, e, z), [x3, y3] = U.ll2utm(s, e, z), [x4, y4] = U.ll2utm(n, w, z);
    const bb = [Math.min(x1, x4), Math.min(y1, y3), Math.max(x2, x3), Math.max(y2, y4)].map((v) => v.toFixed(1)).join(",");
    const svc = type === "cp:CadastralParcel" ? "wfsCP" : "wfsBU";
    const text = await wfsText(`${WFS}/${svc}.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=${type}&bbox=${bb}&srsname=EPSG::258${z}`);
    if (!text) return { doc: null, conv: null };
    const doc = new DOMParser().parseFromString(text, "application/xml");
    return { doc, conv: (a, b) => U.utm2ll(a, b, z) };
  }
  // Direcciones oficiales (servicio INSPIRE de direcciones del Catastro): calle y número de cada parcela.
  // Si falla o el Catastro cambia el formato, la tesela se guarda igual, sin direcciones.
  function parseAddresses(text, conv, parcels) {
    const out = {};
    if (!text) return out;
    const names = new Map();
    text.split(/<(?:[\w-]+:)?ThoroughfareName[\s>]/).slice(1).forEach((ch) => {
      const id = (ch.match(/gml:id="([^"]+)"/) || [])[1];
      const nm = (ch.match(/<(?:[\w-]+:)?text>([^<]+)</) || [])[1];
      if (id && nm) names.set(id, nm.trim());
    });
    const inRingLL = (la, lo, r) => { let c = false; for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const [y1, x1] = r[i], [y2, x2] = r[j]; if ((y1 > la) !== (y2 > la) && lo < ((x2 - x1) * (la - y1)) / (y2 - y1) + x1) c = !c; } return c; };
    text.split(/<(?:[\w-]+:)?Address[\s>]/).slice(1).forEach((raw) => {
      const ch = raw.split(/<\/(?:[\w-]+:)?Address>/)[0];
      let rc = ((ch.match(/CP\.([0-9A-Z]{14})/) || [])[1] || "").toUpperCase();
      if (!rc && conv && parcels) {
        const pos = (ch.match(/<(?:[\w-]+:)?pos[^>]*>([^<]+)</) || [])[1];
        if (pos) {
          const [x, y] = pos.trim().split(/\s+/).map(Number);
          const [la, lo] = conv(x, y);
          for (const [k, p] of parcels) if (p[2].some((r) => inRingLL(la, lo, r))) { rc = k; break; }
        }
      }
      if (!rc || out[rc]) return;
      const refs = [...ch.matchAll(/xlink:href="#?([^"]+)"/g)].map((m) => m[1]);
      const street = refs.map((r) => names.get(r)).find(Boolean) || "";
      const num = [...ch.matchAll(/<(?:[\w-]+:)?designator>([^<]+)</g)].map((m) => m[1].trim()).find(Boolean) || "";
      const a = `${street} ${num}`.trim();
      if (street) out[rc] = a.slice(0, 120);
    });
    return out;
  }
  async function fetchAddressText(s, w, n, e) {
    const U = window.VVUtm;
    const z = U.utmZone((w + e) / 2);
    const [x1, y1] = U.ll2utm(s, w, z), [x2, y2] = U.ll2utm(n, e, z), [x3, y3] = U.ll2utm(s, e, z), [x4, y4] = U.ll2utm(n, w, z);
    const bb = [Math.min(x1, x4), Math.min(y1, y3), Math.max(x2, x3), Math.max(y2, y4)].map((v) => v.toFixed(1)).join(",");
    try {
      const text = await wfsText(`${WFS}/wfsAD.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=ad:Address&bbox=${bb}&srsname=EPSG::258${z}`);
      return { text, conv: (a, b) => U.utm2ll(a, b, z) };
    } catch (_) { return { text: "", conv: null }; }
  }
  // Una tesela de 0,01°: parcelas, edificios y plantas (si el Catastro rechaza por tamaño, se divide en cuatro)
  async function buildTile(k, s, w, n, e, depth = 0) {
    try {
      const [cp, bu, bp, ad] = await Promise.all([fetchLayer("cp:CadastralParcel", s, w, n, e), fetchLayer("bu:Building", s, w, n, e), fetchLayer("bu:BuildingPart", s, w, n, e), fetchAddressText(s, w, n, e)]);
      const P = new Map(), B = new Map(), F = new Map();
      if (bp.doc) kids(bp.doc, "BuildingPart").forEach((el) => {
        const rc = first(el, "localId").slice(0, 14).toUpperCase();
        const up = parseInt(first(el, "numberOfFloorsAboveGround"), 10), dn = parseInt(first(el, "numberOfFloorsBelowGround"), 10);
        const [a, b] = F.get(rc) || [null, null];
        F.set(rc, [Number.isFinite(up) ? Math.max(a || 0, up) : a, Number.isFinite(dn) ? Math.max(b || 0, dn) : b]);
      });
      if (cp.doc) kids(cp.doc, "CadastralParcel").forEach((el) => {
        const rc = (first(el, "nationalCadastralReference") || first(el, "localId")).slice(0, 14).toUpperCase();
        const rings = ringsOf(el, cp.conv);
        if (rc && rings.length) P.set(rc, [rc, Math.round(parseFloat(first(el, "areaValue"))) || null, rings]);
      });
      if (bu.doc) kids(bu.doc, "Building").forEach((el) => {
        const rc = first(el, "localId").slice(0, 14).toUpperCase();
        const rings = ringsOf(el, bu.conv);
        if (!rc || !rings.length) return;
        const iv = (nm) => { const v = parseInt(first(el, nm), 10); return Number.isFinite(v) ? v : null; };
        const oa = kids(el, "officialArea")[0];
        const area = oa ? Math.round(parseFloat(first(oa, "value"))) || null : null;
        const yr = parseInt(first(el, "beginning").slice(0, 4), 10);
        const [up, dn] = F.get(rc) || [null, null];
        B.set(rc, [rc, USE_IDX[first(el, "currentUse")] || 0, Number.isFinite(yr) ? yr : null, iv("numberOfDwellings"), iv("numberOfBuildingUnits"), area, COND_IDX[first(el, "conditionOfConstruction")] || 0, up, dn, rings]);
      });
      let A = {};
      try { A = parseAddresses(ad.text, ad.conv, P); } catch (_) {}
      return { P, B, A };
    } catch (err) {
      if (depth < 2 && err.wfs) {
        const mla = (s + n) / 2, mlo = (w + e) / 2;
        const parts = await Promise.all([[s, w, mla, mlo], [s, mlo, mla, e], [mla, w, n, mlo], [mla, mlo, n, e]].map((q) => buildTile(k, ...q, depth + 1)));
        const P = new Map(), B = new Map(), A = {};
        parts.forEach((x) => { x.P.forEach((v, kk) => P.set(kk, v)); x.B.forEach((v, kk) => B.set(kk, v)); Object.assign(A, x.A || {}); });
        return { P, B, A };
      }
      throw err;
    }
  }
  // Descarga el recuadro indicado y guarda en la cuenta las teselas completas
  async function importArea(s, w, n, e, onStep) {
    const keys = [];
    for (let a = Math.floor(s * 100); a <= Math.floor(n * 100); a++) for (let b = Math.floor(w * 100); b <= Math.floor(e * 100); b++) keys.push([a, b]);
    return importTiles(keys, onStep);
  }
  // Zonas (teselas) que cubren un municipio, a partir de su contorno [[lng,lat],...] (Polygon o MultiPolygon)
  function tilesForGeometry(geom) {
    const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
    const inRing = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [x1, y1] = ring[i], [x2, y2] = ring[j]; if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c; } return c; };
    const inside = (x, y) => polys.some((p) => inRing(p[0], x, y) && !p.slice(1).some((h) => inRing(h, x, y)));
    const out = new Map();
    polys.forEach((p) => p[0].forEach(([x, y]) => { const a = Math.floor(y * 100), b = Math.floor(x * 100); out.set(`${a}_${b}`, [a, b]); }));
    const pts = polys.flatMap((p) => p[0]);
    const lats = pts.map((q) => q[1]), lngs = pts.map((q) => q[0]);
    for (let a = Math.floor(Math.min(...lats) * 100); a <= Math.floor(Math.max(...lats) * 100); a++) {
      for (let b = Math.floor(Math.min(...lngs) * 100); b <= Math.floor(Math.max(...lngs) * 100); b++) {
        const k = `${a}_${b}`; if (out.has(k)) continue;
        for (const fy of [0.02, 0.5, 0.98]) for (const fx of [0.02, 0.5, 0.98]) {
          if (inside((b + fx) / 100, (a + fy) / 100)) { out.set(k, [a, b]); break; }
        }
      }
    }
    return [...out.values()];
  }
  const ADDR_SINCE = Date.parse("2026-12-29T08:00:00Z");
  const tileAge = (k) => (remoteAt.has(k) ? Date.now() - remoteAt.get(k) : Infinity);
  async function importTiles(keys, onStep, opts = {}) {
    const sb = window.VV?.sb;
    if (!sb || !window.VV?.user) throw new Error("Inicia sesión primero");
    if (!window.VVUtm) throw new Error("Herramientas no cargadas todavía");
    let done = 0, saved = 0, parcels = 0, failed = 0, skipped = 0;
    const queue = keys.slice(); const failedKeys = [];
    const worker = async () => {
      while (queue.length) {
        if (opts.cancelled?.()) { queue.length = 0; break; }
        // Pausa mientras el agente abre una ficha: su consulta va primero
        while ((window.VVCatLocal?.busyUntil || 0) > Date.now() && !opts.cancelled?.()) { opts.onPause?.(true); await new Promise((r) => setTimeout(r, 700)); }
        opts.onPause?.(false);
        // Las zonas guardadas antes de incluir las direcciones se vuelven a descargar aunque sean recientes
        if (opts.skipFreshMs && tileAge(`${queue[0][0]}_${queue[0][1]}`) < Math.min(opts.skipFreshMs, Date.now() - ADDR_SINCE)) {
          queue.shift(); skipped++; done++; onStep?.({ done, total: keys.length, saved, parcels, failed, skipped }); continue;
        }
        const [a, b] = queue.shift();
        const k = `${a}_${b}`;
        try {
          // Se consulta con un pequeño margen para recoger las parcelas que cruzan el borde
          const m = 0.0015;
          const { P, B, A } = await buildTile(k, a / 100 - m, b / 100 - m, (a + 1) / 100 + m, (b + 1) / 100 + m);
          const inK = (rings) => { const r = rings.reduce((x, y) => (y.length > x.length ? y : x), rings[0]); const c = centroid(r); return `${Math.floor(c[0] * 100)}_${Math.floor(c[1] * 100)}` === k; };
          const t = { p: [...P.values()].filter((x) => inK(x[2])).map((x) => [x[0], x[1], x[2].map(pack)]),
            b: [...B.values()].filter((x) => inK(x[9])).map((x) => [...x.slice(0, 9), x[9].map(pack)]) };
          const addr = {};
          t.p.forEach(([rc]) => { if (A?.[rc]) addr[rc] = A[rc]; });
          if (Object.keys(addr).length) t.a = addr;
          if (t.p.length || t.b.length) {
            const { error } = await sb.from("cat_tiles").upsert({ k, data: JSON.stringify(t), updated_at: new Date().toISOString() });
            if (error) throw new Error(/relation|does not exist|schema cache/i.test(error.message) ? "Falta la tabla cat_tiles en Supabase" : /row-level|permission/i.test(error.message) ? "Solo el administrador puede guardar datos del Catastro" : error.message);
            saved++; parcels += t.p.length; tiles.delete(k); remote.add(k); remoteAt.set(k, Date.now()); meta?.set?.add(k);
          }
        } catch (err) {
          failed++; failedKeys.push([a, b]);
          if (/Falta la tabla|Solo el administrador/.test(err.message)) { queue.length = 0; throw err; }
        }
        done++;
        onStep?.({ done, total: keys.length, saved, parcels, failed, skipped });
      }
    };
    await Promise.all(Array.from({ length: opts.workers || 2 }, worker));
    return { total: keys.length, saved, parcels, failed, skipped, failedKeys };
  }

  window.VVCatLocal = { buildingsInTile, hasTile: async (k) => (await loadMeta()).set.has(k), address, loadMeta, covers, findParcel, parcel, building, buildingsInBbox, parcelsInBbox, importArea, importTiles, tilesForGeometry, tileAge, info: () => meta };
  loadMeta();
  document.addEventListener("vv:auth", () => { metaP = null; meta = null; loadMeta(); });
})();
