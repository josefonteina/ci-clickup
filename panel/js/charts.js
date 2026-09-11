const DONUT_RADIO = 40;
export const DONUT_CIRCUNFERENCIA = 2 * Math.PI * DONUT_RADIO;

// Umbral 'alto' de clasificar(). Se dibuja como objetivo en barras y sparklines de porcentaje.
// No se dibuja tambien el 50: dos lineas por barra es ruido.
export const OBJETIVO_PCT = 80;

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

// Agrupa llamadas seguidas en una sola. `programar`/`cancelar` son inyectables para poder
// testear sin timers reales (los tests del panel corren en node --test, sin fake timers).
export function debounce(fn, ms, {
  programar = (cb, espera) => setTimeout(cb, espera),
  cancelar = (id) => clearTimeout(id),
} = {}) {
  let id = null;
  return (...args) => {
    if (id !== null) cancelar(id);
    id = programar(() => { id = null; fn(...args); }, ms);
  };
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

export function barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, filtroTab, activa = false, tooltip, indice, conObjetivo = false, claseExtra = "" }) {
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
  return `<div class="barra-fila${activa ? " barra-activa" : ""}${clickable ? " barra-clickeable" : ""}${claseExtra ? ` ${claseExtra}` : ""}" id="${escapedId}"${attrsClickable}${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${escapedTexto}">
    <span class="barra-label">${escapedLabel}</span>
    <div class="barra-track"><div class="barra-relleno barra-${color}" style="width: ${ancho}%"></div>${conObjetivo ? `<span class="barra-objetivo" style="left: ${OBJETIVO_PCT}%" aria-hidden="true"></span>` : ""}</div>
    <span class="barra-valor">${escapedTexto}</span>
  </div>`;
}

// modo "cantidad" (el de siempre): el largo es el conteo de anomalias relativo al mayor.
// modo "tasa": el largo ES el porcentaje de ejecuciones del grupo que tuvieron la anomalia, que
// es lo unico comparable entre sucursales de volumen muy distinto (BOX MARIANO tiene el doble de
// anomalias que BOX AHO AHO y peor tasa igual). El denominador va SIEMPRE en el texto de la
// barra: el denominador va en el tooltip, igual para todas las filas.
// "N de M instancias cumplidas" se leia como "M instancias cumplidas" -- M son las ESPERADAS (lo
// que ya vencio o cerro), no lo cumplido. La ambiguedad hizo chocar el KPI del Ejecutivo con el
// denominador del tile de anomalias, que cuenta otra cosa (solo lo ejecutado).
export function textoCumplimiento({ cumplidas, esperadas }) {
  return `${cumplidas} cumplida${cumplidas === 1 ? "" : "s"} de ${esperadas} esperada${esperadas === 1 ? "" : "s"}`;
}

export function rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo, valorActivo, modo = "cantidad" }) {
  if (ranking.length === 0) return "";
  const porTasa = modo === "tasa";
  const max = Math.max(...ranking.map((r) => r.count));
  return ranking.map((r, idx) => {
    const conDenominador = r.ejecuciones != null;
    const tasaTexto = r.tasa == null ? "—" : `${r.tasa}%`;
    const ejecucionesTexto = `${r.ejecuciones} ejecuci${r.ejecuciones === 1 ? "ón" : "ones"}`;
    return barraHorizontalHTML({
      id: `${idPrefijo}-${idx}`,
      label: labelField ? r[labelField] : String(r[campo]),
      porcentaje: porTasa ? (r.tasa ?? 0) : (r.count / max) * 100,
      color: "accent",
      // Solo el porcentaje: el denominador satura la barra y ya vive en el tooltip y en la
      // columna Tasa de "Problemas recurrentes".
      valorTexto: porTasa ? tasaTexto : String(r.count),
      tooltip: !conDenominador ? undefined : (porTasa
        ? `${r.count} anomalía${r.count === 1 ? "" : "s"} en ${r.afectadas} de ${ejecucionesTexto}`
        : `${r.afectadas} de ${ejecucionesTexto} con anomalía (${tasaTexto})`),
      filtroCampo,
      filtroValor: r[campo],
      activa: valorActivo != null && String(r[campo]) === String(valorActivo),
      indice: idx,
    });
  }).join("");
}

export function celdaMatrizHTML({ porcentaje, color, tooltip }) {
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  if (porcentaje === null) {
    return `<td class="celda-mes"${atributoTooltip}><span class="celda-sindatos">—</span></td>`;
  }
  return `<td class="celda-mes"${atributoTooltip}><span class="celda-valor celda-${color}">${porcentaje}%</span></td>`;
}

// Indicador de variacion contra el periodo anterior.
//
// El signo y la palabra van en el TEXTO, no solo en el color: el panel se imprime en blanco y
// negro para reuniones, y un lector de pantalla no anuncia clases CSS.
export function indicadorDeltaHTML({ deltaPuntos }) {
  if (deltaPuntos === null || deltaPuntos === undefined) return "";
  const clase = deltaPuntos > 0 ? "delta-sube" : deltaPuntos < 0 ? "delta-baja" : "delta-estable";
  const flecha = deltaPuntos > 0 ? "▲" : deltaPuntos < 0 ? "▼" : "=";
  const texto = deltaPuntos === 0
    ? "Sin cambio vs. período anterior"
    : `${deltaPuntos > 0 ? "+" : ""}${deltaPuntos} pts vs. período anterior`;
  return `<span class="delta ${clase}"><span aria-hidden="true">${flecha}</span> ${texto}</span>`;
}

// Sparkline de porcentajes. Escala vertical FIJA 0-100 a proposito: una escala automatica
// exageraria visualmente una variacion de 2 puntos y mentiria sobre la magnitud del cambio.
// Los periodos sin datos (porcentaje null) se saltean -- dibujarlos como 0 inventaria una caida.
export function sparklineSVG({ serie, ancho = 120, alto = 32, conObjetivo = false }) {
  const paso = serie.length > 1 ? ancho / (serie.length - 1) : 0;
  const puntos = serie
    .map((p, i) => (p.porcentaje === null || p.porcentaje === undefined
      ? null
      : `${Math.round(i * paso)},${Math.round(alto - (anchoBarraPct(p.porcentaje) / 100) * alto)}`))
    .filter(Boolean);

  const linea = puntos.length >= 2 ? `<polyline class="sparkline-linea" points="${puntos.join(" ")}" />` : "";
  const ultimo = puntos.length > 0 ? puntos[puntos.length - 1].split(",") : null;
  const marca = ultimo ? `<circle class="sparkline-punto" cx="${ultimo[0]}" cy="${ultimo[1]}" r="2.5" />` : "";
  const etiqueta = puntos.length === 0
    ? "Sin datos para la tendencia"
    : `Tendencia de los últimos ${serie.length} períodos`;

  const yObjetivo = Number((alto - (OBJETIVO_PCT / 100) * alto).toFixed(1));
  const lineaObjetivo = conObjetivo
    ? `<line class="sparkline-objetivo" x1="0" y1="${yObjetivo}" x2="${ancho}" y2="${yObjetivo}" />`
    : "";

  return `<svg class="sparkline" viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="${etiqueta}">${lineaObjetivo}${linea}${marca}</svg>`;
}

// Barra apilada de una sola fila. Reusa las clases de estado que ya existen en el panel.
export function barraApiladaHTML({ segmentos }) {
  const total = segmentos.reduce((suma, s) => suma + s.valor, 0);
  if (total === 0) return `<p class="estado-vacio">Sin datos aún</p>`;
  const tramos = segmentos
    .filter((s) => s.valor > 0)
    .map((s) => `<div class="apilada-tramo apilada-${s.clase}" style="width: ${(s.valor / total) * 100}%" data-tooltip="${escapeHtml(`${s.etiqueta}: ${s.valor}`)}"></div>`)
    .join("");
  const leyenda = segmentos
    .map((s) => `<span class="apilada-leyenda-item"><span class="punto-estado punto-${s.clase}"></span>${escapeHtml(s.etiqueta)}: <strong>${s.valor}</strong></span>`)
    .join("");
  return `<div class="apilada" role="img" aria-label="Distribución de estados sobre ${total} instancias">${tramos}</div>
    <div class="apilada-leyenda">${leyenda}</div>`;
}

// Tira de ocurrencias: una celda por periodo, marcada donde hubo anomalia. Patron del
// contribution graph de GitHub -- y NO un sparkline a proposito: el dato es binario (tuvo o no
// tuvo), y una linea implicaria una interpolacion entre periodos que no existe.
export function tiraOcurrenciasSVG({ tira, alto = 14, ladoCelda = 8, separacion = 2 }) {
  if (!tira || tira.length === 0) return "";
  const paso = ladoCelda + separacion;
  const ancho = tira.length * paso - separacion;
  const y = (alto - ladoCelda) / 2;
  const celdas = tira.map((c, i) => {
    const titulo = escapeHtml(`${c.periodo}: ${c.tuvo ? "con anomalía" : "sin anomalía"}`);
    return `<rect class="tira-celda${c.tuvo ? " tira-celda--anomalia" : ""}" x="${i * paso}" y="${y}" width="${ladoCelda}" height="${ladoCelda}" rx="1.5"><title>${titulo}</title></rect>`;
  }).join("");
  const conAnomalia = tira.filter((c) => c.tuvo).length;
  return `<svg class="tira" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" role="img" aria-label="${conAnomalia} de las últimas ${tira.length} ejecuciones con anomalía">${celdas}</svg>`;
}

export function histogramaHTML({ bins }) {
  const total = bins.reduce((suma, b) => suma + b.cantidad, 0);
  if (total === 0) return `<p class="estado-vacio">Sin cierres registrados en esta selección.</p>`;
  const max = Math.max(...bins.map((b) => b.cantidad));
  const columnas = bins.map((b) => `
    <div class="histo-col" data-tooltip="${escapeHtml(`${b.etiqueta}: ${b.cantidad} de ${total}`)}">
      <span class="histo-valor">${b.cantidad}</span>
      <div class="histo-barra" style="height: ${(b.cantidad / max) * 100}%"></div>
      <span class="histo-etiqueta">${escapeHtml(b.etiqueta)}</span>
    </div>`).join("");
  return `<div class="histo" role="img" aria-label="Distribución de ${total} cierres respecto del vencimiento">${columnas}</div>`;
}
