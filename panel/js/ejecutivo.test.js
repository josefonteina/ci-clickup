import { test } from "node:test";
import assert from "node:assert/strict";
import { renderEjecutivo, titularEjecutivo, referenciaAnterior } from "./ejecutivo.js";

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
  assert.match(container.innerHTML, /class="hero-cifra"><span class="hero-numero">50<\/span><small>%<\/small>/);
  // El nivel va escrito, no solo en el color.
  assert.match(container.innerHTML, /class="nivel badge-medio">Medio</);
  // "1 de 2 instancias cumplidas" se leia como "2 instancias cumplidas": el 2 son las ESPERADAS
  // (lo que vencio o cerro), y esa ambiguedad hizo chocar el KPI con el denominador del tile de
  // anomalias, que cuenta otra cosa (solo lo ejecutado).
  assert.match(container.innerHTML, /1 cumplida de 2 esperadas/);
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

// Los tres tests de abajo cubren el acotamiento de "Requiere atencion" al periodo en pantalla
// (2026-08-27). Antes, la seccion recibia el dataset del anio entero mientras el resto de la
// pestania ya trabajaba sobre el periodo: en agosto seguian listadas las Diarias de enero, que
// ya nunca se van a ejecutar, y encima ganaban el orden por ser las de mayor atraso.
test("renderEjecutivo: 'Requiere atención' ignora las vencidas de un periodo anterior al de la vista", () => {
  const container = {};
  const julio = instanciaBase({
    cod: 8, nombre: "Arqueo de julio", frecuencia: "Diario", periodo: "2026-07-10",
    start_date: "2026-07-10T00:00:00Z", due_date: "2026-07-10T00:00:00Z",
  });
  const agosto = instanciaBase({ cod: 9, nombre: "Arqueo de agosto" });
  renderEjecutivo(container, [julio, agosto], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Arqueo de agosto/);
  assert.doesNotMatch(container.innerHTML, /Arqueo de julio/);
});

// Guard contra "arreglarlo" cambiando a filtrarPorVentana: la seccion es operativa (que hay que
// hacer), no un porcentaje, asi que no debe filtrar por frecuencia. Una Mensual que vence dentro
// de la quincena en pantalla todavia se puede ejecutar y tiene que verse, aunque la frecuencia
// Mensual no entre al % de la ventana "quincena".
test("renderEjecutivo: 'Requiere atención' no filtra por frecuencia dentro del periodo", () => {
  const container = {};
  const mensual = instanciaBase({ cod: 10, nombre: "Cierre mensual" });
  renderEjecutivo(container, [mensual], {
    ...OPCIONES, ventana: "quincena", fecha: "2026-08-20", todasLasInstancias: [],
  });
  assert.match(container.innerHTML, /Cierre mensual/);
});

test("renderEjecutivo: 'Requiere atención' aclara que lo listado es del periodo en pantalla", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 7 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Solo del período en pantalla/);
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

test("renderEjecutivo: incluye las columnas de tendencia, con el período en pantalla resaltado", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ cod: 1 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.equal((container.innerHTML.match(/tendencia-col--actual/g) || []).length, 1);
  assert.match(container.innerHTML, /tendencia-objetivo/);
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

// --- Arrastradas de baja frecuencia ----------------------------------------------------------
// Segundo bloque de "Requiere atencion". Las cuatro frecuencias largas no mueren al cerrar el mes,
// pero la ventana "mes" las ubica por start_date: una Semestral H1 (start 01/01, vence 30/06) vive
// en el balde de enero todo el semestre y no aparece ni en junio ni en julio. Ver panel/CLAUDE.md.
const semestralVencida = (over) => instanciaBase({
  cod: 77, nombre: "Inventario semestral", frecuencia: "Semestral", periodo: "H1 2026",
  start_date: "2026-01-01T00:00:00Z", due_date: "2026-06-30T00:00:00Z", ...over,
});

test("renderEjecutivo: la baja frecuencia vencida se lista aunque no sea del periodo en pantalla", () => {
  const container = {};
  renderEjecutivo(container, [semestralVencida()], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Inventario semestral/);
  assert.match(container.innerHTML, /H1 2026/);
});

test("renderEjecutivo: el bloque de arrastradas aclara por que aparecen fuera del periodo", () => {
  const container = {};
  renderEjecutivo(container, [semestralVencida()], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Arrastradas de baja frecuencia/);
});

test("renderEjecutivo: sin baja frecuencia vencida no se dibuja el bloque de arrastradas", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 7 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.doesNotMatch(container.innerHTML, /Arrastradas de baja frecuencia/);
});

// El tile miraba solo la instancia de start_date mas reciente por tarea+sucursal, asi que decia 0
// con vencidas reales. Ahora cuenta el mismo conjunto que lista el bloque de arrastradas: un tile
// en 0 arriba de una tabla con filas es peor que no tener el tile.
test("renderEjecutivo: el tile de baja frecuencia cuenta lo mismo que lista el bloque", () => {
  const container = {};
  const q1 = semestralVencida({ cod: 5, frecuencia: "Trimestral", periodo: "1er Trimestre 2026",
    start_date: "2026-01-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z" });
  // Periodo posterior en plazo: antes tapaba a q1 y dejaba el tile en 0.
  const q3 = semestralVencida({ cod: 5, frecuencia: "Trimestral", periodo: "3er Trimestre 2026",
    start_date: "2026-07-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z" });
  renderEjecutivo(container, [q3, q1], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>[\s\S]*?Baja frecuencia vencida/);
  assert.match(container.innerHTML, /1er Trimestre 2026/);
  assert.doesNotMatch(container.innerHTML, /3er Trimestre 2026/);
});

// En la ventana "anio" la baja frecuencia ya entra al bloque del periodo: listarla otra vez abajo
// la mostraria dos veces bajo el mismo titulo.
test("renderEjecutivo: en la ventana anio no se duplica la baja frecuencia en los dos bloques", () => {
  const container = {};
  renderEjecutivo(container, [semestralVencida()], {
    ...OPCIONES, ventana: "anio", fecha: "2026-01-01", todasLasInstancias: [],
  });
  assert.doesNotMatch(container.innerHTML, /Arrastradas de baja frecuencia/);
  assert.match(container.innerHTML, /Inventario semestral/);
});

test("renderEjecutivo: el tile de calidad cuenta las inconsistencias y navega a esa pestaña", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ resultado: "CON ANOMALÍAS", criterios: [] })], {
    ...OPCIONES, todasLasInstancias: [],
  });
  assert.match(container.innerHTML, /data-filtro-tab="calidad"/);
  assert.match(container.innerHTML, /Registros mal cargados/);
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>/);
});

test("renderEjecutivo: el tile de calidad cuenta SOLO el periodo en pantalla", () => {
  const container = {};
  const mal = (over) => cerrada({ resultado: "CON ANOMALÍAS", criterios: [], ...over });
  renderEjecutivo(container, [
    mal({}),
    // Otro mes: no tiene que sumar al tile aunque este igual de mal cargada.
    mal({ periodo: "Marzo 2026", start_date: "2026-03-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z" }),
  ], { ...OPCIONES, todasLasInstancias: [] });
  const valores = [...container.innerHTML.matchAll(/<span class="tile-valor">(\d+)<\/span>/g)].map((m) => m[1]);
  // El ultimo tile de la fila es el de calidad.
  assert.equal(valores.at(-1), "1");
});

test("renderEjecutivo: sin ninguna inconsistencia el tile queda en 0, no en undefined", () => {
  const container = {};
  renderEjecutivo(container, [], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /data-filtro-tab="calidad"/);
  assert.doesNotMatch(container.innerHTML, /undefined/);
});

test("renderEjecutivo: dibuja el histograma de cierre", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({})], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="histo"/);
  assert.match(container.innerHTML, /Cuándo se cierra/);
});

// --- Tasa de anomalias en el tile ------------------------------------------------------------
// El numero grande sigue siendo la cantidad de anomalias; el detalle la vuelve comparable entre
// periodos y entre sucursales de distinto volumen, que es lo que el conteo solo no responde.
// El "(todas las frecuencias)" no es adorno: el KPI del donut excluye S/necesidad (85 de las 612
// ejecuciones de septiembre 2026 en produccion), asi que sin esa aclaracion los dos numeros de la
// misma pantalla se leen como contradictorios.

test("renderEjecutivo: el tile de anomalias dice en que % de las ejecuciones aparecieron", () => {
  const container = {};
  const conAnomalia = cerrada({ cod: 1, criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 2 }] });
  const limpias = [2, 3, 4].map((cod) => cerrada({ cod, criterios: [{ criterio: "Faltante", resuelto: false }] }));
  renderEjecutivo(container, [conAnomalia, ...limpias], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">1<\/span>[\s\S]*?Anomalías del período[\s\S]*?1 de 4 ejecutadas · 25%/);
});

test("renderEjecutivo: sin ninguna ejecucion el tile de anomalias no muestra NaN ni 0%", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ cod: 2 })], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /Anomalías del período[\s\S]*?Sin ejecuciones en el período/);
  assert.doesNotMatch(container.innerHTML, /NaN/);
});

test("renderEjecutivo: dos criterios tildados en una misma ejecucion son 2 anomalias pero 100%", () => {
  const container = {};
  const doble = cerrada({ cod: 1, criterios: [
    { criterio: "Faltante", resuelto: true, evidencia: 1 },
    { criterio: "Sobrante", resuelto: true, evidencia: 2 },
  ] });
  renderEjecutivo(container, [doble], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">2<\/span>[\s\S]*?Anomalías del período[\s\S]*?1 de 1 ejecutada · 100%/);
});

// --- Titular del hero (2026-12-12) ---------------------------------------------------------------
const ACTUAL = { porcentaje: 90, cumplidas: 96, esperadas: 107 };
const vencidasDe = (...empresas) => empresas.map((empresa) => ({ empresa }));

test("titularEjecutivo: nombra el período (el % es la cifra grande de abajo)", () => {
  const { titulo } = titularEjecutivo({ periodo: "Diciembre 2026", actual: ACTUAL });
  assert.equal(titulo, "Cumplimiento de Diciembre 2026");
});

test("titularEjecutivo: sin nada resuelto no inventa un porcentaje", () => {
  const { titulo, bajada } = titularEjecutivo({ periodo: "Diciembre 2026", actual: { porcentaje: null, cumplidas: 0, esperadas: 0 } });
  assert.match(titulo, /todavía no hay tareas vencidas ni cerradas/);
  assert.equal(bajada, "");
});

test("titularEjecutivo: si una empresa concentra más de la mitad de las vencidas, la nombra", () => {
  const { bajada } = titularEjecutivo({ periodo: "P", actual: ACTUAL, vencidas: vencidasDe("A", "A", "A", "B") });
  assert.match(bajada, /4 vencidas sin cerrar, 3 de A\./);
});

test("titularEjecutivo: vencidas repartidas no señala a ninguna empresa", () => {
  const { bajada } = titularEjecutivo({ periodo: "P", actual: ACTUAL, vencidas: vencidasDe("A", "A", "B", "B") });
  assert.match(bajada, /4 vencidas sin cerrar, repartidas en 2 empresas\./);
});

test("titularEjecutivo: con el filtro ya en una empresa no repite su nombre", () => {
  const { bajada } = titularEjecutivo({ periodo: "P", actual: ACTUAL, vencidas: vencidasDe("A", "A"), empresaElegida: "A" });
  assert.match(bajada, /2 vencidas sin cerrar\.$/);
});

test("titularEjecutivo: sin vencidas lo dice, en vez de callarlo", () => {
  const { bajada } = titularEjecutivo({ periodo: "P", actual: ACTUAL });
  assert.match(bajada, /Ninguna vencida sin cerrar\./);
});

test("renderEjecutivo: un tile en cero se marca como tile-cero y uno con valor no", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ status_type: "closed", date_closed: "2026-08-10T00:00:00Z" })], OPCIONES);
  assert.match(container.innerHTML, /tile-cero[^"]*"[^>]*>\s*<span class="tile-valor">0<\/span>/);
  assert.doesNotMatch(container.innerHTML, /tile-cero[^"]*"[^>]*>\s*<span class="tile-valor">[1-9]/);
});

test("renderEjecutivo: el lado a tiempo del histograma va en verde, no en el color del acento", () => {
  const container = {};
  renderEjecutivo(container, [instanciaBase({ status_type: "closed", date_closed: "2026-08-10T00:00:00Z" })], OPCIONES);
  const barras = [...container.innerHTML.matchAll(/class="histo-barra([^"]*)"/g)].map((m) => m[1].trim());
  assert.deepEqual(barras, ["histo-barra--alto", "histo-barra--alto", "histo-barra--alto", "histo-barra--medio", "histo-barra--bajo", "histo-barra--bajo"]);
});

test("renderEjecutivo: el tile de baja frecuencia cuenta todas aunque la tabla liste diez", () => {
  const container = {};
  const muchas = Array.from({ length: 13 }, (_, i) => semestralVencida({ cod: 200 + i }));
  renderEjecutivo(container, muchas, { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /<span class="tile-valor">13<\/span>[\s\S]*?Baja frecuencia vencida/);
  assert.match(container.innerHTML, /Las 10 con más atraso, de 13/);
});

test("referenciaAnterior: con corte dice hasta qué día; sin corte, solo el período", () => {
  assert.equal(referenciaAnterior({ ventana: "mes", anclaAnterior: "2026-11-01", corte: "2026-11-23" }), "Noviembre 2026 al 23/11");
  assert.equal(referenciaAnterior({ ventana: "mes", anclaAnterior: "2026-11-01", corte: null }), "Noviembre 2026");
});
