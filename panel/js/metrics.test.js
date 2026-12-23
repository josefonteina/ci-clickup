import { test } from "node:test";
import assert from "node:assert/strict";
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, filtrarInstanciasPorDia, filtrarInstanciasPorRango, rangoSemana, rangoQuincena, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros, toggleFiltro, diasAtraso, atrasoAgregado, atrasoAgregadoPorEstado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, tendenciaMensualComparativa, tendenciaMensualComparativaTarea, estadoPeriodo, periodosDeSucursal, sucursalesDeEmpresa, sectoresDeSucursal, resumenEstados, anioMesDe, rangoTrimestre, rangoDeVentana, filtrarPorVentana, filtrarPorVentanaSinFrecuencia, desplazarAncla, compararConPeriodoAnterior, serieDePeriodos, requiereAtencion, rankingEmpresasConDelta, rankingSucursalesConDelta, rangoCalendario, anclaAlCambiarVentana, bajaFrecuenciaVencida, claveNatural, agruparAnomalias, inconsistenciasDeCarga, resumenInconsistencias, histogramaCierre, ejecucionesPorGrupo, rankingAnomaliasConTasa, conteoMensualPorEntidad, sucursalesAmbiguas, conSucursalClave, coincideSucursalClave, serieTendencia, instanciasAlCorte, corteAnterior, proximosVencimientos, ritmoPeriodo, matrizSucursalArea } from "./metrics.js";

const NOW = new Date("2026-07-16T00:00:00Z");

test("isResuelta: cerrada cuenta como resuelta aunque no haya vencido", () => {
  const inst = { date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-20T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), true);
});

test("isResuelta: abierta y vencida cuenta como resuelta", () => {
  const inst = { date_closed: null, due_date: "2026-07-01T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), true);
});

test("isResuelta: abierta y no vencida NO cuenta como resuelta", () => {
  const inst = { date_closed: null, due_date: "2026-07-20T00:00:00Z" };
  assert.equal(isResuelta(inst, NOW), false);
});

test("isResuelta: sin due_date y sin cerrar NO cuenta como resuelta (caso S/necesidad)", () => {
  assert.equal(isResuelta({ date_closed: null, due_date: null }, NOW), false);
});

test("isCumplida: true solo si status_type es closed", () => {
  assert.equal(isCumplida({ status_type: "closed", status: "ejecutado" }), true);
  assert.equal(isCumplida({ status_type: "open", status: "pendiente" }), false);
  assert.equal(isCumplida({ status_type: "custom", status: "en ejecución" }), false);
});

test("isCumplida: NO EJECUTADO nunca cuenta como cumplida aunque su type sea closed", () => {
  assert.equal(isCumplida({ status_type: "closed", status: "no ejecutado" }), false);
});

test("isCumplida: instancia cerrada sin campo status (anterior a su agregado) sigue contando como cumplida", () => {
  assert.equal(isCumplida({ status_type: "closed" }), true);
});

test("isCumplida: variantes de mayusculas/espacios de 'no ejecutado' se excluyen igual", () => {
  assert.equal(isCumplida({ status_type: "closed", status: "NO EJECUTADO" }), false);
  assert.equal(isCumplida({ status_type: "closed", status: "  no ejecutado  " }), false);
  assert.equal(isCumplida({ status_type: "closed", status: "No Ejecutado" }), false);
});

test("calcularCumplimiento: pondera por instancias resueltas", () => {
  const instances = [
    { status_type: "closed", date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-10T23:59:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }, // no resuelta, se excluye
  ];
  const result = calcularCumplimiento(instances, NOW);
  assert.deepEqual(result, { esperadas: 2, cumplidas: 1, porcentaje: 50 });
});

test("calcularCumplimiento: sin instancias resueltas devuelve porcentaje null", () => {
  const instances = [{ status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }];
  assert.deepEqual(calcularCumplimiento(instances, NOW), { esperadas: 0, cumplidas: 0, porcentaje: null });
});

test("agruparYCalcular: agrupa por el campo dado y calcula % por grupo", () => {
  const instances = [
    { area: "TESORERÍA", status_type: "closed", date_closed: "2026-07-10T00:00:00Z", due_date: "2026-07-10T23:59:00Z" },
    { area: "TESORERÍA", status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
    { area: "LOGÍSTICA", status_type: "closed", date_closed: "2026-07-05T00:00:00Z", due_date: "2026-07-05T23:59:00Z" },
  ];
  const result = agruparYCalcular(instances, "area", NOW);
  assert.deepEqual(result.find((r) => r.area === "TESORERÍA"), { area: "TESORERÍA", esperadas: 2, cumplidas: 1, porcentaje: 50 });
  assert.deepEqual(result.find((r) => r.area === "LOGÍSTICA"), { area: "LOGÍSTICA", esperadas: 1, cumplidas: 1, porcentaje: 100 });
});

test("clasificar: bordes exactos de los umbrales", () => {
  assert.equal(clasificar(0), "bajo");
  assert.equal(clasificar(49), "bajo");
  assert.equal(clasificar(50), "medio");
  assert.equal(clasificar(79), "medio");
  assert.equal(clasificar(80), "alto");
  assert.equal(clasificar(100), "alto");
  assert.equal(clasificar(null), "sin_datos");
});

test("frecuenciasParaVentana: mes excluye Trimestral/Semestral/Anual", () => {
  assert.deepEqual(frecuenciasParaVentana("mes"), ["Diario", "Semanal", "Quincenal", "Mensual"]);
});

test("frecuenciasParaVentana: anio incluye Trimestral/Semestral/Anual, nunca S/necesidad", () => {
  const result = frecuenciasParaVentana("anio");
  assert.ok(result.includes("Trimestral"));
  assert.ok(result.includes("Anual"));
  assert.ok(!result.includes("S/necesidad"));
});

test("frecuenciasParaVentana: anio incluye Cuatrimestral", () => {
  assert.ok(frecuenciasParaVentana("anio").includes("Cuatrimestral"));
});

test("frecuenciasParaVentana: mes excluye Cuatrimestral", () => {
  assert.ok(!frecuenciasParaVentana("mes").includes("Cuatrimestral"));
});

test("filtrarInstanciasPorDia: filtra por due_date exacto (dia puntual, no mes/anio)", () => {
  const instances = [
    { cod: 1, due_date: "2026-08-07T23:59:00Z" }, // vence hoy
    { cod: 2, due_date: "2026-08-06T23:59:00Z" }, // vence ayer
    { cod: 3, due_date: "2026-08-07T05:00:00Z" }, // mismo dia, otra hora -- igual cuenta
  ];
  const resultado = filtrarInstanciasPorDia(instances, "2026-08-07");
  assert.deepEqual(resultado.map((i) => i.cod), [1, 3]);
});

test("filtrarInstanciasPorDia: instancia sin due_date (ej. S/necesidad) se excluye", () => {
  assert.deepEqual(filtrarInstanciasPorDia([{ cod: 1, due_date: null }], "2026-08-07"), []);
});

test("filtrarInstanciasPorRango: filtra por due_date dentro de [desde, hasta] inclusive", () => {
  const instances = [
    { cod: 1, due_date: "2026-08-02T23:59:00Z" }, // un dia antes del rango
    { cod: 2, due_date: "2026-08-03T00:00:00Z" }, // borde desde
    { cod: 3, due_date: "2026-08-06T12:00:00Z" }, // adentro
    { cod: 4, due_date: "2026-08-09T23:59:00Z" }, // borde hasta
    { cod: 5, due_date: "2026-08-10T00:00:00Z" }, // un dia despues del rango
  ];
  const resultado = filtrarInstanciasPorRango(instances, "2026-08-03", "2026-08-09");
  assert.deepEqual(resultado.map((i) => i.cod), [2, 3, 4]);
});

test("filtrarInstanciasPorRango: sin due_date cae de vuelta al start_date (S/necesidad)", () => {
  const instances = [
    { cod: 1, due_date: null, start_date: "2026-08-05T00:00:00Z" },
    { cod: 2, due_date: null, start_date: "2026-08-20T00:00:00Z" },
    { cod: 3, due_date: null, start_date: null },
  ];
  const resultado = filtrarInstanciasPorRango(instances, "2026-08-03", "2026-08-09");
  assert.deepEqual(resultado.map((i) => i.cod), [1]);
});

test("rangoSemana: devuelve la semana ISO lunes-domingo que contiene la fecha", () => {
  assert.deepEqual(rangoSemana("2026-08-07"), { desde: "2026-08-03", hasta: "2026-08-09" });
});

test("rangoQuincena: dia <= 15 da la primera quincena del mes", () => {
  assert.deepEqual(rangoQuincena("2026-08-07"), { desde: "2026-08-01", hasta: "2026-08-15" });
});

test("rangoQuincena: dia > 15 da la segunda quincena hasta el ultimo dia del mes (incluye meses cortos)", () => {
  assert.deepEqual(rangoQuincena("2026-08-20"), { desde: "2026-08-16", hasta: "2026-08-31" });
  assert.deepEqual(rangoQuincena("2026-02-20"), { desde: "2026-02-16", hasta: "2026-02-28" });
});




test("tareasBajaFrecuencia: Cuatrimestral se trata como baja frecuencia en ventana mes", () => {
  const instances = [
    { cod: 200, nombre: "Revision cuatrimestral", sucursal: "MATRIZ", frecuencia: "Cuatrimestral",
      start_date: "2026-05-01T00:00:00Z", due_date: "2026-08-31T23:59:59Z", status_type: "open" },
  ];
  const columnas = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = columnas.map((t) => t.cod);
  assert.ok(cods.includes(200));
  const entrada = columnas.find((t) => t.cod === 200);
  assert.equal(entrada.sucursales[0].estado, "en_plazo");
});

test("filtrarInstanciasParaVentana: ventana mes filtra por año y mes exactos", () => {
  const instances = [
    { frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z" },
    { frecuencia: "Diario", start_date: "2026-06-15T00:00:00Z" },   // otro mes
    { frecuencia: "Diario", start_date: "2025-07-15T00:00:00Z" },   // otro año
    { frecuencia: "Trimestral", start_date: "2026-07-01T00:00:00Z" }, // frecuencia excluida en vista mes
  ];
  const result = filtrarInstanciasParaVentana(instances, { ventana: "mes", anio: 2026, mes: 7 });
  assert.equal(result.length, 1);
  assert.equal(result[0].start_date, "2026-07-15T00:00:00Z");
});

test("filtrarInstanciasParaVentana: ventana anio incluye todo el año sin filtrar por mes", () => {
  const instances = [
    { frecuencia: "Trimestral", start_date: "2026-01-01T00:00:00Z" },
    { frecuencia: "Trimestral", start_date: "2025-01-01T00:00:00Z" }, // otro año
  ];
  const result = filtrarInstanciasParaVentana(instances, { ventana: "anio", anio: 2026 });
  assert.equal(result.length, 1);
});

test("filtrarInstanciasParaVentana: instancia sin start_date se excluye", () => {
  const result = filtrarInstanciasParaVentana(
    [{ frecuencia: "Diario", start_date: null }], { ventana: "mes", anio: 2026, mes: 7 },
  );
  assert.equal(result.length, 0);
});

test("filtrarInstanciasPorFecha: filtra solo por año/mes, sin excluir ninguna frecuencia (S/necesidad incluida)", () => {
  const instances = [
    { frecuencia: "S/necesidad", start_date: "2026-07-20T00:00:00Z" },
    { frecuencia: "S/necesidad", start_date: "2026-06-20T00:00:00Z" },   // otro mes
    { frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z" },
  ];
  const result = filtrarInstanciasPorFecha(instances, { ventana: "mes", anio: 2026, mes: 7 });
  assert.equal(result.length, 2);
  assert.ok(result.some((i) => i.frecuencia === "S/necesidad"));
});

test("filtrarInstanciasPorFecha: instancia sin start_date se excluye", () => {
  const result = filtrarInstanciasPorFecha(
    [{ frecuencia: "S/necesidad", start_date: null }], { ventana: "mes", anio: 2026, mes: 7 },
  );
  assert.equal(result.length, 0);
});

test("estadoBajaFrecuencia: cerrada es cumplida sin importar due_date", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "closed", due_date: "2026-01-01T00:00:00Z" }, NOW), "cumplida");
});

test("estadoBajaFrecuencia: abierta y vencida es vencida", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: "2026-07-01T00:00:00Z" }, NOW), "vencida");
});

test("estadoBajaFrecuencia: abierta y no vencida es en_plazo", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: "2026-12-31T00:00:00Z" }, NOW), "en_plazo");
});

test("estadoBajaFrecuencia: sin due_date (S/necesidad) abierta es en_plazo, nunca vencida", () => {
  assert.equal(estadoBajaFrecuencia({ status_type: "open", due_date: null }, NOW), "en_plazo");
});

test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual, pero NO S/necesidad ni Diario", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", sucursal: "MATRIZ", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", sucursal: "MATRIZ", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3]);   // ni la Diaria (cod 12) ni el Ad-hoc S/necesidad (cod 7) son de baja frecuencia aqui
  assert.deepEqual(result[0].sucursales, [{ empresa: undefined, sucursal: "MATRIZ", sector: undefined, estado: "en_plazo", due_date: "2026-12-31T00:00:00Z" }]);
});

test("tareasBajaFrecuencia: ventana anio no incluye ninguna frecuencia (Trimestral/Semestral/Anual ya entran al %, S/necesidad quedo fuera del panel)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", sucursal: "MATRIZ", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result, []);
});

test("tareasBajaFrecuencia: una tarea con sucursales en estados distintos aparece con ambos estados en su lista de sucursales", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-06-30T00:00:00Z", status_type: "closed" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "CDE", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result.length, 1);
  const estados = result[0].sucursales.map((s) => s.estado).sort();
  assert.deepEqual(estados, ["cumplida", "en_plazo"]);
});

test("tareasBajaFrecuencia: una tarea con todas sus sucursales en el mismo estado devuelve ese estado por cada sucursal, sin colapsar", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "CDE", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result.length, 1);
  assert.equal(result[0].sucursales.length, 2);
  assert.ok(result[0].sucursales.every((s) => s.estado === "en_plazo"));
});

test("tareasBajaFrecuencia: toma la instancia mas reciente por cod+sucursal cuando hay mas de un periodo para la misma sucursal", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z", status_type: "closed" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result[0].sucursales.length, 1);
  assert.equal(result[0].sucursales[0].estado, "en_plazo");
  assert.equal(result[0].sucursales[0].due_date, "2026-12-31T00:00:00Z");
});

test("anomaliasDe: solo items resueltos y distintos de 'Sin anomalias'", () => {
  const instances = [
    {
      cod: 12, nombre: "Arqueo", area: "TESORERÍA",
      criterios: [
        { criterio: "Faltante", resuelto: true, evidencia: 3 },
        { criterio: "Sin anomalías", resuelto: false, evidencia: null },
        { criterio: "Sobrante", resuelto: false, evidencia: null },
      ],
    },
  ];
  const result = anomaliasDe(instances);
  assert.equal(result.length, 1);
  assert.equal(result[0].criterio, "Faltante");
  assert.equal(result[0].evidencia, 3);
  assert.equal(result[0].cod, 12);   // conserva los datos de la instancia original
});

test("anomaliasDe: 'Sin anomalias' resuelto NO cuenta como anomalia", () => {
  const instances = [{ cod: 1, criterios: [{ criterio: "Sin anomalías", resuelto: true, evidencia: null }] }];
  assert.deepEqual(anomaliasDe(instances), []);
});

test("rankingAnomalias: cuenta y ordena de mayor a menor", () => {
  const anomalias = [
    { area: "TESORERÍA" }, { area: "TESORERÍA" }, { area: "LOGÍSTICA" },
  ];
  const result = rankingAnomalias(anomalias, "area");
  assert.deepEqual(result, [{ area: "TESORERÍA", count: 2 }, { area: "LOGÍSTICA", count: 1 }]);
});

test("rankingAnomalias: labelField opcional para conservar un texto legible junto a la clave", () => {
  const anomalias = [{ cod: 12, nombre: "Arqueo de caja" }, { cod: 12, nombre: "Arqueo de caja" }];
  const result = rankingAnomalias(anomalias, "cod", "nombre");
  assert.deepEqual(result, [{ cod: 12, nombre: "Arqueo de caja", count: 2 }]);
});

test("aplicarFiltros: sin filtros devuelve todo sin cambios", () => {
  const anomalias = [{ sucursal: "CDE" }, { sucursal: "MATRIZ" }];
  assert.deepEqual(aplicarFiltros(anomalias, []), anomalias);
});

test("aplicarFiltros: un filtro deja solo las filas que matchean ese campo", () => {
  const anomalias = [{ sucursal: "CDE", area: "OPERACIONES" }, { sucursal: "MATRIZ", area: "OPERACIONES" }];
  const result = aplicarFiltros(anomalias, [{ campo: "sucursal", valor: "CDE" }]);
  assert.deepEqual(result, [{ sucursal: "CDE", area: "OPERACIONES" }]);
});

test("aplicarFiltros: varios filtros se combinan con AND (interseccion)", () => {
  const anomalias = [
    { sucursal: "CDE", area: "OPERACIONES" },
    { sucursal: "CDE", area: "TESORERÍA" },
    { sucursal: "MATRIZ", area: "OPERACIONES" },
  ];
  const result = aplicarFiltros(anomalias, [{ campo: "sucursal", valor: "CDE" }, { campo: "area", valor: "OPERACIONES" }]);
  assert.deepEqual(result, [{ sucursal: "CDE", area: "OPERACIONES" }]);
});

test("toggleFiltro: agrega un filtro nuevo para un campo sin filtro activo", () => {
  const result = toggleFiltro([], "sucursal", "CDE");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "CDE" }]);
});

test("toggleFiltro: click en otra barra del mismo campo reemplaza el valor", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "sucursal", "MATRIZ");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "MATRIZ" }]);
});

test("toggleFiltro: click en la barra ya activa la saca (toggle off)", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "sucursal", "CDE");
  assert.deepEqual(result, []);
});

test("toggleFiltro: un campo distinto se agrega sin afectar los existentes", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "area", "OPERACIONES");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "CDE" }, { campo: "area", valor: "OPERACIONES" }]);
});

test("toggleFiltro: no muta el array recibido", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  toggleFiltro(filtros, "area", "OPERACIONES");
  assert.deepEqual(filtros, [{ campo: "sucursal", valor: "CDE" }]);
});

test("diasAtraso: sin due_date devuelve null (caso S/necesidad)", () => {
  assert.equal(diasAtraso({ due_date: null, date_closed: null }, NOW), null);
});

test("diasAtraso: cerrada antes o en la fecha limite da null (no es atraso)", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), null);
});

test("diasAtraso: cerrada despues de la fecha limite cuenta los dias de atraso", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), 5);
});

test("diasAtraso: abierta y vencida cuenta el atraso contra 'now'", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), 6);
});

test("diasAtraso: abierta y no vencida da null (no es atraso)", () => {
  const inst = { due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), null);
});

test("diasAtraso: vencida hace menos de 24hs ya cuenta como atraso (minimo 1 dia)", () => {
  const inst = { due_date: "2026-07-15T23:59:59Z", date_closed: null };
  // NOW = 2026-07-16T00:00:00Z -> vencida hace apenas 1 segundo
  assert.equal(diasAtraso(inst, NOW), 1);
});

test("atrasoAgregado: promedia solo las instancias con atraso mayor a 0", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null },   // 6 dias de atraso
    { due_date: "2026-07-14T00:00:00Z", date_closed: null },   // 2 dias de atraso
    { due_date: "2026-07-20T00:00:00Z", date_closed: null },   // sin atraso, aun no vence
  ];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 2, promedioDias: 4 });
});

test("atrasoAgregado: sin instancias con atraso devuelve promedioDias null", () => {
  const instances = [{ due_date: "2026-07-20T00:00:00Z", date_closed: null }];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 0, promedioDias: null });
});

test("atrasoAgregado: cuenta instancias vencidas hace menos de 24hs, no solo dias completos", () => {
  const instances = [
    { due_date: "2026-07-15T23:59:59Z", date_closed: null },   // vencida hace 1 segundo
  ];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 1, promedioDias: 1 });
});

test("atrasoAgregadoPorEstado: separa vencidas abiertas de cumplidas tarde", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                     // vencida abierta, 6 dias
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde, 1 dia
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // sin atraso, aun no vence
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 1, promedioDias: 6 },
    cumplidasTarde: { cantidad: 1, promedioDias: 1 },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: promedia cada grupo de forma independiente", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                      // vencida abierta, 6 dias
    { due_date: "2026-07-08T00:00:00Z", date_closed: null, status_type: "open" },                       // vencida abierta, 8 dias
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde, 1 dia
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 2, promedioDias: 7 },
    cumplidasTarde: { cantidad: 1, promedioDias: 1 },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: un grupo vacio da promedioDias null sin afectar al otro", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },   // vencida abierta, 6 dias
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 1, promedioDias: 6 },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: instancias sin atraso: la cerrada antes de vencer cuenta en cumplidasATiempo, la que aun no vence no cuenta en ningun grupo", () => {
  const instances = [
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cerrada antes del vencimiento
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 0, promedioDias: null },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
    cumplidasATiempo: { cantidad: 1 },
  });
});

test("atrasoAgregadoPorEstado: los tres grupos suman el total de instancias resueltas", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                     // vencida abierta
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cumplida a tiempo
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence, no cuenta
  ];
  const resultado = atrasoAgregadoPorEstado(instances, NOW);
  const totalContado = resultado.vencidas.cantidad + resultado.cumplidasTarde.cantidad + resultado.cumplidasATiempo.cantidad;
  assert.equal(totalContado, 3);
});

test("agruparYCalcularAtraso: agrupa el atraso por el campo dado", () => {
  const instances = [
    { sucursal: "CDE", due_date: "2026-07-10T00:00:00Z", date_closed: null },                          // 6 dias
    { sucursal: "CDE", due_date: "2026-07-20T00:00:00Z", date_closed: null },                          // sin atraso
    { sucursal: "MATRIZ", due_date: "2026-07-01T00:00:00Z", date_closed: "2026-07-11T00:00:00Z" },     // 10 dias
  ];
  const result = agruparYCalcularAtraso(instances, "sucursal", NOW);
  assert.deepEqual(result.find((r) => r.sucursal === "CDE"), { sucursal: "CDE", cantidad: 1, promedioDias: 6 });
  assert.deepEqual(result.find((r) => r.sucursal === "MATRIZ"), { sucursal: "MATRIZ", cantidad: 1, promedioDias: 10 });
});

test("desglosePorSucursal: agrupa las instancias de un código por sucursal y sector, con su propia frecuencia y atraso", () => {
  const instances = [
    { cod: 115, sucursal: "MATRIZ", sector_lista: "ADMINISTRACION", frecuencia: "Mensual", status_type: "closed", date_closed: "2026-07-05T00:00:00Z", due_date: "2026-07-10T00:00:00Z" },
    { cod: 115, sucursal: "CDE", sector_lista: "DEPOSITO", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-10T00:00:00Z" },
    { cod: 999, sucursal: "MATRIZ", sector_lista: "ADMINISTRACION", frecuencia: "Semanal", status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }, // otro codigo, se excluye
  ];
  const result = desglosePorSucursal(instances, 115, NOW);
  assert.deepEqual(result, [
    { empresa: undefined, sucursal: "CDE", sector: "DEPOSITO", esperadas: 1, cumplidas: 0, porcentaje: 0, frecuencia: "Diario", atrasoPromedioDias: 6 },
    { empresa: undefined, sucursal: "MATRIZ", sector: "ADMINISTRACION", esperadas: 1, cumplidas: 1, porcentaje: 100, frecuencia: "Mensual", atrasoPromedioDias: null },
  ]);
});

test("desglosePorSucursal: ordena alfabéticamente por sucursal, no por porcentaje", () => {
  const instances = [
    { cod: 1, sucursal: "VILLA ELISA", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "closed", date_closed: "2026-07-01T00:00:00Z", due_date: "2026-07-01T23:59:00Z" },
    { cod: 1, sucursal: "CDE", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
  ];
  const result = desglosePorSucursal(instances, 1, NOW);
  // CDE (0%) queda antes que VILLA ELISA (100%): si estuviera ordenado por %
  // desc, el orden sería el inverso. Confirma que el criterio es alfabético.
  assert.deepEqual(result.map((r) => r.sucursal), ["CDE", "VILLA ELISA"]);
  assert.equal(result[0].porcentaje, 0);
  assert.equal(result[1].porcentaje, 100);
});

test("desglosePorSucursal: mismo codigo y sucursal en 2 sectores distintos produce 2 filas separadas", () => {
  const instances = [
    { cod: 96, sucursal: "LJ JACARANDA", sector_lista: "ADMINISTRACION", frecuencia: "S/necesidad", status_type: "closed", date_closed: "2026-07-21T15:31:46Z", due_date: null },
    { cod: 96, sucursal: "LJ JACARANDA", sector_lista: "MATRIZ", frecuencia: "S/necesidad", status_type: "open", date_closed: null, due_date: null },
  ];
  const result = desglosePorSucursal(instances, 96, NOW);
  assert.deepEqual(result, [
    { empresa: undefined, sucursal: "LJ JACARANDA", sector: "ADMINISTRACION", esperadas: 1, cumplidas: 1, porcentaje: 100, frecuencia: "S/necesidad", atrasoPromedioDias: null },
    { empresa: undefined, sucursal: "LJ JACARANDA", sector: "MATRIZ", esperadas: 0, cumplidas: 0, porcentaje: null, frecuencia: "S/necesidad", atrasoPromedioDias: null },
  ]);
});

test("desglosePorSucursal: dentro de la misma sucursal, ordena alfabéticamente por sector", () => {
  const instances = [
    { cod: 1, sucursal: "CDE", sector_lista: "SALA VENTA", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: null },
    { cod: 1, sucursal: "CDE", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: null },
  ];
  const result = desglosePorSucursal(instances, 1, NOW);
  assert.deepEqual(result.map((r) => r.sector), ["ADMINISTRACION", "SALA VENTA"]);
});

test("tendenciaMensual: agrupa por mes de start_date, siempre devuelve 12 meses", () => {
  const instances = [
    { status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-02-01T00:00:00Z", start_date: "2026-02-01T00:00:00Z" },
  ];
  const result = tendenciaMensual(instances, NOW);
  assert.equal(result.length, 12);
  assert.deepEqual(result[0], { mes: 1, esperadas: 1, cumplidas: 1, porcentaje: 100 });
  assert.deepEqual(result[1], { mes: 2, esperadas: 1, cumplidas: 0, porcentaje: 0 });
  assert.deepEqual(result[2], { mes: 3, esperadas: 0, cumplidas: 0, porcentaje: null });
});

test("estadoPeriodo: cerrada antes del vencimiento es cumplida_a_tiempo", () => {
  const inst = { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(estadoPeriodo(inst, NOW), "cumplida_a_tiempo");
});

test("estadoPeriodo: cerrada despues del vencimiento es cumplida_tarde", () => {
  const inst = { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" };
  assert.equal(estadoPeriodo(inst, NOW), "cumplida_tarde");
});

test("estadoPeriodo: abierta y vencida es vencida_abierta", () => {
  const inst = { status_type: "open", due_date: "2026-07-10T00:00:00Z", date_closed: null };
  assert.equal(estadoPeriodo(inst, NOW), "vencida_abierta");
});

test("estadoPeriodo: abierta y no vencida es en_plazo", () => {
  const inst = { status_type: "open", due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(estadoPeriodo(inst, NOW), "en_plazo");
});

test("resumenEstados: cuenta instancias por cada bucket de estadoPeriodo", () => {
  const instances = [
    { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" }, // cumplida_a_tiempo
    { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" }, // cumplida_tarde
    { status_type: "open", due_date: "2026-07-10T00:00:00Z", date_closed: null }, // vencida_abierta
    { status_type: "open", due_date: "2026-07-20T00:00:00Z", date_closed: null }, // en_plazo
  ];
  assert.deepEqual(resumenEstados(instances, NOW), {
    cumplida_a_tiempo: 1, cumplida_tarde: 1, en_plazo: 1, vencida_abierta: 1, total: 4,
  });
});

test("resumenEstados: sin instancias devuelve todos los conteos en cero", () => {
  assert.deepEqual(resumenEstados([], NOW), {
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 0,
  });
});

test("periodosDeSucursal: filtra por cod, sucursal y sector, ordena por fecha descendente, con estado y dias de atraso por periodo", () => {
  const instances = [
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-20", start_date: "2026-07-20T00:00:00Z",
      status_type: "closed", due_date: "2026-07-20T23:59:59Z", date_closed: "2026-07-21T16:54:26Z" },
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T16:41:27Z" },
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "MATRIZ", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T09:00:00Z" }, // otro sector, se excluye
    { cod: 115, sucursal: "BOX MOG", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T10:00:00Z" },
    { cod: 999, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "open", due_date: "2026-07-25T00:00:00Z", date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 115, { sucursal: "BOX LUQUE", sector: "ADMINISTRACION" }, NOW);
  assert.deepEqual(result, [
    { periodo: "2026-07-21", estado: "cumplida_a_tiempo", diasAtraso: null },
    { periodo: "2026-07-20", estado: "cumplida_tarde", diasAtraso: 1 },
  ]);
});

test("periodosDeSucursal: instancias sin start_date quedan al final del orden", () => {
  const instances = [
    { cod: 1, sucursal: "CDE", sector_lista: "MATRIZ", periodo: "sin-fecha", status_type: "open", due_date: null, date_closed: null },
    { cod: 1, sucursal: "CDE", sector_lista: "MATRIZ", periodo: "2026-07-15", start_date: "2026-07-15T00:00:00Z", status_type: "open", due_date: null, date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 1, { sucursal: "CDE", sector: "MATRIZ" }, NOW);
  assert.deepEqual(result.map((p) => p.periodo), ["2026-07-15", "sin-fecha"]);
});

test("sucursalesDeEmpresa: 'todas' devuelve todas las sucursales de todas las empresas, ordenadas y sin duplicados", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "CDE" },
    { empresa: "NEOMARKET SA", sucursal: "BOX ABASTO" },
    { empresa: "APOLO IMPORT SA", sucursal: "CDE" },
  ];
  assert.deepEqual(sucursalesDeEmpresa(instances, "todas"), ["BOX ABASTO", "CDE"]);
});

test("sucursalesDeEmpresa: una empresa puntual solo devuelve sus propias sucursales", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "CDE" },
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ" },
    { empresa: "NEOMARKET SA", sucursal: "BOX ABASTO" },
  ];
  assert.deepEqual(sucursalesDeEmpresa(instances, "APOLO IMPORT SA"), ["CDE", "MATRIZ"]);
});

test("sucursalesDeEmpresa: empresa sin instancias devuelve lista vacia", () => {
  const instances = [{ empresa: "APOLO IMPORT SA", sucursal: "CDE" }];
  assert.deepEqual(sucursalesDeEmpresa(instances, "NEOMARKET SA"), []);
});

test("tendenciaMensualComparativa: agrupa por el campo indicado, cada grupo trae 12 meses", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "NEOMARKET SA", status_type: "open", date_closed: null, due_date: "2026-02-01T00:00:00Z", start_date: "2026-02-01T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "empresa", NOW);
  assert.equal(result.length, 2);
  const apolo = result.find((r) => r.empresa === "APOLO IMPORT SA");
  assert.equal(apolo.meses.length, 12);
  assert.deepEqual(apolo.meses[0], { mes: 1, esperadas: 1, cumplidas: 1, porcentaje: 100 });
  assert.equal(apolo.porcentaje, 100);
});

test("tendenciaMensualComparativa: ordena descendente por porcentaje general; los grupos sin ninguna instancia resuelta quedan al final con porcentaje null", () => {
  const instances = [
    { empresa: "A", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "B", status_type: "open", date_closed: null, due_date: "2020-01-01T00:00:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "C", status_type: "open", date_closed: null, due_date: "2099-01-01T00:00:00Z", start_date: "2026-01-05T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "empresa", NOW);
  assert.deepEqual(result.map((r) => r.empresa), ["A", "B", "C"]);
  assert.equal(result[0].porcentaje, 100);
  assert.equal(result[1].porcentaje, 0);
  assert.equal(result[2].porcentaje, null);
});

test("tendenciaMensualComparativa: agrupa por sucursal cuando ese es el campo pedido", () => {
  const instances = [
    { sucursal: "CDE", status_type: "closed", date_closed: "2026-03-10T00:00:00Z", due_date: "2026-03-10T23:59:00Z", start_date: "2026-03-05T00:00:00Z" },
    { sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-03-10T00:00:00Z", due_date: "2026-03-10T23:59:00Z", start_date: "2026-03-05T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "sucursal", NOW);
  assert.deepEqual(result.map((r) => r.sucursal).sort(), ["CDE", "MATRIZ"]);
});

test("sectoresDeSucursal: solo devuelve sectores de la empresa+sucursal pedidas, ordenados y sin duplicados", () => {
  const instances = [
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "SALA VENTA" },
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "DEPOSITO" },
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "SALA VENTA" },
    { empresa: "NEOMARKET SA", sucursal: "CDE", sector_lista: "OTRO" },
    { empresa: "APOLO IMPORT SA", sucursal: "BOX MATRIZ", sector_lista: "AJENO" },
  ];
  assert.deepEqual(sectoresDeSucursal(instances, "NEOMARKET SA", "BOX MATRIZ"), ["DEPOSITO", "SALA VENTA"]);
});

test("tendenciaMensualComparativaTarea: agrupa por cod, arrastra el nombre del grupo y trae 12 meses", () => {
  const instances = [
    { cod: 55, nombre: "Arqueo de caja", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { cod: 65, nombre: "Conteo de stock", status_type: "open", date_closed: null, due_date: "2026-02-01T00:00:00Z", start_date: "2026-02-01T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativaTarea(instances, NOW);
  assert.equal(result.length, 2);
  const arqueo = result.find((r) => r.cod === 55);
  assert.equal(arqueo.nombre, "Arqueo de caja");
  assert.equal(arqueo.meses.length, 12);
  assert.deepEqual(arqueo.meses[0], { mes: 1, esperadas: 1, cumplidas: 1, porcentaje: 100 });
  assert.equal(arqueo.porcentaje, 100);
});

test("tendenciaMensualComparativaTarea: ordena descendente por porcentaje general", () => {
  const instances = [
    { cod: 1, nombre: "A", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { cod: 2, nombre: "B", status_type: "open", date_closed: null, due_date: "2020-01-01T00:00:00Z", start_date: "2026-01-05T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativaTarea(instances, NOW);
  assert.deepEqual(result.map((r) => r.cod), [1, 2]);
  assert.equal(result[0].porcentaje, 100);
  assert.equal(result[1].porcentaje, 0);
});

test("anioMesDe: deriva anio y mes de la fecha ancla en UTC", () => {
  assert.deepEqual(anioMesDe("2026-08-20"), { anio: 2026, mes: 8 });
  assert.deepEqual(anioMesDe("2026-01-01"), { anio: 2026, mes: 1 });
  assert.deepEqual(anioMesDe("2026-12-31"), { anio: 2026, mes: 12 });
});

test("rangoTrimestre: agrupa de tres en tres desde enero", () => {
  assert.deepEqual(rangoTrimestre("2026-08-20"), { desde: "2026-07-01", hasta: "2026-09-30" });
  assert.deepEqual(rangoTrimestre("2026-01-01"), { desde: "2026-01-01", hasta: "2026-03-31" });
  assert.deepEqual(rangoTrimestre("2026-12-31"), { desde: "2026-10-01", hasta: "2026-12-31" });
});

test("rangoDeVentana: mes y anio devuelven su rango calendario (todas las ventanas filtran por due_date)", () => {
  assert.deepEqual(rangoDeVentana("mes", "2026-08-20"), { desde: "2026-08-01", hasta: "2026-08-31" });
  assert.deepEqual(rangoDeVentana("anio", "2026-08-20"), { desde: "2026-01-01", hasta: "2026-12-31" });
  assert.deepEqual(rangoDeVentana("mes", "2026-02-10"), { desde: "2026-02-01", hasta: "2026-02-28" });
});

test("rangoDeVentana: dia devuelve el mismo dia como desde y hasta", () => {
  assert.deepEqual(rangoDeVentana("dia", "2026-08-20"), { desde: "2026-08-20", hasta: "2026-08-20" });
});

test("rangoDeVentana: semana, quincena y trimestre delegan en su rango", () => {
  assert.deepEqual(rangoDeVentana("semana", "2026-08-20"), { desde: "2026-08-17", hasta: "2026-08-23" });
  assert.deepEqual(rangoDeVentana("quincena", "2026-08-20"), { desde: "2026-08-16", hasta: "2026-08-31" });
  assert.deepEqual(rangoDeVentana("trimestre", "2026-08-20"), { desde: "2026-07-01", hasta: "2026-09-30" });
});

test("rangoDeVentana: sin fecha ancla devuelve null en vez de calcular sobre undefined", () => {
  assert.equal(rangoDeVentana("semana", undefined), null);
});

test("frecuenciasParaVentana: una frecuencia entra solo si su periodo cabe en la ventana", () => {
  assert.deepEqual(frecuenciasParaVentana("dia"), ["Diario"]);
  assert.deepEqual(frecuenciasParaVentana("semana"), ["Diario", "Semanal"]);
  assert.deepEqual(frecuenciasParaVentana("quincena"), ["Diario", "Semanal", "Quincenal"]);
  assert.deepEqual(frecuenciasParaVentana("mes"), ["Diario", "Semanal", "Quincenal", "Mensual"]);
  assert.deepEqual(frecuenciasParaVentana("trimestre"), ["Diario", "Semanal", "Quincenal", "Mensual", "Trimestral"]);
  assert.ok(frecuenciasParaVentana("anio").includes("Anual"));
  assert.ok(!frecuenciasParaVentana("anio").includes("S/necesidad"), "S/necesidad nunca entra al %");
});

// La semana ISO que cruza el fin de mes pertenece al mes en que VENCE, no al que arranca: la
// Semana 36 2026 (31/08 al 06/09) es de septiembre. Con el filtro por start_date que esto
// reemplaza, sus 118 instancias caian en agosto y la 1ra quincena de septiembre mostraba mas
// vencidas sin cerrar (169) que el mes entero que la contiene (106) -- medido sobre produccion.
test("filtrarPorVentana: ventana mes filtra por due_date, no por start_date", () => {
  const semana36 = { frecuencia: "Semanal", start_date: "2026-08-31T00:00:00Z", due_date: "2026-09-06T23:59:59Z" };
  const instances = [
    semana36,
    { frecuencia: "Mensual", start_date: "2026-09-01T00:00:00Z", due_date: "2026-09-30T23:59:59Z" },
    { frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:59Z" },
  ];
  const septiembre = filtrarPorVentana(instances, { ventana: "mes", anio: 2026, mes: 9, fecha: "2026-09-07" });
  assert.equal(septiembre.length, 2);
  assert.ok(septiembre.includes(semana36), "la Semana 36 vence en septiembre");
  const agosto = filtrarPorVentana(instances, { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-20" });
  assert.deepEqual(agosto.map((i) => i.due_date), ["2026-08-31T23:59:59Z"]);
});

// La propiedad que el filtro mixto rompia: cada ventana tiene que ser un subconjunto de la
// ventana mas grande que la contiene. Con mes/anio por start_date y el resto por due_date no
// habia forma de garantizarlo, y el panel mostraba mas vencidas en la quincena que en el mes.
test("filtrarPorVentana: la quincena es un subconjunto del mes que la contiene", () => {
  const instances = [
    { frecuencia: "Semanal", start_date: "2026-08-31T00:00:00Z", due_date: "2026-09-06T23:59:59Z" },
    { frecuencia: "Diario", start_date: "2026-09-03T00:00:00Z", due_date: "2026-09-03T23:59:59Z" },
    { frecuencia: "Diario", start_date: "2026-09-20T00:00:00Z", due_date: "2026-09-20T23:59:59Z" },
    { frecuencia: "Quincenal", start_date: "2026-09-01T00:00:00Z", due_date: "2026-09-15T23:59:59Z" },
    { frecuencia: "Mensual", start_date: "2026-09-01T00:00:00Z", due_date: "2026-09-30T23:59:59Z" },
  ];
  const opciones = { anio: 2026, mes: 9, fecha: "2026-09-07" };
  const mes = filtrarPorVentana(instances, { ...opciones, ventana: "mes" });
  const quincena = filtrarPorVentana(instances, { ...opciones, ventana: "quincena" });
  assert.equal(quincena.length, 3);
  for (const inst of quincena) {
    assert.ok(mes.includes(inst), `una ${inst.frecuencia} de la quincena falta en el mes`);
  }
});

test("filtrarPorVentana: ventana dia filtra por due_date del dia exacto y solo frecuencia Diario", () => {
  const instances = [
    { frecuencia: "Diario", start_date: "2026-08-20T00:00:00Z", due_date: "2026-08-20T00:00:00Z" },
    { frecuencia: "Diario", start_date: "2026-08-19T00:00:00Z", due_date: "2026-08-19T00:00:00Z" },
    { frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-20T00:00:00Z" },
  ];
  const r = filtrarPorVentana(instances, { ventana: "dia", anio: 2026, mes: 8, fecha: "2026-08-20" });
  assert.equal(r.length, 1);
  assert.equal(r[0].frecuencia, "Diario");
});

test("filtrarPorVentana: ventana semana incluye Diario y Semanal que vencen dentro del rango", () => {
  const instances = [
    { frecuencia: "Diario", due_date: "2026-08-18T00:00:00Z" },
    { frecuencia: "Semanal", due_date: "2026-08-23T00:00:00Z" },
    { frecuencia: "Mensual", due_date: "2026-08-31T00:00:00Z" },
    { frecuencia: "Diario", due_date: "2026-08-24T00:00:00Z" },
  ];
  const r = filtrarPorVentana(instances, { ventana: "semana", fecha: "2026-08-20" });
  assert.deepEqual(r.map((i) => i.frecuencia), ["Diario", "Semanal"]);
});

test("filtrarPorVentana: ventana trimestre incluye Trimestral pero no Semestral", () => {
  const instances = [
    { frecuencia: "Trimestral", due_date: "2026-09-30T00:00:00Z" },
    { frecuencia: "Semestral", due_date: "2026-09-30T00:00:00Z" },
    { frecuencia: "Mensual", due_date: "2026-08-31T00:00:00Z" },
  ];
  const r = filtrarPorVentana(instances, { ventana: "trimestre", fecha: "2026-08-20" });
  assert.deepEqual(r.map((i) => i.frecuencia), ["Trimestral", "Mensual"]);
});

test("filtrarPorVentanaSinFrecuencia: incluye S/necesidad (para que sus anomalias sigan visibles)", () => {
  const instances = [
    { frecuencia: "S/necesidad", due_date: "2026-08-20T00:00:00Z" },
    { frecuencia: "Diario", due_date: "2026-08-20T00:00:00Z" },
  ];
  const r = filtrarPorVentanaSinFrecuencia(instances, { ventana: "dia", fecha: "2026-08-20" });
  assert.equal(r.length, 2);
});

// Las S/necesidad no tienen due_date: sin el fallback a start_date desaparecerian de toda
// ventana que filtre por vencimiento, y sus anomalias son justo lo unico que el panel muestra
// de esa frecuencia (ver el bug del 2026-07-20 en CLAUDE.md).
test("filtrarPorVentanaSinFrecuencia: una S/necesidad sin due_date cae en la ventana por su start_date", () => {
  const instances = [{ frecuencia: "S/necesidad", start_date: "2026-08-10T00:00:00Z", due_date: null }];
  const en = (o) => filtrarPorVentanaSinFrecuencia(instances, o).length;
  assert.equal(en({ ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-20" }), 1);
  assert.equal(en({ ventana: "mes", anio: 2026, mes: 9, fecha: "2026-09-07" }), 0);
  assert.equal(en({ ventana: "quincena", fecha: "2026-08-12" }), 1);
  assert.equal(en({ ventana: "quincena", fecha: "2026-08-20" }), 0);
});

test("desplazarAncla: dia se mueve un dia, cruzando el fin de mes", () => {
  assert.equal(desplazarAncla("2026-08-20", "dia", -1), "2026-08-19");
  assert.equal(desplazarAncla("2026-08-31", "dia", 1), "2026-09-01");
  assert.equal(desplazarAncla("2026-01-01", "dia", -1), "2025-12-31");
});

test("desplazarAncla: semana se mueve siete dias", () => {
  assert.equal(desplazarAncla("2026-08-20", "semana", -1), "2026-08-13");
  assert.equal(desplazarAncla("2026-08-20", "semana", 1), "2026-08-27");
});

test("desplazarAncla: quincena salta a la quincena contigua, no a 15 dias exactos", () => {
  // 20/08 esta en la 2da quincena (16-31): la anterior es la 1ra de agosto
  assert.equal(desplazarAncla("2026-08-20", "quincena", -1), "2026-08-01");
  // 05/08 esta en la 1ra quincena (1-15): la anterior es la 2da de julio
  assert.equal(desplazarAncla("2026-08-05", "quincena", -1), "2026-07-16");
  assert.equal(desplazarAncla("2026-08-20", "quincena", 1), "2026-09-01");
  assert.equal(desplazarAncla("2026-08-05", "quincena", 1), "2026-08-16");
});

test("desplazarAncla: mes ancla en el dia 1 y no se saltea meses cortos", () => {
  assert.equal(desplazarAncla("2026-08-31", "mes", 1), "2026-09-01");
  // Con un ancla del 31, sumar un mes sobre el dia 31 saltearia febrero: el dia 1 lo evita
  assert.equal(desplazarAncla("2026-01-31", "mes", 1), "2026-02-01");
  assert.equal(desplazarAncla("2026-01-15", "mes", -1), "2025-12-01");
});

test("desplazarAncla: trimestre se mueve tres meses", () => {
  assert.equal(desplazarAncla("2026-08-20", "trimestre", -1), "2026-05-01");
  assert.equal(desplazarAncla("2026-08-20", "trimestre", 1), "2026-11-01");
});

test("desplazarAncla: anio se mueve al 1 de enero del anio contiguo", () => {
  assert.equal(desplazarAncla("2026-08-20", "anio", -1), "2025-01-01");
  assert.equal(desplazarAncla("2026-08-20", "anio", 1), "2027-01-01");
});

function mensualDePrueba(mes, cerrada) {
  const ultimo = new Date(Date.UTC(2026, mes, 0)).getUTCDate();
  const mm = String(mes).padStart(2, "0");
  return {
    frecuencia: "Mensual",
    start_date: `2026-${mm}-01T00:00:00Z`,
    due_date: `2026-${mm}-${ultimo}T00:00:00Z`,
    status_type: cerrada ? "closed" : "open",
    status: cerrada ? "ejecutado" : "pendiente",
    date_closed: cerrada ? `2026-${mm}-02T00:00:00Z` : null,
  };
}

const DESPUES = new Date("2026-09-15T00:00:00Z");

test("compararConPeriodoAnterior: delta en puntos porcentuales contra el mes anterior", () => {
  const instances = [
    mensualDePrueba(7, true), mensualDePrueba(7, false), // julio: 50%
    mensualDePrueba(8, true), mensualDePrueba(8, true),  // agosto: 100%
  ];
  const r = compararConPeriodoAnterior(instances, { ventana: "mes", fecha: "2026-08-20" }, DESPUES);
  assert.equal(r.actual.porcentaje, 100);
  assert.equal(r.anterior.porcentaje, 50);
  assert.equal(r.deltaPuntos, 50);
});

test("compararConPeriodoAnterior: delta negativo cuando empeora", () => {
  const instances = [mensualDePrueba(7, true), mensualDePrueba(8, false)];
  const r = compararConPeriodoAnterior(instances, { ventana: "mes", fecha: "2026-08-20" }, DESPUES);
  assert.equal(r.deltaPuntos, -100);
});

test("compararConPeriodoAnterior: sin instancias resueltas en alguno de los dos periodos, el delta es null y no cero", () => {
  const r = compararConPeriodoAnterior([mensualDePrueba(8, true)], { ventana: "mes", fecha: "2026-08-20" }, DESPUES);
  assert.equal(r.actual.porcentaje, 100);
  assert.equal(r.anterior.porcentaje, null);
  assert.equal(r.deltaPuntos, null, "un periodo sin datos no debe leerse como una caida a 0");
});

test("serieDePeriodos: devuelve `cantidad` periodos terminando en el de la fecha ancla", () => {
  const instances = [mensualDePrueba(6, true), mensualDePrueba(7, false), mensualDePrueba(8, true)];
  const serie = serieDePeriodos(instances, { ventana: "mes", fecha: "2026-08-20", cantidad: 3 }, DESPUES);
  assert.equal(serie.length, 3);
  assert.deepEqual(serie.map((p) => p.ancla), ["2026-06-01", "2026-07-01", "2026-08-01"]);
  assert.deepEqual(serie.map((p) => p.porcentaje), [100, 0, 100]);
});

test("serieDePeriodos: un periodo sin instancias da porcentaje null (hueco en el sparkline, no un cero)", () => {
  const serie = serieDePeriodos([mensualDePrueba(8, true)], { ventana: "mes", fecha: "2026-08-20", cantidad: 2 }, DESPUES);
  assert.deepEqual(serie.map((p) => p.porcentaje), [null, 100]);
});

test("serieDePeriodos: la cantidad por defecto es 12", () => {
  const serie = serieDePeriodos([mensualDePrueba(8, true)], { ventana: "mes", fecha: "2026-08-20" }, DESPUES);
  assert.equal(serie.length, 12);
});

test("serieDePeriodos: con ventana dia la serie son dias consecutivos", () => {
  const serie = serieDePeriodos([], { ventana: "dia", fecha: "2026-08-20", cantidad: 3 }, DESPUES);
  assert.deepEqual(serie.map((p) => p.ancla), ["2026-08-18", "2026-08-19", "2026-08-20"]);
});

function instAtencion(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 1, nombre: "Tarea 1",
    frecuencia: "Mensual", area: "A1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "open", status: "pendiente", date_closed: null,
    ...over,
  };
}
const AHORA_ATENCION = new Date("2026-09-20T00:00:00Z");

test("requiereAtencion: prioriza los grupos con vencidas sin cerrar, ordenados por dias de atraso", () => {
  const instances = [
    instAtencion({ cod: 1, sucursal: "S1", due_date: "2026-08-31T00:00:00Z" }),
    instAtencion({ cod: 2, sucursal: "S2", due_date: "2026-07-01T00:00:00Z" }),
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA_ATENCION);
  assert.deepEqual(r.map((x) => x.cod), [2, 1], "primero el mas atrasado");
  assert.equal(r[0].maxDiasAtraso, 81);
  assert.equal(r[0].vencidasAbiertas, 1);
});

test("requiereAtencion: agrupa por sucursal y codigo, no por instancia", () => {
  const instances = [
    instAtencion({ cod: 1, sucursal: "S1", periodo: "Julio", due_date: "2026-07-31T00:00:00Z" }),
    instAtencion({ cod: 1, sucursal: "S1", periodo: "Agosto", due_date: "2026-08-31T00:00:00Z" }),
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA_ATENCION);
  assert.equal(r.length, 1, "dos periodos de la misma tarea y sucursal son una sola fila");
  assert.equal(r[0].vencidasAbiertas, 2);
  assert.equal(r[0].maxDiasAtraso, 51);
});

test("requiereAtencion: la misma tarea en dos sucursales son dos filas", () => {
  const instances = [
    instAtencion({ cod: 1, sucursal: "S1" }),
    instAtencion({ cod: 1, sucursal: "S2" }),
  ];
  assert.equal(requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA_ATENCION).length, 2);
});

test("requiereAtencion: los grupos sin vencidas entran despues, por peor porcentaje", () => {
  const cerr = (over) => instAtencion({ status_type: "closed", status: "ejecutado", date_closed: "2026-08-10T00:00:00Z", ...over });
  const instances = [
    cerr({ cod: 2, sucursal: "S2" }), cerr({ cod: 2, sucursal: "S2", periodo: "b" }),
    cerr({ cod: 3, sucursal: "S3" }),
    instAtencion({ cod: 3, sucursal: "S3", status_type: "done", status: "no ejecutado", due_date: "2026-08-31T00:00:00Z" }),
  ];
  const r = requiereAtencion(instances, { limite: 10, minEsperadas: 2 }, AHORA_ATENCION);
  assert.equal(r[0].sucursal, "S3");
  assert.equal(r[0].porcentaje, 50);
});

test("requiereAtencion: ignora los grupos con menos de minEsperadas cuando no tienen vencidas", () => {
  const cerrada = instAtencion({ status_type: "closed", status: "ejecutado", date_closed: "2026-08-10T00:00:00Z" });
  assert.equal(requiereAtencion([cerrada], { limite: 10, minEsperadas: 3 }, AHORA_ATENCION).length, 0);
});

test("requiereAtencion: respeta el limite", () => {
  const instances = Array.from({ length: 25 }, (_, i) => instAtencion({ cod: i + 1, sucursal: `S${i}` }));
  assert.equal(requiereAtencion(instances, { limite: 10, minEsperadas: 1 }, AHORA_ATENCION).length, 10);
});

test("rankingEmpresasConDelta: una fila por empresa, ordenada por porcentaje descendente, con su delta", () => {
  const mm = (m) => String(m).padStart(2, "0");
  const cerr = (empresa, mes) => instAtencion({
    empresa, start_date: `2026-${mm(mes)}-01T00:00:00Z`, due_date: `2026-${mm(mes)}-28T00:00:00Z`,
    status_type: "closed", status: "ejecutado", date_closed: `2026-${mm(mes)}-05T00:00:00Z`,
  });
  const abierta = (empresa, mes) => instAtencion({
    empresa, start_date: `2026-${mm(mes)}-01T00:00:00Z`, due_date: `2026-${mm(mes)}-28T00:00:00Z`,
  });
  const instances = [
    cerr("A", 8), cerr("A", 7), abierta("A", 7),
    abierta("B", 8), cerr("B", 7),
  ];
  const r = rankingEmpresasConDelta(instances, { ventana: "mes", fecha: "2026-08-01" }, AHORA_ATENCION);
  assert.deepEqual(r.map((x) => x.empresa), ["A", "B"]);
  assert.equal(r[0].porcentaje, 100);
  assert.equal(r[0].deltaPuntos, 50);
  assert.equal(r[1].porcentaje, 0);
  assert.equal(r[1].deltaPuntos, -100);
});

// La clave de agrupacion es empresa+sucursal, NO sucursal sola: en ci_clickup.xlsx hay 51 pares
// (empresa, sucursal) pero solo 35 nombres unicos -- "MATRIZ" la comparten 14 empresas. Agrupar
// por nombre de sucursal fusionaria sucursales de empresas distintas en una barra sin sentido.
test("rankingSucursalesConDelta: dos empresas con una sucursal del mismo nombre no se fusionan", () => {
  const mm = (m) => String(m).padStart(2, "0");
  const inst = (empresa, sucursal, mes, cerrada) => instAtencion({
    empresa, sucursal,
    start_date: `2026-${mm(mes)}-01T00:00:00Z`, due_date: `2026-${mm(mes)}-28T00:00:00Z`,
    ...(cerrada ? { status_type: "closed", status: "ejecutado", date_closed: `2026-${mm(mes)}-05T00:00:00Z` } : {}),
  });
  const instances = [
    inst("A", "MATRIZ", 8, true),
    inst("B", "MATRIZ", 8, false),
  ];
  const r = rankingSucursalesConDelta(instances, { ventana: "mes", fecha: "2026-08-01" }, AHORA_ATENCION);
  assert.equal(r.length, 2);
  // Mejor primero, igual que el ranking de empresas: A con 100% antes que B con 0%.
  assert.deepEqual(r.map((x) => [x.empresa, x.sucursal, x.porcentaje]), [["A", "MATRIZ", 100], ["B", "MATRIZ", 0]]);
});

test("rankingSucursalesConDelta: acota a una empresa cuando se le pasa una", () => {
  const inst = (empresa, sucursal) => instAtencion({ empresa, sucursal });
  const instances = [inst("A", "S1"), inst("A", "S2"), inst("B", "S3")];
  const r = rankingSucursalesConDelta(instances, { ventana: "mes", fecha: "2026-08-01", empresa: "A" }, AHORA_ATENCION);
  assert.deepEqual(r.map((x) => x.sucursal), ["S1", "S2"]);
});

// Sin empresa son 51 sucursales en el Excel real: la vista ejecutiva muestra solo las peores.
// El invariante mas facil de romper de toda la funcion: el limite SELECCIONA las peores, pero la
// lista se MUESTRA de mejor a peor. Cortar las primeras de una lista ya ordenada mejor-primero
// daria las 10 MEJORES -- lo contrario de lo que la vista ejecutiva necesita.
test("rankingSucursalesConDelta: el limite se queda con las peores, no con las mejores", () => {
  const inst = (sucursal, cerrada) => instAtencion({
    sucursal, start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    ...(cerrada ? { status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z" } : {}),
  });
  const instances = [inst("BUENA-1", true), inst("BUENA-2", true), inst("MALA-1", false), inst("MALA-2", false)];
  const r = rankingSucursalesConDelta(instances, { ventana: "mes", fecha: "2026-08-01", limite: 2 }, AHORA_ATENCION);
  assert.deepEqual(r.map((x) => x.sucursal).sort(), ["MALA-1", "MALA-2"]);
});

test("rankingSucursalesConDelta: sin empresa devuelve las peores hasta el limite", () => {
  const instances = Array.from({ length: 25 }, (_, i) => instAtencion({ empresa: "A", sucursal: `S${i}` }));
  const r = rankingSucursalesConDelta(instances, { ventana: "mes", fecha: "2026-08-01", limite: 10 }, AHORA_ATENCION);
  assert.equal(r.length, 10);
});

test("rankingSucursalesConDelta: ordena de mejor a peor, igual que el ranking de empresas", () => {
  const mm = (m) => String(m).padStart(2, "0");
  const inst = (sucursal, cerrada) => instAtencion({
    sucursal, start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    ...(cerrada ? { status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z" } : {}),
  });
  const r = rankingSucursalesConDelta([inst("MALA", false), inst("BUENA", true)], { ventana: "mes", fecha: "2026-08-01" }, AHORA_ATENCION);
  assert.deepEqual(r.map((x) => x.sucursal), ["BUENA", "MALA"]);
});

test("rankingEmpresasConDelta: una empresa sin datos en el periodo anterior tiene delta null", () => {
  const instances = [instAtencion({
    empresa: "C", status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z",
  })];
  const r = rankingEmpresasConDelta(instances, { ventana: "mes", fecha: "2026-08-01" }, AHORA_ATENCION);
  assert.equal(r[0].deltaPuntos, null);
});

test("rangoCalendario: cubre las seis ventanas, incluidas mes y anio", () => {
  assert.deepEqual(rangoCalendario("dia", "2026-08-20"), { desde: "2026-08-20", hasta: "2026-08-20" });
  assert.deepEqual(rangoCalendario("semana", "2026-08-20"), { desde: "2026-08-17", hasta: "2026-08-23" });
  assert.deepEqual(rangoCalendario("quincena", "2026-08-20"), { desde: "2026-08-16", hasta: "2026-08-31" });
  assert.deepEqual(rangoCalendario("mes", "2026-08-20"), { desde: "2026-08-01", hasta: "2026-08-31" });
  assert.deepEqual(rangoCalendario("trimestre", "2026-08-20"), { desde: "2026-07-01", hasta: "2026-09-30" });
  assert.deepEqual(rangoCalendario("anio", "2026-08-20"), { desde: "2026-01-01", hasta: "2026-12-31" });
});

test("rangoCalendario: mes de febrero respeta los dias reales", () => {
  assert.deepEqual(rangoCalendario("mes", "2026-02-10"), { desde: "2026-02-01", hasta: "2026-02-28" });
});

test("anclaAlCambiarVentana: elegir 'Hoy' siempre lleva al dia de hoy, venga de donde venga", () => {
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "mes", ventanaNueva: "dia", fecha: "2026-03-01", hoy: "2026-08-20",
  }), "2026-08-20", "'Hoy' es una etiqueta absoluta: no puede mostrar otro dia");
});

test("anclaAlCambiarVentana: si el periodo actual contiene hoy, se re-ancla en hoy", () => {
  // El caso que reporto el usuario: estaba en Mes = agosto (el mes en curso) y al pasar a
  // Semana/Quincena esperaba la semana y la quincena EN CURSO, no las del dia 1.
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "mes", ventanaNueva: "semana", fecha: "2026-08-01", hoy: "2026-08-20",
  }), "2026-08-20");
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "mes", ventanaNueva: "quincena", fecha: "2026-08-01", hoy: "2026-08-20",
  }), "2026-08-20");
});

test("anclaAlCambiarVentana: si el periodo actual NO contiene hoy, se conserva el ancla", () => {
  // Alguien revisando julio no quiere perder su lugar al cambiar de granularidad.
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "mes", ventanaNueva: "semana", fecha: "2026-07-01", hoy: "2026-08-20",
  }), "2026-07-01");
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "anio", ventanaNueva: "mes", fecha: "2025-01-01", hoy: "2026-08-20",
  }), "2025-01-01");
});

test("anclaAlCambiarVentana: subir de granularidad dentro del periodo en curso tambien re-ancla", () => {
  assert.equal(anclaAlCambiarVentana({
    ventanaAnterior: "semana", ventanaNueva: "trimestre", fecha: "2026-08-17", hoy: "2026-08-20",
  }), "2026-08-20");
});

// --- bajaFrecuenciaVencida -------------------------------------------------------------------
// Trimestral/Cuatrimestral/Semestral/Anual vencidas sin cerrar. No mueren al cerrar el mes (a
// diferencia de las cuatro frecuencias cortas) y la ventana `mes` del panel las ubica por
// start_date, asi que una Semestral H1 vive en el balde de enero todo el semestre y no aparece
// en ningun mes donde alguien la busque. Ver panel/CLAUDE.md, pestania Ejecutivo.
function instBaja(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 77, nombre: "Inventario semestral",
    frecuencia: "Semestral", area: "STOCK", periodo: "H1 2026",
    start_date: "2026-01-01T00:00:00Z", due_date: "2026-06-30T00:00:00Z",
    status_type: "open", status: "pendiente", date_closed: null,
    ...over,
  };
}
const AHORA_BAJA = new Date("2026-07-20T00:00:00Z");

test("bajaFrecuenciaVencida: lista la vencida sin cerrar con su periodo y dias de atraso", () => {
  const r = bajaFrecuenciaVencida([instBaja()], {}, AHORA_BAJA);
  assert.equal(r.length, 1);
  assert.equal(r[0].periodo, "H1 2026");
  assert.equal(r[0].frecuencia, "Semestral");
  assert.equal(r[0].diasAtraso, 20);
});

test("bajaFrecuenciaVencida: ignora las cerradas y las que todavia estan en plazo", () => {
  const cerrada = instBaja({ status_type: "closed", date_closed: "2026-06-20T00:00:00Z" });
  const enPlazo = instBaja({ periodo: "H2 2026", due_date: "2026-12-31T00:00:00Z" });
  assert.equal(bajaFrecuenciaVencida([cerrada, enPlazo], {}, AHORA_BAJA).length, 0);
});

test("bajaFrecuenciaVencida: ignora las frecuencias cortas, que si mueren al cerrar el periodo", () => {
  const mensual = instBaja({ frecuencia: "Mensual", periodo: "Junio 2026" });
  const diario = instBaja({ frecuencia: "Diario", periodo: "2026-06-30" });
  assert.equal(bajaFrecuenciaVencida([mensual, diario], {}, AHORA_BAJA).length, 0);
});

// El caso que el tile "Baja frecuencia vencida" reportaba mal: mira solo la instancia de
// start_date mas reciente por tarea+sucursal, asi que un Q1 nunca ejecutado queda tapado por el
// Q3 vigente en plazo y la tarea cuenta como "en plazo". Medido contra el fixture real: el tile
// decia 0 con 10 instancias vencidas.
test("bajaFrecuenciaVencida: una vencida vieja no queda tapada por un periodo posterior en plazo", () => {
  const q1 = instBaja({ frecuencia: "Trimestral", periodo: "1er Trimestre 2026", cod: 5,
    start_date: "2026-01-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z" });
  const q3 = instBaja({ frecuencia: "Trimestral", periodo: "3er Trimestre 2026", cod: 5,
    start_date: "2026-07-01T00:00:00Z", due_date: "2026-09-30T00:00:00Z" });
  const r = bajaFrecuenciaVencida([q3, q1], {}, AHORA_BAJA);
  assert.deepEqual(r.map((x) => x.periodo), ["1er Trimestre 2026"]);
});

test("bajaFrecuenciaVencida: ordena de mayor a menor atraso y respeta el limite", () => {
  const vieja = instBaja({ cod: 1, due_date: "2026-01-31T00:00:00Z" });
  const nueva = instBaja({ cod: 2, due_date: "2026-06-30T00:00:00Z" });
  const r = bajaFrecuenciaVencida([nueva, vieja], { limite: 1 }, AHORA_BAJA);
  assert.deepEqual(r.map((x) => x.cod), [1]);
});

// Sin esto, en la ventana "anio" toda instancia de baja frecuencia ya entra al bloque del
// periodo y se listaria dos veces bajo el mismo titulo.
test("bajaFrecuenciaVencida: excluye lo que ya esta listado en el bloque del periodo", () => {
  const inst = instBaja();
  const excluir = new Set([claveNatural(inst)]);
  assert.equal(bajaFrecuenciaVencida([inst], { excluir }, AHORA_BAJA).length, 0);
});

// Regresion medida el 05/09/2026 en la primera purga masiva (lado Python: merge_instancias).
// En NEOMARKET la contenedora es el SECTOR, asi que un mismo cod corre en varios sectores de la
// misma sucursal en el mismo periodo -- sin el sector, la clave junta dos instancias distintas y
// el `excluir` de bajaFrecuenciaVencida esconde la del sector B porque ya listo la del sector A.
test("claveNatural: distingue dos sectores de la misma sucursal, tarea y periodo", () => {
  const cocina = instBaja({ sector_lista: "COCINA" });
  const produccion = instBaja({ sector_lista: "PRODUCCION" });
  assert.notEqual(claveNatural(cocina), claveNatural(produccion));
});

test("claveNatural: distingue dos periodos de la misma tarea y sucursal", () => {
  const q1 = instBaja({ periodo: "1er Trimestre 2026" });
  const q2 = instBaja({ periodo: "2do Trimestre 2026" });
  assert.notEqual(claveNatural(q1), claveNatural(q2));
  assert.equal(claveNatural(q1), claveNatural({ ...q1, due_date: "otra" }));
});

function instConCriterios(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC1", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo: "Semana 1 2026", responsable: "R1",
    start_date: "2026-01-05T00:00:00Z", due_date: "2026-01-11T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-01-10T00:00:00Z",
    resultado: "CON ANOMALÍAS", comentario: "", criterios: [],
    ...over,
  };
}
const conAnomalia = (criterio, over) => instConCriterios({
  criterios: [{ criterio, resuelto: true, evidencia: 3 }], ...over,
});
const limpia = (criterio, over) => instConCriterios({
  criterios: [{ criterio, resuelto: false, evidencia: null }],
  resultado: "SIN ANOMALÍAS", ...over,
});

test("agruparAnomalias: agrupa por empresa+sucursal+cod+criterio y cuenta ocurrencias", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Sobrante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.equal(issues.length, 2);
  assert.equal(issues[0].criterio, "Faltante");
  assert.equal(issues[0].ocurrencias, 2);
  assert.equal(issues[1].ocurrencias, 1);
});

test("agruparAnomalias: la misma tarea en otra sucursal es otro issue", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { sucursal: "S1" }),
    conAnomalia("Faltante", { sucursal: "S2" }),
  ]);
  assert.equal(issues.length, 2);
});

test("agruparAnomalias: 'Sin anomalías' nunca genera un issue", () => {
  assert.deepEqual(agruparAnomalias([conAnomalia("Sin anomalías")]), []);
});

test("agruparAnomalias: primera y ultima son el start_date min y max", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.equal(iss.primera, "2026-01-05T00:00:00Z");
  assert.equal(iss.ultima, "2026-01-12T00:00:00Z");
});

test("agruparAnomalias: evidencia, comentario y responsable son los de la ocurrencia mas reciente", () => {
  const [iss] = agruparAnomalias([
    instConCriterios({ start_date: "2026-01-05T00:00:00Z", comentario: "viejo", responsable: "Ana",
      criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 1 }] }),
    instConCriterios({ start_date: "2026-01-12T00:00:00Z", comentario: "nuevo", responsable: "Luis",
      criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 9 }] }),
  ]);
  assert.equal(iss.ultimaEvidencia, 9);
  assert.equal(iss.ultimoComentario, "nuevo");
  assert.equal(iss.responsable, "Luis");
});

test("agruparAnomalias: la tira incluye las ejecuciones limpias, para distinguir 2 de 2 de 2 de 40", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
  ]);
  assert.deepEqual(iss.tira.map((c) => c.tuvo), [true, false, true]);
  assert.deepEqual(iss.tira.map((c) => c.periodo), ["S1", "S2", "S3"]);
  assert.equal(iss.ocurrencias, 2);
});

test("agruparAnomalias: la tira se ordena por start_date, no por orden de llegada", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.deepEqual(iss.tira.map((c) => c.periodo), ["S1", "S3"]);
});

test("agruparAnomalias: racha son las ocurrencias consecutivas al final de la tira", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S4", start_date: "2026-01-26T00:00:00Z" }),
  ]);
  assert.equal(iss.racha, 2);
});

test("agruparAnomalias: racha 0 si la ultima ejecucion salio limpia", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
  ]);
  assert.equal(iss.racha, 0);
});

test("agruparAnomalias: la tira se recorta al tope pero ocurrencias y racha son del total", () => {
  const instancias = [];
  for (let n = 1; n <= 30; n++) {
    instancias.push(conAnomalia("Faltante", {
      periodo: `D${n}`,
      start_date: `2026-01-${String(n).padStart(2, "0")}T00:00:00Z`,
    }));
  }
  const [iss] = agruparAnomalias(instancias, { topeTira: 24 });
  assert.equal(iss.tira.length, 24);
  assert.equal(iss.tira[0].periodo, "D7");
  assert.equal(iss.ocurrencias, 30);
  assert.equal(iss.racha, 30);
});

test("agruparAnomalias: ordena por ocurrencias desc y desempata por ultima desc", () => {
  const issues = agruparAnomalias([
    conAnomalia("Pocas", { start_date: "2026-03-01T00:00:00Z", periodo: "M3" }),
    conAnomalia("Muchas", { start_date: "2026-01-05T00:00:00Z", periodo: "M1" }),
    conAnomalia("Muchas", { start_date: "2026-02-05T00:00:00Z", periodo: "M2" }),
  ]);
  assert.deepEqual(issues.map((i) => i.criterio), ["Muchas", "Pocas"]);
});

test("agruparAnomalias: sin instancias devuelve lista vacia", () => {
  assert.deepEqual(agruparAnomalias([]), []);
});

function cerradaCon({ resultado, criterios, ...over }) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "Ana",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-30T00:00:00Z",
    resultado, criterios, comentario: "", ...over,
  };
}
const TILDADO = [{ criterio: "Faltante", resuelto: true, evidencia: 2 }];
const NADA_TILDADO = [{ criterio: "Faltante", resuelto: false, evidencia: null }];
const SOLO_SIN_ANOMALIAS = [{ criterio: "Sin anomalías", resuelto: true, evidencia: null }];

test("inconsistenciasDeCarga: declara CON ANOMALIAS y no tiene ningun criterio tildado", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO })]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
  assert.equal(filas[0].declarado, "CON ANOMALÍAS");
});

test("inconsistenciasDeCarga: tildar solo 'Sin anomalias' no alcanza para declarar CON ANOMALIAS", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: SOLO_SIN_ANOMALIAS })]);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
});

test("inconsistenciasDeCarga: declara SIN ANOMALIAS y si tiene un criterio tildado", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: TILDADO })]);
  assert.equal(filas[0].problema, "declara_sin_con_criterio");
  assert.deepEqual(filas[0].criteriosTildados, ["Faltante"]);
});

const TILDADO_EV0 = [{ criterio: "Faltante", resuelto: true, evidencia: 0 }];

test("inconsistenciasDeCarga: anomalia declarada con el criterio tildado pero evidencia en 0", () => {
  // El 0 es el valor con el que nace el item del checklist, no una medicion: si hubo anomalia,
  // tiene que decir cuanta evidencia se reviso.
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: TILDADO_EV0 })]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].problema, "anomalia_sin_evidencia");
  assert.deepEqual(filas[0].criteriosTildados, ["Faltante"]);
});

test("inconsistenciasDeCarga: evidencia null cuenta igual que 0 (el item quedo sin el sufijo)", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Con anomalía", resuelto: true, evidencia: null }],
  })]);
  assert.equal(filas[0].problema, "anomalia_sin_evidencia");
});

test("inconsistenciasDeCarga: la fila lista SOLO los criterios sin evidencia, no todos los tildados", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS",
    criterios: [
      { criterio: "Faltante", resuelto: true, evidencia: 3 },
      { criterio: "Sobrante", resuelto: true, evidencia: 0 },
    ],
  })]);
  assert.deepEqual(filas[0].criteriosTildados, ["Sobrante"]);
});

test("inconsistenciasDeCarga: una anomalia con evidencia cargada no genera ninguna fila", () => {
  assert.deepEqual(inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: TILDADO })]), []);
});

test("inconsistenciasDeCarga: 'Sin anomalias' tildado nunca exige evidencia (nace sin el sufijo)", () => {
  assert.deepEqual(inconsistenciasDeCarga([cerradaCon({
    resultado: "SIN ANOMALÍAS", criterios: SOLO_SIN_ANOMALIAS,
  })]), []);
});

test("inconsistenciasDeCarga: declara SIN con evidencia en 0 sale una sola vez, como contradiccion", () => {
  // El arreglo ahi es destildar el criterio, no cargar un numero: listarlo tambien como
  // anomalia_sin_evidencia daria el consejo contrario sobre el mismo registro.
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: TILDADO_EV0 })]);
  assert.deepEqual(filas.map((f) => f.problema), ["declara_sin_con_criterio"]);
});

test("inconsistenciasDeCarga: una abierta con evidencia en 0 todavia no se reclama", () => {
  assert.deepEqual(inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS", criterios: TILDADO_EV0,
    status_type: "open", status: "en ejecución", date_closed: null,
  })]), []);
});

test("inconsistenciasDeCarga: cerrada sin cargar RESULTADO", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "", criterios: NADA_TILDADO })]);
  assert.equal(filas[0].problema, "sin_resultado");
});

test("inconsistenciasDeCarga: una carga coherente no genera ninguna fila", () => {
  assert.deepEqual(inconsistenciasDeCarga([
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: TILDADO }),
  ]), []);
});

test("inconsistenciasDeCarga: NO EJECUTADO no cuenta como falta de RESULTADO", () => {
  const noEjecutada = cerradaCon({
    resultado: "", criterios: NADA_TILDADO,
    status_type: "done", status: "no ejecutado", date_closed: null,
  });
  assert.deepEqual(inconsistenciasDeCarga([noEjecutada]), []);
});

test("inconsistenciasDeCarga: una tarea abierta sin cerrar no se evalua por RESULTADO", () => {
  const abierta = cerradaCon({
    resultado: "", criterios: NADA_TILDADO,
    status_type: "open", status: "pendiente", date_closed: null,
  });
  assert.deepEqual(inconsistenciasDeCarga([abierta]), []);
});

test("inconsistenciasDeCarga: sin_responsable aplica tambien a las abiertas", () => {
  const abiertaSinAsignar = cerradaCon({
    resultado: "", criterios: NADA_TILDADO, responsable: "",
    status_type: "open", status: "pendiente", date_closed: null,
  });
  const filas = inconsistenciasDeCarga([abiertaSinAsignar]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].problema, "sin_responsable");
});

test("inconsistenciasDeCarga: una instancia con dos problemas genera dos filas", () => {
  const filas = inconsistenciasDeCarga([
    cerradaCon({ resultado: "", criterios: NADA_TILDADO, responsable: "   " }),
  ]);
  assert.deepEqual(filas.map((f) => f.problema).sort(), ["sin_responsable", "sin_resultado"]);
});

test("inconsistenciasDeCarga: el campo se llama 'problema', nunca 'tipo' (tipo ya es tipo de tarea)", () => {
  const filas = inconsistenciasDeCarga([
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO, tipo: "CAMPO" }),
  ]);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
  assert.equal(filas[0].tipo, undefined);
});

test("resumenInconsistencias: cuenta cada problema por separado y el total", () => {
  const r = resumenInconsistencias([
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: TILDADO }),
    cerradaCon({ resultado: "", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: NADA_TILDADO, responsable: "" }),
  ]);
  assert.deepEqual(r, {
    declaraConSinCriterio: 1, anomaliaSinEvidencia: 0, declaraSinConCriterio: 1,
    sinResultado: 1, sinResponsable: 1, evidenciaAtipica: 0, total: 4,
  });
});

test("resumenInconsistencias: sin instancias devuelve ceros, no null", () => {
  assert.deepEqual(resumenInconsistencias([]), {
    declaraConSinCriterio: 0, anomaliaSinEvidencia: 0, declaraSinConCriterio: 0,
    sinResultado: 0, sinResponsable: 0, evidenciaAtipica: 0, total: 0,
  });
});

function cierre(diasRespectoVencimiento, over = {}) {
  const due = new Date("2026-08-15T00:00:00Z");
  const closed = new Date(due.getTime() + diasRespectoVencimiento * 86400000);
  return {
    empresa: "E1", sucursal: "S1", cod: 1, nombre: "T", periodo: "P", frecuencia: "Mensual",
    status_type: "closed", status: "ejecutado",
    due_date: due.toISOString(), date_closed: closed.toISOString(),
    start_date: "2026-08-01T00:00:00Z", criterios: [], ...over,
  };
}

test("histogramaCierre: devuelve los seis bins fijos siempre, en orden", () => {
  const bins = histogramaCierre([]);
  assert.equal(bins.length, 6);
  assert.deepEqual(bins.map((b) => b.cantidad), [0, 0, 0, 0, 0, 0]);
  assert.match(bins[2].etiqueta, /vencimiento/);
});

test("histogramaCierre: ubica cada cierre en su bin", () => {
  const bins = histogramaCierre([
    cierre(-20), cierre(-8), cierre(-3), cierre(0), cierre(0), cierre(4), cierre(15), cierre(60),
  ]);
  assert.deepEqual(bins.map((b) => b.cantidad), [2, 1, 2, 1, 1, 1]);
});

test("histogramaCierre: ignora abiertas, NO EJECUTADO y cerradas sin fecha", () => {
  const bins = histogramaCierre([
    cierre(0, { status_type: "open", status: "pendiente" }),
    cierre(0, { status_type: "done", status: "no ejecutado" }),
    cierre(0, { date_closed: null }),
    cierre(0, { due_date: null }),
    cierre(0),
  ]);
  assert.equal(bins.reduce((s, b) => s + b.cantidad, 0), 1);
});

test("histogramaCierre: los bordes -8, -7, -1, +1, +7, +8, +30, +31 caen donde deben", () => {
  const en = (d) => histogramaCierre([cierre(d)]).findIndex((b) => b.cantidad === 1);
  assert.equal(en(-8), 0);
  assert.equal(en(-7), 1);
  assert.equal(en(-1), 1);
  assert.equal(en(1), 3);
  assert.equal(en(7), 3);
  assert.equal(en(8), 4);
  assert.equal(en(30), 4);
  assert.equal(en(31), 5);
});

// Mismo criterio que diasAtraso (ceil): el tile "Cumplidas con atraso" del Ejecutivo y este
// histograma tienen que contar lo mismo. Con Math.round, un cierre de menos de 12h despues del
// vencimiento caia en el bin "El dia del vencimiento" -- 15 de las 28 cumplidas tarde de
// septiembre 2026 estaban ahi, medido contra el snapshot real.
test("histogramaCierre: un cierre tarde de menos de 12h ya cuenta como 1 d tarde", () => {
  const horas = (h) => histogramaCierre([cierre(h / 24)]).findIndex((b) => b.cantidad === 1);
  assert.equal(horas(8), 3);
  assert.equal(horas(0.5), 3);
  assert.equal(horas(23), 3);
  // El lado "antes" no cambia: sigue redondeando, un cierre horas antes del vencimiento no es
  // "1 d antes" ni deja de ser del dia del vencimiento por unos minutos.
  assert.equal(horas(-8), 2);
  assert.equal(horas(0), 2);
});

// --- Tasa de anomalias (% de ejecuciones afectadas) -------------------------------------------
// El conteo crudo de anomalias favorece a las sucursales chicas: BOX MARIANO es 5a por cantidad
// (40) pero 13,7% de sus 204 ejecuciones, debajo de BOX AHO AHO (22 anomalias, 16,9% de 130).

test("ejecucionesPorGrupo: cuenta instancias por campo de la instancia", () => {
  const conteo = ejecucionesPorGrupo([
    instConCriterios({ sucursal: "S1" }),
    instConCriterios({ sucursal: "S1" }),
    instConCriterios({ sucursal: "S2" }),
  ], "sucursal");
  assert.equal(conteo.get("S1"), 2);
  assert.equal(conteo.get("S2"), 1);
});

// "criterio" no es un campo de la instancia: el denominador honesto de un criterio son las
// ejecuciones cuyo checklist LO INCLUYE, tildado o no. Con el total general, un criterio que
// existe en una sola tarea se lee siempre como raro.
test("ejecucionesPorGrupo: por criterio cuenta el checklist, tildado o no", () => {
  const conteo = ejecucionesPorGrupo([
    instConCriterios({ criterios: [
      { criterio: "Faltante", resuelto: true }, { criterio: "Sobrante", resuelto: false }] }),
    instConCriterios({ criterios: [{ criterio: "Faltante", resuelto: false }] }),
  ], "criterio");
  assert.equal(conteo.get("Faltante"), 2);
  assert.equal(conteo.get("Sobrante"), 1);
});

test("ejecucionesPorGrupo: 'Sin anomalias' no es un criterio del denominador", () => {
  const conteo = ejecucionesPorGrupo([
    instConCriterios({ criterios: [{ criterio: "Sin anomalías", resuelto: false }] }),
  ], "criterio");
  assert.equal(conteo.has("Sin anomalías"), false);
});

test("rankingAnomaliasConTasa: count sigue siendo criterios tildados; la tasa es sobre instancias", () => {
  // Una sola ejecucion con DOS criterios tildados: 2 anomalias, pero 1 de 1 instancia = 100%,
  // nunca 200%.
  const inst = instConCriterios({ criterios: [
    { criterio: "Faltante", resuelto: true }, { criterio: "Sobrante", resuelto: true }] });
  const ejecutadas = [inst, instConCriterios({ periodo: "S2", criterios: [] })];
  const [fila] = rankingAnomaliasConTasa(anomaliasDe(ejecutadas), ejecutadas, "sucursal");
  assert.equal(fila.count, 2);
  assert.equal(fila.afectadas, 1);
  assert.equal(fila.ejecuciones, 2);
  assert.equal(fila.tasa, 50);
});

// Una anomalia cargada en una tarea todavia abierta cuenta como anomalia, pero no puede entrar a
// una tasa cuyo denominador son ejecuciones: sin esto la tasa podria pasar de 100%.
test("rankingAnomaliasConTasa: una anomalia de una instancia no ejecutada no entra a la tasa", () => {
  const abierta = instConCriterios({
    periodo: "S2", status_type: "open", status: "pendiente", date_closed: null,
    criterios: [{ criterio: "Faltante", resuelto: true }],
  });
  const ejecutada = instConCriterios({ criterios: [{ criterio: "Faltante", resuelto: true }] });
  const todas = [ejecutada, abierta];
  const [fila] = rankingAnomaliasConTasa(anomaliasDe(todas), todas.filter(isCumplida), "sucursal");
  assert.equal(fila.count, 2);
  assert.equal(fila.afectadas, 1);
  assert.equal(fila.ejecuciones, 1);
  assert.equal(fila.tasa, 100);
});

test("rankingAnomaliasConTasa: sin ninguna ejecucion la tasa es null, no 0 ni NaN", () => {
  const abierta = instConCriterios({
    status_type: "open", status: "pendiente", date_closed: null,
    criterios: [{ criterio: "Faltante", resuelto: true }],
  });
  const [fila] = rankingAnomaliasConTasa(anomaliasDe([abierta]), [], "sucursal");
  assert.equal(fila.ejecuciones, 0);
  assert.equal(fila.tasa, null);
});

test("rankingAnomaliasConTasa: orden por defecto es por cantidad, como el ranking de siempre", () => {
  const ejecutadas = [
    ...Array.from({ length: 3 }, (_, n) => instConCriterios({
      sucursal: "GRANDE", periodo: `S${n}`, criterios: [{ criterio: "Faltante", resuelto: true }] })),
    instConCriterios({ sucursal: "CHICA", criterios: [{ criterio: "Faltante", resuelto: true }] }),
  ];
  const filas = rankingAnomaliasConTasa(anomaliasDe(ejecutadas), ejecutadas, "sucursal");
  assert.deepEqual(filas.map((f) => f.sucursal), ["GRANDE", "CHICA"]);
});

// El orden es ESTRICTAMENTE por tasa, sin ninguna regla invisible: primero se relegaba la muestra
// chica (se leia como un ranking roto: 30%, 9%, 7%, 29%) y despues se la atenuaba (se leia como
// atenuado arbitrario, porque el denominador ya no esta en la barra). Las dos correcciones salieron
// de revisar el panel el 2026-09-11. El aviso de muestra chica vive en el tooltip y en la nota.
test("rankingAnomaliasConTasa: orden 'tasa' ordena por tasa, sin relegar la muestra chica", () => {
  const grande = Array.from({ length: 12 }, (_, n) => instConCriterios({
    sucursal: "GRANDE", periodo: `S${n}`,
    criterios: [{ criterio: "Faltante", resuelto: n < 6 }],
  }));
  const chica = [instConCriterios({
    sucursal: "CHICA", criterios: [{ criterio: "Faltante", resuelto: true }] })];
  const ejecutadas = [...grande, ...chica];
  const filas = rankingAnomaliasConTasa(
    anomaliasDe(ejecutadas), ejecutadas, "sucursal", { orden: "tasa" });
  assert.deepEqual(filas.map((f) => f.sucursal), ["CHICA", "GRANDE"]);
  assert.equal(filas[0].tasa, 100);
  assert.equal(filas[1].tasa, 50);
  // Ninguna fila queda marcada para tratarla distinto: el orden es el porcentaje y nada mas.
  assert.equal("muestraInsuficiente" in filas[0], false);
});

test("rankingAnomaliasConTasa: entre dos con muestra suficiente gana la tasa mas alta", () => {
  const mk = (sucursal, total, conAnom) => Array.from({ length: total }, (_, n) => instConCriterios({
    sucursal, periodo: `S${n}`, criterios: [{ criterio: "Faltante", resuelto: n < conAnom }] }));
  const ejecutadas = [...mk("VOLUMEN", 40, 8), ...mk("TASA", 10, 4)];
  const filas = rankingAnomaliasConTasa(
    anomaliasDe(ejecutadas), ejecutadas, "sucursal", { orden: "tasa" });
  assert.deepEqual(filas.map((f) => f.sucursal), ["TASA", "VOLUMEN"]);
  assert.equal(filas[0].tasa, 40);
  assert.equal(filas[1].tasa, 20);
});

test("agruparAnomalias: cada issue trae sus ejecuciones y su tasa", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    limpia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
    limpia("Faltante", { periodo: "S4", start_date: "2026-01-26T00:00:00Z" }),
  ]);
  assert.equal(issues[0].ocurrencias, 1);
  assert.equal(issues[0].ejecuciones, 4);
  assert.equal(issues[0].tasa, 25);
});

test("agruparAnomalias: la tasa del issue ignora los periodos que no se ejecutaron", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z",
      status_type: "open", status: "pendiente", date_closed: null }),
  ]);
  assert.equal(issues[0].ejecuciones, 1);
  assert.equal(issues[0].tasa, 100);
});

// El numerador de la tasa del issue NO es `ocurrencias`: ocurrencias cuenta todas las veces que
// se tildo el criterio, incluidas las instancias que nunca se ejecutaron, y el denominador son
// solo ejecuciones. En produccion (ventana año) son 11 de 365 issues: BOX SAN JOSE T52
// "Sobrante" tiene ocurrencias=8 sobre 16 ejecuciones y una tasa de 44% (7/16), no 50%.
test("agruparAnomalias: expone el numerador real de la tasa, distinto de ocurrencias", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z",
      status_type: "open", status: "pendiente", date_closed: null }),
    limpia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
  ]);
  assert.equal(iss.ocurrencias, 2);
  assert.equal(iss.ejecuciones, 2);
  assert.equal(iss.ejecucionesConAnomalia, 1);
  assert.equal(iss.tasa, 50);
});

// La columna se llama "Últimas ejecuciones" y la tira pintaba de gris (= ejecucion limpia) los
// periodos que NADIE ejecuto. Medido en produccion (septiembre 2026, Tarea 115): BOX AHO AHO
// dibujaba 10 celdas para 3 ejecuciones -- 7 pendientes leidas como "salio bien". Ademas dejaba
// la tira con un largo distinto del denominador de la tasa que tiene al lado (10 vs 7 en BOX SAN
// JOSE), que fue como se descubrio.
test("agruparAnomalias: la tira dibuja solo ejecuciones, no los periodos sin ejecutar", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    limpia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z",
      status_type: "open", status: "pendiente", date_closed: null }),
  ]);
  assert.deepEqual(iss.tira.map((c) => c.periodo), ["S1", "S2"]);
  assert.equal(iss.tira.length, iss.ejecuciones);
});

// La racha son ejecuciones fallidas consecutivas. Una tarea que todavia no se ejecuto no es una
// ejecucion limpia: cortaba la racha y borraba el badge "N seguidas" -- en produccion, BOX SAN
// JOSE llevaba 7 ejecuciones seguidas con anomalia en la Tarea 115 y mostraba racha 0, porque el
// periodo del dia seguia pendiente.
test("agruparAnomalias: un periodo pendiente no corta la racha", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    limpia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z",
      status_type: "open", status: "pendiente", date_closed: null }),
  ]);
  assert.equal(iss.racha, 2);
});

// --- conteoMensualPorEntidad (gráfico de cantidad de tareas de Evolución) ---

const inst = (empresa, due) => ({ empresa, due_date: due, start_date: due });

test("conteoMensualPorEntidad: cuenta por entidad y por mes, y los totales de mes suman todas las instancias", () => {
  const { series, otras, totalesMes } = conteoMensualPorEntidad([
    inst("A", "2026-01-10T23:59:59Z"), inst("A", "2026-01-20T23:59:59Z"), inst("A", "2026-03-01T23:59:59Z"),
    inst("B", "2026-01-05T23:59:59Z"),
  ], { claveDe: (i) => i.empresa });
  assert.equal(otras, null);
  assert.deepEqual(series.map((s) => [s.clave, s.total]), [["A", 3], ["B", 1]]);
  assert.equal(series[0].meses[0], 2);
  assert.equal(series[0].meses[2], 1);
  assert.equal(totalesMes[0], 3);
  assert.equal(totalesMes.reduce((a, b) => a + b, 0), 4);
});

test("conteoMensualPorEntidad: bucketea por due_date y cae a start_date sin due_date (S/necesidad), igual que tendenciaMensual", () => {
  const { series } = conteoMensualPorEntidad([
    { empresa: "A", start_date: "2026-08-25T00:00:00Z", due_date: "2026-09-06T23:59:59Z" },
    { empresa: "A", start_date: "2026-04-02T00:00:00Z", due_date: null },
    { empresa: "A", start_date: null, due_date: null },
  ], { claveDe: (i) => i.empresa });
  assert.equal(series[0].meses[8], 1, "la Semanal a caballo cae en el mes en que vence");
  assert.equal(series[0].meses[3], 1);
  assert.equal(series[0].total, 2, "sin ninguna fecha no se cuenta");
});

test("conteoMensualPorEntidad: más entidades que `top` se agrupan en otras, que conserva el total por mes", () => {
  const datos = ["A", "A", "A", "B", "B", "C", "D"].map((e) => inst(e, "2026-02-10T23:59:59Z"));
  const { series, otras, totalesMes } = conteoMensualPorEntidad(datos, { claveDe: (i) => i.empresa, top: 2 });
  assert.deepEqual(series.map((s) => s.clave), ["A", "B"]);
  assert.deepEqual({ cantidad: otras.cantidad, total: otras.total, feb: otras.meses[1] }, { cantidad: 2, total: 2, feb: 2 });
  assert.equal(totalesMes[1], 7);
});

test("conteoMensualPorEntidad: empate de total se desempata por nombre (el color de cada entidad es estable)", () => {
  const datos = [inst("Zeta", "2026-01-10T23:59:59Z"), inst("Alfa", "2026-01-10T23:59:59Z")];
  const { series } = conteoMensualPorEntidad(datos, { claveDe: (i) => i.empresa });
  assert.deepEqual(series.map((s) => s.nombre), ["Alfa", "Zeta"]);
});

test("conteoMensualPorEntidad: nombreDe separa la clave del nombre visible (nivel tarea)", () => {
  const { series } = conteoMensualPorEntidad(
    [{ cod: 55, nombre: "Arqueo", due_date: "2026-05-01T23:59:59Z" }],
    { claveDe: (i) => i.cod, nombreDe: (i) => `Tarea ${i.cod}: ${i.nombre}` },
  );
  assert.equal(series[0].clave, 55);
  assert.equal(series[0].nombre, "Tarea 55: Arqueo");
});

test("conteoMensualPorEntidad: sin instancias devuelve doce ceros y ninguna serie", () => {
  const r = conteoMensualPorEntidad([], { claveDe: (i) => i.empresa });
  assert.deepEqual(r, { series: [], otras: null, totalesMes: Array(12).fill(0) });
});

// --- Sucursales homónimas entre empresas (sucursal_clave) ---

test("sucursalesAmbiguas: solo los nombres que aparecen en más de una empresa", () => {
  const filas = [
    { empresa: "A", sucursal: "MATRIZ" }, { empresa: "B", sucursal: "MATRIZ" },
    { empresa: "A", sucursal: "CDE" }, { empresa: "A", sucursal: "CDE" },
  ];
  assert.deepEqual([...sucursalesAmbiguas(filas)], ["MATRIZ"]);
});

test("conSucursalClave: el nombre ambiguo lleva la empresa; el único queda corto", () => {
  const filas = conSucursalClave([
    { empresa: "A", sucursal: "MATRIZ" }, { empresa: "B", sucursal: "MATRIZ" }, { empresa: "A", sucursal: "CDE" },
  ]);
  assert.deepEqual(filas.map((f) => f.sucursal_clave), ["MATRIZ · A", "MATRIZ · B", "CDE"]);
});

test("conSucursalClave: la ambigüedad se decide contra el universo, no contra las filas recibidas", () => {
  const universo = [{ empresa: "A", sucursal: "MATRIZ" }, { empresa: "B", sucursal: "MATRIZ" }];
  const [fila] = conSucursalClave([{ empresa: "A", sucursal: "MATRIZ" }], universo);
  assert.equal(fila.sucursal_clave, "MATRIZ · A");
});

test("coincideSucursalClave: acepta la forma corta y la larga de la misma sucursal, nunca la de otra empresa", () => {
  const [fila] = conSucursalClave([{ empresa: "A", sucursal: "CDE" }]);
  assert.equal(coincideSucursalClave(fila, "CDE"), true);
  assert.equal(coincideSucursalClave(fila, "CDE · A"), true);
  assert.equal(coincideSucursalClave(fila, "CDE · B"), false);
});

// --- serieTendencia ---

test("serieTendencia: en la ventana anio son los 12 meses de ese año, no 12 años", () => {
  const serie = serieTendencia([
    { frecuencia: "Mensual", status_type: "closed", start_date: "2026-03-01", due_date: "2026-03-31T23:59:59Z", date_closed: "2026-03-20" },
  ], { ventana: "anio", fecha: "2026-06-15" }, new Date("2027-01-10"));
  assert.equal(serie.length, 12);
  assert.deepEqual([serie[0].ancla.slice(0, 7), serie[11].ancla.slice(0, 7)], ["2026-01", "2026-12"]);
  assert.equal(serie[2].porcentaje, 100);
  assert.ok(serie.every((p) => p.ventana === "mes"));
});

test("serieTendencia: las demás ventanas siguen siendo los últimos 12 períodos de esa ventana", () => {
  const serie = serieTendencia([], { ventana: "semana", fecha: "2026-08-20" }, new Date("2026-09-01"));
  assert.equal(serie.length, 12);
  assert.ok(serie.every((p) => p.ventana === "semana"));
});

// --- conteoMensualPorEntidad con unidadDe / orden (gráfico de tareas de Evolución) ---

const unidadTarea = (i) => JSON.stringify([i.empresa, i.sucursal, i.sector_lista, i.cod]);

test("conteoMensualPorEntidad con unidadDe: una Diaria cuenta 1 por mes, no una por instancia", () => {
  const diaria = ["2026-01-05", "2026-01-06", "2026-01-07", "2026-02-02"].map((d) =>
    ({ empresa: "A", sucursal: "S", sector_lista: "X", cod: 1, due_date: `${d}T23:59:59Z` }));
  const { series } = conteoMensualPorEntidad(diaria, { claveDe: (i) => i.empresa, unidadDe: unidadTarea });
  assert.equal(series[0].meses[0], 1);
  assert.equal(series[0].meses[1], 1);
  assert.equal(series[0].total, 1, "el total del año son las tareas distintas del año, no la suma de los meses");
});

test("conteoMensualPorEntidad con unidadDe: el mismo cod en dos sucursales son dos tareas", () => {
  const filas = ["S1", "S2"].map((s) => ({ empresa: "A", sucursal: s, sector_lista: "X", cod: 55, due_date: "2026-03-10T23:59:59Z" }));
  const { series } = conteoMensualPorEntidad(filas, { claveDe: (i) => i.empresa, unidadDe: unidadTarea });
  assert.equal(series[0].meses[2], 2);
});

test("conteoMensualPorEntidad con orden: respeta las series y su orden aunque el ranking propio sea otro", () => {
  const filas = [
    ...Array.from({ length: 3 }, () => ({ empresa: "A", due_date: "2026-01-10T23:59:59Z" })),
    ...Array.from({ length: 5 }, () => ({ empresa: "B", due_date: "2026-01-10T23:59:59Z" })),
    { empresa: "C", due_date: "2026-01-10T23:59:59Z" },
  ];
  const r = conteoMensualPorEntidad(filas, { claveDe: (i) => i.empresa, orden: ["A", "B"] });
  assert.deepEqual(r.series.map((s) => s.clave), ["A", "B"], "A sigue primera (mismo color) aunque B tenga más");
  assert.deepEqual({ cantidad: r.otras.cantidad, total: r.otras.total }, { cantidad: 1, total: 1 });
  assert.equal(r.totalesMes[0], 9);
});

// --- evidencia_atipica (Calidad) -------------------------------------------------------------------
// Tabla con la forma que publica el snapshot (unidades_evidencia). E1 -> grupo BOX.
const TABLA_UNIDADES = {
  grupos: { E1: "BOX" },
  unidades: { "BOX|7|faltante": "gs", "BOX|7|sobrante": "gs", "BOX|7|incumplimiento de procedimientos": "cantidad" },
};

test("inconsistenciasDeCarga: evidencia por encima del tope de su unidad -> evidencia_atipica", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Sobrante", resuelto: true, evidencia: 462149103147 }],
  })], { tabla: TABLA_UNIDADES });
  assert.deepEqual(filas.map((f) => f.problema), ["evidencia_atipica"]);
  // La fila dice el valor, que es lo que hay que ir a corregir.
  assert.deepEqual(filas[0].criteriosTildados, ["Sobrante: 462.149.103.147"]);
});

test("inconsistenciasDeCarga: sin tabla de unidades no se evalua evidencia_atipica", () => {
  // Un snapshot viejo (sin unidades_evidencia) no puede saber si 462 mil millones es Gs o cajas.
  const filas = inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Sobrante", resuelto: true, evidencia: 462149103147 }],
  })]);
  assert.deepEqual(filas, []);
});

test("inconsistenciasDeCarga: evidencia_atipica por mediana usa la referencia, no el recorte", () => {
  const normal = (evidencia, periodo) => cerradaCon({
    periodo, resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Incumplimiento de procedimientos", resuelto: true, evidencia }],
  });
  const referencia = [1, 1, 2, 1, 3].map((ev, i) => normal(ev, `P${i}`));
  const rara = normal(5000, "P9");
  const filas = inconsistenciasDeCarga([rara], { tabla: TABLA_UNIDADES, referencia: [...referencia, rara] });
  assert.deepEqual(filas.map((f) => f.problema), ["evidencia_atipica"]);
});

test("inconsistenciasDeCarga: evidencia_atipica es independiente de los problemas de RESULTADO", () => {
  // Declara SIN con un criterio tildado (contradiccion) Y ademas ese criterio tiene un valor
  // imposible: son dos arreglos distintos y la fila sale dos veces, una por problema.
  const filas = inconsistenciasDeCarga([cerradaCon({
    resultado: "SIN ANOMALÍAS",
    criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 20_000_000_000 }],
  })], { tabla: TABLA_UNIDADES });
  assert.deepEqual(filas.map((f) => f.problema).sort(), ["declara_sin_con_criterio", "evidencia_atipica"]);
});

test("inconsistenciasDeCarga: evidencia_atipica tambien en tareas abiertas", () => {
  // El valor se excluye de los totales de Magnitud cualquiera sea el estado de la tarea, asi que
  // tiene que listarse igual: si no, el total excluiria algo que no figura en ninguna parte.
  const filas = inconsistenciasDeCarga([cerradaCon({
    status_type: "open", status: "pendiente", date_closed: null, resultado: "",
    criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 20_000_000_000 }],
  })], { tabla: TABLA_UNIDADES });
  assert.deepEqual(filas.map((f) => f.problema), ["evidencia_atipica"]);
});

test("inconsistenciasDeCarga: un valor normal no es atipico", () => {
  assert.deepEqual(inconsistenciasDeCarga([cerradaCon({
    resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 45000 }],
  })], { tabla: TABLA_UNIDADES }), []);
});

test("resumenInconsistencias: cuenta evidencia_atipica y la suma al total", () => {
  const r = resumenInconsistencias([cerradaCon({
    resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 20_000_000_000 }],
  })], { tabla: TABLA_UNIDADES });
  assert.equal(r.evidenciaAtipica, 1);
  assert.equal(r.total, 1);
});

// --- 2026-12-23: la misma sucursal en dos empresas (MATRIZ está en 14) ---------------------------
const homonima = (empresa, extra = {}) => ({
  empresa, sucursal: "MATRIZ", sector_lista: "ADM", cod: 3, nombre: "Revisión", frecuencia: "Anual", periodo: "Año 2026",
  start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open", date_closed: null, ...extra,
});

test("tareasBajaFrecuencia: dos empresas con la misma sucursal son dos entradas", () => {
  const [t] = tareasBajaFrecuencia([homonima("A"), homonima("B", { status_type: "closed", date_closed: "2026-07-01T00:00:00Z" })], "mes", NOW);
  assert.deepEqual(t.sucursales.map((s) => [s.empresa, s.estado]).sort(), [["A", "en_plazo"], ["B", "cumplida"]]);
});

test("desglosePorSucursal y periodosDeSucursal no mezclan empresas con la misma sucursal", () => {
  const instances = [homonima("A"), homonima("B", { due_date: "2026-07-01T00:00:00Z" })];
  const filas = desglosePorSucursal(instances, 3, NOW);
  assert.deepEqual(filas.map((f) => [f.empresa, f.esperadas]), [["A", 0], ["B", 1]]);
  assert.deepEqual(periodosDeSucursal(instances, 3, filas[1], NOW).map((p) => p.estado), ["vencida_abierta"]);
});

test("bajaFrecuenciaVencida: con limite Infinity devuelve todas, no solo diez", () => {
  const muchas = Array.from({ length: 16 }, (_, i) => homonima(`E${i}`, { due_date: "2026-06-30T00:00:00Z" }));
  assert.equal(bajaFrecuenciaVencida(muchas, { limite: Infinity }, NOW).length, 16);
});

// --- Comparación a la misma altura ---------------------------------------------------------------
const diaria = (fecha, cerradaEl = null, extra = {}) => ({
  empresa: "A", sucursal: "S", sector_lista: "ADM", cod: 1, nombre: "Diaria", frecuencia: "Diario", periodo: fecha, area: "OP",
  start_date: `${fecha}T00:00:00Z`, due_date: `${fecha}T23:59:59Z`,
  status_type: cerradaEl ? "closed" : "open", status: cerradaEl ? "ejecutado" : "pendiente",
  date_closed: cerradaEl ? `${cerradaEl}T12:00:00Z` : null, ...extra,
});
const DIA_10 = new Date("2026-08-10T12:00:00Z");
const MES_AGO = { ventana: "mes", fecha: "2026-08-10" };

test("instanciasAlCorte: lo cerrado después del corte vuelve a estar abierto; lo de antes no cambia", () => {
  const [a, b] = instanciasAlCorte([diaria("2026-07-01", "2026-07-02"), diaria("2026-07-01", "2026-07-20")], new Date("2026-07-10T00:00:00Z"));
  assert.equal(isCumplida(a), true);
  assert.equal(isCumplida(b), false);
});

test("corteAnterior: mismo punto del período anterior, y null si el período ya terminó", () => {
  assert.equal(corteAnterior(MES_AGO, DIA_10).toISOString(), "2026-07-10T12:00:00.000Z");
  assert.equal(corteAnterior({ ventana: "mes", fecha: "2026-06-10" }, DIA_10), null);
});

test("corteAnterior: el 31 contra un mes de 30 días no se pasa al mes siguiente", () => {
  const corte = corteAnterior({ ventana: "mes", fecha: "2026-07-31" }, new Date("2026-07-31T20:00:00Z"));
  assert.equal(corte.toISOString(), "2026-06-30T23:59:59.999Z");
});

test("compararConPeriodoAnterior: en curso compara a la misma altura, sin los cierres posteriores", () => {
  const instances = [
    diaria("2026-08-03", "2026-08-03"), diaria("2026-08-04", "2026-08-04"),
    diaria("2026-07-03", "2026-07-03"), diaria("2026-07-04", "2026-07-25"),   // tarde: al 10/07 seguía abierta
    diaria("2026-07-20", "2026-07-20"),                                       // al 10/07 no existía
  ];
  const r = compararConPeriodoAnterior(instances, MES_AGO, DIA_10);
  assert.equal(r.corte, "2026-07-10");
  assert.deepEqual([r.anterior.cumplidas, r.anterior.esperadas, r.deltaPuntos], [1, 2, 50]);
  // Terminado agosto, mes completo contra mes completo.
  const entero = compararConPeriodoAnterior(instances, MES_AGO, new Date("2026-09-15T00:00:00Z"));
  assert.deepEqual([entero.corte, entero.anterior.esperadas], [null, 3]);
});

test("ritmoPeriodo: el último punto es ahora y coincide con el % del período", () => {
  const instances = [diaria("2026-08-03", "2026-08-03"), diaria("2026-08-04"), diaria("2026-08-05", "2026-08-07"), diaria("2026-08-20")];
  const puntos = ritmoPeriodo(instances, MES_AGO, DIA_10);
  const actual = compararConPeriodoAnterior(instances, MES_AGO, DIA_10).actual;
  assert.equal(puntos.length, 10);
  assert.deepEqual([puntos.at(-1).cumplidas, puntos.at(-1).esperadas], [actual.cumplidas, actual.esperadas]);
  // El 5 ya venció pero se cerró recién el 7.
  assert.deepEqual([puntos[4].cumplidas, puntos[4].esperadas], [1, 3]);
});

test("ritmoPeriodo: un período terminado llega a su último día; un día solo no tiene ritmo; el año va por semana", () => {
  assert.equal(ritmoPeriodo([], { ventana: "mes", fecha: "2026-07-01" }, DIA_10).at(-1).fecha, "2026-07-31");
  assert.deepEqual(ritmoPeriodo([], { ventana: "dia", fecha: "2026-08-10" }, DIA_10), []);
  const anual = ritmoPeriodo([], { ventana: "anio", fecha: "2025-01-01" }, DIA_10);
  assert.equal(anual.at(-1).fecha, "2025-12-31");
  assert.ok(anual.length <= 54);
});

test("proximosVencimientos: hoy a hoy+6, solo lo abierto, y los totales cierran", () => {
  const p = proximosVencimientos([
    diaria("2026-08-10", null, { responsable: "Ana" }), diaria("2026-08-16", null, { responsable: "Ana" }),
    diaria("2026-08-12"), diaria("2026-08-17"), diaria("2026-08-11", "2026-08-10"), diaria("2026-08-09"),
  ], {}, DIA_10);
  assert.deepEqual([p.fechas[0], p.fechas[6]], ["2026-08-10", "2026-08-16"]);
  assert.deepEqual(p.totales, [1, 0, 1, 0, 0, 0, 1]);
  assert.deepEqual(p.filas.map((f) => [f.responsable, f.total]), [["Ana", 2], ["Sin responsable", 1]]);
});

test("matrizSucursalArea: homónimas separadas, de peor a mejor, y un área sin esperadas es null y no 0", () => {
  const m = matrizSucursalArea([
    diaria("2026-08-03", "2026-08-03", { empresa: "A", sucursal: "MATRIZ", area: "OP" }),
    diaria("2026-08-03", null, { empresa: "B", sucursal: "MATRIZ", area: "FIN" }),
  ], DIA_10);
  assert.deepEqual(m.areas, ["FIN", "OP"]);
  assert.deepEqual(m.filas.map((f) => f.porcentaje), [0, 100]);
  assert.deepEqual(m.filas[0].celdas.map((c) => c.porcentaje), [0, null]);
  assert.equal(m.general.porcentaje, 50);
});
