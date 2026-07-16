import { test } from "node:test";
import assert from "node:assert/strict";
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias } from "./metrics.js";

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
  assert.equal(isCumplida({ status_type: "closed" }), true);
  assert.equal(isCumplida({ status_type: "open" }), false);
  assert.equal(isCumplida({ status_type: "custom" }), false);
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

test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual/S-necesidad, toma la instancia mas reciente por codigo", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3, 7]);   // la Diaria (cod 12) no aparece: no es de baja frecuencia
});

test("tareasBajaFrecuencia: ventana anio solo deja S/necesidad aparte (Trimestral/Semestral/Anual ya entran al %)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result.map((r) => r.cod), [7]);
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
