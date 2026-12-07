import { test } from "node:test";
import assert from "node:assert/strict";
import { magnitudHTML } from "./vistaMagnitud.js";

const TABLA = {
  grupos: { "NEOMARKET SA": "BOX" },
  unidades: {
    "BOX|50|faltante": "gs",
    "BOX|50|sobrante": "gs",
    "BOX|50|incumplimiento de procedimientos": "cantidad",
    "BOX|159|con saldo": "gs",
    "BOX|58|limpieza/ orden/ exhibicion sala": "cantidad",
    "BOX|58|vencidos/prox. a vencer": "unidades",
  },
};
const OPCIONES = { ventana: "mes", anio: 2026, mes: 11, fecha: "2026-11-15", filtros: [], tabla: TABLA };

let n = 0;
function inst({ sucursal = "BOX LUQUE", cod = 50, criterios, ...over } = {}) {
  n += 1;
  return {
    empresa: "NEOMARKET SA", sucursal, sector_lista: "CAJA", cod, nombre: `Arqueo ${cod}`, periodo: `P${n}`,
    area: "Finanzas", frecuencia: "Diario", responsable: "Ana", comentario: "",
    start_date: "2026-11-10T00:00:00+00:00", due_date: "2026-11-10T23:59:59+00:00",
    status_type: "closed", status: "ejecutado", date_closed: "2026-11-10T20:00:00+00:00",
    resultado: "CON ANOMALÍAS", criterios, ...over,
  };
}
const tilde = (criterio, evidencia) => ({ criterio, resuelto: true, evidencia });

test("magnitudHTML: sin tabla de unidades no suma nada y lo explica", () => {
  const html = magnitudHTML([inst({ criterios: [tilde("Faltante", 1000)] })], { ...OPCIONES, tabla: null });
  assert.match(html, /todavía no lo trae/);
  assert.doesNotMatch(html, /Gs faltantes/);
});

test("magnitudHTML: tiles de faltante y sobrante por separado, con el monto exacto", () => {
  const html = magnitudHTML([
    inst({ criterios: [tilde("Faltante", 1500000)] }),
    inst({ criterios: [tilde("Sobrante", 250000)] }),
  ], OPCIONES);
  assert.match(html, /<span class="tile-valor">1\.500\.000<\/span>/);
  assert.match(html, /<span class="tile-valor">250\.000<\/span>/);
});

test("magnitudHTML: los saldos de conciliacion (otros Gs) no suman a faltantes; van a la tabla por criterio", () => {
  const html = magnitudHTML([
    inst({ criterios: [tilde("Faltante", 1000)] }),
    inst({ cod: 159, criterios: [tilde("Con saldo", 500000000)] }),
  ], OPCIONES);
  assert.match(html, /<span class="tile-valor">1\.000<\/span>/);
  assert.doesNotMatch(html, /tile-valor">500\.001\.000/);
  assert.match(html, /<td>Con saldo<\/td>\s*<td>Gs<\/td>\s*<td class="num">500\.000\.000<\/td>/);
});

test("magnitudHTML: un valor imposible queda fuera, se avisa y se lista", () => {
  const html = magnitudHTML([
    inst({ criterios: [tilde("Faltante", 1000)] }),
    inst({ criterios: [tilde("Sobrante", 462149103147)] }),
  ], OPCIONES);
  assert.match(html, /1 valor imposible para su unidad\s+queda afuera/);
  assert.match(html, /Valores excluidos de los totales \(1\)/);
  assert.match(html, /462\.149\.103\.147/);
  // El sobrante imposible no llega al tile.
  assert.match(html, /<span class="tile-valor">0<\/span>\s*<span class="tile-etiqueta"><span class="apiladas-muestra serie-1"/);
});

test("magnitudHTML: los chips filtran tiles y tablas; el grafico del propio campo los ignora", () => {
  const html = magnitudHTML([
    inst({ sucursal: "A", criterios: [tilde("Faltante", 1000)] }),
    inst({ sucursal: "B", criterios: [tilde("Faltante", 7000)] }),
  ], { ...OPCIONES, filtros: [{ campo: "sucursal_clave", valor: "A" }] });
  // Tile: solo A.
  assert.match(html, /<span class="tile-valor">1\.000<\/span>/);
  // El grafico por sucursal sigue mostrando B (para poder cambiar de sucursal) y marca A activa.
  assert.match(html, /data-filtro-campo="sucursal_clave" data-filtro-valor="B"/);
  assert.match(html, /divergente-fila--activa[^>]*data-filtro-valor="A"/);
});

test("magnitudHTML: incumplimientos por sucursal suman casos; el promedio por ejecucion va en el tooltip", () => {
  const incumple = (sucursal, ev) => inst({ sucursal, criterios: [tilde("Incumplimiento de procedimientos", ev)] });
  const limpia = (sucursal) => inst({ sucursal, resultado: "SIN ANOMALÍAS",
    criterios: [{ criterio: "Incumplimiento de procedimientos", resuelto: false, evidencia: 0 }] });
  // A: 6 casos en 4 ejecuciones (1,5 c/u). B: 2 casos en 1 ejecucion (2 c/u) -- por promedio B iria
  // primero; por suma va A.
  const html = magnitudHTML([incumple("A", 6), limpia("A"), limpia("A"), limpia("A"), incumple("B", 2)], OPCIONES);
  assert.match(html, /<span class="barra-valor">6<\/span>/);
  assert.match(html, /6 incumplimientos en 4 ejecuciones de tareas que miden incumplimiento \(1,5 por ejecución\)/);
  const seccion = html.slice(html.indexOf("Incumplimientos por sucursal"));
  assert.ok(seccion.indexOf('data-filtro-valor="A"') < seccion.indexOf('data-filtro-valor="B"'));
  assert.doesNotMatch(html, /data-anomalias-ranking/);
});

test("magnitudHTML: el grafico mensual es del año aunque la ventana sea un mes", () => {
  const html = magnitudHTML([
    inst({ criterios: [tilde("Faltante", 1000)] }),
    inst({ due_date: "2026-03-31T23:59:59+00:00", start_date: "2026-03-01T00:00:00+00:00", criterios: [tilde("Faltante", 9000)] }),
  ], OPCIONES);
  assert.match(html, /Faltante · Marzo: 9\.000 Gs/);
  // La leyenda del mensual suma el año (10 mil), no la ventana.
  assert.match(html, /Faltante <strong>10 mil<\/strong>/);
});

test("magnitudHTML: la leyenda del mensual no lleva el handler de Evolucion", () => {
  const html = magnitudHTML([inst({ criterios: [tilde("Faltante", 1000)] })], OPCIONES);
  assert.doesNotMatch(html, /data-evolucion-serie/);
});

test("magnitudHTML: escapa el texto libre (sucursal, comentario)", () => {
  const html = magnitudHTML([inst({ sucursal: "BOX <X>", comentario: "a & b", criterios: [tilde("Faltante", 1000)] })], OPCIONES);
  assert.doesNotMatch(html, /BOX <X>/);
  assert.match(html, /BOX &lt;X&gt;/);
  assert.match(html, /a &amp; b/);
});

test("magnitudHTML: sin anomalias muestra estados vacios, no graficos rotos", () => {
  const html = magnitudHTML([inst({ resultado: "SIN ANOMALÍAS", criterios: [] })], OPCIONES);
  assert.match(html, /No hay montos en Gs de arqueos para esta selección/);
  assert.match(html, /No hay montos en Gs de inventarios para esta selección/);
  assert.match(html, /No hay incumplimientos para esta selección/);
});

test("magnitudHTML: lista los mayores incumplimientos con su tarea y sucursal", () => {
  const html = magnitudHTML([
    inst({ sucursal: "A", criterios: [tilde("Incumplimiento de procedimientos", 2)] }),
    inst({ sucursal: "B", periodo: "Noviembre", criterios: [tilde("Incumplimiento de procedimientos", 9)] }),
  ], OPCIONES);
  const seccion = html.slice(html.indexOf("Mayores incumplimientos de procedimiento"));
  assert.match(seccion, /<th scope="col" class="num">Casos<\/th>/);
  assert.match(seccion, /<strong>9<\/strong><\/td><td>Tarea 50: Arqueo 50<\/td>\s*<td>B<\/td>\s*<td>Noviembre<\/td>/);
  assert.ok(seccion.indexOf("<strong>9</strong>") < seccion.indexOf("<strong>2</strong>"));
});

test("magnitudHTML: un desplegable por criterio de las otras mediciones, con sus mayores registros en su unidad", () => {
  const html = magnitudHTML([
    inst({ cod: 58, sucursal: "A", criterios: [tilde("Vencidos/Prox. A vencer", 4)] }),
    inst({ cod: 58, sucursal: "B", criterios: [tilde("Vencidos/Prox. A vencer", 11)] }),
    inst({ cod: 159, criterios: [tilde("Con saldo", 500000000)] }),
  ], OPCIONES);
  const seccion = html.slice(html.indexOf("Mayores registros de las otras mediciones"));
  assert.equal((seccion.match(/<details class="magnitud-excluidos">/g) ?? []).length, 2);
  assert.match(seccion, /Vencidos\/Prox\. A vencer ·\s+15 unidades en 2 registros<\/summary>/);
  assert.match(seccion, /<th scope="col" class="num">Unidades<\/th>/);
  assert.match(seccion, /<th scope="col" class="num">Gs<\/th>/);
  assert.ok(seccion.indexOf("<strong>11</strong>") < seccion.indexOf("<strong>4</strong>"));
  // La tarea ya esta en el titulo del desplegable: la tabla no la repite.
  assert.doesNotMatch(seccion, /<th scope="col">Tarea<\/th>/);
});

test("magnitudHTML: inventarios y arqueos van en secciones y tiles separados, cada uno con su escala", () => {
  const html = magnitudHTML([
    inst({ cod: 50, nombre: "Arqueos de Tesorería", criterios: [tilde("Faltante", 5000)] }),
    inst({ cod: 116, nombre: "Inventario de insumos en sucursales", criterios: [tilde("Faltante", 50000000)] }),
  ], { ...OPCIONES, tabla: { ...TABLA, unidades: { ...TABLA.unidades, "BOX|116|faltante": "gs", "BOX|116|sobrante": "gs" } } });
  assert.match(html, /<span class="tile-valor">5\.000<\/span>\s*<span class="tile-etiqueta">[^]*?Gs faltantes en arqueos/);
  assert.match(html, /<span class="tile-valor">50\.000\.000<\/span>\s*<span class="tile-etiqueta">[^]*?Gs faltantes en inventarios/);
  const arqueos = html.slice(html.indexOf(">Arqueos y valores</h3>"), html.indexOf(">Inventarios y conteos</h3>"));
  const inventarios = html.slice(html.indexOf(">Inventarios y conteos</h3>"), html.indexOf("Incumplimientos por sucursal"));
  // Cada barra se escala contra el máximo de su propia sección: el arqueo llena su barra.
  assert.match(arqueos, /Tarea 50/);
  assert.doesNotMatch(arqueos, /Tarea 116/);
  assert.match(inventarios, /Tarea 116/);
  assert.doesNotMatch(inventarios, /Tarea 50:/);
  assert.match(arqueos, /Mayores diferencias en arqueos/);
  assert.match(inventarios, /Mayores diferencias en inventarios/);
  // Ids únicos entre las dos secciones.
  const ids = [...html.matchAll(/ id="([^"]+)"/g)].map((m) => m[1]);
  assert.equal(new Set(ids).size, ids.length);
});

test("magnitudHTML: los Gs de una tarea que no es arqueo ni inventario (Aparceros) no entran en ninguna de las dos secciones", () => {
  const html = magnitudHTML([
    inst({ cod: 50, criterios: [tilde("Faltante", 5000)] }),
    inst({ cod: 82, nombre: "Aparceros", criterios: [tilde("Faltante", 900000)] }),
  ], { ...OPCIONES, tabla: { ...TABLA, unidades: { ...TABLA.unidades, "BOX|82|faltante": "gs" } } });
  // Ni en los tiles de arqueos ni en los de inventarios.
  assert.match(html, /<span class="tile-valor">5\.000<\/span>\s*<span class="tile-etiqueta">[^<]*<span[^>]*><\/span>Gs faltantes en arqueos/);
  assert.match(html, /<span class="tile-valor">0<\/span>\s*<span class="tile-etiqueta">[^<]*<span[^>]*><\/span>Gs faltantes en inventarios/);
  const secciones = html.slice(html.indexOf(">Arqueos y valores</h3>"), html.indexOf("Incumplimientos por sucursal"));
  assert.doesNotMatch(secciones, /Aparceros/);
  // Va a "Otras mediciones", con su unidad.
  const otras = html.slice(html.indexOf("<h3>Otras mediciones, por criterio</h3>"));
  assert.match(otras, /<td>Tarea 82: Aparceros<\/td>\s*<td>Faltante<\/td>\s*<td>Gs<\/td>\s*<td class="num">900\.000<\/td>/);
});
