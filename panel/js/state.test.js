import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { crearEstadoInicial, serializarEstado, deserializarEstado, VENTANAS, TABS, AGRUPACIONES } from "./state.js";

const NOW = new Date("2026-08-20T00:00:00Z");

test("crearEstadoInicial: la fecha ancla es hoy y la ventana por defecto es mes", () => {
  const s = crearEstadoInicial(NOW);
  assert.equal(s.fecha, "2026-08-20");
  assert.equal(s.ventana, "mes");
  assert.equal(s.tab, "ejecutivo");
  assert.equal(s.empresa, "todas");
});

test("AGRUPACIONES incluye tipo, la dimension que estaba en el snapshot sin usar", () => {
  assert.deepEqual(AGRUPACIONES, ["area", "frecuencia", "sucursal", "responsable", "tipo"]);
});

test("deserializarEstado: g=tipo es una agrupacion valida", () => {
  assert.equal(deserializarEstado("g=tipo").agruparPor, "tipo");
});

test("serializarEstado: omite los campos que estan en su valor por defecto", () => {
  assert.equal(serializarEstado(crearEstadoInicial(NOW), crearEstadoInicial(NOW)), "");
});

test("serializarEstado: incluye solo lo que difiere del default", () => {
  const s = { ...crearEstadoInicial(NOW), empresa: "NEOMARKET SA", ventana: "semana" };
  const hash = serializarEstado(s, crearEstadoInicial(NOW));
  assert.match(hash, /empresa=NEOMARKET\+SA/);
  assert.match(hash, /v=semana/);
  assert.doesNotMatch(hash, /tab=/, "tab esta en su default, no deberia serializarse");
});

test("round-trip: deserializar(serializar(estado)) devuelve el mismo estado de vista", () => {
  const s = {
    ...crearEstadoInicial(NOW),
    empresa: "NEOMARKET SA", sucursales: ["BOX AHO AHO", "CDE"], ventana: "quincena",
    fecha: "2026-08-05", tab: "anomalias", agruparPor: "responsable",
    evolucionModo: "sector", evolucionSucursal: "CD LUQUE", evolucionSector: "SALA VENTA",
    ejecutivoModo: "sucursal", ejecutivoEmpresa: "NEOMARKET SA",
    filtro: { tab: "desglose", campo: "sucursal", valor: "CDE" },
    anomaliasFiltros: [{ campo: "criterio", valor: "Faltante: grave, urgente" }],
    desgloseBusqueda: "arqueo", anomaliasBusqueda: "", historicoBusqueda: "", evolucionBusqueda: "sala",
    desgloseOrden: { campo: "porcentaje", dir: "desc" }, anomaliasOrden: null, historicoOrden: { campo: "cod", dir: "asc" },
  };
  assert.deepEqual(deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW)), s);
});

test("round-trip: un valor de filtro con ':' y ',' sobrevive", () => {
  const s = { ...crearEstadoInicial(NOW), anomaliasFiltros: [{ campo: "criterio", valor: "Stock: faltante, sobrante" }] };
  const vuelta = deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(vuelta.anomaliasFiltros, [{ campo: "criterio", valor: "Stock: faltante, sobrante" }]);
});

test("round-trip: varios filtros de anomalias sobreviven en orden", () => {
  const s = {
    ...crearEstadoInicial(NOW),
    anomaliasFiltros: [
      { campo: "sucursal", valor: "CDE" },
      { campo: "criterio", valor: "Faltante de stock" },
    ],
  };
  const vuelta = deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(vuelta.anomaliasFiltros, s.anomaliasFiltros);
});

test("deserializarEstado: un hash vacio o ausente devuelve los defaults", () => {
  assert.deepEqual(deserializarEstado("", crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(deserializarEstado(undefined, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
});

test("deserializarEstado: tolera el '#' inicial", () => {
  assert.equal(deserializarEstado("#v=anio", crearEstadoInicial(NOW)).ventana, "anio");
});

test("deserializarEstado: un valor de enum invalido cae al default sin lanzar", () => {
  const s = deserializarEstado("v=trimestreX&tab=inexistente&em=nada&g=raro&jm=nivelInexistente", crearEstadoInicial(NOW));
  assert.equal(s.ventana, "mes");
  assert.equal(s.tab, "ejecutivo");
  assert.equal(s.evolucionModo, "empresa");
  assert.equal(s.ejecutivoModo, "empresa");
  assert.equal(s.agruparPor, "area");
});

test("deserializarEstado: una fecha mal formada cae al default", () => {
  assert.equal(deserializarEstado("d=20-08-2026", crearEstadoInicial(NOW)).fecha, "2026-08-20");
});

test("deserializarEstado: un orden sin direccion valida queda en null", () => {
  assert.equal(deserializarEstado("o_d=porcentaje:arriba", crearEstadoInicial(NOW)).desgloseOrden, null);
});

test("deserializarEstado: un filtro incompleto queda en null en vez de un objeto a medias", () => {
  assert.equal(deserializarEstado("f_tab=desglose&f_campo=sucursal", crearEstadoInicial(NOW)).filtro, null);
});

test("deserializarEstado: ignora parametros desconocidos sin romper", () => {
  const s = deserializarEstado("v=anio&parametro_viejo=algo&otro=1", crearEstadoInicial(NOW));
  assert.equal(s.ventana, "anio");
  assert.equal(s.empresa, "todas");
});

test("VENTANAS y TABS exponen los valores que la UI ofrece", () => {
  assert.deepEqual(VENTANAS, ["dia", "semana", "quincena", "mes", "trimestre", "anio"]);
  assert.deepEqual(TABS, ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico", "calidad"]);
});

test("crearEstadoInicial: sucursales arranca como lista vacia (= todas las sucursales)", () => {
  assert.deepEqual(crearEstadoInicial(NOW).sucursales, []);
});

test("serializarEstado: repite la clave 'sucursal' una vez por sucursal elegida", () => {
  const s = { ...crearEstadoInicial(NOW), sucursales: ["CDE", "VE"] };
  const hash = serializarEstado(s, crearEstadoInicial(NOW));
  assert.deepEqual(new URLSearchParams(hash).getAll("sucursal"), ["CDE", "VE"]);
});

test("serializarEstado: sin sucursales elegidas no emite la clave", () => {
  const hash = serializarEstado({ ...crearEstadoInicial(NOW), empresa: "NEOMARKET SA" }, crearEstadoInicial(NOW));
  assert.doesNotMatch(hash, /sucursal=/);
});

test("round-trip: varias sucursales sobreviven, incluida una con coma en el nombre", () => {
  const s = { ...crearEstadoInicial(NOW), sucursales: ["CDE", "BOX MINGA, GUAZU", "VE"] };
  const vuelta = deserializarEstado(serializarEstado(s, crearEstadoInicial(NOW)), crearEstadoInicial(NOW));
  assert.deepEqual(vuelta.sucursales, s.sucursales);
});

test("deserializarEstado: un link viejo con una sola 'sucursal' se lee como lista de uno", () => {
  // Retrocompatibilidad: los links ya compartidos traen "sucursal=CDE" en singular.
  assert.deepEqual(deserializarEstado("empresa=NEOMARKET+SA&sucursal=CDE", crearEstadoInicial(NOW)).sucursales, ["CDE"]);
});

test("deserializarEstado: deduplica una sucursal repetida en el hash", () => {
  assert.deepEqual(deserializarEstado("sucursal=CDE&sucursal=CDE&sucursal=VE", crearEstadoInicial(NOW)).sucursales, ["CDE", "VE"]);
});

test("deserializarEstado: descarta valores vacios de 'sucursal'", () => {
  assert.deepEqual(deserializarEstado("sucursal=&sucursal=CDE", crearEstadoInicial(NOW)).sucursales, ["CDE"]);
});

test("serializarEstado: anomaliasModo viaja en el hash solo si no es el default", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  assert.doesNotMatch(serializarEstado(base), /am=/);
  assert.match(serializarEstado({ ...base, anomaliasModo: "detalle" }), /am=detalle/);
});

test("deserializarEstado: anomaliasModo invalido cae al default agrupadas", () => {
  assert.equal(deserializarEstado("am=cualquiera").anomaliasModo, "agrupadas");
  assert.equal(deserializarEstado("am=detalle").anomaliasModo, "detalle");
});

test("TABS, el <nav> del HTML y la paleta declaran las MISMAS pestañas", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const delNav = [...html.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(delNav, TABS, "el <nav> de index.html quedo desincronizado de TABS");

  const atajos = readFileSync(new URL("./atajos.js", import.meta.url), "utf8");
  const dePaleta = [...atajos.matchAll(/\{ valor: "([a-z]+)", etiqueta:/g)].map((m) => m[1]);
  assert.deepEqual(dePaleta, TABS, "PESTANAS de atajos.js quedo desincronizado de TABS");
});

test("cada pestaña tiene su <section id=tab-...> en el HTML", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const tab of TABS) assert.match(html, new RegExp(`id="tab-${tab}"`));
});

test("crearEstadoInicial incluye el estado de la pestaña Calidad", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  assert.equal(base.calidadBusqueda, "");
  assert.equal(base.calidadOrden, null);
  assert.equal(base.calidadFiltroProblema, null);
});

test("el estado de Calidad hace round-trip por el hash", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  const estado = { ...base, tab: "calidad", calidadBusqueda: "cde",
    calidadFiltroProblema: "sin_resultado", calidadOrden: { campo: "cod", dir: "asc" } };
  const vuelta = deserializarEstado(serializarEstado(estado, base), base);
  assert.equal(vuelta.tab, "calidad");
  assert.equal(vuelta.calidadBusqueda, "cde");
  assert.equal(vuelta.calidadFiltroProblema, "sin_resultado");
  assert.deepEqual(vuelta.calidadOrden, { campo: "cod", dir: "asc" });
});

// El % es la medida util por default: el conteo crudo premia a la sucursal que menos ejecuta, y
// esa comparacion injusta es la que motivo todo el cambio.
test("crearEstadoInicial arranca los rankings de Anomalias por porcentaje", () => {
  assert.equal(crearEstadoInicial(new Date("2026-09-11T00:00:00Z")).anomaliasRankingModo, "tasa");
});

test("el modo de ranking de Anomalias hace round-trip por el hash", () => {
  const base = crearEstadoInicial(new Date("2026-09-11T00:00:00Z"));
  const estado = { ...base, tab: "anomalias", anomaliasRankingModo: "cantidad" };
  assert.equal(deserializarEstado(serializarEstado(estado, base), base).anomaliasRankingModo, "cantidad");
});

test("un modo de ranking desconocido en el hash cae al default, no rompe la vista", () => {
  const base = crearEstadoInicial(new Date("2026-09-11T00:00:00Z"));
  assert.equal(deserializarEstado("ar=inventado", base).anomaliasRankingModo, "tasa");
});
