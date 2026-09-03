import { test } from "node:test";
import assert from "node:assert/strict";
import { construirIndicePaleta, buscarEnPaleta, normalizar } from "./atajos.js";

const INSTANCIAS = [
  { empresa: "NEOMARKET SA", sucursal: "BOX AHO AHO", cod: 55, nombre: "Arqueo de caja" },
  { empresa: "NEOMARKET SA", sucursal: "CD LUQUE", cod: 130, nombre: "Control de vencimientos" },
  { empresa: "APOLO IMPORT SA", sucursal: "MATRIZ", cod: 55, nombre: "Arqueo de caja" },
];

test("normalizar: baja a minusculas y quita tildes", () => {
  assert.equal(normalizar("Anomalías"), "anomalias");
  assert.equal(normalizar("EVOLUCIÓN"), "evolucion");
  assert.equal(normalizar(null), "");
});

test("construirIndicePaleta: incluye las siete pestañas en orden", () => {
  const indice = construirIndicePaleta([]);
  const pestanas = indice.filter((i) => i.tipo === "pestana").map((i) => i.valor);
  assert.deepEqual(pestanas, ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico", "calidad"]);
});

test("construirIndicePaleta: empresas y sucursales sin duplicados", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.equal(indice.filter((i) => i.tipo === "empresa").length, 2);
  assert.equal(indice.filter((i) => i.tipo === "sucursal").length, 3);
});

test("construirIndicePaleta: una sucursal repetida entre empresas aparece una vez por empresa", () => {
  const instancias = [
    { empresa: "A", sucursal: "MATRIZ", cod: 1, nombre: "T" },
    { empresa: "B", sucursal: "MATRIZ", cod: 1, nombre: "T" },
  ];
  const sucursales = construirIndicePaleta(instancias).filter((i) => i.tipo === "sucursal");
  assert.equal(sucursales.length, 2, "MATRIZ la comparten muchas empresas: hay que poder elegir cual");
  assert.ok(sucursales.every((s) => s.etiqueta.includes("MATRIZ")));
  assert.ok(sucursales.some((s) => s.extra === "A") && sucursales.some((s) => s.extra === "B"));
});

test("construirIndicePaleta: una tarea por codigo, no una por instancia", () => {
  const tareas = construirIndicePaleta(INSTANCIAS).filter((i) => i.tipo === "tarea");
  assert.equal(tareas.length, 2);
  assert.ok(tareas.some((t) => t.etiqueta === "Tarea 55: Arqueo de caja"));
});

test("buscarEnPaleta: consulta vacia devuelve los primeros del indice, no nada", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.ok(buscarEnPaleta(indice, "", 5).length > 0);
});

test("buscarEnPaleta: matchea sin tildes y sin importar mayusculas", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  const r = buscarEnPaleta(indice, "anomalias", 10);
  assert.equal(r[0].tipo, "pestana");
  assert.equal(r[0].valor, "anomalias");
});

test("buscarEnPaleta: un match por prefijo va antes que uno por substring", () => {
  const indice = [
    { tipo: "empresa", etiqueta: "SANTA MONICA SA", valor: "SANTA MONICA SA" },
    { tipo: "empresa", etiqueta: "MONTA SA", valor: "MONTA SA" },
  ];
  const r = buscarEnPaleta(indice, "mon", 10);
  assert.equal(r[0].valor, "MONTA SA", "prefijo antes que substring");
});

test("buscarEnPaleta: busca una tarea por su codigo numerico", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  const r = buscarEnPaleta(indice, "130", 10);
  assert.equal(r[0].tipo, "tarea");
  assert.equal(r[0].valor, 130);
});

test("buscarEnPaleta: sin coincidencias devuelve una lista vacia", () => {
  assert.deepEqual(buscarEnPaleta(construirIndicePaleta(INSTANCIAS), "zzzzz", 10), []);
});

test("buscarEnPaleta: respeta el limite", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  assert.ok(buscarEnPaleta(indice, "a", 2).length <= 2);
});

test("buscarEnPaleta: encuentra una sucursal por su nombre parcial", () => {
  const indice = construirIndicePaleta(INSTANCIAS);
  const r = buscarEnPaleta(indice, "luque", 10);
  assert.equal(r[0].tipo, "sucursal");
  assert.equal(r[0].valor, "CD LUQUE");
  assert.equal(r[0].extra, "NEOMARKET SA");
});

test("construirIndicePaleta: las vistas guardadas entran como items propios", () => {
  const indice = construirIndicePaleta([], [{ nombre: "Revisión semanal", hash: "tab=desglose" }]);
  const vista = indice.find((i) => i.tipo === "vista");
  assert.equal(vista.etiqueta, "Revisión semanal");
  assert.equal(vista.valor, "tab=desglose");
});

test("construirIndicePaleta: incluye la accion de guardar la vista actual", () => {
  const indice = construirIndicePaleta([], []);
  assert.ok(indice.some((i) => i.tipo === "accion" && i.valor === "guardar-vista"));
});

test("construirIndicePaleta: sin vistas sigue funcionando igual que antes (segundo arg opcional)", () => {
  const indice = construirIndicePaleta([]);
  assert.equal(indice.filter((i) => i.tipo === "vista").length, 0);
  assert.ok(indice.some((i) => i.tipo === "pestana"));
});

test("buscarEnPaleta: encuentra una vista guardada por su nombre", () => {
  const indice = construirIndicePaleta([], [{ nombre: "Revisión semanal", hash: "x=1" }]);
  const r = buscarEnPaleta(indice, "revision");
  assert.equal(r[0].tipo, "vista");
});
