import {
  filtrarPorVentana, filtrarPorVentanaSinFrecuencia, rangoSemana, agruparYCalcular, matrizSucursalArea,
  clasificar, tareasBajaFrecuencia, anomaliasDe, agruparAnomalias, rankingAnomaliasConTasa, aplicarFiltros,
  isCumplida,
  tendenciaMensualComparativa, tendenciaMensualComparativaTarea, conteoMensualPorEntidad, conSucursalClave, coincideSucursalClave,
  desglosePorSucursal, periodosDeSucursal, estadoPeriodo, rangoCalendario, serieTendencia,
} from "./metrics.js";
import { magnitudHTML } from "./vistaMagnitud.js";
import { barraHorizontalHTML, rankingBarrasHTML, celdaMatrizHTML, escapeHtml, formatEvidencia, tiraOcurrenciasSVG, miniColumnasHTML, textoCumplimiento, columnasApiladasHTML } from "./charts.js";

const ICONO_CERRAR = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M1 1L11 11M11 1L1 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;

const ETIQUETAS_ESTADO_BAJA = { vencida: "Vencida", en_plazo: "En plazo", cumplida: "Cumplida" };

// Chips de los filtros GLOBALES (empresa y sucursales), que afectan a todas las pestañas. Los
// chips que ya existian son por pestaña (Desglose y Anomalias): estos viven en el header para
// que un filtro global nunca quede activo sin que se vea de un vistazo.
export function chipsGlobalesHTML({ empresa, sucursales }) {
  const chips = [];
  if (empresa && empresa !== "todas") {
    chips.push(`<div class="chip-filtro-activo">Empresa: ${escapeHtml(empresa)} <button data-limpiar-global="empresa" aria-label="Quitar filtro de empresa">${ICONO_CERRAR}</button></div>`);
  }
  // Un chip por sucursal desde que el filtro es multiple: data-valor le dice al handler cual
  // quitar, para que las demas queden puestas.
  for (const sucursal of sucursales ?? []) {
    const seguro = escapeHtml(sucursal);
    chips.push(`<div class="chip-filtro-activo">Sucursal: ${seguro} <button data-limpiar-global="sucursal" data-valor="${seguro}" aria-label="Quitar filtro de sucursal ${seguro}">${ICONO_CERRAR}</button></div>`);
  }
  return chips.join("");
}

const NOMBRES_MES_LARGO = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const ORDINAL_TRIMESTRE = ["1er", "2do", "3er", "4to"];

// Numero de semana ISO, equivalente a date.isocalendar()[1] de Python. El jueves de la semana
// determina a que año ISO pertenece (por definicion de la norma), asi que contar desde el 1 de
// enero de ESE año da el numero correcto sin casos especiales de fin de año.
function numeroSemanaIso(lunes) {
  const jueves = new Date(lunes.getTime());
  jueves.setUTCDate(lunes.getUTCDate() + 3);
  const primeroDeEnero = Date.UTC(jueves.getUTCFullYear(), 0, 1);
  const diasTranscurridos = (jueves.getTime() - primeroDeEnero) / 86400000;
  return Math.floor(diasTranscurridos / 7) + 1;
}

// Texto legible del periodo activo. Sigue la misma nomenclatura que period_label() en
// renovar_tareas.py ("2da Quincena", "3er Trimestre") para que lo que dice el panel coincida
// con el nombre real de la tarea en ClickUp.
export function etiquetaPeriodo(ventana, fecha) {
  const d = new Date(`${fecha}T00:00:00Z`);
  const anio = d.getUTCFullYear();
  const mes = NOMBRES_MES_LARGO[d.getUTCMonth()];
  const dia = d.getUTCDate();

  if (ventana === "dia") return `${dia} de ${mes} ${anio}`;
  if (ventana === "semana") {
    const lunes = new Date(`${rangoSemana(fecha).desde}T00:00:00Z`);
    // Año CALENDARIO del lunes, no el año ISO: es lo que hace period_label() en
    // renovar_tareas.py (`period_start.year`), asi que el lunes 29/12/2025 es "Semana 1 2025"
    // aunque su año ISO sea 2026. Copiarlo tal cual es lo que hace que la etiqueta coincida con
    // el nombre real de la tarea en ClickUp.
    return `Semana ${numeroSemanaIso(lunes)} ${lunes.getUTCFullYear()}`;
  }
  if (ventana === "quincena") return `${dia <= 15 ? "1ra" : "2da"} Quincena de ${mes} ${anio}`;
  if (ventana === "mes") return `${mes.charAt(0).toUpperCase()}${mes.slice(1)} ${anio}`;
  if (ventana === "trimestre") return `${ORDINAL_TRIMESTRE[Math.floor(d.getUTCMonth() / 3)]} Trimestre ${anio}`;
  return `Año ${anio}`;
}

// Nombre mínimo de un período para el eje de un gráfico; el completo va en el tooltip.
const MES_CORTO = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
export function etiquetaCortaPeriodo(ventana, fecha) {
  const [anio, mes, dia] = fecha.split("-").map(Number);
  if (ventana === "dia") return `${dia}/${mes}`;
  if (ventana === "semana") return etiquetaPeriodo(ventana, fecha).replace(/^Semana (\d+) .*$/, "S$1");
  if (ventana === "quincena") return `${dia <= 15 ? 1 : 2}ª ${MES_CORTO[mes - 1]}`;
  if (ventana === "mes") return MES_CORTO[mes - 1];
  if (ventana === "trimestre") return `T${Math.floor((mes - 1) / 3) + 1} ${String(anio).slice(2)}`;
  return String(anio);
}

// De que fecha a que fecha abarca el periodo activo, para que el ancla del encabezado (una fecha
// suelta como 21/08/2026) diga algo: la quincena que la contiene va del 16 al 31.
//
// No calcula calendario: delega en rangoCalendario, que es la misma funcion con la que el panel
// razona sobre periodos. El año va una sola vez al final salvo que el periodo cruce de año.
export function rangoPeriodoTexto(ventana, fecha) {
  if (ventana === "dia") return "";
  const { desde, hasta } = rangoCalendario(ventana, fecha);
  const [aDesde, mDesde, dDesde] = desde.split("-");
  const [aHasta, mHasta, dHasta] = hasta.split("-");
  const inicio = aDesde === aHasta ? `${dDesde}/${mDesde}` : `${dDesde}/${mDesde}/${aDesde}`;
  return `${inicio} – ${dHasta}/${mHasta}/${aHasta}`;
}

function formatFechaVencimiento(due_date) {
  return due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(due_date)) : "—";
}

function fechaMasUrgente(sucursales) {
  const conFecha = sucursales.filter((s) => s.due_date);
  if (conFecha.length === 0) return null;
  return conFecha.reduce((min, s) => (new Date(s.due_date) < new Date(min.due_date) ? s : min)).due_date;
}

function tarjetaBajaFrecuenciaHTML(t, estadoColumna, expandido) {
  // sucursal_clave agrega la empresa si el nombre se repite; el sector, solo si la misma sucursal
  // aparece más de una vez.
  const todas = conSucursalClave(t.sucursales);
  const repetidas = (clave) => todas.filter((s) => s.sucursal_clave === clave).length > 1;
  const relevantes = todas.filter((s) => s.estado === estadoColumna);
  const fecha = fechaMasUrgente(relevantes);
  return `
    <div class="card kanban-tarjeta">
      <div class="kanban-tarjeta-header" data-toggle-expandir-baja data-cod="${t.cod}" role="button" tabindex="0" aria-expanded="${expandido}">
        <span class="celda-expandir">${expandido ? "▼" : "▸"}</span>
        <div>
          <p class="kanban-cod">Tarea ${t.cod}</p>
          <p class="kanban-nombre">${escapeHtml(t.nombre)}</p>
          <p class="kanban-fecha">${formatFechaVencimiento(fecha)}</p>
        </div>
      </div>
      ${expandido ? `
        <div class="kanban-detalle">
          ${relevantes.map((s) => `
            <div class="kanban-sucursal-item badge-${s.estado}">
              <span>${escapeHtml(s.sucursal_clave)}${repetidas(s.sucursal_clave) ? ` (${escapeHtml(s.sector)})` : ""}</span>
              <span>${ETIQUETAS_ESTADO_BAJA[s.estado]}${s.due_date ? ` · ${formatFechaVencimiento(s.due_date)}` : ""}</span>
            </div>`).join("")}
        </div>` : ""}
    </div>`;
}

// Matriz sucursal × área: el mismo heatmap de Evolución, con las áreas de control como columnas.
function matrizAreasHTML(matriz) {
  const celda = (m) => celdaMatrizHTML({
    porcentaje: m.porcentaje, color: clasificar(m.porcentaje),
    tooltip: m.porcentaje === null ? null : textoCumplimiento(m),
  });
  return `<div class="tabla-scroll"><table class="tabla-matriz tabla-areas"><thead><tr>
      <th scope="col" class="celda-entidad">Sucursal</th>
      ${matriz.areas.map((a) => `<th scope="col">${escapeHtml(a)}</th>`).join("")}
      <th scope="col">Total</th>
    </tr></thead><tbody>
      ${matriz.filas.map((f) => `<tr id="${escapeHtml(`resumen-sucursal-${f.sucursal_clave}`)}">
        <th class="celda-entidad" scope="row" role="button" tabindex="0" data-filtro-campo="sucursal_clave" data-filtro-valor="${escapeHtml(f.sucursal_clave)}" data-filtro-tab="desglose">${escapeHtml(f.sucursal_clave)}</th>
        ${f.celdas.map(celda).join("")}${celda(f)}
      </tr>`).join("")}
      <tr class="matriz-pie"><th class="celda-entidad" scope="row">Total</th>${matriz.totales.map(celda).join("")}${celda(matriz.general)}</tr>
    </tbody></table></div>`;
}

export function renderResumen(container, instances, { ventana, anio, mes, fecha, bajaFrecuenciaExpandido = new Set() }) {
  const filtradas = filtrarPorVentana(instances, { ventana, anio, mes, fecha });
  const clasificaciones = { alto: 0, medio: 0, bajo: 0 };
  for (const c of agruparYCalcular(filtradas, "cod")) {
    const clase = clasificar(c.porcentaje);
    if (clase !== "sin_datos") clasificaciones[clase]++;
  }
  const bajaFrecuencia = tareasBajaFrecuencia(instances, ventana);
  const matriz = matrizSucursalArea(filtradas);

  const columnas = [
    { estado: "vencida", titulo: "Vencidas" },
    { estado: "en_plazo", titulo: "En plazo" },
    { estado: "cumplida", titulo: "Cumplidas" },
  ];
  const chipNivel = (nivel, rango) => `<button class="chip badge-${nivel}" data-filtro-campo="clasificacion" data-filtro-valor="${nivel}" data-filtro-tab="desglose"><span class="chip-valor">${clasificaciones[nivel]}</span><span class="chip-etiqueta">Tareas en nivel ${nivel} (${rango})</span></button>`;

  container.innerHTML = `
    <div class="chips">
      ${chipNivel("alto", "80% o más")}${chipNivel("medio", "50 a 79%")}${chipNivel("bajo", "menos de 50%")}
    </div>
    <section class="panel">
    <h2>Cumplimiento por sucursal y área de control</h2>
    <p class="ejec-nota">De peor a mejor. Clic en una sucursal para ver sus tareas en Desglose. Un guion es un área sin tareas esperadas en el período.</p>
    ${matriz.filas.length === 0 ? `<p class="estado-vacio">No hay datos para esta selección.</p>` : matrizAreasHTML(matriz)}
    </section>
    <section class="panel">
    <h2>Tareas de baja frecuencia</h2>
    <p class="ejec-nota">Trimestrales, cuatrimestrales, semestrales y anuales, según su estado de hoy.</p>
    ${bajaFrecuencia.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="kanban">
        ${columnas.map((col) => `
          <div class="kanban-columna">
            <h3 class="badge-${col.estado}">${col.titulo}</h3>
            ${bajaFrecuencia.filter((t) => t.sucursales.some((s) => s.estado === col.estado))
              .map((t) => tarjetaBajaFrecuenciaHTML(t, col.estado, bajaFrecuenciaExpandido.has(t.cod)))
              .join("") || `<p class="estado-vacio">—</p>`}
          </div>`).join("")}
      </div>`}
    </section>
  `;
}

// `clase: "num"` alinea la columna a la derecha (td.num/th.num en styles.css): las cifras de un
// papel de trabajo se comparan en columna, y alineadas a la izquierda no se puede.
function encabezadoOrdenable(campo, texto, orden, clase = "") {
  const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th scope="col"${clase ? ` class="${clase}"` : ""} data-orden="${campo}" role="button" tabindex="0">${texto}${indicador}</th>`;
}

// Dos campos en una columna (el segundo va debajo, en gris): los dos siguen siendo ordenables.
function encabezadoDoble(primero, segundo, orden) {
  const boton = ([campo, texto]) => {
    const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
    return `<span data-orden="${campo}" role="button" tabindex="0">${texto}${indicador}</span>`;
  };
  return `<th scope="col" class="encabezado-doble">${boton(primero)}${boton(segundo)}</th>`;
}

// Comparador generico de las tablas ordenables. Un campo ausente en la fila (pasa al alternar
// entre las dos vistas de Anomalias, que no comparten todos los nombres de campo) colapsa a
// `vacio` en las dos filas: cmp = 0 en todas, y como Array.sort es estable queda el orden por
// defecto en vez de una tabla revuelta.
function ordenarPor(filas, orden, vacio = "") {
  if (!orden) return filas;
  const { campo, dir } = orden;
  return [...filas].sort((a, b) => {
    const va = a[campo] ?? vacio, vb = b[campo] ?? vacio;
    const cmp = va > vb ? 1 : va < vb ? -1 : 0;
    return dir === "asc" ? cmp : -cmp;
  });
}

function aplicarFiltroActivo(rows, filtro, tabEsperado) {
  if (!filtro || filtro.tab !== tabEsperado) return rows;
  if (filtro.campo === "clasificacion") {
    return rows.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }
  return rows.filter((r) => String(r[filtro.campo]) === String(filtro.valor));
}

const NOMBRES_MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

const ETIQUETAS_ESTADO_PERIODO = {
  cumplida_a_tiempo: "Cumplida a tiempo",
  cumplida_tarde: "Cumplida tarde",
  vencida_abierta: "Vencida, sin cerrar",
  en_plazo: "En plazo",
};

function filaPeriodoHTML(p) {
  const atraso = p.diasAtraso === null ? "" : ` (${p.diasAtraso} d de atraso)`;
  return `<div class="periodo-item badge-${p.estado}">${escapeHtml(p.periodo)} — ${ETIQUETAS_ESTADO_PERIODO[p.estado]}${atraso}</div>`;
}

function filaPeriodosHTML(periodos) {
  return `
    <tr class="fila-periodos">
      <td></td>
      <td colspan="7">
        <div class="fila-expandible">
          <div class="fila-expandible-inner">
            <div class="periodos-scroll">
              ${periodos.map(filaPeriodoHTML).join("")}
            </div>
          </div>
        </div>
      </td>
    </tr>`;
}

function filaDetalleSucursalHTML(s, cod, nombre, periodosExpandido, instanciasParaTabla) {
  const atraso = s.atrasoPromedioDias === null ? "" : ` · ${s.atrasoPromedioDias} d de atraso`;
  const sectorEsRedundante = s.sector === `Tarea ${cod}: ${nombre}`;
  const sectorSufijo = sectorEsRedundante ? "" : ` (${escapeHtml(s.sector)})`;
  const clave = `${cod}::${s.empresa}::${s.sucursal}::${s.sector}`;
  const expandida = periodosExpandido.has(clave);
  const filaSucursal = `
    <tr class="fila-detalle-sucursal fila-${clasificar(s.porcentaje)}" data-toggle-expandir-periodo data-cod="${cod}" data-empresa="${escapeHtml(s.empresa)}" data-sucursal="${escapeHtml(s.sucursal)}" data-sector="${escapeHtml(s.sector)}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td colspan="3">↳ ${escapeHtml(s.sucursal_clave)}${sectorSufijo} · ${escapeHtml(s.frecuencia)}${atraso}</td>
      <td class="num">${s.esperadas}</td><td class="num">${s.cumplidas}</td>
      <td class="num">${s.porcentaje === null ? "Sin datos aún" : s.porcentaje + "%"}</td>
      <td></td>
    </tr>`;
  if (!expandida) return filaSucursal;
  const periodos = periodosDeSucursal(instanciasParaTabla, cod, s);
  return filaSucursal + filaPeriodosHTML(periodos);
}

function filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido, serieDe) {
  const serie = serieDe(c.cod);
  const expandida = desgloseExpandido.has(c.cod);
  const filaPrincipal = `
    <tr class="fila-${clasificar(c.porcentaje)} fila-codigo" data-toggle-expandir data-cod="${c.cod}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td>${c.cod}</td><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.area)}</td>
      <td class="num">${c.esperadas}</td><td class="num">${c.cumplidas}</td>
      <td class="num">${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
      <td class="celda-tendencia">${miniColumnasHTML({ serie, claseActual: `badge-${clasificar(serie.at(-1).porcentaje)}`, etiquetaPunto: (p) => etiquetaPeriodo(p.ventana, p.ancla) })}</td>
    </tr>`;
  if (!expandida) return filaPrincipal;
  const sucursales = conSucursalClave(desglosePorSucursal(instanciasParaTabla, c.cod));
  return filaPrincipal + sucursales.map((s) => filaDetalleSucursalHTML(s, c.cod, c.nombre, periodosExpandido, instanciasParaTabla)).join("");
}

export function renderDesglose(container, instances, { ventana, anio, mes, fecha, agruparPor, filtro, orden, busqueda, desgloseExpandido = new Set(), periodosExpandido = new Set() }) {
  // sucursal_clave en cada fila: la agrupación "Sucursal" y el filtro que llega desde el gráfico
  // de Resumen separan las sucursales homónimas de empresas distintas (ver conSucursalClave).
  const filtradas = conSucursalClave(filtrarPorVentana(instances, { ventana, anio, mes, fecha }));
  const campoGrupo = agruparPor === "sucursal" ? "sucursal_clave" : agruparPor;

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";

  const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
  const filtroEsEstadoPeriodo = filtro && filtro.tab === "desglose" && filtro.campo === "estadoPeriodo";
  const hayFiltro = filtro && filtro.tab === "desglose" && !filtroEsClasificacion;
  const pasaFiltro = (i) => {
    if (filtroEsEstadoPeriodo) return estadoPeriodo(i) === filtro.valor;
    if (filtro.campo === "sucursal_clave") return coincideSucursalClave(i, String(filtro.valor));
    const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
    return String(valor) === String(filtro.valor);
  };
  const instanciasParaTabla = hayFiltro ? filtradas.filter(pasaFiltro) : filtradas;
  const filtroValorLabel = filtroEsEstadoPeriodo ? ETIQUETAS_ESTADO_PERIODO[filtro.valor] : filtro?.valor;

  // Si el filtro activo agrupa por el mismo campo que "agruparPor", se mantienen todos los
  // grupos (para poder comparar contra el resto) y solo se resalta el activo via `activa`.
  // Para cualquier otro campo, el filtro sí debe acotar los datos del grafico agrupado.
  // Un filtro viejo por "sucursal" (link compartido antes de sucursal_clave) sobre la agrupación
  // "Sucursal" tampoco debe colapsar el gráfico: es el mismo eje que se está mirando.
  const filtroSobreElEje = filtro && (filtro.campo === campoGrupo || (agruparPor === "sucursal" && filtro.campo === "sucursal"));
  const instanciasParaGraficoBase = (filtro && filtro.tab === "desglose" && !filtroSobreElEje)
    ? instanciasParaTabla
    : filtradas;
  const instanciasParaGrafico = agruparPor === "responsable"
    ? instanciasParaGraficoBase.map((i) => ({ ...i, responsable: i.responsable || "Sin responsable" }))
    : instanciasParaGraficoBase;
  const grupos = agruparYCalcular(instanciasParaGrafico, campoGrupo)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  let porCodigo = agruparYCalcular(instanciasParaTabla, "cod")
    .map((c) => ({ ...c, nombre: nombreDe(c.cod), area: areaDe(c.cod) }));

  if (filtroEsClasificacion) {
    porCodigo = porCodigo.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }

  if (busqueda) {
    const q = busqueda.toLowerCase();
    porCodigo = porCodigo.filter((c) => String(c.cod).includes(q) || c.nombre.toLowerCase().includes(q));
  }
  if (orden) {
    const { campo, dir } = orden;
    porCodigo = [...porCodigo].sort((a, b) => {
      const va = a[campo] ?? -1, vb = b[campo] ?? -1;
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  // Un serieDePeriodos por codigo. Medido contra el snapshot real (5.231 instancias, 78 codigos):
  // 26 ms en total, porque cada filter angosta el conjunto antes de calcular. No hace falta
  // ninguna version batcheada.
  //
  // Se calcula sobre `instances` (sin recortar por periodo) y NO sobre `filtradas`: la serie son
  // los ULTIMOS 12 periodos, que por definicion caen fuera de la ventana en pantalla.
  //
  // Con el mismo filtro que la fila, para que la última columna sea su %. Salvo el de estado: una
  // serie de solo vencidas o solo cumplidas daría siempre 0% o 100%.
  const instanciasParaSerie = hayFiltro && !filtroEsEstadoPeriodo
    ? conSucursalClave(instances).filter(pasaFiltro)
    : instances;
  const serieDe = (cod) => serieTendencia(instanciasParaSerie.filter((i) => i.cod === cod), { ventana, fecha });

  container.innerHTML = `
    <div class="barra-vista">
    <div class="toggle" id="toggle-agrupar" role="group" aria-label="Agrupar por">
      <button type="button" class="toggle-btn${agruparPor === "area" ? " toggle-activo" : ""}" data-agrupar-por="area">Área de Control</button>
      <button type="button" class="toggle-btn${agruparPor === "frecuencia" ? " toggle-activo" : ""}" data-agrupar-por="frecuencia">Frecuencia</button>
      <button type="button" class="toggle-btn${agruparPor === "sucursal" ? " toggle-activo" : ""}" data-agrupar-por="sucursal">Sucursal</button>
      <button type="button" class="toggle-btn${agruparPor === "responsable" ? " toggle-activo" : ""}" data-agrupar-por="responsable">Responsable</button>
      <button type="button" class="toggle-btn${agruparPor === "tipo" ? " toggle-activo" : ""}" data-agrupar-por="tipo">Tipo de Tarea</button>
    </div>
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtroValorLabel)} <button data-limpiar-filtro aria-label="Quitar filtro">${ICONO_CERRAR}</button></div>` : ""}
    </div>
    <section class="panel">
    <h2>Cumplimiento por grupo</h2>
    <p class="ejec-nota">Clic en una barra para filtrar la tabla de abajo.</p>
    <div class="grafico-barras">
      ${grupos.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` :
        grupos.map((g, idx) => barraHorizontalHTML({
          id: `grupo-${g[campoGrupo]}`,
          label: g[campoGrupo],
          porcentaje: g.porcentaje,
          color: clasificar(g.porcentaje),
          filtroCampo: campoGrupo,
          filtroValor: g[campoGrupo],
          activa: filtro && filtro.tab === "desglose" && filtro.campo === campoGrupo && String(filtro.valor) === String(g[campoGrupo]),
          tooltip: g.porcentaje === null ? "Sin datos aún" : textoCumplimiento(g),
          indice: idx,
          conObjetivo: true,
        })).join("")}
    </div>
    </section>
    <section class="panel">
    <div class="panel-encabezado">
      <h2>Por código de tarea</h2>
      <input type="search" id="desglose-buscador" placeholder="Buscar por código o nombre" value="${escapeHtml(busqueda ?? "")}" />
    </div>
    ${porCodigo.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        <th></th>
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("area", "Área", orden)}
        ${encabezadoOrdenable("esperadas", "Esperadas", orden, "num")}
        ${encabezadoOrdenable("cumplidas", "Cumplidas", orden, "num")}
        ${encabezadoOrdenable("porcentaje", "%", orden, "num")}
        <th scope="col">Tendencia</th>
      </tr></thead><tbody>
        ${porCodigo.map((c) => filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido, serieDe)).join("")}
      </tbody></table></div>`}
    </section>
  `;
}

const ETIQUETA_CAMPO_ANOMALIA = {
  sucursal: "Sucursal",
  // El ranking "Por Sucursal" filtra por sucursal_clave (separa las homonimas de distintas
  // empresas); sin esta entrada el chip mostraba el nombre interno del campo.
  sucursal_clave: "Sucursal",
  area: "Área de Control",
  sector_lista: "Sector",
  criterio: "Criterio",
  // Solo lo emite la vista Magnitud (grafico de Gs por tarea).
  cod: "Tarea",
};

// Cantidad vs. tasa: el conteo crudo premia a la sucursal que mas tareas ejecuta. El toggle NO
// cambia el conjunto de datos, solo como se mide cada barra (largo, texto y orden).
function toggleRankingModoHTML(modo) {
  const btn = (valor, texto) =>
    `<button type="button" class="toggle-btn${modo === valor ? " toggle-activo" : ""}" data-anomalias-ranking="${valor}">${texto}</button>`;
  return `<div class="toggle" id="toggle-anomalias-ranking" role="group" aria-label="Medida de los rankings">
    ${btn("cantidad", "Cantidad")}${btn("tasa", "% de ejecuciones")}
  </div>`;
}

function toggleAnomaliasModoHTML(modo) {
  const btn = (valor, texto) =>
    `<button type="button" class="toggle-btn${modo === valor ? " toggle-activo" : ""}" data-anomalias-modo="${valor}">${texto}</button>`;
  return `<div class="toggle" id="toggle-anomalias-modo" role="group" aria-label="Vista de anomalías">
    ${btn("agrupadas", "Agrupadas")}${btn("detalle", "Detalle")}${btn("magnitud", "Magnitud")}
  </div>`;
}

// Una fila por issue. La racha es lo que convierte la fila en accionable: "5 ejecuciones
// seguidas con anomalia" es un control roto, no un incidente.
function filaIssueHTML(iss) {
  const racha = iss.racha >= 2
    ? `<span class="badge-bajo issue-racha">${iss.racha} seguidas</span>`
    : "";
  return `<tr>
    <td data-etiqueta="Sucursal">${escapeHtml(iss.sucursal)}<span class="celda-segunda">${escapeHtml(iss.empresa)}</span></td>
    <td class="celda-nombre tarjeta-titulo">Tarea ${iss.cod}: ${escapeHtml(iss.nombre)}</td>
    <td class="tarjeta-primero">${escapeHtml(iss.criterio)}</td>
    <td class="celda-tira" data-etiqueta="Últimas ejecuciones">${tiraOcurrenciasSVG({ tira: iss.tira })}</td>
    <td class="num" data-etiqueta="Ocurrencias"><strong>${iss.ocurrencias}</strong> ${racha}</td>
    <td class="num" data-etiqueta="Tasa" title="${iss.ejecucionesConAnomalia} de ${iss.ejecuciones} ejecuciones de la Tarea ${iss.cod} en ${escapeHtml(iss.sucursal)}">${iss.tasa == null ? "—" : `${iss.tasa}%`}</td>
    <td class="celda-fechas" data-etiqueta="Última (primera)">${formatFechaVencimiento(iss.ultima)}<span class="celda-segunda">${formatFechaVencimiento(iss.primera)}</span></td>
    <td class="num" data-etiqueta="Últ. evidencia">${formatEvidencia(iss.ultimaEvidencia)}</td>
    <td data-etiqueta="Responsable">${escapeHtml(iss.responsable)}</td>
    <td class="comentario-celda" data-toggle-comentario role="button" tabindex="0">${escapeHtml(iss.ultimoComentario)}</td>
  </tr>`;
}

// `tabla` (unidades_evidencia del snapshot) y `referencia` (el snapshot entero, para las medianas de
// los valores atipicos) solo los usa la vista Magnitud.
export function renderAnomalias(container, instances, { ventana, anio, mes, fecha, filtros, orden, busqueda, modo = "agrupadas", rankingModo = "cantidad", tabla = null, referencia = instances }) {
  // Filtro solo por fecha (no por frecuencia): a diferencia del % de cumplimiento,
  // las anomalías de tareas S/necesidad también deben verse acá — de lo contrario
  // quedan invisibles en todo el panel.
  const filtradas = filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha });
  // sucursal_clave: el ranking "Por Sucursal" y su chip separan las homónimas de empresas
  // distintas. Se decide contra `filtradas` y se aplica a las tres colecciones que se filtran por
  // chip (anomalías, ejecutadas e issues), para que el mismo valor filtre las tres igual.
  const anomaliasBase = conSucursalClave(anomaliasDe(filtradas), filtradas);
  // Denominador de la tasa: solo lo EJECUTADO. Una tarea que nadie hizo no tiene anomalia ni
  // ausencia de anomalia -- meterla al denominador mezclaria incumplimiento (que el panel ya
  // mide aparte) con deteccion.
  const ejecutadas = conSucursalClave(filtradas.filter(isCumplida), filtradas);

  const seccionRanking = (titulo, ranking, opts) => `
    <div>
      <h3>${titulo}</h3>
      ${rankingBarrasHTML(ranking, opts) || `<p class="estado-vacio">No hay anomalías para esta selección.</p>`}
    </div>`;

  // Los chips cruzados tienen que recortar tambien el denominador, o la tasa de un grafico
  // filtrado quedaria sobre todas las ejecuciones. "criterio" no es un campo de la instancia:
  // filtrar por el es quedarse con las ejecuciones cuyo checklist lo incluye.
  const ejecutadasSegun = (filtrosAplicables) => filtrosAplicables.reduce((acc, f) => acc.filter((i) =>
    f.campo === "criterio"
      ? (i.criterios || []).some((c) => c.criterio === f.valor)
      : String(i[f.campo]) === String(f.valor)), ejecutadas);

  const graficoCruzado = (campo, titulo, idPrefijo) => {
    const otrosFiltros = filtrosReales.filter((f) => f.campo !== campo);
    const subset = aplicarFiltros(anomaliasBase, otrosFiltros);
    const ranking = rankingAnomaliasConTasa(subset, ejecutadasSegun(otrosFiltros), campo, { orden: rankingModo });
    const activo = filtrosReales.find((f) => f.campo === campo)?.valor ?? null;
    return seccionRanking(titulo, ranking, { campo, filtroCampo: campo, idPrefijo, valorActivo: activo, modo: rankingModo });
  };

  // "periodoActual" es un pseudo-filtro que solo sirve para navegar hasta aca desde la vista
  // Ejecutiva: el recorte por periodo ya lo hizo filtrarPorVentanaSinFrecuencia arriba, asi que
  // no debe llegar a aplicarFiltros (ningun campo de la instancia se llama asi -> cero filas).
  const filtrosReales = filtros.filter((f) => f.campo !== "periodoActual");
  const chipsHTML = filtrosReales.length > 0 ? `<div class="chips-filtro-activos">${filtrosReales.map((f) => `
      <div class="chip-filtro-activo">${escapeHtml(ETIQUETA_CAMPO_ANOMALIA[f.campo] ?? f.campo)}: ${escapeHtml(f.valor)} <button data-limpiar-filtro data-campo="${escapeHtml(f.campo)}" aria-label="Quitar filtro">${ICONO_CERRAR}</button></div>`).join("")}</div>` : "";

  // Magnitud: otra pregunta (cuanto, no cuantas), con sus propios graficos. Comparte con las otras
  // dos vistas el periodo, los chips y el toggle de medida, asi que cambiar de vista no pierde nada.
  if (modo === "magnitud") {
    container.innerHTML = `
      <div class="barra-vista">${toggleAnomaliasModoHTML(modo)}</div>
      ${chipsHTML}
      ${magnitudHTML(instances, { ventana, anio, mes, fecha, filtros: filtrosReales, tabla, referencia })}`;
    return;
  }

  let anomalias = aplicarFiltros(anomaliasBase, filtrosReales);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    anomalias = anomalias.filter((a) =>
      String(a.cod).includes(q) || a.nombre.toLowerCase().includes(q) || a.criterio.toLowerCase().includes(q));
  }
  anomalias = ordenarPor(anomalias, orden);

  // Los issues se derivan de las instancias ya recortadas por periodo, y despues se filtran por
  // los mismos chips: asi el toggle cambia la AGRUPACION, no el conjunto de datos.
  const issuesTodos = conSucursalClave(agruparAnomalias(filtradas), filtradas);
  let issues = filtrosReales.reduce(
    (acc, f) => acc.filter((i) => String(i[f.campo]) === String(f.valor)), issuesTodos);
  if (busqueda) {
    const q = busqueda.toLowerCase();
    issues = issues.filter((i) =>
      String(i.cod).includes(q) || i.nombre.toLowerCase().includes(q) || i.criterio.toLowerCase().includes(q));
  }
  // Sin orden explicito manda el de agruparAnomalias (ocurrencias desc, despues la mas reciente):
  // el problema mas repetido primero es el default util de esta tabla.
  issues = ordenarPor(issues, orden);

  container.innerHTML = `
    <div class="barra-vista">${toggleAnomaliasModoHTML(modo)}${toggleRankingModoHTML(rankingModo)}</div>
    ${chipsHTML}
    <div class="rankings-encabezado">
      <p class="ejec-nota">${rankingModo === "tasa"
        ? "Porcentaje de las ejecuciones de cada grupo que tuvo la anomalía, de mayor a menor. Pasá el mouse por una barra para ver sobre cuántas ejecuciones está calculada: un 100% puede ser 1 de 1."
        : "Cantidad de anomalías detectadas. Pasá a «% de ejecuciones» para comparar grupos de distinto volumen."}</p>
    </div>
    <div class="rankings">
      ${graficoCruzado("sucursal_clave", "Por Sucursal", "rk-sucursal")}
      ${graficoCruzado("area", "Por Área de Control", "rk-area")}
      ${graficoCruzado("sector_lista", "Por Sector", "rk-sector")}
      ${graficoCruzado("criterio", "Por Criterio", "rk-criterio")}
    </div>
    <section class="panel">
    <div class="panel-encabezado">
      <h2>${modo === "agrupadas" ? "Problemas recurrentes" : "Detalle"}</h2>
      <input type="search" id="anomalias-buscador" placeholder="Buscar por código, nombre o criterio" value="${escapeHtml(busqueda ?? "")}" />
    </div>
    ${modo === "agrupadas"
      ? (issues.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
        <div class="tabla-scroll"><table class="tabla-tarjetas"><thead><tr>
          ${encabezadoDoble(["sucursal", "Sucursal"], ["empresa", "Empresa"], orden)}
          ${encabezadoOrdenable("cod", "Tarea", orden)}
          ${encabezadoOrdenable("criterio", "Criterio", orden)}
          <th scope="col">Últimas ejecuciones</th>
          ${encabezadoOrdenable("ocurrencias", "Ocurrencias", orden, "num")}
          ${encabezadoOrdenable("tasa", "Tasa", orden, "num")}
          ${encabezadoDoble(["ultima", "Última"], ["primera", "Primera"], orden)}
          ${encabezadoOrdenable("ultimaEvidencia", "Últ. evidencia", orden, "num")}
          ${encabezadoOrdenable("responsable", "Responsable", orden)}
          <th scope="col">Comentario</th>
        </tr></thead><tbody>${issues.map(filaIssueHTML).join("")}</tbody></table></div>`)
      : (anomalias.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
      <div class="tabla-scroll"><table class="tabla-tarjetas"><thead><tr>
        ${encabezadoOrdenable("empresa", "Empresa", orden)}
        ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
        ${encabezadoOrdenable("sector_lista", "Sector", orden)}
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("responsable", "Responsable", orden)}
        ${encabezadoOrdenable("periodo", "Período", orden)}
        ${encabezadoOrdenable("criterio", "Criterio", orden)}
        ${encabezadoOrdenable("evidencia", "Evidencia", orden, "num")}
        <th>Comentario</th>
      </tr></thead><tbody>
        ${anomalias.map((a) => `
          <tr>
            <td data-etiqueta="Empresa">${escapeHtml(a.empresa)}</td><td data-etiqueta="Sucursal">${escapeHtml(a.sucursal)}</td><td data-etiqueta="Sector">${escapeHtml(a.sector_lista ?? "")}</td><td data-etiqueta="Código">${a.cod}</td><td class="tarjeta-titulo">${escapeHtml(a.nombre)}</td>
            <td data-etiqueta="Responsable">${escapeHtml(a.responsable ?? "")}</td>
            <td data-etiqueta="Período">${escapeHtml(a.periodo)}</td><td class="tarjeta-primero">${escapeHtml(a.criterio)}</td><td class="num" data-etiqueta="Evidencia">${formatEvidencia(a.evidencia)}</td>
            <td class="comentario-celda" data-toggle-comentario role="button" tabindex="0">${escapeHtml(a.comentario ?? "")}</td>
          </tr>`).join("")}
      </tbody></table></div>`)}
    </section>
  `;
}

const NIVELES_EVOLUCION = ["empresa", "sucursal", "sector", "tarea"];
const ETIQUETA_NIVEL = { empresa: "Empresa", sucursal: "Sucursal", sector: "Sector", tarea: "Tarea" };
// Campo de instancia que agrupa cada nivel -- "tarea" no tiene entrada acá porque no es un solo
// campo de texto (se identifica por cod, se muestra como "Tarea N: nombre", ver filaHTML abajo).
const CAMPO_POR_MODO = { empresa: "empresa", sucursal: "sucursal", sector: "sector_lista" };

function filaMatrizHTML(fila, { nombreVisible, drillValor, drillNivel }) {
  const encabezado = drillValor != null
    ? `<th class="celda-entidad" scope="row" data-evolucion-drill data-evolucion-drill-nivel="${drillNivel}" data-valor="${escapeHtml(String(drillValor))}" role="button" tabindex="0">${escapeHtml(nombreVisible)}</th>`
    : `<th class="celda-entidad" scope="row">${escapeHtml(nombreVisible)}</th>`;
  const celdasMes = fila.meses.map((m) => celdaMatrizHTML({
    porcentaje: m.porcentaje,
    color: clasificar(m.porcentaje),
    tooltip: m.porcentaje === null ? null : textoCumplimiento(m),
  })).join("");
  const celdaPromedio = celdaMatrizHTML({
    porcentaje: fila.porcentaje,
    color: clasificar(fila.porcentaje),
    tooltip: fila.porcentaje === null ? null : textoCumplimiento(fila),
  });
  return `<tr>${encabezado}${celdasMes}${celdaPromedio}</tr>`;
}

function toggleEvolucionModoHTML(modo) {
  return `
    <div class="toggle" id="toggle-evolucion-modo" role="group" aria-label="Comparar por">
      ${NIVELES_EVOLUCION.map((n) => `<button type="button" class="toggle-btn${modo === n ? " toggle-activo" : ""}" data-evolucion-modo="${n}">Por ${ETIQUETA_NIVEL[n]}</button>`).join("")}
    </div>`;
}

// Tarjeta "Cantidad de instancias por mes" de Evolución: mismo nivel, mismo drill y mismo buscador
// que el heatmap de arriba, pero cuenta VOLUMEN, no cumplimiento.
//
// Usa filtrarPorVentanaSinFrecuencia, no filtrarPorVentana, a proposito: la pregunta es
// "cuántas tareas hubo", y una S/necesidad es una tarea aunque nunca entre al % (mismo criterio
// que Anomalías y Calidad). Por eso el total de un mes puede ser mayor que las "esperadas" del
// tooltip del heatmap -- lo dice el subtítulo.
function volumenMensualHTML(base, { modo, anio, busqueda, ocultas }) {
  const delAnio = filtrarPorVentanaSinFrecuencia(base, { ventana: "anio", anio });
  const nombreDe = modo === "tarea" ? (i) => `Tarea ${i.cod}: ${i.nombre}` : (i) => String(i[CAMPO_POR_MODO[modo]]);
  const claveDe = modo === "tarea" ? (i) => i.cod : (i) => i[CAMPO_POR_MODO[modo]];
  const q = (busqueda ?? "").toLowerCase();
  const visibles = q ? delAnio.filter((i) => nombreDe(i).toLowerCase().includes(q)) : delAnio;
  const drillNivel = modo === "tarea" ? null : modo;
  const instancias = conteoMensualPorEntidad(visibles, { claveDe, nombreDe });
  // "Tarea" = un control distinto: empresa + sucursal + sector + cod. La Tarea 55 en 27
  // sucursales son 27 tareas (27 controles que alguien ejecuta); una Diaria de una sucursal es 1
  // en el mes, no ~25. Mismas series y en el mismo orden que el gráfico de instancias (`orden`),
  // así cada entidad tiene el mismo color en los dos; la leyenda de uno apaga la serie en ambos.
  const tareas = conteoMensualPorEntidad(visibles, {
    claveDe, nombreDe,
    unidadDe: (i) => JSON.stringify([i.empresa, i.sucursal, i.sector_lista, i.cod]),
    orden: instancias.series.map((s) => s.clave),
  });
  const pie = `por mes de vencimiento y por ${ETIQUETA_NIVEL[modo].toLowerCase()} · incluye S/necesidad, que no entra al % · ${drillNivel ? "clic en un tramo para ver el detalle · " : ""}clic en la leyenda para ocultar o mostrar (en los dos gráficos)`;
  return `
    <section class="card evolucion-volumen">
      <h3>Cantidad de instancias por mes</h3>
      <p class="evolucion-alcance">Cada período generado en ClickUp cuenta una vez (una Diaria suma ~25 por mes) · ${pie}</p>
      ${columnasApiladasHTML({ ...instancias, ocultas, drillNivel })}
    </section>
    <section class="card evolucion-volumen evolucion-volumen--tareas">
      <h3>Cantidad de tareas por mes</h3>
      <p class="evolucion-alcance">Cada control distinto (empresa + sucursal + sector + código) cuenta una vez en el mes, sin importar cuántas instancias generó: una Diaria suma 1, no ~25 · el total de la leyenda son las tareas distintas del año · ${pie}</p>
      ${columnasApiladasHTML({ ...tareas, ocultas, drillNivel, unidad: "tareas", unidadSingular: "tarea" })}
    </section>`;
}

export function renderEvolucion(container, instances, { empresa, sucursal, sector, anio, modo, busqueda, seriesOcultas = new Set() }) {
  if (modo === "sucursal" && empresa === "todas") {
    container.innerHTML = `
      <div class="barra-vista">${toggleEvolucionModoHTML(modo)}</div>
      <p class="estado-vacio">Elegí una empresa en el filtro para comparar sus sucursales.</p>
    `;
    return;
  }
  if (modo === "sector" && (empresa === "todas" || !sucursal)) {
    container.innerHTML = `
      <div class="barra-vista">${toggleEvolucionModoHTML(modo)}</div>
      <p class="estado-vacio">Elegí una empresa en el filtro y hacé clic en una sucursal (vista Por Sucursal) para comparar sus sectores.</p>
    `;
    return;
  }
  if (modo === "tarea" && (empresa === "todas" || !sucursal || !sector)) {
    container.innerHTML = `
      <div class="barra-vista">${toggleEvolucionModoHTML(modo)}</div>
      <p class="estado-vacio">Hacé clic en un sector (vista Por Sector) para comparar sus tareas.</p>
    `;
    return;
  }

  let base = instances;
  if (modo !== "empresa") base = base.filter((i) => i.empresa === empresa);
  if (modo === "sector" || modo === "tarea") base = base.filter((i) => i.sucursal === sucursal);
  if (modo === "tarea") base = base.filter((i) => i.sector_lista === sector);
  // La matriz de Evolucion es SIEMPRE anual (una columna por mes del anio), asi que no depende
  // de la ventana activa del panel -- por eso pasa ventana "anio" fijo y sin fecha ancla.
  const filtradas = filtrarPorVentana(base, { ventana: "anio", anio });

  let filas = modo === "tarea" ? tendenciaMensualComparativaTarea(filtradas) : tendenciaMensualComparativa(filtradas, CAMPO_POR_MODO[modo]);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    filas = modo === "tarea"
      ? filas.filter((f) => `tarea ${f.cod}: ${f.nombre}`.toLowerCase().includes(q))
      : filas.filter((f) => String(f[CAMPO_POR_MODO[modo]]).toLowerCase().includes(q));
  }

  const ALCANCE_POR_MODO = {
    empresa: "todas las empresas (no aplica el filtro de empresa/sucursal)",
    sucursal: `sucursales de ${escapeHtml(empresa)} (no aplica el filtro de sucursal)`,
    sector: `sectores de ${escapeHtml(sucursal)} · ${escapeHtml(empresa)}`,
    tarea: `tareas de ${escapeHtml(sector)} · ${escapeHtml(sucursal)} · ${escapeHtml(empresa)}`,
  };

  const mensajeVacio = busqueda
    ? `Ningún resultado para "${escapeHtml(busqueda)}".`
    : "No hay tareas para esta selección.";

  const puedeDrill = modo !== "tarea";
  const filaHTML = (f) => filaMatrizHTML(f, {
    nombreVisible: modo === "tarea" ? `Tarea ${f.cod}: ${f.nombre}` : String(f[CAMPO_POR_MODO[modo]]),
    drillValor: puedeDrill ? f[CAMPO_POR_MODO[modo]] : null,
    drillNivel: modo,
  });

  container.innerHTML = `
    <div class="barra-vista">
    ${toggleEvolucionModoHTML(modo)}
    <div class="leyenda-clasificacion">
      <span class="leyenda-item"><span class="punto-estado punto-alto"></span>Alto (≥80%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-medio"></span>Medio (50–79%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-bajo"></span>Bajo (&lt;50%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-sin_datos"></span>Sin datos</span>
    </div>
    </div>
    <section class="panel">
    <div class="panel-encabezado">
      <div><h2>Cumplimiento mes a mes</h2>
      <p class="evolucion-alcance">Año ${anio} · ${ALCANCE_POR_MODO[modo]}</p></div>
      <input type="search" id="evolucion-buscador" placeholder="Buscar por ${ETIQUETA_NIVEL[modo].toLowerCase()}" value="${escapeHtml(busqueda ?? "")}" />
    </div>
    ${filas.length === 0 ? `<p class="estado-vacio">${mensajeVacio}</p>` : `
      <div class="tabla-scroll"><table class="tabla-matriz"><thead><tr>
        <th class="celda-entidad" scope="col">${ETIQUETA_NIVEL[modo]}</th>
        ${NOMBRES_MES.map((m) => `<th scope="col">${m}</th>`).join("")}
        <th scope="col">Año</th>
      </tr></thead><tbody>
        ${filas.map(filaHTML).join("")}
      </tbody></table></div>`}
    </section>
    ${filas.length === 0 ? "" : volumenMensualHTML(base, { modo, anio, busqueda, ocultas: seriesOcultas })}
  `;
}
