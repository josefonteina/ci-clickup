import { test } from "node:test";
import assert from "node:assert/strict";
import { instanciasFiltradas, valoresUnicos, ejecutarTool, markdownLiteAHtml, construirTarjetaResumen, tarjetaResumenAHtml } from "./chat.js";
import { aplicarVista, ventanaEfectiva } from "./chat.js";
import { filtrarPorVentana, filtrarPorVentanaSinFrecuencia } from "./metrics.js";
import { etiquetaPeriodo } from "./render.js";

const INSTANCES = [
  {
    empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    due_date: "2026-07-31T23:59:00Z", date_closed: "2026-07-28T00:00:00Z",
    status: "ejecutado", status_type: "closed", responsable: "Jose Fonteina",
    criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: "3" }],
    comentario: "revisar proveedor",
  },
  {
    // due_date bien en el pasado a proposito (mismo criterio que el item de mas abajo con
    // "2020-01-01") para que isResuelta() de true sin importar la fecha real de la maquina.
    empresa: "NEOMARKET SA", sucursal: "CD LUQUE", cod: 1, nombre: "Tarea 1", area: "Sala Venta",
    frecuencia: "Diario", periodo: "2020-06-15", start_date: "2020-06-15T00:00:00Z",
    due_date: "2020-06-15T23:59:00Z", date_closed: null,
    status: "pendiente", status_type: "open", responsable: "Maria Lopez",
    criterios: [],
  },
  {
    empresa: "NEOMARKET SA", sucursal: "CDE", cod: 55, nombre: "Tarea 55", area: "Sala Venta",
    frecuencia: "Mensual", periodo: "Julio 2026", start_date: "2026-07-05T00:00:00Z",
    // Vencida sin cerrar. El due_date tiene que ser el del periodo (julio 2026) y no una fecha
    // cualquiera del pasado: desde el 2026-09-07 la ventana del panel filtra por due_date, asi
    // que un due de 2020 saca la instancia de "Julio 2026". Julio 2026 ya paso, y solo se aleja
    // mas con el tiempo, asi que isResuelta() sigue dando true sin depender del reloj.
    due_date: "2026-07-31T23:59:00Z", date_closed: null,
    status: "pendiente", status_type: "open", responsable: "Jose Fonteina",
    criterios: [],
  },
  {
    empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", cod: 2, nombre: "Conciliación Banco", area: "Finanzas",
    frecuencia: "Mensual", periodo: "Agosto 2026", start_date: "2026-08-01T00:00:00Z",
    due_date: "2026-08-31T23:59:00Z", date_closed: "2026-08-05T00:00:00Z",
    status: "ejecutado", status_type: "closed", responsable: "Carlos Ruiz",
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
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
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
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal" }), ["BOX MATRIZ", "CD LUQUE", "CDE", "MATRIZ"]);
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

test("instanciasFiltradas: 'fecha' tiene prioridad sobre ventana/anio/mes y filtra por due_date del dia", () => {
  const resultado = instanciasFiltradas(INSTANCES, { fecha: "2020-06-15", anio: 2026 });
  assert.deepEqual(resultado.map((i) => i.cod), [1]);
});

test("ejecutarTool: get_cumplimiento con 'fecha' responde el dia puntual, no el acumulado del anio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, fecha: "2020-06-15" });
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 0, porcentaje: 0,
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 1,
  });
});

test("instanciasFiltradas: ventana 'semana' prioriza sobre mes/anio y filtra por rango ISO lunes-domingo", () => {
  const instances = [
    { cod: 1, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-15T23:59:00Z" }, // lunes, semana A
    { cod: 6, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-18T12:00:00Z" }, // jueves, misma semana A
    { cod: 7, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-10T12:00:00Z" }, // semana anterior
  ];
  const resultado = instanciasFiltradas(instances, { ventana: "semana", fecha: "2020-06-15", anio: 2020 });
  assert.deepEqual(resultado.map((i) => i.cod), [1, 6]);
});

test("instanciasFiltradas: ventana 'quincena' filtra por rango dia 1-15 / 16-fin de mes", () => {
  const instances = [
    { cod: 1, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-15T23:59:00Z" }, // quincena 1 (1-15)
    { cod: 6, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-18T12:00:00Z" }, // quincena 2 (16-30)
    { cod: 7, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-10T12:00:00Z" }, // quincena 1
  ];
  const resultado = instanciasFiltradas(instances, { ventana: "quincena", fecha: "2020-06-15", anio: 2020 });
  assert.deepEqual(resultado.map((i) => i.cod), [1, 7]);
});

test("instanciasFiltradas: ventana 'semana' tambien filtra por empresa/sucursal/area", () => {
  const instances = [
    { cod: 1, empresa: "NEOMARKET SA", frecuencia: "Diario", due_date: "2020-06-15T23:59:00Z" },
    { cod: 2, empresa: "APOLO IMPORT SA", frecuencia: "Diario", due_date: "2020-06-16T23:59:00Z" },
  ];
  const resultado = instanciasFiltradas(instances, { ventana: "semana", fecha: "2020-06-15", empresa: "NEOMARKET SA", anio: 2020 });
  assert.deepEqual(resultado.map((i) => i.cod), [1]);
});

test("ejecutarTool: get_cumplimiento con ventana 'semana' calcula sobre esa semana, no sobre el mes/anio completo", () => {
  const instances = [
    { frecuencia: "Diario", due_date: "2020-06-15T23:59:00Z", status_type: "closed", date_closed: "2020-06-15T00:00:00Z" }, // en la semana, cumplida
    { frecuencia: "Diario", due_date: "2020-06-18T23:59:00Z", status_type: "open", date_closed: null }, // en la semana, sin cumplir
    { frecuencia: "Diario", due_date: "2020-06-10T23:59:00Z", status_type: "closed", date_closed: "2020-06-10T00:00:00Z" }, // fuera de la semana
  ];
  const resultado = ejecutarTool(instances, "get_cumplimiento", { ventana: "semana", fecha: "2020-06-15", anio: 2020 });
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
});

test("ejecutarTool: ventana 'semana' sin 'fecha' es un error explicito, no un resultado vacio en silencio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { ventana: "semana", anio: 2026 });
  assert.match(resultado.error, /fecha/);
});

test("ejecutarTool: ventana 'quincena' con 'fecha' malformada es un error explicito", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { ventana: "quincena", fecha: "hoy", anio: 2026 });
  assert.match(resultado.error, /fecha/);
});

test("ejecutarTool: 'fecha' malformada (no YYYY-MM-DD) para un dia puntual es un error explicito", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { fecha: "07/08/2026", anio: 2026 });
  assert.match(resultado.error, /fecha/);
});

test("ejecutarTool: sucursal con nombre compartido por varias empresas sin especificar empresa es un error explicito", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", status_type: "closed" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_cumplimiento", { anio: 2026, mes: 8, ventana: "mes", sucursal: "MATRIZ" });
  assert.match(resultado.error, /APOLO IMPORT SA/);
  assert.match(resultado.error, /BETANZOS SA/);
});

test("ejecutarTool: sucursal compartida SI se resuelve si se especifica tambien la empresa", () => {
  // due_date del propio periodo (agosto 2026), no una fecha cualquiera del pasado: la ventana
  // filtra por due_date, asi que un due de 2020 sacaria las dos instancias de agosto 2026.
  // Agosto 2026 ya paso, asi que isResuelta() da true sin depender del reloj.
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", date_closed: "2026-08-05T00:00:00Z", status_type: "closed" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_cumplimiento", { anio: 2026, mes: 8, ventana: "mes", sucursal: "MATRIZ", empresa: "APOLO IMPORT SA" });
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 1, porcentaje: 100,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1,
  });
});

test("ejecutarTool: sucursal sin ambiguedad real (una sola empresa la tiene) no requiere especificar empresa", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", sucursal: "CDE" });
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 0, porcentaje: 0,
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 1,
  });
});

test("ejecutarTool: get_evolucion campo='sucursal' sin 'empresa' es un error explicito, no mezcla empresas distintas", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", start_date: "2026-08-01T00:00:00Z" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", start_date: "2026-08-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_evolucion", { campo: "sucursal" });
  assert.match(resultado.error, /empresa/);
});

test("ejecutarTool: get_evolucion campo='sucursal' con 'empresa' solo agrupa las sucursales de esa empresa", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", start_date: "2026-08-01T00:00:00Z" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", start_date: "2026-08-01T00:00:00Z" },
    { empresa: "APOLO IMPORT SA", sucursal: "CDE", start_date: "2026-08-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_evolucion", { campo: "sucursal", empresa: "APOLO IMPORT SA" });
  assert.deepEqual(resultado.map((r) => r.sucursal).sort(), ["CDE", "MATRIZ"]);
});

test("ejecutarTool: listar_valores admite frecuencia y cod", () => {
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "frecuencia" }), ["Diario", "Mensual"]);
  assert.deepEqual(ejecutarTool(INSTANCES, "listar_valores", { campo: "cod" }), [1, 2, 55]);
});

test("ejecutarTool: get_evolucion campo='sucursal' sin ambiguedad real (una sola empresa en el dataset) no requiere 'empresa'", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", start_date: "2026-08-01T00:00:00Z" },
    { empresa: "APOLO IMPORT SA", sucursal: "CDE", start_date: "2026-08-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_evolucion", { campo: "sucursal" });
  assert.deepEqual(resultado.map((r) => r.sucursal).sort(), ["CDE", "MATRIZ"]);
});

test("ejecutarTool: get_evolucion campo='sector_lista' sin 'empresa' o sin 'sucursal' es un error explicito", () => {
  const instances = [
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "SALA VENTA", start_date: "2026-08-01T00:00:00Z" },
  ];
  assert.match(ejecutarTool(instances, "get_evolucion", { campo: "sector_lista", sucursal: "BOX MATRIZ" }).error, /empresa/i);
  assert.match(ejecutarTool(instances, "get_evolucion", { campo: "sector_lista", empresa: "NEOMARKET SA" }).error, /sucursal/i);
});

test("ejecutarTool: get_evolucion campo='sector_lista' con empresa+sucursal solo agrupa los sectores de esa sucursal puntual", () => {
  const instances = [
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "SALA VENTA", start_date: "2026-08-01T00:00:00Z" },
    { empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ", sector_lista: "DEPOSITO", start_date: "2026-08-01T00:00:00Z" },
    // mismo nombre de sector en otra sucursal -- no debe mezclarse en el resultado
    { empresa: "NEOMARKET SA", sucursal: "CD LUQUE", sector_lista: "SALA VENTA", start_date: "2026-08-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_evolucion", { campo: "sector_lista", empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ" });
  assert.deepEqual(resultado.map((r) => r.sector_lista).sort(), ["DEPOSITO", "SALA VENTA"]);
});

test("ejecutarTool: get_evolucion campo='cod' agrupa por codigo de tarea sin exigir empresa/sucursal", () => {
  const instances = [
    { cod: 55, start_date: "2026-08-01T00:00:00Z" },
    { cod: 99, start_date: "2026-08-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_evolucion", { campo: "cod" });
  assert.deepEqual(resultado.map((r) => r.cod).sort(), [55, 99]);
});

test("instanciasFiltradas: filtra tambien por 'responsable'", () => {
  const resultado = instanciasFiltradas(INSTANCES, { anio: 2026, mes: 7, responsable: "Jose Fonteina" });
  assert.deepEqual(resultado.map((i) => i.cod), [55, 55]);
});

test("ejecutarTool: get_desglose admite campo='responsable'", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { campo: "responsable", anio: 2026, mes: 7, ventana: "mes" });
  const nombres = resultado.map((r) => r.responsable).sort();
  assert.deepEqual(nombres, ["Jose Fonteina"]);
});

test("ejecutarTool: get_desglose campo='sucursal' con sucursal ambigua entre empresas sin 'empresa' es un error explicito", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2020-08-01T00:00:00Z", due_date: "2020-08-31T23:59:00Z", status_type: "closed" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2020-08-01T00:00:00Z", due_date: "2020-08-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_desglose", { campo: "sucursal", anio: 2020 });
  assert.match(resultado.error, /MATRIZ/);
});

test("ejecutarTool: get_desglose campo='sucursal' con 'empresa' se resuelve sin ambiguedad", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2020-08-01T00:00:00Z", due_date: "2020-08-31T23:59:00Z", status_type: "closed" },
    { empresa: "BETANZOS SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2020-08-01T00:00:00Z", due_date: "2020-08-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_desglose", { campo: "sucursal", anio: 2020, empresa: "APOLO IMPORT SA" });
  assert.deepEqual(resultado, [{
    sucursal: "MATRIZ", esperadas: 1, cumplidas: 1, porcentaje: 100,
    cumplida_a_tiempo: 0, cumplida_tarde: 1, en_plazo: 0, vencida_abierta: 0, total: 1,
  }]);
});

test("ejecutarTool: get_desglose con campo distinto de 'sucursal' no agrega el conteo por estado (shape sin cambios)", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { campo: "responsable", anio: 2026, mes: 7, ventana: "mes" });
  assert.deepEqual(Object.keys(resultado[0]).sort(), ["cumplidas", "esperadas", "porcentaje", "responsable"].sort());
});

test("ejecutarTool: get_atraso agrupa dias de atraso por el campo pedido", () => {
  const instances = [
    // vencida hace mucho, sin cerrar
    { area: "Finanzas", frecuencia: "Mensual", start_date: "2020-06-01T00:00:00Z", status_type: "open", date_closed: null, due_date: "2020-06-01T00:00:00Z" },
    // cumplida tarde
    { area: "Finanzas", frecuencia: "Mensual", start_date: "2020-06-01T00:00:00Z", status_type: "closed", date_closed: "2020-06-10T00:00:00Z", due_date: "2020-06-01T00:00:00Z" },
  ];
  const resultado = ejecutarTool(instances, "get_atraso", { campo: "area", anio: 2020 });
  assert.equal(resultado.length, 1);
  assert.equal(resultado[0].area, "Finanzas");
  assert.equal(resultado[0].cantidad, 2);
});

test("ejecutarTool: get_ranking_anomalias cuenta sobre el TOTAL real, no solo las primeras 30", () => {
  const instances = Array.from({ length: 35 }, (_, idx) => ({
    empresa: "NEOMARKET SA", sucursal: idx % 2 === 0 ? "BOX MATRIZ" : "CDE",
    start_date: "2026-07-05T00:00:00Z",
    criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: "1" }],
  }));
  const anomaliasCrudas = ejecutarTool(instances, "get_anomalias", { anio: 2026, mes: 7 });
  assert.equal(anomaliasCrudas.total, 35);
  assert.equal(anomaliasCrudas.anomalias.length, 30);

  const ranking = ejecutarTool(instances, "get_ranking_anomalias", { campo: "sucursal", anio: 2026, mes: 7 });
  const total = ranking.reduce((acc, r) => acc + r.count, 0);
  assert.equal(total, 35);
});

test("ejecutarTool: get_anomalias incluye comentario y responsable en cada fila", () => {
  const resultado = ejecutarTool(INSTANCES, "get_anomalias", { anio: 2026, mes: 7 });
  assert.equal(resultado.anomalias[0].comentario, "revisar proveedor");
  assert.equal(resultado.anomalias[0].responsable, "Jose Fonteina");
});

test("ejecutarTool: listar_instancias devuelve tareas puntuales con estado y dias de atraso", () => {
  const resultado = ejecutarTool(INSTANCES, "listar_instancias", { anio: 2026, mes: 7 });
  assert.equal(resultado.total, 2);
  const cde = resultado.tareas.find((t) => t.sucursal === "CDE");
  assert.equal(cde.estado, "vencida_abierta");
  assert.ok(cde.diasAtraso > 0);
  const boxMatriz = resultado.tareas.find((t) => t.sucursal === "BOX MATRIZ");
  assert.equal(boxMatriz.estado, "cumplida_a_tiempo");
});

test("ejecutarTool: listar_instancias filtra por 'estado'", () => {
  const resultado = ejecutarTool(INSTANCES, "listar_instancias", { anio: 2026, mes: 7, estado: "vencida_abierta" });
  assert.equal(resultado.total, 1);
  assert.equal(resultado.tareas[0].sucursal, "CDE");
});



test("ejecutarTool: listar_valores(campo='sucursal', empresa=X) solo trae sucursales de esa empresa", () => {
  const resultado = ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal", empresa: "NEOMARKET SA" });
  assert.deepEqual(resultado, ["BOX MATRIZ", "CD LUQUE", "CDE"]);
});

test("ejecutarTool: listar_valores(campo='sucursal') sin empresa sigue devolviendo todas mezcladas (compatibilidad)", () => {
  const resultado = ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal" });
  assert.deepEqual(resultado, ["BOX MATRIZ", "CD LUQUE", "CDE", "MATRIZ"]);
});

test("ejecutarTool: nombre de empresa parcial/abreviado ('Neomarket') se resuelve a 'NEOMARKET SA' si es la unica candidata", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "Neomarket" });
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
});

test("ejecutarTool: nombre de empresa que no matchea ni exacto ni parcial devuelve un error explicito, no un resultado vacio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "Empresa Inexistente" });
  assert.match(resultado.error, /Empresa Inexistente/);
  assert.match(resultado.error, /NEOMARKET SA/);
});

test("ejecutarTool: nombre de empresa ambiguo tras match parcial (matchea mas de una empresa real) devuelve un error explicito", () => {
  const instances = [
    { empresa: "DUCHEFF SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T23:59:00Z", status_type: "open" },
    { empresa: "TRENTINO SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "SA" });
  assert.match(resultado.error, /DUCHEFF SA/);
  assert.match(resultado.error, /TRENTINO SA/);
});


test("markdownLiteAHtml: negrita se convierte en <strong>", () => {
  assert.equal(markdownLiteAHtml("**NEOMARKET SA**"), "<p><strong>NEOMARKET SA</strong></p>");
});

test("markdownLiteAHtml: lista numerada consecutiva se convierte en <ol><li>", () => {
  const texto = "1. Primera tarea\n2. Segunda tarea";
  assert.equal(markdownLiteAHtml(texto), "<ol><li>Primera tarea</li><li>Segunda tarea</li></ol>");
});

test("markdownLiteAHtml: lista con vinetas consecutiva se convierte en <ul><li>", () => {
  const texto = "- Item uno\n- Item dos";
  assert.equal(markdownLiteAHtml(texto), "<ul><li>Item uno</li><li>Item dos</li></ul>");
});

test("markdownLiteAHtml: parrafos separados por linea en blanco quedan en <p> distintos", () => {
  const texto = "Resumen arriba.\n\nDetalle abajo.";
  assert.equal(markdownLiteAHtml(texto), "<p>Resumen arriba.</p><p>Detalle abajo.</p>");
});

test("markdownLiteAHtml: salto de linea simple dentro de un parrafo se convierte en <br>", () => {
  assert.equal(markdownLiteAHtml("Linea 1\nLinea 2"), "<p>Linea 1<br>Linea 2</p>");
});

test("markdownLiteAHtml: escapa HTML antes de aplicar markdown (sin XSS)", () => {
  const texto = "<script>alert(1)</script> **ok**";
  assert.equal(markdownLiteAHtml(texto), "<p>&lt;script&gt;alert(1)&lt;/script&gt; <strong>ok</strong></p>");
});

test("markdownLiteAHtml: lista numerada con espacio inicial en las lineas se renderiza sin fugar el marcador", () => {
  const texto = "  1. Primera tarea\n  2. Segunda tarea";
  assert.equal(markdownLiteAHtml(texto), "<ol><li>Primera tarea</li><li>Segunda tarea</li></ol>");
});

test("markdownLiteAHtml: lista con vinetas con espacio inicial en las lineas se renderiza sin fugar el marcador", () => {
  const texto = "  - Item uno\n  - Item dos";
  assert.equal(markdownLiteAHtml(texto), "<ul><li>Item uno</li><li>Item dos</li></ul>");
});

test("construirTarjetaResumen: get_cumplimiento devuelve una fila con etiqueta armada desde los args", () => {
  const resultado = { esperadas: 2, cumplidas: 1, porcentaje: 50, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { empresa: "NEOMARKET SA", fecha: "2026-08-10" }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "NEOMARKET SA — 2026-08-10", counts: resultado }] });
});

test("construirTarjetaResumen: get_cumplimiento sin empresa/sucursal/fecha usa mes/anio para la etiqueta", () => {
  // Redaccion actualizada el 2026-09-02: antes era el crudo "7/2026". mes+anio es el camino que
  // el modelo usa de verdad, asi que la etiqueta pasa por etiquetaPeriodo como las demas.
  const resultado = { esperadas: 1, cumplidas: 1, porcentaje: 100, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { anio: 2026, mes: 7 }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "Julio 2026", counts: resultado }] });
});

test("construirTarjetaResumen: get_desglose con campo sucursal devuelve una fila por sucursal", () => {
  const resultado = [
    { sucursal: "BOX ABASTO", esperadas: 8, cumplidas: 8, porcentaje: 100, cumplida_a_tiempo: 8, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 8 },
  ];
  const tarjeta = construirTarjetaResumen("get_desglose", { campo: "sucursal" }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "BOX ABASTO", counts: resultado[0] }] });
});

test("construirTarjetaResumen: get_desglose con otro campo (no sucursal) no genera tarjeta", () => {
  const resultado = [{ area: "Finanzas", esperadas: 1, cumplidas: 1, porcentaje: 100 }];
  assert.equal(construirTarjetaResumen("get_desglose", { campo: "area" }, resultado), null);
});

test("construirTarjetaResumen: una tool sin mapeo (ej listar_instancias) no genera tarjeta", () => {
  assert.equal(construirTarjetaResumen("listar_instancias", {}, { total: 0, tareas: [] }), null);
});

test("construirTarjetaResumen: un resultado con error no genera tarjeta", () => {
  assert.equal(construirTarjetaResumen("get_cumplimiento", { anio: 2026 }, { error: "algo salio mal" }), null);
});

test("tarjetaResumenAHtml: renderiza un chip por cada estado con conteo > 0, con las clases badge- existentes", () => {
  const tarjeta = { filas: [{ etiqueta: "BOX ABASTO", counts: { cumplida_a_tiempo: 8, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.match(html, /BOX ABASTO/);
  assert.match(html, /badge-cumplida_a_tiempo/);
  assert.match(html, /8 cumplida a tiempo/);
  assert.doesNotMatch(html, /badge-en_plazo/);
});

test("tarjetaResumenAHtml: si todos los conteos son cero muestra un chip neutro 'sin tareas'", () => {
  const tarjeta = { filas: [{ etiqueta: "CD LUQUE", counts: { cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.match(html, /sin tareas/);
  assert.match(html, /badge-sin_datos/);
});

test("tarjetaResumenAHtml: escapa la etiqueta (nombre de empresa/sucursal viene de datos externos)", () => {
  const tarjeta = { filas: [{ etiqueta: "<b>hack</b>", counts: { cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.doesNotMatch(html, /<b>hack<\/b>/);
  assert.match(html, /&lt;b&gt;hack&lt;\/b&gt;/);
});

test("tarjetaResumenAHtml: sin tarjeta (null) devuelve string vacio", () => {
  assert.equal(tarjetaResumenAHtml(null), "");
});

test("ejecutarTool: get_cumplimiento con empresa real pero sin tareas en la ventana pedida devuelve ceros, no un error", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, fecha: "2026-08-10", empresa: "APOLO IMPORT SA" });
  assert.equal(resultado.error, undefined);
  assert.equal(resultado.total, 0);
});

test("ejecutarTool: get_desglose(sucursal) con empresa real pero sin tareas en la ventana pedida devuelve lista vacia, no un error", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { campo: "sucursal", anio: 2026, fecha: "2026-08-10", empresa: "APOLO IMPORT SA" });
  assert.deepEqual(resultado, []);
});

test("ejecutarTool: listar_valores(campo='sucursal', empresa=X) resuelve nombre parcial/abreviado de empresa", () => {
  const resultado = ejecutarTool(INSTANCES, "listar_valores", { campo: "sucursal", empresa: "Neomarket" });
  assert.deepEqual(resultado, ["BOX MATRIZ", "CD LUQUE", "CDE"]);
});

test("construirTarjetaResumen: get_cumplimiento con ventana semana/quincena etiqueta el rango, no un solo dia", () => {
  // La redaccion cambio el 2026-09-02: antes era "semana del 2026-08-10" (tabla propia de
  // etiquetas dentro de chat.js), ahora es la etiqueta del panel via etiquetaPeriodo. Lo que el
  // test protege es lo mismo de siempre -- que NO se lea como un solo dia.
  const resultado = { esperadas: 1, cumplidas: 1, porcentaje: 100, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1 };
  const semana = construirTarjetaResumen("get_cumplimiento", { empresa: "NEOMARKET SA", ventana: "semana", fecha: "2026-08-10", anio: 2026 }, resultado);
  assert.equal(semana.filas[0].etiqueta, "NEOMARKET SA — Semana 33 2026");
  const quincena = construirTarjetaResumen("get_cumplimiento", { empresa: "NEOMARKET SA", ventana: "quincena", fecha: "2026-08-10", anio: 2026 }, resultado);
  assert.equal(quincena.filas[0].etiqueta, "NEOMARKET SA — 1ra Quincena de agosto 2026");
});

test("construirTarjetaResumen: get_desglose(sucursal) con resultado vacio no genera tarjeta (evita burbuja vacia)", () => {
  assert.equal(construirTarjetaResumen("get_desglose", { campo: "sucursal" }, []), null);
});

// --- Paridad con el filtro de periodo del panel (regresion del 2026-08-21) -------------------
//
// El chat tenia su propia copia del filtro de periodo (rangoSemana/rangoQuincena a mano +
// filtrarInstanciasPorDia, sin el filtro de frecuencia por ventana) y quedo desincronizada del
// panel cuando este gano las 6 ventanas: medido contra el snapshot real, la quincena daba 60%
// en el panel y 67% en el chat, y "trimestre" no existia en el chat. Estos tests comparan las
// dos rutas contra la MISMA funcion que usa el panel para que no puedan volver a divergir.
const INSTANCES_VENTANAS = [
  { cod: 1, empresa: "NEOMARKET SA", frecuencia: "Diario", start_date: "2020-06-15T00:00:00Z", due_date: "2020-06-15T23:59:00Z", status_type: "open" },
  { cod: 2, empresa: "NEOMARKET SA", frecuencia: "Semanal", start_date: "2020-06-15T00:00:00Z", due_date: "2020-06-21T23:59:00Z", status_type: "open" },
  { cod: 3, empresa: "NEOMARKET SA", frecuencia: "Quincenal", start_date: "2020-06-16T00:00:00Z", due_date: "2020-06-30T23:59:00Z", status_type: "open" },
  { cod: 4, empresa: "NEOMARKET SA", frecuencia: "Mensual", start_date: "2020-06-01T00:00:00Z", due_date: "2020-06-30T23:59:00Z", status_type: "open" },
  { cod: 5, empresa: "NEOMARKET SA", frecuencia: "Trimestral", start_date: "2020-04-01T00:00:00Z", due_date: "2020-06-30T23:59:00Z", status_type: "open" },
  { cod: 6, empresa: "NEOMARKET SA", frecuencia: "Anual", start_date: "2020-01-01T00:00:00Z", due_date: "2020-12-31T23:59:00Z", status_type: "open" },
  { cod: 7, empresa: "NEOMARKET SA", frecuencia: "S/necesidad", start_date: "2020-06-15T00:00:00Z", due_date: null, status_type: "open" },
];

for (const ventana of ["dia", "semana", "quincena", "mes", "trimestre", "anio"]) {
  test(`instanciasFiltradas: ventana '${ventana}' devuelve exactamente lo mismo que filtrarPorVentana (el filtro del panel)`, () => {
    const fecha = "2020-06-15";
    const delChat = instanciasFiltradas(INSTANCES_VENTANAS, { ventana, fecha, anio: 2020, mes: 6 });
    const delPanel = filtrarPorVentana(INSTANCES_VENTANAS, { ventana, fecha, anio: 2020, mes: 6 });
    assert.deepEqual(delChat.map((i) => i.cod), delPanel.map((i) => i.cod));
  });
}

test("instanciasFiltradas: ventana 'quincena' aplica el filtro de frecuencia por ventana (una Mensual que vence dentro NO entra)", () => {
  // El bug real: el chat contaba la Mensual que vence el 30/06 dentro de la 2da quincena de
  // junio, el panel no (regla "el periodo completo tiene que caber en la ventana").
  const resultado = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "quincena", fecha: "2020-06-20", anio: 2020 });
  // Diario/Semanal/Quincenal entran; la Mensual (cod 4) y la Trimestral (cod 5), que tambien
  // vencen el 30/06, quedan afuera porque su periodo no cabe entero en la quincena.
  assert.deepEqual(resultado.map((i) => i.cod), [2, 3]);
});

test("instanciasFiltradas: ventana 'trimestre' (ventana nueva del panel) filtra por el trimestre de la fecha ancla", () => {
  const resultado = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "trimestre", fecha: "2020-06-15", anio: 2020 });
  assert.deepEqual(resultado.map((i) => i.cod), [1, 2, 3, 4, 5]);
});

test("ejecutarTool: ventana 'trimestre' sin 'fecha' es un error explicito, no un resultado vacio en silencio", () => {
  const resultado = ejecutarTool(INSTANCES_VENTANAS, "get_cumplimiento", { ventana: "trimestre", anio: 2020 });
  assert.match(resultado.error, /fecha/);
});

test("ejecutarTool: ventana 'dia' sin 'fecha' es un error explicito", () => {
  const resultado = ejecutarTool(INSTANCES_VENTANAS, "get_cumplimiento", { ventana: "dia", anio: 2020 });
  assert.match(resultado.error, /fecha/);
});

test("ejecutarTool: ventana 'mes' sin 'mes' ni 'fecha' es un error explicito (antes devolvia cero filas en silencio)", () => {
  const resultado = ejecutarTool(INSTANCES_VENTANAS, "get_cumplimiento", { ventana: "mes", anio: 2020 });
  assert.match(resultado.error, /mes/);
});

test("instanciasFiltradas: ventana 'mes' con 'fecha' y sin 'mes' deriva el mes/anio de la fecha ancla", () => {
  const resultado = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "mes", fecha: "2020-06-15" });
  assert.deepEqual(resultado.map((i) => i.cod), [1, 2, 3, 4]);
});

test("instanciasFiltradas: 'mes' explicito le gana al mes de la fecha ancla si vienen los dos", () => {
  const resultado = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "mes", fecha: "2020-06-15", anio: 2020, mes: 4 });
  assert.deepEqual(resultado.map((i) => i.cod), []);
});

test("ejecutarTool: ventana 'anio' sin 'anio' ni 'fecha' es un error explicito (antes devolvia cero filas en silencio)", () => {
  const resultado = ejecutarTool(INSTANCES_VENTANAS, "get_cumplimiento", { ventana: "anio" });
  assert.match(resultado.error, /anio/);
});

test("instanciasFiltradas: ventana 'anio' deriva el anio de la fecha ancla si no viene 'anio'", () => {
  const resultado = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "anio", fecha: "2020-03-01" });
  assert.deepEqual(resultado.map((i) => i.cod), [1, 2, 3, 4, 5, 6]);
});

test("instanciasFiltradas: el filtro sin frecuencia (anomalias/listar_instancias) SI incluye S/necesidad", () => {
  const conFrecuencia = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "anio", anio: 2020 });
  const sinFrecuencia = instanciasFiltradas(INSTANCES_VENTANAS, { ventana: "anio", anio: 2020 }, filtrarPorVentanaSinFrecuencia);
  assert.ok(!conFrecuencia.some((i) => i.frecuencia === "S/necesidad"));
  assert.ok(sinFrecuencia.some((i) => i.frecuencia === "S/necesidad"));
});

test("ejecutarTool: listar_instancias con 'fecha' lista TODA tarea que vence ese dia, no solo las Diarias", () => {
  // Es una pregunta operativa ("cuales vencen hoy"), no un %: acotarla a la frecuencia de la
  // ventana esconderia una Mensual que vence justo hoy.
  const resultado = ejecutarTool(INSTANCES_VENTANAS, "listar_instancias", { fecha: "2020-06-30", anio: 2020 });
  assert.deepEqual(resultado.tareas.map((t) => t.cod).sort(), [3, 4, 5]);
});

test("ejecutarTool: get_anomalias acepta las ventanas nuevas (dia/trimestre) sin errores", () => {
  const instances = [
    { empresa: "NEOMARKET SA", sucursal: "CDE", cod: 9, nombre: "T9", frecuencia: "S/necesidad", periodo: "2020-06-15",
      start_date: "2020-06-15T00:00:00Z", due_date: "2020-06-15T23:59:00Z",
      criterios: [{ criterio: "Faltante", resuelto: true, evidencia: "2" }] },
  ];
  const porDia = ejecutarTool(instances, "get_anomalias", { fecha: "2020-06-15", anio: 2020 });
  assert.equal(porDia.total, 1);
  const porTrimestre = ejecutarTool(instances, "get_anomalias", { ventana: "trimestre", fecha: "2020-06-15", anio: 2020 });
  assert.equal(porTrimestre.total, 1);
});

test("construirTarjetaResumen: etiqueta las ventanas nuevas (dia/trimestre) sin confundirlas con un dia suelto", () => {
  const counts = { esperadas: 1, cumplidas: 1, porcentaje: 100, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1 };
  // Redaccion actualizada el 2026-09-02 al delegar en etiquetaPeriodo (antes: "trimestre del
  // 2026-08-10" y la fecha cruda para el dia). Lo que se protege sigue siendo lo mismo: que un
  // trimestre no se lea como un dia suelto.
  const trimestre = construirTarjetaResumen("get_cumplimiento", { ventana: "trimestre", fecha: "2026-08-10", anio: 2026 }, counts);
  assert.equal(trimestre.filas[0].etiqueta, "3er Trimestre 2026");
  const dia = construirTarjetaResumen("get_cumplimiento", { ventana: "dia", fecha: "2026-08-10", anio: 2026 }, counts);
  assert.equal(dia.filas[0].etiqueta, "10 de agosto 2026");
});

// --- La vista activa se aplica a los args de la tool, no solo al prompt (2026-08-21, 2da vuelta) -
//
// Pasarle la vista al system prompt no alcanzo: con el panel en NEOMARKET SA + ventana mes
// (657/1211 = 54%), el modelo llamo get_cumplimiento SIN empresa y respondio 62% (todas las
// empresas), y despues especulo que el 54% "debe ser de una sucursal". Los filtros de la vista
// se aplican ahora en codigo, que es determinista, en vez de depender de que el modelo se
// acuerde de copiarlos.
const VISTA_NEO = { tab: "ejecutivo", ventana: "mes", fecha: "2026-08-21", empresa: "NEOMARKET SA", sucursales: [] };

test("aplicarVista: rellena empresa/sucursal desde la vista activa si el modelo no las manda", () => {
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, sucursales: ["BOX ABASTO"] });
  assert.equal(args.empresa, "NEOMARKET SA");
  assert.equal(args.sucursal, "BOX ABASTO");
});

test("aplicarVista: no pisa una empresa/sucursal que el modelo mando explicitamente", () => {
  const args = aplicarVista({ anio: 2026, empresa: "APOLO IMPORT SA" }, VISTA_NEO);
  assert.equal(args.empresa, "APOLO IMPORT SA");
});

test("aplicarVista: 'todas' en la vista es el centinela de sin-filtro del panel, no un nombre", () => {
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, empresa: "todas", sucursales: [] });
  assert.equal(args.empresa, undefined);
  assert.equal(args.sucursal, undefined);
});

test("aplicarVista: 'todas' mandado por el modelo es el opt-out explicito (borra el filtro, no lo busca como nombre)", () => {
  const args = aplicarVista({ anio: 2026, empresa: "todas" }, VISTA_NEO);
  assert.equal(args.empresa, undefined);
});

test("aplicarVista: usa la ventana y la fecha ancla de la vista si el modelo no acota ningun periodo", () => {
  const args = aplicarVista({ anio: 2026 }, VISTA_NEO);
  assert.equal(args.ventana, "mes");
  assert.equal(args.fecha, "2026-08-21");
});

test("aplicarVista: respeta una ventana explicita del modelo (pregunta por el anio completo)", () => {
  const args = aplicarVista({ anio: 2026, ventana: "anio" }, VISTA_NEO);
  assert.equal(args.ventana, "anio");
});

test("aplicarVista: completa la fecha ancla si el modelo mando ventana de rango y se olvido la fecha", () => {
  const args = aplicarVista({ anio: 2026, ventana: "quincena" }, VISTA_NEO);
  assert.equal(args.fecha, "2026-08-21");
});

test("aplicarVista: un mes explicito NO recibe fecha ancla (con fecha, la ventana efectiva pasaria a ser 'dia')", () => {
  const args = aplicarVista({ anio: 2026, mes: 7 }, VISTA_NEO);
  assert.equal(args.fecha, undefined);
  assert.equal(ventanaEfectiva(args), "mes");
});

test("aplicarVista: al comparar empresas (campo='empresa') no inyecta el filtro de empresa/sucursal", () => {
  const args = aplicarVista({ anio: 2026, campo: "empresa" }, { ...VISTA_NEO, sucursales: ["BOX ABASTO"] });
  assert.equal(args.empresa, undefined);
  assert.equal(args.sucursal, undefined);
});

test("aplicarVista: sin vista devuelve los args tal cual", () => {
  const args = aplicarVista({ anio: 2026, mes: 7 }, null);
  assert.deepEqual(args, { anio: 2026, mes: 7 });
});

test("aplicarVista + ejecutarTool: el % que responde el chat es el de la vista activa, no el de todas las empresas", () => {
  const instances = [
    { empresa: "NEOMARKET SA", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", status_type: "open" },
    { empresa: "APOLO IMPORT SA", frecuencia: "Mensual", start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:00Z", date_closed: "2026-08-02T00:00:00Z", status_type: "closed" },
  ];
  const vista = { ventana: "mes", fecha: "2026-08-21", empresa: "NEOMARKET SA", sucursal: "todas" };
  const conVista = ejecutarTool(instances, "get_cumplimiento", aplicarVista({ anio: 2026 }, vista));
  assert.deepEqual([conVista.cumplidas, conVista.esperadas, conVista.porcentaje], [0, 1, 0]);
  const sinVista = ejecutarTool(instances, "get_cumplimiento", { anio: 2026, ventana: "mes", mes: 8 });
  assert.deepEqual([sinVista.cumplidas, sinVista.esperadas, sinVista.porcentaje], [1, 2, 50]);
});

// --- 2026-09-02: el filtro de sucursal del panel pasa a ser multiple. El schema de las tools
// --- no cambia (el modelo sigue mandando un string); el array lo inyecta aplicarVista.

test("aplicarVista: inyecta la lista de sucursales del panel cuando hay varias elegidas", () => {
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, sucursales: ["CDE", "BOX ABASTO"] });
  assert.deepEqual(args.sucursal, ["CDE", "BOX ABASTO"]);
});

test("aplicarVista: una sola sucursal se inyecta como string, no como lista de uno", () => {
  // Asi los mensajes de error y el filtros_aplicados quedan identicos al caso de siempre.
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, sucursales: ["CDE"] });
  assert.equal(args.sucursal, "CDE");
});

test("aplicarVista: lista vacia de sucursales no inyecta ningun filtro", () => {
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, sucursales: [] });
  assert.equal(args.sucursal, undefined);
});

test("aplicarVista: no pisa la sucursal que el modelo mando explicitamente, ni con varias en el panel", () => {
  const args = aplicarVista({ anio: 2026, sucursal: "CD LUQUE" }, { ...VISTA_NEO, sucursales: ["CDE", "VE"] });
  assert.equal(args.sucursal, "CD LUQUE");
});

test("aplicarVista: el opt-out 'todas' del modelo gana sobre la lista del panel", () => {
  const args = aplicarVista({ anio: 2026, sucursal: "todas" }, { ...VISTA_NEO, sucursales: ["CDE", "VE"] });
  assert.equal(args.sucursal, undefined);
});

test("aplicarVista: descarta el centinela 'todas' si viene dentro de la lista de la vista", () => {
  const args = aplicarVista({ anio: 2026 }, { ...VISTA_NEO, sucursales: ["todas", "CDE"] });
  assert.equal(args.sucursal, "CDE");
});

test("ejecutarTool: get_cumplimiento con varias sucursales suma las dos, no devuelve cero", () => {
  const conDos = ejecutarTool(INSTANCES, "get_cumplimiento", {
    anio: 2026, ventana: "anio", empresa: "NEOMARKET SA", sucursal: ["BOX MATRIZ", "CDE"],
  });
  const soloUna = ejecutarTool(INSTANCES, "get_cumplimiento", {
    anio: 2026, ventana: "anio", empresa: "NEOMARKET SA", sucursal: "BOX MATRIZ",
  });
  const soloOtra = ejecutarTool(INSTANCES, "get_cumplimiento", {
    anio: 2026, ventana: "anio", empresa: "NEOMARKET SA", sucursal: "CDE",
  });
  assert.equal(conDos.total, soloUna.total + soloOtra.total);
  assert.ok(conDos.total > 0, "la union de dos sucursales no puede ser vacia");
});

test("ejecutarTool: una sucursal inexistente dentro de la lista devuelve error, no cero filas en silencio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", {
    anio: 2026, ventana: "anio", empresa: "NEOMARKET SA", sucursal: ["CDE", "SUCURSAL QUE NO EXISTE"],
  });
  assert.ok(resultado.error, "deberia venir un error legible");
  assert.match(resultado.error, /SUCURSAL QUE NO EXISTE/);
});

test("ejecutarTool: get_evolucion por sector con varias sucursales pide elegir una, no falla con un nombre inventado", () => {
  const resultado = ejecutarTool(INSTANCES, "get_evolucion", {
    campo: "sector_lista", empresa: "NEOMARKET SA", sucursal: ["BOX MATRIZ", "CDE"],
  });
  assert.ok(resultado.error);
  assert.match(resultado.error, /una sola sucursal/i);
});



test("construirTarjetaResumen: el chip lista varias sucursales separadas por coma y espacio", () => {
  const tarjeta = construirTarjetaResumen(
    "get_cumplimiento",
    { empresa: "NEOMARKET SA", sucursal: ["CDE", "VE"], anio: 2026 },
    { esperadas: 10, cumplidas: 5, porcentaje: 50, total: 10 },
  );
  assert.match(tarjeta.filas[0].etiqueta, /CDE, VE/);
  assert.doesNotMatch(tarjeta.filas[0].etiqueta, /CDE,VE/);
});

// --- 2026-09-02: la etiqueta del chip mostraba la fecha ancla cruda ("2026-08-01") en las
// --- ventanas que NO son de un dia, aunque la consulta abarcara todo el mes o todo el año.

test("construirTarjetaResumen: la ventana 'mes' se etiqueta con el mes, no con la fecha ancla", () => {
  const tarjeta = construirTarjetaResumen(
    "get_cumplimiento",
    { empresa: "APOLO IMPORT SA", ventana: "mes", fecha: "2026-08-01" },
    { esperadas: 197, cumplidas: 184, porcentaje: 93, total: 197 },
  );
  assert.match(tarjeta.filas[0].etiqueta, /Agosto 2026/);
  assert.doesNotMatch(tarjeta.filas[0].etiqueta, /2026-08-01/);
});

test("construirTarjetaResumen: la ventana 'anio' se etiqueta con el año, no con la fecha ancla", () => {
  const tarjeta = construirTarjetaResumen(
    "get_cumplimiento",
    { empresa: "APOLO IMPORT SA", ventana: "anio", fecha: "2026-08-01" },
    { esperadas: 10, cumplidas: 5, porcentaje: 50, total: 10 },
  );
  assert.match(tarjeta.filas[0].etiqueta, /Año 2026/);
  assert.doesNotMatch(tarjeta.filas[0].etiqueta, /2026-08-01/);
});

test("construirTarjetaResumen: la etiqueta de periodo es la MISMA que usa el encabezado del panel", () => {
  // Delegar en etiquetaPeriodo (en vez de tener su propia tabla de etiquetas) es lo que evita
  // que el chip del chat y el encabezado del panel digan periodos distintos.
  for (const ventana of ["dia", "semana", "quincena", "mes", "trimestre", "anio"]) {
    const tarjeta = construirTarjetaResumen(
      "get_cumplimiento",
      { ventana, fecha: "2026-08-21" },
      { esperadas: 1, cumplidas: 1, porcentaje: 100, total: 1 },
    );
    assert.equal(tarjeta.filas[0].etiqueta, etiquetaPeriodo(ventana, "2026-08-21"), `ventana ${ventana}`);
  }
});

test("construirTarjetaResumen: sin fecha sigue etiquetando con mes/anio sueltos", () => {
  const conMes = construirTarjetaResumen(
    "get_cumplimiento", { mes: 7, anio: 2026 }, { esperadas: 1, cumplidas: 1, porcentaje: 100, total: 1 },
  );
  assert.match(conMes.filas[0].etiqueta, /Julio 2026/);
  const soloAnio = construirTarjetaResumen(
    "get_cumplimiento", { anio: 2026 }, { esperadas: 1, cumplidas: 1, porcentaje: 100, total: 1 },
  );
  assert.match(soloAnio.filas[0].etiqueta, /2026/);
});

// --- 2026-09-02, QA en produccion: con el panel en "Año" el chat seguia respondiendo del MES.
//
// El modelo manda mes+anio explicitos (es la unica forma que tenian las tools de pedir un mes),
// y "sinPeriodo" trataba eso como intencion deliberada, asi que la ventana del panel no se
// inyectaba nunca. Peor: al cambiar la ventana en pantalla, el modelo repetia el mes de los
// turnos anteriores del historial y los args quedaban IDENTICOS -- la ventana del panel no
// tenia ningun efecto. Es la misma familia del bug del 2026-08-21 (el chat contestando sobre
// otro periodo que el que se ve), entrando por otra puerta.
//
// Regla elegida: ante la duda, el numero tiene que coincidir con la pantalla. Un 'mes' pelado
// (sin 'ventana') se considera arrastre y gana el panel; para pedir a proposito un periodo
// distinto del que se ve, el modelo tiene que mandar 'ventana' explicita junto con el mes.

const VISTA_ANIO = { tab: "ejecutivo", ventana: "anio", fecha: "2026-09-02", empresa: "todas", sucursales: [] };
const VISTA_MES = { tab: "ejecutivo", ventana: "mes", fecha: "2026-09-02", empresa: "todas", sucursales: [] };

test("aplicarVista: un 'mes' pelado no le gana a la ventana del panel (arrastre del historial)", () => {
  const args = aplicarVista({ mes: 9, anio: 2026 }, VISTA_ANIO);
  assert.equal(args.ventana, "anio");
  assert.equal(args.mes, undefined, "el mes arrastrado debe descartarse, no acotar la consulta");
  assert.equal(args.fecha, "2026-09-02");
});

test("aplicarVista: 'ventana' explicita del modelo le gana al panel (pedir otro periodo a proposito)", () => {
  const args = aplicarVista({ ventana: "mes", mes: 7, anio: 2026 }, VISTA_ANIO);
  assert.equal(args.ventana, "mes");
  assert.equal(args.mes, 7);
});

test("aplicarVista: con el panel ya en 'mes', un mes distinto sobrevive (pregunta por otro mes)", () => {
  const args = aplicarVista({ mes: 7, anio: 2026 }, VISTA_MES);
  assert.equal(args.mes, 7, "no hay conflicto de ventana: el panel ya esta en mes");
  // No se inyecta 'ventana': no hace falta, ventanaEfectiva la deriva del 'mes' presente.
  assert.equal(ventanaEfectiva(args), "mes");
});

test("aplicarVista: la ventana efectiva termina siendo la del panel, no la del mes arrastrado", () => {
  assert.equal(ventanaEfectiva(aplicarVista({ mes: 9, anio: 2026 }, VISTA_ANIO)), "anio");
  assert.equal(ventanaEfectiva(aplicarVista({ mes: 9, anio: 2026 }, VISTA_MES)), "mes");
});

test("aplicarVista: un 'anio' pelado sigue tomando la ventana del panel (no cambia)", () => {
  const args = aplicarVista({ anio: 2026 }, VISTA_MES);
  assert.equal(args.ventana, "mes");
});

test("construirTarjetaResumen: mes+anio se etiquetan con el nombre del mes, no como '9/2026'", () => {
  const counts = { esperadas: 70, cumplidas: 42, porcentaje: 60, total: 660 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { ventana: "mes", mes: 9, anio: 2026 }, counts);
  assert.match(tarjeta.filas[0].etiqueta, /Septiembre 2026/);
  assert.doesNotMatch(tarjeta.filas[0].etiqueta, /9\/2026/);
});

test("construirTarjetaResumen: un anio suelto se etiqueta 'Año 2026'", () => {
  const counts = { esperadas: 70, cumplidas: 42, porcentaje: 60, total: 660 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { ventana: "anio", anio: 2026 }, counts);
  assert.match(tarjeta.filas[0].etiqueta, /Año 2026/);
});

// --- 2026-09-02, QA en produccion: "y en julio?" respondia julio pero el chip decia
// --- "Septiembre 2026". Los datos bien, la etiqueta mintiendo.
//
// La rama que completa el ancla ("ventana de rango sin su fecha") disparaba tambien con
// ventana='mes', donde el ancla NO hace falta: mes+anio ya determinan el periodo. Se colaba la
// fecha del panel (2026-09-02) en una consulta que decia mes=7, y la etiqueta prefiere 'fecha'
// sobre 'mes'. Es el mismo riesgo que ya estaba documentado para el camino sin ventana ("un mes
// explicito NO recibe fecha"), que no cubria este.
//
// El ancla si hace falta cuando la ventana no trae su propio parametro: ventana='anio' sin
// 'anio', o ventana='mes' sin 'mes', derivan el periodo de la fecha (ver instanciasFiltradas).

test("aplicarVista: una consulta con ventana='mes' y mes propio NO recibe la fecha del panel", () => {
  const args = aplicarVista({ ventana: "mes", mes: 7, anio: 2026 }, VISTA_ANIO);
  assert.equal(args.mes, 7);
  assert.equal(args.fecha, undefined, "el ancla del panel haria que la etiqueta diga otro mes");
});

test("construirTarjetaResumen: pedir otro mes a proposito se etiqueta con ESE mes", () => {
  const args = aplicarVista({ ventana: "mes", mes: 7, anio: 2026 }, VISTA_ANIO);
  const tarjeta = construirTarjetaResumen("get_cumplimiento", args, { esperadas: 1094, cumplidas: 541, porcentaje: 49, total: 1094 });
  assert.match(tarjeta.filas[0].etiqueta, /Julio 2026/);
  assert.doesNotMatch(tarjeta.filas[0].etiqueta, /Septiembre/);
});

test("aplicarVista: ventana='anio' con anio propio tampoco recibe la fecha del panel", () => {
  const args = aplicarVista({ ventana: "anio", anio: 2025 }, VISTA_ANIO);
  assert.equal(args.fecha, undefined);
  const tarjeta = construirTarjetaResumen("get_cumplimiento", args, { esperadas: 1, cumplidas: 1, porcentaje: 100, total: 1 });
  assert.match(tarjeta.filas[0].etiqueta, /Año 2025/);
});

test("aplicarVista: ventana='mes' SIN mes si recibe el ancla (la necesita para derivar el mes)", () => {
  const args = aplicarVista({ ventana: "mes" }, VISTA_ANIO);
  assert.equal(args.fecha, "2026-09-02");
});

test("aplicarVista: ventana='anio' SIN anio si recibe el ancla (la necesita para derivar el año)", () => {
  const args = aplicarVista({ ventana: "anio" }, VISTA_ANIO);
  assert.equal(args.fecha, "2026-09-02");
});

test("aplicarVista: las ventanas de rango siguen recibiendo el ancla del panel", () => {
  for (const ventana of ["dia", "semana", "quincena", "trimestre"]) {
    assert.equal(aplicarVista({ ventana, anio: 2026 }, VISTA_ANIO).fecha, "2026-09-02", `ventana ${ventana}`);
  }
});

// --- Tasa de anomalias en las tools -----------------------------------------------------------
// El panel muestra el % de ejecuciones afectadas; si el chat no lo recibe de una tool lo
// re-deriva a ojo, que es exactamente el bug del 2026-08-21 (acomodo las cifras para que
// cuadraran con el numero que el usuario menciono en la pregunta).

test("ejecutarTool: get_ranking_anomalias trae la tasa sobre las ejecuciones de cada grupo", () => {
  const ejecucion = (sucursal, periodo, conAnomalia) => ({
    empresa: "NEOMARKET SA", sucursal, cod: 55, nombre: "Arqueo", area: "TESORERIA",
    sector_lista: "SEC", frecuencia: "Semanal", periodo,
    start_date: "2026-07-05T00:00:00Z", due_date: "2026-07-11T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-07-10T00:00:00Z",
    criterios: [{ criterio: "Faltante", resuelto: conAnomalia, evidencia: conAnomalia ? 1 : null }],
  });
  const instances = [
    ...Array.from({ length: 8 }, (_, n) => ejecucion("VOLUMEN", `P${n}`, n < 4)),
    ...Array.from({ length: 2 }, (_, n) => ejecucion("CHICA", `P${n}`, n < 2)),
  ];
  const ranking = ejecutarTool(instances, "get_ranking_anomalias", { campo: "sucursal", anio: 2026, mes: 7 });
  const volumen = ranking.find((r) => r.sucursal === "VOLUMEN");
  assert.equal(volumen.count, 4);
  assert.equal(volumen.ejecuciones, 8);
  assert.equal(volumen.tasa, 50);
  const chica = ranking.find((r) => r.sucursal === "CHICA");
  assert.equal(chica.tasa, 100);
  // El orden que devuelve la tool sigue siendo por cantidad: el modelo lee la tasa, no la ordena.
  assert.equal(ranking[0].sucursal, "VOLUMEN");
});

test("ejecutarTool: get_anomalias informa sobre cuantas ejecuciones se detectaron", () => {
  const resultado = ejecutarTool(INSTANCES, "get_anomalias", { anio: 2026, mes: 7 });
  assert.equal(typeof resultado.ejecuciones, "number");
  assert.equal(typeof resultado.ejecuciones_con_anomalia, "number");
  assert.ok(resultado.ejecuciones_con_anomalia <= resultado.ejecuciones);
});

// --- Preguntas por auditor y por errores de carga (2026-12-03) --------------------------------
// Pregunta real sin respuesta: "en noviembre, quien fue el auditor que tuvo mas errores?". El
// responsable de una tarea de equipo llega unido por coma, no habia tool para la pestaña Calidad
// y get_ranking_anomalias no agrupaba por responsable.

const ejec = (over = {}) => ({
  empresa: "APOLO IMPORT SA", sucursal: "CDE", sector_lista: "Finanzas", cod: 51, nombre: "Arqueo",
  area: "Finanzas", frecuencia: "Diario", periodo: "2026-11-10",
  start_date: "2026-11-10T00:00:00Z", due_date: "2026-11-10T23:59:59Z", date_closed: "2026-11-10T20:00:00Z",
  status: "ejecutado", status_type: "closed", responsable: "Maria Baez", resultado: "SIN ANOMALÍAS",
  criterios: [{ criterio: "Faltante", resuelto: false, evidencia: 0 }, { criterio: "Sin anomalías", resuelto: true }],
  ...over,
});
const NOVIEMBRE = { ventana: "mes", anio: 2026, mes: 11 };

test("porPersona/personasDe: una tarea de equipo cuenta para cada integrante", async () => {
  const { personasDe, porPersona, SIN_RESPONSABLE } = await import("./chat.js");
  assert.deepEqual(personasDe("Cesar Gamarra, Maria Baez ,Angela De Villasantti "), ["Cesar Gamarra", "Maria Baez", "Angela De Villasantti"]);
  const copias = porPersona([ejec({ responsable: "A, B" }), ejec({ responsable: "" })]);
  assert.deepEqual(copias.map((c) => c.responsable), ["A", "B", SIN_RESPONSABLE]);
});

test("ejecutarTool: filtrar por responsable incluye sus tareas de equipo y no es ambiguo", () => {
  const instances = [
    ejec({ periodo: "2026-11-10" }),
    ejec({ periodo: "2026-11-11", responsable: "Cesar Gamarra, Maria Baez" }),
    ejec({ periodo: "2026-11-12", responsable: "Nicolás Trinidad, Maria Baez, Angela De Villasantti" }),
    ejec({ periodo: "2026-11-13", responsable: "Cesar Gamarra" }),
  ];
  const r = ejecutarTool(instances, "get_cumplimiento", { ...NOVIEMBRE, responsable: "maria baez" });
  assert.equal(r.esperadas, 3);
});

test("ejecutarTool: agrupar por responsable da una fila por persona, nunca por equipo", () => {
  const instances = [
    ejec({ periodo: "2026-11-10" }),
    ejec({ periodo: "2026-11-11", responsable: "Cesar Gamarra, Maria Baez" }),
  ];
  const desglose = ejecutarTool(instances, "get_desglose", { ...NOVIEMBRE, campo: "responsable" });
  assert.deepEqual(desglose.map((f) => f.responsable).sort(), ["Cesar Gamarra", "Maria Baez"]);
  assert.equal(desglose.find((f) => f.responsable === "Maria Baez").esperadas, 2);
  assert.deepEqual(ejecutarTool(instances, "listar_valores", { campo: "responsable" }), ["Cesar Gamarra", "Maria Baez"]);
});

test("ejecutarTool: get_ranking_anomalias por responsable, con tasa sobre las ejecuciones de cada persona", () => {
  const conAnomalia = { resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 3 }] };
  const instances = [
    ejec({ periodo: "2026-11-10", ...conAnomalia }),
    ejec({ periodo: "2026-11-11" }),
    ejec({ periodo: "2026-11-12", responsable: "Cesar Gamarra, Maria Baez", ...conAnomalia }),
  ];
  const ranking = ejecutarTool(instances, "get_ranking_anomalias", { ...NOVIEMBRE, campo: "responsable" });
  const maria = ranking.find((f) => f.responsable === "Maria Baez");
  assert.equal(maria.count, 2);
  assert.equal(maria.ejecuciones, 3);
  assert.equal(maria.tasa, 67);
  assert.equal(ranking.find((f) => f.responsable === "Cesar Gamarra").count, 1);
});

test("ejecutarTool: get_ranking_anomalias por sucursal no junta sucursales homonimas de empresas distintas", () => {
  const conAnomalia = { resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 3 }] };
  const instances = [
    ejec({ ...conAnomalia }),
    ejec({ empresa: "DUCHEFF SA", ...conAnomalia }),
  ];
  const ranking = ejecutarTool(instances, "get_ranking_anomalias", { ...NOVIEMBRE, campo: "sucursal" });
  assert.deepEqual(ranking.map((f) => f.sucursal).sort(), ["CDE · APOLO IMPORT SA", "CDE · DUCHEFF SA"]);
});

test("ejecutarTool: get_calidad cuenta los errores de carga y los rankea por auditor", () => {
  const instances = [
    // declara CON sin criterio tildado
    ejec({ periodo: "2026-11-10", resultado: "CON ANOMALÍAS" }),
    // anomalia sin evidencia
    ejec({ periodo: "2026-11-11", resultado: "CON ANOMALÍAS", criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 0 }] }),
    // bien cargada
    ejec({ periodo: "2026-11-12" }),
    // sin resultado, de un equipo
    ejec({ periodo: "2026-11-13", resultado: "", responsable: "Cesar Gamarra, Maria Baez" }),
  ];
  const r = ejecutarTool(instances, "get_calidad", { ...NOVIEMBRE, campo: "responsable" });
  assert.equal(r.resumen.total, 3);
  assert.equal(r.resumen.declaraConSinCriterio, 1);
  assert.equal(r.resumen.anomaliaSinEvidencia, 1);
  assert.equal(r.resumen.sinResultado, 1);
  assert.equal(r.ejecuciones, 4);
  const maria = r.ranking.find((f) => f.responsable === "Maria Baez");
  assert.equal(maria.total, 3);
  assert.equal(maria.ejecuciones, 4);
  assert.equal(maria.tasa, 75);
  assert.equal(r.ranking.find((f) => f.responsable === "Cesar Gamarra").total, 1);
  assert.ok(r.significado.sin_resultado);
});

test("ejecutarTool: get_calidad detecta evidencia_atipica con la tabla de unidades del contexto", () => {
  const instances = [ejec({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 20_000_000_000 }],
  })];
  const tabla = { grupos: { "APOLO IMPORT SA": "GRUPO APOLO" }, unidades: { "GRUPO APOLO|51|faltante": "gs" } };
  const conTabla = ejecutarTool(instances, "get_calidad", NOVIEMBRE, { tabla });
  assert.equal(conTabla.resumen.evidenciaAtipica, 1);
  assert.equal(conTabla.registros[0].problema, "evidencia_atipica");
  assert.ok(conTabla.significado.evidencia_atipica);
  // Sin tabla (snapshot viejo) no inventa: no sabe en que unidad esta ese numero.
  assert.equal(ejecutarTool(instances, "get_calidad", NOVIEMBRE).resumen.evidenciaAtipica, 0);
});

test("ejecutarTool: get_calidad respeta el periodo (no cuenta errores de otro mes)", () => {
  const instances = [
    ejec({ resultado: "CON ANOMALÍAS" }),
    ejec({ periodo: "2026-10-10", start_date: "2026-10-10T00:00:00Z", due_date: "2026-10-10T23:59:59Z", resultado: "CON ANOMALÍAS" }),
  ];
  assert.equal(ejecutarTool(instances, "get_calidad", NOVIEMBRE).resumen.total, 1);
});

test("ejecutarTool: get_comparacion compara contra el periodo anterior y nombra los dos periodos", () => {
  const instances = [
    ejec(),
    ejec({ periodo: "2026-10-10", start_date: "2026-10-10T00:00:00Z", due_date: "2026-10-10T23:59:59Z", status_type: "open", date_closed: null }),
  ];
  const r = ejecutarTool(instances, "get_comparacion", NOVIEMBRE);
  assert.equal(r.periodo, etiquetaPeriodo("mes", "2026-11-01"));
  assert.equal(r.periodo_anterior, etiquetaPeriodo("mes", "2026-10-01"));
  assert.equal(r.actual.porcentaje, 100);
  assert.equal(r.anterior.porcentaje, 0);
  assert.equal(r.deltaPuntos, 100);
});

test("ejecutarTool: filtro por cod", () => {
  const instances = [ejec(), ejec({ cod: 61, periodo: "2026-11-11" })];
  assert.equal(ejecutarTool(instances, "get_cumplimiento", { ...NOVIEMBRE, cod: 61 }).esperadas, 1);
});

test("ejecutarTool: get_evolucion medida='tareas' cuenta controles distintos, no periodos", () => {
  const instances = [ejec({ periodo: "2026-11-10" }), ejec({ periodo: "2026-11-11", due_date: "2026-11-11T23:59:59Z" })];
  const tareas = ejecutarTool(instances, "get_evolucion", { campo: "empresa", medida: "tareas", anio: 2026 });
  const instanciasR = ejecutarTool(instances, "get_evolucion", { campo: "empresa", medida: "instancias", anio: 2026 });
  assert.equal(tareas.series[0].meses[10], 1);
  assert.equal(instanciasR.series[0].meses[10], 2);
});

// --- get_magnitud_anomalias (vista Magnitud de Anomalias) -----------------------------------
const TABLA_MAGNITUD = {
  grupos: { "APOLO IMPORT SA": "GRUPO APOLO", "DUCHEFF SA": "GRUPO APOLO" },
  unidades: {
    "GRUPO APOLO|51|faltante": "gs",
    "GRUPO APOLO|51|sobrante": "gs",
    "GRUPO APOLO|51|incumplimiento de procedimientos": "cantidad",
  },
};
const conCriterio = (criterio, evidencia, over = {}) => ejec({
  resultado: "CON ANOMALÍAS", criterios: [{ criterio, resuelto: true, evidencia }], ...over,
});

test("ejecutarTool: get_magnitud_anomalias sin tabla de unidades devuelve un error legible", () => {
  const r = ejecutarTool([conCriterio("Faltante", 1000)], "get_magnitud_anomalias", NOVIEMBRE);
  assert.match(r.error, /unidad/);
});

test("ejecutarTool: get_magnitud_anomalias suma Gs faltante y sobrante por separado y excluye lo imposible", () => {
  const instances = [
    conCriterio("Faltante", 1500000, { periodo: "2026-11-10" }),
    conCriterio("Sobrante", 250000, { periodo: "2026-11-11" }),
    conCriterio("Sobrante", 462149103147, { periodo: "2026-11-12" }),
  ];
  const r = ejecutarTool(instances, "get_magnitud_anomalias", NOVIEMBRE, { tabla: TABLA_MAGNITUD });
  assert.deepEqual(r.resumen.gs_faltante, { total: 1500000, registros: 1 });
  assert.deepEqual(r.resumen.gs_sobrante, { total: 250000, registros: 1 });
  assert.equal(r.excluidos.length, 1);
  assert.equal(r.excluidos[0].valor, 462149103147);
  assert.deepEqual(r.mayores_gs.map((e) => e.valor), [1500000, 250000]);
  assert.ok(r.significado);
});

test("ejecutarTool: get_magnitud_anomalias separa los Gs de arqueos y de inventarios, como la vista", () => {
  const tabla = { ...TABLA_MAGNITUD, unidades: { ...TABLA_MAGNITUD.unidades, "GRUPO APOLO|116|faltante": "gs" } };
  const instances = [
    conCriterio("Faltante", 5000, { cod: 51, nombre: "Verificación de Arqueos de Tesoreria", periodo: "2026-11-10" }),
    conCriterio("Faltante", 40000000, { cod: 116, nombre: "Inventario de insumos en sucursales", periodo: "2026-11-11" }),
  ];
  const r = ejecutarTool(instances, "get_magnitud_anomalias", NOVIEMBRE, { tabla });
  assert.deepEqual(r.resumen.gs_faltante, { total: 40005000, registros: 2 });
  assert.deepEqual(r.gs_por_origen.arqueo.gs_faltante, { total: 5000, registros: 1 });
  assert.deepEqual(r.gs_por_origen.inventario.gs_faltante, { total: 40000000, registros: 1 });
});

test("ejecutarTool: get_magnitud_anomalias por sucursal no junta homonimas de empresas distintas", () => {
  const instances = [
    conCriterio("Faltante", 1000),
    conCriterio("Faltante", 3000, { empresa: "DUCHEFF SA" }),
  ];
  const r = ejecutarTool(instances, "get_magnitud_anomalias", { ...NOVIEMBRE, campo: "sucursal" }, { tabla: TABLA_MAGNITUD });
  assert.deepEqual(r.ranking.map((f) => [f.sucursal, f.gs_faltante]), [
    ["CDE · DUCHEFF SA", 3000], ["CDE · APOLO IMPORT SA", 1000],
  ]);
});

test("ejecutarTool: get_magnitud_anomalias de incumplimientos trae el promedio por ejecucion", () => {
  const limpia = ejec({ criterios: [{ criterio: "Incumplimiento de procedimientos", resuelto: false, evidencia: 0 }] });
  const instances = [conCriterio("Incumplimiento de procedimiento", 6), limpia, limpia, limpia];
  const r = ejecutarTool(instances, "get_magnitud_anomalias",
    { ...NOVIEMBRE, campo: "sucursal", categoria: "incumplimiento" }, { tabla: TABLA_MAGNITUD });
  assert.equal(r.ranking[0].incumplimiento, 6);
  assert.equal(r.ranking[0].ejecuciones, 4);
  assert.equal(r.ranking[0].promedio_por_ejecucion, 1.5);
});

test("ejecutarTool: get_magnitud_anomalias por responsable da una fila por persona", () => {
  const r = ejecutarTool([conCriterio("Faltante", 1000, { responsable: "Cesar Gamarra, Maria Baez" })],
    "get_magnitud_anomalias", { ...NOVIEMBRE, campo: "responsable" }, { tabla: TABLA_MAGNITUD });
  assert.deepEqual(r.ranking.map((f) => f.responsable).sort(), ["Cesar Gamarra", "Maria Baez"]);
});

test("ejecutarTool: get_proximos_vencimientos cuenta desde hoy, sin mirar el período pedido", () => {
  const manana = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const inst = {
    empresa: "A", sucursal: "S", sector_lista: "ADM", cod: 1, nombre: "Diaria", frecuencia: "Diario", periodo: manana, area: "OP",
    start_date: `${manana}T00:00:00Z`, due_date: `${manana}T23:59:59Z`, status_type: "open", status: "pendiente", date_closed: null,
    responsable: "Ana", criterios: [],
  };
  const r = ejecutarTool([inst], "get_proximos_vencimientos", { anio: 2020 });
  assert.equal(r.total, 1);
  assert.equal(r.tareas[0].vence, manana);
  assert.deepEqual(r.por_responsable, [{ responsable: "Ana", total: 1 }]);
});

test("ejecutarTool: get_matriz_sucursal_area devuelve cumplidas/esperadas y omite las áreas vacías", () => {
  const inst = (area, cerrada) => ({
    empresa: "A", sucursal: "S", sector_lista: "ADM", cod: 1, nombre: "M", frecuencia: "Mensual", periodo: "Marzo 2026", area,
    start_date: "2026-03-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z", status_type: cerrada ? "closed" : "open",
    status: cerrada ? "ejecutado" : "pendiente", date_closed: cerrada ? "2026-03-20T00:00:00Z" : null, criterios: [],
  });
  const r = ejecutarTool([inst("OP", true), inst("FIN", false)], "get_matriz_sucursal_area", { ventana: "mes", anio: 2026, mes: 3 });
  assert.deepEqual(r.sucursales, [{ sucursal: "S", total: "1/2 (50%)", por_area: { FIN: "0/1 (0%)", OP: "1/1 (100%)" } }]);
});
