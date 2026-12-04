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
const OPCIONES = {
  ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
  orden: null, busqueda: "", filtroProblema: null,
};

test("renderCalidad: sin inconsistencias felicita en vez de mostrar una tabla vacia", () => {
  const container = {};
  renderCalidad(container, [cerrada({})], OPCIONES);
  assert.match(container.innerHTML, /No se detectaron problemas de carga/);
  assert.doesNotMatch(container.innerHTML, /<table/);
});

test("renderCalidad: los seis tiles muestran el conteo por problema", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "CON ANOMALÍAS" }),
    cerrada({ resultado: "" }),
    cerrada({ responsable: "" }),
  ], OPCIONES);
  for (const clave of ["declara_con_sin_criterio", "anomalia_sin_evidencia",
                       "declara_sin_con_criterio", "sin_resultado", "sin_responsable", "evidencia_atipica"]) {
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

test("renderCalidad: solo cuenta el período en pantalla, no todo el año", () => {
  const container = {};
  const otroMes = cerrada({
    resultado: "CON ANOMALÍAS", nombre: "Arqueo de marzo", periodo: "Marzo 2026",
    start_date: "2026-03-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z",
  });
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" }), otroMes], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /Arqueo de marzo/);
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>/);
});

test("renderCalidad: la ventana 'anio' sigue mostrando el acumulado del año", () => {
  const container = {};
  const otroMes = cerrada({
    resultado: "CON ANOMALÍAS", nombre: "Arqueo de marzo", periodo: "Marzo 2026",
    start_date: "2026-03-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z",
  });
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" }), otroMes],
    { ...OPCIONES, ventana: "anio" });
  assert.match(container.innerHTML, /Arqueo de marzo/);
});

// Guard contra "arreglarlo" cambiando a filtrarPorVentana: un registro mal cargado lo esta igual
// sea Mensual o Diario -- la pestaña responde "que se cargo mal", no un porcentaje, asi que no
// debe filtrar por frecuencia.
test("renderCalidad: no filtra por frecuencia dentro del período", () => {
  const container = {};
  const mensual = cerrada({ resultado: "CON ANOMALÍAS", nombre: "Cierre mensual" });
  renderCalidad(container, [mensual], { ...OPCIONES, ventana: "quincena", fecha: "2026-08-20" });
  assert.match(container.innerHTML, /Cierre mensual/);
});

test("renderCalidad: la nota aclara que es del período en pantalla", () => {
  const container = {};
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" })], OPCIONES);
  assert.match(container.innerHTML, /Solo del período en pantalla/);
  assert.doesNotMatch(container.innerHTML, /Cubre todo el año/);
});

test("renderCalidad: el tile de evidencia dice su alcance (explica por qué puede estar en 0)", () => {
  // Una anomalía con evidencia 0 cuyo RESULTADO dice SIN ANOMALÍAS sale como contradicción, no
  // acá: sin el alcance escrito, el tile parece roto al ver filas con 0 en Anomalías.
  const container = {};
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" })], OPCIONES);
  assert.match(container.innerHTML, /Declara CON ANOMALÍAS y el criterio quedó en 0/);
});

test("renderCalidad: una tildada con evidencia 0 que declara SIN ANOMALÍAS sale como contradicción", () => {
  const container = {};
  renderCalidad(container, [cerrada({
    resultado: "SIN ANOMALÍAS",
    criterios: [{ criterio: "Mal conteo", resuelto: true, evidencia: 0 }],
  })], OPCIONES);
  assert.match(container.innerHTML, /Declara SIN ANOMALÍAS con criterio tildado/);
  assert.match(container.innerHTML, /Mal conteo/);
});

test("renderCalidad: una evidencia imposible se lista con su valor, si hay tabla de unidades", () => {
  const tabla = { grupos: { E1: "BOX" }, unidades: { "BOX|7|sobrante": "gs" } };
  const inst = cerrada({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Sobrante", resuelto: true, evidencia: 462149103147 }],
  });
  const container = {};
  renderCalidad(container, [inst], { ...OPCIONES, tabla });
  assert.match(container.innerHTML, /Evidencia con un valor imposible/);
  assert.match(container.innerHTML, /Sobrante: 462\.149\.103\.147/);
});

test("renderCalidad: sin tabla de unidades el tile de evidencia imposible queda en 0", () => {
  const container = {};
  renderCalidad(container, [cerrada({
    resultado: "CON ANOMALÍAS",
    criterios: [{ criterio: "Sobrante", resuelto: true, evidencia: 462149103147 }],
  })], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /462\.149/);
});
