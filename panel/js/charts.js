const DONUT_RADIO = 40;
export const DONUT_CIRCUNFERENCIA = 2 * Math.PI * DONUT_RADIO;

export function escapeHtml(str) {
  return String(str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function formatEvidencia(valor) {
  if (valor === null || valor === undefined) return "";
  return new Intl.NumberFormat("es-PY", { maximumFractionDigits: 20 }).format(valor);
}

export function animarNumero({
  elemento, desde, hasta, duracionMs = 600,
  formatear = (n) => `${Math.round(n)}%`,
  reducirMovimiento = false,
  ahora = () => Date.now(),
  solicitarFrame = typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : (cb) => setTimeout(() => cb(ahora()), 16),
}) {
  if (reducirMovimiento || desde === hasta) {
    elemento.textContent = formatear(hasta);
    return;
  }
  const inicio = ahora();
  function paso() {
    const progreso = Math.min(1, (ahora() - inicio) / duracionMs);
    elemento.textContent = formatear(desde + (hasta - desde) * progreso);
    if (progreso < 1) solicitarFrame(paso);
  }
  paso();
}

export function estiloIndicadorTab({ left, width }) {
  return `transform: translateX(${Math.round(left)}px); width: ${Math.round(width)}px;`;
}

export function anchoBarraPct(porcentaje) {
  if (porcentaje === null || porcentaje === undefined) return 0;
  return Math.max(0, Math.min(100, porcentaje));
}

export function donutDasharray(porcentaje) {
  const relleno = (anchoBarraPct(porcentaje) / 100) * DONUT_CIRCUNFERENCIA;
  return `${relleno.toFixed(2)} ${DONUT_CIRCUNFERENCIA.toFixed(2)}`;
}

export function donutSVG({ porcentaje, clasificacion }) {
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const ariaLabel = porcentaje === null ? "Sin datos aún" : `${porcentaje} por ciento de cumplimiento`;
  return `<svg class="donut" viewBox="0 0 100 100" role="img" aria-label="${ariaLabel}">
    <circle class="donut-fondo" cx="50" cy="50" r="${DONUT_RADIO}"></circle>
    <circle class="donut-relleno donut-${clasificacion}" cx="50" cy="50" r="${DONUT_RADIO}" stroke-dasharray="${donutDasharray(porcentaje)}" transform="rotate(-90 50 50)"></circle>
    <text x="50" y="56" text-anchor="middle" class="donut-texto">${texto}</text>
  </svg>`;
}

export function barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, filtroTab, activa = false, tooltip, indice }) {
  const ancho = anchoBarraPct(porcentaje);
  const texto = valorTexto ?? (porcentaje === null ? "Sin datos aún" : `${porcentaje}%`);
  const clickable = filtroCampo != null;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const escapedTexto = escapeHtml(texto);
  const escapedFiltroValor = escapeHtml(filtroValor);
  const atributoTab = filtroTab ? ` data-filtro-tab="${escapeHtml(filtroTab)}"` : "";
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  const atributoIndice = indice != null ? ` style="--i: ${Number(indice)}"` : "";
  const attrsClickable = clickable
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapedFiltroValor}"${atributoTab}`
    : "";
  return `<div class="barra-fila${activa ? " barra-activa" : ""}${clickable ? " barra-clickeable" : ""}" id="${escapedId}"${attrsClickable}${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${escapedTexto}">
    <span class="barra-label">${escapedLabel}</span>
    <div class="barra-track"><div class="barra-relleno barra-${color}" style="width: ${ancho}%"></div></div>
    <span class="barra-valor">${escapedTexto}</span>
  </div>`;
}

export function barraVerticalHTML({ id, label, porcentaje, color, tooltip, indice }) {
  const alto = anchoBarraPct(porcentaje);
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  const atributoIndice = indice != null ? ` style="--i: ${Number(indice)}"` : "";
  return `<div class="barra-vertical-col" id="${escapedId}"${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${texto}">
    <div class="barra-vertical-track"><div class="barra-vertical-relleno barra-${color}" style="height: ${alto}%"></div></div>
    <span class="barra-vertical-valor">${texto}</span>
    <span class="barra-vertical-label">${escapedLabel}</span>
  </div>`;
}

export function rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo, valorActivo }) {
  if (ranking.length === 0) return "";
  const max = Math.max(...ranking.map((r) => r.count));
  return ranking.map((r, idx) => barraHorizontalHTML({
    id: `${idPrefijo}-${idx}`,
    label: labelField ? r[labelField] : String(r[campo]),
    porcentaje: (r.count / max) * 100,
    color: "accent",
    valorTexto: String(r.count),
    filtroCampo,
    filtroValor: r[campo],
    activa: valorActivo != null && String(r[campo]) === String(valorActivo),
    indice: idx,
  })).join("");
}

export function celdaMatrizHTML({ porcentaje, color, tooltip }) {
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  if (porcentaje === null) {
    return `<td class="celda-mes"${atributoTooltip}><span class="celda-sindatos">—</span></td>`;
  }
  return `<td class="celda-mes"${atributoTooltip}><span class="celda-valor celda-${color}">${porcentaje}%</span></td>`;
}
