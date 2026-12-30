/* FincaData · Descargador de municipios del Catastro para Windows
   Descarga las parcelas y los edificios de los municipios elegidos (servicio INSPIRE del Catastro) y los guarda
   en la cuenta de FincaData (tabla cat_tiles), igual que «Ajustes → Descargar municipios» de la web, pero sin
   tener la web abierta. El Catastro solo responde desde España: hay que ejecutarlo en un ordenador en España.

   Uso:
     FincaData-Descargador.exe            → pregunta la cuenta y los municipios
     FincaData-Descargador.exe --auto     → repite la última descarga sin preguntar (para el Programador de tareas):
                                            vuelve a bajar las zonas con más de 30 días

   Guarda su configuración (correo, municipios y sesión, nunca la contraseña) en fincadata-descargador.json,
   junto al programa. */
"use strict";
const fs = require("fs");
const path = require("path");
const readline = require("readline");

const SUPA_URL = "https://fcgxrvohfaofrzvqtsbc.supabase.co";
const SUPA_KEY = "sb_publishable_X2LO-71W24K62CPkrElY3g_snuC14IY";
const WEB = "https://fincadata.es";
const WFS = "https://ovc.catastro.meh.es/INSPIRE";
const FRESH_DAYS = 30;
const WORKERS = 2;
const RETRY_EVERY_MIN = 10;   // las zonas que no responden se vuelven a pedir cada 10 minutos…
const RETRY_ROUNDS = 12;      // …hasta 12 veces (unas 2 horas) o hasta que se completen

const DIR = path.dirname(process.execPath.toLowerCase().endsWith("bun.exe") || process.execPath.endsWith("/bun") ? process.argv[1] : process.execPath);
const CFG_FILE = path.join(DIR, "fincadata-descargador.json");
const LOG_FILE = path.join(DIR, "fincadata-descargador.log");
const AUTO = process.argv.includes("--auto");

// ------------------------------------------------------------------ utilidades
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (n) => Number(n).toLocaleString("es-ES");
const norm = (s) => String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const niceName = (n) => { const m = String(n || "").match(/^(.*),\s*(El|La|Els|Les|Los|Las|L'|el|la|els|les|l')$/); return m ? (/'$/.test(m[2]) ? m[2] + m[1] : `${m[2]} ${m[1]}`) : n; };
function log(msg) {
  const line = `[${new Date().toLocaleString("es-ES")}] ${msg}`;
  console.log(msg);
  try { fs.appendFileSync(LOG_FILE, line + "\n"); } catch (_) {}
}
function loadCfg() { try { return JSON.parse(fs.readFileSync(CFG_FILE, "utf8")); } catch (_) { return {}; } }
function saveCfg(c) { try { fs.writeFileSync(CFG_FILE, JSON.stringify(c, null, 2)); } catch (e) { log(`No se pudo guardar la configuración: ${e.message}`); } }

const rl = AUTO ? null : readline.createInterface({ input: process.stdin, output: process.stdout });
const ask = (q) => new Promise((res) => rl.question(q, (a) => res(a.trim())));
function askHidden(q) {
  // La contraseña no se muestra mientras se escribe
  return new Promise((res) => {
    process.stdout.write(q);
    const orig = rl._writeToOutput;
    rl._writeToOutput = () => {};
    rl.question("", (a) => { rl._writeToOutput = orig; process.stdout.write("\n"); res(a.trim()); });
  });
}

// ------------------------------------------------------------------ cuenta de FincaData
let session = null; // { access_token, refresh_token, expires_at }
async function auth(body, grant) {
  const r = await fetch(`${SUPA_URL}/auth/v1/token?grant_type=${grant}`, {
    method: "POST", headers: { apikey: SUPA_KEY, "Content-Type": "application/json" }, body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const m = j.error_description || j.msg || j.message || `Error ${r.status} al iniciar sesión`;
    throw new Error(/invalid login/i.test(m) ? "Correo o contraseña incorrectos." : /refresh token/i.test(m) ? "La sesión guardada ha caducado." : m);
  }
  session = { access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + (j.expires_in || 3600) * 1000 };
  return j;
}
async function token() {
  if (session && Date.now() > session.expires_at - 120000) {
    await auth({ refresh_token: session.refresh_token }, "refresh_token");
    const c = loadCfg(); c.refresh_token = session.refresh_token; saveCfg(c);
  }
  return session.access_token;
}
async function rest(pathq, opts = {}) {
  const r = await fetch(`${SUPA_URL}/rest/v1/${pathq}`, {
    ...opts, headers: { apikey: SUPA_KEY, Authorization: `Bearer ${await token()}`, "Content-Type": "application/json", ...(opts.headers || {}) }
  });
  const text = await r.text();
  if (!r.ok) {
    let m = text; try { m = JSON.parse(text).message || text; } catch (_) {}
    throw new Error(m);
  }
  return text ? JSON.parse(text) : null;
}

// ------------------------------------------------------------------ UTM (igual que la web)
const K0 = 0.9996, A = 6378137, F = 1 / 298.257222101, E2 = F * (2 - F), EP2 = E2 / (1 - E2);
function ll2utm(lat, lng, zone) {
  const lon0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180, p = lat * Math.PI / 180, l = lng * Math.PI / 180;
  const N = A / Math.sqrt(1 - E2 * Math.sin(p) ** 2), T = Math.tan(p) ** 2, C = EP2 * Math.cos(p) ** 2, Aa = Math.cos(p) * (l - lon0);
  const M = A * ((1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256) * p - (3 * E2 / 8 + 3 * E2 ** 2 / 32 + 45 * E2 ** 3 / 1024) * Math.sin(2 * p)
    + (15 * E2 ** 2 / 256 + 45 * E2 ** 3 / 1024) * Math.sin(4 * p) - (35 * E2 ** 3 / 3072) * Math.sin(6 * p));
  const x = K0 * N * (Aa + (1 - T + C) * Aa ** 3 / 6 + (5 - 18 * T + T * T + 72 * C - 58 * EP2) * Aa ** 5 / 120) + 500000;
  const y = K0 * (M + N * Math.tan(p) * (Aa * Aa / 2 + (5 - T + 9 * C + 4 * C * C) * Aa ** 4 / 24 + (61 - 58 * T + T * T + 600 * C - 330 * EP2) * Aa ** 6 / 720));
  return [x, y];
}
function utm2ll(x, y, zone) {
  const lon0 = ((zone - 1) * 6 - 180 + 3) * Math.PI / 180;
  const e1 = (1 - Math.sqrt(1 - E2)) / (1 + Math.sqrt(1 - E2));
  const mu = (y / K0) / (A * (1 - E2 / 4 - 3 * E2 ** 2 / 64 - 5 * E2 ** 3 / 256));
  const p1 = mu + (3 * e1 / 2 - 27 * e1 ** 3 / 32) * Math.sin(2 * mu) + (21 * e1 ** 2 / 16 - 55 * e1 ** 4 / 32) * Math.sin(4 * mu)
    + (151 * e1 ** 3 / 96) * Math.sin(6 * mu) + (1097 * e1 ** 4 / 512) * Math.sin(8 * mu);
  const N1 = A / Math.sqrt(1 - E2 * Math.sin(p1) ** 2), T1 = Math.tan(p1) ** 2, C1 = EP2 * Math.cos(p1) ** 2;
  const R1 = A * (1 - E2) / (1 - E2 * Math.sin(p1) ** 2) ** 1.5, D = (x - 500000) / (N1 * K0);
  const lat = p1 - (N1 * Math.tan(p1) / R1) * (D * D / 2 - (5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * EP2) * D ** 4 / 24
    + (61 + 90 * T1 + 298 * C1 + 45 * T1 * T1 - 252 * EP2 - 3 * C1 * C1) * D ** 6 / 720);
  const lng = lon0 + (D - (1 + 2 * T1 + C1) * D ** 3 / 6 + (5 - 2 * C1 + 28 * T1 - 3 * C1 * C1 + 8 * EP2 + 24 * T1 * T1) * D ** 5 / 120) / Math.cos(p1);
  return [lat * 180 / Math.PI, lng * 180 / Math.PI];
}
const utmZone = (lng) => (lng < -12 ? 28 : lng < -6 ? 29 : lng < 0 ? 30 : 31);

// ------------------------------------------------------------------ Catastro (misma lógica que la web)
const USES = ["", "1_residential", "2_agriculture", "3_industrial", "4_1_office", "4_2_retail", "4_3_publicServices"];
const CONDS = ["", "functional", "declined", "ruin"];
const USE_IDX = Object.fromEntries(USES.map((u, i) => [u, i]));
const COND_IDX = Object.fromEntries(CONDS.map((c, i) => [c, i]));

const BROWSER_HEADERS = {
  "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  Accept: "application/xml,text/xml;q=0.9,*/*;q=0.8",
  "Accept-Language": "es-ES,es;q=0.9",
  Referer: "https://www.sedecatastro.gob.es/"
};
const errors = new Map(); // motivo → veces
function noteError(e) {
  const msg = String((e && (e.cause?.code || e.code)) ? `${e.message} (${e.cause?.code || e.code})` : e?.message || e).slice(0, 200);
  errors.set(msg, (errors.get(msg) || 0) + 1);
  if (errors.get(msg) === 1) { try { fs.appendFileSync(LOG_FILE, `[${new Date().toLocaleString("es-ES")}] Zona sin respuesta: ${msg}\n`); } catch (_) {} }
}
// Si la conexión directa del programa no llega al Catastro (algunas redes o el propio Catastro cortan a programas
// desconocidos), se descarga con el curl.exe que trae Windows 10 y 11, que conecta como el resto del sistema.
let useCurl = false;
function curlText(url) {
  const { execFile } = require("child_process");
  const args = ["-s", "-S", "-L", "--compressed", "--max-time", "90", "-w", "\n%{http_code}"];
  for (const [k, v] of Object.entries(BROWSER_HEADERS)) args.push("-H", `${k}: ${v}`);
  args.push(url);
  return new Promise((resolve, reject) => {
    execFile(process.platform === "win32" ? "curl.exe" : "curl", args, { maxBuffer: 200 * 1024 * 1024, windowsHide: true }, (err, out, errOut) => {
      if (err) return reject(new Error(`curl: ${String(errOut || err.message).trim().slice(0, 160)}`));
      const i = out.lastIndexOf("\n"); const code = +out.slice(i + 1); const text = out.slice(0, i);
      if (code >= 400) return reject(new Error(`el Catastro respondió con el error HTTP ${code}`));
      resolve(text);
    });
  });
}
async function wfsText(url) {
  if (useCurl) return checkWfs(await retry(() => curlText(url)));
  try { return await wfsFetch(url); }
  catch (e) {
    if (e.wfs || !/ETIMEDOUT|ECONNRESET|ECONNREFUSED|Unable to connect|fetch failed|certificate|TLS|socket/i.test(`${e.message} ${e.code || ""} ${e.cause?.code || ""}`)) throw e;
    const text = await curlText(url).catch(() => null);
    if (text == null) throw e;
    if (!useCurl) { useCurl = true; log("La conexión directa con el Catastro falla: se sigue descargando con curl de Windows."); }
    return checkWfs(text);
  }
}
async function retry(fn) { let last; for (let i = 0; i < 3; i++) { try { return await fn(); } catch (e) { last = e; await sleep(2000 * (i + 1)); } } throw last; }
function checkWfs(text) {
  if (/^\s*<!doctype html|<html[\s>]/i.test(text) && !/member/i.test(text)) throw new Error("el Catastro devolvió una página web en lugar de datos (posible bloqueo o mantenimiento)");
  if (/ExceptionReport|ExceptionText/i.test(text) && !/member/i.test(text)) {
    if (/No records|no se han encontrado/i.test(text)) return "";
    const e = new Error((text.match(/<(?:[\w-]+:)?ExceptionText>([^<]*)/i) || [])[1] || "El Catastro rechazó la consulta"); e.wfs = true; throw e;
  }
  return text;
}
async function wfsFetch(url) {
  let last;
  for (let i = 0; i < 3; i++) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 60000);
    try {
      // El Catastro rechaza las peticiones que no parecen de un navegador
      const r = await fetch(url, { signal: ctrl.signal, headers: BROWSER_HEADERS });
      const text = await r.text();
      if (!r.ok) throw new Error(`el Catastro respondió con el error HTTP ${r.status}`);
      if (/^\s*<!doctype html|<html[\s>]/i.test(text) && !/member/i.test(text)) throw new Error("el Catastro devolvió una página web en lugar de datos (posible bloqueo o mantenimiento)");
      if (/ExceptionReport|ExceptionText/i.test(text) && !/member/i.test(text)) {
        if (/No records|no se han encontrado/i.test(text)) return "";
        const e = new Error((text.match(/<(?:[\w-]+:)?ExceptionText>([^<]*)/i) || [])[1] || "El Catastro rechazó la consulta"); e.wfs = true; throw e;
      }
      return text;
    } catch (e) { last = e; if (e.wfs) throw e; await sleep(2000 * (i + 1)); } finally { clearTimeout(t); }
  }
  throw last;
}
// Lectura del GML sin librerías: se separa el texto en entidades por su etiqueta (Building, CadastralParcel…)
const members = (text, name) => text.split(new RegExp(`<(?:[\\w-]+:)?${name}[\\s>]`)).slice(1);
const tagRe = (name) => new RegExp(`<(?:[\\w-]+:)?${name}(?:\\s[^>]*)?>([^<]*)<`);
const firstTag = (s, name) => ((s.match(tagRe(name)) || [])[1] || "").trim();
function ringsOf(s, conv) {
  const out = [];
  const re = /<(?:[\w-]+:)?exterior[\s>]([\s\S]*?)<\/(?:[\w-]+:)?exterior>/g;
  let m;
  while ((m = re.exec(s))) {
    const v = firstTag(m[1], "posList").split(/\s+/).map(Number);
    const pts = [];
    for (let i = 0; i + 1 < v.length; i += 2) pts.push(conv(v[i], v[i + 1]));
    if (pts.length >= 3) out.push(pts);
  }
  return out;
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
  const z = utmZone((w + e) / 2);
  const [x1, y1] = ll2utm(s, w, z), [x2, y2] = ll2utm(n, e, z), [x3, y3] = ll2utm(s, e, z), [x4, y4] = ll2utm(n, w, z);
  const bb = [Math.min(x1, x4), Math.min(y1, y3), Math.max(x2, x3), Math.max(y2, y4)].map((v) => v.toFixed(1)).join(",");
  const svc = type === "cp:CadastralParcel" ? "wfsCP" : type === "ad:Address" ? "wfsAD" : "wfsBU";
  const text = await wfsText(`${WFS}/${svc}.aspx?service=wfs&version=2.0.0&request=GetFeature&typenames=${type}&bbox=${bb}&srsname=EPSG::258${z}`);
  return { text, conv: (a, b) => utm2ll(a, b, z) };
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
async function buildTile(s, w, n, e, depth = 0) {
  try {
    const [cp, bu, bp, ad] = await Promise.all([fetchLayer("cp:CadastralParcel", s, w, n, e), fetchLayer("bu:Building", s, w, n, e), fetchLayer("bu:BuildingPart", s, w, n, e),
      fetchLayer("ad:Address", s, w, n, e).catch(() => ({ text: "", conv: null }))]);
    const P = new Map(), B = new Map(), Fl = new Map();
    if (bp.text) members(bp.text, "BuildingPart").forEach((el) => {
      const rc = firstTag(el, "localId").slice(0, 14).toUpperCase();
      const up = parseInt(firstTag(el, "numberOfFloorsAboveGround"), 10), dn = parseInt(firstTag(el, "numberOfFloorsBelowGround"), 10);
      const [a, b] = Fl.get(rc) || [null, null];
      Fl.set(rc, [Number.isFinite(up) ? Math.max(a || 0, up) : a, Number.isFinite(dn) ? Math.max(b || 0, dn) : b]);
    });
    if (cp.text) members(cp.text, "CadastralParcel").forEach((el) => {
      const rc = (firstTag(el, "nationalCadastralReference") || firstTag(el, "localId")).slice(0, 14).toUpperCase();
      const rings = ringsOf(el, cp.conv);
      if (rc && rings.length) P.set(rc, [rc, Math.round(parseFloat(firstTag(el, "areaValue"))) || null, rings]);
    });
    if (bu.text) members(bu.text, "Building").forEach((el) => {
      const rc = firstTag(el, "localId").slice(0, 14).toUpperCase();
      const rings = ringsOf(el, bu.conv);
      if (!rc || !rings.length) return;
      const iv = (nm) => { const v = parseInt(firstTag(el, nm), 10); return Number.isFinite(v) ? v : null; };
      const oa = (el.match(/<(?:[\w-]+:)?officialArea[\s>]([\s\S]*?)<\/(?:[\w-]+:)?officialArea>/) || [])[1];
      const area = oa ? Math.round(parseFloat(firstTag(oa, "value"))) || null : null;
      const yr = parseInt(firstTag(el, "beginning").slice(0, 4), 10);
      const [up, dn] = Fl.get(rc) || [null, null];
      B.set(rc, [rc, USE_IDX[firstTag(el, "currentUse")] || 0, Number.isFinite(yr) ? yr : null, iv("numberOfDwellings"), iv("numberOfBuildingUnits"), area, COND_IDX[firstTag(el, "conditionOfConstruction")] || 0, up, dn, rings]);
    });
    let A = {};
    try { A = parseAddresses(ad.text, ad.conv, P); } catch (_) {}
    return { P, B, A };
  } catch (err) {
    if (depth < 2 && err.wfs) {
      const mla = (s + n) / 2, mlo = (w + e) / 2;
      const parts = await Promise.all([[s, w, mla, mlo], [s, mlo, mla, e], [mla, w, n, mlo], [mla, mlo, n, e]].map((q) => buildTile(...q, depth + 1)));
      const P = new Map(), B = new Map(), A = {};
      parts.forEach((x) => { x.P.forEach((v, k) => P.set(k, v)); x.B.forEach((v, k) => B.set(k, v)); Object.assign(A, x.A || {}); });
      return { P, B, A };
    }
    throw err;
  }
}
const centroid = (r) => [r.reduce((a, p) => a + p[0], 0) / r.length, r.reduce((a, p) => a + p[1], 0) / r.length];
async function saveTile(a, b) {
  const k = `${a}_${b}`, m = 0.0015;
  const { P, B, A } = await buildTile(a / 100 - m, b / 100 - m, (a + 1) / 100 + m, (b + 1) / 100 + m);
  const inK = (rings) => { const r = rings.reduce((x, y) => (y.length > x.length ? y : x), rings[0]); const c = centroid(r); return `${Math.floor(c[0] * 100)}_${Math.floor(c[1] * 100)}` === k; };
  const t = { p: [...P.values()].filter((x) => inK(x[2])).map((x) => [x[0], x[1], x[2].map(pack)]),
    b: [...B.values()].filter((x) => inK(x[9])).map((x) => [...x.slice(0, 9), x[9].map(pack)]) };
  const addr = {};
  t.p.forEach(([rc]) => { if (A?.[rc]) addr[rc] = A[rc]; });
  if (Object.keys(addr).length) t.a = addr;
  if (!t.p.length && !t.b.length) return 0;
  await rest("cat_tiles", { method: "POST", headers: { Prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify([{ k, data: JSON.stringify(t), updated_at: new Date().toISOString() }]) });
  return t.p.length;
}

// ------------------------------------------------------------------ municipios
function tilesForGeometry(geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.type === "MultiPolygon" ? geom.coordinates : [];
  const inRing = (ring, x, y) => { let c = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [x1, y1] = ring[i], [x2, y2] = ring[j]; if ((y1 > y) !== (y2 > y) && x < ((x2 - x1) * (y - y1)) / (y2 - y1) + x1) c = !c; } return c; };
  const inside = (x, y) => polys.some((p) => inRing(p[0], x, y) && !p.slice(1).some((h) => inRing(h, x, y)));
  const out = new Map();
  polys.forEach((p) => p[0].forEach(([x, y]) => { const a = Math.floor(y * 100), b = Math.floor(x * 100); out.set(`${a}_${b}`, [a, b]); }));
  const pts = polys.flatMap((p) => p[0]);
  let la0 = 90, la1 = -90, lo0 = 180, lo1 = -180;
  for (const [x, y] of pts) { if (y < la0) la0 = y; if (y > la1) la1 = y; if (x < lo0) lo0 = x; if (x > lo1) lo1 = x; }
  for (let a = Math.floor(la0 * 100); a <= Math.floor(la1 * 100); a++) {
    for (let b = Math.floor(lo0 * 100); b <= Math.floor(lo1 * 100); b++) {
      const k = `${a}_${b}`; if (out.has(k)) continue;
      outer: for (const fy of [0.02, 0.5, 0.98]) for (const fx of [0.02, 0.5, 0.98]) {
        if (inside((b + fx) / 100, (a + fy) / 100)) { out.set(k, [a, b]); break outer; }
      }
    }
  }
  return [...out.values()];
}
async function loadMunis() {
  const cache = path.join(DIR, "fincadata-municipios.json");
  try {
    const st = fs.statSync(cache);
    if (Date.now() - st.mtimeMs < 60 * 86400000) return JSON.parse(fs.readFileSync(cache, "utf8"));
  } catch (_) {}
  log("Descargando la lista de municipios…");
  const r = await fetch(`${WEB}/data/precios_mapa.json`);
  if (!r.ok) throw new Error(`No se pudo descargar la lista de municipios (${r.status})`);
  const d = await r.json();
  const list = d.features.map((f) => ({ c: f.properties.c, n: niceName(f.properties.n), g: f.geometry }));
  try { fs.writeFileSync(cache, JSON.stringify(list)); } catch (_) {}
  return list;
}
const PROV = { "01": "Álava", "02": "Albacete", "03": "Alicante", "04": "Almería", "05": "Ávila", "06": "Badajoz", "07": "Baleares", "08": "Barcelona", "09": "Burgos", "10": "Cáceres", "11": "Cádiz", "12": "Castellón", "13": "Ciudad Real", "14": "Córdoba", "15": "A Coruña", "16": "Cuenca", "17": "Girona", "18": "Granada", "19": "Guadalajara", "20": "Gipuzkoa", "21": "Huelva", "22": "Huesca", "23": "Jaén", "24": "León", "25": "Lleida", "26": "La Rioja", "27": "Lugo", "28": "Madrid", "29": "Málaga", "30": "Murcia", "31": "Navarra", "32": "Ourense", "33": "Asturias", "34": "Palencia", "35": "Las Palmas", "36": "Pontevedra", "37": "Salamanca", "38": "S. C. Tenerife", "39": "Cantabria", "40": "Segovia", "41": "Sevilla", "42": "Soria", "43": "Tarragona", "44": "Teruel", "45": "Toledo", "46": "Valencia", "47": "Valladolid", "48": "Bizkaia", "49": "Zamora", "50": "Zaragoza", "51": "Ceuta", "52": "Melilla" };

async function pickMunis(all, prev) {
  console.log("\nEscribe los municipios separados por comas (por ejemplo: Alella, Teià, El Masnou).");
  console.log("También puedes escribir «provincia Barcelona» para todos los de una provincia.");
  if (prev?.length) console.log(`Pulsa Intro sin escribir nada para repetir: ${prev.map((m) => m.n).join(", ")}`);
  const ans = await ask("> ");
  if (!ans && prev?.length) return prev.map((p) => all.find((m) => m.c === p.c)).filter(Boolean);
  const chosen = [];
  for (const part of ans.split(",").map((s) => s.trim()).filter(Boolean)) {
    const pm = part.match(/^provincia\s+(.+)$/i);
    if (pm) {
      const pc = Object.entries(PROV).find(([, v]) => norm(v) === norm(pm[1]))?.[0];
      if (!pc) { console.log(`  No conozco la provincia «${pm[1]}».`); continue; }
      const ms = all.filter((m) => m.c.slice(0, 2) === pc);
      console.log(`  Provincia de ${PROV[pc]}: ${ms.length} municipios.`);
      chosen.push(...ms); continue;
    }
    const q = norm(part);
    let hits = all.filter((m) => norm(m.n) === q);
    if (!hits.length) hits = all.filter((m) => norm(m.n).includes(q));
    if (!hits.length) { console.log(`  No encuentro «${part}».`); continue; }
    if (hits.length === 1) { chosen.push(hits[0]); console.log(`  ✓ ${hits[0].n} (${PROV[hits[0].c.slice(0, 2)] || ""})`); continue; }
    console.log(`  Hay varios para «${part}»:`);
    hits.slice(0, 15).forEach((m, i) => console.log(`    ${i + 1}. ${m.n} (${PROV[m.c.slice(0, 2)] || ""})`));
    const k = parseInt(await ask("  Número (Intro para saltar): "), 10);
    if (hits[k - 1]) { chosen.push(hits[k - 1]); console.log(`  ✓ ${hits[k - 1].n}`); }
  }
  return [...new Map(chosen.map((m) => [m.c, m])).values()];
}

// ------------------------------------------------------------------ programa
async function main() {
  console.log("==============================================");
  console.log("  FincaData · Descargador de municipios del Catastro");
  console.log("==============================================\n");
  const cfg = loadCfg();

  // 1. Sesión
  if (cfg.refresh_token) {
    try { await auth({ refresh_token: cfg.refresh_token }, "refresh_token"); log(`Sesión iniciada como ${cfg.email || "administrador"}.`); }
    catch (_) { session = null; }
  }
  if (!session) {
    if (AUTO) throw new Error("La sesión guardada ha caducado. Abre el programa sin --auto para volver a entrar.");
    const email = (await ask(`Correo de tu cuenta de FincaData${cfg.email ? ` [${cfg.email}]` : ""}: `)) || cfg.email;
    const pass = await askHidden("Contraseña: ");
    await auth({ email, password: pass }, "password");
    cfg.email = email;
    log(`Sesión iniciada como ${email}.`);
  }
  cfg.refresh_token = session.refresh_token; saveCfg(cfg);
  const isAdmin = await rest("rpc/is_vv_admin", { method: "POST", body: "{}" }).catch(() => false);
  if (isAdmin !== true) throw new Error("Esta cuenta no es administradora de FincaData: solo el administrador puede guardar los datos del Catastro.");

  // 2. Municipios
  const all = await loadMunis();
  let munis;
  if (AUTO) {
    munis = (cfg.munis || []).map((p) => all.find((m) => m.c === p.c)).filter(Boolean);
    if (!munis.length) throw new Error("No hay municipios guardados. Abre el programa sin --auto la primera vez.");
  } else {
    munis = await pickMunis(all, cfg.munis);
    if (!munis.length) throw new Error("No has elegido ningún municipio.");
  }
  cfg.munis = munis.map((m) => ({ c: m.c, n: m.n })); saveCfg(cfg);

  // 3. Zonas ya guardadas en la cuenta
  log("Consultando las zonas ya descargadas…");
  const have = new Map();
  for (let off = 0; off < 200000; off += 1000) {
    const rows = await rest(`cat_tiles?select=k,updated_at&order=k&limit=1000&offset=${off}`);
    rows.forEach((r) => have.set(r.k, Date.parse(r.updated_at) || 0));
    if (rows.length < 1000) break;
  }
  const jobs = munis.map((m) => ({ m, keys: tilesForGeometry(m.g) }));
  // Las zonas guardadas antes de incluir las direcciones (29/12/2026) se vuelven a descargar
  const ADDR_SINCE = Date.parse("2026-12-29T08:00:00Z");
  const fresh = (k) => (have.get(k) || 0) > ADDR_SINCE && Date.now() - (have.get(k) || 0) < FRESH_DAYS * 86400000;
  const seen = new Set();
  const queue = [];
  jobs.forEach(({ m, keys }) => keys.forEach(([a, b]) => { const k = `${a}_${b}`; if (seen.has(k)) return; seen.add(k); if (!fresh(k)) queue.push({ a, b, k, muni: m.n }); }));
  log(`${munis.length} municipio(s): ${munis.map((m) => m.n).join(", ")}`);
  log(`${fmt(seen.size)} zonas en total · ${fmt(seen.size - queue.length)} ya al día · ${fmt(queue.length)} por descargar.`);
  if (!AUTO && queue.length) {
    const ok = await ask("¿Empezar? (S/n): ");
    if (/^n/i.test(ok)) return;
  }

  // 4. Descarga
  const t0 = Date.now();
  let done = 0, parcels = 0, failed = [];
  const total = queue.length;
  const progress = (item) => {
    const pct = total ? Math.round((done / total) * 100) : 100;
    const el = (Date.now() - t0) / 1000, eta = done ? Math.round((el / done) * (total - done) / 60) : null;
    process.stdout.write(`\r  ${pct}% · ${fmt(done)}/${fmt(total)} zonas · ${fmt(parcels)} parcelas · ${failed.length} sin respuesta${eta != null ? ` · quedan ~${eta} min` : ""} · ${item?.muni || ""}        `);
  };
  const run = async (list, workers) => {
    const q = list.slice(); const bad = [];
    const worker = async () => {
      while (q.length) {
        const it = q.shift();
        try { parcels += await saveTile(it.a, it.b); }
        catch (e) {
          if (/row-level|permission|JWT/i.test(e.message)) throw new Error(`La cuenta no puede guardar los datos: ${e.message}`);
          noteError(e);
          bad.push(it);
        }
        done++; progress(it);
      }
    };
    await Promise.all(Array.from({ length: workers }, worker));
    return bad;
  };
  failed = await run(queue, WORKERS);
  // Reintentos: primero al momento y despacio; después cada RETRY_EVERY_MIN minutos hasta completar
  for (let round = 0; failed.length && round <= RETRY_ROUNDS; round++) {
    console.log("");
    const wait = round === 0 ? 15000 : RETRY_EVERY_MIN * 60000;
    if (errors.size) log(`Motivo: ${[...errors.keys()].slice(0, 3).join(" · ")}`);
    log(`${failed.length} zonas no respondieron. Reintento ${round + 1} de ${RETRY_ROUNDS + 1} ${round === 0 ? "en 15 segundos" : `en ${RETRY_EVERY_MIN} minutos`} (puedes cerrar la ventana si no quieres esperar; lo descargado ya está guardado).`);
    await sleep(wait);
    done -= failed.length;
    failed = await run(failed, 1);
  }
  console.log("");
  const min = Math.round((Date.now() - t0) / 60000);
  log(`Terminado en ${min} min: ${fmt(parcels)} parcelas guardadas en ${fmt(total - failed.length)} zonas.${failed.length ? ` ${failed.length} zonas no respondieron: vuelve a ejecutar el programa más tarde para completarlas.` : ""}`);
  cfg.last_run = new Date().toISOString(); saveCfg(cfg);
}

main()
  .catch((e) => { console.log(""); log(`ERROR: ${e.message}`); process.exitCode = 1; })
  .finally(async () => {
    if (!AUTO) { await ask("\nPulsa Intro para cerrar."); rl.close(); }
  });
