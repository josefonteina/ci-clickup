import { test } from "node:test";
import assert from "node:assert/strict";
import { isResuelta, isCumplida, calcularCumplimiento } from "./metrics.js";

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
