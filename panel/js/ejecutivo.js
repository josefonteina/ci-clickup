// panel/js/ejecutivo.js
// Pestaña Ejecutivo: el estado del periodo en cinco bloques, pensada para responder "como
// venimos" de un vistazo. Vive aparte de render.js, que ya concentra los otros cinco renders.
//
// Igual que el resto de los renders del panel, esta funcion SOLO escribe container.innerHTML
// (nunca toca document) -- por eso se puede testear con `const container = {}` sin jsdom.
import {
  filtrarPorVentana, filtrarPorVentanaSinFrecuencia, compararConPeriodoAnterior, serieTendencia,
  requiereAtencion, rankingEmpresasConDelta, rankingSucursalesConDelta, resumenEstados, anomaliasDe,
  isCumplida,
  resumenInconsistencias,
  bajaFrecuenciaVencida, claveNatural, clasificar, histogramaCierre, estadoPeriodo,
  proximosVencimientos, ritmoPeriodo, rangoDeVentana, atrasoAgregadoPorEstado,
} from "./metrics.js";
import {
  tendenciaColumnasHTML, indicadorDeltaHTML, barraApiladaHTML, filaCambioHTML, ritmoHTML, escapeHtml,
  textoCumplimiento,
  histogramaHTML,
} from "./charts.js";
// etiquetaPeriodo nombra cada columna de la tendencia con la misma función con la que el encabezado
// nombra el período en pantalla, para que el tooltip no pueda decir otro nombre.
import { etiquetaPeriodo, etiquetaCortaPeriodo } from "./render.js";

// Sin empresa perforada, "por sucursal" son las 51 sucursales del Excel real (27 de NEOMARKET SA
// sola): se muestran solo las peores, que es lo que una vista ejecutiva necesita responder.
const TOPE_SUCURSALES_SIN_EMPRESA = 10;
const TOPE_FILAS = 10;

// Contra qué se compara, en palabras: "Noviembre 2026 al 23/11" si el período está en curso (los
// dos se miden a la misma altura, ver corteAnterior) o "Noviembre 2026" si ya terminó.
export function referenciaAnterior({ ventana, anclaAnterior, corte }) {
  const nombre = etiquetaPeriodo(ventana, anclaAnterior);
  if (!corte) return nombre;
  if (ventana === "dia") return `${nombre} a esta hora`;
  const [, m, d] = corte.split("-").map(Number);
  return `${nombre} al ${d}/${m}`;
}

// Las seis columnas del histograma "Cuándo se cierra" en los colores de estado de la barra
// "Distribución de estados": a tiempo (antes o el día del vencimiento) en verde, hasta 7 días
// tarde en el ámbar de "Cumplidas con atraso", 8 o más en rojo. Hasta el 2026-12-12 el lado a
// tiempo iba en el índigo del acento, que es el color de los controles y no dice nada del dato.
function tonoDeBinCierre(bin) {
  if (bin.desde >= 8) return "bajo";
  if (bin.desde >= 1) return "medio";
  return "alto";
}

// Gravedad de un atraso, con los mismos cortes que el histograma: 1 a 7 días ámbar, 8 o más rojo.
// Va como un punto junto al texto, no pintando el texto: con la columna entera en rojo, 1 día de
// atraso y 257 se leían igual de urgentes.
function claseGravedad(dias) {
  return dias >= 8 ? "gravedad gravedad-bajo" : "gravedad gravedad-medio";
}

// Titular del hero: el estado del período en una oración, como abriría un informe de auditoría.
// Puro y exportado para testearlo. Sale solo de datos que ya están en pantalla (el % del donut y
// el tile de vencidas), así que no puede decir algo que el resto de la pestaña contradiga.
// `vencidas` son las instancias en vencida_abierta del período; `empresaElegida` evita decir
// "todas de X" cuando el filtro ya es X.
export function titularEjecutivo({ periodo, actual, vencidas = [], empresaElegida = null }) {
  // Sin el %: es la cifra grande que va justo debajo.
  const titulo = actual.porcentaje === null
    ? `${periodo}: todavía no hay tareas vencidas ni cerradas`
    : `Cumplimiento de ${periodo}`;
  const partes = [];
  // textoCumplimiento: la misma frase (y el mismo singular) que los tooltips de los rankings.
  if (actual.porcentaje !== null) partes.push(`${textoCumplimiento(actual)}.`);
  const n = vencidas.length;
  if (n === 0) {
    if (actual.porcentaje !== null) partes.push("Ninguna vencida sin cerrar.");
  } else {
    const porEmpresa = new Map();
    for (const i of vencidas) porEmpresa.set(i.empresa, (porEmpresa.get(i.empresa) ?? 0) + 1);
    // Desempate por nombre, para que el titular no cambie entre renders con los mismos datos.
    const [top, cantTop] = [...porEmpresa].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
    const base = `${n} vencida${n === 1 ? "" : "s"} sin cerrar`;
    if (porEmpresa.size === 1) {
      partes.push(empresaElegida ? `${base}.` : `${base}, ${n === 1 ? "de" : "todas de"} ${top}.`);
    } else if (cantTop * 2 > n) {
      partes.push(`${base}, ${cantTop} de ${top}.`);
    } else {
      partes.push(`${base}, repartidas en ${porEmpresa.size} empresas.`);
    }
  }
  return { titulo, bajada: partes.join(" ") };
}

// Una fila del ranking: barra + indicador de delta. Las de empresa perforan al nivel sucursal
// (data-ejecutivo-drill); las de sucursal setean el filtro global de la pestaña Desglose, que es
// donde se ve el detalle por tarea de esa sucursal.
//
// El slot del delta se emite SIEMPRE, incluso vacio: es una columna de ancho fijo de la grilla de
// .ejec-fila-empresa, y sin el la barra de una fila sin delta se estira hasta el borde y se lee
// como mejor rendimiento que una fila con mayor porcentaje que si tiene delta (bug real: TIENDA
// 87% dibujaba una barra mas larga que VE 90%).
function filaRankingHTML({ id, label, fila, drillEmpresa, referencia }) {
  const atributoDrill = drillEmpresa ? ` data-ejecutivo-drill="${escapeHtml(drillEmpresa)}"` : "";
  return `<div class="ejec-fila-empresa"${atributoDrill}>
    ${filaCambioHTML({
      id,
      label,
      porcentaje: fila.porcentaje,
      anterior: fila.porcentajeAnterior,
      color: clasificar(fila.porcentaje),
      ...(drillEmpresa ? {} : { filtroCampo: "sucursal_clave", filtroValor: `${fila.sucursal} · ${fila.empresa}`, filtroTab: "desglose" }),
      tooltip: fila.porcentaje === null ? "Sin datos aún"
        : `${textoCumplimiento(fila)}${fila.porcentajeAnterior === null ? "" : ` · ${referencia}: ${fila.porcentajeAnterior}%`}`,
    })}
    <div class="ejec-fila-delta">${indicadorDeltaHTML({ deltaPuntos: fila.deltaPuntos, compacto: true, referencia })}</div>
  </div>`;
}

function seccionRankingHTML({ modo, empresa, ranking, rankingSucursales, referencia }) {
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
  // El delta de cada fila va compacto ("+35 pts"): la referencia se dice una sola vez acá.
  const notaDelta = ` El punto gris es ${escapeHtml(referencia)}; a la derecha, la variación en puntos.`;

  return `
    <div class="ejec-ranking-encabezado">
      <h2>${titulo}</h2>
      <div class="toggle" role="group" aria-label="Nivel del ranking">
        <button type="button" class="toggle-btn${porSucursal ? "" : " toggle-activo"}" data-ejecutivo-modo="empresa">Por empresa</button>
        <button type="button" class="toggle-btn${porSucursal ? " toggle-activo" : ""}" data-ejecutivo-modo="sucursal">Por sucursal</button>
      </div>
    </div>
    <p class="ejec-nota">${nota}${notaDelta}</p>
    <div class="grafico-barras">
      ${filas.length === 0 ? `<p class="estado-vacio">Sin datos aún</p>` : filas.map((f) => filaRankingHTML({
        id: porSucursal ? `ejec-sucursal-${f.empresa}-${f.sucursal}` : `ejec-empresa-${f.empresa}`,
        // La empresa va en la etiqueta cuando se mezclan varias: "MATRIZ" la comparten 14
        // empresas en el Excel real, asi que sin eso dos filas se leerian como la misma sucursal.
        label: porSucursal ? (empresa ? f.sucursal : `${f.empresa} · ${f.sucursal}`) : f.empresa,
        fila: f,
        drillEmpresa: porSucursal ? null : f.empresa,
        referencia,
      })).join("")}
    </div>`;
}

// La clasificación en palabras: el color de la cifra no puede ser el único canal.
const ETIQUETAS_NIVEL = { alto: "Alto", medio: "Medio", bajo: "Bajo", sin_datos: "Sin datos" };

const ETIQUETAS_ESTADO = {
  cumplida_a_tiempo: "Cumplidas a tiempo",
  cumplida_tarde: "Cumplidas con atraso",
  en_plazo: "En plazo",
  vencida_abierta: "Vencidas sin cerrar",
};

function tileHTML({ valor, etiqueta, detalle, titulo, clase, filtroCampo, filtroValor, filtroTab }) {
  const clickable = filtroCampo
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapeHtml(filtroValor)}" data-filtro-tab="${filtroTab}"`
    : "";
  // `title` y no un data-tooltip propio: es texto largo, de lectura ocasional, y el tooltip a
  // medida del panel esta pensado para las barras (una linea corta).
  const atributoTitulo = titulo ? ` title="${escapeHtml(titulo)}"` : "";
  // Un cero no compite con los demás: sin punto de color y la cifra en gris (tile-cero).
  const cero = valor === 0 ? " tile-cero" : "";
  return `<div class="card tile tile-${clase}${cero}${filtroCampo ? " tile-clickeable" : ""}"${clickable}${atributoTitulo}>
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
    <td data-etiqueta="Empresa">${escapeHtml(f.empresa)}</td>
    <td data-etiqueta="Sucursal">${escapeHtml(f.sucursal)}</td>
    <td class="tarjeta-titulo">Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td class="tarjeta-primero"><span class="${f.maxDiasAtraso === null ? "gravedad gravedad-medio" : claseGravedad(f.maxDiasAtraso)}">${escapeHtml(situacion)}</span></td>
  </tr>`;
}

// Fila del segundo bloque. Lleva el periodo (H1 2026, 1er Trimestre 2026) porque es lo unico que
// explica por que una tarea aparece fuera del periodo en pantalla; el resto de la fila calca a
// filaAtencionHTML para que las dos tablas se lean igual.
function filaArrastradaHTML(f) {
  return `<tr class="fila-atencion" role="button" tabindex="0" data-filtro-campo="cod" data-filtro-valor="${f.cod}" data-filtro-tab="desglose">
    <td data-etiqueta="Empresa">${escapeHtml(f.empresa)}</td>
    <td data-etiqueta="Sucursal">${escapeHtml(f.sucursal)}</td>
    <td class="tarjeta-titulo">Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td data-etiqueta="Período">${escapeHtml(f.periodo)}</td>
    <td class="num tarjeta-primero"><span class="${claseGravedad(f.diasAtraso)}">${f.diasAtraso} d de atraso</span></td>
  </tr>`;
}

const DIAS_SEMANA = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];

// Próximos vencimientos: quién (filas) y qué día (columnas). La intensidad del fondo es la cantidad,
// en gris: que algo venza pronto no es bueno ni malo.
function proximosHTML(proximos) {
  if (proximos.total === 0) return `<p class="estado-vacio">Nada abierto vence en los próximos 7 días.</p>`;
  const visibles = proximos.filas.slice(0, TOPE_FILAS);
  const resto = proximos.filas.slice(TOPE_FILAS);
  const max = Math.max(...proximos.filas.flatMap((f) => f.dias.map((d) => d.length)));
  const celda = (tareas) => {
    if (tareas.length === 0) return `<td class="prox-celda"><span class="prox-cero">·</span></td>`;
    const lista = tareas.slice(0, 8).map((i) => `Tarea ${i.cod}: ${i.nombre} — ${i.sucursal}, ${i.empresa}`);
    if (tareas.length > 8) lista.push(`y ${tareas.length - 8} más`);
    return `<td class="prox-celda" title="${escapeHtml(lista.join("\n"))}"><span style="--peso: ${Math.round((tareas.length / max) * 100)}%">${tareas.length}</span></td>`;
  };
  return `<div class="tabla-scroll"><table class="prox"><thead><tr>
      <th scope="col">Responsable</th>
      ${proximos.fechas.map((f, i) => `<th scope="col">${i === 0 ? "Hoy" : DIAS_SEMANA[new Date(`${f}T00:00:00Z`).getUTCDay()]}<br>${Number(f.slice(8))}</th>`).join("")}
      <th scope="col">Total</th>
    </tr></thead><tbody>
      ${visibles.map((f) => `<tr><th scope="row" title="${escapeHtml(f.responsable)}">${escapeHtml(f.responsable)}</th>${f.dias.map(celda).join("")}<td class="prox-total">${f.total}</td></tr>`).join("")}
      ${resto.length === 0 ? "" : `<tr><th scope="row">Otros ${resto.length}</th>${proximos.fechas.map((_, d) => celda(resto.flatMap((f) => f.dias[d]))).join("")}<td class="prox-total">${resto.reduce((n, f) => n + f.total, 0)}</td></tr>`}
      <tr class="prox-pie"><th scope="row">Total</th>${proximos.totales.map((n) => `<td>${n || "·"}</td>`).join("")}<td class="prox-total">${proximos.total}</td></tr>
    </tbody></table></div>`;
}

export function renderEjecutivo(container, instances, {
  ventana, anio, mes, fecha, todasLasInstancias = [], now = new Date(),
  ejecutivoModo = "empresa", ejecutivoEmpresa = null, tabla = null,
}) {
  const opcionesVentana = { ventana, anio, mes, fecha };
  const delPeriodo = filtrarPorVentana(instances, opcionesVentana);
  const { actual, anterior, deltaPuntos, anclaAnterior, corte } = compararConPeriodoAnterior(instances, { ventana, fecha }, now);
  const referencia = referenciaAnterior({ ventana, anclaAnterior, corte });
  const rango = rangoDeVentana(ventana, fecha);
  const diasDelPeriodo = Math.round((Date.parse(rango.hasta) - Date.parse(rango.desde)) / 86400000) + 1;
  const ritmo = ritmoPeriodo(instances, { ventana, fecha }, now);
  const ritmoAnterior = ritmoPeriodo(instances, { ventana, fecha: anclaAnterior }, now)
    // Enero tiene 31 días y febrero 28: lo que sobra del anterior no tiene con qué compararse.
    .filter((p) => p.esperadas > 0 && p.dia <= diasDelPeriodo);
  const proximos = proximosVencimientos(instances, {}, now);
  const atrasoTarde = atrasoAgregadoPorEstado(delPeriodo, now).cumplidasTarde.promedioDias;
  const serie = serieTendencia(instances, { ventana, fecha }, now);
  const estados = resumenEstados(delPeriodo, now);
  // Sin filtrar por frecuencia: lo usan las dos secciones OPERATIVAS (que hay que hacer / que
  // salio mal), no las de porcentaje. Una Mensual que vence dentro de la quincena en pantalla, o
  // una anomalia de una S/necesidad, tienen que verse aunque esa frecuencia no entre al % de la
  // ventana -- acotarlas por frecuencia esconderia justo lo accionable.
  const delPeriodoSinFrecuencia = filtrarPorVentanaSinFrecuencia(instances, opcionesVentana);
  const anomalias = anomaliasDe(delPeriodoSinFrecuencia);
  // El numero grande sigue siendo la cantidad de anomalias (criterios tildados); el detalle la
  // vuelve comparable, que es lo que un conteo solo no responde: 40 anomalias sobre 204
  // ejecuciones es mejor desempeño que 22 sobre 130. Numerador por INSTANCIA, no por criterio
  // (dos criterios tildados en la misma ejecucion son 2 anomalias, pero una sola ejecucion
  // afectada), y denominador solo de lo ejecutado -- lo que nadie hizo no tiene anomalias.
  const ejecucionesDelPeriodo = delPeriodoSinFrecuencia.filter(isCumplida);
  const ejecucionesConAnomalia = new Set(anomalias.filter(isCumplida).map(claveNatural)).size;
  //
  // El detalle muestra el NUMERADOR, no solo el porcentaje: el numero grande son criterios
  // tildados (20) y el % son ejecuciones afectadas (14 de 93 = 15%), asi que sin el "14 de 93" el
  // 15% parece no salir de ningun lado -- preguntado al revisar el panel el 2026-09-11.
  const detalleAnomalias = ejecucionesDelPeriodo.length === 0
    ? "Sin ejecuciones en el período"
    : `${ejecucionesConAnomalia} de ${ejecucionesDelPeriodo.length} ejecutada${
      ejecucionesDelPeriodo.length === 1 ? "" : "s"} · ${
      Math.round((ejecucionesConAnomalia / ejecucionesDelPeriodo.length) * 100)}%`;
  // Por que este total no coincide con el del KPI, en el title (hover) en vez de en la tarjeta:
  // el donut excluye de su denominador las frecuencias que no entran al % de la ventana, y eso
  // son 85 S/necesidad de las 612 ejecuciones de septiembre 2026 en produccion. Alinearlos no es
  // opcion: las anomalias de esas S/necesidad SI estan en el numerador (7 de 111 ese mes), y
  // esconderlas fue justo el bug del 2026-07-20 en la pestaña Anomalias.
  const tituloAnomalias = ejecucionesDelPeriodo.length === 0 ? null
    : `${anomalias.length} anomalía${anomalias.length === 1 ? "" : "s"} (criterios tildados) en ${
      ejecucionesConAnomalia} de las ${ejecucionesDelPeriodo.length} tareas ejecutadas del período. `
      + "Cuenta todas las frecuencias, también S/necesidad, por eso el total no coincide con el del KPI de arriba, "
      + "que excluye las que no entran al % de cumplimiento de esta ventana.";
  // Del MISMO subconjunto que las anomalias de arriba, y calculado aca adentro en vez de recibirlo
  // por parametro: los dos tiles estan uno al lado del otro, y recibirlo ya listo era como venian
  // las cuentas del año entero mientras el resto de la pestaña hablaba del periodo en pantalla.
  // Con la tabla de unidades y el año entero como referencia, igual que la pestaña Calidad: si no,
  // el tile y la pestaña a la que lleva contarian distinto la evidencia imposible.
  const inconsistencias = resumenInconsistencias(delPeriodoSinFrecuencia, { tabla, referencia: todasLasInstancias });
  // Acotada al periodo en pantalla, igual que todo el resto de la pestaña. Con el año entero, una
  // vez cerrado el mes las Diario/Semanal/Quincenal/Mensual vencidas ahi ya no se van a ejecutar
  // nunca, pero seguian encabezando la lista por ser las de mayor atraso -- empujando fuera del
  // tope de 10 justo lo que todavia se puede hacer.
  const atencion = requiereAtencion(delPeriodoSinFrecuencia, { limite: 10 }, now);
  // Segundo bloque de "Requiere atencion": las cuatro frecuencias largas vencidas sin cerrar, de
  // cualquier periodo del año. Son las unicas que NO mueren al cerrar el mes, pero la ventana
  // "mes" las ubica por start_date -- una Semestral H1 vive en el balde de enero todo el semestre
  // y no aparece ni en junio ni en julio. Sin esto no las ve nadie: el tile tampoco las contaba.
  //
  // Se excluye lo que ya entro al bloque del periodo (la ventana "anio" las incluye a todas), asi
  // que la duplicacion se resuelve sola, sin tratar esa ventana como caso especial.
  const arrastradas = bajaFrecuenciaVencida(instances, {
    // Sin tope: el tile cuenta todas. La tabla corta en TOPE_FILAS.
    limite: Infinity,
    excluir: new Set(delPeriodoSinFrecuencia.map(claveNatural)),
  }, now);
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

  // empresaElegida: solo cuando el filtro global dejó una única empresa (instances ya viene
  // filtrado; todasLasInstancias no). Con todas las empresas en pantalla el titular nombra cuál.
  const empresasEnVista = new Set(instances.map((i) => i.empresa));
  const nivel = clasificar(actual.porcentaje);
  const { titulo, bajada } = titularEjecutivo({
    periodo: etiquetaPeriodo(ventana, fecha),
    actual,
    vencidas: delPeriodo.filter((i) => estadoPeriodo(i, now) === "vencida_abierta"),
    empresaElegida: empresasEnVista.size === 1 && new Set(todasLasInstancias.map((i) => i.empresa)).size > 1
      ? [...empresasEnVista][0] : null,
  });

  container.innerHTML = `
    <section class="panel hero">
      <div class="hero-dato">
        <h2 class="ejec-titular">${escapeHtml(titulo)}</h2>
        <p class="hero-cifra">${actual.porcentaje === null ? "—" : `<span class="hero-numero">${actual.porcentaje}</span><small>%</small>`}</p>
        <div class="hero-estado">
          <span class="nivel badge-${nivel}">${ETIQUETAS_NIVEL[nivel]}</span>
          ${indicadorDeltaHTML({ deltaPuntos, referencia: `${referencia} (${anterior.porcentaje}%)` })}
        </div>
        ${bajada ? `<p class="kpi-detalle">${escapeHtml(bajada)}</p>` : ""}
      </div>
      <div class="tendencia">
        <p class="tendencia-pie">${ventana === "anio" ? `Meses de ${fecha.slice(0, 4)}` : `Últimos ${serie.length} períodos`}, en % cumplido.<span class="solo-pantalla"> Clic en una columna para ver ese período.</span></p>
        ${tendenciaColumnasHTML({
          serie,
          // En la ventana Año ninguna columna es "la actual": son los meses de ese año.
          anclaActual: ventana === "anio" ? null : serie[serie.length - 1]?.ancla,
          claseActual: `badge-${nivel}`,
          etiquetaPunto: (p) => etiquetaPeriodo(p.ventana, p.ancla),
          etiquetaCorta: (p) => etiquetaCortaPeriodo(p.ventana, p.ancla),
        })}
      </div>
    </section>

    <div class="tiles">
      ${tileHTML({
        valor: estados.vencida_abierta, etiqueta: "Vencidas sin cerrar", clase: "bajo",
        filtroCampo: "estadoPeriodo", filtroValor: "vencida_abierta", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: estados.cumplida_tarde, etiqueta: "Cumplidas con atraso", clase: "medio",
        detalle: atrasoTarde === null ? null : `${atrasoTarde} d de atraso promedio`,
        filtroCampo: "estadoPeriodo", filtroValor: "cumplida_tarde", filtroTab: "desglose",
      })}
      ${tileHTML({
        valor: anomalias.length, etiqueta: "Anomalías del período", clase: "destaque",
        detalle: detalleAnomalias, titulo: tituloAnomalias,
        filtroCampo: "periodoActual", filtroValor: "todas", filtroTab: "anomalias",
      })}
      ${tileHTML({
        valor: arrastradas.length, etiqueta: "Baja frecuencia vencida", clase: "medio",
        detalle: "Trimestral, cuatrimestral, semestral y anual",
      })}
      ${tileHTML({
        valor: inconsistencias.total, etiqueta: "Registros mal cargados", clase: "destaque",
        detalle: "5 RESULTADO vs. checklist", filtroCampo: "calidadTodos",
        filtroValor: "todos", filtroTab: "calidad",
      })}
    </div>

    <div class="ejec-cuerpo">
    <section class="panel ejec-ranking">
    ${seccionRankingHTML({ modo: ejecutivoModo, empresa: ejecutivoEmpresa, ranking, rankingSucursales, referencia })}
    </section>
    <div class="ejec-lateral">
    <section class="panel">
    <h2>Distribución de estados</h2>
    <p class="ejec-nota">${delPeriodo.length} instancias del período.</p>
    ${barraApiladaHTML({ segmentos: [
      { clase: "cumplida_a_tiempo", valor: estados.cumplida_a_tiempo, etiqueta: ETIQUETAS_ESTADO.cumplida_a_tiempo },
      { clase: "cumplida_tarde", valor: estados.cumplida_tarde, etiqueta: ETIQUETAS_ESTADO.cumplida_tarde },
      { clase: "en_plazo", valor: estados.en_plazo, etiqueta: ETIQUETAS_ESTADO.en_plazo },
      { clase: "vencida_abierta", valor: estados.vencida_abierta, etiqueta: ETIQUETAS_ESTADO.vencida_abierta },
    ] })}
    </section>
    <section class="panel">
    <h2>Cuándo se cierra</h2>
    <p class="ejec-nota">Días entre el cierre y el vencimiento, de las tareas EJECUTADO del período.</p>
    ${histogramaHTML({ bins: histogramaCierre(delPeriodo).map((b) => ({ ...b, tono: tonoDeBinCierre(b) })) })}
    </section>
    </div>
    </div>

    <div class="ejec-par">
    ${ritmo.length === 0 ? "" : `
    <section class="panel">
    <h2>Ritmo del período</h2>
    <p class="ejec-nota">Tareas acumuladas día a día. La franja roja es lo vencido sin cerrar.${corte ? "" : " Lo que se cerró después de terminado el período no está en la línea."}</p>
    ${ritmoHTML({ actual: ritmo, anterior: ritmoAnterior, nombreActual: etiquetaPeriodo(ventana, fecha), nombreAnterior: etiquetaPeriodo(ventana, anclaAnterior) })}
    </section>`}
    <section class="panel">
    <h2>Próximos vencimientos</h2>
    <p class="ejec-nota">Lo que sigue abierto y vence en los próximos 7 días, contados desde hoy y no desde el período en pantalla.</p>
    ${proximosHTML(proximos)}
    </section>
    </div>

    <section class="panel">
    <h2>Requiere atención</h2>
    <p class="ejec-nota">Solo del período en pantalla: lo que todavía se puede ejecutar o reclamar.</p>
    ${atencion.length === 0 ? `<p class="estado-vacio">No hay tareas que requieran atención en esta selección.</p>` : `
      <div class="tabla-scroll"><table class="tabla-tarjetas"><thead><tr>
        <th scope="col">Empresa</th><th scope="col">Sucursal</th><th scope="col">Tarea</th><th scope="col">Situación</th>
      </tr></thead><tbody>
        ${atencion.map(filaAtencionHTML).join("")}
      </tbody></table></div>`}
    </section>

    ${arrastradas.length === 0 ? "" : `
      <section class="panel">
      <h2>Arrastradas de baja frecuencia</h2>
      <p class="ejec-nota">Vencidas sin cerrar de períodos anteriores. Se listan igual porque, al revés de las Diario/Semanal/Quincenal/Mensual, todavía se pueden ejecutar.${arrastradas.length > TOPE_FILAS ? ` Las ${TOPE_FILAS} con más atraso, de ${arrastradas.length}.` : ""}</p>
      <div class="tabla-scroll"><table class="tabla-tarjetas"><thead><tr>
        <th scope="col">Empresa</th><th scope="col">Sucursal</th><th scope="col">Tarea</th><th scope="col">Período</th><th scope="col" class="num">Atraso</th>
      </tr></thead><tbody>
        ${arrastradas.slice(0, TOPE_FILAS).map(filaArrastradaHTML).join("")}
      </tbody></table></div>
      </section>`}
  `;
}
