import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, rankingBarrasHTML, celdaMatrizHTML, DONUT_CIRCUNFERENCIA,
  formatEvidencia, animarNumero, estiloIndicadorTab, debounce, indicadorDeltaHTML, sparklineSVG, barraApiladaHTML,
  tiraOcurrenciasSVG, histogramaHTML, OBJETIVO_PCT, textoCumplimiento, escalaAgradable, columnasApiladasHTML, CLAVE_OTRAS,
  formatCompacto, barrasDivergentesHTML, tendenciaColumnasHTML } from "./charts.js";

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

test("debounce: agrupa llamadas seguidas en una sola, con el ultimo argumento", () => {
  let recibido = null;
  let veces = 0;
  const programados = [];
  const programar = (cb, ms) => { programados.push({ cb, ms }); return programados.length; };
  const cancelar = (id) => { programados[id - 1].cancelado = true; };

  const fn = debounce((v) => { recibido = v; veces++; }, 150, { programar, cancelar });
  fn("a");
  fn("b");
  fn("c");

  const vivos = programados.filter((p) => !p.cancelado);
  assert.equal(vivos.length, 1, "solo debe quedar un timer vivo");
  assert.equal(vivos[0].ms, 150);
  vivos[0].cb();
  assert.equal(veces, 1);
  assert.equal(recibido, "c");
});

test("debounce: dos rafagas separadas ejecutan dos veces", () => {
  const programados = [];
  let veces = 0;
  const programar = (cb, ms) => { programados.push({ cb, ms }); return programados.length; };
  const cancelar = (id) => { programados[id - 1].cancelado = true; };

  const fn = debounce(() => { veces++; }, 100, { programar, cancelar });
  fn("a");
  programados[0].cb();
  fn("b");
  programados[1].cb();
  assert.equal(veces, 2);
});

test("indicadorDeltaHTML: una subida muestra signo, valor y la palabra en el texto (no solo color)", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: 12 });
  assert.match(html, /delta-sube/);
  assert.match(html, /\+12/);
  assert.match(html, /pts/);
  assert.match(html, /vs\. período anterior/);
});

test("indicadorDeltaHTML: una bajada usa la clase de caida y el signo negativo", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: -7 });
  assert.match(html, /delta-baja/);
  assert.match(html, /-7/);
});

test("indicadorDeltaHTML: delta cero se marca como estable, no como subida", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: 0 });
  assert.match(html, /delta-estable/);
  assert.match(html, /Sin cambio/);
});

test("indicadorDeltaHTML: sin delta no renderiza nada (no un cero enganoso)", () => {
  assert.equal(indicadorDeltaHTML({ deltaPuntos: null }), "");
  assert.equal(indicadorDeltaHTML({ deltaPuntos: undefined }), "");
});

test("sparklineSVG: un punto por periodo con porcentaje, escala fija 0-100", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 0 }, { porcentaje: 50 }, { porcentaje: 100 }], ancho: 100, alto: 20 });
  assert.match(html, /<svg/);
  assert.match(html, /viewBox="0 0 100 20"/);
  assert.match(html, /points="0,20 50,10 100,0"/);
});

test("sparklineSVG: los periodos sin datos se saltean en vez de dibujarse como cero", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 100 }, { porcentaje: null }, { porcentaje: 100 }], ancho: 100, alto: 20 });
  assert.match(html, /points="0,0 100,0"/);
});

test("sparklineSVG: una serie sin ningun dato no dibuja polilinea", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: null }] });
  assert.doesNotMatch(html, /<polyline/);
  assert.match(html, /Sin datos para la tendencia/);
});

test("sparklineSVG: un solo punto con dato dibuja la marca pero no la linea", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 75 }] });
  assert.doesNotMatch(html, /<polyline/);
  assert.match(html, /<circle/);
});

test("barraApiladaHTML: el ancho de cada segmento es su proporcion del total", () => {
  const html = barraApiladaHTML({ segmentos: [
    { clase: "cumplida_a_tiempo", valor: 30, etiqueta: "A tiempo" },
    { clase: "vencida_abierta", valor: 10, etiqueta: "Vencidas" },
  ] });
  assert.match(html, /width: 75%/);
  assert.match(html, /width: 25%/);
  assert.match(html, /A tiempo/);
});

test("barraApiladaHTML: total cero muestra el estado vacio y no divide por cero", () => {
  const html = barraApiladaHTML({ segmentos: [{ clase: "en_plazo", valor: 0, etiqueta: "En plazo" }] });
  assert.doesNotMatch(html, /NaN/);
  assert.match(html, /Sin datos aún/);
});

test("tiraOcurrenciasSVG: una celda por periodo, marcada solo donde tuvo anomalia", () => {
  const svg = tiraOcurrenciasSVG({ tira: [
    { periodo: "S1", tuvo: true }, { periodo: "S2", tuvo: false },
  ] });
  assert.equal((svg.match(/<rect/g) || []).length, 2);
  assert.equal((svg.match(/tira-celda--anomalia/g) || []).length, 1);
});

test("tiraOcurrenciasSVG: el aria-label dice cuantas de cuantas, no solo 'tira'", () => {
  const svg = tiraOcurrenciasSVG({ tira: [
    { periodo: "S1", tuvo: true }, { periodo: "S2", tuvo: true }, { periodo: "S3", tuvo: false },
  ] });
  assert.match(svg, /aria-label="2 de las últimas 3 ejecuciones con anomalía"/);
});

test("tiraOcurrenciasSVG: escapa el nombre del periodo en el title", () => {
  const svg = tiraOcurrenciasSVG({ tira: [{ periodo: '<script>"x"', tuvo: false }] });
  assert.doesNotMatch(svg, /<script>/);
  assert.match(svg, /&lt;script&gt;/);
});

test("tiraOcurrenciasSVG: tira vacia no dibuja nada", () => {
  assert.equal(tiraOcurrenciasSVG({ tira: [] }), "");
});

test("barraApiladaHTML: la etiqueta de un segmento se escapa", () => {
  const html = barraApiladaHTML({ segmentos: [{ clase: "en_plazo", valor: 1, etiqueta: "<b>x</b>" }] });
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>x<\/b>/);
});

test("histogramaHTML: una columna por bin, con su conteo visible", () => {
  const html = histogramaHTML({ bins: [
    { etiqueta: "antes", cantidad: 3 }, { etiqueta: "el dia", cantidad: 7 },
  ] });
  assert.equal((html.match(/histo-col/g) || []).length, 2);
  assert.match(html, />7</);
});

test("histogramaHTML: la altura es relativa al bin mas alto", () => {
  const html = histogramaHTML({ bins: [
    { etiqueta: "a", cantidad: 5 }, { etiqueta: "b", cantidad: 10 },
  ] });
  assert.match(html, /height: 50%/);
  assert.match(html, /height: 100%/);
});

test("histogramaHTML: todo en cero muestra el estado vacio y no divide por cero", () => {
  const html = histogramaHTML({ bins: [{ etiqueta: "a", cantidad: 0 }] });
  assert.match(html, /Sin cierres registrados/);
  assert.doesNotMatch(html, /NaN/);
});

test("OBJETIVO_PCT es 80, el umbral 'alto' de clasificar", () => {
  assert.equal(OBJETIVO_PCT, 80);
});

test("barraHorizontalHTML: sin conObjetivo no dibuja la marca (por defecto)", () => {
  const html = barraHorizontalHTML({ id: "b", label: "A", porcentaje: 40, color: "bajo" });
  assert.doesNotMatch(html, /barra-objetivo/);
});

test("barraHorizontalHTML: con conObjetivo dibuja la marca al 80%", () => {
  const html = barraHorizontalHTML({ id: "b", label: "A", porcentaje: 40, color: "bajo", conObjetivo: true });
  assert.match(html, /class="barra-objetivo"[^>]*left: 80%/);
});

test("rankingBarrasHTML: nunca dibuja objetivo, porque sus barras son conteos", () => {
  const html = rankingBarrasHTML([{ sucursal: "S1", count: 4 }], {
    campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk" });
  assert.doesNotMatch(html, /barra-objetivo/);
});

test("sparklineSVG: con conObjetivo dibuja la linea al 80% de la escala fija", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 50 }, { porcentaje: 90 }], alto: 50, conObjetivo: true });
  assert.match(html, /class="sparkline-objetivo"/);
  assert.match(html, /y1="10"/);
});

test("sparklineSVG: sin conObjetivo el SVG queda exactamente como antes", () => {
  const html = sparklineSVG({ serie: [{ porcentaje: 50 }, { porcentaje: 90 }] });
  assert.doesNotMatch(html, /sparkline-objetivo/);
});

// --- Modo tasa de los rankings de Anomalias ---------------------------------------------------

test("rankingBarrasHTML: en modo cantidad el largo es relativo al maximo y el texto es el conteo", () => {
  const ranking = [
    { sucursal: "S1", count: 40, afectadas: 28, ejecuciones: 204, tasa: 14 },
    { sucursal: "S2", count: 20, afectadas: 20, ejecuciones: 130, tasa: 15 },
  ];
  const html = rankingBarrasHTML(ranking, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk" });
  assert.match(html, /width: 100%/);
  assert.match(html, /<span class="barra-valor">40<\/span>/);
});

test("rankingBarrasHTML: en modo tasa el largo y el texto son el porcentaje", () => {
  const ranking = [
    { sucursal: "S1", count: 40, afectadas: 28, ejecuciones: 204, tasa: 14 },
    { sucursal: "S2", count: 20, afectadas: 20, ejecuciones: 130, tasa: 15 },
  ];
  const html = rankingBarrasHTML(ranking, {
    campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk", modo: "tasa" });
  const barras = html.split('<div class="barra-fila');
  assert.match(barras[1], /width: 14%/);
  assert.match(barras[1], /<span class="barra-valor">14%<\/span>/);
  assert.match(barras[2], /width: 15%/);
});

// El denominador NO va en la barra (se pidio "solo 30%", no "30% 6/20"): vive en el tooltip y en
// la columna Tasa de la tabla. Y ninguna barra se dibuja distinto de otra: una atenuacion cuyo
// motivo (la muestra) ya no se ve en pantalla se lee como arbitraria.
test("rankingBarrasHTML: una muestra de una sola ejecucion se dibuja como cualquier otra", () => {
  const ranking = [{ sucursal: "CHICA", count: 1, afectadas: 1, ejecuciones: 1, tasa: 100 }];
  const html = rankingBarrasHTML(ranking, {
    campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk", modo: "tasa" });
  assert.doesNotMatch(html, /barra-muestra-corta/);
  assert.match(html, /<span class="barra-valor">100%<\/span>/);
  // El tooltip es el unico lugar donde queda el denominador: tiene que leerse bien en singular.
  assert.match(html, /data-tooltip="1 anomalía en 1 de 1 ejecución"/);
});

test("rankingBarrasHTML: en modo tasa sin ninguna ejecucion muestra un guion, no NaN", () => {
  const ranking = [{ sucursal: "S1", count: 2, afectadas: 0, ejecuciones: 0, tasa: null }];
  const html = rankingBarrasHTML(ranking, {
    campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk", modo: "tasa" });
  assert.match(html, /<span class="barra-valor">—<\/span>/);
  assert.doesNotMatch(html, /NaN/);
});

test("rankingBarrasHTML: en modo cantidad el tooltip trae la tasa, y al reves", () => {
  const ranking = [{ sucursal: "S1", count: 40, afectadas: 28, ejecuciones: 204, tasa: 14 }];
  const cantidad = rankingBarrasHTML(ranking, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk" });
  assert.match(cantidad, /data-tooltip="[^"]*14%[^"]*"/);
  const tasa = rankingBarrasHTML(ranking, {
    campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk", modo: "tasa" });
  assert.match(tasa, /data-tooltip="[^"]*40 anomalías[^"]*"/);
});

test("textoCumplimiento: nombra las dos cifras, sin dejar que 'cumplidas' se lea sobre el total", () => {
  assert.equal(textoCumplimiento({ cumplidas: 87, esperadas: 95 }), "87 cumplidas de 95 esperadas");
});

test("textoCumplimiento: singular cuando corresponde", () => {
  assert.equal(textoCumplimiento({ cumplidas: 1, esperadas: 1 }), "1 cumplida de 1 esperada");
});

// --- columnasApiladasHTML (cantidad de tareas por mes, pestaña Evolución) ---

test("escalaAgradable: redondea el tope a 1/2/5 por potencia de 10 y nunca da paso fraccionario", () => {
  assert.deepEqual(escalaAgradable(37), { max: 40, paso: 10 });
  assert.deepEqual(escalaAgradable(1234), { max: 1500, paso: 500 });
  assert.deepEqual(escalaAgradable(2), { max: 2, paso: 1 });
  assert.deepEqual(escalaAgradable(0), { max: 0, paso: 0 });
});

const mesesCon = (pares) => { const m = Array(12).fill(0); for (const [i, v] of pares) m[i] = v; return m; };
const SERIES = [
  { clave: "A", nombre: "Empresa A", total: 30, meses: mesesCon([[0, 20], [1, 10]]) },
  { clave: "B", nombre: "Empresa B", total: 10, meses: mesesCon([[0, 10]]) },
];

test("columnasApiladasHTML: doce columnas, un tramo por serie con valor en el mes, y el total del mes visible", () => {
  const html = columnasApiladasHTML({ series: SERIES });
  assert.equal((html.match(/class="apiladas-col[ "]/g) || []).length, 12);
  assert.equal((html.match(/class="apiladas-tramo /g) || []).length, 3);
  assert.match(html, /apiladas-total">30</);
  assert.match(html, /Empresa A · Enero: 20 instancias \(67% del mes\)/);
});

test("columnasApiladasHTML: la altura de cada columna es relativa al tope de la escala", () => {
  const html = columnasApiladasHTML({ series: SERIES });
  // tope de escala 30 (paso 10): enero 30 → 100%; febrero 10 → 33.33%
  assert.match(html, /height: 100%/);
  assert.match(html, /height: 33.33%/);
});

test("columnasApiladasHTML: con drillNivel los tramos perforan con el mismo atributo que el heatmap; Otras nunca", () => {
  const otras = { cantidad: 3, total: 5, meses: mesesCon([[0, 5]]) };
  const html = columnasApiladasHTML({ series: SERIES, otras, drillNivel: "empresa" });
  assert.equal((html.match(/data-evolucion-drill-nivel="empresa"/g) || []).length, 3);
  assert.match(html, /Otras \(3\)/);
  assert.match(html, /class="apiladas-tramo serie-otras" style="flex-grow: 5" data-tooltip="[^"]*">/);
});

test("columnasApiladasHTML: sin drillNivel ningún tramo es clickeable", () => {
  assert.doesNotMatch(columnasApiladasHTML({ series: SERIES }), /data-evolucion-drill/);
});

test("columnasApiladasHTML: una serie oculta sale del apilado y de la escala, pero sigue en la leyenda", () => {
  const html = columnasApiladasHTML({ series: SERIES, ocultas: new Set(["A"]) });
  assert.doesNotMatch(html, /Empresa A · Enero/);
  assert.match(html, /apiladas-total">10</);
  assert.match(html, /height: 100%/, "con A oculta, el tope es enero = 10");
  assert.match(html, /data-evolucion-serie="A" aria-pressed="false"/);
  assert.match(html, /data-evolucion-serie="B" aria-pressed="true"/);
});

test("columnasApiladasHTML: los nombres se escapan en tooltip, drill y leyenda", () => {
  const html = columnasApiladasHTML({ series: [{ clave: "<x>", nombre: "<b>x</b>", total: 1, meses: mesesCon([[0, 1]]) }], drillNivel: "sector" });
  assert.doesNotMatch(html, /<b>x<\/b>|"<x>"/);
  assert.match(html, /&lt;b&gt;/);
});

test("columnasApiladasHTML: sin datos muestra el estado vacío y no divide por cero", () => {
  const html = columnasApiladasHTML({ series: [] });
  assert.match(html, /No hay tareas/);
  assert.doesNotMatch(columnasApiladasHTML({ series: [{ clave: "A", nombre: "A", total: 0, meses: Array(12).fill(0) }] }), /NaN/);
});

test("columnasApiladasHTML: todas las series ocultas deja el gráfico en cero sin NaN y la leyenda para volver a prenderlas", () => {
  const html = columnasApiladasHTML({ series: SERIES, ocultas: new Set(["A", "B"]) });
  assert.doesNotMatch(html, /NaN|Infinity/);
  assert.match(html, /data-evolucion-serie="A"/);
  assert.equal(CLAVE_OTRAS, "__otras__");
});

test("sparklineSVG: con etiquetaPunto cada punto con dato tiene su blanco de hover con período y valor", () => {
  const svg = sparklineSVG({
    serie: [{ porcentaje: 50, n: "Enero" }, { porcentaje: null, n: "Febrero" }, { porcentaje: 80, n: "Marzo" }],
    etiquetaPunto: (p) => p.n,
  });
  assert.equal((svg.match(/class="sparkline-blanco"/g) || []).length, 2);
  assert.match(svg, /<title>Enero: 50%<\/title>/);
  assert.doesNotMatch(svg, /Febrero/, "un período sin datos no se dibuja ni se nombra");
});

test("sparklineSVG: sin etiquetaPunto no agrega blancos (los callers viejos no cambian)", () => {
  assert.doesNotMatch(sparklineSVG({ serie: [{ porcentaje: 50 }, { porcentaje: 60 }] }), /sparkline-blanco/);
});

test("histogramaHTML: el tono de un bin se refleja en su columna; sin tono queda neutra", () => {
  const html = histogramaHTML({ bins: [{ etiqueta: "a", cantidad: 1 }, { etiqueta: "b", cantidad: 2, tono: "bajo" }] });
  assert.match(html, /class="histo-barra histo-barra--bajo"/);
  assert.match(html, /class="histo-barra" /);
});


// --- formatCompacto (ejes y etiquetas de montos en Gs) ----------------------------------------

test("formatCompacto: miles, millones y miles de millones con coma decimal", () => {
  assert.equal(formatCompacto(0), "0");
  assert.equal(formatCompacto(950), "950");
  assert.equal(formatCompacto(45000), "45 mil");
  assert.equal(formatCompacto(38660115), "38,7 M");
  assert.equal(formatCompacto(40000000), "40 M");
  assert.equal(formatCompacto(1052073927), "1,1 mil M");
});

// --- columnasApiladasHTML: opciones de la vista Magnitud ------------------------------------

test("columnasApiladasHTML: `clase` por serie pisa el color por posicion", () => {
  const html = columnasApiladasHTML({ series: [
    { clave: "f", nombre: "Faltante", total: 5, clase: "serie-4", meses: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  ] });
  assert.match(html, /apiladas-tramo serie-4/);
  assert.doesNotMatch(html, /apiladas-tramo serie-1/);
});

test("columnasApiladasHTML: con leyendaInteractiva=false la leyenda no apaga series", () => {
  // La leyenda de Evolucion es un boton con data-evolucion-serie, cableado a state.evolucionOcultas:
  // fuera de Evolucion ese handler apagaria una serie de OTRO grafico.
  const html = columnasApiladasHTML({ leyendaInteractiva: false, series: [
    { clave: "f", nombre: "Faltante", total: 5, meses: [5, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  ] });
  assert.doesNotMatch(html, /data-evolucion-serie/);
  assert.match(html, /apiladas-leyenda-item/);
});

test("columnasApiladasHTML: `formatear` se usa en ejes, totales y leyenda", () => {
  const html = columnasApiladasHTML({ formatear: formatCompacto, unidad: "Gs", unidadSingular: "Gs", series: [
    { clave: "f", nombre: "Faltante", total: 38660115, meses: [38660115, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  ] });
  assert.match(html, /<span class="apiladas-total">38,7 M<\/span>/);
  assert.match(html, /<strong>38,7 M<\/strong>/);
  // El tooltip conserva el monto exacto: la forma compacta es para que entre, no para leerlo.
  assert.match(html, /38\.660\.115 Gs/);
});

// --- barrasDivergentesHTML (faltante a la izquierda, sobrante a la derecha) ----------------

const LADOS = {
  izquierda: { clave: "gs_faltante", etiqueta: "Faltante", clase: "serie-4" },
  derecha: { clave: "gs_sobrante", etiqueta: "Sobrante", clase: "serie-1" },
};
const filaDiv = (clave, f, s) => ({ clave, valores: { gs_faltante: f, gs_sobrante: s }, total: f + s, eventos: 2 });

test("barrasDivergentesHTML: los dos lados comparten la escala del mayor valor de cualquier lado", () => {
  const html = barrasDivergentesHTML([filaDiv("A", 1000, 250), filaDiv("B", 0, 500)], { ...LADOS, idPrefijo: "dv" });
  assert.match(html, /serie-4" style="width: 100%"/);
  assert.match(html, /serie-1" style="width: 25%"/);
  assert.match(html, /serie-1" style="width: 50%"/);
});

test("barrasDivergentesHTML: un lado en cero no dibuja barra ni valor", () => {
  const html = barrasDivergentesHTML([filaDiv("B", 0, 500)], { ...LADOS, idPrefijo: "dv" });
  assert.doesNotMatch(html, /serie-4" style/);
});

test("barrasDivergentesHTML: el tooltip lleva los dos montos exactos y la fila filtra por su clave", () => {
  const html = barrasDivergentesHTML([filaDiv("BOX <SAN> JOSE", 37975650, 19566144)], {
    ...LADOS, idPrefijo: "dv", filtroCampo: "sucursal_clave",
  });
  assert.match(html, /Faltante 37\.975\.650 · Sobrante 19\.566\.144/);
  assert.match(html, /data-filtro-campo="sucursal_clave" data-filtro-valor="BOX &lt;SAN&gt; JOSE"/);
  assert.match(html, /role="button" tabindex="0"/);
});

test("barrasDivergentesHTML: la leyenda nombra los dos lados (la identidad nunca es solo color)", () => {
  const html = barrasDivergentesHTML([filaDiv("A", 1, 1)], { ...LADOS, idPrefijo: "dv" });
  assert.match(html, /Faltante/);
  assert.match(html, /Sobrante/);
});

test("barrasDivergentesHTML: etiqueta propia por fila y marca la fila activa", () => {
  const html = barrasDivergentesHTML([filaDiv(130, 5, 0)], {
    ...LADOS, idPrefijo: "dv", filtroCampo: "cod", valorActivo: "130", etiquetaDe: (f) => `T${f.clave} Conteo`,
  });
  assert.match(html, /T130 Conteo/);
  assert.match(html, /divergente-fila--activa/);
});

test("barrasDivergentesHTML: sin filas devuelve cadena vacia (el caller muestra el estado vacio)", () => {
  assert.equal(barrasDivergentesHTML([], { ...LADOS, idPrefijo: "dv" }), "");
});

test("indicadorDeltaHTML compacto: solo la cifra, con la referencia completa en el title", () => {
  const html = indicadorDeltaHTML({ deltaPuntos: 35, compacto: true });
  assert.match(html, /\+35 pts<\/span>$/);
  assert.match(html, /title="\+35 pts vs\. período anterior"/);
  assert.match(indicadorDeltaHTML({ deltaPuntos: 0, compacto: true }), /Sin cambio<\/span>$/);
});

const TENDENCIA = {
  serie: [
    { ancla: "2026-10-01", ventana: "mes", porcentaje: null },
    { ancla: "2026-11-01", ventana: "mes", porcentaje: 69 },
    { ancla: "2026-12-01", ventana: "mes", porcentaje: 82 },
  ],
  anclaActual: "2026-12-01", claseActual: "badge-alto",
  etiquetaPunto: (p) => `P ${p.ancla}`, etiquetaCorta: (p) => p.ancla.slice(5, 7),
};

test("tendenciaColumnasHTML: un período sin datos es un hueco, no una columna en 0 ni un botón", () => {
  const html = tendenciaColumnasHTML(TENDENCIA);
  assert.equal((html.match(/<button/g) || []).length, 2);
  assert.match(html, /P 2026-10-01: sin datos/);
  assert.doesNotMatch(html, /height: 0%/);
});

test("tendenciaColumnasHTML: solo el período en pantalla lleva color de estado, y cada columna sabe a dónde lleva", () => {
  const html = tendenciaColumnasHTML(TENDENCIA);
  assert.equal((html.match(/badge-alto/g) || []).length, 1);
  assert.match(html, /tendencia-col--actual badge-alto" data-clave="mes:2026-12-01" data-ir-ancla="2026-12-01" data-ir-ventana="mes"/);
  // En la ventana Año ninguna es la actual.
  assert.doesNotMatch(tendenciaColumnasHTML({ ...TENDENCIA, anclaActual: null }), /--actual/);
});
