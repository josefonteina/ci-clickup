import { test } from "node:test";
import assert from "node:assert/strict";
import { renderCalidad } from "./calidad.js";

function cerrada(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo de caja",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "Ana",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-30T00:00:00Z",
    resultado: "SIN ANOMALÍAS", comentario: "",
    criterios: [{ criterio: "Faltante", resuelto: false, evidencia: null }],
    ...over,
  };
}
const OPCIONES = { orden: null, busqueda: "", filtroProblema: null };

test("renderCalidad: sin inconsistencias felicita en vez de mostrar una tabla vacia", () => {
  const container = {};
  renderCalidad(container, [cerrada({})], OPCIONES);
  assert.match(container.innerHTML, /No se detectaron problemas de carga/);
  assert.doesNotMatch(container.innerHTML, /<table/);
});

test("renderCalidad: los cinco tiles muestran el conteo por problema", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "CON ANOMALÍAS" }),
    cerrada({ resultado: "" }),
    cerrada({ responsable: "" }),
  ], OPCIONES);
  for (const clave of ["declara_con_sin_criterio", "anomalia_sin_evidencia",
                       "declara_sin_con_criterio", "sin_resultado", "sin_responsable"]) {
    assert.match(container.innerHTML, new RegExp(`data-calidad-problema="${clave}"`), `falta el tile ${clave}`);
  }
});

test("renderCalidad: una anomalía con la evidencia en 0 aparece con su criterio", () => {
  const container = {};
  renderCalidad(container, [cerrada({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Faltante de caja", resuelto: true, evidencia: 0 }],
  })], OPCIONES);
  assert.match(container.innerHTML, /Anomalía sin evidencia cargada/);
  assert.match(container.innerHTML, /Faltante de caja/);
});

test("renderCalidad: filtroProblema acota la tabla a ese problema", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "CON ANOMALÍAS", cod: 11 }),
    cerrada({ resultado: "", cod: 22 }),
  ], { ...OPCIONES, filtroProblema: "sin_resultado" });
  assert.match(container.innerHTML, /Tarea 22/);
  assert.doesNotMatch(container.innerHTML, /Tarea 11/);
});

test("renderCalidad: el buscador filtra por codigo, nombre, sucursal y empresa", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "", cod: 11, sucursal: "CDE" }),
    cerrada({ resultado: "", cod: 22, sucursal: "MATRIZ" }),
  ], { ...OPCIONES, busqueda: "cde" });
  assert.match(container.innerHTML, /Tarea 11/);
  assert.doesNotMatch(container.innerHTML, /Tarea 22/);
});

test("renderCalidad: ordena por la columna pedida", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "", cod: 99 }),
    cerrada({ resultado: "", cod: 11 }),
  ], { ...OPCIONES, orden: { campo: "cod", dir: "asc" } });
  assert.ok(container.innerHTML.indexOf("Tarea 11") < container.innerHTML.indexOf("Tarea 99"));
});

test("renderCalidad: escapa el texto libre del criterio y del nombre", () => {
  const container = {};
  renderCalidad(container, [cerrada({
    resultado: "SIN ANOMALÍAS", nombre: '<img src=x>',
    criterios: [{ criterio: 'Comprobante <sin> firma & "sello"', resuelto: true, evidencia: 1 }],
  })], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /<img src=x>/);
  assert.match(container.innerHTML, /&lt;sin&gt;/);
});

test("renderCalidad: cada problema tiene una explicacion, no solo su codigo interno", () => {
  const container = {};
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" })], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /declara_con_sin_criterio<\/td>/);
  assert.match(container.innerHTML, /Declara CON ANOMALÍAS/);
});
