/* FincaData · Notas, estado, recordatorio y fotos del agente en cada parcela, y trabajo en equipo.
   Se guardan en la cuenta (Supabase: parcel_notes, parcel_comments y el almacén parcel-photos) y, sin sesión,
   en este dispositivo. Las notas se comparten con la agencia salvo que se marquen como privadas. */
(function () {
  "use strict";
  const LS_KEY = "fincadata_notes_v1";
  const STATUS = { sin_contactar: "Sin contactar", contactado: "Contactado", interesado: "Interesado", captado: "Captado", descartado: "Descartado" };
  const BUCKET = "parcel-photos";
  const V = () => window.VV || {};
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const toast = (t) => V().showToast?.(t);
  const rc14 = (rc) => String(rc || "").slice(0, 14).toUpperCase();
  let remoteOff = false, commentsOff = false;
  let names = null;
  let cur = { rc: "", mine: null, team: [], comments: [] };
  let saveTimer = null;

  // ---------------------------------------------------------------- almacenamiento local
  const loadLocal = () => { try { return JSON.parse(localStorage.getItem(LS_KEY) || "{}"); } catch { return {}; } };
  const saveLocal = (all) => { try { localStorage.setItem(LS_KEY, JSON.stringify(all)); } catch (_) {} };
  const sb = () => V().sb;
  const user = () => V().user;
  const online = () => sb() && user() && !remoteOff;
  const missing = (e) => /relation|does not exist|schema cache|42P01|PGRST20/i.test(e?.message || "");

  async function teamNames() {
    if (names) return names;
    names = {};
    if (!online()) return names;
    try { const { data } = await sb().rpc("team_names"); (data || []).forEach((r) => { names[r.user_id] = r.name; }); } catch (_) {}
    return names;
  }
  const nameOf = (uid) => (uid === user()?.id ? "Tú" : names?.[uid] || "Compañero");

  // ---------------------------------------------------------------- carga y guardado
  async function load(rc) {
    const local = loadLocal()[rc] || null;
    const out = { mine: local, team: [], comments: [] };
    if (!online()) return out;
    try {
      const { data, error } = await sb().from("parcel_notes").select("*").eq("rc", rc);
      if (error) { if (missing(error)) remoteOff = true; return out; }
      const uid = user().id;
      const mine = (data || []).find((r) => r.owner_id === uid);
      if (mine && (!local || Date.parse(mine.updated_at) >= (local.updatedAt || 0))) out.mine = fromRow(mine);
      else if (local && !local.synced) pushRemote(rc, local);
      out.team = (data || []).filter((r) => r.owner_id !== uid).map((r) => ({ ...fromRow(r), owner: r.owner_id }));
      await teamNames();
    } catch (_) {}
    if (!commentsOff) {
      try {
        const { data, error } = await sb().from("parcel_comments").select("*").eq("rc", rc).order("created_at", { ascending: true }).limit(100);
        if (error) { if (missing(error)) commentsOff = true; } else out.comments = data || [];
      } catch (_) {}
    }
    return out;
  }
  const fromRow = (r) => ({ notes: r.notes || "", status: r.status || "sin_contactar", remindOn: r.remind_on || "", photos: Array.isArray(r.photos) ? r.photos : [],
    shared: r.shared !== false, title: r.title || "", lat: r.lat, lng: r.lng, updatedAt: Date.parse(r.updated_at) || Date.now(), synced: true });

  async function pushRemote(rc, n) {
    if (!online()) return false;
    const row = { rc, title: n.title || "", lat: n.lat ?? null, lng: n.lng ?? null, notes: n.notes || "", status: n.status || "sin_contactar",
      remind_on: n.remindOn || null, photos: n.photos || [], shared: n.shared !== false, updated_at: new Date(n.updatedAt || Date.now()).toISOString() };
    try {
      const { error } = await sb().from("parcel_notes").upsert(row);
      if (error) { if (missing(error)) remoteOff = true; return false; }
      const all = loadLocal(); if (all[rc]) { all[rc].synced = true; saveLocal(all); }
      return true;
    } catch (_) { return false; }
  }

  function currentTitle() {
    const st = V().state || {};
    const t = st.direccion || st.catastro?.direccion || document.getElementById("pubDireccion")?.textContent || "";
    return { title: String(t).trim().slice(0, 300), lat: st.lat ?? null, lng: st.lng ?? null };
  }

  function save(n) {
    const rc = cur.rc;
    if (!rc) return;
    n.updatedAt = Date.now();
    n.synced = false;
    Object.assign(n, currentTitle());
    const all = loadLocal(); all[rc] = n; saveLocal(all);
    cur.mine = n;
    clearTimeout(saveTimer);
    saveTimer = setTimeout(async () => {
      const ok = await pushRemote(rc, n);
      setSaved(ok ? "Guardado en tu cuenta" : online() ? "Guardado en este dispositivo" : "Guardado en este dispositivo (inicia sesión para tenerlo en todos)");
    }, 900);
    setSaved("Guardando…");
  }
  const setSaved = (t) => { const el = document.getElementById("ntSaved"); if (el) el.textContent = t; };

  // ---------------------------------------------------------------- fotos
  function compress(file, max = 1600) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => {
        const k = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement("canvas");
        c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
        c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
        c.toBlob((b) => (b ? resolve(b) : reject(new Error("No se pudo leer la foto"))), "image/jpeg", 0.82);
        URL.revokeObjectURL(img.src);
      };
      img.onerror = () => reject(new Error("Formato de foto no compatible"));
      img.src = URL.createObjectURL(file);
    });
  }
  async function addPhotos(files) {
    if (!online()) { toast("Inicia sesión para guardar fotos en tu cuenta"); return; }
    const n = { ...(cur.mine || { notes: "", status: "sin_contactar", photos: [], shared: true }) };
    n.photos = [...(n.photos || [])];
    let ok = 0;
    for (const f of [...files].slice(0, 12)) {
      try {
        const blob = await compress(f);
        const path = `${user().id}/${cur.rc}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.jpg`;
        const { error } = await sb().storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg" });
        if (error) throw error;
        n.photos.push({ path, at: new Date().toISOString() });
        ok++;
      } catch (e) { toast(`No se pudo subir una foto: ${e.message || e}`); }
    }
    if (ok) { save(n); render(); toast(`📷 ${ok} foto${ok > 1 ? "s" : ""} guardada${ok > 1 ? "s" : ""}`); }
  }
  async function delPhoto(path) {
    const n = { ...cur.mine, photos: (cur.mine?.photos || []).filter((p) => p.path !== path) };
    try { await sb().storage.from(BUCKET).remove([path]); } catch (_) {}
    save(n); render();
  }
  const urlCache = new Map();
  async function photoUrls(paths) {
    const need = paths.filter((p) => !urlCache.has(p));
    if (need.length && online()) {
      try {
        const { data } = await sb().storage.from(BUCKET).createSignedUrls(need, 3600);
        (data || []).forEach((d) => d.signedUrl && urlCache.set(d.path, d.signedUrl));
      } catch (_) {}
    }
    return paths.map((p) => urlCache.get(p) || "");
  }

  // ---------------------------------------------------------------- comentarios del equipo
  async function addComment(body) {
    body = String(body || "").trim().slice(0, 2000);
    if (!body) return;
    if (!online() || commentsOff) { toast("Inicia sesión para comentar con tu equipo"); return; }
    const { data, error } = await sb().from("parcel_comments").insert({ rc: cur.rc, body }).select().single();
    if (error) { toast("No se pudo enviar el comentario"); return; }
    cur.comments.push(data); render();
  }
  async function delComment(id) {
    await sb().from("parcel_comments").delete().eq("id", id);
    cur.comments = cur.comments.filter((c) => c.id !== id); render();
  }

  // ---------------------------------------------------------------- interfaz en la ficha
  function block() {
    let el = document.getElementById("ntBlock");
    if (el) return el;
    const an = document.getElementById("anBlock");
    if (!an) return null;
    el = document.createElement("div");
    el.className = "data-extra-block nt-block";
    el.id = "ntBlock";
    el.setAttribute("data-no-snapshot", "");
    an.parentNode.insertBefore(el, an);
    return el;
  }
  const fmtDate = (iso) => { try { return new Date(iso).toLocaleDateString("es-ES", { day: "numeric", month: "short", year: "numeric" }); } catch { return ""; } };
  const fmtWhen = (iso) => { try { return new Date(iso).toLocaleString("es-ES", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); } catch { return ""; } };

  async function render() {
    const el = block();
    if (!el) return;
    if (!cur.rc) { el.hidden = true; return; }
    el.hidden = false;
    const n = cur.mine || { notes: "", status: "sin_contactar", remindOn: "", photos: [], shared: true };
    const open = el.querySelector("details")?.open ?? Boolean(n.notes || n.photos?.length || cur.team.length || cur.comments.length);
    const myUrls = await photoUrls((n.photos || []).map((p) => p.path));
    const teamHtml = await Promise.all(cur.team.map(async (t) => {
      const urls = await photoUrls((t.photos || []).map((p) => p.path));
      return `<div class="nt-team"><div class="nt-team-h"><b>${esc(nameOf(t.owner))}</b><span class="nt-st st-${esc(t.status)}">${esc(STATUS[t.status] || t.status)}</span><small>${esc(fmtDate(t.updatedAt))}</small></div>
        ${t.notes ? `<div class="nt-team-txt">${esc(t.notes)}</div>` : ""}
        ${urls.filter(Boolean).length ? `<div class="nt-photos">${urls.filter(Boolean).map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener"><img src="${esc(u)}" alt="Foto de la visita"></a>`).join("")}</div>` : ""}</div>`;
    }));
    el.innerHTML = `<details class="nt-det"${open ? " open" : ""}><summary class="data-extra-heading"><span>📝 Mis notas${cur.team.length || cur.comments.length ? " y equipo" : ""}</span>
        <span class="nt-st st-${esc(n.status)}">${esc(STATUS[n.status] || "")}</span></summary>
      <div class="nt-grid">
        <label>Estado<select id="ntStatus">${Object.entries(STATUS).map(([k, v]) => `<option value="${k}"${k === n.status ? " selected" : ""}>${v}</option>`).join("")}</select></label>
        <label>Recordatorio<input type="date" id="ntRemind" value="${esc(n.remindOn || "")}"></label>
      </div>
      <textarea id="ntText" rows="4" maxlength="20000" placeholder="Notas privadas de la visita, del propietario, de la negociación…">${esc(n.notes || "")}</textarea>
      <div class="nt-photos">${(n.photos || []).map((p, i) => myUrls[i] ? `<span class="nt-ph"><a href="${esc(myUrls[i])}" target="_blank" rel="noopener"><img src="${esc(myUrls[i])}" alt="Foto de la visita"></a><button type="button" data-nt-delph="${esc(p.path)}" aria-label="Borrar foto">✕</button></span>` : "").join("")}
        <label class="nt-add">📷 Añadir fotos<input type="file" id="ntFiles" accept="image/*" multiple hidden></label></div>
      <div class="nt-foot"><label class="nt-share"><input type="checkbox" id="ntShared"${n.shared !== false ? " checked" : ""}> Compartir con mi equipo</label><small id="ntSaved">${n.updatedAt ? `Actualizado el ${esc(fmtDate(n.updatedAt))}` : ""}</small></div>
      ${teamHtml.length ? `<div class="nt-sub">Notas del equipo</div>${teamHtml.join("")}` : ""}
      ${online() && !commentsOff ? `<div class="nt-sub">Comentarios del equipo</div>
        <div class="nt-comments">${cur.comments.map((c) => `<div class="nt-c"><b>${esc(nameOf(c.owner_id))}</b> <small>${esc(fmtWhen(c.created_at))}</small>${c.owner_id === user()?.id ? `<button type="button" data-nt-delc="${esc(c.id)}" aria-label="Borrar comentario">✕</button>` : ""}<div>${esc(c.body)}</div></div>`).join("") || `<small class="nt-muted">Todavía no hay comentarios.</small>`}</div>
        <div class="nt-cform"><input type="text" id="ntComment" maxlength="2000" placeholder="Escribe un comentario para tu equipo…"><button type="button" class="pro-btn sm primary" id="ntSend">Enviar</button></div>` : ""}
      ${online() ? "" : `<small class="nt-muted">Sin sesión, las notas se guardan solo en este dispositivo. Inicia sesión para tenerlas en todos y compartirlas con tu equipo.</small>`}
    </details>`;
    const val = () => ({ ...(cur.mine || {}), notes: el.querySelector("#ntText").value, status: el.querySelector("#ntStatus").value,
      remindOn: el.querySelector("#ntRemind").value, shared: el.querySelector("#ntShared").checked, photos: cur.mine?.photos || [] });
    el.querySelector("#ntText").addEventListener("input", () => save(val()));
    ["#ntStatus", "#ntRemind", "#ntShared"].forEach((s) => el.querySelector(s).addEventListener("change", () => {
      save(val());
      const pill = el.querySelector("summary .nt-st"); const st = el.querySelector("#ntStatus").value;
      if (pill) { pill.className = `nt-st st-${st}`; pill.textContent = STATUS[st]; }
    }));
    el.querySelector("#ntFiles").addEventListener("change", (e) => { addPhotos(e.target.files); e.target.value = ""; });
    el.querySelectorAll("[data-nt-delph]").forEach((b) => b.addEventListener("click", () => { if (confirm("¿Borrar esta foto?")) delPhoto(b.dataset.ntDelph); }));
    el.querySelectorAll("[data-nt-delc]").forEach((b) => b.addEventListener("click", () => delComment(b.dataset.ntDelc)));
    const send = () => { const i = el.querySelector("#ntComment"); addComment(i.value); i.value = ""; };
    el.querySelector("#ntSend")?.addEventListener("click", send);
    el.querySelector("#ntComment")?.addEventListener("keydown", (e) => { if (e.key === "Enter") send(); });
    window.VVIcons?.apply?.(el);
  }

  let loadingRc = "";
  async function onParcel() {
    const st = V().state || {};
    const rc = st.noParcel ? "" : rc14(st.rc);
    if (rc === cur.rc && document.getElementById("ntBlock")) return;
    cur = { rc, mine: null, team: [], comments: [] };
    if (!rc) { render(); return; }
    loadingRc = rc;
    cur.mine = loadLocal()[rc] || null;
    render();
    const d = await load(rc);
    if (loadingRc !== rc) return;
    Object.assign(cur, d);
    render();
  }

  // ---------------------------------------------------------------- recordatorios y actividad del equipo
  async function allMine() {
    const local = loadLocal();
    const list = Object.entries(local).map(([rc, n]) => ({ rc, ...n }));
    if (online()) {
      try {
        const { data } = await sb().from("parcel_notes").select("*").order("updated_at", { ascending: false }).limit(500);
        (data || []).forEach((r) => {
          const i = list.findIndex((x) => x.rc === r.rc && !x.owner);
          const item = { rc: r.rc, ...fromRow(r), owner: r.owner_id };
          if (r.owner_id === user().id) { if (i >= 0) list[i] = item; else list.push(item); } else list.push(item);
        });
        await teamNames();
      } catch (_) {}
    }
    return list;
  }
  async function openPanel() {
    const ui = window.VVPro?._ui;
    if (!ui?.openModal) return;
    const list = await allMine();
    const uid = user()?.id;
    const mine = list.filter((n) => !n.owner || n.owner === uid);
    const team = list.filter((n) => n.owner && n.owner !== uid);
    const today = new Date().toISOString().slice(0, 10);
    const due = mine.filter((n) => n.remindOn && n.remindOn <= today).sort((a, b) => a.remindOn.localeCompare(b.remindOn));
    let comments = [];
    if (online() && !commentsOff) {
      try { const { data } = await sb().from("parcel_comments").select("*").neq("owner_id", uid).order("created_at", { ascending: false }).limit(30); comments = data || []; } catch (_) {}
    }
    const row = (n, who) => `<div class="nt-row"><div><b>${esc(n.title || n.rc)}</b><small>${who ? `${esc(who)} · ` : ""}${esc(STATUS[n.status] || "")}${n.remindOn ? ` · 🔔 ${esc(fmtDate(n.remindOn))}` : ""}</small>${n.notes ? `<div class="nt-row-txt">${esc(n.notes.slice(0, 160))}${n.notes.length > 160 ? "…" : ""}</div>` : ""}</div>
      <button type="button" class="pro-btn sm ghost" data-nt-go="${esc(n.rc)}" data-lat="${n.lat ?? ""}" data-lng="${n.lng ?? ""}">Abrir ficha</button></div>`;
    const box = ui.openModal(`${ui.head ? ui.head("📝 Notas y equipo", "Tus parcelas con notas, recordatorios y la actividad de tu equipo") : "<h3>Notas y equipo</h3>"}
      <div class="pro-body">
        <div class="pro-card"><h4>🔔 Recordatorios para hoy o atrasados (${due.length})</h4>${due.map((n) => row(n)).join("") || `<div class="pro-muted">No tienes recordatorios pendientes.</div>`}</div>
        <div class="pro-card"><h4>📝 Mis parcelas con notas (${mine.length})</h4>
          <div class="nt-filter">${["", ...Object.keys(STATUS)].map((k) => `<button type="button" class="pro-btn sm ${k ? "ghost" : "primary"}" data-nt-f="${k}">${k ? STATUS[k] : "Todas"}</button>`).join("")}</div>
          <div id="ntMineList">${mine.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).map((n) => `<div data-st="${esc(n.status)}">${row(n)}</div>`).join("") || `<div class="pro-muted">Abre una parcela y escribe notas en «📝 Mis notas».</div>`}</div></div>
        <div class="pro-card"><h4>👥 Equipo</h4>${online() ? (team.length || comments.length ? `${team.slice(0, 40).map((n) => row(n, nameOf(n.owner))).join("")}
            ${comments.length ? `<div class="nt-sub">Últimos comentarios</div>${comments.map((c) => `<div class="nt-row"><div><b>${esc(nameOf(c.owner_id))}</b><small>${esc(fmtWhen(c.created_at))}</small><div class="nt-row-txt">${esc(c.body)}</div></div><button type="button" class="pro-btn sm ghost" data-nt-go="${esc(c.rc)}">Abrir ficha</button></div>`).join("")}` : ""}`
          : `<div class="pro-muted">Tu equipo aún no ha compartido notas ni comentarios. Para trabajar en equipo, crea tu agencia o únete con su código en Oficina → Agencia.</div>`)
          : `<div class="pro-muted">Inicia sesión para ver la actividad de tu equipo.</div>`}</div>
      </div>`, { wide: true });
    if (!box) return;
    box.querySelectorAll("[data-nt-f]").forEach((b) => b.addEventListener("click", () => {
      box.querySelectorAll("[data-nt-f]").forEach((x) => x.classList.toggle("primary", x === b));
      box.querySelectorAll("[data-nt-f]").forEach((x) => x.classList.toggle("ghost", x !== b));
      box.querySelectorAll("#ntMineList [data-st]").forEach((r) => { r.hidden = Boolean(b.dataset.ntF) && r.dataset.st !== b.dataset.ntF; });
    }));
    box.querySelectorAll("[data-nt-go]").forEach((b) => b.addEventListener("click", () => {
      ui.closeModal?.();
      const rc = b.dataset.ntGo, lat = parseFloat(b.dataset.lat), lng = parseFloat(b.dataset.lng);
      if (window.VVFichas?.openSmart && Number.isFinite(lat)) return window.VVFichas.openSmart(lat, lng, rc);
      V().setAppMode?.("data", { noInspect: true });
      if (Number.isFinite(lat)) V().inspectPointData?.(lat, lng, rc);
      else { const i = document.getElementById("inpDataSearch"); if (i) { i.value = rc; V().runDataSearch?.(); } }
    }));
  }

  async function checkReminders() {
    const today = new Date().toISOString().slice(0, 10);
    const key = "fincadata_notes_remind_day";
    if (localStorage.getItem(key) === today) return;
    const list = await allMine();
    const uid = user()?.id;
    const due = list.filter((n) => (!n.owner || n.owner === uid) && n.remindOn && n.remindOn <= today);
    if (!due.length) return;
    localStorage.setItem(key, today);
    toast(`🔔 Tienes ${due.length} recordatorio${due.length > 1 ? "s" : ""} de parcelas para hoy: Ajustes → Notas y equipo`);
  }

  // ---------------------------------------------------------------- arranque
  const css = document.createElement("style");
  css.textContent = `
    .nt-block .nt-det > summary { cursor: pointer; list-style: none; }
    .nt-block .nt-det > summary::-webkit-details-marker { display: none; }
    .nt-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin: 8px 0; }
    .nt-grid label { display: grid; gap: 3px; font-size: .74rem; color: var(--tx-2, #94a3b8); }
    .nt-grid select, .nt-grid input, .nt-block textarea, .nt-cform input { width: 100%; box-sizing: border-box; font: inherit; font-size: .85rem; padding: 7px 9px;
      border-radius: 9px; border: 1px solid rgba(148,163,184,.35); background: var(--bg-input, transparent); color: inherit; }
    .nt-block textarea { resize: vertical; min-height: 84px; }
    .nt-photos { display: flex; flex-wrap: wrap; gap: 6px; margin: 8px 0; align-items: center; }
    .nt-photos img { width: 72px; height: 72px; object-fit: cover; border-radius: 9px; display: block; }
    .nt-ph { position: relative; } .nt-ph button { position: absolute; top: -6px; right: -6px; width: 22px; height: 22px; border-radius: 50%; border: 0; background: #0f172a; color: #fff; font-size: 11px; cursor: pointer; }
    .nt-add { display: inline-flex; align-items: center; justify-content: center; height: 72px; padding: 0 12px; border-radius: 9px; border: 1px dashed rgba(148,163,184,.6); font-size: .8rem; cursor: pointer; }
    .nt-foot { display: flex; justify-content: space-between; align-items: center; gap: 8px; flex-wrap: wrap; font-size: .78rem; }
    .nt-foot small, .nt-muted { color: var(--tx-2, #94a3b8); font-size: .74rem; }
    .nt-share { display: inline-flex; gap: 6px; align-items: center; }
    .nt-st { font-size: .7rem; font-weight: 800; padding: 2px 8px; border-radius: 999px; background: rgba(148,163,184,.2); white-space: nowrap; }
    .nt-st.st-contactado { background: rgba(59,130,246,.18); } .nt-st.st-interesado { background: rgba(245,158,11,.22); }
    .nt-st.st-captado { background: rgba(34,197,94,.22); } .nt-st.st-descartado { background: rgba(239,68,68,.16); }
    .nt-sub { font-weight: 800; font-size: .8rem; margin: 12px 0 6px; }
    .nt-team { border-top: 1px dashed rgba(148,163,184,.3); padding: 6px 0; font-size: .8rem; }
    .nt-team-h { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; } .nt-team-h small { color: var(--tx-2, #94a3b8); }
    .nt-team-txt, .nt-row-txt { white-space: pre-wrap; margin-top: 3px; }
    .nt-comments { display: grid; gap: 6px; max-height: 240px; overflow: auto; }
    .nt-c { font-size: .8rem; padding: 6px 8px; border-radius: 9px; background: rgba(148,163,184,.1); position: relative; }
    .nt-c small { color: var(--tx-2, #94a3b8); } .nt-c button { position: absolute; top: 4px; right: 6px; border: 0; background: none; color: inherit; cursor: pointer; opacity: .6; }
    .nt-cform { display: flex; gap: 6px; margin-top: 6px; }
    .nt-row { display: flex; justify-content: space-between; gap: 10px; align-items: center; padding: 8px 0; border-bottom: 1px solid rgba(148,163,184,.15); font-size: .84rem; }
    .nt-row small { display: block; color: var(--tx-2, #94a3b8); font-size: .74rem; }
    .nt-filter { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }`;
  document.head.appendChild(css);

  function addSettingsRow() {
    const anchor = document.getElementById("setCacheInfo")?.closest(".set-row");
    if (!anchor || document.getElementById("setNotesRow")) return;
    const row = document.createElement("div");
    row.className = "set-row"; row.id = "setNotesRow";
    row.innerHTML = `<b>Notas y equipo</b><small>Tus parcelas con notas, estado y recordatorios, y lo que comparte tu equipo.</small>
      <div class="set-help-btns"><button type="button" class="set-link" id="btnNotesPanel">📝 Ver notas y equipo</button></div>`;
    anchor.parentNode.insertBefore(row, anchor);
    row.querySelector("#btnNotesPanel").addEventListener("click", openPanel);
  }

  function start() {
    addSettingsRow();
    window.addEventListener("vv:parcel", () => setTimeout(onParcel, 50));
    document.addEventListener("vv:auth", () => { names = null; remoteOff = false; commentsOff = false; cur.rc = ""; onParcel(); setTimeout(checkReminders, 3000); });
    setTimeout(checkReminders, 6000);
  }
  window.VVNotas = { openPanel, load, allMine, _cur: () => cur };
  if (window.VV) start(); else document.addEventListener("vv:ready", start, { once: true });
})();
