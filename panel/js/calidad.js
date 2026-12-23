// panel/js/calidad.js
// Pestaña Calidad: los registros donde el campo "5 RESULTADO" y el checklist CRITERIOS no
// coinciden, mas los que quedaron sin responsable. No son anomalias -- son registros mal
// cargados, y cada uno hay que ir a corregirlo a ClickUp.
//
// Vive aparte de render.js (que ya concentra cinco renders) siguiendo el precedente de
// ejecutivo.js. Igual que el resto, SOLO escribe container.innerHTML: nunca toca document, por
// eso se puede testear con `const container = {}` sin jsdom.
import { inconsistenciasDeCarga, resumenInconsistencias, filtrarPorVentanaSinFrecuencia } from "./metrics.js";
import { escapeHtml } from "./charts.js";

const PROBLEMAS = [
  {
    clave: "declara_con_sin_criterio",
    etiqueta: "Declara CON ANOMALÍAS sin criterio tildado",
    detalle: "La anomalía no se ve en ninguna parte del panel",
    campoResumen: "declaraConSinCriterio",
    clase: "bajo",
  },
  {
    clave: "anomalia_sin_evidencia",
    etiqueta: "Anomalía sin evidencia cargada",
    // "medio" y no "bajo": la anomalía sí se ve en el panel, lo que falta es cuánto se revisó.
    // El rojo queda para el caso en que la anomalía no se ve en ninguna parte.
    // El detalle dice el alcance porque explica un 0 que sorprende: una anomalia con evidencia 0
    // cuyo RESULTADO dice SIN ANOMALIAS no se cuenta aca, sale como contradiccion (tile de al
    // lado). Sin esta linea, el tile parece estar en 0 cuando en Anomalias se ven filas con 0.
    detalle: "Declara CON ANOMALÍAS y el criterio quedó en 0",
    campoResumen: "anomaliaSinEvidencia",
    clase: "medio",
  },
  {
    clave: "declara_sin_con_criterio",
    etiqueta: "Declara SIN ANOMALÍAS con criterio tildado",
    detalle: "Aparece como anomalía contradiciendo al auditor",
    campoResumen: "declaraSinConCriterio",
    clase: "medio",
  },
  {
    clave: "sin_resultado",
    etiqueta: "Cerrada sin cargar 5 RESULTADO",
    detalle: "Solo cuenta las EJECUTADO",
    campoResumen: "sinResultado",
    clase: "medio",
  },
  {
    clave: "evidencia_atipica",
    etiqueta: "Evidencia con un valor imposible",
    // Medio y no bajo: la anomalia se ve, lo que esta mal es el numero. Pero ese numero queda
    // afuera de los totales de Gs/unidades de la vista Magnitud de Anomalias, asi que mientras no
    // se corrija esos totales estan incompletos.
    detalle: "Queda afuera de los totales de Magnitud",
    campoResumen: "evidenciaAtipica",
    clase: "medio",
  },
  {
    clave: "sin_responsable",
    etiqueta: "Sin responsable asignado",
    detalle: "Síntoma del fallo silencioso de asignación",
    campoResumen: "sinResponsable",
    clase: "destaque",
  },
];

const ETIQUETA_PROBLEMA = Object.fromEntries(PROBLEMAS.map((p) => [p.clave, p.etiqueta]));

function tileHTML(p, valor, activo) {
  return `<div class="card tile tile-${p.clase} tile-clickeable${activo ? " tile-activo" : ""}"
    role="button" tabindex="0" data-calidad-problema="${p.clave}"
    aria-pressed="${activo}">
    <span class="tile-valor">${valor}</span>
    <span class="tile-etiqueta">${escapeHtml(p.etiqueta)}</span>
    <span class="tile-detalle">${escapeHtml(p.detalle)}</span>
  </div>`;
}

function encabezadoOrdenable(campo, texto, orden) {
  const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th data-orden="${campo}" role="button" tabindex="0" scope="col">${texto}${indicador}</th>`;
}

function filaHTML(f) {
  return `<tr>
    <td data-etiqueta="Empresa">${escapeHtml(f.empresa)}</td>
    <td data-etiqueta="Sucursal">${escapeHtml(f.sucursal)}</td>
    <td data-etiqueta="Sector">${escapeHtml(f.sector_lista)}</td>
    <td class="tarjeta-titulo">Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td data-etiqueta="Período">${escapeHtml(f.periodo)}</td>
    <td class="tarjeta-primero">${escapeHtml(ETIQUETA_PROBLEMA[f.problema] ?? f.problema)}</td>
    <td data-etiqueta="Declarado">${escapeHtml(f.declarado || "—")}</td>
    <td data-etiqueta="Criterios tildados">${f.criteriosTildados.length === 0 ? "—" : escapeHtml(f.criteriosTildados.join(", "))}</td>
    <td data-etiqueta="Responsable">${escapeHtml(f.responsable || "—")}</td>
  </tr>`;
}

// `tabla` (unidades_evidencia del snapshot) y `referencia` (todas las instancias del año) solo los
// usa el detector evidencia_atipica: la unidad de cada criterio y las medianas contra las que se
// juzga un valor salen del año entero, no del recorte en pantalla.
export function renderCalidad(container, instances, {
  ventana, anio, mes, fecha, orden, busqueda, filtroProblema, tabla = null, referencia = instances,
}) {
  // Acotada al periodo en pantalla, igual que las otras seis pestañas. Sin frecuencia (la variante
  // "SinFrecuencia") por el mismo motivo que las secciones operativas del Ejecutivo: un registro
  // mal cargado lo esta igual sea Mensual o Diario, y filtrar por frecuencia escondería una
  // Mensual mal cargada al mirar una quincena. Para ver el acumulado, la ventana "Año".
  const delPeriodo = filtrarPorVentanaSinFrecuencia(instances, { ventana, anio, mes, fecha });
  const resumen = resumenInconsistencias(delPeriodo, { tabla, referencia });
  let filas = inconsistenciasDeCarga(delPeriodo, { tabla, referencia });

  if (filtroProblema) filas = filas.filter((f) => f.problema === filtroProblema);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    filas = filas.filter((f) =>
      String(f.cod).includes(q) ||
      f.nombre.toLowerCase().includes(q) ||
      f.sucursal.toLowerCase().includes(q) ||
      f.empresa.toLowerCase().includes(q));
  }

  if (orden) {
    const { campo, dir } = orden;
    filas = [...filas].sort((a, b) => {
      const va = a[campo] ?? "", vb = b[campo] ?? "";
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  const tiles = PROBLEMAS
    .map((p) => tileHTML(p, resumen[p.campoResumen], filtroProblema === p.clave))
    .join("");

  container.innerHTML = `
    <p class="ejec-nota">Registros donde el campo <strong>5 RESULTADO</strong> y el checklist
      CRITERIOS no coinciden, con una evidencia imposible para su unidad, o que quedaron sin responsable. No afectan el % de cumplimiento ni
      el conteo de anomalías: son cargas que hay que corregir en ClickUp.
      Solo del período en pantalla — para ver el acumulado, elegí la ventana «Año».</p>
    <div class="tiles">${tiles}</div>
    ${resumen.total === 0
      ? `<p class="estado-vacio">No se detectaron problemas de carga en esta selección.</p>`
      : `
        <section class="panel">
        <div class="panel-encabezado">
        <h2>Detalle</h2>
        <input type="search" id="calidad-buscador" placeholder="Buscar por código, nombre, sucursal o empresa" value="${escapeHtml(busqueda ?? "")}" />
        </div>
        ${filtroProblema ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(ETIQUETA_PROBLEMA[filtroProblema] ?? filtroProblema)} <button data-limpiar-filtro aria-label="Quitar filtro">✕</button></div>` : ""}
        ${filas.length === 0 ? `<p class="estado-vacio">No hay registros para esta selección.</p>` : `
          <div class="tabla-scroll"><table class="tabla-tarjetas"><thead><tr>
            ${encabezadoOrdenable("empresa", "Empresa", orden)}
            ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
            ${encabezadoOrdenable("sector_lista", "Sector", orden)}
            ${encabezadoOrdenable("cod", "Tarea", orden)}
            ${encabezadoOrdenable("periodo", "Período", orden)}
            ${encabezadoOrdenable("problema", "Problema", orden)}
            ${encabezadoOrdenable("declarado", "Declarado", orden)}
            <th scope="col">Criterios tildados</th>
            ${encabezadoOrdenable("responsable", "Responsable", orden)}
          </tr></thead><tbody>${filas.map(filaHTML).join("")}</tbody></table></div>`}
        </section>`}
  `;
}
