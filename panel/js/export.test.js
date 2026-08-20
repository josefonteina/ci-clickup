import { test } from "node:test";
import assert from "node:assert/strict";
import { instanciaAFila, instanciasACsv, nombreArchivoReporte, COLUMNAS_FIJAS } from "./export.js";

function instanciaBase(overrides = {}) {
  return {
    empresa: "NEOMARKET SA",
    sucursal: "BOX ABASTO",
    sector_lista: "CAMARAS",
    cod: 138,
    nombre: "Control de planilla de temperatura",
    tipo: "Preventivo",
    area: "CALIDAD",
    frecuencia: "Diario",
    periodo: "2026-07-21",
    start_date: "2026-07-21T03:00:00+00:00",
    due_date: "2026-07-22T02:59:59+00:00",
    status_type: "closed",
    date_closed: "2026-07-21T13:05:00+00:00",
    date_updated: "2026-07-21T13:05:00+00:00",
    resultado: "CON ANOMALÍAS",
    comentario: "Revisar el sensor 3",
    responsable: "auditor1@apolo.com.py",
    criterios: [
      { criterio: "Temperatura dentro de rango", resuelto: true, evidencia: 2 },
      { criterio: "Sin anomalías", resuelto: false, evidencia: null },
    ],
    ...overrides,
  };
}

test("instanciaAFila: mapea las columnas fijas con los nombres de exportar_tareas.py", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Empresa"], "NEOMARKET SA");
  assert.equal(fila.columnas["Sucursal"], "BOX ABASTO");
  assert.equal(fila.columnas["Sector/Lista"], "CAMARAS");
  assert.equal(fila.columnas["Cod. Tarea"], "138");
  assert.equal(fila.columnas["Nombre"], "Control de planilla de temperatura");
  assert.equal(fila.columnas["Periodo"], "2026-07-21");
  assert.equal(fila.columnas["Tipo de Tarea"], "Preventivo");
  assert.equal(fila.columnas["Área de Control"], "CALIDAD");
  assert.equal(fila.columnas["Frecuencia"], "Diario");
  assert.equal(fila.columnas["Resultado"], "CON ANOMALÍAS");
  assert.equal(fila.columnas["Comentarios"], "Revisar el sensor 3");
  assert.equal(fila.columnas["Responsable(s)"], "auditor1@apolo.com.py");
});

test("instanciaAFila: Status traduce status_type al texto en español", () => {
  assert.equal(instanciaAFila(instanciaBase({ status_type: "open" })).columnas["Status"], "PENDIENTE");
  assert.equal(instanciaAFila(instanciaBase({ status_type: "custom" })).columnas["Status"], "EN EJECUCIÓN");
  assert.equal(instanciaAFila(instanciaBase({ status_type: "closed", status: "ejecutado" })).columnas["Status"], "EJECUTADO");
});

test("instanciaAFila: una instancia archivada (status 'no ejecutado', status_type closed) se muestra como NO EJECUTADO, no EJECUTADO", () => {
  const fila = instanciaAFila(instanciaBase({ status_type: "closed", status: "no ejecutado" }));
  assert.equal(fila.columnas["Status"], "NO EJECUTADO");
});

test("instanciaAFila: una tarea cerrada normal (status 'ejecutado') sigue mostrando EJECUTADO", () => {
  const fila = instanciaAFila(instanciaBase({ status_type: "closed", status: "ejecutado" }));
  assert.equal(fila.columnas["Status"], "EJECUTADO");
});

test("instanciaAFila: formatea Fecha Inicio/Vencimiento en horario Paraguay", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Fecha Inicio"], "2026-07-21 00:00");
  assert.equal(fila.columnas["Fecha Vencimiento"], "2026-07-21 23:59");
});

test("instanciaAFila: Fecha Actualización/Cierre usa date_closed cuando existe", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "2026-07-21 10:05");
});

test("instanciaAFila: Fecha Actualización/Cierre cae a date_updated cuando no cerró", () => {
  const fila = instanciaAFila(instanciaBase({ date_closed: null, date_updated: "2026-07-21T15:30:00+00:00" }));
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "2026-07-21 12:30");
});

test("instanciaAFila: fechas ausentes quedan como string vacio", () => {
  const fila = instanciaAFila(instanciaBase({ due_date: null, date_closed: null, date_updated: null }));
  assert.equal(fila.columnas["Fecha Vencimiento"], "");
  assert.equal(fila.columnas["Fecha Actualización/Cierre"], "");
});

test("instanciaAFila: criterios solo incluye los tildados (resuelto=true), renumerados desde 1", () => {
  const fila = instanciaAFila(instanciaBase());
  assert.equal(fila.criterios.length, 1);
  assert.equal(fila.criterios[0].criterio, "Temperatura dentro de rango");
});

test("instanciaAFila: evidencia decimal se formatea con coma", () => {
  const fila = instanciaAFila(instanciaBase({
    criterios: [{ criterio: "Peso correcto", resuelto: true, evidencia: 27.52 }],
  }));
  assert.equal(fila.criterios[0].evidencia, "27,52");
});

test("instanciasACsv: encabezado trae las columnas fijas en orden, sin columnas de criterio si nadie tildo nada", () => {
  const csv = instanciasACsv([instanciaBase({ criterios: [] })]);
  const [encabezado] = csv.replace(/^﻿/, "").split("\r\n");
  assert.equal(encabezado, COLUMNAS_FIJAS.join(","));
});

test("instanciasACsv: agrega tantos pares Criterio N/Evidencia N como el maximo entre filas", () => {
  const conDos = instanciaBase({
    criterios: [
      { criterio: "A", resuelto: true, evidencia: 1 },
      { criterio: "B", resuelto: true, evidencia: 2 },
    ],
  });
  const conUno = instanciaBase({ criterios: [{ criterio: "C", resuelto: true, evidencia: 3 }] });
  const csv = instanciasACsv([conDos, conUno]);
  const [encabezado, filaDos, filaUno] = csv.replace(/^﻿/, "").split("\r\n");
  assert.ok(encabezado.endsWith("Criterio 1,Evidencia 1,Criterio 2,Evidencia 2"));
  assert.ok(filaDos.endsWith("A,1,B,2"));
  assert.ok(filaUno.endsWith("C,3,,"));
});

test("instanciasACsv: antepone BOM UTF-8", () => {
  const csv = instanciasACsv([instanciaBase()]);
  assert.equal(csv[0], "﻿");
});

test("instanciasACsv: escapa celdas con coma o comillas envolviendolas en comillas dobles", () => {
  const csv = instanciasACsv([instanciaBase({ comentario: 'Falta, revisar "urgente"' })]);
  assert.ok(csv.includes('"Falta, revisar ""urgente"""'));
});

test("instanciasACsv: sanitiza celdas que empiezan con = + - @ (CSV formula injection)", () => {
  const csv = instanciasACsv([instanciaBase({ comentario: "=SUM(A1:A9)" })]);
  assert.ok(csv.includes("'=SUM(A1:A9)"));
});

test("nombreArchivoReporte: usa el formato reporte_ci_YYYY-MM-DD.csv", () => {
  assert.equal(nombreArchivoReporte(new Date(2026, 6, 21)), "reporte_ci_2026-07-21.csv");
});

test("nombreArchivoReporte: sin alcance conserva exactamente el nombre anterior", () => {
  assert.equal(nombreArchivoReporte(new Date(2026, 7, 20)), "reporte_ci_2026-08-20.csv");
});

test("nombreArchivoReporte: con alcance lo agrega al nombre, normalizado para un nombre de archivo", () => {
  assert.equal(
    nombreArchivoReporte(new Date(2026, 7, 20), { alcance: "NEOMARKET SA · CD LUQUE" }),
    "reporte_ci_2026-08-20_NEOMARKET-SA-CD-LUQUE.csv",
  );
});

test("nombreArchivoReporte: el alcance no arrastra caracteres invalidos para un nombre de archivo", () => {
  // La barra invertida se construye con fromCharCode a proposito: escrita como literal en un
  // string de JS se colapsa con el caracter siguiente (\c es solo "c") y el test quedaria
  // vacuo, probando una entrada que nunca tuvo la barra.
  const BARRA = String.fromCharCode(92);
  const alcance = `a/b${BARRA}c:d*e?f"g<h>i|j`;
  const nombre = nombreArchivoReporte(new Date(2026, 7, 20), { alcance });
  for (const prohibido of ["/", BARRA, ":", "*", "?", '"', "<", ">", "|"]) {
    assert.ok(!nombre.includes(prohibido), `el nombre no debe contener ${prohibido}: ${nombre}`);
  }
});

test("nombreArchivoReporte: un alcance muy largo se recorta", () => {
  const nombre = nombreArchivoReporte(new Date(2026, 7, 20), { alcance: "X".repeat(200) });
  assert.ok(nombre.length <= 80, `el nombre quedo en ${nombre.length} caracteres`);
});

test("nombreArchivoReporte: un alcance vacio no deja un guion bajo colgando", () => {
  assert.equal(nombreArchivoReporte(new Date(2026, 7, 20), { alcance: "" }), "reporte_ci_2026-08-20.csv");
});
