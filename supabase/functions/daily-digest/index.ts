// FincaData · Resumen diario por email para agentes
// Cada mañana, a la hora que elige el agente, un email con:
//   - anuncios nuevos en su zona de captación (webs de inmobiliarias, Landerist CC BY 4.0)
//   - bajadas de precio en la zona (solo las que aún no se le han enviado)
//   - anuncios nuevos que encajan con sus compradores
//   - su agenda de hoy (visitas, llamadas y tareas)
//   - el termómetro de la zona (oferta activa, nuevos de la semana, días publicados, precio pedido)
// Se ejecuta cada hora (ver AVISOS.md); solo envía a quien le toca a esa hora y aún no lo ha recibido hoy.
// Secretos (los mismos que buyer-alerts): RESEND_API_KEY, ALERT_FROM, SITE_URL, CRON_SECRET.
// Prueba desde la web: POST ?test=1 con la sesión del usuario (Authorization: Bearer <token>) → se lo envía solo a él.
import { createClient } from "jsr:@supabase/supabase-js@2";

const env = (k: string) => Deno.env.get(k) ?? "";
const DAY = 86400000;
const MAX_NEW = 12, MAX_DROPS = 8;
const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
const fmt = (n: number) => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ".");
const norm = (s: unknown) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const median = (a: number[]) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

type Pref = {
  user_id: string; enabled: boolean; hour: number; zone_lat: number | null; zone_lng: number | null; zone_km: number; zone_name: string;
  include_new: boolean; include_drops: boolean; include_buyers: boolean; include_agenda: boolean; include_market: boolean;
  sent_drops: string[]; last_sent_at: string | null; unsub_token: string;
};
type Item = {
  id: string; lat: number; lng: number; op: string; price: number; area: number; beds: number | null; baths: number | null;
  since: string | null; until: string | null; title: string; town: string; url: string; host: string; p0: number | null; km: number;
};

// Hora y fecha en Madrid
function madrid(now = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Madrid", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hour12: false })
    .formatToParts(now).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) % 24 };
}

// ---- Anuncios (los mismos archivos públicos que usa la web) ----
const SUB: Record<string, string> = { apartment: "Piso", penthouse: "Ático", duplex: "Dúplex", studio: "Estudio", house: "Casa", detached: "Casa independiente", semidetached: "Casa pareada", terraced: "Casa adosada", rustic: "Casa rústica", loft: "Loft", chalet: "Chalet", villa: "Villa" };
const KIND: Record<string, string> = { home: "Vivienda", land: "Terreno", premise: "Local", office: "Oficina", industrial: "Nave", garage: "Garaje", building: "Edificio", storage: "Trastero" };
let meta: any = null;
const cells = new Map<string, any[] | null>();
async function loadMeta(site: string) {
  if (!meta) meta = await fetch(`${site}data/oferta/meta.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
  return meta;
}
async function cell(site: string, k: string) {
  if (cells.has(k)) return cells.get(k)!;
  let rows: any[] | null = null;
  if (meta?.teselas?.includes(k)) {
    const d = await fetch(`${site}data/oferta/c_${k}.json`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    rows = d?.r ? d.r.map((r: unknown[]) => Object.fromEntries(d.c.map((c: string, i: number) => [c, r[i]]))) : null;
  }
  cells.set(k, rows);
  return rows;
}
const distKm = (a: number, b: number, c: number, d: number) => {
  const R = 6371, dLat = ((c - a) * Math.PI) / 180, dLng = ((d - b) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a * Math.PI) / 180) * Math.cos((c * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
};
async function itemsNear(site: string, lat: number, lng: number, km: number): Promise<Item[]> {
  await loadMeta(site);
  if (!meta) return [];
  const pad = km / 111 + 0.01, padLng = km / (111 * Math.cos((lat * Math.PI) / 180)) + 0.01;
  const keys = new Set<string>();
  for (const a of [lat - pad, lat + pad]) for (const b of [lng - padLng, lng + padLng]) keys.add(`${Math.floor(a * 2)}_${Math.floor(b * 2)}`);
  const out: Item[] = [];
  for (const k of keys) {
    for (const r of (await cell(site, k)) || []) {
      const d = distKm(lat, lng, r.lat, r.lng);
      if (d > km || !r.price) continue;
      const host = meta.hosts?.[r.host] || "";
      const kind = r.k ? (meta.tipos?.[r.k] || "home") : "home";
      const sub = meta.subtipos?.[r.sub] || "";
      out.push({
        id: `${r.host}:${r.path}`, lat: r.lat, lng: r.lng, op: r.op ? "alquilar" : "comprar", price: r.price, area: r.m2, beds: r.beds, baths: r.baths,
        since: r.since, until: r.until, title: kind === "home" ? (SUB[sub] || "Vivienda") : KIND[kind] || "Inmueble",
        town: r.t != null ? meta.municipios?.[r.t] || "" : "", url: /^https?:/.test(r.path) ? r.path : `https://${host}${r.path}`,
        host: host.replace(/^www\./, ""), p0: r.p0 || null, km: d,
      });
    }
  }
  return out;
}

// ---- Email ----
function row(it: Item, extra = "") {
  const feats = [it.area ? `${fmt(it.area)} m²` : "", it.beds ? `${it.beds} hab.` : "", it.op === "comprar" && it.area ? `${fmt(it.price / it.area)} €/m²` : ""].filter(Boolean).join(" · ");
  return `<tr><td style="padding:8px 0;border-bottom:1px solid #e2e8f0;font-size:14px;">
    <a href="${esc(it.url)}" style="color:#0f172a;font-weight:700;text-decoration:none;">${esc(it.title)}${it.town ? ` · ${esc(it.town)}` : ""}</a>
    <span style="float:right;color:#15803d;font-weight:800;">${fmt(it.price)} €${it.op === "alquilar" ? "/mes" : ""}</span><br>
    <span style="color:#64748b;font-size:12px;">${esc(feats)}${extra ? ` · ${extra}` : ""} · ${esc(it.host)}</span></td></tr>`;
}
const section = (title: string, body: string) =>
  `<tr><td style="padding:16px 22px 4px;"><div style="font-size:15px;font-weight:800;color:#0f172a;margin-bottom:4px;">${title}</div>${body}</td></tr>`;

Deno.serve(async (req) => {
  for (const k of ["RESEND_API_KEY", "ALERT_FROM", "SITE_URL"]) if (!env(k)) return new Response(`Falta el secreto ${k}`, { status: 500 });
  const site = env("SITE_URL").replace(/\/?$/, "/");
  const sb = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false } });
  const url = new URL(req.url);
  const test = url.searchParams.get("test") === "1", dry = url.searchParams.get("dry") === "1";
  const cors = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "authorization, content-type, apikey, x-client-info" };
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });

  let prefs: Pref[] = [];
  const { date, hour } = madrid();
  if (test) {
    // Envío de prueba: solo al usuario que lo pide, con su sesión
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = await sb.auth.getUser(token);
    if (!u?.user) return new Response("Inicia sesión para pedir el email de prueba", { status: 401, headers: cors });
    const { data } = await sb.from("digest_prefs").select("*").eq("user_id", u.user.id).maybeSingle();
    if (!data) return new Response("Guarda antes tus preferencias del resumen diario", { status: 400, headers: cors });
    prefs = [data as Pref];
  } else {
    const secret = env("CRON_SECRET");
    if (!secret || req.headers.get("x-cron-secret") !== secret) return new Response("No autorizado", { status: 401 });
    const { data, error } = await sb.from("digest_prefs").select("*").eq("enabled", true).eq("hour", hour);
    if (error) return new Response(`Error leyendo preferencias: ${error.message}`, { status: 500 });
    prefs = ((data || []) as Pref[]).filter((p) => !p.last_sent_at || madrid(new Date(p.last_sent_at)).date < date);
  }

  const result: Array<Record<string, unknown>> = [];
  for (const p of prefs) {
    const { data: u } = await sb.auth.admin.getUserById(p.user_id);
    const email = u?.user?.email || "";
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) continue;
    const name = String(u?.user?.user_metadata?.name || "").split(" ")[0];
    const from = p.last_sent_at ? Date.parse(p.last_sent_at) : Date.now() - DAY;
    const fromDay = new Date(from).toISOString().slice(0, 10);
    const blocks: string[] = [];
    let items: Item[] = [], newOnes: Item[] = [], drops: Item[] = [];

    if (p.zone_lat != null && p.zone_lng != null) {
      items = await itemsNear(site, p.zone_lat, p.zone_lng, p.zone_km || 2);
      const active = items.filter((i) => !i.until);
      newOnes = active.filter((i) => i.since && i.since >= fromDay).sort((a, b) => String(b.since).localeCompare(String(a.since)) || a.km - b.km);
      drops = active.filter((i) => i.p0 && i.p0 > i.price * 1.005 && !p.sent_drops.includes(`${i.id}:${i.price}`));
      const zoneTxt = esc(p.zone_name || `${fmt((p.zone_km || 2) * 1000)} m alrededor de tu zona`);
      if (p.include_new) blocks.push(section(`🆕 Anuncios nuevos en ${zoneTxt} (${newOnes.length})`, newOnes.length
        ? `<table width="100%" cellpadding="0" cellspacing="0">${newOnes.slice(0, MAX_NEW).map((i) => row(i)).join("")}</table>${newOnes.length > MAX_NEW ? `<p style="font-size:12px;color:#64748b;">Y ${newOnes.length - MAX_NEW} más en <a href="${site}">FincaData</a> → Anuncios nuevos.</p>` : ""}`
        : `<p style="font-size:13px;color:#64748b;margin:0;">No se ha publicado nada nuevo desde el último resumen.</p>`));
      if (p.include_drops && drops.length) blocks.push(section(`📉 Bajadas de precio (${drops.length})`,
        `<table width="100%" cellpadding="0" cellspacing="0">${drops.slice(0, MAX_DROPS).map((i) => row(i, `<b style="color:#c2410c;">antes ${fmt(i.p0!)} € (−${String(Math.round((1 - i.price / i.p0!) * 1000) / 10).replace(".", ",")} %)</b>`)).join("")}</table>`));
      if (p.include_market && items.length >= 10) {
        const ref = meta?.fecha ? Date.parse(meta.fecha) + DAY : Date.now();
        const sale = active.filter((i) => i.op === "comprar");
        const ages = sale.filter((i) => i.since).map((i) => (ref - Date.parse(i.since!)) / DAY).filter((d) => d >= 0 && d < 2000);
        const pm2 = median(sale.filter((i) => i.area >= 25).map((i) => i.price / i.area).filter((v) => v >= 100 && v <= 30000));
        const week = items.filter((i) => i.since && Date.parse(i.since) > ref - 7 * DAY).length;
        const age = median(ages);
        const temp = age == null ? "" : age < 90 ? "caliente 🔥" : age <= 210 ? "templado" : "frío ❄️";
        blocks.push(section("🌡 Termómetro de tu zona", `<p style="font-size:13px;color:#334155;margin:0;line-height:1.6;">
          ${fmt(sale.length)} inmuebles en venta · ${fmt(week)} anuncios nuevos esta semana${age != null ? ` · llevan una mediana de ${fmt(age)} días publicados (mercado ${temp})` : ""}${pm2 ? ` · precio pedido mediano ${fmt(pm2)} €/m²` : ""}.</p>`));
      }
    }

    if (p.include_buyers && newOnes.length) {
      const { data: buyers } = await sb.from("crm_buyers").select("id, name, op, zones, max_price, min_area, min_rooms").eq("owner_id", p.user_id).limit(200);
      const lines: string[] = [];
      for (const b of buyers || []) {
        const zones = String(b.zones || "").split(",").map(norm).filter(Boolean);
        const m = newOnes.filter((i) => i.op === (b.op || "comprar") && (!b.max_price || i.price <= b.max_price) && (!b.min_area || (i.area || 0) >= b.min_area)
          && (!b.min_rooms || (i.beds || 0) >= b.min_rooms) && (!zones.length || zones.some((z) => norm(i.town).includes(z))));
        if (m.length) lines.push(`<li style="margin:3px 0;"><b>${esc(b.name || "Comprador")}</b>: ${m.length} anuncio${m.length === 1 ? "" : "s"} nuevo${m.length === 1 ? "" : "s"} · <a href="${esc(m[0].url)}">${esc(m[0].title)} ${fmt(m[0].price)} €</a>${m.length > 1 ? " y más" : ""}</li>`);
      }
      if (lines.length) blocks.push(section("🤝 Encajan con tus compradores", `<ul style="font-size:13px;color:#334155;padding-left:18px;margin:0;">${lines.slice(0, 10).join("")}</ul>`));
    }

    if (p.include_agenda) {
      const start = new Date(`${date}T00:00:00+01:00`).getTime();
      const { data: evs } = await sb.from("crm_events").select("kind, at, title, done").eq("owner_id", p.user_id)
        .gte("at", new Date(start - 2 * 3600000).toISOString()).lt("at", new Date(start + DAY + 2 * 3600000).toISOString()).order("at");
      const today = (evs || []).filter((e) => !e.done && e.kind !== "nota" && madrid(new Date(e.at)).date === date);
      if (today.length) blocks.push(section(`📅 Tu agenda de hoy (${today.length})`, `<ul style="font-size:13px;color:#334155;padding-left:18px;margin:0;">${today.map((e) =>
        `<li style="margin:3px 0;"><b>${new Date(e.at).toLocaleTimeString("es-ES", { timeZone: "Europe/Madrid", hour: "2-digit", minute: "2-digit" })}</b> · ${esc(e.title || e.kind)}</li>`).join("")}</ul>`));
    }

    const hasNews = newOnes.length || drops.length || blocks.some((b) => b.includes("🤝") || b.includes("📅"));
    if (!hasNews && !test) { result.push({ user: p.user_id, skipped: "sin novedades" }); continue; }
    if (!blocks.length) blocks.push(section("Sin novedades", `<p style="font-size:13px;color:#64748b;margin:0;">Elige tu zona de captación en FincaData (Avisos → Elegir zona) para recibir anuncios nuevos y bajadas de precio.</p>`));

    const unsub = `${site}baja.html?d=${encodeURIComponent(p.unsub_token)}`;
    const fecha = new Date().toLocaleDateString("es-ES", { timeZone: "Europe/Madrid", weekday: "long", day: "numeric", month: "long" });
    const html = `<!doctype html><html><body style="margin:0;background:#f1f5f9;font-family:Arial,Helvetica,sans-serif;">
      <table width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:20px 10px;">
      <table width="100%" style="max-width:620px;background:#fff;border-radius:12px;" cellpadding="0" cellspacing="0">
        <tr><td style="padding:18px 22px;border-bottom:3px solid #15803d;"><span style="font-size:18px;font-weight:800;color:#0f172a;">Finca</span><span style="font-size:18px;font-weight:800;color:#15803d;">Data</span>
          <span style="float:right;color:#64748b;font-size:13px;">${esc(fecha)}</span></td></tr>
        <tr><td style="padding:16px 22px 0;font-size:15px;color:#0f172a;">Buenos días${name ? ` ${esc(name)}` : ""}, este es tu resumen${test ? " (email de prueba)" : ""}:</td></tr>
        ${blocks.join("")}
        <tr><td style="padding:18px 22px;"><a href="${site}" style="display:inline-block;background:#15803d;color:#fff;text-decoration:none;font-weight:700;padding:10px 16px;border-radius:8px;">Abrir FincaData</a></td></tr>
        <tr><td style="padding:12px 22px;color:#94a3b8;font-size:11px;">Anuncios de webs de inmobiliarias recopilados por Landerist (CC BY 4.0). Cifras orientativas.
          Recibes este email porque activaste el resumen diario en FincaData. <a href="${esc(unsub)}" style="color:#64748b;">Darme de baja</a> · <a href="${site}privacidad.html" style="color:#64748b;">Privacidad</a></td></tr>
      </table></td></tr></table></body></html>`;
    const subject = `${test ? "[Prueba] " : ""}Tu resumen de FincaData: ${newOnes.length} anuncio${newOnes.length === 1 ? "" : "s"} nuevo${newOnes.length === 1 ? "" : "s"}${drops.length ? ` y ${drops.length} bajada${drops.length === 1 ? "" : "s"}` : ""}`;
    if (dry) { result.push({ user: p.user_id, would_send: { nuevos: newOnes.length, bajadas: drops.length } }); continue; }

    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env("RESEND_API_KEY")}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env("ALERT_FROM"), to: [email], subject, html, headers: { "List-Unsubscribe": `<${unsub}>` } }),
    });
    if (!res.ok) { result.push({ user: p.user_id, error: `${res.status} ${await res.text()}`.slice(0, 300) }); continue; }
    if (!test) {
      const sent = [...drops.map((i) => `${i.id}:${i.price}`), ...p.sent_drops].slice(0, 800);
      await sb.from("digest_prefs").update({ last_sent_at: new Date().toISOString(), sent_drops: sent }).eq("user_id", p.user_id);
    }
    result.push({ user: p.user_id, sent: true, nuevos: newOnes.length, bajadas: drops.length });
  }
  return Response.json({ hour, date, checked: prefs.length, result }, { headers: cors });
});
