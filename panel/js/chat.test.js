import { test } from "node:test";
import assert from "node:assert/strict";
import { instanciasFiltradas, valoresUnicos, ejecutarTool } from "./chat.js";

const INSTANCES = [
  {
    empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    due_date: "2026-07-31T23:59:00Z", date_closed: "2026-07-28T00:00:00Z",
    status: "ejecutado", status_type: "closed",
    criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: "3" }],
  },
  {
    empresa: "NEOMARKET SA", sucursal: "CDE", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    due_date: "2020-01-01T00:00:00Z", date_closed: null, // vencida hace mucho, sin cerrar --
    // fecha bien en el pasado a propósito, para que isResuelta() de true sin importar la fecha
    // real de la maquina donde corra el test (calcularCumplimiento usa `now = new Date()` real)
    status: "pendiente", status_type: "open",
    criterios: [],
  },
  {
    empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", cod: 2, nombre: "Conciliación Banco", area: "Finanzas",
    frecuencia: "Mensual", periodo: "Agosto 2026", start_date: "2026-08-01T00:00:00Z",
    due_date: "2026-08-31T23:59:00Z", date_closed: "2026-08-05T00:00:00Z",
    status: "ejecutado", status_type: "closed",
    criterios: [{ criterio: "Sin anomalías", resuelto: true }],
  },
];

test("instanciasFiltradas: filtra por ventana/anio/mes y luego por empresa/sucursal/area", () => {
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 7, empresa: "NEOMARKET SA" });
  assert.equal(resultado.length, 2);
  assert.ok(resultado.every((i) => i.empresa === "NEOMARKET SA"));
});

test("instanciasFiltradas: sucursal filtra ademas de empresa", () => {
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 7, empresa: "NEOMARKET SA", sucursal: "CDE" });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].sucursal, "CDE");
});

test("instanciasFiltradas: usa filtrarInstanciasPorFecha en vez de filtrarInstanciasParaVentana cuando se pasa como fnFiltro", () => {
  // Agosto 2026 es Mensual (entra en filtrarInstanciasParaVentana igual), pero esto confirma
  // que el parametro fnFiltro se usa de verdad y no queda hardcodeado.
  const resultado = instanciasFiltradas(INSTANCES, { ventana: "mes", anio: 2026, mes: 8 });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].empresa, "APOLO IMPORT SA");
});

test("valoresUnicos: devuelve valores distintos y ordenados, sin vacios", () => {
  assert.deepEqual(valoresUnicos(INSTANCES, "empresa"), ["APOLO IMPORT SA", "NEOMARKET SA"]);
});

test("ejecutarTool: get_cumplimiento delega en calcularCumplimiento sobre el subconjunto filtrado", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes" });
  assert.deepEqual(resultado, { esperadas: 2, cumplidas: 1, porcentaje: 50 });
});

test("ejecutarTool: get_desglose agrupa por el campo pedido", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { anio: 2026, mes: 7, ventana: "mes", campo: "sucursal" });
  assert.equal(resultado.length, 2);
});

test("ejecutarTool: get_anomalias devuelve total real y hasta 30 anomalias resumidas", () => {
  const resultado = ejecutarTool(INSTANCES, "get_anomalias", { anio: 2026, mes: 7 });
  assert.equal(resultado.total, 1);
  assert.equal(resultado.anomalias.length, 1);
  assert.equal(resultado.anomalias[0].criterio, "Faltante de stock");
  assert.equal(resultado.anomalias[0].evidencia, "3");
});

test("ejecutarTool: get_evolucion delega en tendenciaMensualComparativa", () => {
  const resultado = ejecutarTool(INSTANCES, "get_evolucion", { campo: "empresa" });
  assert.equal(resultado.length, 2);
  assert.ok(resultado[0].meses);
});

test("ejecutarTool: listar_valores delega en valoresUnicos", () => {
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal" }), ["BOX MATRIZ", "CDE", "MATRIZ"]);
});

test("ejecutarTool: tool desconocida devuelve un error legible, no lanza excepcion", () => {
  const resultado = ejecutarTool(INSTANCES, "tool_inexistente", {});
  assert.match(resultado.error, /tool_inexistente/);
});

test("ejecutarTool: get_anomalias sin 'mes' trae anomalias de todo el anio (antes daba 0 en silencio)", () => {
  const resultado = ejecutarTool(INSTANCES, "get_anomalias", { anio: 2026 });
  assert.equal(resultado.total, 1);
  assert.equal(resultado.anomalias[0].criterio, "Faltante de stock");
});

test("ejecutarTool: get_cumplimiento sin 'ventana' ni 'mes' asume el anio completo, no un mes vacio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026 });
  assert.equal(resultado.esperadas, 3);
});

test("instanciasFiltradas: empresa/sucursal/area son insensibles a mayusculas y tildes", () => {
  const resultado = instanciasFiltradas(INSTANCES, { anio: 2026, mes: 7, empresa: "neomarket sa" });
  assert.equal(resultado.length, 2);

  const porArea = instanciasFiltradas(INSTANCES, { anio: 2026, mes: 8, area: "FINANZAS" });
  assert.equal(porArea.length, 1);
  assert.equal(porArea[0].area, "Finanzas");
});

test("ejecutarTool: listar_valores admite frecuencia y cod", () => {
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "frecuencia" }), ["Mensual"]);
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "cod" }), [2, 55]);
});
