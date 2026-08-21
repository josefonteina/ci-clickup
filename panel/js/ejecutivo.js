// panel/js/ejecutivo.js
// Pestaña Ejecutivo: el estado del periodo en cinco bloques, pensada para responder "como
// venimos" de un vistazo. Vive aparte de render.js, que ya concentra los otros cinco renders.
//
// Igual que el resto de los renders del panel, esta funcion SOLO escribe container.innerHTML
// (nunca toca document) -- por eso se puede testear con `const container = {}` sin jsdom.
import {
  filtrarPorVentana, filtrarPorVentanaSinFrecuencia, compararConPeriodoAnterior, serieDePeriodos,
  requiereAtencion, rankingEmpresasConDelta, rankingSucursalesConDelta, resumenEstados, anomaliasDe, tareasBajaFrecuencia,
  clasificar,
} from "./metrics.js";
import {
  donutSVG, sparklineSVG, indicadorDeltaHTML, barraApiladaHTML, barraHorizontalHTML, escapeHtml,
} from "./charts.js";

// Sin empresa perforada, "por sucursal" son las 51 sucursales del Excel real (27 de NEOMARKET SA
// sola): se muestran solo las peores, que es lo que una vista ejecutiva necesita responder.
const TOPE_SUCURSALES_SIN_EMPRESA = 10;

// Una fila del ranking: barra + indicador de delta. Las de empresa perforan al nivel sucursal
// (data-ejecutivo-drill); las de sucursal setean el filtro global de la pestaña Desglose, que es
// donde se ve el detalle por tarea de esa sucursal.
//
// El slot del delta se emite SIEMPRE, incluso vacio: es una columna de ancho fijo de la grilla de
// .ejec-fila-empresa, y sin el la barra de una fila sin delta se estira hasta el borde y se lee
// como mejor rendimiento que una fila con mayor porcentaje que si tiene delta (bug real: TIENDA
// 87% dibujaba una barra mas larga que VE 90%).
function filaRankingHTML({ id, label, fila, drillEmpresa, indice }) {
  const atributoDrill = drillEmpresa ? ` data-ejecutivo-drill="${escapeHtml(drillEmpresa)}"` : "";
  return `<div class="ejec-fila-empresa"${atributoDrill}>
    ${barraHorizontalHTML({
      id,
      label,
      porcentaje: fila.porcentaje,
      color: clasificar(fila.porcentaje),
      ...(drillEmpresa ? {} : { filtroCampo: "sucursal", filtroValor: fila.sucursal, filtroTab: "desglose" }),
      tooltip: fila.porcentaje === null ? "Sin datos aún" : `${fila.cumplidas} de ${fila.esperadas} instancias cumplidas`,
      indice,
    })}
    <div class="ejec-fila-delta">${indicadorDeltaHTML({ deltaPuntos: fila.deltaPuntos })}</div>
  </div>`;
}

function seccionRankingHTML({ modo, empresa, ranking, rankingSucursales }) {
  const porSucursal = modo === "sucursal";
  const filas = porSucursal ? rankingSucursales : ranking;
  const titulo = porSucursal
    ? `Cumplimiento por sucursal${empresa ? ` — ${escapeHtml(empresa)}` : ""}`
    : "Cumplimiento por empresa";
  const nota = porSucursal
    ? (empresa
      ? "Todas las sucursales de esta empresa, de mejor a peor."
      : `Las ${TOPE_SUCURSALES_SIN_EMPRESA} sucursales con menor cumplimiento de todas las empresas, de mejor a peor. Clickeá una empresa para ver todas las suyas.`)
    : "Compara todas las empresas entre sí: no aplica el filtro de empresa ni de sucursal.";

  return `
    <div class="ejec-ranking-encabezado">
      <h2>${titulo}</h2>
      <div class="toggle" role="group" aria-label="Nivel del ranking">
        <button type="button" class="toggle-btn${porSucursal ? "" : " toggle-activo"}" data-ejecutivo-modo="empresa">Por empresa</button>
        <button type="button" class="toggle-btn${porSucursal ? " toggle-activo" : ""}" data-ejecutivo-modo="sucursal">Por sucursal</button>
      </div>
    </div>
    <p class="ejec-nota">${nota}</p>
    <div class="grafico-barras">
      ${filas.length === 0 ? `<p class="estado-vacio">Sin datos aún</p>` : filas.map((f, idx) => filaRankingHTML({
        id: porSucursal ? `ejec-sucursal-${f.empresa}-${f.sucursal}` : `ejec-empresa-${f.empresa}`,
        // La empresa va en la etiqueta cuando se mezclan varias: "MATRIZ" la comparten 14
        // empresas en el Excel real, asi que sin eso dos filas se leerian como la misma sucursal.
        label: porSucursal ? (empresa ? f.sucursal : `${f.empresa} · ${f.sucursal}`) : f.empresa,
        fila: f,
        drillEmpresa: porSucursal ? null : f.empresa,
        indice: idx,
      })).join("")}
    </div>`;
}

const ETIQUETAS_ESTADO = {
  cumplida_a_tiempo: "Cumplidas a tiempo",
  cumplida_tarde: "Cumplidas con atraso",
  en_plazo: "En plazo",
  vencida_abierta: "Vencidas sin cerrar",
};

function tileHTML({ valor, etiqueta, detalle, clase, filtroCampo, filtroValor, filtroTab }) {
  const clickable = filtroCampo
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapeHtml(filtroValor)}" data-filtro-tab="${filtroTab}"`
    : "";
  return `<div class="card tile tile-${clase}${filtroCampo ? " tile-clickeable" : ""}"${clickable}>
    <span class="tile-valor">${valor}</span>
    <span class="tile-etiqueta">${escapeHtml(etiqueta)}</span>
    ${detalle ? `<span class="tile-detalle">${escapeHtml(detalle)}</span>` : ""}
  </div>`;
}

function filaAtencionHTML(f) {
  const situacion = f.maxDiasAtraso === null
    ? `${f.porcentaje}% de cumplimiento`
    : `${f.vencidasAbiertas} vencida${f.vencidasAbiertas === 1 ? "" : "s"} · ${f.maxDiasAtraso} d de atraso`;
  return `<tr class="fila-atencion" role="button" tabindex="0" data-filtro-campo="cod" data-filtro-valor="${f.cod}" data-filtro-tab="desglose">
    <td>${escapeHtml(f.empresa)}</td>
    <td>${escapeHtml(f.sucursal)}</td>
    <td>Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td class="${f.maxDiasAtraso === null ? "badge-medio" : "badge-bajo"}">${escapeHtml(situacion)}</td>
  </tr>`;
}

export function renderEjecutivo(container, instances, {
  ventana, anio, mes, fecha, todasLasInstancias = [], now = new Date(),
  ejecutivoModo = "empresa", ejecutivoEmpresa = null,
}) {
  const opcionesVentana = { ventana, anio, mes, fecha };
  const delPeriodo = filtrarPorVentana(instances, opcionesVentana);
  const { actual, deltaPuntos } = compararConPeriodoAnterior(instances, { ventana, fecha }, now);
  const serie = serieDePeriodos(instances, { ventana, fecha, cantidad: 12 }, now);
  const estados = resumenEstados(delPeriodo, now);
  const anomalias = anomaliasDe(filtrarPorVentanaSinFrecuencia(instances, opcionesVentana));
  const bajaEnRiesgo = tareasBajaFrecuencia(instances, ventana, now)
    .flatMap((t) => t.sucursales)
    .filter((s) => s.estado === "vencida").length;
  const atencion = requiereAtencion(instances, { limite: 10 }, now);
  const ranking = rankingEmpresasConDelta(todasLasInstancias, { ventana, fecha }, now);
  // Igual que el ranking de empresas, se calcula sobre todasLasInstancias (sin los filtros
  // globales): la seccion compara entre si, y con el filtro aplicado quedaria una sola fila.
  const rankingSucursales = rankingSucursalesConDelta(todasLasInstancias, {
    ventana, fecha,
    empresa: ejecutivoEmpresa,
    // Perforada una empresa se muestran TODAS sus sucursales (27 como maximo, NEOMARKET SA);
    // sin perforar hay 51 y solo entran las peores.
    limite: ejecutivoEmpresa ? null : TOPE_SUCURSALES_SIN_EMPRESA,
  }, now);

  container.innerHTML = `
    <div class="ejec-hero card">
      <div class="ejec-hero-kpi">
        ${donutSVG({ porcentaje: actual.porcentaje, clasificacion: clasificar(actual.porcentaje) })}
        <div class="ejec-hero-texto">
          <p class="kpi-detalle">${actual.porcentaje === null ? "Sin datos aún" : `${actual.cumplidas} de ${actual.esperadas} instancias cumplidas`}</p>
          ${indicadorDeltaHTML({ deltaPuntos })}
        </div>
      </div>
      <div class="ejec-hero-tendencia">
        ${sparklineSVG({ serie, ancho: 200, alto: 48 })}
        <span class="ejec-hero-tendencia-pie">Últimos ${serie.length} períodos</span>
      </div>
    </div>

    <div class="tiles">
      ${tileHTML({
        valor: estados.vencida_abierta, etiqueta: "Vencidas sin cerrar", clase: "bajo",
        filtroCampo: "estadoPeriodo", filtroValor: "vencida_abierta", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: estados.cumplida_tarde, etiqueta: "Cumplidas con atraso", clase: "medio",
        filtroCampo: "estadoPeriodo", filtroValor: "cumplida_tarde", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: anomalias.length, etiqueta: "Anomalías del período", clase: "destaque",
        filtroCampo: "periodoActual", filtroValor: "todas", filtroTab: "anomalias",
      })}
      ${tileHTML({
        valor: bajaEnRiesgo, etiqueta: "Baja frecuencia vencida", clase: "medio",
        detalle: "Trimestral, cuatrimestral, semestral y anual",
      })}
    </div>

    <h2>Distribución de estados</h2>
    ${barraApiladaHTML({ segmentos: [
      { clase: "cumplida_a_tiempo", valor: estados.cumplida_a_tiempo, etiqueta: ETIQUETAS_ESTADO.cumplida_a_tiempo },
      { clase: "cumplida_tarde", valor: estados.cumplida_tarde, etiqueta: ETIQUETAS_ESTADO.cumplida_tarde },
      { clase: "en_plazo", valor: estados.en_plazo, etiqueta: ETIQUETAS_ESTADO.en_plazo },
      { clase: "vencida_abierta", valor: estados.vencida_abierta, etiqueta: ETIQUETAS_ESTADO.vencida_abierta },
    ] })}

    ${seccionRankingHTML({ modo: ejecutivoModo, empresa: ejecutivoEmpresa, ranking, rankingSucursales })}

    <h2>Requiere atención</h2>
    ${atencion.length === 0 ? `<p class="estado-vacio">No hay tareas que requieran atención en esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        <th scope="col">Empresa</th><th scope="col">Sucursal</th><th scope="col">Tarea</th><th scope="col">Situación</th>
      </tr></thead><tbody>
        ${atencion.map(filaAtencionHTML).join("")}
      </tbody></table></div>`}
  `;
}
