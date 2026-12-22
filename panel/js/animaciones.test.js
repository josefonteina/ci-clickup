import { test } from "node:test";
import assert from "node:assert/strict";
import { claveDeElemento, claveDeOrigen, DURACION_MS } from "./animaciones.js";

test("claveDeElemento: identifica por dato y no por posición", () => {
  const fila = { datos: { filtroCampo: "sucursal_clave", filtroValor: "VE" } };
  assert.equal(claveDeElemento({ ...fila, indice: 0 }), claveDeElemento({ ...fila, indice: 7 }));
  assert.equal(claveDeElemento({ drill: "NEOMARKET SA" }), "e:NEOMARKET SA");
  assert.equal(claveDeElemento({ datos: { clave: "mes:2026-12-01" } }), "p:mes:2026-12-01");
  assert.equal(claveDeElemento({}), null);
});

test("claveDeOrigen: una sucursal nace de la barra de su empresa, aunque se llame igual que otra", () => {
  assert.equal(claveDeOrigen("f:sucursal_clave:MATRIZ · APOLO IMPORT SA"), "e:APOLO IMPORT SA");
  assert.equal(claveDeOrigen("f:area:COMPRAS"), null);
  assert.equal(claveDeOrigen("e:APOLO IMPORT SA"), null);
});

test("las transiciones duran menos de medio segundo", () => {
  assert.ok(DURACION_MS < 500);
});
