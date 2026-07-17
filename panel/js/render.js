import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML } from "./charts.js";

export function renderResumen(container, instances, { ventana, anio, mes }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const general = calcularCumplimiento(filtradas);
  const porCodigo = agruparYCalcular(filtradas, "cod");
  const clasificaciones = { alto: 0, medio: 0, bajo: 0 };
  for (const c of porCodigo) {
    const clase = clasificar(c.porcentaje);
    if (clase !== "sin_datos") clasificaciones[clase]++;
  }
  const bajaFrecuencia = tareasBajaFrecuencia(instances, ventana);
  const clasificacionGeneral = clasificar(general.porcentaje);

  const columnas = [
    { estado: "vencida", titulo: "Vencidas" },
    { estado: "en_plazo", titulo: "En plazo" },
    { estado: "cumplida", titulo: "Cumplidas" },
  ];

  container.innerHTML = `
    <div class="card kpi-hero">
      ${donutSVG({ porcentaje: general.porcentaje, clasificacion: clasificacionGeneral })}
      <p class="kpi-detalle">${general.porcentaje === null ? "Sin datos aún" : `${general.cumplidas} de ${general.esperadas} instancias cumplidas`}</p>
    </div>
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose">Alto: ${clasificaciones.alto}</button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose">Medio: ${clasificaciones.medio}</button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose">Bajo: ${clasificaciones.bajo}</button>
    </div>
    <h2>Tareas de baja frecuencia</h2>
    ${bajaFrecuencia.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="kanban">
        ${columnas.map((col) => `
          <div class="kanban-columna">
            <h3 class="badge-${col.estado}">${col.titulo}</h3>
            ${bajaFrecuencia.filter((t) => t.estado === col.estado).map((t) => `
              <div class="card kanban-tarjeta">
                <p class="kanban-cod">Tarea ${t.cod}</p>
                <p class="kanban-nombre">${t.nombre}</p>
                <p class="kanban-fecha">${t.due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(t.due_date)) : "—"}</p>
              </div>`).join("") || `<p class="estado-vacio">—</p>`}
          </div>`).join("")}
      </div>`}
  `;
}

function encabezadoOrdenable(campo, texto, orden) {
  const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th data-orden="${campo}" role="button" tabindex="0">${texto}${indicador}</th>`;
}

function aplicarFiltroActivo(rows, filtro, tabEsperado) {
  if (!filtro || filtro.tab !== tabEsperado) return rows;
  if (filtro.campo === "clasificacion") {
    return rows.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }
  return rows.filter((r) => String(r[filtro.campo]) === String(filtro.valor));
}

export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor, filtro, orden, busqueda }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const grupos = agruparYCalcular(filtradas, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";
  const frecuenciaDe = (cod) => filtradas.find((i) => i.cod === cod)?.frecuencia ?? "";

  let porCodigo = agruparYCalcular(filtradas, "cod")
    .map((c) => ({ ...c, nombre: nombreDe(c.cod), area: areaDe(c.cod), frecuencia: frecuenciaDe(c.cod) }));

  porCodigo = aplicarFiltroActivo(porCodigo, filtro, "desglose");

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

  container.innerHTML = `
    <div class="toggle" id="toggle-agrupar" role="group" aria-label="Agrupar por">
      <button type="button" class="toggle-btn${agruparPor === "area" ? " toggle-activo" : ""}" data-agrupar-por="area">Área de Control</button>
      <button type="button" class="toggle-btn${agruparPor === "frecuencia" ? " toggle-activo" : ""}" data-agrupar-por="frecuencia">Frecuencia</button>
    </div>
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${filtro.valor} <button data-limpiar-filtro>✕</button></div>` : ""}
    <div class="grafico-barras">
      ${grupos.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` :
        grupos.map((g) => barraHorizontalHTML({
          id: `grupo-${g[agruparPor]}`,
          label: g[agruparPor],
          porcentaje: g.porcentaje,
          color: clasificar(g.porcentaje),
          filtroCampo: agruparPor,
          filtroValor: g[agruparPor],
          activa: filtro && filtro.tab === "desglose" && filtro.campo === agruparPor && String(filtro.valor) === String(g[agruparPor]),
        })).join("")}
    </div>
    <h3>Por Código de Tarea</h3>
    <input type="search" id="desglose-buscador" placeholder="Buscar por código o nombre" value="${busqueda ?? ""}" />
    ${porCodigo.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("area", "Área", orden)}
        ${encabezadoOrdenable("frecuencia", "Frecuencia", orden)}
        ${encabezadoOrdenable("esperadas", "Esperadas", orden)}
        ${encabezadoOrdenable("cumplidas", "Cumplidas", orden)}
        ${encabezadoOrdenable("porcentaje", "%", orden)}
      </tr></thead><tbody>
        ${porCodigo.map((c) => `
          <tr class="fila-${clasificar(c.porcentaje)}">
            <td>${c.cod}</td><td>${c.nombre}</td><td>${c.area}</td><td>${c.frecuencia}</td>
            <td>${c.esperadas}</td><td>${c.cumplidas}</td>
            <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}

function tablaRanking(titulo, ranking, campo, labelField) {
  if (ranking.length === 0) return `<h3>${titulo}</h3><p>No hay anomalías para esta selección.</p>`;
  return `
    <h3>${titulo}</h3>
    <table><thead><tr><th>${labelField ? "Nombre" : campo}</th><th>Anomalías</th></tr></thead><tbody>
      ${ranking.map((r) => `<tr><td>${labelField ? r[labelField] : r[campo]}</td><td>${r.count}</td></tr>`).join("")}
    </tbody></table>`;
}

export function renderAnomalias(container, instances, { ventana, anio, mes }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const anomalias = anomaliasDe(filtradas);
  const porArea = rankingAnomalias(anomalias, "area");
  const porCodigo = rankingAnomalias(anomalias, "cod", "nombre");
  const porCriterio = rankingAnomalias(anomalias, "criterio");

  container.innerHTML = `
    <div class="rankings">
      ${tablaRanking("Por Área de Control", porArea, "area")}
      ${tablaRanking("Por Código de Tarea", porCodigo, "cod", "nombre")}
      ${tablaRanking("Por Criterio", porCriterio, "criterio")}
    </div>
    <h3>Detalle</h3>
    ${anomalias.length === 0 ? "<p>No hay anomalías para esta selección.</p>" : `
      <table><thead><tr><th>Empresa</th><th>Sucursal</th><th>Código</th><th>Nombre</th><th>Período</th><th>Criterio</th><th>Evidencia</th><th>Comentario</th></tr></thead><tbody>
        ${anomalias.map((a) => `
          <tr>
            <td>${a.empresa}</td><td>${a.sucursal}</td><td>${a.cod}</td><td>${a.nombre}</td>
            <td>${a.periodo}</td><td>${a.criterio}</td><td>${a.evidencia ?? ""}</td><td>${a.comentario ?? ""}</td>
          </tr>`).join("")}
      </tbody></table>`}
  `;
}
