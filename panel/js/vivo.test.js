import { test } from "node:test";
import assert from "node:assert/strict";
import { debeRevalidar, textoFrescura, urlSnapshot, INTERVALO_REVALIDACION_MS, INTERVALO_FRESCURA_MS } from "./vivo.js";

test("debeRevalidar: no revalida si la ultima carga fue hace menos del minimo", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: 1_000_000, ahoraMs: 1_030_000, minimoMs: 60_000 }), false);
});

test("debeRevalidar: revalida si paso el minimo", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: 1_000_000, ahoraMs: 1_070_000, minimoMs: 60_000 }), true);
});

test("debeRevalidar: en el limite exacto revalida", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: 1_000_000, ahoraMs: 1_060_000, minimoMs: 60_000 }), true);
});

test("debeRevalidar: sin carga previa revalida", () => {
  assert.equal(debeRevalidar({ ultimaCargaMs: null, ahoraMs: 1_000_000 }), true);
  assert.equal(debeRevalidar({ ultimaCargaMs: undefined, ahoraMs: 1_000_000 }), true);
});

test("textoFrescura: menos de una hora es estado alto", () => {
  const r = textoFrescura("2026-08-20T12:00:00Z", new Date("2026-08-20T12:25:00Z"));
  assert.equal(r.estado, "alto");
  assert.equal(r.texto, "Última actualización: hace 25 min");
});

test("textoFrescura: entre una y tres horas es estado medio y se expresa en horas", () => {
  const r = textoFrescura("2026-08-20T09:00:00Z", new Date("2026-08-20T11:30:00Z"));
  assert.equal(r.estado, "medio");
  assert.equal(r.texto, "Última actualización: hace 2 h 30 min");
});

test("textoFrescura: mas de tres horas es estado bajo (el cron corre cada 3 h)", () => {
  const r = textoFrescura("2026-08-20T05:00:00Z", new Date("2026-08-20T12:00:00Z"));
  assert.equal(r.estado, "bajo");
  assert.equal(r.texto, "Última actualización: hace 7 h");
});

test("textoFrescura: recien generado dice 'hace menos de 1 min', no 'hace 0 min'", () => {
  const r = textoFrescura("2026-08-20T12:00:00Z", new Date("2026-08-20T12:00:20Z"));
  assert.equal(r.texto, "Última actualización: hace menos de 1 min");
  assert.equal(r.estado, "alto");
});

test("textoFrescura: sin fecha de generacion no inventa un numero", () => {
  const r = textoFrescura(null, new Date("2026-08-20T12:00:00Z"));
  assert.equal(r.texto, "Última actualización: desconocida");
  assert.equal(r.estado, "bajo");
});

test("textoFrescura: exactamente 60 min ya no es estado alto", () => {
  assert.equal(textoFrescura("2026-08-20T11:00:00Z", new Date("2026-08-20T12:00:00Z")).estado, "medio");
});

test("los intervalos son los documentados en el spec", () => {
  assert.equal(INTERVALO_REVALIDACION_MS, 5 * 60 * 1000);
  assert.equal(INTERVALO_FRESCURA_MS, 60 * 1000);
});

test("urlSnapshot: sin snapshot en memoria pide el completo", () => {
  assert.equal(urlSnapshot(undefined), "/api/snapshot");
  assert.equal(urlSnapshot(null), "/api/snapshot");
});

test("urlSnapshot: con snapshot en memoria manda su generated_at escapado", () => {
  assert.equal(
    urlSnapshot("2026-10-15T12:00:00+00:00"),
    "/api/snapshot?desde=2026-10-15T12%3A00%3A00%2B00%3A00"
  );
});

test("textoFrescura: desde dos días se cuenta en días, no en miles de horas", () => {
  assert.equal(textoFrescura("2026-08-20T12:00:00Z", new Date("2026-08-22T11:00:00Z")).texto, "Última actualización: hace 47 h");
  assert.equal(textoFrescura("2026-08-20T12:00:00Z", new Date("2026-12-23T12:00:00Z")).texto, "Última actualización: hace 125 días");
});
