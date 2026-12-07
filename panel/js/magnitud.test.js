import { test } from "node:test";
import assert from "node:assert/strict";
import {
  normalizarCriterio, unidadDe, categoriaDe, medicionesDe, resumenMagnitud, magnitudPorGrupo,
  serieMensual, promedioPorEjecucion, eventosTop, porCriterio, TOPES_ATIPICO, origenGs,
} from "./magnitud.js";

// Tabla con la misma forma que publica generar_snapshot_panel.py (unidades_evidencia.tabla_para_snapshot).
const TABLA = {
  grupos: { "NEOMARKET SA": "BOX", "APOLO IMPORT SA": "GRUPO APOLO" },
  unidades: {
    "BOX|50|faltante": "gs",
    "BOX|50|sobrante": "gs",
    "BOX|50|incumplimiento de procedimientos": "cantidad",
    "BOX|128|faltante": "gs",
    "GRUPO APOLO|128|faltante": "unidades",
    "GRUPO APOLO|80|averiados": "unidades",
    "GRUPO APOLO|80|faltante": "unidades",
    "BOX|58|vencidos/prox. a vencer": "unidades",
    "BOX|58|limpieza/ orden/ exhibicion sala": "cantidad",
    "BOX|100|incumplimiento de procedimientos": "kg",
    "BOX|108|perdida real": "gs",
    "BOX|97|excelente": "porcentaje",
  },
};

let n = 0;
// Una fila de anomaliasDe: la instancia mas el criterio tildado y su evidencia.
function fila({ empresa = "NEOMARKET SA", sucursal = "BOX LUQUE", cod = 50, criterio = "Faltante",
  evidencia = 1000, due_date = "2026-11-30T23:59:59+00:00", ...resto } = {}) {
  n += 1;
  return {
    empresa, sucursal, sucursal_clave: sucursal, sector_lista: "CAJA", cod, nombre: `Tarea ${cod}`,
    periodo: `P${n}`, due_date, start_date: due_date, status_type: "closed",
    date_closed: due_date, criterio, evidencia, ...resto,
  };
}

// --- normalizarCriterio: tiene que coincidir con unidades_evidencia.normalizar_criterio -----------

test("normalizarCriterio: mismos casos que el test de Python", () => {
  const casos = [
    ["Incumplimiento de procedimientos", "incumplimiento de procedimientos"],
    ["Incumplimiento de procedimiento", "incumplimiento de procedimientos"],
    ["Incumplimiento de Procedimientos.", "incumplimiento de procedimientos"],
    ["Limpieza/ Orden/ Exhibición\nSALA", "limpieza/ orden/ exhibicion sala"],
    ["Días de atraso en el traslado de la mercaderia", "dias de atraso en el traslado de la mercaderia"],
    ["Días de atraso en el traslado de la mercadería", "dias de atraso en el traslado de la mercaderia"],
    ["Discrepanacias entre reportes", "discrepancias entre reportes"],
    ["  Faltante  ", "faltante"],
  ];
  for (const [crudo, esperado] of casos) assert.equal(normalizarCriterio(crudo), esperado, crudo);
});

// --- unidadDe ------------------------------------------------------------------------------------

test("unidadDe: resuelve por grupo de la empresa", () => {
  assert.equal(unidadDe(fila({ cod: 128 }), TABLA), "gs");
  assert.equal(unidadDe(fila({ cod: 128, empresa: "APOLO IMPORT SA" }), TABLA), "unidades");
});

test("unidadDe: singular/plural y tildes no importan", () => {
  assert.equal(unidadDe(fila({ criterio: "Incumplimiento de procedimiento" }), TABLA), "cantidad");
});

test("unidadDe: sin tabla, empresa o criterio desconocido -> null", () => {
  assert.equal(unidadDe(fila(), null), null);
  assert.equal(unidadDe(fila({ empresa: "OTRA SA" }), TABLA), null);
  assert.equal(unidadDe(fila({ criterio: "Inventado" }), TABLA), null);
});

// --- categoriaDe ---------------------------------------------------------------------------------

test("categoriaDe: Gs se separa en faltante, sobrante y otro", () => {
  assert.equal(categoriaDe("faltante", "gs"), "gs_faltante");
  assert.equal(categoriaDe("sobrante", "gs"), "gs_sobrante");
  assert.equal(categoriaDe("perdida real", "gs"), "gs_otro");
});

test("categoriaDe: incumplimiento solo si se mide en cantidad", () => {
  assert.equal(categoriaDe("incumplimiento de procedimientos", "cantidad"), "incumplimiento");
  // La 100 carga KG bajo ese criterio: sumarlo a los incumplimientos mezclaria kilos con casos.
  assert.equal(categoriaDe("incumplimiento de procedimientos", "kg"), "otro");
});

test("categoriaDe: mercaderia en unidades y vencidos", () => {
  assert.equal(categoriaDe("faltante", "unidades"), "mercaderia");
  assert.equal(categoriaDe("averiados", "unidades"), "mercaderia");
  assert.equal(categoriaDe("vencidos/prox. a vencer", "unidades"), "vencidos");
  assert.equal(categoriaDe("cantidad de vencidos", "unidades"), "vencidos");
  assert.equal(categoriaDe("limpieza/ orden/ exhibicion sala", "cantidad"), "otro");
});

// --- medicionesDe --------------------------------------------------------------------------------

test("medicionesDe: descarta evidencia 0/null, sin unidad y porcentaje", () => {
  const { validas, atipicas, sinUnidad } = medicionesDe([
    fila({ evidencia: 5000 }),
    fila({ evidencia: 0 }),
    fila({ evidencia: null }),
    fila({ criterio: "Inventado", evidencia: 3 }),
    fila({ cod: 97, criterio: "Excelente", evidencia: 90.4 }),
  ], TABLA);
  assert.equal(validas.length, 1);
  assert.equal(validas[0].valor, 5000);
  assert.equal(validas[0].unidad, "gs");
  assert.equal(validas[0].categoria, "gs_faltante");
  assert.equal(validas[0].criterio_clave, "faltante");
  assert.equal(atipicas.length, 0);
  // Lo que no tiene unidad se cuenta, para poder decirlo; el porcentaje no es anomalia y no cuenta.
  assert.equal(sinUnidad, 1);
});

test("medicionesDe: un valor por encima del tope absoluto de su unidad es atipico", () => {
  const { validas, atipicas } = medicionesDe([
    fila({ evidencia: 2000 }),
    fila({ evidencia: TOPES_ATIPICO.gs + 1 }),
  ], TABLA);
  assert.equal(validas.length, 1);
  assert.equal(atipicas.length, 1);
  assert.equal(atipicas[0].motivo, "tope");
});

test("medicionesDe: mas de 1000 veces la mediana de su grupo (con 5+ valores) es atipico", () => {
  const normales = [1, 1, 1, 2, 3].map((evidencia) => fila({ criterio: "Incumplimiento de procedimientos", evidencia }));
  const raro = fila({ criterio: "Incumplimiento de procedimientos", evidencia: 5000 });
  const { validas, atipicas } = medicionesDe([...normales, raro], TABLA);
  assert.equal(validas.length, 5);
  assert.deepEqual(atipicas.map((a) => [a.valor, a.motivo]), [[5000, "mediana"]]);
});

test("medicionesDe: en Gs no rige la mediana, solo el tope (casos reales de nov/oct 2026)", () => {
  // Tarea 51 de APOLO CDE: Faltante 9.519 Gs contra una mediana de 1 (los auditores cargan "1"
  // como marca, no como monto). Tarea 159 de COTA: saldo de 500 M contra mediana de 160 mil.
  // Los montos en Gs van de miles a cientos de millones: la mediana no distingue un error.
  const marcas = [1, 1, 1, 1].map((evidencia) => fila({ evidencia }));
  const real = fila({ evidencia: 9519 });
  const { atipicas } = medicionesDe([...marcas, real], TABLA);
  assert.equal(atipicas.length, 0);
  const saldos = [160000, 160000, 160000, 2484836].map((evidencia) => fila({ cod: 108, criterio: "Perdida real", evidencia }));
  const grande = fila({ cod: 108, criterio: "Perdida real", evidencia: 500_000_000 });
  assert.equal(medicionesDe([...saldos, grande], TABLA).atipicas.length, 0);
});

test("medicionesDe: con menos de 5 valores no hay mediana confiable, solo rige el tope", () => {
  const { atipicas } = medicionesDe([1, 1, 5000].map((evidencia) =>
    fila({ criterio: "Incumplimiento de procedimientos", evidencia })), TABLA);
  assert.equal(atipicas.length, 0);
});

test("medicionesDe: la mediana sale de la referencia, no del recorte en pantalla", () => {
  // El mismo valor no puede ser atipico en un mes y normal en el año: la referencia fija el grupo.
  const referencia = [1, 1, 1, 1, 1].map((evidencia) => fila({ criterio: "Incumplimiento de procedimientos", evidencia }));
  const enPantalla = [fila({ criterio: "Incumplimiento de procedimientos", evidencia: 5000 })];
  const { atipicas } = medicionesDe(enPantalla, TABLA, { referencia: [...referencia, ...enPantalla] });
  assert.equal(atipicas.length, 1);
});

test("medicionesDe: la mediana se agrupa por cod+criterio+unidad, no mezcla grupos", () => {
  // 128 en Gs (BOX) y 128 en unidades (GRUPO APOLO): mismos cod y criterio, otra unidad.
  const unidades = [2, 3, 4, 5, 6].map((evidencia) => fila({ cod: 128, empresa: "APOLO IMPORT SA", evidencia }));
  const gs = fila({ cod: 128, evidencia: 1500000 });
  const { atipicas } = medicionesDe([...unidades, gs], TABLA);
  assert.equal(atipicas.length, 0);
});

// --- resumenMagnitud -----------------------------------------------------------------------------

test("resumenMagnitud: suma por categoria y cuenta eventos", () => {
  const { validas } = medicionesDe([
    fila({ evidencia: 1000 }),
    fila({ evidencia: 500 }),
    fila({ criterio: "Sobrante", evidencia: 300 }),
    fila({ criterio: "Incumplimiento de procedimientos", evidencia: 4 }),
    fila({ cod: 80, empresa: "APOLO IMPORT SA", criterio: "Averiados", evidencia: 7 }),
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 12 }),
    fila({ cod: 108, criterio: "Perdida Real", evidencia: 9000 }),
  ], TABLA);
  const r = resumenMagnitud(validas);
  assert.deepEqual(r.gs_faltante, { total: 1500, eventos: 2 });
  assert.deepEqual(r.gs_sobrante, { total: 300, eventos: 1 });
  assert.deepEqual(r.gs_otro, { total: 9000, eventos: 1 });
  assert.deepEqual(r.incumplimiento, { total: 4, eventos: 1 });
  assert.deepEqual(r.mercaderia, { total: 7, eventos: 1 });
  assert.deepEqual(r.vencidos, { total: 12, eventos: 1 });
});

test("resumenMagnitud: sin mediciones da ceros, no undefined", () => {
  assert.deepEqual(resumenMagnitud([]).gs_faltante, { total: 0, eventos: 0 });
});

// --- magnitudPorGrupo ----------------------------------------------------------------------------

test("magnitudPorGrupo: faltante y sobrante por separado, nunca compensados", () => {
  const { validas } = medicionesDe([
    fila({ sucursal: "A", evidencia: 1000 }),
    fila({ sucursal: "A", criterio: "Sobrante", evidencia: 1000 }),
    fila({ sucursal: "B", evidencia: 300 }),
  ], TABLA);
  const filas = magnitudPorGrupo(validas, "sucursal_clave", ["gs_faltante", "gs_sobrante"]);
  assert.deepEqual(filas.map((f) => [f.clave, f.valores.gs_faltante, f.valores.gs_sobrante, f.total]), [
    ["A", 1000, 1000, 2000],
    ["B", 300, 0, 300],
  ]);
});

test("magnitudPorGrupo: ignora categorias no pedidas y grupos que quedan en cero", () => {
  const { validas } = medicionesDe([
    fila({ sucursal: "A", evidencia: 1000 }),
    fila({ sucursal: "B", criterio: "Incumplimiento de procedimientos", evidencia: 3 }),
  ], TABLA);
  const filas = magnitudPorGrupo(validas, "sucursal_clave", ["gs_faltante", "gs_sobrante"]);
  assert.deepEqual(filas.map((f) => f.clave), ["A"]);
});

test("magnitudPorGrupo: por cod lleva el nombre de la tarea", () => {
  const { validas } = medicionesDe([fila({ evidencia: 1000 })], TABLA);
  const [f] = magnitudPorGrupo(validas, "cod", ["gs_faltante"]);
  assert.equal(f.clave, 50);
  assert.equal(f.nombre, "Tarea 50");
});

test("magnitudPorGrupo: por criterio usa la clave normalizada y una etiqueta legible", () => {
  const { validas } = medicionesDe([
    fila({ criterio: "Incumplimiento de procedimiento", evidencia: 1 }),
    fila({ criterio: "Incumplimiento de procedimientos", evidencia: 2 }),
  ], TABLA);
  const filas = magnitudPorGrupo(validas, "criterio_clave", ["incumplimiento"]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].total, 3);
});

// --- serieMensual --------------------------------------------------------------------------------

test("serieMensual: 12 meses por due_date, con fallback a start_date", () => {
  const { validas } = medicionesDe([
    fila({ evidencia: 1000, due_date: "2026-03-31T23:59:59+00:00" }),
    fila({ criterio: "Sobrante", evidencia: 200, due_date: "2026-03-15T23:59:59+00:00" }),
    // S/necesidad: sin due_date
    { ...fila({ evidencia: 50 }), due_date: null, start_date: "2026-07-02T00:00:00+00:00" },
  ], TABLA);
  const serie = serieMensual(validas, ["gs_faltante", "gs_sobrante"]);
  assert.equal(serie.length, 12);
  assert.deepEqual(serie[2], { mes: 3, valores: { gs_faltante: 1000, gs_sobrante: 200 }, total: 1200 });
  assert.equal(serie[6].valores.gs_faltante, 50);
  assert.equal(serie[0].total, 0);
});

// --- promedioPorEjecucion ------------------------------------------------------------------------

test("promedioPorEjecucion: el denominador son las ejecuciones con ese criterio en el checklist", () => {
  const conCriterio = (sucursal) => ({
    empresa: "NEOMARKET SA", sucursal, sucursal_clave: sucursal, cod: 50, status_type: "closed",
    date_closed: "2026-11-30T00:00:00Z", due_date: "2026-11-30T23:59:59+00:00",
    criterios: [{ criterio: "Incumplimiento de procedimientos", resuelto: false, evidencia: 0 }],
  });
  const sinCriterio = (sucursal) => ({ ...conCriterio(sucursal), cod: 56, criterios: [{ criterio: "Sin anomalías" }] });
  const ejecutadas = [conCriterio("A"), conCriterio("A"), conCriterio("A"), conCriterio("A"),
    sinCriterio("A"), sinCriterio("A"), conCriterio("B")];
  const { validas } = medicionesDe([
    fila({ sucursal: "A", criterio: "Incumplimiento de procedimientos", evidencia: 6 }),
    fila({ sucursal: "B", criterio: "Incumplimiento de procedimientos", evidencia: 1 }),
  ], TABLA);
  const filas = promedioPorEjecucion(validas, ejecutadas, "sucursal_clave", "incumplimiento", TABLA);
  // A: 6 incumplimientos en 4 ejecuciones que miden incumplimiento (las 2 de la tarea 56 no cuentan).
  assert.deepEqual(filas.map((f) => [f.clave, f.total, f.ejecuciones, f.promedio]), [
    ["A", 6, 4, 1.5],
    ["B", 1, 1, 1],
  ]);
});

test("promedioPorEjecucion: un grupo sin ejecuciones da promedio null, no Infinity", () => {
  const { validas } = medicionesDe([fila({ sucursal: "A", criterio: "Incumplimiento de procedimientos", evidencia: 2 })], TABLA);
  const [f] = promedioPorEjecucion(validas, [], "sucursal_clave", "incumplimiento", TABLA);
  assert.equal(f.promedio, null);
});

// --- eventosTop ----------------------------------------------------------------------------------

test("eventosTop: los mas grandes primero, acotado al limite y a las categorias pedidas", () => {
  const { validas } = medicionesDe([
    fila({ evidencia: 100 }),
    fila({ evidencia: 900 }),
    fila({ criterio: "Sobrante", evidencia: 500 }),
    fila({ criterio: "Incumplimiento de procedimientos", evidencia: 3 }),
  ], TABLA);
  const top = eventosTop(validas, ["gs_faltante", "gs_sobrante"], 2);
  assert.deepEqual(top.map((e) => e.valor), [900, 500]);
});

// --- porCriterio (tabla "Otras mediciones") ----------------------------------------------------

test("porCriterio: una fila por tarea+criterio+unidad, con total, eventos y sucursales distintas", () => {
  const { validas } = medicionesDe([
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 5, sucursal: "A" }),
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 7, sucursal: "B" }),
    fila({ cod: 58, criterio: "Limpieza/ Orden/ Exhibición SALA", evidencia: 2, sucursal: "A" }),
    fila({ cod: 100, criterio: "Incumplimiento de procedimientos", evidencia: 36.5, sucursal: "A" }),
    fila({ evidencia: 1000 }),
  ], TABLA);
  const filas = porCriterio(validas, ["vencidos", "otro"]);
  assert.deepEqual(filas.map((f) => [f.cod, f.criterio_clave, f.unidad, f.total, f.eventos, f.sucursales]), [
    [58, "limpieza/ orden/ exhibicion sala", "cantidad", 2, 1, 1],
    [58, "vencidos/prox. a vencer", "unidades", 12, 2, 2],
    [100, "incumplimiento de procedimientos", "kg", 36.5, 1, 1],
  ]);
});

test("porCriterio: con `mayores` trae los registros mas grandes de cada fila, de mayor a menor", () => {
  const { validas } = medicionesDe([
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 5, sucursal: "A" }),
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 9, sucursal: "B" }),
    fila({ cod: 58, criterio: "Vencidos/Prox. A vencer", evidencia: 7, sucursal: "C" }),
  ], TABLA);
  const [f] = porCriterio(validas, ["vencidos"], { mayores: 2 });
  assert.deepEqual(f.mayores.map((m) => [m.valor, m.sucursal]), [[9, "B"], [7, "C"]]);
  assert.equal(f.total, 21);
  assert.equal(porCriterio(validas, ["vencidos"])[0].mayores, undefined);
});

test("origenGs: inventarios y conteos se separan de arqueos y cajas", () => {
  // Nombres reales del Excel. Los inventarios suman ~37 veces más Gs que los arqueos (medido el
  // 2026-12-07): en una misma escala, las barras de los arqueos no se veían.
  for (const nombre of ["Inventario de insumos en sucursales", "Conteo Independiente", "Conteos de Seguridad",
    "Inventario de Uniformes", "Inventario General - Informe Resultado Final", "Inventario insumos Informática"]) {
    assert.equal(origenGs({ nombre }), "inventario", nombre);
  }
  for (const nombre of ["Arqueos de Tesorería", "Arqueo en riñoneras de supervisores", "Control de procesos de Cierre de Caja",
    "Verificación de cierres de cajeros", "Acompañamiento de rendicion de valores", "Arqueos Caja Televentas/ ECOMMERCE"]) {
    assert.equal(origenGs({ nombre }), "arqueo", nombre);
  }
  // Ni arqueo ni inventario: no se suma a ninguna de las dos secciones.
  assert.equal(origenGs({ nombre: "Aparceros" }), null);
  assert.equal(origenGs({ nombre: null }), null);
});
