import { test } from "node:test";
import assert from "node:assert/strict";
import { renderEjecutivo } from "./ejecutivo.js";

const AHORA = new Date("2026-09-20T00:00:00Z");
const OPCIONES = { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01", now: AHORA };

function instanciaBase(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC1", cod: 1, nombre: "Control de caja",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "open", status: "pendiente", date_closed: null,
    criterios: [], comentario: "",
    ...over,
  };
}
const cerrada = (over) => instanciaBase({
  status_type: "closed", status: "ejecutado", date_closed: "2026-08-05T00:00:00Z", ...over,
});

test("renderEjecutivo: el KPI muestra el porcentaje del periodo y el detalle de instancias", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 }), instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="donut"/);
  assert.match(container.innerHTML, /50%/);
  assert.match(container.innerHTML, /1 de 2 instancias cumplidas/);
});

test("renderEjecutivo: sin instancias muestra 'Sin datos aún' y no rompe", () => {
  const container = {};
  renderEjecutivo(container, [], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Sin datos aún/);
  assert.doesNotMatch(container.innerHTML, /NaN/);
  assert.doesNotMatch(container.innerHTML, /undefined/);
});

test("renderEjecutivo: las tarjetas de estado son clickeables y llevan a su pestaña con filtro", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose"/);
  assert.match(container.innerHTML, /data-filtro-valor="cumplida_tarde"/);
  assert.match(container.innerHTML, /data-filtro-tab="anomalias"/);
});

test("renderEjecutivo: la tarjeta de anomalias cuenta los criterios tildados distintos de 'Sin anomalías'", () => {
  const conAnomalia = cerrada({
    cod: 3,
    criterios: [
      { criterio: "Faltante", evidencia: 5, resuelto: true },
      { criterio: "Sin anomalías", evidencia: null, resuelto: false },
    ],
  });
  const container = {};
  renderEjecutivo(container, [conAnomalia], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>[\s\S]*?Anomalías del período/);
});

test("renderEjecutivo: el ranking de empresas usa el dataset completo, no el filtrado", () => {
  const container = {};
  const filtradas = [cerrada({ empresa: "E1" })];
  const todas = [cerrada({ empresa: "E1" }), instanciaBase({ empresa: "E2", cod: 9 })];
  renderEjecutivo(container, filtradas, { ...OPCIONES, todasLasInstancias: todas });
  assert.match(container.innerHTML, /id="ejec-empresa-E1"/);
  assert.match(container.innerHTML, /id="ejec-empresa-E2"/, "E2 debe aparecer aunque no este en las filtradas");
});

test("renderEjecutivo: 'Requiere atención' lista la tarea vencida con sus dias de atraso", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 7, nombre: "Arqueo diario" })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Arqueo diario/);
  assert.match(container.innerHTML, /20 d de atraso/);
});

test("renderEjecutivo: 'Requiere atención' vacio muestra un mensaje explicito, no una tabla vacia", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /No hay tareas que requieran atención/);
});

test("renderEjecutivo: la fila de atencion es clickeable al desglose por codigo de tarea", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 7 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /data-filtro-campo="cod" data-filtro-valor="7" data-filtro-tab="desglose"/);
});

test("renderEjecutivo: la distribucion de estados suma las cuatro categorias", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 }), instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="apilada"/);
  assert.match(container.innerHTML, /Cumplidas a tiempo/);
  assert.match(container.innerHTML, /Vencidas sin cerrar/);
});

test("renderEjecutivo: el nombre de tarea con caracteres HTML se escapa", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 4, nombre: 'Control <b>"raro"</b> & cia' })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /&lt;b&gt;/);
  assert.doesNotMatch(container.innerHTML, /<b>"raro"<\/b>/);
});

test("renderEjecutivo: incluye el sparkline de tendencia", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="sparkline"/);
});

test("renderEjecutivo: muestra el delta contra el periodo anterior cuando hay datos en ambos", () => {
  const container = {};
  const instances = [
    cerrada({ cod: 1, start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z" }),
    instanciaBase({ cod: 1, start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T00:00:00Z" }),
  ];
  renderEjecutivo(container, instances, { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /delta-sube/);
  assert.match(container.innerHTML, /\+100 pts/);
});

// --- Ranking con drill-down empresa -> sucursal ---

test("renderEjecutivo: por defecto compara empresas y ofrece el toggle a sucursal", () => {
  const container = {};
  const todas = [cerrada({ empresa: "A" }), instanciaBase({ empresa: "B" })];
  renderEjecutivo(container, todas, { ...OPCIONES, todasLasInstancias: todas });
  assert.match(container.innerHTML, /Cumplimiento por empresa/);
  assert.match(container.innerHTML, /data-ejecutivo-modo="sucursal"/);
});

test("renderEjecutivo: en modo sucursal con una empresa perforada lista solo sus sucursales", () => {
  const container = {};
  const todas = [
    cerrada({ empresa: "A", sucursal: "A-UNO" }),
    instanciaBase({ empresa: "A", sucursal: "A-DOS" }),
    instanciaBase({ empresa: "B", sucursal: "B-UNO" }),
  ];
  renderEjecutivo(container, todas, {
    ...OPCIONES, todasLasInstancias: todas, ejecutivoModo: "sucursal", ejecutivoEmpresa: "A",
  });
  // Se afirma sobre los id de las barras, no sobre todo el HTML: la tabla "Requiere atencion"
  // tambien nombra sucursales y haria pasar (o fallar) el test por el motivo equivocado.
  assert.match(container.innerHTML, /id="ejec-sucursal-A-A-UNO"/);
  assert.match(container.innerHTML, /id="ejec-sucursal-A-A-DOS"/);
  assert.doesNotMatch(container.innerHTML, /id="ejec-sucursal-B-B-UNO"/);
});

// Con 51 pares empresa+sucursal en el Excel real, una lista plana no es una vista ejecutiva.
test("renderEjecutivo: en modo sucursal sin empresa perforada muestra las peores etiquetadas con su empresa", () => {
  const container = {};
  const todas = [cerrada({ empresa: "A", sucursal: "MATRIZ" }), instanciaBase({ empresa: "B", sucursal: "MATRIZ" })];
  renderEjecutivo(container, todas, {
    ...OPCIONES, todasLasInstancias: todas, ejecutivoModo: "sucursal", ejecutivoEmpresa: null,
  });
  // Sin la empresa en la etiqueta, las dos filas se leerian como la misma sucursal.
  assert.match(container.innerHTML, /A · MATRIZ/);
  assert.match(container.innerHTML, /B · MATRIZ/);
});

test("renderEjecutivo: la barra de empresa perfora a sucursal en vez de setear un filtro muerto", () => {
  const container = {};
  const todas = [cerrada({ empresa: "A" })];
  renderEjecutivo(container, todas, { ...OPCIONES, todasLasInstancias: todas });
  assert.match(container.innerHTML, /data-ejecutivo-drill="A"/);
});

test("renderEjecutivo: en modo sucursal se puede volver a la comparacion de empresas", () => {
  const container = {};
  const todas = [cerrada({ empresa: "A", sucursal: "A-UNO" })];
  renderEjecutivo(container, todas, {
    ...OPCIONES, todasLasInstancias: todas, ejecutivoModo: "sucursal", ejecutivoEmpresa: "A",
  });
  assert.match(container.innerHTML, /data-ejecutivo-modo="empresa"/);
  assert.match(container.innerHTML, /Cumplimiento por sucursal/);
});

// Bug real (2026-08-21): TIENDA con 87% dibujaba una barra mas larga que VE con 90%, porque la
// fila sin delta no emitia ningun slot y la barra (flex: 1) se estiraba hasta el borde. El slot
// vacio es lo que mantiene identico el ancho del track y hace comparables las barras entre si.
test("renderEjecutivo: toda fila del ranking emite el slot del delta, tambien sin periodo anterior", () => {
  const container = {};
  const todas = [
    // A-UNO tiene julio y agosto -> delta calculable. A-DOS solo agosto -> deltaPuntos null.
    cerrada({ empresa: "A", sucursal: "A-UNO", periodo: "Julio 2026", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T00:00:00Z", date_closed: "2026-07-05T00:00:00Z" }),
    cerrada({ empresa: "A", sucursal: "A-UNO" }),
    cerrada({ empresa: "A", sucursal: "A-DOS" }),
  ];
  renderEjecutivo(container, todas, {
    ...OPCIONES, todasLasInstancias: todas, ejecutivoModo: "sucursal", ejecutivoEmpresa: "A",
  });
  const slots = container.innerHTML.match(/class="ejec-fila-delta"/g) || [];
  assert.equal(slots.length, 2);
  // Y el de A-DOS queda vacio, no ausente.
  assert.match(container.innerHTML, /<div class="ejec-fila-delta"><\/div>/);
});
