/* Viviendia · Etiqueta de calificación energética (escala A–G) dibujada a partir de los datos del certificado:
   letra y valor de consumo de energía primaria no renovable y de emisiones de CO₂.
   No es la etiqueta oficial registrada: es una representación con los mismos datos, para el informe. */
(function () {
  "use strict";
  const COLORS = { A: "#00a651", B: "#50b848", C: "#bed630", D: "#fff200", E: "#fdb913", F: "#f37021", G: "#ed1c24" };
  const LET = ["A", "B", "C", "D", "E", "F", "G"];
  const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const num = (v, d = 1) => { const n = parseFloat(String(v ?? "").replace(",", ".")); return Number.isFinite(n) ? n.toFixed(d).replace(".", ",") : ""; };
  const okL = (l) => LET.includes(String(l || "").trim().toUpperCase()) ? String(l).trim().toUpperCase() : "";

  // d = { cons, consVal, emi, emiVal, date, source, title }
  function svg(d) {
    const cons = okL(d.cons), emi = okL(d.emi);
    if (!cons && !emi) return "";
    const W = 560, top = 62, rowH = 30, gap = 4;
    const scaleW = 250;
    const colX = [318, 448], colW = 112;
    const rows = LET.map((l, i) => {
      const y = top + i * (rowH + gap);
      const w = 110 + i * 22;
      const dark = l === "D" || l === "C" || l === "E";
      return `<g><path d="M8 ${y} H${w} L${w + 14} ${y + rowH / 2} L${w} ${y + rowH} H8 Z" fill="${COLORS[l]}"/>
        <text x="${w - 8}" y="${y + rowH / 2 + 7}" text-anchor="end" font-size="20" font-weight="800" fill="${dark ? "#111" : "#fff"}">${l}</text>
        <text x="16" y="${y + rowH / 2 + 5}" font-size="11" fill="${dark ? "#111" : "#fff"}">${i === 0 ? "más eficiente" : i === 6 ? "menos eficiente" : ""}</text></g>`;
    }).join("");
    const marker = (letter, val, unit, x) => {
      if (!letter) return `<text x="${x + colW / 2}" y="${top + 3 * (rowH + gap) + 18}" text-anchor="middle" font-size="12" fill="#6b7280">Sin dato</text>`;
      const i = LET.indexOf(letter), y = top + i * (rowH + gap);
      return `<path d="M${x + 16} ${y} H${x + colW} V${y + rowH} H${x + 16} L${x} ${y + rowH / 2} Z" fill="#111"/>
        <text x="${x + 24}" y="${y + rowH / 2 + 7}" font-size="20" font-weight="800" fill="#fff">${letter}</text>
        <text x="${x + colW - 6}" y="${y + rowH / 2 + 5}" text-anchor="end" font-size="13" font-weight="700" fill="#fff">${esc(val)}</text>`;
    };
    const H = top + 7 * (rowH + gap) + 46;
    const grid = LET.map((_, i) => `<line x1="${scaleW + 40}" x2="${W - 8}" y1="${top + i * (rowH + gap) + rowH + gap / 2}" y2="${top + i * (rowH + gap) + rowH + gap / 2}" stroke="#e5e7eb"/>`).join("");
    return `<svg class="cee-label" viewBox="0 0 ${W} ${H}" width="100%" style="max-width:${W}px" xmlns="http://www.w3.org/2000/svg" font-family="Inter, Arial, sans-serif" role="img" aria-label="Calificación energética: consumo ${cons || "sin dato"}, emisiones ${emi || "sin dato"}">
      <rect x="0.5" y="0.5" width="${W - 1}" height="${H - 1}" rx="10" fill="#fff" stroke="#111"/>
      <text x="14" y="26" font-size="16" font-weight="800" fill="#111">${esc(d.title || "Calificación energética del inmueble")}</text>
      <text x="14" y="44" font-size="11" fill="#4b5563">Escala de calificación (RD 390/2021)</text>
      <text x="${colX[0] + colW / 2}" y="36" text-anchor="middle" font-size="11" font-weight="700" fill="#111">Consumo de energía</text>
      <text x="${colX[0] + colW / 2}" y="50" text-anchor="middle" font-size="10" fill="#4b5563">kWh/m²·año</text>
      <text x="${colX[1] + colW / 2}" y="36" text-anchor="middle" font-size="11" font-weight="700" fill="#111">Emisiones</text>
      <text x="${colX[1] + colW / 2}" y="50" text-anchor="middle" font-size="10" fill="#4b5563">kg CO₂/m²·año</text>
      ${grid}${rows}
      ${marker(cons, num(d.consVal), "", colX[0])}
      ${marker(emi, num(d.emiVal), "", colX[1])}
      <text x="14" y="${H - 16}" font-size="10" fill="#4b5563">${esc(d.source || "")}${d.date ? ` · ${esc(d.date)}` : ""}</text>
    </svg>`;
  }
  window.VVCeeLabel = { svg, letters: LET };
})();
