import { test } from "node:test";
import assert from "node:assert/strict";
import { puntosDelMapa, auditoresDe, renderMapa, popupUbicacionHTML } from "./mapa.js";

const OPC = { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-15" };
const AHORA = new Date("2026-09-10T00:00:00Z");

function inst(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "Ana",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T23:59:59Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-30T00:00:00Z",
    criterios: [],
    ...over,
  };
}

const COORDS = [
  { empresa: "E1", sucursal: "S1", lat: -25.3, lng: -57.5 },
  { empresa: "E1", sucursal: "S2", lat: -25.4, lng: -57.6 },
  // E2/MATRIZ comparte el punto de E1/S1 (mismo edificio)
  { empresa: "E2", sucursal: "MATRIZ", lat: -25.3, lng: -57.5 },
];

test("una ubicacion por coordenada, juntando las sucursales que comparten edificio", () => {
  const instancias = [
    inst({}),
    inst({ empresa: "E2", sucursal: "MATRIZ", responsable: "Luis" }),
    inst({ sucursal: "S2", responsable: "Ana", status_type: "open", status: "pendiente", date_closed: null }),
  ];
  const { ubicaciones, sinCoordenadas } = puntosDelMapa(instancias, COORDS, OPC, AHORA);
  assert.equal(ubicaciones.length, 2);
  assert.deepEqual(sinCoordenadas, []);
  const compartida = ubicaciones.find((u) => u.sucursales.length === 2);
  assert.deepEqual(compartida.sucursales.map((s) => `${s.empresa}/${s.sucursal}`), ["E1/S1", "E2/MATRIZ"]);
  assert.equal(compartida.cumplimiento.porcentaje, 100);
  assert.deepEqual(compartida.auditores, ["Ana", "Luis"]);
  const s2 = ubicaciones.find((u) => u.sucursales[0].sucursal === "S2");
  assert.equal(s2.cumplimiento.porcentaje, 0); // vencida sin cerrar
});

test("cada sucursal se ubica por empresa+sucursal, no solo por nombre", () => {
  const coords = [
    { empresa: "E1", sucursal: "MATRIZ", lat: -25.1, lng: -57.1 },
    { empresa: "E2", sucursal: "MATRIZ", lat: -25.9, lng: -54.9 },
  ];
  const { ubicaciones } = puntosDelMapa(
    [inst({ sucursal: "MATRIZ" }), inst({ empresa: "E2", sucursal: "MATRIZ" })], coords, OPC, AHORA);
  assert.equal(ubicaciones.length, 2);
});

test("solo aparecen las sucursales con instancias en el periodo y los filtros", () => {
  const { ubicaciones } = puntosDelMapa([inst({})], COORDS, OPC, AHORA);
  assert.equal(ubicaciones.length, 1);
  assert.deepEqual(ubicaciones[0].sucursales.map((s) => s.sucursal), ["S1"]);
});

test("filtrar por auditor deja solo las sucursales donde reporta, y cuenta solo sus tareas", () => {
  const instancias = [
    inst({ responsable: "Ana, Luis" }),
    inst({ sucursal: "S2", responsable: "Luis" }),
    inst({ responsable: "Pedro", status_type: "open", status: "pendiente", date_closed: null }),
  ];
  const { ubicaciones } = puntosDelMapa(instancias, COORDS, { ...OPC, auditor: "Ana" }, AHORA);
  assert.equal(ubicaciones.length, 1);
  assert.equal(ubicaciones[0].cumplimiento.esperadas, 1); // la de Pedro no cuenta
  assert.deepEqual(ubicaciones[0].auditores, ["Ana", "Luis"]);
});

test("una sucursal sin coordenadas se informa aparte, no se pierde en silencio", () => {
  const { ubicaciones, sinCoordenadas } = puntosDelMapa([inst({ sucursal: "NUEVA" })], COORDS, OPC, AHORA);
  assert.equal(ubicaciones.length, 0);
  assert.deepEqual(sinCoordenadas, [{ empresa: "E1", sucursal: "NUEVA" }]);
});

test("las anomalias cuentan ejecuciones con algun criterio tildado, sin 'Sin anomalías'", () => {
  const instancias = [
    inst({ criterios: [{ criterio: "Faltante", resuelto: true }, { criterio: "Sobrante", resuelto: true }] }),
    inst({ cod: 8, criterios: [{ criterio: "Sin anomalías", resuelto: true }] }),
  ];
  const { ubicaciones } = puntosDelMapa(instancias, COORDS, OPC, AHORA);
  assert.equal(ubicaciones[0].sucursales[0].anomalias, 1);
});

test("S/necesidad no entra al % pero su auditor si cuenta para ubicarlo", () => {
  const { ubicaciones } = puntosDelMapa(
    [inst({ frecuencia: "S/necesidad", due_date: null, responsable: "Rosa" })], COORDS, OPC, AHORA);
  assert.equal(ubicaciones.length, 1);
  assert.equal(ubicaciones[0].cumplimiento.porcentaje, null);
  assert.deepEqual(ubicaciones[0].auditores, ["Rosa"]);
});

test("auditoresDe separa los responsables multiples y ordena", () => {
  assert.deepEqual(auditoresDe([inst({ responsable: "Luis, Ana" }), inst({ responsable: "" }), inst({})]), ["Ana", "Luis"]);
});

test("renderMapa escapa nombres y avisa cuando el snapshot no trae coordenadas", () => {
  const c = {};
  renderMapa(c, [inst({ sucursal: "<b>X</b>" })], { ...OPC, coords: [], auditor: "", ahora: AHORA });
  assert.match(c.innerHTML, /próxima actualización/);
  assert.doesNotMatch(c.innerHTML, /<b>X<\/b>/);
});

test("renderMapa lista cada sucursal con su auditor y su %", () => {
  const c = {};
  const puntos = renderMapa(c, [inst({})], { ...OPC, coords: COORDS, auditor: "", ahora: AHORA });
  assert.equal(puntos.ubicaciones.length, 1);
  assert.match(c.innerHTML, /id="mapa-leaflet"/);
  assert.match(c.innerHTML, /S1/);
  assert.match(c.innerHTML, /Ana/);
  assert.match(c.innerHTML, /100%/);
});

test("popupUbicacionHTML lista cada sucursal con empresa, auditor y anomalias, escapado", () => {
  const html = popupUbicacionHTML({
    sucursales: [{ empresa: "E<1>", sucursal: "S1", cumplimiento: { porcentaje: 40, cumplidas: 2, esperadas: 5 }, auditores: ["Ana"], anomalias: 2 }],
  });
  assert.match(html, /badge-bajo/);
  assert.match(html, /E&lt;1&gt;/);
  assert.match(html, /Ana/);
  assert.match(html, /2 con anomalías/);
});

test("renderMapa ofrece el filtro de empresa con la elegida marcada", () => {
  const c = {};
  renderMapa(c, [inst({})], {
    ...OPC, coords: COORDS, auditor: "", ahora: AHORA, empresas: ["E1", "E<2>"], empresa: "E1",
  });
  assert.match(c.innerHTML, /id="mapa-empresa"/);
  assert.match(c.innerHTML, /<option value="todas">Todas las empresas<\/option>/);
  assert.match(c.innerHTML, /<option value="E1" selected>E1<\/option>/);
  assert.match(c.innerHTML, /E&lt;2&gt;/);
  assert.match(c.innerHTML, /Sucursales de E1/);
});
