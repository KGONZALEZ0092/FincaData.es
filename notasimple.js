/* Viviendia Data · Resumen de una nota simple del Registro de la Propiedad
   El usuario sube la nota (PDF, o fotos/escaneos). Todo se procesa en su navegador:
   - PDF con texto: se lee con pdf.js
   - PDF escaneado o imágenes: reconocimiento de texto (OCR) con Tesseract en español
   Después se extraen los datos clave (finca, IDUFIR, referencia catastral, superficie, titularidad,
   cargas, documentos pendientes) y se comparan con la ficha del Catastro. Nada se envía a ningún servidor. */
(function () {
  "use strict";
  const V = () => window.VV || {};
  const BASE = new URL("./vendor/", location.href).href;
  const KEY = "viviendia_nota_v1";
  let tessWorker = null;

  // ---------- carga perezosa de librerías ----------
  const scripts = {};
  function loadScript(src) {
    if (!scripts[src]) scripts[src] = new Promise((res, rej) => { const s = document.createElement("script"); s.src = src; s.onload = res; s.onerror = () => rej(new Error("No se pudo cargar " + src)); document.head.appendChild(s); });
    return scripts[src];
  }
  async function pdfjs() {
    await loadScript(BASE + "pdfjs/pdf.min.js");
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = BASE + "pdfjs/pdf.worker.min.js";
    return window.pdfjsLib;
  }
  async function ocrWorker(onProgress) {
    await loadScript(BASE + "tesseract/tesseract.min.js");
    if (!tessWorker) {
      tessWorker = await window.Tesseract.createWorker("spa", 1, {
        workerPath: BASE + "tesseract/worker.min.js",
        corePath: BASE + "tesseract/",
        langPath: BASE + "tessdata",
        workerBlobURL: false,
        logger: (m) => onProgress?.(m)
      });
    }
    return tessWorker;
  }

  // ---------- lectura de archivos ----------
  async function readFiles(files, status) {
    let text = "", ocr = false;
    for (const [fi, f] of [...files].entries()) {
      const tag = files.length > 1 ? ` (${fi + 1}/${files.length})` : "";
      if (/pdf$/i.test(f.type) || /\.pdf$/i.test(f.name)) {
        status(`Leyendo el PDF${tag}…`);
        const lib = await pdfjs();
        const doc = await lib.getDocument({ data: await f.arrayBuffer() }).promise;
        let t = "";
        for (let p = 1; p <= Math.min(doc.numPages, 12); p++) {
          const page = await doc.getPage(p);
          const c = await page.getTextContent();
          // Reconstruye las líneas a partir de la posición vertical de cada fragmento
          let lastY = null, line = "";
          for (const it of c.items) {
            const y = Math.round(it.transform[5]);
            if (lastY !== null && Math.abs(y - lastY) > 3) { t += line.trim() + "\n"; line = ""; }
            line += it.str + (it.hasEOL ? "\n" : " ");
            lastY = y;
          }
          t += line.trim() + "\n\n";
        }
        if (t.replace(/\s/g, "").length > 200) { text += t; continue; }
        // PDF escaneado: se renderiza cada página y se reconoce el texto
        ocr = true;
        for (let p = 1; p <= Math.min(doc.numPages, 8); p++) {
          status(`El PDF es una imagen: reconociendo el texto de la página ${p} de ${Math.min(doc.numPages, 8)}${tag}…`);
          const page = await doc.getPage(p);
          const vp = page.getViewport({ scale: 2.2 });
          const cv = document.createElement("canvas"); cv.width = vp.width; cv.height = vp.height;
          await page.render({ canvasContext: cv.getContext("2d"), viewport: vp }).promise;
          text += (await recognize(cv, status, tag)) + "\n\n";
        }
      } else if (/^image\//.test(f.type) || /\.(jpe?g|png|webp|heic|bmp|tiff?)$/i.test(f.name)) {
        ocr = true;
        status(`Reconociendo el texto de la imagen${tag}…`);
        text += (await recognize(await prepImage(f), status, tag)) + "\n\n";
      }
    }
    return { text, ocr };
  }
  // Escala de grises y tamaño adecuado: mejora mucho el reconocimiento de fotos hechas con el móvil
  async function prepImage(file) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) return file;
    const scale = Math.min(2.5, Math.max(1, 2400 / Math.max(bmp.width, bmp.height)));
    const cv = document.createElement("canvas"); cv.width = Math.round(bmp.width * scale); cv.height = Math.round(bmp.height * scale);
    const g = cv.getContext("2d"); g.filter = "grayscale(1) contrast(1.35)"; g.drawImage(bmp, 0, 0, cv.width, cv.height);
    return cv;
  }
  async function recognize(img, status, tag) {
    const w = await ocrWorker((m) => {
      if (m.status === "recognizing text") status(`Reconociendo el texto${tag}… ${Math.round(m.progress * 100)} %`);
      else if (/loading|initializ/.test(m.status)) status(`Preparando el lector de texto (solo la primera vez, ≈ 6 MB)…`);
    });
    const { data } = await w.recognize(img);
    return data.text || "";
  }

  // ---------- extracción de datos ----------
  const NUM_WORDS = null;
  const norm = (t) => t.replace(/\r/g, "").replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n");
  const flat = (t) => t.replace(/\s+/g, " ");
  // «1.508» son miles, pero «432.50» (lectura de imagen) es un decimal
  const eurNum = (s) => { s = String(s); const n = /^\d+\.\d{1,2}$/.test(s) ? parseFloat(s) : parseFloat(s.replace(/\./g, "").replace(",", ".")); return Number.isFinite(n) ? n : null; };
  function section(t, startRe, endRes) {
    const m = startRe.exec(t);
    if (!m) return "";
    const rest = t.slice(m.index + m[0].length);
    let end = rest.length;
    for (const re of endRes) { const e = re.exec(rest); if (e && e.index < end) end = e.index; }
    return rest.slice(0, end);
  }
  function parse(raw) {
    const t = norm(raw);
    const f = flat(t);
    const out = { cargas: [], titulares: [], avisos: [] };
    const g = (re) => { const m = re.exec(f); return m ? m[1].trim() : ""; };
    out.registro = g(/REGISTRO DE LA PROPIEDAD (?:DE |N[ºo°]\.? ?)?([A-ZÁÉÍÓÚÑÜ0-9' .-]{3,60}?)(?= (?:NOTA|FINCA|Fecha|C\/|CALLE|Tel|Direcci)|[\n,]|$)/i);
    out.finca = g(/FINCA (?:REGISTRAL )?(?:DE [A-ZÁÉÍÓÚÑÜ' .-]{2,40} )?N\s*[ºo°*?.:“”"'´`\-–]*\s*:?\s*(\d{1,7})/i) || g(/N[ºo°]\.? DE FINCA:?\s*(\d{1,7})/i);
    out.fincaMuni = g(/FINCA (?:REGISTRAL )?DE ([A-ZÁÉÍÓÚÑÜ' .-]{2,40}?) N\s*[ºo°*?.:“”"'´`\-–]/i);
    out.idufir = (f.match(/(?:IDUFIR|C\.?R\.?U\.?|C[ÓO]DIGO REGISTRAL [ÚU]NICO)\s*:?\s*([0-9 ]{14,20})/i)?.[1] || "").replace(/\s/g, "").slice(0, 14);
    out.rc = (f.match(/\b(\d{7}[A-Z]{2}\d{4}[A-Z]\d{4}[A-Z]{2})\b/)?.[1] || f.match(/\b(\d{5}[A-Z]\d{8}\d{4}[A-Z]{2})\b/)?.[1] || f.match(/REFERENCIA CATASTRAL:?\s*([0-9A-Z]{14,20})/i)?.[1] || "").toUpperCase();
    // Descripción
    const desc = flat(section(t, /DESCRIPCI[ÓO]N(?: DE LA FINCA)?:?/i, [/TITULAR/i, /CARGAS/i]));
    out.tipo = g(/\b(URBANA|R[ÚU]STICA)\b/i).toUpperCase();
    out.desc = desc.slice(0, 420);
    const sup = (label) => { const m = new RegExp(`superficie ${label}[^0-9]{0,60}?(\\d{1,3}(?:\\.\\d{3})*(?:[.,]\\d{1,2})?)\\s*(?:m2|m²|metros)`, "i").exec(desc || f); return m ? eurNum(m[1]) : null; };
    out.supConst = sup("(?:total )?cons?t?ru[íi]?da");
    out.supUtil = sup("[úu]til");
    out.supSolar = sup("(?:del )?(?:solar|parcela|terreno|suelo)") || (() => { const m = /(?:solar|parcela|terreno) de (\d{1,3}(?:\.\d{3})*(?:[.,]\d{1,2})?)\s*(?:m2|m²|metros)/i.exec(desc || f); return m ? eurNum(m[1]) : null; })();
    if (!out.supConst && !out.supUtil) { const m = /superficie[^0-9]{0,40}?(\d{1,3}(?:\.\d{3})*(?:[.,]\d{1,2})?)\s*(?:m2|m²|metros)/i.exec(desc); if (m) out.supGen = eurNum(m[1]); }
    // Titularidad
    const tit = section(t, /TITULARIDAD(?:ES)?:?|TITULARES?:?/i, [/\bCARGAS\b/i, /DOCUMENTOS PENDIENTES|ASIENTOS PENDIENTES|PRESENTACI[ÓO]N/i]);
    const titF = flat(tit);
    const shareRe = /(\d{1,3}(?:,\d+)?)\s*%\s*(?:\(?[^)]{0,10}\)?\s*)?(?:del|de la|de)?\s*(pleno dominio|nuda propiedad|usufructo|propiedad)?/gi;
    const shares = [...titF.matchAll(shareRe)].map((m) => ({ pct: eurNum(m[1]), derecho: (m[2] || "").toLowerCase() })).filter((s) => s.pct > 0 && s.pct <= 100);
    const nifs = [...titF.matchAll(/\b(\d{8}[A-HJ-NP-TV-Z]|[XYZ]\d{7}[A-HJ-NP-TV-Z]|[ABCDEFGHJNPQRSUVW]\d{7}[0-9A-J])\b/g)].map((m) => m[1]);
    const names = [];
    tit.split("\n").forEach((ln) => {
      const m = /^([A-ZÁÉÍÓÚÑÜ][A-ZÁÉÍÓÚÑÜ'., -]{5,80}?)\s*(?:,|\s)\s*(?:(?:N\.?I\.?F\.?|D\.?N\.?I\.?|C\.?I\.?F\.?|N\.?I\.?E\.?)\s*:?\s*[0-9A-Z]{8,9}|\d{8}[A-Z]|[XYZ]\d{7}[A-Z]|[A-HJNP-SUVW]\d{7}[0-9A-J])\b/.exec(ln.trim());
      if (m && !/TITULAR|NOMBRE|REGISTRO/.test(m[1])) names.push(m[1].replace(/[ ,]+$/, ""));
    });
    out.titulares = names.slice(0, 8);
    out.nTitulares = Math.max(names.length, new Set(nifs).size);
    out.shares = shares.slice(0, 8);
    out.titulo = g(/(?:por |t[íi]tulo(?: de)?:? )(compraventa|herencia|adjudicaci[óo]n[a-zá-ú ]{0,30}|donaci[óo]n|disoluci[óo]n de (?:sociedad|condominio)[a-z ]{0,20}|obra nueva|aportaci[óo]n[a-z ]{0,20}|permuta|liquidaci[óo]n de [a-z ]{0,25}|segregaci[óo]n|extinci[óo]n de condominio)/i).toLowerCase();
    out.tituloFecha = (titF.match(/(?:fecha|de fecha|el d[íi]a)\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i)?.[1]) || (titF.match(/(\d{1,2}[/-]\d{1,2}[/-](?:19|20)\d{2})/)?.[1]) || "";
    // Cargas
    const car = flat(section(t, /\bCARGAS\b:?/i, [/DOCUMENTOS PENDIENTES|ASIENTOS PENDIENTES|PRESENTACI[ÓO]N|DOCUMENTOS PRESENTADOS|AVISO|ADVERTENCIA|PROTECCI[ÓO]N DE DATOS|INFORMACI[ÓO]N VINCULANTE/i]));
    out.cargasTxt = car.slice(0, 1800);
    const libre = /(?:libre de cargas|sin cargas|no (?:hay|existen|constan|figuran) cargas|no hay cargas registradas|carece de cargas|NO HAY CARGAS)/i.test(car || f);
    const add = (tipo, nivel, detalle) => out.cargas.push({ tipo, nivel, detalle });
    // Cargas canceladas no cuentan: se quita el texto que acompaña a «cancelada»
    const carActive = car.replace(/[^.]{0,200}\bcancelad[ao]s?\b[^.]{0,80}\./gi, " ");
    [...carActive.matchAll(/HIPOTECA/gi)].slice(0, 4).forEach((m) => {
      // El texto de cada hipoteca llega hasta la siguiente carga (los «S.A.» impiden cortar por puntos)
      const rest = carActive.slice(m.index, m.index + 450);
      const next = /\b(?:AFECCI|EMBARGO|ANOTACI|SERVIDUMBRE|CONDICI[ÓO]N RESOL|USUFRUCTO)/i.exec(rest.slice(8));
      const s = next ? rest.slice(0, next.index + 8) : rest;
      const ent = /a favor (?:de|del) ([A-ZÁÉÍÓÚÑÜ0-9][A-Za-zÁÉÍÓÚÑÜáéíóúñü0-9.,'& -]{2,70}?)(?:,| en garant| para| por| con|\.|;|$)/i.exec(s)?.[1];
      const pr = /principal (?:de )?(\d{1,3}(?:\.\d{3})+(?:,\d{2})?|\d+(?:,\d{2})?)\s*(?:€|euros|EUR)/i.exec(s)?.[1] || /(\d{1,3}(?:\.\d{3})+(?:,\d{2})?)\s*(?:€|euros|EUR)/i.exec(s)?.[1];
      add("Hipoteca", "warn", [ent && `a favor de ${ent.trim()}`, pr && `principal ${V().fmtEur ? V().fmtEur(eurNum(pr)) : pr + " €"}`].filter(Boolean).join(" · ") || "consta una hipoteca");
    });
    const kw = [
      [/EMBARGO/i, "Embargo", "bad"], [/ANOTACI[ÓO]N PREVENTIVA/i, "Anotación preventiva", "bad"], [/PROHIBICI[ÓO]N DE DISPONER/i, "Prohibición de disponer", "bad"],
      [/CONDICI[ÓO]N RESOLUTORIA/i, "Condición resolutoria", "warn"], [/USUFRUCTO/i, "Usufructo", "warn"], [/SERVIDUMBRE/i, "Servidumbre", "info"],
      [/OPCI[ÓO]N DE COMPRA/i, "Opción de compra", "warn"], [/ARRENDAMIENTO/i, "Arrendamiento inscrito", "warn"], [/(?:TANTEO|RETRACTO)/i, "Derecho de tanteo o retracto", "warn"],
      [/AFECCI[ÓO]N|AFECTA (?:DURANTE|POR (?:EL )?PLAZO)/i, "Afección fiscal", "info"], [/LIMITACI[ÓO]N|VIVIENDA DE PROTECCI[ÓO]N|V\.?P\.?O\.?|PROTECCI[ÓO]N OFICIAL/i, "Limitaciones (VPO u otras)", "warn"],
      [/CONCURSO DE ACREEDORES|DECLARACI[ÓO]N DE CONCURSO/i, "Concurso de acreedores", "bad"], [/DEMANDA/i, "Demanda (anotación)", "bad"]
    ];
    kw.forEach(([re, tipo, nivel]) => {
      const m = re.exec(carActive);
      if (!m) return;
      if (/^Afección/.test(tipo)) {
        const imp = /(transmisiones patrimoniales|actos jur[íi]dicos documentados|sucesiones|donaciones|plusval[íi]a|IVA)/i.exec(carActive)?.[1];
        const hasta = /(?:hasta el|hasta)\s*(\d{1,2}[/-]\d{1,2}[/-]\d{2,4})/i.exec(carActive)?.[1];
        add(tipo, "info", `al pago del impuesto${imp ? ` de ${imp.toLowerCase()}` : ""}${hasta ? ` hasta el ${hasta}` : " (normalmente durante 4 o 5 años)"}; suele estar pagado y caduca sola`);
      } else add(tipo, nivel, carActive.slice(Math.max(0, m.index - 10), m.index + 170).trim());
    });
    out.libre = libre && !out.cargas.some((c) => c.nivel !== "info");
    // Documentos pendientes de despacho
    const pend = flat(section(t, /DOCUMENTOS PENDIENTES(?: DE DESPACHO)?:?|ASIENTOS PENDIENTES:?|ASIENTOS DE PRESENTACI[ÓO]N(?: VIGENTES)?:?/i, [/AVISO|ADVERTENCIA|PROTECCI[ÓO]N DE DATOS|INFORMACI[ÓO]N VINCULANTE|\n\n/i]));
    out.pendientes = /no (?:hay|existen|constan|figuran) (?:documentos|asientos) pendientes/i.test(f) ? "ninguno" : pend.replace(/[^\p{L}\d]/gu, "").length < 6 ? "" : pend ? (/(?:no hay|no existen|no constan|ninguno|sin documentos)/i.test(pend) ? "ninguno" : pend.slice(0, 260)) : "";
    // Fecha de la nota
    const MESES = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre";
    const fm = new RegExp(`(\\d{1,2}) de (${MESES}) de (\\d{4})`, "i").exec(f.slice(-1500)) || new RegExp(`(\\d{1,2}) de (${MESES}) de (\\d{4})`, "i").exec(f);
    out.fecha = fm ? `${fm[1]} de ${fm[2].toLowerCase()} de ${fm[3]}` : g(/(?:fecha(?: de emisi[óo]n| de expedici[óo]n)?|emitid[ao] el)\s*:?\s*(\d{1,2}[/-]\d{1,2}[/-]\d{4})/i);
    const fd = fm ? new Date(+fm[3], MESES.split("|").indexOf(fm[2].toLowerCase().replace("setiembre", "septiembre")), +fm[1]) : null;
    if (fd && Date.now() - fd > 90 * 86400000) out.avisos.push(`La nota tiene más de 3 meses (${out.fecha}): pide una actualizada antes de firmar.`);
    return out;
  }

  // Comparación con la ficha del Catastro
  function crossCheck(n) {
    const st = V().state || {}, cat = st.catastro;
    const res = [];
    if (n.rc && st.rc) {
      const a = n.rc.slice(0, 14), b = String(st.rc).slice(0, 14);
      const same = [...a].filter((ch, i) => ch === b[i]).length;
      res.push(a === b ? { ok: true, t: `La referencia catastral coincide con la ficha (${n.rc})` }
        : n.ocr && same >= 10 ? { ok: null, t: `La referencia leída (${n.rc}) se parece a la de la ficha (${st.rc}); seguramente es la misma y la imagen no se ha leído bien. Compruébala en el documento.` }
        : { ok: false, t: `La referencia de la nota (${n.rc}) no es la de la parcela abierta (${st.rc}). ¿Es otra finca?` });
    } else if (!n.rc) res.push({ ok: null, t: "La nota no incluye referencia catastral (o no se ha podido leer): conviene pedir que se coordine con el Catastro." });
    const unit = cat?.units?.find((u) => u.rc === st.rc) || (cat?.units?.length === 1 ? cat.units[0] : null);
    const catSup = unit?.sfc;
    const notaSup = n.supConst || n.supGen;
    if (catSup && notaSup) {
      const d = (notaSup - catSup) / catSup;
      res.push(Math.abs(d) <= 0.1 ? { ok: true, t: `Superficie construida parecida: ${V().fmtInt(notaSup)} m² en la nota y ${V().fmtInt(catSup)} m² en el Catastro` } : { ok: false, t: `Superficie distinta: ${V().fmtInt(notaSup)} m² en la nota y ${V().fmtInt(catSup)} m² en el Catastro (${d > 0 ? "+" : ""}${Math.round(d * 100)} %). Puede haber obras sin inscribir o sin declarar.` });
    }
    if (n.supSolar && cat?.parcel?.area) {
      const d = (n.supSolar - cat.parcel.area) / cat.parcel.area;
      if (Math.abs(d) > 0.1) res.push({ ok: false, t: `Superficie del solar distinta: ${V().fmtInt(n.supSolar)} m² en la nota y ${V().fmtInt(Math.round(cat.parcel.area))} m² en el Catastro.` });
      else res.push({ ok: true, t: `Superficie del solar parecida a la del Catastro (${V().fmtInt(Math.round(cat.parcel.area))} m²)` });
    }
    return res;
  }

  // ---------- interfaz ----------
  const store = () => { try { return JSON.parse(localStorage.getItem(KEY) || "{}"); } catch { return {}; } };
  const rcKey = () => String(V().state?.rc || "").slice(0, 20) || "sin-rc";
  function saved() { return store()[rcKey()] || null; }
  function saveNota(n) { const s = store(); s[rcKey()] = { ...n, at: Date.now() }; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }
  function forget() { const s = store(); delete s[rcKey()]; try { localStorage.setItem(KEY, JSON.stringify(s)); } catch {} }

  function summaryHtml(n, text) {
    const VV = V(), esc = VV.esc, int = VV.fmtInt;
    const row = (k, v) => (v ? `<div class="ns-row"><span>${esc(k)}</span><b>${v}</b></div>` : "");
    const bad = n.cargas.filter((c) => c.nivel === "bad"), warn = n.cargas.filter((c) => c.nivel === "warn");
    const verdict = bad.length ? ["bad", `🔴 ${bad.map((c) => c.tipo).join(", ")}: revisar con un abogado antes de seguir`]
      : warn.length ? ["warn", `🟡 Con cargas: ${warn.map((c) => c.tipo).join(", ")}`]
      : n.libre ? ["ok", "🟢 Libre de cargas (salvo afecciones fiscales)"] : ["na", "⚪ No se han identificado cargas: revisa el texto de la nota"];
    const cross = crossCheck(n);
    return `<div class="ns-verdict ${verdict[0]}">${esc(verdict[1])}</div>
      <div class="ns-grid">
        <div class="ns-card"><h4>Finca</h4>
          ${row("Registro", n.registro && esc(n.registro))}${row("Finca registral", n.finca && esc(`${n.finca}${n.fincaMuni ? ` de ${n.fincaMuni}` : ""}`))}
          ${row("IDUFIR / CRU", n.idufir && `<span class="ns-mono">${esc(n.idufir)}</span>`)}${row("Referencia catastral", n.rc && `<span class="ns-mono">${esc(n.rc)}</span>`)}
          ${row("Tipo", n.tipo && esc(n.tipo === "URBANA" ? "Urbana" : "Rústica"))}
          ${row("Superficie construida", n.supConst && `${int(n.supConst)} m²`)}${row("Superficie útil", n.supUtil && `${int(n.supUtil)} m²`)}${row("Superficie", !n.supConst && !n.supUtil && n.supGen && `${int(n.supGen)} m²`)}${row("Solar / parcela", n.supSolar && `${int(n.supSolar)} m²`)}
          ${row("Fecha de la nota", n.fecha && esc(n.fecha))}</div>
        <div class="ns-card"><h4>Titularidad</h4>
          ${row("Titulares", n.nTitulares ? `${int(n.nTitulares)}${n.titulares.length ? `: ${esc(n.titulares.join("; "))}` : ""}` : "No se ha podido leer")}
          ${row("Derechos", n.shares.length && esc(n.shares.map((s) => `${String(s.pct).replace(".", ",")} %${s.derecho ? ` ${s.derecho}` : ""}`).join(" · ")))}
          ${row("Título", n.titulo && esc(n.titulo + (n.tituloFecha ? ` (${n.tituloFecha})` : "")))}</div>
      </div>
      <div class="ns-card"><h4>Cargas</h4>
        ${n.cargas.length ? n.cargas.map((c) => `<div class="ns-carga ${c.nivel}"><b>${esc(c.tipo)}</b> ${esc(c.detalle)}</div>`).join("") : `<div class="ns-carga ${n.libre ? "ok" : "na"}">${n.libre ? "La nota indica que la finca está libre de cargas." : "No se ha encontrado ninguna carga en el texto leído."}</div>`}
        ${row("Documentos pendientes de inscribir", n.pendientes && esc(n.pendientes === "ninguno" ? "Ninguno" : n.pendientes))}
      </div>
      ${cross.length || n.avisos.length ? `<div class="ns-card"><h4>Comprobación con el Catastro</h4>${cross.map((c) => `<div class="ns-carga ${c.ok === true ? "ok" : c.ok === false ? "warn" : "na"}">${c.ok === true ? "✓" : c.ok === false ? "⚠️" : "•"} ${esc(c.t)}</div>`).join("")}${n.avisos.map((a) => `<div class="ns-carga warn">⚠️ ${esc(a)}</div>`).join("")}</div>` : ""}
      ${text ? `<details class="ns-raw"><summary>Ver el texto leído${n.ocr ? " (reconocido de la imagen: puede tener errores)" : ""}</summary><pre>${esc(text.slice(0, 20000))}</pre></details>` : ""}
      <div class="pro-muted">Resumen automático y orientativo de la nota simple. No sustituye su lectura completa ni el asesoramiento de un abogado o notario. El documento se ha leído en tu navegador y no se ha enviado a ningún servidor.</div>`;
  }

  function open() {
    const ui = window.VVPro?._ui;
    if (!ui) return;
    const prev = saved();
    const box = ui.openModal(`${ui.head("📄 Resumen de la nota simple", "Sube el PDF o fotos de la nota y te mostramos lo importante")}
      <div class="pro-body ns-body">
        <label class="ns-drop" id="nsDrop"><input type="file" id="nsFile" accept="application/pdf,image/*" multiple hidden />
          <span class="ns-drop-ico">⬆</span><b>Elige la nota simple</b><small>PDF, o fotos/escaneos de cada página (puedes elegir varias). Se procesa en tu dispositivo.</small></label>
        <div class="pro-muted" id="nsStatus"></div>
        <div id="nsOut">${prev ? summaryHtml(prev, "") + `<div class="of-item-actions"><button type="button" class="pro-btn ghost sm" id="nsForget">Borrar resumen guardado</button></div>` : ""}</div>
      </div>`, { wide: true });
    const status = (t) => { box.querySelector("#nsStatus").textContent = t; };
    const input = box.querySelector("#nsFile"), drop = box.querySelector("#nsDrop");
    box.querySelector("#nsForget")?.addEventListener("click", () => { forget(); box.querySelector("#nsOut").innerHTML = ""; status("Resumen borrado."); });
    const run = async (files) => {
      if (!files?.length) return;
      box.querySelector("#nsOut").innerHTML = "";
      try {
        const { text, ocr } = await readFiles(files, status);
        if (text.replace(/\s/g, "").length < 80) { status("No se ha podido leer texto. Prueba con el PDF original o con fotos más nítidas, de frente y con buena luz."); return; }
        const n = { ...parse(text), ocr };
        saveNota(n);
        status(`Nota leída${ocr ? " con reconocimiento de texto" : ""}. Revisa el resumen:`);
        box.querySelector("#nsOut").innerHTML = summaryHtml(n, text);
        window.VVIcons?.apply?.(box);
      } catch (e) {
        status(`No se ha podido procesar el archivo: ${e.message || e}`);
      }
    };
    input.addEventListener("change", () => run(input.files));
    drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
    drop.addEventListener("dragleave", () => drop.classList.remove("over"));
    drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); run(e.dataTransfer.files); });
    window.VVIcons?.apply?.(box);
  }

  // Filas para el informe PDF (sin nombres de titulares)
  function report() {
    const n = saved();
    if (!n) return null;
    const VV = V(), int = VV.fmtInt;
    const rows = [];
    if (n.finca) rows.push(["Finca registral", `${n.finca}${n.fincaMuni ? ` de ${n.fincaMuni}` : ""}${n.registro ? ` · Registro de ${n.registro}` : ""}`]);
    if (n.idufir) rows.push(["IDUFIR / CRU", n.idufir]);
    if (n.supConst || n.supGen) rows.push(["Superficie inscrita", `${int(n.supConst || n.supGen)} m²${n.supUtil ? ` (útil ${int(n.supUtil)} m²)` : ""}`]);
    rows.push(["Titularidad", `${n.nTitulares ? `${int(n.nTitulares)} titular${n.nTitulares === 1 ? "" : "es"}` : "—"}${n.titulo ? ` · ${n.titulo}` : ""}`]);
    rows.push(["Cargas", n.cargas.length ? n.cargas.map((c) => `${c.tipo}${c.detalle && c.nivel !== "bad" ? ` (${c.detalle.slice(0, 90)})` : ""}`).join(" · ") : n.libre ? "Libre de cargas" : "No se han identificado"]);
    if (n.pendientes) rows.push(["Documentos pendientes", n.pendientes === "ninguno" ? "Ninguno" : n.pendientes.slice(0, 120)]);
    if (n.fecha) rows.push(["Fecha de la nota", n.fecha]);
    return rows;
  }

  const css = document.createElement("style");
  css.textContent = `
    .ns-body { display: grid; gap: 10px; }
    .ns-drop { display: grid; justify-items: center; gap: 4px; padding: 18px 12px; border: 2px dashed var(--accent-border, #475569); border-radius: 14px; cursor: pointer; text-align: center; }
    .ns-drop.over, .ns-drop:hover { border-color: var(--accent, #a855f7); background: rgba(168,85,247,.06); }
    .ns-drop small { color: var(--tx-2, #94a3b8); font-size: .78rem; }
    .ns-drop-ico { font-size: 1.4rem; }
    .ns-verdict { padding: 10px 12px; border-radius: 12px; font-weight: 700; font-size: .92rem; }
    .ns-verdict.ok { background: rgba(34,197,94,.14); color: var(--tx-ok, #16a34a); } .ns-verdict.warn { background: rgba(245,158,11,.14); color: var(--tx-warn, #d97706); }
    .ns-verdict.bad { background: rgba(239,68,68,.14); color: var(--tx-err, #dc2626); } .ns-verdict.na { background: rgba(148,163,184,.12); }
    .ns-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(260px, 1fr)); gap: 10px; }
    .ns-card { border: 1px solid var(--accent-border, #334155); border-radius: 12px; padding: 10px 12px; display: grid; gap: 5px; font-size: .84rem; }
    .ns-card h4 { margin: 0 0 2px; font-size: .9rem; }
    .ns-row { display: grid; grid-template-columns: 42% 1fr; gap: 8px; } .ns-row span { color: var(--tx-2, #94a3b8); }
    .ns-mono { font-family: ui-monospace, monospace; }
    .ns-carga { padding: 6px 9px; border-radius: 8px; background: rgba(148,163,184,.10); line-height: 1.4; }
    .ns-carga.bad { background: rgba(239,68,68,.12); } .ns-carga.warn { background: rgba(245,158,11,.12); } .ns-carga.ok { background: rgba(34,197,94,.12); }
    .ns-raw pre { white-space: pre-wrap; font-size: .74rem; max-height: 260px; overflow: auto; background: rgba(148,163,184,.08); padding: 8px; border-radius: 8px; }`;
  document.head.appendChild(css);
  window.VVNota = { open, parse, report, _summaryHtml: summaryHtml };
})();
