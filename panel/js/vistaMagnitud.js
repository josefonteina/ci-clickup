// panel/js/vistaMagnitud.js
// Vista "Magnitud" de la pestaña Anomalias: CUANTO se detecto (Gs, incumplimientos, unidades), no
// cuantas anomalias hubo. Los calculos viven en magnitud.js (puros, sin DOM); aca solo se arma el
// HTML, igual que calidad.js: devuelve un string, nunca toca document, testeable sin jsdom.
//
// Reglas de lectura que esta vista respeta, decididas con el usuario el 2026-12-04:
// - Faltante y sobrante van SIEMPRE por separado: las dos son fallas de control y no se compensan.
// - "Otros Gs" (saldos de conciliacion de la 159, perdida real de la 108...) no son faltantes: van
//   solo en la tabla por criterio, nunca sumados a los tiles ni a los graficos de Gs.
// - La categoria "otro" mezcla unidades (casos, legajos, dias, kg): solo se muestra desglosada
//   por criterio, nunca como un total.
// - Los valores imposibles (magnitud.js, TOPES_ATIPICO) quedan fuera de todo total, se dicen arriba
//   y se listan al final -- y en la pestaña Calidad, que es donde se corrigen.
// - Los Gs de inventarios/conteos y los de arqueos/cajas van en secciones separadas, cada una con
//   su escala (magnitud.js, origenGs): los inventarios suman ~37 veces más y en un mismo grafico las
//   barras de los arqueos no se veian (pedido del usuario 2026-12-07).
import { anomaliasDe, aplicarFiltros, conSucursalClave, filtrarPorVentanaSinFrecuencia, isCumplida } from "./metrics.js";
import {
  medicionesDe, resumenMagnitud, magnitudPorGrupo, serieMensual, promedioPorEjecucion, eventosTop, porCriterio, origenGs,
} from "./magnitud.js";
import {
  barrasDivergentesHTML, columnasApiladasHTML, barraHorizontalHTML, escapeHtml, formatEvidencia, formatCompacto,
} from "./charts.js";

// Faltante = --serie-4 (rosa, calido) y sobrante = --serie-1 (azul, frio): un par que se lee como
// opuesto, sin usar verde/ambar/rojo (reservados para Alto/Medio/Bajo). Validado con
// validate_palette.js del skill dataviz en los dos temas: CVD ΔE 19,0 (claro) y 15,8 (oscuro).
const FALTANTE = { clave: "gs_faltante", etiqueta: "Faltante", clase: "serie-4" };
const SOBRANTE = { clave: "gs_sobrante", etiqueta: "Sobrante", clase: "serie-1" };
const CATEGORIAS_GS = [FALTANTE.clave, SOBRANTE.clave];
// Arqueos primero: son los de todos los dias, y eran los que el grafico unico escondia.
const ORIGENES_GS = [
  { clave: "arqueo", titulo: "Arqueos y valores", corto: "arqueos",
    nota: "Arqueos de caja y tesorería, cierres de caja, fondos fijos y rendición de valores." },
  { clave: "inventario", titulo: "Inventarios y conteos", corto: "inventarios",
    nota: "Inventarios valorizados y conteos de mercadería: montos mucho mayores que los de los arqueos, por eso van con su propia escala." },
];
const deOrigen = (mediciones, origen) => mediciones.filter((m) => origenGs(m) === origen);
// Lo que va a la tabla por criterio: todo lo que no tiene su propio grafico.
const CATEGORIAS_POR_CRITERIO = ["mercaderia", "vencidos", "gs_otro", "otro"];

const TOPE_FILAS = 15;

export const ETIQUETA_UNIDAD = {
  gs: "Gs", cantidad: "casos", unidades: "unidades", kg: "kg", litros: "litros", dias: "días",
};

// Mismo recorte que ejecutadasSegun en renderAnomalias: los chips recortan tambien el denominador,
// y "criterio" no es un campo de la instancia (filtrar por el es quedarse con las ejecuciones cuyo
// checklist lo incluye).
function ejecutadasSegun(ejecutadas, filtros) {
  return filtros.reduce((acc, f) => acc.filter((i) => (f.campo === "criterio"
    ? (i.criterios || []).some((c) => c.criterio === f.valor)
    : String(i[f.campo]) === String(f.valor))), ejecutadas);
}

function tileHTML({ valor, etiqueta, detalle, muestra = null, titulo = null }) {
  return `<div class="card tile"${titulo ? ` title="${escapeHtml(titulo)}"` : ""}>
    <span class="tile-valor">${escapeHtml(valor)}</span>
    <span class="tile-etiqueta">${muestra ? `<span class="apiladas-muestra ${muestra}" aria-hidden="true"></span>` : ""}${escapeHtml(etiqueta)}</span>
    <span class="tile-detalle">${escapeHtml(detalle)}</span>
  </div>`;
}

const registros = (n) => `en ${n.toLocaleString("es-PY")} registro${n === 1 ? "" : "s"}`;

function etiquetaTarea(f) {
  return `T${f.clave} ${f.nombre ?? ""}`.trim();
}

function masFilas(total) {
  return total > TOPE_FILAS
    ? `<p class="ejec-nota">Se muestran los ${TOPE_FILAS} mayores de ${total}. Usá los filtros para ver el resto.</p>`
    : "";
}

function seccionDivergente(titulo, filas, { vacio, ...opts }) {
  return `<div>
      <h4>${titulo}</h4>
      ${filas.length === 0
        ? `<p class="estado-vacio">${vacio}</p>`
        : barrasDivergentesHTML(filas.slice(0, TOPE_FILAS), { izquierda: FALTANTE, derecha: SOBRANTE, ...opts }) + masFilas(filas.length)}
    </div>`;
}

// Incumplimientos de procedimiento por grupo: siempre la suma de casos (es la vista de magnitud,
// "cuantos hubo"). El promedio por ejecucion de las tareas que miden incumplimiento va en el
// tooltip, para no perder la comparacion entre grupos de distinto volumen.
function seccionIncumplimientos(titulo, med, ejecutadas, { campo, idPrefijo, activo, tabla, etiquetaDe }) {
  const filas = promedioPorEjecucion(med, ejecutadas, campo, "incumplimiento", tabla)
    .sort((x, y) => y.total - x.total || String(x.clave).localeCompare(String(y.clave)));
  const max = Math.max(0, ...filas.map((f) => f.total));
  const barras = filas.slice(0, TOPE_FILAS).map((f, idx) => {
    const ejec = f.ejecuciones > 0
      ? ` en ${f.ejecuciones} ejecuci${f.ejecuciones === 1 ? "ón" : "ones"} de tareas que miden incumplimiento`
        + ` (${f.promedio.toLocaleString("es-PY", { maximumFractionDigits: 2 })} por ejecución)`
      : "";
    return barraHorizontalHTML({
      id: `${idPrefijo}-${idx}`,
      label: etiquetaDe(f),
      porcentaje: max > 0 ? (f.total / max) * 100 : 0,
      color: "accent",
      valorTexto: f.total.toLocaleString("es-PY"),
      tooltip: `${f.total.toLocaleString("es-PY")} incumplimiento${f.total === 1 ? "" : "s"}${ejec}`,
      filtroCampo: campo,
      filtroValor: f.clave,
      activa: activo != null && String(f.clave) === String(activo),
      indice: idx,
    });
  }).join("");
  return `<div>
      <h3>${titulo}</h3>
      ${filas.length === 0 ? `<p class="estado-vacio">No hay incumplimientos para esta selección.</p>` : barras + masFilas(filas.length)}
    </div>`;
}

function tablaPorCriterio(filas) {
  if (filas.length === 0) return `<p class="estado-vacio">No hay otras mediciones para esta selección.</p>`;
  return `<div class="tabla-scroll"><table><thead><tr>
      <th scope="col">Tarea</th><th scope="col">Criterio</th><th scope="col">Unidad</th>
      <th scope="col" class="num">Total</th><th scope="col" class="num">Registros</th><th scope="col" class="num">Sucursales</th>
    </tr></thead><tbody>${filas.map((f) => `<tr>
      <td>Tarea ${f.cod}: ${escapeHtml(f.nombre ?? "")}</td>
      <td>${escapeHtml(f.criterio)}</td>
      <td>${escapeHtml(ETIQUETA_UNIDAD[f.unidad] ?? f.unidad)}</td>
      <td class="num">${formatEvidencia(Math.round(f.total * 100) / 100)}</td>
      <td class="num">${f.eventos}</td>
      <td class="num">${f.sucursales}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

// Columnas comunes de las tablas "mayores registros": de donde salio cada valor. `encabezado` y
// `celdas` son las columnas propias de cada tabla (monto y tipo, o casos) y van primero.
function tablaRegistros(eventos, { encabezado, celdas, vacio, conTarea = true }) {
  if (eventos.length === 0) return `<p class="estado-vacio">${vacio}</p>`;
  return `<div class="tabla-scroll"><table><thead><tr>
      ${encabezado}${conTarea ? `<th scope="col">Tarea</th>` : ""}
      <th scope="col">Sucursal</th><th scope="col">Período</th><th scope="col">Responsable</th><th scope="col">Comentario</th>
    </tr></thead><tbody>${eventos.map((e) => `<tr>
      ${celdas(e)}${conTarea ? `<td>Tarea ${e.cod}: ${escapeHtml(e.nombre ?? "")}</td>` : ""}
      <td>${escapeHtml(e.sucursal_clave ?? e.sucursal)}</td>
      <td>${escapeHtml(e.periodo ?? "")}</td>
      <td>${escapeHtml(e.responsable ?? "")}</td>
      <td class="comentario-celda" data-toggle-comentario role="button" tabindex="0">${escapeHtml(e.comentario ?? "")}</td>
    </tr>`).join("")}</tbody></table></div>`;
}

function tablaEventos(eventos, vacio = "No hay montos en Gs para esta selección.") {
  return tablaRegistros(eventos, {
    vacio,
    encabezado: `<th scope="col" class="num">Monto (Gs)</th><th scope="col">Tipo</th>`,
    celdas: (e) => `<td class="num"><strong>${formatEvidencia(e.valor)}</strong></td>
      <td><span class="apiladas-muestra ${e.categoria === FALTANTE.clave ? FALTANTE.clase : SOBRANTE.clase}" aria-hidden="true"></span>${e.categoria === FALTANTE.clave ? "Faltante" : "Sobrante"}</td>`,
  });
}

function tablaIncumplimientos(eventos) {
  return tablaRegistros(eventos, {
    vacio: "No hay incumplimientos para esta selección.",
    encabezado: `<th scope="col" class="num">Casos</th>`,
    celdas: (e) => `<td class="num"><strong>${formatEvidencia(e.valor)}</strong></td>`,
  });
}

// Un desplegable por fila de la tabla "Otras mediciones": cada criterio tiene su propia unidad, asi
// que sus mayores registros solo se comparan entre si, nunca en una tabla unica.
function mayoresPorCriterio(filas) {
  return `<div class="magnitud-por-criterio">${filas.map((f) => {
    const unidad = ETIQUETA_UNIDAD[f.unidad] ?? f.unidad;
    return `<details class="magnitud-excluidos">
      <summary>Tarea ${f.cod}: ${escapeHtml(f.nombre ?? "")} · ${escapeHtml(f.criterio)} ·
        ${formatEvidencia(Math.round(f.total * 100) / 100)} ${escapeHtml(unidad)} en ${f.eventos} registro${f.eventos === 1 ? "" : "s"}</summary>
      ${tablaRegistros(f.mayores, {
        vacio: "",
        conTarea: false, // ya esta en el titulo del desplegable
        encabezado: `<th scope="col" class="num">${escapeHtml(unidad.charAt(0).toUpperCase() + unidad.slice(1))}</th>`,
        celdas: (e) => `<td class="num"><strong>${formatEvidencia(e.valor)}</strong></td>`,
      })}
      ${f.eventos > f.mayores.length ? `<p class="ejec-nota">Se muestran los ${f.mayores.length} mayores de ${f.eventos}.</p>` : ""}
    </details>`;
  }).join("")}</div>`;
}

function detalleAtipicas(atipicas) {
  if (atipicas.length === 0) return "";
  const motivo = (a) => (a.motivo === "tope"
    ? `Supera el máximo posible en ${ETIQUETA_UNIDAD[a.unidad] ?? a.unidad}`
    : `Más de 1000 veces la mediana de su criterio (${formatEvidencia(a.mediana)})`);
  return `<details class="magnitud-excluidos">
      <summary>Valores excluidos de los totales (${atipicas.length})</summary>
      <div class="tabla-scroll"><table><thead><tr>
        <th scope="col">Tarea</th><th scope="col">Sucursal</th><th scope="col">Período</th>
        <th scope="col">Criterio</th><th scope="col" class="num">Valor cargado</th><th scope="col">Motivo</th>
      </tr></thead><tbody>${atipicas.map((a) => `<tr>
        <td>Tarea ${a.cod}: ${escapeHtml(a.nombre ?? "")}</td>
        <td>${escapeHtml(a.sucursal_clave ?? a.sucursal)}</td>
        <td>${escapeHtml(a.periodo ?? "")}</td>
        <td>${escapeHtml(a.criterio)}</td>
        <td class="num">${formatEvidencia(a.valor)}</td>
        <td>${escapeHtml(motivo(a))}</td>
      </tr>`).join("")}</tbody></table></div>
    </details>`;
}

// `instances`: las de los filtros globales (empresa/sucursal), sin recortar por periodo -- de ahi
// sale el grafico mensual, que es siempre del año. `referencia`: el snapshot entero, para las
// medianas de los valores atipicos (mismo criterio que Calidad).
export function magnitudHTML(instances, {
  ventana, anio, mes, fecha, filtros = [], tabla = null, referencia = instances,
}) {
  if (!tabla?.unidades) {
    return `<p class="estado-vacio">Esta vista necesita saber en qué unidad se carga cada criterio, y el
      snapshot publicado todavía no lo trae. Aparece con la próxima actualización de datos.</p>`;
  }
  const filtradas = filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha });
  const anomaliasPeriodo = conSucursalClave(anomaliasDe(filtradas), filtradas);
  const ejecutadas = conSucursalClave(filtradas.filter(isCumplida), filtradas);
  const opcionesMediana = { referencia: anomaliasDe(referencia) };

  // `base` alimenta los graficos cruzados (cada uno ignora su propio chip); `filtrado` todo el resto.
  const base = medicionesDe(anomaliasPeriodo, tabla, opcionesMediana);
  const filtrado = medicionesDe(aplicarFiltros(anomaliasPeriodo, filtros), tabla, opcionesMediana);
  const r = resumenMagnitud(filtrado.validas);
  const rOrigen = Object.fromEntries(ORIGENES_GS.map((o) => [o.clave, resumenMagnitud(deOrigen(filtrado.validas, o.clave))]));

  const cruzado = (campo) => {
    const otros = filtros.filter((f) => f.campo !== campo);
    return {
      med: aplicarFiltros(base.validas, otros),
      ejec: ejecutadasSegun(ejecutadas, otros),
      activo: filtros.find((f) => f.campo === campo)?.valor ?? null,
    };
  };

  const porSucursal = cruzado("sucursal_clave");
  const porTarea = cruzado("cod");

  // El mensual es siempre del año: con la ventana en un mes, doce columnas de un solo mes no dicen nada.
  const delAnio = filtrarPorVentanaSinFrecuencia(instances, { ventana: "anio", anio, mes, fecha });
  const anomaliasAnio = aplicarFiltros(conSucursalClave(anomaliasDe(delAnio), delAnio), filtros);
  const validasAnio = medicionesDe(anomaliasAnio, tabla, opcionesMediana).validas;
  const columnasSerie = (origen) => {
    const serie = serieMensual(deOrigen(validasAnio, origen), CATEGORIAS_GS);
    return [FALTANTE, SOBRANTE].map((lado) => ({
      clave: lado.clave, nombre: lado.etiqueta, clase: lado.clase,
      total: serie.reduce((s, m) => s + m.valores[lado.clave], 0), meses: serie.map((m) => m.valores[lado.clave]),
    }));
  };

  // Una seccion por origen: graficos, mensual y mayores registros, todo con la escala de su origen.
  const seccionGs = (o) => {
    const vacio = `No hay montos en Gs de ${o.corto} para esta selección.`;
    const divergente = (titulo, cruce, opts) => seccionDivergente(titulo,
      magnitudPorGrupo(deOrigen(cruce.med, o.clave), opts.filtroCampo, CATEGORIAS_GS), { vacio, ...opts });
    return `<section class="panel magnitud-origen" aria-labelledby="mg-${o.clave}-titulo">
      <h3 id="mg-${o.clave}-titulo">${o.titulo}</h3>
      <p class="ejec-nota">${o.nota}</p>
      <div class="magnitud-pares">
        ${divergente("Guaraníes por sucursal", porSucursal, {
          idPrefijo: `mg-${o.clave}-suc`, filtroCampo: "sucursal_clave", valorActivo: porSucursal.activo,
        })}
        ${divergente("Guaraníes por tarea", porTarea, {
          idPrefijo: `mg-${o.clave}-cod`, filtroCampo: "cod", valorActivo: porTarea.activo, etiquetaDe: etiquetaTarea,
        })}
      </div>
      <h4>Guaraníes por mes · ${anio}</h4>
      <p class="ejec-nota">Siempre el año completo, cualquiera sea el período elegido arriba.</p>
      <div class="magnitud-mensual">
        ${columnasApiladasHTML({
          series: columnasSerie(o.clave), leyendaInteractiva: false, formatear: formatCompacto, unidad: "Gs", unidadSingular: "Gs",
        })}
      </div>
      <h4>Mayores diferencias en ${o.corto}</h4>
      ${tablaEventos(eventosTop(deOrigen(filtrado.validas, o.clave), CATEGORIAS_GS, TOPE_FILAS), vacio)}
    </section>`;
  };

  const avisos = [];
  if (filtrado.atipicas.length > 0) {
    avisos.push(`${filtrado.atipicas.length} valor${filtrado.atipicas.length === 1 ? "" : "es"} imposible${filtrado.atipicas.length === 1 ? "" : "s"} para su unidad
      queda${filtrado.atipicas.length === 1 ? "" : "n"} afuera de estos totales: se listan al final y en la pestaña Calidad, donde se corrigen.`);
  }
  if (filtrado.sinUnidad > 0) {
    avisos.push(`${filtrado.sinUnidad} valor${filtrado.sinUnidad === 1 ? "" : "es"} de criterios sin unidad declarada no se suma${filtrado.sinUnidad === 1 ? "" : "n"} en ningún total.`);
  }

  const cantidadMercaderia = r.mercaderia.total.toLocaleString("es-PY");
  // Faltante/sobrante en Gs de tareas que no son ni arqueo ni inventario (82 Aparceros): no van a
  // ninguna de las dos secciones, van aca con el resto de lo que no tiene grafico propio.
  const otrasMediciones = porCriterio(
    filtrado.validas.filter((m) => !CATEGORIAS_GS.includes(m.categoria) || origenGs(m) == null),
    [...CATEGORIAS_POR_CRITERIO, ...CATEGORIAS_GS], { mayores: TOPE_FILAS },
  );
  return `
    <p class="ejec-nota">Cuánto se detectó, en la unidad en que se carga la evidencia de cada criterio.
      Faltante y sobrante se muestran por separado: no se compensan. Solo cuentan los criterios con evidencia mayor a 0.</p>
    ${avisos.length > 0 ? `<p class="ejec-nota magnitud-aviso">${avisos.join(" ")}</p>` : ""}
    <div class="tiles tiles--montos">
      ${ORIGENES_GS.map((o) => [FALTANTE, SOBRANTE].map((lado) => {
        const c = rOrigen[o.clave][lado.clave];
        return tileHTML({
          valor: formatEvidencia(c.total), etiqueta: `Gs ${lado === FALTANTE ? "faltantes" : "sobrantes"} en ${o.corto}`,
          detalle: registros(c.eventos), muestra: lado.clase,
        });
      }).join("")).join("")}
      ${tileHTML({ valor: r.incumplimiento.total.toLocaleString("es-PY"), etiqueta: "Incumplimientos de procedimiento", detalle: registros(r.incumplimiento.eventos) })}
      ${tileHTML({ valor: cantidadMercaderia, etiqueta: "Unidades de mercadería con diferencia", detalle: `Faltantes, sobrantes, averiados e invertidos, ${registros(r.mercaderia.eventos)}` })}
      ${tileHTML({ valor: r.vencidos.total.toLocaleString("es-PY"), etiqueta: "Productos vencidos detectados", detalle: registros(r.vencidos.eventos) })}
    </div>
    ${ORIGENES_GS.map(seccionGs).join("")}
    <section class="panel">
    <h2>Incumplimientos de procedimiento</h2>
    <p class="ejec-nota">Suma de los incumplimientos de procedimiento registrados. Pasá el mouse por una barra
      para ver en cuántas ejecuciones se midieron y el promedio por ejecución.</p>
    <div class="magnitud-pares">
      ${seccionIncumplimientos("Incumplimientos por sucursal", porSucursal.med, porSucursal.ejec, {
        campo: "sucursal_clave", idPrefijo: "mg-inc-suc", activo: porSucursal.activo, tabla,
        etiquetaDe: (f) => String(f.clave),
      })}
      ${seccionIncumplimientos("Incumplimientos por tarea", porTarea.med, porTarea.ejec, {
        campo: "cod", idPrefijo: "mg-inc-cod", activo: porTarea.activo, tabla,
        etiquetaDe: etiquetaTarea,
      })}
    </div>
    <h3>Mayores incumplimientos de procedimiento</h3>
    ${tablaIncumplimientos(eventosTop(filtrado.validas, ["incumplimiento"], TOPE_FILAS))}
    </section>
    <section class="panel">
    <h2>Otras mediciones, por criterio</h2>
    <p class="ejec-nota">Lo que no se puede sumar entre sí porque cada criterio se mide en su propia unidad
      (unidades, casos, kg, días), y los montos en Gs que no son faltantes ni sobrantes (saldos de conciliación, pérdida real, faltantes y sobrantes de tareas que no son arqueos ni inventarios, como Aparceros).</p>
    ${tablaPorCriterio(otrasMediciones)}
    <h3>Mayores registros de las otras mediciones, por criterio</h3>
    <p class="ejec-nota">Abrí un criterio para ver de dónde salió su total. Cada uno se compara solo
      consigo mismo, porque se mide en su propia unidad.</p>
    ${otrasMediciones.length === 0 ? `<p class="estado-vacio">No hay otras mediciones para esta selección.</p>` : mayoresPorCriterio(otrasMediciones)}
    </section>
    ${detalleAtipicas(filtrado.atipicas)}
  `;
}
