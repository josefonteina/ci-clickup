import { test } from "node:test";
import assert from "node:assert/strict";
import { resolverTema, siguientePreferencia, leerPreferencia, guardarPreferencia, aplicarTema, PREFERENCIAS } from "./tema.js";

function almacenamientoFalso(inicial = {}) {
  const datos = { ...inicial };
  return {
    getItem: (k) => (k in datos ? datos[k] : null),
    setItem: (k, v) => { datos[k] = String(v); },
    datos,
  };
}

function raizFalsa() {
  const atributos = {};
  return {
    atributos,
    setAttribute: (k, v) => { atributos[k] = v; },
    removeAttribute: (k) => { delete atributos[k]; },
  };
}

test("resolverTema: la eleccion explicita le gana a la preferencia del sistema", () => {
  assert.equal(resolverTema("claro", true), "claro");
  assert.equal(resolverTema("oscuro", false), "oscuro");
});

test("resolverTema: 'sistema' sigue la preferencia del sistema", () => {
  assert.equal(resolverTema("sistema", true), "oscuro");
  assert.equal(resolverTema("sistema", false), "claro");
});

test("siguientePreferencia: cicla sistema -> claro -> oscuro -> sistema", () => {
  assert.equal(siguientePreferencia("sistema"), "claro");
  assert.equal(siguientePreferencia("claro"), "oscuro");
  assert.equal(siguientePreferencia("oscuro"), "sistema");
});

test("leerPreferencia: sin nada guardado devuelve 'sistema'", () => {
  assert.equal(leerPreferencia(almacenamientoFalso()), "sistema");
});

test("leerPreferencia: un valor guardado invalido cae a 'sistema'", () => {
  assert.equal(leerPreferencia(almacenamientoFalso({ "panel:tema": "fucsia" })), "sistema");
});

test("leerPreferencia: si el almacenamiento lanza, no propaga (modo privado con cuota cero)", () => {
  const roto = { getItem: () => { throw new Error("SecurityError"); } };
  assert.equal(leerPreferencia(roto), "sistema");
});

test("guardarPreferencia y leerPreferencia hacen round-trip", () => {
  const alm = almacenamientoFalso();
  guardarPreferencia("oscuro", alm);
  assert.equal(leerPreferencia(alm), "oscuro");
});

test("guardarPreferencia: si el almacenamiento lanza, no propaga", () => {
  const roto = { setItem: () => { throw new Error("QuotaExceeded"); } };
  assert.doesNotThrow(() => guardarPreferencia("oscuro", roto));
});

test("aplicarTema: 'sistema' no estampa data-theme (deja actuar a prefers-color-scheme)", () => {
  const raiz = raizFalsa();
  aplicarTema("sistema", { raiz, mediaQuery: { matches: true }, almacenamiento: almacenamientoFalso() });
  assert.equal(raiz.atributos["data-theme"], undefined);
});

test("aplicarTema: una eleccion explicita estampa data-theme y la persiste", () => {
  const raiz = raizFalsa();
  const alm = almacenamientoFalso();
  aplicarTema("oscuro", { raiz, mediaQuery: { matches: false }, almacenamiento: alm });
  assert.equal(raiz.atributos["data-theme"], "oscuro");
  assert.equal(leerPreferencia(alm), "oscuro");
});

test("aplicarTema: volver a 'sistema' saca el data-theme que habia dejado una eleccion previa", () => {
  const raiz = raizFalsa();
  const alm = almacenamientoFalso();
  aplicarTema("claro", { raiz, mediaQuery: { matches: true }, almacenamiento: alm });
  assert.equal(raiz.atributos["data-theme"], "claro");
  aplicarTema("sistema", { raiz, mediaQuery: { matches: true }, almacenamiento: alm });
  assert.equal(raiz.atributos["data-theme"], undefined);
});

test("aplicarTema: devuelve el tema efectivo resuelto", () => {
  const raiz = raizFalsa();
  const alm = almacenamientoFalso();
  assert.equal(aplicarTema("sistema", { raiz, mediaQuery: { matches: true }, almacenamiento: alm }), "oscuro");
  assert.equal(aplicarTema("claro", { raiz, mediaQuery: { matches: true }, almacenamiento: alm }), "claro");
});

test("PREFERENCIAS expone las tres opciones en orden de ciclo", () => {
  assert.deepEqual(PREFERENCIAS, ["sistema", "claro", "oscuro"]);
});
