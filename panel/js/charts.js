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

// Forma corta para ejes y etiquetas de montos en Gs: "38,7 M" en vez de "38.660.115", que no entra
// en la columna de un grafico. Nunca es la unica forma de leer un monto: el tooltip y las tablas
// llevan el numero exacto.
const UN_DECIMAL = new Intl.NumberFormat("es-PY", { maximumFractionDigits: 1 });
export function formatCompacto(valor) {
  const v = Number(valor) || 0;
  if (v >= 1e9) return `${UN_DECIMAL.format(v / 1e9)} mil M`;
  if (v >= 1e6) return `${UN_DECIMAL.format(v / 1e6)} M`;
  if (v >= 1e3) return `${Math.round(v / 1e3).toLocaleString("es-PY")} mil`;
  return UN_DECIMAL.format(v);
}

// Barras divergentes: dos medidas que NO se compensan (faltante y sobrante), una a cada lado de un
// eje central, con la misma escala para los dos lados -- el mayor valor de cualquier lado es el
// 100%. La posicion dice el lado y el color la identidad, y la leyenda los nombra (la identidad
// nunca va solo en el color). Cada fila entera es el blanco del clic (filtra por su clave, igual
// que las barras de ranking) y del tooltip, con los dos montos exactos.
export function barrasDivergentesHTML(filas, {
  izquierda, derecha, idPrefijo, filtroCampo = null, valorActivo = null,
  etiquetaDe = (f) => String(f.clave), formatear = formatCompacto,
}) {
  if (filas.length === 0) return "";
  const max = Math.max(...filas.flatMap((f) => [f.valores[izquierda.clave], f.valores[derecha.clave]]));
  const ancho = (v) => (max > 0 ? Number(((v / max) * 100).toFixed(2)) : 0);
  const lado = (v, cfg, pos) => {
    if (!(v > 0)) return `<div class="divergente-lado divergente-${pos}"></div>`;
    const barra = `<div class="divergente-barra ${cfg.clase}" style="width: ${ancho(v)}%"></div>`;
    const valor = `<span class="divergente-valor">${escapeHtml(formatear(v))}</span>`;
    return `<div class="divergente-lado divergente-${pos}">${pos === "izq" ? valor + barra : barra + valor}</div>`;
  };
  const leyenda = `<div class="divergente-leyenda" aria-hidden="true">
      <span></span>
      <span class="divergente-leyenda-izq"><span class="apiladas-muestra ${izquierda.clase}"></span>← ${escapeHtml(izquierda.etiqueta)}</span>
      <span class="divergente-leyenda-der">${escapeHtml(derecha.etiqueta)} →<span class="apiladas-muestra ${derecha.clase}"></span></span>
    </div>`;
  const cuerpo = filas.map((f, idx) => {
    const vi = f.valores[izquierda.clave], vd = f.valores[derecha.clave];
    const etiqueta = etiquetaDe(f);
    const exactos = `${izquierda.etiqueta} ${(vi || 0).toLocaleString("es-PY")} · ${derecha.etiqueta} ${(vd || 0).toLocaleString("es-PY")}`;
    const clickeable = filtroCampo != null;
    const activa = valorActivo != null && String(f.clave) === String(valorActivo);
    const attrs = clickeable
      ? ` role="button" tabindex="0" data-filtro-campo="${escapeHtml(filtroCampo)}" data-filtro-valor="${escapeHtml(String(f.clave))}"`
      : "";
    return `<div class="divergente-fila${clickeable ? " barra-clickeable" : ""}${activa ? " divergente-fila--activa" : ""}" id="${escapeHtml(`${idPrefijo}-${idx}`)}"${attrs} data-tooltip="${escapeHtml(exactos)}" aria-label="${escapeHtml(`${etiqueta}: ${exactos}`)}">
      <span class="divergente-label" title="${escapeHtml(etiqueta)}">${escapeHtml(etiqueta)}</span>
      ${lado(vi, izquierda, "izq")}${lado(vd, derecha, "der")}
    </div>`;
  }).join("");
  return `<div class="divergente">${leyenda}${cuerpo}</div>`;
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
    <span class="barra-label" title="${escapedLabel}">${escapedLabel}</span>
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
// `compacto`: solo "+35 pts", para columnas de ranking donde el "vs. período anterior" se repetía
// en cada fila. El caller tiene que decir la referencia una vez (encabezado o nota); el texto
// completo queda igual en el `title` para quien pase el mouse o use un lector de pantalla.
export function indicadorDeltaHTML({ deltaPuntos, compacto = false }) {
  if (deltaPuntos === null || deltaPuntos === undefined) return "";
  const clase = deltaPuntos > 0 ? "delta-sube" : deltaPuntos < 0 ? "delta-baja" : "delta-estable";
  const flecha = deltaPuntos > 0 ? "▲" : deltaPuntos < 0 ? "▼" : "=";
  const cifra = `${deltaPuntos > 0 ? "+" : ""}${deltaPuntos} pts`;
  const completo = deltaPuntos === 0 ? "Sin cambio vs. período anterior" : `${cifra} vs. período anterior`;
  if (compacto) {
    const corto = deltaPuntos === 0 ? "Sin cambio" : cifra;
    return `<span class="delta ${clase}" title="${completo}"><span aria-hidden="true">${flecha}</span> ${corto}</span>`;
  }
  return `<span class="delta ${clase}"><span aria-hidden="true">${flecha}</span> ${completo}</span>`;
}

// Sparkline de porcentajes. Escala vertical FIJA 0-100 a proposito: una escala automatica
// exageraria visualmente una variacion de 2 puntos y mentiria sobre la magnitud del cambio.
// Los periodos sin datos (porcentaje null) se saltean -- dibujarlos como 0 inventaria una caida.
//
// `etiquetaPunto(p)`, si viene, nombra cada punto (ej. "Marzo 2026"): se agrega un blanco de hover
// invisible por punto con su <title> ("Marzo 2026: 74%"). Sin eso la línea no tenía ningún valor
// legible -- solo la forma. <title> y no data-tooltip porque el tooltip del panel es un ::after de
// CSS, que no existe dentro de un <svg> (mismo criterio que tiraOcurrenciasSVG).
export function sparklineSVG({ serie, ancho = 120, alto = 32, conObjetivo = false, etiquetaPunto = null }) {
  const paso = serie.length > 1 ? ancho / (serie.length - 1) : 0;
  const coords = serie.map((p, i) => (p.porcentaje === null || p.porcentaje === undefined
    ? null
    : [Math.round(i * paso), Math.round(alto - (anchoBarraPct(p.porcentaje) / 100) * alto), p]));
  const puntos = coords.filter(Boolean).map(([x, y]) => `${x},${y}`);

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

  const blancos = etiquetaPunto
    ? coords.filter(Boolean).map(([x, y, p]) => `<circle class="sparkline-blanco" cx="${x}" cy="${y}" r="${Math.max(4, Math.min(8, paso / 2 || 8)).toFixed(1)}"><title>${escapeHtml(`${etiquetaPunto(p)}: ${p.porcentaje}%`)}</title></circle>`).join("")
    : "";

  return `<svg class="sparkline" viewBox="0 0 ${ancho} ${alto}" role="img" aria-label="${etiqueta}">${lineaObjetivo}${linea}${marca}${blancos}</svg>`;
}

// Gráfico principal del Ejecutivo: una columna por período, con su valor escrito arriba y la línea de
// objetivo cruzándolas. Mismas reglas que la sparkline: escala fija 0-100, y un período sin datos
// queda como hueco con "–", nunca como un 0. Solo la columna del período en pantalla lleva color de
// estado: es la única de la que habla la cifra grande; las otras son el contexto.
//
// Cada columna con datos es un botón que lleva el panel a ese período (data-ir-ancla/-ventana).
// `claseActual`: badge-alto|medio|bajo, de donde sale el color (--punto).
export function tendenciaColumnasHTML({ serie, anclaActual, claseActual = "", etiquetaPunto, etiquetaCorta }) {
  const columnas = serie.map((p) => {
    if (p.porcentaje === null || p.porcentaje === undefined) {
      return `<div class="tendencia-col" data-clave="${escapeHtml(`${p.ventana}:${p.ancla}`)}" style="cursor: default" title="${escapeHtml(`${etiquetaPunto(p)}: sin datos`)}"><span class="tendencia-valor">–</span></div>`;
    }
    const actual = p.ancla === anclaActual;
    const texto = escapeHtml(`${etiquetaPunto(p)}: ${p.porcentaje}%`);
    return `<button type="button" class="tendencia-col${actual ? ` tendencia-col--actual ${claseActual}` : ""}" data-clave="${escapeHtml(`${p.ventana}:${p.ancla}`)}" data-ir-ancla="${escapeHtml(p.ancla)}" data-ir-ventana="${escapeHtml(p.ventana)}" title="${texto}" aria-label="${texto}. Ver este período"${actual ? ' aria-current="true"' : ""}>
        <span class="tendencia-valor">${p.porcentaje}</span>
        <span class="tendencia-barra" style="height: ${anchoBarraPct(p.porcentaje)}%"></span>
      </button>`;
  }).join("");
  const ejes = serie.map((p) => `<span data-clave="${escapeHtml(`${p.ventana}:${p.ancla}`)}"${p.ancla === anclaActual ? ' class="tendencia-eje--actual"' : ""}>${escapeHtml(etiquetaCorta(p))}</span>`).join("");
  return `<div class="tendencia-area" role="group" aria-label="Cumplimiento de los últimos ${serie.length} períodos">
      ${columnas}
      <div class="tendencia-objetivo" aria-hidden="true"><span>${OBJETIVO_PCT}%</span></div>
    </div>
    <div class="tendencia-ejes" aria-hidden="true">${ejes}</div>`;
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

// `tono` opcional por bin ("medio"/"bajo"): colorea las columnas que significan algo malo con la
// paleta de estado del panel. Sin tono, la columna va en el acento (neutro).
export function histogramaHTML({ bins }) {
  const total = bins.reduce((suma, b) => suma + b.cantidad, 0);
  if (total === 0) return `<p class="estado-vacio">Sin cierres registrados en esta selección.</p>`;
  const max = Math.max(...bins.map((b) => b.cantidad));
  const columnas = bins.map((b) => `
    <div class="histo-col" data-tooltip="${escapeHtml(`${b.etiqueta}: ${b.cantidad} de ${total}`)}">
      <span class="histo-valor">${b.cantidad}</span>
      <div class="histo-barra${b.tono ? ` histo-barra--${b.tono}` : ""}" style="height: ${(b.cantidad / max) * 100}%"></div>
      <span class="histo-etiqueta">${escapeHtml(b.etiqueta)}</span>
    </div>`).join("");
  return `<div class="histo" role="img" aria-label="Distribución de ${total} cierres respecto del vencimiento">${columnas}</div>`;
}

// Tope "redondo" del eje Y y su paso: 1, 2 o 5 por potencia de 10, con a lo sumo `marcas`
// divisiones. 37 → {max: 40, paso: 10}; 0 → {max: 0, paso: 0} (el caller muestra estado vacío).
export function escalaAgradable(maximo, marcas = 4) {
  if (!(maximo > 0)) return { max: 0, paso: 0 };
  const crudo = maximo / marcas;
  const potencia = 10 ** Math.floor(Math.log10(crudo));
  // Conteos enteros: nunca un paso menor a 1 (con máximo 2 daría marcas en 0,5).
  const paso = Math.max(1, [1, 2, 5, 10].map((f) => f * potencia).find((p) => p >= crudo));
  return { max: Math.ceil(maximo / paso) * paso, paso };
}

const MESES_LARGOS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const MESES_CORTOS = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
export const CLAVE_OTRAS = "__otras__";
export const COLORES_SERIE = 5; // --serie-1 .. --serie-5 en styles.css (validada, ver ahí por qué 5); "Otras" usa --serie-otras

// Columnas apiladas: una por mes, un tramo por serie. HTML (no SVG) a proposito, igual que
// histogramaHTML: el tooltip del panel es un ::after de CSS sobre [data-tooltip], y los
// pseudo-elementos no existen dentro de un <svg>.
//
// - `series`: [{clave, nombre, total, meses[12]}] en el orden que fija el color (índice → --serie-N).
// - `otras`: {cantidad, total, meses[12]} o null.
// - `ocultas`: claves (como string) apagadas desde la leyenda. Se sacan del apilado Y de la
//   escala, así una serie dominante apagada deja ver a las chicas.
// - `drillNivel`: si viene, cada tramo (salvo "Otras") perfora con el mismo data-evolucion-drill
//   que las filas del heatmap -- un solo handler en app.js para los dos.
//
// Opciones agregadas para la vista Magnitud de Anomalias (montos en Gs):
// - `clase` en una serie pisa el color por posicion (faltante y sobrante tienen color fijo).
// - `leyendaInteractiva: false` dibuja la leyenda sin botones: los de Evolucion llevan
//   data-evolucion-serie, y fuera de Evolucion ese handler apagaria una serie de otro grafico.
// - `formatear` da forma a ejes, totales y leyenda; el tooltip conserva siempre el numero exacto.
export function columnasApiladasHTML({ series, otras = null, ocultas = new Set(), drillNivel = null, unidad = "instancias", unidadSingular = "instancia", leyendaInteractiva = true, formatear = (v) => v.toLocaleString("es-PY") }) {
  const todas = [
    ...series.map((s, i) => ({ ...s, claveTexto: String(s.clave), clase: s.clase ?? `serie-${(i % COLORES_SERIE) + 1}`, drill: drillNivel != null })),
    ...(otras ? [{ clave: CLAVE_OTRAS, claveTexto: CLAVE_OTRAS, nombre: `Otras (${otras.cantidad})`, total: otras.total, meses: otras.meses, clase: "serie-otras", drill: false }] : []),
  ];
  if (todas.length === 0 || todas.every((s) => s.total === 0)) {
    return `<p class="estado-vacio">No hay tareas para esta selección.</p>`;
  }
  const visibles = todas.filter((s) => !ocultas.has(s.claveTexto));
  const totalesMes = Array.from({ length: 12 }, (_, m) => visibles.reduce((suma, s) => suma + s.meses[m], 0));
  const totalAnio = totalesMes.reduce((a, b) => a + b, 0);
  const { max, paso } = escalaAgradable(Math.max(0, ...totalesMes));

  const marcas = paso > 0 ? Array.from({ length: max / paso + 1 }, (_, k) => k * paso) : [0];
  const grilla = marcas.map((v) => `
      <div class="apiladas-marca" style="bottom: ${max > 0 ? Number(((v / max) * 100).toFixed(2)) : 0}%"><span>${escapeHtml(formatear(v))}</span></div>`).join("");

  const columnas = totalesMes.map((totalMes, m) => {
    // column-reverse: el primer tramo (la serie más grande del año) queda abajo, pegado al eje,
    // que es donde se compara mejor su altura entre meses.
    const tramos = visibles.filter((s) => s.meses[m] > 0).map((s) => {
      const v = s.meses[m];
      const pct = Math.round((v / totalMes) * 100);
      const tooltip = escapeHtml(`${s.nombre} · ${MESES_LARGOS[m]}: ${v.toLocaleString("es-PY")} ${v === 1 ? unidadSingular : unidad} (${pct}% del mes)`);
      const drill = s.drill
        ? ` data-evolucion-drill data-evolucion-drill-nivel="${drillNivel}" data-valor="${escapeHtml(s.claveTexto)}" role="button" tabindex="0" aria-label="${tooltip}. Ver detalle"`
        : "";
      return `<div class="apiladas-tramo ${s.clase}" style="flex-grow: ${v}" data-tooltip="${tooltip}"${drill}></div>`;
    }).join("");
    const altura = max > 0 ? Number(((totalMes / max) * 100).toFixed(2)) : 0;
    // Las 3 primeras/últimas columnas anclan el tooltip a su borde: centrado sobre el tramo, el
    // de enero se salía de la pantalla por la izquierda en un teléfono.
    const borde = m < 3 ? " apiladas-col--inicio" : m > 8 ? " apiladas-col--fin" : "";
    return `
      <div class="apiladas-col${borde}">
        <div class="apiladas-pila" style="height: ${altura}%">
          ${totalMes > 0 ? `<span class="apiladas-total">${escapeHtml(formatear(totalMes))}</span>` : ""}
          ${tramos}
        </div>
        <span class="apiladas-mes"><span class="apiladas-mes-largo">${MESES_CORTOS[m]}</span><span class="apiladas-mes-inicial" aria-hidden="true">${MESES_CORTOS[m][0]}</span></span>
      </div>`;
  }).join("");

  const leyenda = todas.map((s) => {
    if (!leyendaInteractiva) {
      return `<span class="apiladas-leyenda-item"><span class="apiladas-muestra ${s.clase}"></span>${escapeHtml(s.nombre)} <strong>${escapeHtml(formatear(s.total))}</strong></span>`;
    }
    const oculta = ocultas.has(s.claveTexto);
    return `<button type="button" class="apiladas-leyenda-item${oculta ? " apiladas-leyenda-item--oculta" : ""}" data-evolucion-serie="${escapeHtml(s.claveTexto)}" aria-pressed="${!oculta}" title="${oculta ? "Mostrar" : "Ocultar"} en el gráfico">
        <span class="apiladas-muestra ${s.clase}"></span>${escapeHtml(s.nombre)} <strong>${escapeHtml(formatear(s.total))}</strong>
      </button>`;
  }).join("");

  return `
    <div class="apiladas" role="group" aria-label="Cantidad de ${unidad} por mes: ${totalAnio.toLocaleString("es-PY")} en el año entre las series visibles">
      <div class="apiladas-area">${grilla}<div class="apiladas-columnas">${columnas}</div></div>
    </div>
    <div class="apiladas-leyenda">${leyenda}</div>`;
}
