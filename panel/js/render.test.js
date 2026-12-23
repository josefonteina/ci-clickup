import { test } from "node:test";
import assert from "node:assert/strict";
import { renderResumen, renderDesglose, renderAnomalias, renderEvolucion, etiquetaPeriodo, rangoPeriodoTexto, chipsGlobalesHTML, etiquetaCortaPeriodo } from "./render.js";

// El due_date sigue al start_date cuando un test lo mueve para ubicar la instancia en un mes:
// desde el 2026-09-07 tanto la ventana del panel como las columnas de mes de Evolucion bucketean
// por due_date (ver rangoDeVentana en metrics.js), asi que un due fijo mandaria la instancia a
// otro mes y su fila desapareceria de la vista. Un due_date explicito en el override sigue
// ganando (lo usan las que tienen que quedar en plazo, con fecha futura).
function instanciaBase(over = {}) {
  const start_date = over.start_date ?? "2026-07-01";
  return {
    cod: 1, nombre: "Tarea", area: "AREA1", frecuencia: "Mensual",
    sucursal: "A", sector_lista: "S1", responsable: "R1",
    status_type: "open", due_date: start_date, date_closed: null,
    start_date, periodo: "Julio 2026", criterios: [],
    ...over,
  };
}

test("renderDesglose: el grafico agrupado respeta el filtro heredado de Resumen (sucursal)", () => {
  const instances = [
    instanciaBase({ cod: 1, sucursal: "A", status_type: "closed", date_closed: "2020-01-02" }),
    instanciaBase({ cod: 2, sucursal: "B", status_type: "open" }),
  ];
  const container = {};
  renderDesglose(container, instances, {
    ventana: "mes", anio: 2026, mes: 7, agruparPor: "area",
    filtro: { tab: "desglose", campo: "sucursal", valor: "A" },
    orden: null, busqueda: "", desgloseExpandido: new Set(), periodosExpandido: new Set(),
  });
  const match = container.innerHTML.match(/id="grupo-AREA1"[^]*?barra-valor">([^<]*)</);
  assert.ok(match, "no se encontro la barra del grupo AREA1");
  assert.equal(match[1], "100%");
});

test("renderDesglose: si el filtro agrupa por el mismo campo que agruparPor, no colapsa el grafico a un solo grupo", () => {
  const instances = [
    instanciaBase({ cod: 1, sucursal: "A", status_type: "closed", date_closed: "2020-01-02" }),
    instanciaBase({ cod: 2, sucursal: "B", status_type: "open" }),
  ];
  const container = {};
  renderDesglose(container, instances, {
    ventana: "mes", anio: 2026, mes: 7, agruparPor: "sucursal",
    filtro: { tab: "desglose", campo: "sucursal", valor: "A" },
    orden: null, busqueda: "", desgloseExpandido: new Set(), periodosExpandido: new Set(),
  });
  assert.match(container.innerHTML, /id="grupo-A"/);
  assert.match(container.innerHTML, /id="grupo-B"/);
});

test("renderDesglose: no incluye la vieja seccion 'Evolución mensual' ni graficos de barra vertical (removidos al agregar la pestaña Evolución)", () => {
  const instances = [
    instanciaBase({ cod: 1, sucursal: "A", status_type: "closed", date_closed: "2020-01-02" }),
  ];
  const container = {};
  renderDesglose(container, instances, {
    ventana: "mes", anio: 2026, mes: 7, agruparPor: "area",
    filtro: null, orden: null, busqueda: "", desgloseExpandido: new Set(), periodosExpandido: new Set(),
  });
  assert.doesNotMatch(container.innerHTML, /Evolución mensual/);
  assert.doesNotMatch(container.innerHTML, /barra-vertical/);
});

test("renderDesglose: cada fila de codigo trae sus minicolumnas de tendencia", () => {
  const container = {};
  const inst = (mes, cerrada) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: `M${mes}`, responsable: "R1",
    start_date: `2026-0${mes}-01T00:00:00Z`, due_date: `2026-0${mes}-28T00:00:00Z`,
    status_type: cerrada ? "closed" : "open", status: cerrada ? "ejecutado" : "pendiente",
    date_closed: cerrada ? `2026-0${mes}-20T00:00:00Z` : null, criterios: [], comentario: "",
  });
  renderDesglose(container, [inst(7, true), inst(8, false)], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "area", filtro: null, orden: null, busqueda: "",
  });
  assert.match(container.innerHTML, /class="mini"/);
});

test("renderDesglose: la tabla de codigos tiene 8 columnas", () => {
  const container = {};
  renderDesglose(container, [{
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  }], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
        agruparPor: "area", filtro: null, orden: null, busqueda: "" });
  // /<th[\s>]/ y no /<th[^>]*>/: el segundo tambien matchea <thead>, asi que contaba 8 con
  // 7 columnas reales y paso en falso antes de que existiera la octava.
  const encabezados = container.innerHTML.match(/<th[\s>]/g) || [];
  assert.equal(encabezados.length, 8);
});

test("renderDesglose: los colspan de las filas expandidas suman 8 columnas", () => {
  const container = {};
  const base = {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  };
  renderDesglose(container, [base], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "area", filtro: null, orden: null, busqueda: "",
    desgloseExpandido: new Set([7]), periodosExpandido: new Set(["7::E1::S1::SEC"]),
  });
  // Ancho acumulado antes de cada celda: así se ve en qué columna cae, no solo que el total dé 8
  // (con colspan=4 daba 8 igual, pero "Esperadas" caía debajo de "Cumplidas").
  const columnas = (clase) => {
    const fila = container.innerHTML.match(new RegExp(`<tr class="${clase}[\\s\\S]*?</tr>`))[0];
    let col = 0;
    const celdas = [...fila.matchAll(/<td([^>]*)>/g)].map(([, attrs]) => {
      const inicio = col;
      col += Number(attrs.match(/colspan="(\d+)"/)?.[1] ?? 1);
      return { inicio, num: attrs.includes('class="num"') };
    });
    return { total: col, num: celdas.filter((c) => c.num).map((c) => c.inicio) };
  };
  // Esperadas, Cumplidas y % son las columnas 4, 5 y 6 (desde 0).
  assert.deepEqual(columnas("fila-detalle-sucursal"), { total: 8, num: [4, 5, 6] });
  assert.equal(columnas("fila-periodos").total, 8);
});

test("renderDesglose: agrupa por tipo de tarea", () => {
  const container = {};
  const inst = (tipo, cod) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod, nombre: "T", tipo,
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  });
  renderDesglose(container, [inst("CAMPO", 1), inst("ANÁLISIS", 2)], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "tipo", filtro: null, orden: null, busqueda: "",
  });
  assert.match(container.innerHTML, /CAMPO/);
  assert.match(container.innerHTML, /ANÁLISIS/);
  assert.match(container.innerHTML, /data-agrupar-por="tipo"[^>]*class="[^"]*toggle-activo|toggle-activo[^"]*"[^>]*data-agrupar-por="tipo"/);
});

test("renderResumen: una tarea con sucursales en estados distintos aparece en ambas columnas del kanban", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7 });
  const ocurrencias = container.innerHTML.match(/data-toggle-expandir-baja data-cod="163"/g) || [];
  assert.equal(ocurrencias.length, 2);
});

test("renderResumen: sin expandir, la tarjeta de baja frecuencia no muestra el detalle por sucursal", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7 });
  assert.doesNotMatch(container.innerHTML, /kanban-detalle/);
});

test("renderResumen: al expandir la tarjeta de baja frecuencia en 'En plazo', solo muestra las sucursales en_plazo", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, bajaFrecuenciaExpandido: new Set([163]) });
  const seccionEnPlazo = container.innerHTML.split('badge-en_plazo">En plazo</h3>')[1].split('badge-cumplida">Cumplidas</h3>')[0];
  assert.match(seccionEnPlazo, /kanban-detalle[^]*?CDE/);
  assert.doesNotMatch(seccionEnPlazo, /MATRIZ/);
});

test("renderResumen: al expandir la tarjeta de baja frecuencia en 'Cumplidas', solo muestra las sucursales cumplidas", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, bajaFrecuenciaExpandido: new Set([163]) });
  const seccionCumplida = container.innerHTML.split('badge-cumplida">Cumplidas</h3>')[1];
  assert.match(seccionCumplida, /kanban-detalle[^]*?MATRIZ/);
  assert.doesNotMatch(seccionCumplida, /CDE/);
});

test("renderEvolucion: modo sucursal sin empresa seleccionada muestra estado vacio y el toggle sigue disponible", () => {
  const container = {};
  renderEvolucion(container, [], { empresa: "todas", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.match(container.innerHTML, /Elegí una empresa en el filtro/);
  assert.match(container.innerHTML, /data-evolucion-modo="empresa"/);
});

test("renderEvolucion: modo empresa muestra una fila por empresa con 12 celdas de mes mas la de promedio", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", start_date: "2026-02-05", status_type: "open", date_closed: null }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(container.innerHTML, />APOLO IMPORT SA</);
  assert.match(container.innerHTML, />NEOMARKET SA</);
  const filaApolo = container.innerHTML.split(">APOLO IMPORT SA<")[1].split("</tr>")[0];
  const celdas = filaApolo.match(/class="celda-mes"/g) || [];
  assert.equal(celdas.length, 13);
});

test("renderEvolucion: en modo empresa/sucursal/sector el nombre de fila es clickeable para drill-down (con su nivel de origen); en modo tarea (nivel hoja) no", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "SECTOR X", cod: 55, nombre: "Arqueo", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const contEmpresa = {};
  renderEvolucion(contEmpresa, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(contEmpresa.innerHTML, /data-evolucion-drill data-evolucion-drill-nivel="empresa" data-valor="APOLO IMPORT SA"/);

  const contSucursal = {};
  renderEvolucion(contSucursal, instances, { empresa: "APOLO IMPORT SA", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.match(contSucursal.innerHTML, /data-evolucion-drill data-evolucion-drill-nivel="sucursal" data-valor="CDE"/);

  const contSector = {};
  renderEvolucion(contSector, instances, { empresa: "APOLO IMPORT SA", sucursal: "CDE", anio: 2026, modo: "sector", busqueda: "" });
  assert.match(contSector.innerHTML, /data-evolucion-drill data-evolucion-drill-nivel="sector" data-valor="SECTOR X"/);

  const contTarea = {};
  renderEvolucion(contTarea, instances, { empresa: "APOLO IMPORT SA", sucursal: "CDE", sector: "SECTOR X", anio: 2026, modo: "tarea", busqueda: "" });
  assert.doesNotMatch(contTarea.innerHTML, /data-evolucion-drill/);
  assert.match(contTarea.innerHTML, />Tarea 55: Arqueo</);
});

test("renderEvolucion: modo sector sin sucursal elegida (o modo tarea sin sector) muestra estado vacio guiando al nivel anterior", () => {
  const contSector = {};
  renderEvolucion(contSector, [], { empresa: "APOLO IMPORT SA", sucursal: null, anio: 2026, modo: "sector", busqueda: "" });
  assert.match(contSector.innerHTML, /hacé clic en una sucursal/i);

  const contTarea = {};
  renderEvolucion(contTarea, [], { empresa: "APOLO IMPORT SA", sucursal: "CDE", sector: null, anio: 2026, modo: "tarea", busqueda: "" });
  assert.match(contTarea.innerHTML, /hacé clic en un sector/i);
});

test("renderEvolucion: modo sector solo incluye instancias de la empresa+sucursal activas, agrupadas por sector_lista", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "SECTOR X", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", sector_lista: "SECTOR Y", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "APOLO IMPORT SA", sucursal: "CDE", anio: 2026, modo: "sector", busqueda: "" });
  assert.match(container.innerHTML, />SECTOR X</);
  assert.doesNotMatch(container.innerHTML, /SECTOR Y/);
});

test("renderEvolucion: modo tarea solo incluye instancias del sector activo, mostrando 'Tarea {cod}: {nombre}'", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "SECTOR X", cod: 55, nombre: "Arqueo", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "SECTOR Y", cod: 99, nombre: "Otra", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "APOLO IMPORT SA", sucursal: "CDE", sector: "SECTOR X", anio: 2026, modo: "tarea", busqueda: "" });
  assert.match(container.innerHTML, />Tarea 55: Arqueo</);
  assert.doesNotMatch(container.innerHTML, /Otra/);
});

test("renderEvolucion: modo sucursal solo incluye instancias de la empresa activa", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", sucursal: "MATRIZ", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "APOLO IMPORT SA", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.match(container.innerHTML, />CDE</);
  assert.doesNotMatch(container.innerHTML, /MATRIZ/);
});

test("renderEvolucion: la busqueda filtra filas por nombre", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "neo" });
  assert.doesNotMatch(container.innerHTML, /APOLO IMPORT SA/);
  assert.match(container.innerHTML, /NEOMARKET SA/);
});

test("renderEvolucion: busqueda sin resultados muestra el mensaje 'Ningún resultado para...', no el mensaje generico de selección vacía", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "zzz-inexistente" });
  assert.match(container.innerHTML, /Ningún resultado para "zzz-inexistente"/);
  assert.doesNotMatch(container.innerHTML, /No hay tareas para esta selección\./);
});

test("renderEvolucion: sin busqueda y sin filas muestra el mensaje generico de selección vacía", () => {
  const container = {};
  renderEvolucion(container, [], { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(container.innerHTML, /No hay tareas para esta selección\./);
});

test("renderEvolucion: una instancia sin ninguna resuelta en el anio muestra celda sin datos (guion) en su mes", () => {
  // Todo el año en el futuro, no un due_date de 2099 colgado de un start de 2026: la matriz
  // filtra el año por due_date, asi que la instancia tiene que caer DENTRO del año que se
  // renderiza y a la vez no haber vencido -- de otro modo el caso "sin nada resuelto" depende
  // del reloj de la maquina.
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2099-03-05", due_date: "2099-03-31", status_type: "open", date_closed: null }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2099, modo: "empresa", busqueda: "" });
  assert.match(container.innerHTML, /celda-sindatos">—</);
});

test("etiquetaPeriodo: describe el periodo activo en texto legible por ventana", () => {
  assert.equal(etiquetaPeriodo("dia", "2026-08-20"), "20 de agosto 2026");
  assert.equal(etiquetaPeriodo("semana", "2026-08-20"), "Semana 34 2026");
  assert.equal(etiquetaPeriodo("quincena", "2026-08-20"), "2da Quincena de agosto 2026");
  assert.equal(etiquetaPeriodo("quincena", "2026-08-05"), "1ra Quincena de agosto 2026");
  assert.equal(etiquetaPeriodo("mes", "2026-08-20"), "Agosto 2026");
  assert.equal(etiquetaPeriodo("trimestre", "2026-08-20"), "3er Trimestre 2026");
  assert.equal(etiquetaPeriodo("anio", "2026-08-20"), "Año 2026");
});

// El numero de semana replica period_label() de renovar_tareas.py: semana ISO del lunes, pero AÑO
// CALENDARIO del lunes, no el año ISO. Los esperados se sacaron corriendo ese calculo en Python:
// si no coincidieran, la etiqueta del panel no diria lo mismo que el nombre de la tarea en ClickUp.
test("etiquetaPeriodo: la semana se nombra como en ClickUp, con cualquier dia de la semana", () => {
  // Los siete dias de la misma semana dan la misma etiqueta.
  for (const dia of ["2026-08-17", "2026-08-20", "2026-08-23"]) {
    assert.equal(etiquetaPeriodo("semana", dia), "Semana 34 2026");
  }
  assert.equal(etiquetaPeriodo("semana", "2026-09-01"), "Semana 36 2026");
});

test("etiquetaPeriodo: la semana que cruza el año usa el año calendario de su lunes", () => {
  // Lunes 28/12/2026: semana ISO 53, año 2026, aunque el domingo caiga en 2027.
  assert.equal(etiquetaPeriodo("semana", "2026-12-30"), "Semana 53 2026");
  // Lunes 29/12/2025: semana ISO 1, pero el año del lunes es 2025 (el año ISO seria 2026).
  assert.equal(etiquetaPeriodo("semana", "2026-01-01"), "Semana 1 2025");
});

test("rangoPeriodoTexto: dice de que fecha a que fecha abarca cada ventana", () => {
  assert.equal(rangoPeriodoTexto("semana", "2026-08-20"), "17/08 – 23/08/2026");
  assert.equal(rangoPeriodoTexto("quincena", "2026-08-21"), "16/08 – 31/08/2026");
  assert.equal(rangoPeriodoTexto("quincena", "2026-08-10"), "01/08 – 15/08/2026");
  assert.equal(rangoPeriodoTexto("mes", "2026-08-21"), "01/08 – 31/08/2026");
  assert.equal(rangoPeriodoTexto("trimestre", "2026-08-21"), "01/07 – 30/09/2026");
  assert.equal(rangoPeriodoTexto("anio", "2026-08-21"), "01/01 – 31/12/2026");
});

// El control de fecha ya ES ese dia exacto: repetirlo como rango de un dia solo agrega ruido.
test("rangoPeriodoTexto: la ventana de un dia no tiene rango que agregar", () => {
  assert.equal(rangoPeriodoTexto("dia", "2026-08-21"), "");
});

// Unico caso donde el año no se puede poner una sola vez al final: la semana ISO que arranca en
// diciembre y termina en enero del año siguiente.
test("rangoPeriodoTexto: una semana que cruza el año lleva el año en las dos puntas", () => {
  assert.equal(rangoPeriodoTexto("semana", "2026-12-30"), "28/12/2026 – 03/01/2027");
});

test("renderAnomalias: el pseudo-filtro periodoActual no acota las filas ni dibuja un chip", () => {
  const conAnomalia = instanciaBase({
    cod: 5, status_type: "closed", date_closed: "2026-07-02",
    criterios: [{ criterio: "Faltante", evidencia: 3, resuelto: true }],
  });
  const container = {};
  renderAnomalias(container, [conAnomalia], {
    ventana: "mes", anio: 2026, mes: 7,
    filtros: [{ campo: "periodoActual", valor: "todas" }], orden: null, busqueda: "", modo: "detalle",
  });
  assert.match(container.innerHTML, /Faltante/, "la anomalia debe seguir visible");
  assert.doesNotMatch(container.innerHTML, /chip-filtro-activo/, "no debe mostrar un chip para el pseudo-filtro");
});

test("renderAnomalias: un filtro real sigue acotando y dibuja su chip", () => {
  const base = (over) => instanciaBase({
    status_type: "closed", date_closed: "2026-07-02",
    criterios: [{ criterio: "Faltante", evidencia: 3, resuelto: true }], ...over,
  });
  const container = {};
  renderAnomalias(container, [base({ cod: 5, sucursal: "A" }), base({ cod: 6, sucursal: "B" })], {
    ventana: "mes", anio: 2026, mes: 7,
    filtros: [{ campo: "sucursal", valor: "A" }], orden: null, busqueda: "", modo: "detalle",
  });
  assert.match(container.innerHTML, /chip-filtro-activo/);
  assert.match(container.innerHTML, /data-etiqueta="Código">5<\/td>/, "la anomalia de la sucursal A debe estar");
  assert.doesNotMatch(container.innerHTML, /data-etiqueta="Código">6<\/td>/, "la de la sucursal B no");
});

test("chipsGlobalesHTML: muestra un chip por filtro global activo, con boton de quitar", () => {
  const html = chipsGlobalesHTML({ empresa: "NEOMARKET SA", sucursales: ["CDE"] });
  assert.match(html, /Empresa: NEOMARKET SA/);
  assert.match(html, /Sucursal: CDE/);
  assert.match(html, /data-limpiar-global="empresa"/);
  assert.match(html, /data-limpiar-global="sucursal"/);
});

test("chipsGlobalesHTML: sin filtros activos no dibuja ningun chip", () => {
  assert.equal(chipsGlobalesHTML({ empresa: "todas", sucursales: [] }), "");
});

test("chipsGlobalesHTML: solo empresa activa dibuja un solo chip", () => {
  const html = chipsGlobalesHTML({ empresa: "NEOMARKET SA", sucursales: [] });
  assert.match(html, /Empresa: NEOMARKET SA/);
  assert.doesNotMatch(html, /Sucursal:/);
});

test("chipsGlobalesHTML: escapa el nombre de empresa", () => {
  const html = chipsGlobalesHTML({ empresa: "<b>X</b>", sucursales: [] });
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>X<\/b>/);
});

test("chipsGlobalesHTML: dibuja un chip por cada sucursal elegida", () => {
  const html = chipsGlobalesHTML({ empresa: "todas", sucursales: ["CDE", "VE", "MATRIZ"] });
  assert.equal(html.match(/data-limpiar-global="sucursal"/g).length, 3);
  assert.match(html, /Sucursal: CDE/);
  assert.match(html, /Sucursal: VE/);
  assert.match(html, /Sucursal: MATRIZ/);
});

test("chipsGlobalesHTML: cada chip de sucursal lleva data-valor para poder quitar solo esa", () => {
  const html = chipsGlobalesHTML({ empresa: "todas", sucursales: ["CDE", "VE"] });
  assert.match(html, /data-valor="CDE"/);
  assert.match(html, /data-valor="VE"/);
});

test("chipsGlobalesHTML: escapa el nombre de sucursal, tambien dentro de data-valor", () => {
  const html = chipsGlobalesHTML({ empresa: "todas", sucursales: ['A"><b>X</b>'] });
  assert.doesNotMatch(html, /<b>X<\/b>/);
  assert.match(html, /&quot;/);
});

test("chipsGlobalesHTML: tolera sucursales ausente (undefined) sin lanzar", () => {
  assert.equal(chipsGlobalesHTML({ empresa: "todas" }), "");
});

test("renderAnomalias: en modo agrupadas muestra una fila por issue con ocurrencias y racha", () => {
  const container = {};
  const inst = (periodo, start, tuvo) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo, responsable: "R1",
    start_date: start, due_date: start, status_type: "closed", status: "ejecutado",
    date_closed: start, comentario: "", resultado: tuvo ? "CON ANOMALÍAS" : "SIN ANOMALÍAS",
    criterios: [{ criterio: "Faltante", resuelto: tuvo, evidencia: tuvo ? 4 : null }],
  });
  renderAnomalias(container, [
    inst("S1", "2026-08-03T00:00:00Z", true),
    inst("S2", "2026-08-10T00:00:00Z", true),
  ], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
       filtros: [], orden: null, busqueda: "", modo: "agrupadas" });
  assert.match(container.innerHTML, /class="tira"/);
  assert.match(container.innerHTML, /Faltante/);
  assert.doesNotMatch(container.innerHTML, /NaN/);
});

const instAnomalia = (criterio, evidencia, cod = 55, start = "2026-08-03T00:00:00Z") => ({
  empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod, nombre: `T${cod}`,
  area: "TESORERIA", frecuencia: "Semanal", periodo: start, responsable: "R1",
  start_date: start, due_date: start, status_type: "closed", status: "ejecutado",
  date_closed: start, comentario: "", resultado: "CON ANOMALÍAS",
  criterios: [{ criterio, resuelto: true, evidencia }],
});

test("renderAnomalias: en modo agrupadas los encabezados son ordenables (incluida la evidencia)", () => {
  const container = {};
  renderAnomalias(container, [instAnomalia("Faltante", 5)], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    filtros: [], orden: null, busqueda: "", modo: "agrupadas" });
  // Modo detalle: la evidencia siempre fue ordenable. Modo agrupadas nacio sin ningun
  // data-orden, asi que la vista por defecto de la pestaña dejo de poder ordenarse.
  for (const campo of ["empresa", "sucursal", "cod", "criterio", "ocurrencias", "primera", "ultima", "ultimaEvidencia", "responsable"]) {
    assert.match(container.innerHTML, new RegExp(`data-orden="${campo}"`), `falta el orden por ${campo}`);
  }
});

test("renderAnomalias: en modo agrupadas ordena por la ultima evidencia, no solo por ocurrencias", () => {
  const datos = [instAnomalia("Faltante", 5, 1), instAnomalia("Sobrante", 100, 2), instAnomalia("Rotura", 40, 3)];
  const posiciones = (orden) => {
    const container = {};
    renderAnomalias(container, datos, { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
      filtros: [], orden, busqueda: "", modo: "agrupadas" });
    // Solo la tabla: los rankings de arriba tambien nombran cada criterio, con su propio orden.
    const tabla = container.innerHTML.slice(container.innerHTML.indexOf("Problemas recurrentes"));
    return ["Faltante", "Sobrante", "Rotura"].map((c) => tabla.indexOf(c));
  };
  const [f, s, r] = posiciones({ campo: "ultimaEvidencia", dir: "asc" });
  assert.ok(f < r && r < s, "asc deberia ir 5, 40, 100");
  const [f2, s2, r2] = posiciones({ campo: "ultimaEvidencia", dir: "desc" });
  assert.ok(s2 < r2 && r2 < f2, "desc deberia ir 100, 40, 5");
});

test("renderAnomalias: sin orden explicito manda el default de agruparAnomalias (ocurrencias desc)", () => {
  const inst = (criterio, start) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo: start, responsable: "R1",
    start_date: start, due_date: start, status_type: "closed", status: "ejecutado",
    date_closed: start, comentario: "", resultado: "CON ANOMALÍAS",
    criterios: [{ criterio, resuelto: true, evidencia: 1 }],
  });
  const container = {};
  renderAnomalias(container, [
    inst("Unico", "2026-08-01T00:00:00Z"),
    inst("Repetido", "2026-08-08T00:00:00Z"),
    inst("Repetido", "2026-08-15T00:00:00Z"),
  ], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
       filtros: [], orden: null, busqueda: "", modo: "agrupadas" });
  assert.ok(container.innerHTML.indexOf("Repetido") < container.innerHTML.indexOf("Unico"));
});

test("renderAnomalias: en modo detalle sigue mostrando la tabla fila por anomalia", () => {
  const container = {};
  renderAnomalias(container, [], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    filtros: [], orden: null, busqueda: "", modo: "detalle" });
  assert.match(container.innerHTML, /No hay anomalías para esta selección/);
});

test("renderAnomalias: el toggle marca el modo activo", () => {
  const container = {};
  renderAnomalias(container, [], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    filtros: [], orden: null, busqueda: "", modo: "detalle" });
  assert.match(container.innerHTML, /data-anomalias-modo="detalle"[^>]*class="[^"]*toggle-activo|toggle-activo[^"]*"[^>]*data-anomalias-modo="detalle"/);
});

// --- Tasa de anomalias en la pestaña Anomalias ------------------------------------------------

// Helper: `conAnom` ejecuciones con el criterio tildado sobre `total` ejecuciones de la sucursal.
const ejecuciones = (sucursal, total, conAnom, criterio = "Faltante") =>
  Array.from({ length: total }, (_, n) => ({
    empresa: "E1", sucursal, sector_lista: "SEC", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo: `P${n}`, responsable: "R1",
    start_date: `2026-08-${String(n + 1).padStart(2, "0")}T00:00:00Z`,
    due_date: `2026-08-${String(n + 1).padStart(2, "0")}T00:00:00Z`,
    date_closed: `2026-08-${String(n + 1).padStart(2, "0")}T00:00:00Z`,
    status_type: "closed", status: "ejecutado", comentario: "",
    resultado: n < conAnom ? "CON ANOMALÍAS" : "SIN ANOMALÍAS",
    criterios: [{ criterio, resuelto: n < conAnom, evidencia: n < conAnom ? 1 : null }],
  }));

const opcionesAnomalias = (over = {}) => ({
  ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
  filtros: [], orden: null, busqueda: "", modo: "agrupadas", ...over,
});

test("renderAnomalias: el toggle del ranking marca el modo activo", () => {
  const container = {};
  renderAnomalias(container, ejecuciones("S1", 4, 2), opcionesAnomalias({ rankingModo: "tasa" }));
  assert.match(container.innerHTML, /data-anomalias-ranking="tasa"[^>]*toggle-activo|toggle-activo[^"]*"[^>]*data-anomalias-ranking="tasa"/);
});

test("renderAnomalias: en modo tasa la barra muestra el % sobre las ejecuciones de esa sucursal", () => {
  const container = {};
  renderAnomalias(container, ejecuciones("S1", 20, 5), opcionesAnomalias({ rankingModo: "tasa" }));
  assert.match(container.innerHTML, /barra-valor">25%</);
});

// Lo que motivo todo el cambio: la sucursal con mas anomalias en bruto puede tener mejor tasa.
test("renderAnomalias: en modo tasa la sucursal de mas volumen puede quedar segunda", () => {
  const container = {};
  const instancias = [...ejecuciones("VOLUMEN", 40, 8), ...ejecuciones("TASA", 10, 4)];
  const primeraBarra = (rankingModo) => {
    renderAnomalias(container, instancias, opcionesAnomalias({ rankingModo }));
    const seccion = container.innerHTML.slice(container.innerHTML.indexOf("Por Sucursal"));
    return seccion.indexOf("VOLUMEN") < seccion.indexOf("TASA") ? "VOLUMEN" : "TASA";
  };
  assert.equal(primeraBarra("cantidad"), "VOLUMEN");
  assert.equal(primeraBarra("tasa"), "TASA");
});

test("renderAnomalias: el denominador por criterio son las ejecuciones que tienen ese criterio", () => {
  const container = {};
  // 10 ejecuciones con "Faltante" (2 tildadas) y 4 con "Rotura" (2 tildadas): en bruto empatan
  // en 2, pero la tasa las separa 20% vs 50%.
  const instancias = [...ejecuciones("S1", 10, 2, "Faltante"), ...ejecuciones("S2", 4, 2, "Rotura")];
  renderAnomalias(container, instancias, opcionesAnomalias({ rankingModo: "tasa" }));
  const seccion = container.innerHTML.slice(container.innerHTML.indexOf("Por Criterio"));
  assert.match(seccion, /barra-valor">20%</);
  assert.match(seccion, /barra-valor">50%</);
  // El denominador sigue estando, en el tooltip.
  assert.match(seccion, /data-tooltip="[^"]*2 de 10 ejecuciones[^"]*"/);
});

test("renderAnomalias: la tabla agrupada trae la tasa del issue, ordenable", () => {
  const container = {};
  renderAnomalias(container, ejecuciones("S1", 20, 5), opcionesAnomalias());
  const tabla = container.innerHTML.slice(container.innerHTML.indexOf("Problemas recurrentes"));
  assert.match(tabla, /data-orden="tasa"/);
  assert.match(tabla, /25%/);
});

test("renderAnomalias: sin ejecuciones cerradas la tabla agrupada no muestra NaN", () => {
  const container = {};
  const abierta = { ...ejecuciones("S1", 1, 1)[0], status_type: "open", status: "pendiente", date_closed: null };
  renderAnomalias(container, [abierta], opcionesAnomalias());
  assert.doesNotMatch(container.innerHTML, /NaN/);
});

// El nombre de sucursal sale del nombre de la List en ClickUp: cualquiera con acceso al
// workspace puede renombrarla. Dentro de un atributo sin escapar, una comilla cierra el title y
// lo que sigue se parsea como atributos (onmouseover=...). Todas las demas celdas de esa misma
// fila ya escapaban; la celda de Tasa nació sin hacerlo.
test("renderAnomalias: la celda de tasa escapa el nombre de sucursal dentro del title", () => {
  const container = {};
  const hostiles = ejecuciones('S" onmouseover="alert(1)', 4, 2);
  renderAnomalias(container, hostiles, opcionesAnomalias());
  assert.doesNotMatch(container.innerHTML, /onmouseover="alert/);
  assert.match(container.innerHTML, /&quot;/);
});

test("renderEvolucion: agrega el gráfico de cantidad de tareas por mes, con el mismo drill que el heatmap e incluyendo S/necesidad", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", due_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-05" }),
    instanciaBase({ empresa: "APOLO IMPORT SA", frecuencia: "S/necesidad", start_date: "2026-01-09", due_date: null, status_type: "open", date_closed: null }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  const grafico = container.innerHTML.split("evolucion-volumen")[1];
  assert.ok(grafico, "la tarjeta del gráfico tiene que estar");
  assert.match(grafico, /APOLO IMPORT SA · Enero: 2 instancias/, "la S/necesidad cuenta como tarea aunque no entre al %");
  assert.match(grafico, /data-evolucion-drill-nivel="empresa" data-valor="APOLO IMPORT SA"/);
});

test("renderEvolucion: en modo tarea el gráfico no ofrece drill (nivel hoja) y nombra las series como en el heatmap", () => {
  const instances = [instanciaBase({ empresa: "A", sucursal: "S", sector_lista: "X", cod: 55, nombre: "Arqueo", start_date: "2026-03-02", due_date: "2026-03-02" })];
  const container = {};
  renderEvolucion(container, instances, { empresa: "A", sucursal: "S", sector: "X", anio: 2026, modo: "tarea", busqueda: "" });
  const grafico = container.innerHTML.split("evolucion-volumen")[1];
  assert.match(grafico, /Tarea 55: Arqueo · Marzo: 1 instancia \(/);
  assert.doesNotMatch(grafico, /data-evolucion-drill/);
});

test("renderEvolucion: una serie oculta desde la leyenda llega apagada al gráfico", () => {
  const instances = [
    instanciaBase({ empresa: "A", start_date: "2026-01-05", due_date: "2026-01-05" }),
    instanciaBase({ empresa: "B", start_date: "2026-01-05", due_date: "2026-01-05" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "", seriesOcultas: new Set(["A"]) });
  assert.match(container.innerHTML, /data-evolucion-serie="A" aria-pressed="false"/);
  assert.doesNotMatch(container.innerHTML, /A · Enero/);
});

test("renderResumen: con varias empresas, una sucursal homónima no se mezcla en una sola barra", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-07-01" }),
    instanciaBase({ empresa: "DUCHEFF SA", sucursal: "MATRIZ", status_type: "open", due_date: "2026-07-01" }),
    instanciaBase({ empresa: "DUCHEFF SA", sucursal: "CDE", status_type: "closed", date_closed: "2026-07-01" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-15" });
  assert.match(container.innerHTML, /MATRIZ · APOLO IMPORT SA/);
  assert.match(container.innerHTML, /MATRIZ · DUCHEFF SA/);
  assert.match(container.innerHTML, /data-filtro-campo="sucursal_clave" data-filtro-valor="CDE"/, "un nombre único queda corto");
});

test("renderDesglose: un filtro sucursal_clave filtra solo la sucursal de esa empresa", () => {
  const instances = [
    instanciaBase({ cod: 1, empresa: "A", sucursal: "MATRIZ" }),
    instanciaBase({ cod: 2, empresa: "B", sucursal: "MATRIZ" }),
  ];
  const container = {};
  renderDesglose(container, instances, {
    ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-15", agruparPor: "area",
    filtro: { tab: "desglose", campo: "sucursal_clave", valor: "MATRIZ · A" },
    orden: null, busqueda: "", desgloseExpandido: new Set(), periodosExpandido: new Set(),
  });
  const tabla = container.innerHTML.split("Por código de tarea")[1];
  assert.match(tabla, /data-cod="1"|>1</);
  assert.doesNotMatch(tabla, /data-cod="2"/);
});

test("renderEvolucion: agrega el gráfico de tareas, con las mismas series que el de instancias", () => {
  const instances = [
    ...["2026-01-05", "2026-01-06", "2026-01-07"].map((d) => instanciaBase({ empresa: "A", sucursal: "S", cod: 1, frecuencia: "Diario", start_date: d, due_date: d })),
    instanciaBase({ empresa: "B", sucursal: "S", cod: 2, start_date: "2026-01-10", due_date: "2026-01-10" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  const [instancias, tareas] = container.innerHTML.split("evolucion-volumen--tareas");
  assert.match(instancias, /A · Enero: 3 instancias/);
  assert.match(tareas, /Cantidad de tareas por mes/);
  assert.match(tareas, /A · Enero: 1 tarea \(/, "la Diaria cuenta 1 tarea en el mes");
  const leyenda = (html) => [...html.matchAll(/data-evolucion-serie="([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(leyenda(tareas), leyenda(instancias), "mismas series y mismo orden = mismo color");
  assert.equal(leyenda(tareas).length, 2);
});

test("renderAnomalias: el modo magnitud muestra la vista de montos y conserva toggle y chips", () => {
  const container = {};
  const inst = instanciaBase({
    empresa: "E1", cod: 50, nombre: "Arqueos de Tesorería", status_type: "closed", status: "ejecutado",
    due_date: "2026-07-31", date_closed: "2026-07-30",
    criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 45000 }],
  });
  renderAnomalias(container, [inst], {
    ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-15",
    filtros: [{ campo: "cod", valor: "50" }], orden: null, busqueda: "",
    modo: "magnitud", rankingModo: "tasa",
    tabla: { grupos: { E1: "BOX" }, unidades: { "BOX|50|faltante": "gs" } },
  });
  assert.match(container.innerHTML, /data-anomalias-modo="magnitud"/);
  assert.match(container.innerHTML, /toggle-activo" data-anomalias-modo="magnitud"/);
  assert.match(container.innerHTML, /Tarea: 50/);
  assert.match(container.innerHTML, /<span class="tile-valor">45\.000<\/span>/);
  // No arrastra la tabla de "Problemas recurrentes" de las otras vistas.
  assert.doesNotMatch(container.innerHTML, /Problemas recurrentes/);
});

test("renderAnomalias: el chip de un filtro por sucursal_clave dice 'Sucursal', no el nombre del campo", () => {
  const container = {};
  renderAnomalias(container, [instanciaBase({
    status_type: "closed", date_closed: "2026-07-02",
    criterios: [{ criterio: "Faltante", evidencia: 3, resuelto: true }],
  })], {
    ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-15",
    filtros: [{ campo: "sucursal_clave", valor: "A" }], orden: null, busqueda: "", modo: "agrupadas",
  });
  assert.match(container.innerHTML, /chip-filtro-activo">Sucursal: A/);
  assert.doesNotMatch(container.innerHTML, /sucursal_clave:/);
});

test("etiquetaCortaPeriodo: nombre mínimo de cada ventana", () => {
  assert.equal(etiquetaCortaPeriodo("dia", "2026-12-05"), "5/12");
  assert.equal(etiquetaCortaPeriodo("semana", "2026-06-29"), "S27");
  assert.equal(etiquetaCortaPeriodo("quincena", "2026-12-16"), "2ª Dic");
  assert.equal(etiquetaCortaPeriodo("mes", "2026-12-01"), "Dic");
  assert.equal(etiquetaCortaPeriodo("trimestre", "2026-10-01"), "T4 26");
});

test("renderResumen: la matriz filtra Desglose por sucursal_clave y no repite el KPI general", () => {
  const container = {};
  const base = (empresa) => instanciaBase({ empresa, sucursal: "MATRIZ", area: "OP <x>", due_date: "2026-07-02T00:00:00Z" });
  renderResumen(container, [base("A"), base("B")], { ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-01" });
  assert.equal((container.innerHTML.match(/data-filtro-campo="sucursal_clave"/g) || []).length, 2);
  assert.match(container.innerHTML, /OP &lt;x&gt;/);
  assert.doesNotMatch(container.innerHTML, /class="donut/);
});

test("renderDesglose: la tendencia respeta el filtro de la fila (su última columna es el % de la tabla)", () => {
  const container = {};
  const base = (sucursal, cerrada) => instanciaBase({
    empresa: "A", sucursal, cod: 5, due_date: "2026-07-02T00:00:00Z",
    status_type: cerrada ? "closed" : "open", date_closed: cerrada ? "2026-07-01T00:00:00Z" : null,
  });
  renderDesglose(container, [base("UNO", true), base("DOS", false)], {
    ventana: "mes", anio: 2026, mes: 7, fecha: "2026-07-01", agruparPor: "area", orden: null, busqueda: "",
    filtro: { tab: "desglose", campo: "sucursal_clave", valor: "UNO" },
  });
  assert.match(container.innerHTML, /mini-barra--actual badge-alto" style="height: 100%"/);
});
