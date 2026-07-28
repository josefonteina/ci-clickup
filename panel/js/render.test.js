import { test } from "node:test";
import assert from "node:assert/strict";
import { renderResumen, renderDesglose } from "./render.js";

function instanciaBase(over) {
  return {
    cod: 1, nombre: "Tarea", area: "AREA1", frecuencia: "Mensual",
    sucursal: "A", sector_lista: "S1", responsable: "R1",
    status_type: "open", due_date: "2020-01-01", date_closed: null,
    start_date: "2026-07-01", periodo: "Julio 2026", criterios: [],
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
