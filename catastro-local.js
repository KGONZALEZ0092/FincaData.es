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
  const parcelsByRc = new Map(), buildingsByRc = new Map();

  const key = (la, lo) => `${Math.floor(la * 100)}_${Math.floor(lo * 100)}`;

  function loadMeta() {
    if (meta) return Promise.resolve(meta);
    if (!metaP) {
      metaP = fetch(`${BASE}meta.json`, { cache: "no-cache" })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null)
        .then((m) => { meta = m && Array.isArray(m.teselas) ? m : { teselas: [] }; meta.set = new Set(meta.teselas); return meta; });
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
    parcels.forEach((p) => parcelsByRc.set(p.rc, p));
    buildings.forEach((b) => buildingsByRc.set(b.rc, b));
    return { parcels, buildings };
  }

  async function tile(k) {
    const m = await loadMeta();
    if (!m.set.has(k)) return null;
    if (!tiles.has(k)) tiles.set(k, fetch(`${BASE}t_${k}.json`).then((r) => (r.ok ? r.json() : null)).then(decode).catch(() => null));
    return tiles.get(k);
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

  window.VVCatLocal = { loadMeta, covers, findParcel, parcel, building, buildingsInBbox, parcelsInBbox, info: () => meta };
  loadMeta();
})();
