import { test } from "node:test";
import assert from "node:assert/strict";
import { guardarVista, borrarVista, leerVistas, escribirVistas } from "./vistas.js";

function storageFalso(inicial = {}) {
  const datos = { ...inicial };
  return {
    getItem: (k) => (k in datos ? datos[k] : null),
    setItem: (k, v) => { datos[k] = String(v); },
    _datos: datos,
  };
}
const storageRoto = {
  getItem() { throw new Error("site data bloqueada"); },
  setItem() { throw new Error("site data bloqueada"); },
};

test("guardarVista: agrega y ordena alfabeticamente", () => {
  let v = guardarVista([], { nombre: "Zeta", hash: "tab=resumen" });
  v = guardarVista(v, { nombre: "Alfa", hash: "tab=desglose" });
  assert.deepEqual(v.map((x) => x.nombre), ["Alfa", "Zeta"]);
});

test("guardarVista: el mismo nombre reemplaza en vez de duplicar", () => {
  let v = guardarVista([], { nombre: "Semanal", hash: "a=1" });
  v = guardarVista(v, { nombre: "Semanal", hash: "a=2" });
  assert.equal(v.length, 1);
  assert.equal(v[0].hash, "a=2");
});

test("guardarVista: recorta el nombre y descarta el vacio", () => {
  assert.deepEqual(guardarVista([], { nombre: "   ", hash: "a=1" }), []);
  assert.equal(guardarVista([], { nombre: "  Semanal  ", hash: "a=1" })[0].nombre, "Semanal");
});

test("borrarVista: saca solo la del nombre pedido", () => {
  const v = [{ nombre: "A", hash: "1" }, { nombre: "B", hash: "2" }];
  assert.deepEqual(borrarVista(v, "A").map((x) => x.nombre), ["B"]);
});

test("leerVistas: sin nada guardado devuelve lista vacia", () => {
  assert.deepEqual(leerVistas(storageFalso()), []);
});

test("leerVistas: JSON corrupto devuelve lista vacia en vez de romper el panel", () => {
  assert.deepEqual(leerVistas(storageFalso({ "panel:vistas": "{no json" })), []);
});

test("leerVistas: descarta entradas que no tengan nombre y hash de texto", () => {
  const crudo = JSON.stringify([{ nombre: "ok", hash: "a=1" }, { nombre: 7 }, null, "x"]);
  assert.deepEqual(leerVistas(storageFalso({ "panel:vistas": crudo })), [{ nombre: "ok", hash: "a=1" }]);
});

test("leerVistas: un storage que tira excepcion no rompe (ventana privada)", () => {
  assert.deepEqual(leerVistas(storageRoto), []);
});

test("escribirVistas: devuelve true al escribir y false si el storage tira", () => {
  const s = storageFalso();
  assert.equal(escribirVistas(s, [{ nombre: "A", hash: "1" }]), true);
  assert.deepEqual(JSON.parse(s._datos["panel:vistas"]), [{ nombre: "A", hash: "1" }]);
  assert.equal(escribirVistas(storageRoto, []), false);
});
