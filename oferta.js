/* Oferta real de viviendas para comparables: anuncios de webs de inmobiliarias recopilados por Landerist
   (landerist.com, licencia CC BY 4.0). Los genera cada noche tools/datos/oferta.py en data/oferta/.
   Solo se usan precio, superficie, características y el enlace al anuncio original (sin fotos ni textos). */
(function () {
  "use strict";
  const V = () => window.VV || {};
  const base = () => V().DATA_BASE || new URL("data/", location.href).href;
  const cells = new Map();     // "la_lo" -> filas | null (sin datos) | Promise
  let meta = null, metaP = null;
  const SUB = { apartment: "Piso", penthouse: "Ático", duplex: "Dúplex", studio: "Estudio", house: "Casa", detached: "Casa independiente",
    semidetached: "Casa pareada", terraced: "Casa adosada", rustic: "Casa rústica", loft: "Loft", chalet: "Chalet", villa: "Villa" };
  const DAY = 864e5;

  function distKm(a, b, c, d) {
    const R = 6371, dLat = (c - a) * Math.PI / 180, dLng = (d - b) * Math.PI / 180;
    const x = Math.sin(dLat / 2) ** 2 + Math.cos(a * Math.PI / 180) * Math.cos(c * Math.PI / 180) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(x));
  }

  function loadMeta() {
    if (!metaP) metaP = fetch(base() + "oferta/meta.json").then((r) => (r.ok ? r.json() : null)).catch(() => null).then((m) => (meta = m));
    return metaP;
  }

  function cellKeys(lat, lng, km) {
    const pad = km / 111 + 0.01, padLng = km / (111 * Math.cos(lat * Math.PI / 180)) + 0.01;
    const keys = new Set();
    for (const a of [lat - pad, lat + pad]) for (const b of [lng - padLng, lng + padLng]) keys.add(`${Math.floor(a * 2)}_${Math.floor(b * 2)}`);
    return [...keys];
  }

  function loadCell(k) {
    if (cells.has(k)) return Promise.resolve(cells.get(k));
    if (meta && !meta.teselas.includes(k)) { cells.set(k, null); return Promise.resolve(null); }
    const p = fetch(`${base()}oferta/c_${k}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null).then((d) => {
      const rows = d && Array.isArray(d.r) ? d.r.map((r) => Object.fromEntries(d.c.map((c, i) => [c, r[i]]))) : null;
      cells.set(k, rows);
      return rows;
    });
    cells.set(k, p);
    return p;
  }

  /** Carga las teselas alrededor del punto. Resuelve true si ha cargado algo nuevo. */
  async function ensure(lat, lng, km = 3) {
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return false;
    await loadMeta();
    if (!meta) return false;
    const keys = cellKeys(lat, lng, km);
    const fresh = keys.some((k) => !cells.has(k) || cells.get(k) instanceof Promise);
    await Promise.all(keys.map(loadCell));
    if (fresh) window.dispatchEvent(new CustomEvent("vv:oferta"));
    return fresh;
  }

  function toItem(r, lat, lng) {
    const host = meta?.hosts?.[r.host] || "";
    const url = /^https?:/.test(r.path) ? r.path : `https://${host}${r.path}`;
    const sub = meta?.subtipos?.[r.sub] || "";
    const since = r.since ? Date.parse(r.since) : null;
    const end = r.until ? Date.parse(r.until) : Date.now();
    const days = since ? Math.max(0, Math.round((end - since) / DAY)) : null;
    return {
      id: `lnd:${r.host}:${r.path}`, source: "landerist", lat: r.lat, lng: r.lng, op: r.op ? "alquilar" : "comprar",
      price: r.price, area: r.m2, beds: r.beds, baths: r.baths, year: r.year, approx: !!r.approx,
      title: kindOf(r) === "home" ? `${SUB[sub] || "Vivienda"}${r.beds ? ` · ${r.beds} hab.` : ""}` : KIND_LABEL[kindOf(r)],
      type: kindOf(r) === "home" ? (SUB[sub] || "Vivienda") : KIND_LABEL[kindOf(r)], kind: kindOf(r),
      host: host.replace(/^www\./, ""), url, since: r.since, until: r.until, retired: !!r.until, days,
      km: distKm(lat, lng, r.lat, r.lng), pm2: r.price / r.m2,
      town: r.t != null ? (meta?.municipios?.[r.t] || "") : "",
      p0: r.p0 || null, drop: r.p0 && r.p0 > r.price ? Math.round((1 - r.price / r.p0) * 1000) / 10 : 0
    };
  }

  /** Tipo de inmueble del anuncio (los datos antiguos solo tenían viviendas). */
  const KIND_LABEL = { home: "Vivienda", land: "Terreno", premise: "Local", office: "Oficina", industrial: "Nave",
    garage: "Garaje", building: "Edificio", storage: "Trastero" };
  function kindOf(r) { return r.k ? ((meta?.tipos || [])[r.k] || "home") : "home"; }

  /** Anuncios cargados cerca del punto (síncrono: usa lo que ya haya cargado ensure()). */
  function near(lat, lng, { op = "comprar", maxKm = 3, limit = 40, area = null, retired = true, strict = false, kind = "home" } = {}) {
    if (!meta) return [];
    const out = [];
    for (const k of cellKeys(lat, lng, maxKm)) {
      const rows = cells.get(k);
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if ((r.op ? "alquilar" : "comprar") !== op) continue;
        if (kind !== "all" && kindOf(r) !== kind) continue;
        if (!retired && r.until) continue;
        // Ubicación aproximada sin municipio reconocido: puede ser la oficina de la inmobiliaria en otro pueblo
        if (strict && r.approx && r.t == null && meta.municipios) continue;
        if (area && (r.m2 < area * 0.5 || r.m2 > area * 1.8)) continue;
        if (Math.abs(r.lat - lat) > maxKm / 100 || Math.abs(r.lng - lng) > maxKm / 70) continue;
        const it = toItem(r, lat, lng);
        if (it.km <= maxKm) out.push(it);
      }
    }
    // Primero los publicados, luego por distancia; los retirados cuentan como referencia
    return out.sort(byStatus).slice(0, limit);
  }

  /** Anuncios publicados dentro de un rectángulo (para el apartado Anuncios). Solo con zonas pequeñas:
      con el mapa muy alejado devuelve null. Excluye los aproximados sin municipio reconocido. */
  async function ensureBounds(s, w, n, e) {
    if (n - s > 1.2 || e - w > 1.6) return false;
    await loadMeta();
    if (!meta) return false;
    const keys = [];
    for (let a = Math.floor(s * 2); a <= Math.floor(n * 2); a++) for (let b = Math.floor(w * 2); b <= Math.floor(e * 2); b++) keys.push(`${a}_${b}`);
    const fresh = keys.some((k) => !cells.has(k));
    await Promise.all(keys.map(loadCell));
    return fresh;
  }
  function inBounds(s, w, n, e, { op = "comprar", kind = "all", retired = false } = {}) {
    if (!meta || n - s > 1.2 || e - w > 1.6) return null;
    const out = [], cl = (s + n) / 2, cg = (w + e) / 2;
    for (let a = Math.floor(s * 2); a <= Math.floor(n * 2); a++) for (let b = Math.floor(w * 2); b <= Math.floor(e * 2); b++) {
      const rows = cells.get(`${a}_${b}`);
      if (!Array.isArray(rows)) continue;
      for (const r of rows) {
        if ((r.until && !retired) || (r.op ? "alquilar" : "comprar") !== op) continue;
        if (kind !== "all" && kindOf(r) !== kind) continue;
        if (r.lat < s || r.lat > n || r.lng < w || r.lng > e) continue;
        if (r.approx && r.t == null && meta.municipios) continue;
        out.push(toItem(r, cl, cg));
      }
    }
    return out;
  }

  /** Orden de comparables: publicados antes que retirados; dentro de cada grupo, los ubicados con exactitud
      y los más cercanos primero. */
  function byStatus(a, b) {
    const ra = a.retired ? 1 : 0, rb = b.retired ? 1 : 0;
    if (ra !== rb) return ra - rb;
    return (a.km + (a.approx ? 0.3 : 0)) - (b.km + (b.approx ? 0.3 : 0));
  }
  const locText = (it) => it.approx ? (it.town ? `ubicación aproximada (${it.town})` : "ubicación aproximada") : "";
  const statusText = (it) => it.days == null ? (it.retired ? "Retirado" : "En venta")
    : it.retired ? `Retirado tras ${it.days} días` : `Publicado hace ${it.days} días`;
  const SOURCE = "anuncios de webs de inmobiliarias recopilados por Landerist (CC BY 4.0)";

  window.VVOferta = { ensure, near, ensureBounds, inBounds, statusText, locText, byStatus, SOURCE, get meta() { return meta; } };
})();
