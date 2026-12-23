// Umbral 'alto' de clasificar(). Se dibuja como objetivo en los gráficos de porcentaje.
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
export function indicadorDeltaHTML({ deltaPuntos, compacto = false, referencia = "período anterior" }) {
  if (deltaPuntos === null || deltaPuntos === undefined) return "";
  const clase = deltaPuntos > 0 ? "delta-sube" : deltaPuntos < 0 ? "delta-baja" : "delta-estable";
  const flecha = deltaPuntos > 0 ? "▲" : deltaPuntos < 0 ? "▼" : "=";
  const cifra = `${deltaPuntos > 0 ? "+" : ""}${deltaPuntos} pts`;
  const completo = escapeHtml(`${deltaPuntos === 0 ? "Sin cambio" : cifra} vs. ${referencia}`);
  if (compacto) {
    const corto = deltaPuntos === 0 ? "Sin cambio" : cifra;
    return `<span class="delta ${clase}" title="${completo}"><span aria-hidden="true">${flecha}</span> ${corto}</span>`;
  }
  return `<span class="delta ${clase}"><span aria-hidden="true">${flecha}</span> ${completo}</span>`;
}

// Gráfico principal del Ejecutivo: una columna por período, con su valor al pie (arriba chocaba con la línea del 80%) y la línea de
// objetivo cruzándolas. Escala fija 0-100 (una automática exageraría 2 puntos), y un período sin datos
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
        <span class="tendencia-barra" style="height: ${anchoBarraPct(p.porcentaje)}%"></span>
        <span class="tendencia-valor${p.porcentaje < 12 ? " tendencia-valor--fuera" : ""}">${p.porcentaje}</span>
      </button>`;
  }).join("");
  const ejes = serie.map((p) => `<span data-clave="${escapeHtml(`${p.ventana}:${p.ancla}`)}"${p.ancla === anclaActual ? ' class="tendencia-eje--actual"' : ""}>${escapeHtml(etiquetaCorta(p))}</span>`).join("");
  return `<div class="tendencia-area" role="group" aria-label="Cumplimiento de los últimos ${serie.length} períodos">
      ${columnas}
      <div class="tendencia-objetivo" aria-hidden="true"><span>${OBJETIVO_PCT}%</span></div>
    </div>
    <div class="tendencia-ejes" aria-hidden="true">${ejes}</div>`;
}

// Fila de ranking "de dónde venía → dónde está": punto gris en el % anterior, punto de color en el
// actual y la línea que los une. Conserva .barra-fila (misma grilla y misma identidad para las
// animaciones que las barras). Sin período anterior queda solo el punto de color.
export function filaCambioHTML({ id, label, porcentaje, anterior = null, color, filtroCampo, filtroValor, filtroTab, tooltip }) {
  const texto = porcentaje === null ? "Sin datos aún" : `${porcentaje}%`;
  const attrs = filtroCampo != null
    ? ` role="button" tabindex="0" data-filtro-campo="${escapeHtml(filtroCampo)}" data-filtro-valor="${escapeHtml(filtroValor)}"${filtroTab ? ` data-filtro-tab="${escapeHtml(filtroTab)}"` : ""}`
    : "";
  const ahora = anchoBarraPct(porcentaje), antes = anchoBarraPct(anterior);
  const conAntes = porcentaje !== null && anterior !== null;
  const nombre = escapeHtml(label);
  return `<div class="barra-fila cambio-fila${filtroCampo != null ? " barra-clickeable" : ""}" id="${escapeHtml(id)}"${attrs}${tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : ""} aria-label="${nombre}: ${texto}${conAntes ? `, antes ${anterior}%` : ""}">
    <span class="barra-label" title="${nombre}">${nombre}</span>
    <div class="cambio-pista"><span class="barra-objetivo" style="left: ${OBJETIVO_PCT}%" aria-hidden="true"></span>
      ${conAntes ? `<span class="cambio-tramo cambio-${color}" style="left: ${Math.min(ahora, antes)}%; width: ${Math.abs(ahora - antes)}%"></span><span class="cambio-punto cambio-punto--antes" style="left: ${antes}%"></span>` : ""}
      ${porcentaje === null ? "" : `<span class="cambio-punto cambio-${color}" style="left: ${ahora}%"></span>`}
    </div>
    <span class="barra-valor">${texto}</span>
  </div>`;
}

// Tendencia dentro de una fila de tabla: una columna fina por período, en escala fija 0-100 y con la
// línea del 80%. Mismas reglas que tendenciaColumnasHTML: el último período lleva color de estado y
// uno sin datos es un hueco. `title` y no data-tooltip: el scroll de la tabla recortaría el tooltip.
export function miniColumnasHTML({ serie, claseActual = "", etiquetaPunto }) {
  const conDatos = serie.filter((p) => p.porcentaje !== null && p.porcentaje !== undefined);
  if (conDatos.length === 0) return `<span class="mini-vacio">—</span>`;
  const columnas = serie.map((p, i) => {
    const sinDatos = p.porcentaje === null || p.porcentaje === undefined;
    const actual = i === serie.length - 1 && !sinDatos;
    return `<span class="mini-col" title="${escapeHtml(`${etiquetaPunto(p)}: ${sinDatos ? "sin datos" : `${p.porcentaje}%`}`)}">${sinDatos ? "" : `<span class="mini-barra${actual ? ` mini-barra--actual ${claseActual}` : ""}" style="height: ${anchoBarraPct(p.porcentaje)}%"></span>`}</span>`;
  }).join("");
  return `<div class="mini" role="img" aria-label="${escapeHtml(`Últimos ${serie.length} períodos: ${conDatos.map((p) => `${p.porcentaje}%`).join(", ")}`)}">${columnas}<span class="mini-objetivo"></span></div>`;
}

// Acumulado del período (ritmoPeriodo): esperadas y cumplidas de `actual`, y las cumplidas de
// `anterior` como referencia. Un solo eje, en cantidad de tareas. El área entre esperadas y
// cumplidas es lo vencido sin cerrar. Las líneas van en un SVG que se estira; textos, puntos y zonas
// de hover son HTML, porque ahí el SVG los deformaría.
export function ritmoHTML({ actual, anterior = [], nombreActual, nombreAnterior }) {
  if (actual.length === 0) return `<p class="estado-vacio">Sin datos aún</p>`;
  const primero = Math.min(actual[0].dia, anterior[0]?.dia ?? Infinity);
  const { max, paso } = escalaAgradable(Math.max(...actual.map((p) => p.esperadas), ...anterior.map((p) => p.cumplidas)));
  if (max === 0) return `<p class="estado-vacio">Todavía no hay tareas vencidas ni cerradas en este período.</p>`;
  const ultimoDia = Math.max(actual.at(-1).dia, anterior.at(-1)?.dia ?? 0);
  const x = (dia) => Number((ultimoDia > primero ? ((dia - primero) / (ultimoDia - primero)) * 100 : 0).toFixed(2));
  const y = (v) => Number((100 - (v / max) * 100).toFixed(2));
  const linea = (puntos, campo) => puntos.map((p) => `${x(p.dia)},${y(p[campo])}`).join(" ");
  const area = `${linea(actual, "esperadas")} ${linea([...actual].reverse(), "cumplidas")}`;
  const hoy = actual.at(-1);
  const previo = anterior.find((p) => p.dia === hoy.dia) ?? null;

  const dias = [...new Set([...actual, ...anterior].map((p) => p.dia))].sort((a, b) => a - b);
  const anchoZona = 100 / dias.length;
  const zonas = dias.map((dia, i) => {
    const a = actual.find((p) => p.dia === dia), b = anterior.find((p) => p.dia === dia);
    const texto = [
      a ? `Al ${fechaCorta(a.fecha)}: ${a.cumplidas} cumplidas de ${a.esperadas} esperadas` : null,
      b ? `${nombreAnterior}, al ${fechaCorta(b.fecha)}: ${b.cumplidas} de ${b.esperadas}` : null,
    ].filter(Boolean).join(" · ");
    const borde = i < dias.length / 3 ? " ritmo-zona--inicio" : i >= (dias.length * 2) / 3 ? " ritmo-zona--fin" : "";
    return `<span class="ritmo-zona${borde}" style="left: ${(x(dia) - anchoZona / 2).toFixed(2)}%; width: ${anchoZona.toFixed(2)}%" data-tooltip="${escapeHtml(texto)}"></span>`;
  }).join("");

  const marcas = Array.from({ length: max / paso + 1 }, (_, k) => k * paso)
    .map((v) => `<div class="ritmo-marca" style="top: ${y(v)}%"><span>${v.toLocaleString("es-PY")}</span></div>`).join("");
  // Los días que todavía no llegaron también llevan su fecha, contada desde el primer punto.
  const fechaDe = (dia) => actual.find((p) => p.dia === dia)?.fecha
    ?? new Date(Date.parse(actual[0].fecha) + (dia - actual[0].dia) * 86400000).toISOString().slice(0, 10);
  const pasoEje = Math.max(1, Math.round((dias.length - 1) / 4));
  const ejes = dias.filter((_, i) => i % pasoEje === 0)
    .map((dia) => `<span style="left: ${x(dia)}%">${fechaCorta(fechaDe(dia))}</span>`).join("");

  return `<div class="ritmo" role="img" aria-label="${escapeHtml(`${nombreActual}: ${hoy.cumplidas} cumplidas de ${hoy.esperadas} esperadas${previo ? `. ${nombreAnterior}, el mismo día: ${previo.cumplidas} de ${previo.esperadas}` : ""}`)}">
      ${marcas}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <polygon class="ritmo-brecha" points="${area}" />
        ${anterior.length > 1 ? `<polyline class="ritmo-linea ritmo-linea--anterior" points="${linea(anterior, "cumplidas")}" />` : ""}
        <polyline class="ritmo-linea ritmo-linea--esperadas" points="${linea(actual, "esperadas")}" />
        <polyline class="ritmo-linea ritmo-linea--cumplidas" points="${linea(actual, "cumplidas")}" />
      </svg>
      <span class="ritmo-punto ritmo-punto--esperadas" style="left: ${x(hoy.dia)}%; top: ${y(hoy.esperadas)}%"></span>
      <span class="ritmo-punto ritmo-punto--cumplidas" style="left: ${x(hoy.dia)}%; top: ${y(hoy.cumplidas)}%"></span>
      ${zonas}
      <div class="ritmo-ejes" aria-hidden="true">${ejes}</div>
    </div>
    <div class="ritmo-leyenda">
      <span><i class="ritmo-muestra ritmo-muestra--esperadas"></i>Esperadas <strong>${hoy.esperadas}</strong></span>
      <span><i class="ritmo-muestra ritmo-muestra--cumplidas"></i>Cumplidas <strong>${hoy.cumplidas}</strong></span>
      ${previo ? `<span><i class="ritmo-muestra ritmo-muestra--anterior"></i>Cumplidas de ${escapeHtml(nombreAnterior)}, el mismo día <strong>${previo.cumplidas}</strong></span>` : ""}
    </div>`;
}

function fechaCorta(iso) {
  const [, m, d] = iso.split("-").map(Number);
  return `${d}/${m}`;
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
