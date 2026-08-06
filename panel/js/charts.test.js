import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, celdaMatrizHTML, DONUT_CIRCUNFERENCIA,
  formatEvidencia, animarNumero, estiloIndicadorTab,
} from "./charts.js";

test("formatEvidencia: entero se muestra con separador de miles (formato paraguayo)", () => {
  assert.equal(formatEvidencia(5400), "5.400");
});

test("formatEvidencia: entero de millones se muestra con separador de miles", () => {
  assert.equal(formatEvidencia(3424209), "3.424.209");
});

test("formatEvidencia: decimal se muestra con coma (formato paraguayo), no con punto", () => {
  assert.equal(formatEvidencia(27.52), "27,52");
});

test("formatEvidencia: null/undefined se muestran vacios", () => {
  assert.equal(formatEvidencia(null), "");
  assert.equal(formatEvidencia(undefined), "");
});

test("formatEvidencia: no trunca decimales de mas de 3 digitos", () => {
  assert.equal(formatEvidencia(27.5234), "27,5234");
});

test("formatEvidencia: cero se muestra como 0, no vacio", () => {
  assert.equal(formatEvidencia(0), "0");
});

test("anchoBarraPct: null se trata como 0", () => {
  assert.equal(anchoBarraPct(null), 0);
});

test("anchoBarraPct: clamps a 0-100", () => {
  assert.equal(anchoBarraPct(-5), 0);
  assert.equal(anchoBarraPct(150), 100);
  assert.equal(anchoBarraPct(61), 61);
});

test("donutDasharray: 0% no rellena nada, 100% rellena toda la circunferencia", () => {
  assert.equal(donutDasharray(0), `0.00 ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
  assert.equal(donutDasharray(100), `${DONUT_CIRCUNFERENCIA.toFixed(2)} ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
});

test("donutDasharray: null se trata como 0%", () => {
  assert.equal(donutDasharray(null), `0.00 ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
});

test("donutSVG: muestra el porcentaje y la clase de clasificacion", () => {
  const svg = donutSVG({ porcentaje: 61, clasificacion: "medio" });
  assert.match(svg, />61%</);
  assert.match(svg, /donut-medio/);
});

test("donutSVG: sin datos muestra guion y aria-label explicito", () => {
  const svg = donutSVG({ porcentaje: null, clasificacion: "sin_datos" });
  assert.match(svg, />—</);
  assert.match(svg, /aria-label="Sin datos aún"/);
});

test("barraHorizontalHTML: ancho proporcional al porcentaje y clase de color", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "TESORERÍA", porcentaje: 61, color: "medio" });
  assert.match(html, /width: 61%/);
  assert.match(html, /barra-medio/);
  assert.match(html, /TESORERÍA/);
});

test("barraHorizontalHTML: sin filtroCampo no es clickeable (sin role=button)", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /role="button"/);
});

test("barraHorizontalHTML: con filtroCampo agrega atributos de filtro y accesibilidad", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "X", porcentaje: 50, color: "alto", filtroCampo: "area", filtroValor: "TESORERÍA",
  });
  assert.match(html, /role="button"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /data-filtro-campo="area"/);
  assert.match(html, /data-filtro-valor="TESORERÍA"/);
});

test("barraHorizontalHTML: valorTexto explicito reemplaza el porcentaje mostrado", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 40, color: "accent", valorTexto: "7" });
  assert.match(html, />7</);
});

test("rankingBarrasHTML: escala cada barra relativa al maximo del ranking", () => {
  const ranking = [{ area: "TESORERÍA", count: 4 }, { area: "LOGÍSTICA", count: 2 }];
  const html = rankingBarrasHTML(ranking, { campo: "area", filtroCampo: "area", idPrefijo: "rk" });
  assert.match(html, /width: 100%/);
  assert.match(html, /width: 50%/);
});

test("rankingBarrasHTML: ranking vacio devuelve string vacio", () => {
  assert.equal(rankingBarrasHTML([], { campo: "area", filtroCampo: "area", idPrefijo: "rk" }), "");
});

test("rankingBarrasHTML: valorActivo marca solo la barra correspondiente como activa", () => {
  const ranking = [{ sucursal: "CDE", count: 4 }, { sucursal: "MATRIZ", count: 2 }];
  const html = rankingBarrasHTML(ranking, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk", valorActivo: "CDE" });
  const barras = html.split('<div class="barra-fila');
  assert.match(barras[1], /barra-activa/);
  assert.doesNotMatch(barras[2], /barra-activa/);
});

test("rankingBarrasHTML: sin valorActivo ninguna barra es activa", () => {
  const ranking = [{ sucursal: "CDE", count: 4 }];
  const html = rankingBarrasHTML(ranking, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk" });
  assert.doesNotMatch(html, /barra-activa/);
});

test("rankingBarrasHTML: cada barra lleva --i segun su posicion en el ranking", () => {
  const ranking = [{ area: "TESORERÍA", count: 4 }, { area: "LOGÍSTICA", count: 2 }];
  const html = rankingBarrasHTML(ranking, { campo: "area", filtroCampo: "area", idPrefijo: "rk" });
  const barras = html.split('<div class="barra-fila');
  assert.match(barras[1], /--i: 0/);
  assert.match(barras[2], /--i: 1/);
});

test("barraHorizontalHTML: escapa HTML en el label para evitar inyeccion", () => {
  const html = barraHorizontalHTML({ id: "b1", label: '<script>alert(1)</script>', porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /<script>/);
  assert.match(html, /&lt;script&gt;/);
});

test("barraHorizontalHTML: escapa comillas en filtroValor para no romper el atributo", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "X", porcentaje: 50, color: "alto", filtroCampo: "area", filtroValor: 'TESORERÍA" onclick="alert(1)',
  });
  assert.doesNotMatch(html, /onclick="alert/);
  assert.match(html, /&quot;/);
});

test("barraHorizontalHTML: con filtroTab agrega data-filtro-tab", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "CDE", porcentaje: 70, color: "medio",
    filtroCampo: "sucursal", filtroValor: "CDE", filtroTab: "desglose",
  });
  assert.match(html, /data-filtro-tab="desglose"/);
});

test("barraHorizontalHTML: sin filtroTab no agrega el atributo", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "CDE", porcentaje: 70, color: "medio", filtroCampo: "sucursal", filtroValor: "CDE",
  });
  assert.doesNotMatch(html, /data-filtro-tab/);
});

test("barraHorizontalHTML: con tooltip agrega data-tooltip escapado", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "X", porcentaje: 50, color: "alto", tooltip: '12 de 15 "cumplidas"',
  });
  assert.match(html, /data-tooltip="12 de 15 &quot;cumplidas&quot;"/);
});

test("barraHorizontalHTML: sin tooltip no agrega data-tooltip", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /data-tooltip/);
});

test("barraHorizontalHTML: con indice agrega --i inline para el stagger de entrada", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto", indice: 3 });
  assert.match(html, /style="--i: 3"/);
});

test("barraHorizontalHTML: sin indice no agrega --i", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /--i:/);
});

test("barraVerticalHTML: alto proporcional al porcentaje y clase de color", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio" });
  assert.match(html, /height: 61%/);
  assert.match(html, /barra-medio/);
  assert.match(html, />Ene</);
  assert.match(html, />61%</);
});

test("barraVerticalHTML: sin datos muestra guion", () => {
  const html = barraVerticalHTML({ id: "mes-3", label: "Mar", porcentaje: null, color: "sin_datos" });
  assert.match(html, /height: 0%/);
  assert.match(html, />—</);
});

test("barraVerticalHTML: escapa HTML en el label", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "<b>Ene</b>", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /<b>Ene<\/b>/);
  assert.match(html, /&lt;b&gt;/);
});

test("barraVerticalHTML: con indice agrega --i inline", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio", indice: 5 });
  assert.match(html, /style="--i: 5"/);
});

test("barraVerticalHTML: con tooltip agrega data-tooltip escapado", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio", tooltip: "9 de 10" });
  assert.match(html, /data-tooltip="9 de 10"/);
});

test("animarNumero: con reducirMovimiento salta directo al valor final", () => {
  const elemento = { textContent: "" };
  animarNumero({ elemento, desde: 0, hasta: 82, reducirMovimiento: true });
  assert.equal(elemento.textContent, "82%");
});

test("animarNumero: desde igual a hasta fija el valor sin programar frames", () => {
  const elemento = { textContent: "" };
  let framesProgramados = 0;
  animarNumero({
    elemento, desde: 50, hasta: 50,
    solicitarFrame: () => { framesProgramados++; },
  });
  assert.equal(elemento.textContent, "50%");
  assert.equal(framesProgramados, 0);
});

test("animarNumero: progresa desde el valor inicial hasta el final via el scheduler inyectado", () => {
  const elemento = { textContent: "" };
  let tiempo = 0;
  const pendientes = [];
  const solicitarFrame = (cb) => pendientes.push(cb);
  animarNumero({
    elemento, desde: 0, hasta: 100, duracionMs: 100,
    ahora: () => tiempo,
    solicitarFrame,
  });
  assert.equal(elemento.textContent, "0%");
  tiempo = 50;
  pendientes.shift()();
  assert.equal(elemento.textContent, "50%");
  tiempo = 100;
  pendientes.shift()();
  assert.equal(elemento.textContent, "100%");
  assert.equal(pendientes.length, 0);
});

test("animarNumero: formatear personalizado controla el texto final", () => {
  const elemento = { textContent: "" };
  animarNumero({ elemento, desde: 0, hasta: 7, reducirMovimiento: true, formatear: (n) => `${Math.round(n)} items` });
  assert.equal(elemento.textContent, "7 items");
});

test("estiloIndicadorTab: genera transform y ancho a partir de la posicion del boton activo", () => {
  assert.equal(estiloIndicadorTab({ left: 24, width: 80 }), "transform: translateX(24px); width: 80px;");
});

test("estiloIndicadorTab: redondea valores no enteros", () => {
  assert.equal(estiloIndicadorTab({ left: 24.6, width: 79.2 }), "transform: translateX(25px); width: 79px;");
});

test("celdaMatrizHTML: muestra el porcentaje dentro de un chip con la clase de color", () => {
  const html = celdaMatrizHTML({ porcentaje: 83, color: "alto" });
  assert.match(html, />83%</);
  assert.match(html, /celda-valor celda-alto/);
});

test("celdaMatrizHTML: sin datos muestra un guion sin chip de color", () => {
  const html = celdaMatrizHTML({ porcentaje: null, color: "sin_datos" });
  assert.match(html, /celda-sindatos">—</);
  assert.doesNotMatch(html, /celda-valor/);
});

test("celdaMatrizHTML: con tooltip agrega data-tooltip escapado", () => {
  const html = celdaMatrizHTML({ porcentaje: 50, color: "medio", tooltip: '4 de 8 "cumplidas"' });
  assert.match(html, /data-tooltip="4 de 8 &quot;cumplidas&quot;"/);
});

test("celdaMatrizHTML: sin tooltip no agrega data-tooltip", () => {
  const html = celdaMatrizHTML({ porcentaje: 50, color: "medio" });
  assert.doesNotMatch(html, /data-tooltip/);
});
