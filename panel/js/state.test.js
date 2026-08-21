import { test } from "node:test";
import assert from "node:assert/strict";
import { crearEstadoInicial, serializarEstado, deserializarEstado, VENTANAS, TABS } from "./state.js";

const NOW = new Date("2026-08-20T00:00:00Z");

test("crearEstadoInicial: la fecha ancla es hoy y la ventana por defecto es mes", () => {
  const s = crearEstadoInicial(NOW);
  assert.equal(s.fecha, "2026-08-20");
  assert.equal(s.ventana, "mes");
  assert.equal(s.tab, "ejecutivo");
  assert.equal(s.empresa, "todas");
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
    empresa: "NEOMARKET SA", sucursal: "BOX AHO AHO", ventana: "quincena",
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
  assert.deepEqual(TABS, ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico"]);
});
