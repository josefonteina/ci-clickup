import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
} from "./metrics.js";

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

  container.innerHTML = `
    <div class="resumen-general">
      <p class="porcentaje-general">${general.porcentaje === null ? "Sin datos aún" : general.porcentaje + "%"}</p>
      <p>${general.cumplidas} de ${general.esperadas} instancias cumplidas</p>
    </div>
    <div class="chips">
      <span class="badge-alto">Alto: ${clasificaciones.alto}</span>
      <span class="badge-medio">Medio: ${clasificaciones.medio}</span>
      <span class="badge-bajo">Bajo: ${clasificaciones.bajo}</span>
    </div>
    <h2>Tareas de baja frecuencia</h2>
    ${bajaFrecuencia.length === 0
      ? "<p>No hay tareas para esta selección.</p>"
      : `<table><thead><tr><th>Código</th><th>Nombre</th><th>Estado</th><th>Vencimiento</th></tr></thead><tbody>
          ${bajaFrecuencia.map((t) => `
            <tr>
              <td>${t.cod}</td><td>${t.nombre}</td>
              <td class="badge-${t.estado}">${t.estado.replace("_", " ")}</td>
              <td>${t.due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(t.due_date)) : "—"}</td>
            </tr>`).join("")}
         </tbody></table>`}
  `;
}

export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const grupos = agruparYCalcular(filtradas, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
  const porCodigo = agruparYCalcular(filtradas, "cod")
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";
  const frecuenciaDe = (cod) => filtradas.find((i) => i.cod === cod)?.frecuencia ?? "";

  container.innerHTML = `
    ${grupos.length === 0 ? "<p>No hay tareas para esta selección.</p>" : `
      <table><thead><tr><th>${agruparPor === "area" ? "Área de Control" : "Frecuencia"}</th><th>Esperadas</th><th>Cumplidas</th><th>%</th></tr></thead><tbody>
        ${grupos.map((g) => `
          <tr class="badge-${clasificar(g.porcentaje)}">
            <td>${g[agruparPor]}</td><td>${g.esperadas}</td><td>${g.cumplidas}</td>
            <td>${g.porcentaje === null ? "Sin datos aún" : g.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table>`}
    <h3>Por Código de Tarea</h3>
    ${porCodigo.length === 0 ? "<p>No hay tareas para esta selección.</p>" : `
      <table><thead><tr><th>Código</th><th>Nombre</th><th>Área</th><th>Frecuencia</th><th>Esperadas</th><th>Cumplidas</th><th>%</th></tr></thead><tbody>
        ${porCodigo.map((c) => `
          <tr class="badge-${clasificar(c.porcentaje)}">
            <td>${c.cod}</td><td>${nombreDe(c.cod)}</td><td>${areaDe(c.cod)}</td><td>${frecuenciaDe(c.cod)}</td>
            <td>${c.esperadas}</td><td>${c.cumplidas}</td>
            <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table>`}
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
