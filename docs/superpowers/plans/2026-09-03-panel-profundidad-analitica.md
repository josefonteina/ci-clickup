# Panel de Control: profundidad analítica — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el panel deje de responder solo *"¿cuánto por ciento?"* y responda además si un problema se repite, si el dato está bien cargado, cuándo se cierra y contra qué objetivo.

**Architecture:** Todo del lado del cliente. La lógica nueva son funciones **puras** en `panel/js/metrics.js` (testeables con `node --test`, sin jsdom), primitivas de dibujo en `panel/js/charts.js`, un render nuevo aislado en `panel/js/calidad.js` (precedente: `ejecutivo.js`), y el estado de vista en `panel/js/state.js` serializado al hash de la URL. Ningún render toca `document`: solo escriben `container.innerHTML`, que es lo que permite testearlos con `const container = {}`.

**Tech Stack:** JS ES modules sin dependencias, `node --test` + `node:assert/strict`, CSS con tokens propios, Python 3 (`http.server`) en `panel/api/chat.py`, pytest.

**Spec:** `docs/superpowers/specs/2026-09-03-panel-profundidad-analitica-design.md`

## Global Constraints

- **No modificar `anomaliasDe`, `tareasBajaFrecuencia`, `calcularCumplimiento`, `agruparYCalcular`, `isCumplida`, `isResuelta`, `filtrarPorVentana` ni `filtrarPorVentanaSinFrecuencia`.** Ningún porcentaje ya publicado cambia con este plan. Los 473 tests existentes deben seguir pasando sin editarse (excepto los dos que afirman el literal de 6 pestañas, Task 5).
- **Cero cambios** en scripts Python de ClickUp, en el shape del snapshot, en Upstash y en los workflows. Única excepción: `panel/api/chat.py` y `tests/test_panel_chat.py`.
- **Ninguna función de render toca `document`.** Solo `container.innerHTML`.
- **Todo texto libre que venga del Excel o de ClickUp se interpola con `escapeHtml`** (nombre, área, criterio, comentario, responsable, sector, valor de filtro). Ya hay un criterio real en producción con `<`, `>`, `&` y `"`.
- **Todo elemento nuevo que se togglee con `hidden` necesita su regla explícita `display: none`** en `styles.css`. Los estilos de autor le ganan siempre al default del user-agent (ya pasó con `.skeleton` y `.multiselect-panel`).
- Umbral de objetivo: **80** (constante `OBJETIVO_PCT`, el umbral `alto` de `clasificar`).
- Tope de la tira de ocurrencias: **24** períodos.
- Bins del histograma de cierre, exactos: `≤ −8`, `−7 a −1`, `0`, `+1 a +7`, `+8 a +30`, `> +30`.
- Correr `npm test` desde `panel/` (no desde la raíz). Correr pytest desde la raíz.
- Mensajes de commit en español, sin acentos en el subject (consistente con el historial del repo).

## File Structure

| Archivo | Responsabilidad | Tasks |
|---|---|---|
| `panel/js/metrics.js` | + `agruparAnomalias`, `inconsistenciasDeCarga`, `resumenInconsistencias`, `histogramaCierre` | 1, 3, 6 |
| `panel/js/charts.js` | + `tiraOcurrenciasSVG`, `histogramaHTML`, `OBJETIVO_PCT`; `barraHorizontalHTML` y `sparklineSVG` ganan `conObjetivo` | 2, 6, 8 |
| `panel/js/calidad.js` | **nuevo** — render de la 7ª pestaña | 4 |
| `panel/js/vistas.js` | **nuevo** — vistas guardadas (puras + envoltorio de `localStorage`) | 10 |
| `panel/js/render.js` | Anomalías agrupadas; Desglose con sparkline y `tipo` | 2, 7, 9 |
| `panel/js/ejecutivo.js` | + tile de Calidad, + histograma de cierre | 6 |
| `panel/js/state.js` | `TABS` += `calidad`; `AGRUPACIONES` += `tipo`; estado nuevo serializado | 2, 5, 9 |
| `panel/js/app.js` | wiring: rama `calidad`, toggle de Anomalías, tabla de Calidad, vistas | 2, 5, 10 |
| `panel/js/atajos.js` | `PESTANAS` += Calidad; ítems de vista y acción en la paleta | 5, 10 |
| `panel/index.html` | `<button data-tab="calidad">`; diálogo de ayuda `1…7` | 5 |
| `panel/styles.css` | tira, histograma, marca de objetivo, donut draw-on, print | 2, 6, 8, 11 |
| `panel/fixtures/generar-demo.mjs` | casos de inconsistencia de carga para QA local | 11 |
| `panel/api/chat.py` | 7 pestañas; `tipo` en enums | 5, 9 |
| `tests/test_panel_chat.py` | 7 pestañas; `tipo` en enums | 5, 9 |

---

### Task 1: `agruparAnomalias` — el modelo issue

**Files:**
- Modify: `panel/js/metrics.js` (agregar al final)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `anomaliasDe(instancias)` ya existente en `metrics.js` (no se modifica).
- Produces:
  ```
  agruparAnomalias(instancias, { topeTira = 24 } = {}) -> Issue[]
  Issue = { empresa, sucursal, sector_lista, cod, nombre, area, frecuencia, criterio,
            responsable, ocurrencias, primera, ultima, ultimaEvidencia, ultimoComentario,
            tira: [{ periodo, start_date, tuvo }], racha }
  ```

- [ ] **Step 1: Escribir los tests que fallan**

Agregar `agruparAnomalias` al import de `./metrics.js` que ya está al inicio de `panel/js/metrics.test.js`, y estos tests al final del archivo:

```js
function instConCriterios(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC1", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo: "Semana 1 2026", responsable: "R1",
    start_date: "2026-01-05T00:00:00Z", due_date: "2026-01-11T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-01-10T00:00:00Z",
    resultado: "CON ANOMALÍAS", comentario: "", criterios: [],
    ...over,
  };
}
const conAnomalia = (criterio, over) => instConCriterios({
  criterios: [{ criterio, resuelto: true, evidencia: 3 }], ...over,
});
const limpia = (criterio, over) => instConCriterios({
  criterios: [{ criterio, resuelto: false, evidencia: null }],
  resultado: "SIN ANOMALÍAS", ...over,
});

test("agruparAnomalias: agrupa por empresa+sucursal+cod+criterio y cuenta ocurrencias", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Sobrante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.equal(issues.length, 2);
  assert.equal(issues[0].criterio, "Faltante");
  assert.equal(issues[0].ocurrencias, 2);
  assert.equal(issues[1].ocurrencias, 1);
});

test("agruparAnomalias: la misma tarea en otra sucursal es otro issue", () => {
  const issues = agruparAnomalias([
    conAnomalia("Faltante", { sucursal: "S1" }),
    conAnomalia("Faltante", { sucursal: "S2" }),
  ]);
  assert.equal(issues.length, 2);
});

test("agruparAnomalias: 'Sin anomalías' nunca genera un issue", () => {
  assert.deepEqual(agruparAnomalias([conAnomalia("Sin anomalías")]), []);
});

test("agruparAnomalias: primera y ultima son el start_date min y max", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.equal(iss.primera, "2026-01-05T00:00:00Z");
  assert.equal(iss.ultima, "2026-01-12T00:00:00Z");
});

test("agruparAnomalias: evidencia, comentario y responsable son los de la ocurrencia mas reciente", () => {
  const [iss] = agruparAnomalias([
    instConCriterios({ start_date: "2026-01-05T00:00:00Z", comentario: "viejo", responsable: "Ana",
      criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 1 }] }),
    instConCriterios({ start_date: "2026-01-12T00:00:00Z", comentario: "nuevo", responsable: "Luis",
      criterios: [{ criterio: "Faltante", resuelto: true, evidencia: 9 }] }),
  ]);
  assert.equal(iss.ultimaEvidencia, 9);
  assert.equal(iss.ultimoComentario, "nuevo");
  assert.equal(iss.responsable, "Luis");
});

test("agruparAnomalias: la tira incluye las ejecuciones limpias, para distinguir 2 de 2 de 2 de 40", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
  ]);
  assert.deepEqual(iss.tira.map((c) => c.tuvo), [true, false, true]);
  assert.deepEqual(iss.tira.map((c) => c.periodo), ["S1", "S2", "S3"]);
  assert.equal(iss.ocurrencias, 2);
});

test("agruparAnomalias: la tira se ordena por start_date, no por orden de llegada", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
  ]);
  assert.deepEqual(iss.tira.map((c) => c.periodo), ["S1", "S3"]);
});

test("agruparAnomalias: racha son las ocurrencias consecutivas al final de la tira", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S3", start_date: "2026-01-19T00:00:00Z" }),
    conAnomalia("Faltante", { periodo: "S4", start_date: "2026-01-26T00:00:00Z" }),
  ]);
  assert.equal(iss.racha, 2);
});

test("agruparAnomalias: racha 0 si la ultima ejecucion salio limpia", () => {
  const [iss] = agruparAnomalias([
    conAnomalia("Faltante", { periodo: "S1", start_date: "2026-01-05T00:00:00Z" }),
    limpia("Faltante", { periodo: "S2", start_date: "2026-01-12T00:00:00Z" }),
  ]);
  assert.equal(iss.racha, 0);
});

test("agruparAnomalias: la tira se recorta al tope pero ocurrencias y racha son del total", () => {
  const instancias = [];
  for (let n = 1; n <= 30; n++) {
    instancias.push(conAnomalia("Faltante", {
      periodo: `D${n}`,
      start_date: `2026-01-${String(n).padStart(2, "0")}T00:00:00Z`,
    }));
  }
  const [iss] = agruparAnomalias(instancias, { topeTira: 24 });
  assert.equal(iss.tira.length, 24);
  assert.equal(iss.tira[0].periodo, "D7");
  assert.equal(iss.ocurrencias, 30);
  assert.equal(iss.racha, 30);
});

test("agruparAnomalias: ordena por ocurrencias desc y desempata por ultima desc", () => {
  const issues = agruparAnomalias([
    conAnomalia("Pocas", { start_date: "2026-03-01T00:00:00Z", periodo: "M3" }),
    conAnomalia("Muchas", { start_date: "2026-01-05T00:00:00Z", periodo: "M1" }),
    conAnomalia("Muchas", { start_date: "2026-02-05T00:00:00Z", periodo: "M2" }),
  ]);
  assert.deepEqual(issues.map((i) => i.criterio), ["Muchas", "Pocas"]);
});

test("agruparAnomalias: sin instancias devuelve lista vacia", () => {
  assert.deepEqual(agruparAnomalias([]), []);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "agruparAnomalias|fail"`
Expected: FAIL — `agruparAnomalias is not a function` / `not defined`.

- [ ] **Step 3: Implementar**

Agregar al final de `panel/js/metrics.js`:

```js
// Modelo "issue" de anomalias (patron Sentry: no se listan eventos, se listan problemas con
// primera vez / ultima vez / ocurrencias). Un issue es la clave (empresa, sucursal, cod,
// criterio): en el snapshot real las 463 filas de anomalia son 319 problemas distintos, y 79 de
// ellos se repiten -- eso es lo que una tabla plana no deja ver.
//
// NO modifica anomaliasDe: sigue siendo la fuente de las filas y del conteo publicado.
export function agruparAnomalias(instancias, { topeTira = 24 } = {}) {
  // Todas las instancias por tarea+sucursal, ordenadas: la tira necesita las ejecuciones
  // LIMPIAS tambien, porque sin ellas no se distingue "fallo 3 de 3" de "fallo 3 de 40".
  const porTarea = new Map();
  for (const i of instancias) {
    const clave = `${i.empresa}|${i.sucursal}|${i.cod}`;
    if (!porTarea.has(clave)) porTarea.set(clave, []);
    porTarea.get(clave).push(i);
  }
  for (const lista of porTarea.values()) {
    lista.sort((a, b) => String(a.start_date).localeCompare(String(b.start_date)));
  }

  const issues = new Map();
  for (const a of anomaliasDe(instancias)) {
    const clave = `${a.empresa}|${a.sucursal}|${a.cod}|${a.criterio}`;
    if (!issues.has(clave)) {
      issues.set(clave, {
        empresa: a.empresa, sucursal: a.sucursal, sector_lista: a.sector_lista ?? "",
        cod: a.cod, nombre: a.nombre, area: a.area ?? "", frecuencia: a.frecuencia ?? "",
        criterio: a.criterio, responsable: a.responsable ?? "",
        ocurrencias: 0, primera: null, ultima: null,
        ultimaEvidencia: null, ultimoComentario: "", tira: [], racha: 0,
      });
    }
    const iss = issues.get(clave);
    iss.ocurrencias++;
    if (iss.primera === null || String(a.start_date) < String(iss.primera)) iss.primera = a.start_date;
    if (iss.ultima === null || String(a.start_date) > String(iss.ultima)) {
      iss.ultima = a.start_date;
      iss.ultimaEvidencia = a.evidencia ?? null;
      iss.ultimoComentario = a.comentario ?? "";
      iss.responsable = a.responsable ?? "";
    }
  }

  for (const iss of issues.values()) {
    const todas = porTarea.get(`${iss.empresa}|${iss.sucursal}|${iss.cod}`) ?? [];
    const completa = todas.map((i) => ({
      periodo: i.periodo,
      start_date: i.start_date,
      tuvo: (i.criterios || []).some((c) => c.resuelto && c.criterio === iss.criterio),
    }));
    // La racha se calcula sobre la tira COMPLETA, antes de recortarla: es el numero, no el dibujo.
    let racha = 0;
    for (let n = completa.length - 1; n >= 0 && completa[n].tuvo; n--) racha++;
    iss.racha = racha;
    iss.tira = completa.slice(-topeTira);
  }

  return [...issues.values()].sort((a, b) =>
    b.ocurrencias - a.ocurrencias || String(b.ultima).localeCompare(String(a.ultima)));
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, 473 + 12 = **485 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): agruparAnomalias, el modelo issue de las anomalias"
```

---

### Task 2: Anomalías agrupadas — tira de ocurrencias, toggle y render

**Files:**
- Modify: `panel/js/charts.js`, `panel/js/render.js:349-424` (`renderAnomalias`), `panel/js/state.js`, `panel/js/app.js`, `panel/styles.css`
- Test: `panel/js/charts.test.js`, `panel/js/render.test.js`, `panel/js/state.test.js`

**Interfaces:**
- Consumes: `agruparAnomalias` (Task 1); `escapeHtml`, `formatEvidencia` de `charts.js`.
- Produces: `tiraOcurrenciasSVG({ tira, alto, ladoCelda, separacion }) -> string`; `state.anomaliasModo ∈ {"agrupadas","detalle"}` (clave de hash `am`); `renderAnomalias(container, instances, { ..., modo })`.

- [ ] **Step 1: Escribir los tests que fallan**

En `panel/js/charts.test.js` (agregar `tiraOcurrenciasSVG` al import):

```js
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
```

En `panel/js/state.test.js`:

```js
test("serializarEstado: anomaliasModo viaja en el hash solo si no es el default", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  assert.doesNotMatch(serializarEstado(base), /am=/);
  assert.match(serializarEstado({ ...base, anomaliasModo: "detalle" }), /am=detalle/);
});

test("deserializarEstado: anomaliasModo invalido cae al default agrupadas", () => {
  assert.equal(deserializarEstado("am=cualquiera").anomaliasModo, "agrupadas");
  assert.equal(deserializarEstado("am=detalle").anomaliasModo, "detalle");
});
```

En `panel/js/render.test.js`:

```js
test("renderAnomalias: en modo agrupadas muestra una fila por issue con ocurrencias y racha", () => {
  const container = {};
  const inst = (periodo, start, tuvo) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 55, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Semanal", periodo, responsable: "R1",
    start_date: start, due_date: start, status_type: "closed", status: "ejecutado",
    date_closed: start, comentario: "", resultado: tuvo ? "CON ANOMALÍAS" : "SIN ANOMALÍAS",
    criterios: [{ criterio: "Faltante", resuelto: tuvo, evidencia: tuvo ? 4 : null }],
  });
  renderAnomalias(container, [
    inst("S1", "2026-08-03T00:00:00Z", true),
    inst("S2", "2026-08-10T00:00:00Z", true),
  ], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
       filtros: [], orden: null, busqueda: "", modo: "agrupadas" });
  assert.match(container.innerHTML, /class="tira"/);
  assert.match(container.innerHTML, /Faltante/);
  assert.doesNotMatch(container.innerHTML, /NaN/);
});

test("renderAnomalias: en modo detalle sigue mostrando la tabla fila por anomalia", () => {
  const container = {};
  renderAnomalias(container, [], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    filtros: [], orden: null, busqueda: "", modo: "detalle" });
  assert.match(container.innerHTML, /No hay anomalías para esta selección/);
});

test("renderAnomalias: el toggle marca el modo activo", () => {
  const container = {};
  renderAnomalias(container, [], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    filtros: [], orden: null, busqueda: "", modo: "detalle" });
  assert.match(container.innerHTML, /data-anomalias-modo="detalle"[^>]*class="[^"]*toggle-activo|toggle-activo[^"]*"[^>]*data-anomalias-modo="detalle"/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -cE "^not ok|fail [1-9]"`
Expected: fallan los 9 nuevos (`tiraOcurrenciasSVG is not a function`, `am=` ausente, `class="tira"` ausente).

- [ ] **Step 3: Implementar**

En `panel/js/charts.js`, agregar al final:

```js
// Tira de ocurrencias: una celda por periodo, marcada donde hubo anomalia. Patron del
// contribution graph de GitHub -- y NO un sparkline a proposito: el dato es binario (tuvo o no
// tuvo), y una linea implicaria una interpolacion entre periodos que no existe.
export function tiraOcurrenciasSVG({ tira, alto = 14, ladoCelda = 8, separacion = 2 }) {
  if (!tira || tira.length === 0) return "";
  const paso = ladoCelda + separacion;
  const ancho = tira.length * paso - separacion;
  const y = (alto - ladoCelda) / 2;
  const celdas = tira.map((c, i) => {
    const titulo = escapeHtml(`${c.periodo}: ${c.tuvo ? "con anomalía" : "sin anomalía"}`);
    return `<rect class="tira-celda${c.tuvo ? " tira-celda--anomalia" : ""}" x="${i * paso}" y="${y}" width="${ladoCelda}" height="${ladoCelda}" rx="1.5"><title>${titulo}</title></rect>`;
  }).join("");
  const conAnomalia = tira.filter((c) => c.tuvo).length;
  return `<svg class="tira" viewBox="0 0 ${ancho} ${alto}" width="${ancho}" height="${alto}" role="img" aria-label="${conAnomalia} de las últimas ${tira.length} ejecuciones con anomalía">${celdas}</svg>`;
}
```

En `panel/js/state.js`:
1. Agregar después de `MODOS_EJECUTIVO`: `export const MODOS_ANOMALIAS = ["agrupadas", "detalle"];`
2. En `CAMPOS_VISTA`, agregar `"anomaliasModo"` junto a `"anomaliasFiltros"`.
3. En `CLAVES_SIMPLES`, agregar `anomaliasModo: "am",`.
4. En `crearEstadoInicial`, agregar `anomaliasModo: "agrupadas",`.
5. En `deserializarEstado`, después de la línea de `ejecutivoEmpresa`:
   `estado.anomaliasModo = unoDe(leer("am", defaults.anomaliasModo), MODOS_ANOMALIAS, defaults.anomaliasModo);`

En `panel/js/render.js`:
1. Sumar `agruparAnomalias` al import de `./metrics.js` y `tiraOcurrenciasSVG` al de `./charts.js`.
2. Agregar antes de `renderAnomalias`:

```js
function toggleAnomaliasModoHTML(modo) {
  const btn = (valor, texto) =>
    `<button type="button" class="toggle-btn${modo === valor ? " toggle-activo" : ""}" data-anomalias-modo="${valor}">${texto}</button>`;
  return `<div class="toggle" id="toggle-anomalias-modo" role="group" aria-label="Vista de anomalías">
    ${btn("agrupadas", "Agrupadas")}${btn("detalle", "Detalle")}
  </div>`;
}

// Una fila por issue. La racha es lo que convierte la fila en accionable: "5 ejecuciones
// seguidas con anomalia" es un control roto, no un incidente.
function filaIssueHTML(iss) {
  const racha = iss.racha >= 2
    ? `<span class="badge-bajo issue-racha">${iss.racha} seguidas</span>`
    : "";
  return `<tr>
    <td>${escapeHtml(iss.empresa)}</td>
    <td>${escapeHtml(iss.sucursal)}</td>
    <td>Tarea ${iss.cod}: ${escapeHtml(iss.nombre)}</td>
    <td>${escapeHtml(iss.criterio)}</td>
    <td class="celda-tira">${tiraOcurrenciasSVG({ tira: iss.tira })}</td>
    <td><strong>${iss.ocurrencias}</strong> ${racha}</td>
    <td>${formatFechaVencimiento(iss.primera)}</td>
    <td>${formatFechaVencimiento(iss.ultima)}</td>
    <td>${formatEvidencia(iss.ultimaEvidencia)}</td>
    <td>${escapeHtml(iss.responsable)}</td>
    <td class="comentario-celda" data-toggle-comentario role="button" tabindex="0">${escapeHtml(iss.ultimoComentario)}</td>
  </tr>`;
}
```

3. Cambiar la firma a `export function renderAnomalias(container, instances, { ventana, anio, mes, fecha, filtros, orden, busqueda, modo = "agrupadas" })`.
4. Dentro, después de `let anomalias = aplicarFiltros(anomaliasBase, filtrosReales);` y de los bloques de `busqueda`/`orden`, calcular los issues sobre las **mismas** instancias ya recortadas por período y filtros, para que el toggle no cambie el universo:

```js
  // Los issues se derivan de las instancias ya recortadas por periodo, y despues se filtran por
  // los mismos chips: asi el toggle cambia la AGRUPACION, no el conjunto de datos.
  const issuesTodos = agruparAnomalias(filtradas);
  let issues = filtrosReales.reduce(
    (acc, f) => acc.filter((i) => String(i[f.campo]) === String(f.valor)), issuesTodos);
  if (busqueda) {
    const q = busqueda.toLowerCase();
    issues = issues.filter((i) =>
      String(i.cod).includes(q) || i.nombre.toLowerCase().includes(q) || i.criterio.toLowerCase().includes(q));
  }
```

5. En el template, insertar `${toggleAnomaliasModoHTML(modo)}` como primer elemento (antes de los chips), y envolver la sección `<h3>Detalle</h3>` + buscador + tabla así:

```js
    <h3>${modo === "agrupadas" ? "Problemas recurrentes" : "Detalle"}</h3>
    <input type="search" id="anomalias-buscador" placeholder="Buscar por código, nombre o criterio" value="${escapeHtml(busqueda ?? "")}" />
    ${modo === "agrupadas"
      ? (issues.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
        <div class="tabla-scroll"><table><thead><tr>
          <th scope="col">Empresa</th><th scope="col">Sucursal</th><th scope="col">Tarea</th>
          <th scope="col">Criterio</th><th scope="col">Últimas ejecuciones</th>
          <th scope="col">Ocurrencias</th><th scope="col">Primera</th><th scope="col">Última</th>
          <th scope="col">Últ. evidencia</th><th scope="col">Responsable</th><th scope="col">Comentario</th>
        </tr></thead><tbody>${issues.map(filaIssueHTML).join("")}</tbody></table></div>`)
      : (/* la tabla de detalle que ya existe, sin cambios */ "")}
```

**Importante:** el bloque de detalle es exactamente el que hoy está en el archivo (encabezados ordenables + `anomalias.map(...)`); moverlo dentro del ternario, sin editarlo. Los encabezados de la tabla agrupada **no** son ordenables a propósito: el orden es por ocurrencias, que es el que responde la pregunta de la vista.

En `panel/js/app.js`:
1. En `renderizarTab`, rama `anomalias`, pasar `modo: state.anomaliasModo` junto a los demás.
2. En el handler de click delegado del `main` (donde ya viven `data-agrupar-por` y `data-ejecutivo-modo`), agregar antes de los otros:

```js
    const modoAnomaliasEl = e.target.closest("[data-anomalias-modo]");
    if (modoAnomaliasEl) {
      state.anomaliasModo = modoAnomaliasEl.dataset.anomaliasModo;
      rerender();
      return;
    }
```

En `panel/styles.css`:

```css
/* Tira de ocurrencias (patron contribution graph). Las celdas limpias son el borde, no el
   fondo: con fondo, 24 celdas limpias pesan visualmente mas que 2 con anomalia. */
.tira { display: block; }
.tira-celda { fill: var(--color-borde); }
.tira-celda--anomalia { fill: var(--color-bajo); }
.celda-tira { white-space: nowrap; }
.issue-racha { font-size: var(--txt-xs); font-weight: 700; margin-left: var(--sp-1); }
```

Y dentro del bloque `@media print`, agregar:

```css
  /* En papel el color no llega: la celda con anomalia pasa a relleno negro y la limpia a borde. */
  .tira-celda { fill: #fff; stroke: #999; stroke-width: 0.5; }
  .tira-celda--anomalia { fill: #000; stroke: #000; }
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **494 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js panel/js/render.js panel/js/render.test.js \
        panel/js/state.js panel/js/state.test.js panel/js/app.js panel/styles.css
git commit -m "feat(panel): anomalias agrupadas por problema, con tira de ocurrencias y racha"
```

---

### Task 3: `inconsistenciasDeCarga` y `resumenInconsistencias`

**Files:**
- Modify: `panel/js/metrics.js`
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Produces:
  ```
  inconsistenciasDeCarga(instancias) -> Fila[]
  Fila = { empresa, sucursal, sector_lista, cod, nombre, periodo, frecuencia, responsable,
           due_date, problema, declarado, criteriosTildados }
  problema ∈ "declara_con_sin_criterio" | "declara_sin_con_criterio" | "sin_resultado" | "sin_responsable"
  resumenInconsistencias(instancias) -> { declaraConSinCriterio, declaraSinConCriterio,
                                          sinResultado, sinResponsable, total }
  ```

- [ ] **Step 1: Escribir los tests que fallan**

Agregar ambos nombres al import de `metrics.test.js` y estos tests:

```js
function cerradaCon({ resultado, criterios, ...over }) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "Ana",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-30T00:00:00Z",
    resultado, criterios, comentario: "", ...over,
  };
}
const TILDADO = [{ criterio: "Faltante", resuelto: true, evidencia: 2 }];
const NADA_TILDADO = [{ criterio: "Faltante", resuelto: false, evidencia: null }];
const SOLO_SIN_ANOMALIAS = [{ criterio: "Sin anomalías", resuelto: true, evidencia: null }];

test("inconsistenciasDeCarga: declara CON ANOMALIAS y no tiene ningun criterio tildado", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO })]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
  assert.equal(filas[0].declarado, "CON ANOMALÍAS");
});

test("inconsistenciasDeCarga: tildar solo 'Sin anomalias' no alcanza para declarar CON ANOMALIAS", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "CON ANOMALÍAS", criterios: SOLO_SIN_ANOMALIAS })]);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
});

test("inconsistenciasDeCarga: declara SIN ANOMALIAS y si tiene un criterio tildado", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: TILDADO })]);
  assert.equal(filas[0].problema, "declara_sin_con_criterio");
  assert.deepEqual(filas[0].criteriosTildados, ["Faltante"]);
});

test("inconsistenciasDeCarga: cerrada sin cargar RESULTADO", () => {
  const filas = inconsistenciasDeCarga([cerradaCon({ resultado: "", criterios: NADA_TILDADO })]);
  assert.equal(filas[0].problema, "sin_resultado");
});

test("inconsistenciasDeCarga: una carga coherente no genera ninguna fila", () => {
  assert.deepEqual(inconsistenciasDeCarga([
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: TILDADO }),
  ]), []);
});

test("inconsistenciasDeCarga: NO EJECUTADO no cuenta como falta de RESULTADO", () => {
  const noEjecutada = cerradaCon({
    resultado: "", criterios: NADA_TILDADO,
    status_type: "done", status: "no ejecutado", date_closed: null,
  });
  assert.deepEqual(inconsistenciasDeCarga([noEjecutada]), []);
});

test("inconsistenciasDeCarga: una tarea abierta sin cerrar no se evalua por RESULTADO", () => {
  const abierta = cerradaCon({
    resultado: "", criterios: NADA_TILDADO,
    status_type: "open", status: "pendiente", date_closed: null,
  });
  assert.deepEqual(inconsistenciasDeCarga([abierta]), []);
});

test("inconsistenciasDeCarga: sin_responsable aplica tambien a las abiertas", () => {
  const abiertaSinAsignar = cerradaCon({
    resultado: "", criterios: NADA_TILDADO, responsable: "",
    status_type: "open", status: "pendiente", date_closed: null,
  });
  const filas = inconsistenciasDeCarga([abiertaSinAsignar]);
  assert.equal(filas.length, 1);
  assert.equal(filas[0].problema, "sin_responsable");
});

test("inconsistenciasDeCarga: una instancia con dos problemas genera dos filas", () => {
  const filas = inconsistenciasDeCarga([
    cerradaCon({ resultado: "", criterios: NADA_TILDADO, responsable: "   " }),
  ]);
  assert.deepEqual(filas.map((f) => f.problema).sort(), ["sin_resultado", "sin_responsable"]);
});

test("inconsistenciasDeCarga: el campo se llama 'problema', nunca 'tipo' (tipo ya es tipo de tarea)", () => {
  const filas = inconsistenciasDeCarga([
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO, tipo: "CAMPO" }),
  ]);
  assert.equal(filas[0].problema, "declara_con_sin_criterio");
  assert.equal(filas[0].tipo, undefined);
});

test("resumenInconsistencias: cuenta cada problema por separado y el total", () => {
  const r = resumenInconsistencias([
    cerradaCon({ resultado: "CON ANOMALÍAS", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: TILDADO }),
    cerradaCon({ resultado: "", criterios: NADA_TILDADO }),
    cerradaCon({ resultado: "SIN ANOMALÍAS", criterios: NADA_TILDADO, responsable: "" }),
  ]);
  assert.deepEqual(r, {
    declaraConSinCriterio: 1, declaraSinConCriterio: 1,
    sinResultado: 1, sinResponsable: 1, total: 4,
  });
});

test("resumenInconsistencias: sin instancias devuelve ceros, no null", () => {
  assert.deepEqual(resumenInconsistencias([]), {
    declaraConSinCriterio: 0, declaraSinConCriterio: 0,
    sinResultado: 0, sinResponsable: 0, total: 0,
  });
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "inconsistencias|resumenInconsistencias" | head -3`
Expected: FAIL — `inconsistenciasDeCarga is not a function`.

- [ ] **Step 3: Implementar**

Agregar al final de `panel/js/metrics.js`:

```js
// Inconsistencias entre el campo "5 RESULTADO" (dropdown) y el checklist CRITERIOS. El panel
// deriva las anomalias EXCLUSIVAMENTE del checklist (anomaliasDe), asi que un registro donde los
// dos no coinciden es una anomalia invisible o una anomalia que contradice al auditor. En el
// snapshot real de 2026-09-03: 53 del primer caso, 73 del segundo, 38 cerradas sin RESULTADO y
// 17 instancias sin ningun asignado.
//
// Esto NO cambia el conteo de anomalias del panel: son dos preguntas distintas (que se detecto /
// que esta mal cargado), mismo criterio que tareasBajaFrecuencia vs bajaFrecuenciaVencida.
const CRITERIO_SIN_ANOMALIAS = "Sin anomalías";
const DECLARA_CON = "CON ANOMALÍAS";
const DECLARA_SIN = "SIN ANOMALÍAS";

function criteriosTildadosDe(inst) {
  return (inst.criterios || [])
    .filter((c) => c.resuelto && c.criterio !== CRITERIO_SIN_ANOMALIAS)
    .map((c) => c.criterio);
}

export function inconsistenciasDeCarga(instancias) {
  const filas = [];
  const armar = (i, problema, declarado, tildados) => ({
    empresa: i.empresa, sucursal: i.sucursal, sector_lista: i.sector_lista ?? "",
    cod: i.cod, nombre: i.nombre, periodo: i.periodo, frecuencia: i.frecuencia ?? "",
    responsable: i.responsable ?? "", due_date: i.due_date ?? null,
    problema, declarado, criteriosTildados: tildados,
  });

  for (const i of instancias) {
    const tildados = criteriosTildadosDe(i);
    const declarado = String(i.resultado ?? "").trim();

    // Solo las EJECUTADO: una NO EJECUTADO (type "done") no tiene RESULTADO cargado por
    // definicion, y una abierta todavia no tiene por que tenerlo. Incluirlas daria ~500 falsos
    // positivos que ahogarian los 164 reales.
    if (i.status_type === "closed") {
      if (declarado === DECLARA_CON && tildados.length === 0) {
        filas.push(armar(i, "declara_con_sin_criterio", declarado, tildados));
      } else if (declarado === DECLARA_SIN && tildados.length > 0) {
        filas.push(armar(i, "declara_sin_con_criterio", declarado, tildados));
      } else if (declarado === "") {
        filas.push(armar(i, "sin_resultado", "", tildados));
      }
    }

    // Este si aplica a TODAS: una tarea abierta sin asignado es justo el caso accionable, y es el
    // sintoma del fallo silencioso de asignacion (assignees: [] sin error) que documenta CLAUDE.md.
    if (String(i.responsable ?? "").trim() === "") {
      filas.push(armar(i, "sin_responsable", declarado, tildados));
    }
  }
  return filas;
}

export function resumenInconsistencias(instancias) {
  const filas = inconsistenciasDeCarga(instancias);
  const cuenta = (p) => filas.reduce((n, f) => n + (f.problema === p ? 1 : 0), 0);
  return {
    declaraConSinCriterio: cuenta("declara_con_sin_criterio"),
    declaraSinConCriterio: cuenta("declara_sin_con_criterio"),
    sinResultado: cuenta("sin_resultado"),
    sinResponsable: cuenta("sin_responsable"),
    total: filas.length,
  };
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **507 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat(panel): deteccion de inconsistencias entre 5 RESULTADO y el checklist"
```

---

### Task 4: `calidad.js` — el render de la 7ª pestaña

**Files:**
- Create: `panel/js/calidad.js`, `panel/js/calidad.test.js`
- Modify: `panel/styles.css`

**Interfaces:**
- Consumes: `inconsistenciasDeCarga`, `resumenInconsistencias` (Task 3); `escapeHtml` de `charts.js`.
- Produces: `renderCalidad(container, instances, { orden, busqueda, filtroProblema }) -> void` (escribe `container.innerHTML`).

- [ ] **Step 1: Escribir los tests que fallan**

Crear `panel/js/calidad.test.js`:

```js
import { test } from "node:test";
import assert from "node:assert/strict";
import { renderCalidad } from "./calidad.js";

function cerrada(over) {
  return {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo de caja",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "Agosto 2026", responsable: "Ana",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-31T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-30T00:00:00Z",
    resultado: "SIN ANOMALÍAS", comentario: "",
    criterios: [{ criterio: "Faltante", resuelto: false, evidencia: null }],
    ...over,
  };
}
const OPCIONES = { orden: null, busqueda: "", filtroProblema: null };

test("renderCalidad: sin inconsistencias felicita en vez de mostrar una tabla vacia", () => {
  const container = {};
  renderCalidad(container, [cerrada({})], OPCIONES);
  assert.match(container.innerHTML, /No se detectaron problemas de carga/);
  assert.doesNotMatch(container.innerHTML, /<table/);
});

test("renderCalidad: los cuatro tiles muestran el conteo por problema", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "CON ANOMALÍAS" }),
    cerrada({ resultado: "" }),
    cerrada({ responsable: "" }),
  ], OPCIONES);
  assert.match(container.innerHTML, /data-calidad-problema="declara_con_sin_criterio"/);
  assert.match(container.innerHTML, /data-calidad-problema="sin_resultado"/);
  assert.match(container.innerHTML, /data-calidad-problema="sin_responsable"/);
  assert.match(container.innerHTML, /data-calidad-problema="declara_sin_con_criterio"/);
});

test("renderCalidad: filtroProblema acota la tabla a ese problema", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "CON ANOMALÍAS", cod: 11 }),
    cerrada({ resultado: "", cod: 22 }),
  ], { ...OPCIONES, filtroProblema: "sin_resultado" });
  assert.match(container.innerHTML, /Tarea 22/);
  assert.doesNotMatch(container.innerHTML, /Tarea 11/);
});

test("renderCalidad: el buscador filtra por codigo, nombre, sucursal y empresa", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "", cod: 11, sucursal: "CDE" }),
    cerrada({ resultado: "", cod: 22, sucursal: "MATRIZ" }),
  ], { ...OPCIONES, busqueda: "cde" });
  assert.match(container.innerHTML, /Tarea 11/);
  assert.doesNotMatch(container.innerHTML, /Tarea 22/);
});

test("renderCalidad: ordena por la columna pedida", () => {
  const container = {};
  renderCalidad(container, [
    cerrada({ resultado: "", cod: 99 }),
    cerrada({ resultado: "", cod: 11 }),
  ], { ...OPCIONES, orden: { campo: "cod", dir: "asc" } });
  assert.ok(container.innerHTML.indexOf("Tarea 11") < container.innerHTML.indexOf("Tarea 99"));
});

test("renderCalidad: escapa el texto libre del criterio y del nombre", () => {
  const container = {};
  renderCalidad(container, [cerrada({
    resultado: "SIN ANOMALÍAS", nombre: '<img src=x>',
    criterios: [{ criterio: 'Comprobante <sin> firma & "sello"', resuelto: true, evidencia: 1 }],
  })], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /<img src=x>/);
  assert.match(container.innerHTML, /&lt;sin&gt;/);
});

test("renderCalidad: cada problema tiene una explicacion, no solo su codigo interno", () => {
  const container = {};
  renderCalidad(container, [cerrada({ resultado: "CON ANOMALÍAS" })], OPCIONES);
  assert.doesNotMatch(container.innerHTML, /declara_con_sin_criterio<\/td>/);
  assert.match(container.innerHTML, /Declara CON ANOMALÍAS/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "Cannot find module|renderCalidad" | head -3`
Expected: FAIL — `Cannot find module './calidad.js'`.

- [ ] **Step 3: Implementar**

Crear `panel/js/calidad.js`:

```js
// panel/js/calidad.js
// Pestaña Calidad: los registros donde el campo "5 RESULTADO" y el checklist CRITERIOS no
// coinciden, mas los que quedaron sin responsable. No son anomalias -- son registros mal
// cargados, y cada uno hay que ir a corregirlo a ClickUp.
//
// Vive aparte de render.js (que ya concentra cinco renders) siguiendo el precedente de
// ejecutivo.js. Igual que el resto, SOLO escribe container.innerHTML: nunca toca document, por
// eso se puede testear con `const container = {}` sin jsdom.
import { inconsistenciasDeCarga, resumenInconsistencias } from "./metrics.js";
import { escapeHtml } from "./charts.js";

const PROBLEMAS = [
  {
    clave: "declara_con_sin_criterio",
    etiqueta: "Declara CON ANOMALÍAS sin criterio tildado",
    detalle: "La anomalía no se ve en ninguna parte del panel",
    campoResumen: "declaraConSinCriterio",
    clase: "bajo",
  },
  {
    clave: "declara_sin_con_criterio",
    etiqueta: "Declara SIN ANOMALÍAS con criterio tildado",
    detalle: "Aparece como anomalía contradiciendo al auditor",
    campoResumen: "declaraSinConCriterio",
    clase: "medio",
  },
  {
    clave: "sin_resultado",
    etiqueta: "Cerrada sin cargar 5 RESULTADO",
    detalle: "Solo cuenta las EJECUTADO",
    campoResumen: "sinResultado",
    clase: "medio",
  },
  {
    clave: "sin_responsable",
    etiqueta: "Sin responsable asignado",
    detalle: "Síntoma del fallo silencioso de asignación",
    campoResumen: "sinResponsable",
    clase: "destaque",
  },
];

const ETIQUETA_PROBLEMA = Object.fromEntries(PROBLEMAS.map((p) => [p.clave, p.etiqueta]));

function tileHTML(p, valor, activo) {
  return `<div class="card tile tile-${p.clase} tile-clickeable${activo ? " tile-activo" : ""}"
    role="button" tabindex="0" data-calidad-problema="${p.clave}"
    aria-pressed="${activo}">
    <span class="tile-valor">${valor}</span>
    <span class="tile-etiqueta">${escapeHtml(p.etiqueta)}</span>
    <span class="tile-detalle">${escapeHtml(p.detalle)}</span>
  </div>`;
}

function encabezadoOrdenable(campo, texto, orden) {
  const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th data-orden="${campo}" role="button" tabindex="0" scope="col">${texto}${indicador}</th>`;
}

function filaHTML(f) {
  return `<tr>
    <td>${escapeHtml(f.empresa)}</td>
    <td>${escapeHtml(f.sucursal)}</td>
    <td>${escapeHtml(f.sector_lista)}</td>
    <td>Tarea ${f.cod}: ${escapeHtml(f.nombre)}</td>
    <td>${escapeHtml(f.periodo)}</td>
    <td>${escapeHtml(ETIQUETA_PROBLEMA[f.problema] ?? f.problema)}</td>
    <td>${escapeHtml(f.declarado || "—")}</td>
    <td>${f.criteriosTildados.length === 0 ? "—" : escapeHtml(f.criteriosTildados.join(", "))}</td>
    <td>${escapeHtml(f.responsable || "—")}</td>
  </tr>`;
}

export function renderCalidad(container, instances, { orden, busqueda, filtroProblema }) {
  const resumen = resumenInconsistencias(instances);
  let filas = inconsistenciasDeCarga(instances);

  if (filtroProblema) filas = filas.filter((f) => f.problema === filtroProblema);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    filas = filas.filter((f) =>
      String(f.cod).includes(q) ||
      f.nombre.toLowerCase().includes(q) ||
      f.sucursal.toLowerCase().includes(q) ||
      f.empresa.toLowerCase().includes(q));
  }

  if (orden) {
    const { campo, dir } = orden;
    filas = [...filas].sort((a, b) => {
      const va = a[campo] ?? "", vb = b[campo] ?? "";
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  const tiles = PROBLEMAS
    .map((p) => tileHTML(p, resumen[p.campoResumen], filtroProblema === p.clave))
    .join("");

  container.innerHTML = `
    <p class="ejec-nota">Registros donde el campo <strong>5 RESULTADO</strong> y el checklist
      CRITERIOS no coinciden, o que quedaron sin responsable. No afectan el % de cumplimiento ni
      el conteo de anomalías: son cargas que hay que corregir en ClickUp.
      Cubre todo el año, no solo el período en pantalla.</p>
    <div class="tiles">${tiles}</div>
    ${resumen.total === 0
      ? `<p class="estado-vacio">No se detectaron problemas de carga en esta selección.</p>`
      : `
        <h2>Detalle</h2>
        ${filtroProblema ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(ETIQUETA_PROBLEMA[filtroProblema] ?? filtroProblema)} <button data-limpiar-filtro aria-label="Quitar filtro">✕</button></div>` : ""}
        <input type="search" id="calidad-buscador" placeholder="Buscar por código, nombre, sucursal o empresa" value="${escapeHtml(busqueda ?? "")}" />
        ${filas.length === 0 ? `<p class="estado-vacio">No hay registros para esta selección.</p>` : `
          <div class="tabla-scroll"><table><thead><tr>
            ${encabezadoOrdenable("empresa", "Empresa", orden)}
            ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
            ${encabezadoOrdenable("sector_lista", "Sector", orden)}
            ${encabezadoOrdenable("cod", "Tarea", orden)}
            ${encabezadoOrdenable("periodo", "Período", orden)}
            ${encabezadoOrdenable("problema", "Problema", orden)}
            ${encabezadoOrdenable("declarado", "Declarado", orden)}
            <th scope="col">Criterios tildados</th>
            ${encabezadoOrdenable("responsable", "Responsable", orden)}
          </tr></thead><tbody>${filas.map(filaHTML).join("")}</tbody></table></div>`}`}
  `;
}
```

En `panel/styles.css`, agregar junto a `.tile-clickeable`:

```css
.tile-activo { border-color: var(--color-acento); box-shadow: var(--sombra-hover); }
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **514 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/calidad.js panel/js/calidad.test.js panel/styles.css
git commit -m "feat(panel): render de la pestaña Calidad"
```

---

### Task 5: Cablear la 7ª pestaña (los cinco lugares) + guard contra desincronización

**Files:**
- Modify: `panel/js/state.js`, `panel/js/app.js`, `panel/js/atajos.js`, `panel/index.html`, `panel/api/chat.py`
- Test: `panel/js/state.test.js` (guard nuevo), `tests/test_panel_chat.py`

**Interfaces:**
- Consumes: `renderCalidad` (Task 4).
- Produces: `TABS` con 7 elementos; `state.calidadOrden`, `state.calidadBusqueda`, `state.calidadFiltroProblema` (claves de hash `o_c`, `q_c`, `f_p`).

**Los cinco lugares, y ninguno da error si falta:** `TABS` (`state.js`), `renderizarTab` (`app.js`), `PESTANAS` (`atajos.js`), `PESTANAS_PANEL` (`chat.py`), `<nav>` (`index.html`). Si falta en `TABS` la pestaña nunca se marca sucia y queda con datos viejos; si falta en `renderizarTab` queda en blanco.

- [ ] **Step 1: Escribir el guard que falla**

Agregar a `panel/js/state.test.js` (arriba, junto a los otros imports: `import { readFileSync } from "node:fs";`):

```js
test("TABS, el <nav> del HTML y la paleta declaran las MISMAS pestañas", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  const delNav = [...html.matchAll(/data-tab="([a-z]+)"/g)].map((m) => m[1]);
  assert.deepEqual(delNav, TABS, "el <nav> de index.html quedo desincronizado de TABS");

  const atajos = readFileSync(new URL("./atajos.js", import.meta.url), "utf8");
  const dePaleta = [...atajos.matchAll(/\{ valor: "([a-z]+)", etiqueta:/g)].map((m) => m[1]);
  assert.deepEqual(dePaleta, TABS, "PESTANAS de atajos.js quedo desincronizado de TABS");
});

test("cada pestaña tiene su <section id=tab-...> en el HTML", () => {
  const html = readFileSync(new URL("../index.html", import.meta.url), "utf8");
  for (const tab of TABS) assert.match(html, new RegExp(`id="tab-${tab}"`));
});

test("crearEstadoInicial incluye el estado de la pestaña Calidad", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  assert.equal(base.calidadBusqueda, "");
  assert.equal(base.calidadOrden, null);
  assert.equal(base.calidadFiltroProblema, null);
});

test("el estado de Calidad hace round-trip por el hash", () => {
  const base = crearEstadoInicial(new Date("2026-09-03T00:00:00Z"));
  const estado = { ...base, tab: "calidad", calidadBusqueda: "cde",
    calidadFiltroProblema: "sin_resultado", calidadOrden: { campo: "cod", dir: "asc" } };
  const vuelta = deserializarEstado(serializarEstado(estado, base), base);
  assert.equal(vuelta.tab, "calidad");
  assert.equal(vuelta.calidadBusqueda, "cde");
  assert.equal(vuelta.calidadFiltroProblema, "sin_resultado");
  assert.deepEqual(vuelta.calidadOrden, { campo: "cod", dir: "asc" });
});
```

Y en `tests/test_panel_chat.py`, **renombrar** `test_pestanas_panel_describe_las_seis_pestanas_reales` a `test_pestanas_panel_describe_las_siete_pestanas_reales` y cambiar su cuerpo:

```python
def test_pestanas_panel_describe_las_siete_pestanas_reales():
    assert "Ejecutivo" in chat.PESTANAS_PANEL
    assert "EXACTAMENTE estas 7" in chat.PESTANAS_PANEL
    for pestana in ("Ejecutivo", "Resumen", "Desglose", "Evolucion", "Anomalias", "Historico", "Calidad"):
        assert pestana in chat.PESTANAS_PANEL
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -A3 "desincronizado" | head -8`
Run: `cd .. && python -m pytest tests/test_panel_chat.py -k siete -q`
Expected: FAIL los dos — el `<nav>` tiene 6 y `TABS` 7 (o al revés, según el orden de edición), y `"EXACTAMENTE estas 7"` no está en el prompt.

- [ ] **Step 3: Implementar los cinco lugares**

**3.1 `panel/js/state.js`:**
- `export const TABS = ["ejecutivo", "resumen", "desglose", "evolucion", "anomalias", "historico", "calidad"];`
- `export const PROBLEMAS_CALIDAD = ["declara_con_sin_criterio", "declara_sin_con_criterio", "sin_resultado", "sin_responsable"];`
- `CAMPOS_VISTA` += `"calidadBusqueda"`, `"calidadOrden"`, `"calidadFiltroProblema"`.
- `CLAVES_SIMPLES` += `calidadBusqueda: "q_c", calidadFiltroProblema: "f_p",`
- `CLAVES_ORDEN` += `calidadOrden: "o_c",`
- `crearEstadoInicial` += `calidadBusqueda: "", calidadOrden: null, calidadFiltroProblema: null,`
- En `deserializarEstado`, junto a las otras búsquedas:
  ```js
  estado.calidadBusqueda = leer("q_c", "");
  estado.calidadFiltroProblema = PROBLEMAS_CALIDAD.includes(leer("f_p", "")) ? p.get("f_p") : null;
  ```
  (`calidadOrden` sale solo del loop de `CLAVES_ORDEN`.)

**3.2 `panel/index.html`:**
- En el `<nav id="tabs">`, después del botón de Histórico: `<button data-tab="calidad">Calidad</button>`
- En `<div id="main-contenido">`: `<section id="tab-calidad" class="tab-panel" hidden></section>`
- En el diálogo de ayuda, cambiar `<kbd>1</kbd>…<kbd>6</kbd>` por `<kbd>1</kbd>…<kbd>7</kbd>`.

**3.3 `panel/js/atajos.js`:** agregar al final del array `PESTANAS`:
```js
  { valor: "calidad", etiqueta: "Calidad" },
```

**3.4 `panel/js/app.js`:**
- Importar: `import { renderCalidad } from "./calidad.js";`
- En `renderizarTab`, agregar la rama (usa `filtradas`, que respeta los filtros globales de empresa/sucursal, pero **no** el período: la pestaña cubre todo el año a propósito):
  ```js
  } else if (tab === "calidad") {
    renderCalidad(document.getElementById("tab-calidad"), filtradas, {
      orden: state.calidadOrden,
      busqueda: state.calidadBusqueda,
      filtroProblema: state.calidadFiltroProblema,
    });
  ```
- En el handler de click delegado, junto a los otros toggles:
  ```js
    const problemaEl = e.target.closest("[data-calidad-problema]");
    if (problemaEl) {
      const clave = problemaEl.dataset.calidadProblema;
      state.calidadFiltroProblema = state.calidadFiltroProblema === clave ? null : clave;
      rerender();
      return;
    }
  ```
- Donde el handler de `data-limpiar-filtro` decide por pestaña, agregar la rama de `calidad` que setea `state.calidadFiltroProblema = null`.
- Donde se cablean los buscadores por pestaña (`desglose-buscador`, `anomalias-buscador`, `historico-buscador`), agregar `calidad-buscador` → `state.calidadBusqueda`, con el mismo `debounce` y la misma restauración de foco.
- Donde se cablea `th[data-orden]` por pestaña, agregar la rama de `calidad` → `state.calidadOrden`.

**3.5 `panel/api/chat.py`:** en `PESTANAS_PANEL`, cambiar `"Las pestanas del panel son EXACTAMENTE estas 6"` por `"... EXACTAMENTE estas 7"` y agregar al final de la lista:

```python
    "- Calidad: los registros mal cargados, no las anomalias. Cruza el campo "
    "'5 RESULTADO' contra el checklist CRITERIOS y lista cuatro problemas: declara "
    "CON ANOMALIAS sin ningun criterio tildado (la anomalia no se ve en el panel), "
    "declara SIN ANOMALIAS con un criterio tildado (contradice al auditor), cerrada "
    "sin cargar 5 RESULTADO, y sin responsable asignado. Cubre todo el año, no el "
    "periodo en pantalla, y NO afecta el % de cumplimiento ni el conteo de anomalias.\n"
```

- [ ] **Step 4: Correr todos los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **518 tests**, 0 fail.
Run: `cd .. && python -m pytest tests/ -q 2>&1 | tail -4`
Expected: PASS, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/state.js panel/js/state.test.js panel/js/app.js panel/js/atajos.js \
        panel/index.html panel/api/chat.py tests/test_panel_chat.py
git commit -m "feat(panel): septima pestaña Calidad, cableada en los cinco lugares"
```

---

### Task 6: Histograma de cierre y tile de Calidad en Ejecutivo

**Files:**
- Modify: `panel/js/metrics.js`, `panel/js/charts.js`, `panel/js/ejecutivo.js`, `panel/styles.css`
- Test: `panel/js/metrics.test.js`, `panel/js/charts.test.js`, `panel/js/ejecutivo.test.js`

**Interfaces:**
- Consumes: `resumenInconsistencias` (Task 3); la pestaña `calidad` (Task 5).
- Produces: `histogramaCierre(instancias) -> [{ etiqueta, desde, hasta, cantidad }]`; `histogramaHTML({ bins }) -> string`.

- [ ] **Step 1: Escribir los tests que fallan**

En `metrics.test.js` (agregar `histogramaCierre` al import):

```js
function cierre(diasRespectoVencimiento, over = {}) {
  const due = new Date("2026-08-15T00:00:00Z");
  const closed = new Date(due.getTime() + diasRespectoVencimiento * 86400000);
  return {
    empresa: "E1", sucursal: "S1", cod: 1, nombre: "T", periodo: "P", frecuencia: "Mensual",
    status_type: "closed", status: "ejecutado",
    due_date: due.toISOString(), date_closed: closed.toISOString(),
    start_date: "2026-08-01T00:00:00Z", criterios: [], ...over,
  };
}

test("histogramaCierre: devuelve los seis bins fijos siempre, en orden", () => {
  const bins = histogramaCierre([]);
  assert.equal(bins.length, 6);
  assert.deepEqual(bins.map((b) => b.cantidad), [0, 0, 0, 0, 0, 0]);
  assert.match(bins[2].etiqueta, /vencimiento/);
});

test("histogramaCierre: ubica cada cierre en su bin", () => {
  const bins = histogramaCierre([
    cierre(-20), cierre(-8), cierre(-3), cierre(0), cierre(0), cierre(4), cierre(15), cierre(60),
  ]);
  assert.deepEqual(bins.map((b) => b.cantidad), [2, 1, 2, 1, 1, 1]);
});

test("histogramaCierre: ignora abiertas, NO EJECUTADO y cerradas sin fecha", () => {
  const bins = histogramaCierre([
    cierre(0, { status_type: "open", status: "pendiente" }),
    cierre(0, { status_type: "done", status: "no ejecutado" }),
    cierre(0, { date_closed: null }),
    cierre(0, { due_date: null }),
    cierre(0),
  ]);
  assert.equal(bins.reduce((s, b) => s + b.cantidad, 0), 1);
});

test("histogramaCierre: los bordes -8, -7, -1, +1, +7, +8, +30, +31 caen donde deben", () => {
  const en = (d) => histogramaCierre([cierre(d)]).findIndex((b) => b.cantidad === 1);
  assert.equal(en(-8), 0);
  assert.equal(en(-7), 1);
  assert.equal(en(-1), 1);
  assert.equal(en(1), 3);
  assert.equal(en(7), 3);
  assert.equal(en(8), 4);
  assert.equal(en(30), 4);
  assert.equal(en(31), 5);
});
```

En `charts.test.js` (agregar `histogramaHTML` al import):

```js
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
```

En `ejecutivo.test.js`:

```js
test("renderEjecutivo: el tile de calidad cuenta las inconsistencias y navega a esa pestaña", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({ resultado: "CON ANOMALÍAS" })], {
    ...OPCIONES, todasLasInstancias: [],
    inconsistencias: { declaraConSinCriterio: 1, declaraSinConCriterio: 0, sinResultado: 0, sinResponsable: 0, total: 1 },
  });
  assert.match(container.innerHTML, /data-filtro-tab="calidad"/);
  assert.match(container.innerHTML, /Registros mal cargados/);
});

test("renderEjecutivo: sin el resumen de inconsistencias no dibuja el tile ni rompe", () => {
  const container = {};
  renderEjecutivo(container, [], { ...OPCIONES, todasLasInstancias: [] });
  assert.doesNotMatch(container.innerHTML, /data-filtro-tab="calidad"/);
  assert.doesNotMatch(container.innerHTML, /undefined/);
});

test("renderEjecutivo: dibuja el histograma de cierre", () => {
  const container = {};
  renderEjecutivo(container, [cerrada({})], { ...OPCIONES, todasLasInstancias: [] });
  assert.match(container.innerHTML, /class="histo"/);
  assert.match(container.innerHTML, /Cuándo se cierra/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -cE "^not ok"`
Expected: fallan los 10 nuevos.

- [ ] **Step 3: Implementar**

En `panel/js/metrics.js`, al final:

```js
// Distribucion de cierres respecto del vencimiento. Bins FIJOS, no derivados de los datos: con
// bins automaticos el mismo dibujo significaria cosas distintas en dos meses y dejarian de ser
// comparables. En el snapshot real 859 de 2.122 cierres caen exactamente el dia del
// vencimiento -- eso el promedio de atraso lo esconde por completo.
const BINS_CIERRE = [
  { etiqueta: "8+ d antes", desde: -Infinity, hasta: -8 },
  { etiqueta: "1 a 7 d antes", desde: -7, hasta: -1 },
  { etiqueta: "El día del vencimiento", desde: 0, hasta: 0 },
  { etiqueta: "1 a 7 d tarde", desde: 1, hasta: 7 },
  { etiqueta: "8 a 30 d tarde", desde: 8, hasta: 30 },
  { etiqueta: "Más de 30 d tarde", desde: 31, hasta: Infinity },
];

export function histogramaCierre(instancias) {
  const bins = BINS_CIERRE.map((b) => ({ ...b, cantidad: 0 }));
  for (const i of instancias) {
    if (i.status_type !== "closed" || !i.date_closed || !i.due_date) continue;
    const dias = Math.round((new Date(i.date_closed) - new Date(i.due_date)) / 86400000);
    const bin = bins.find((b) => dias >= b.desde && dias <= b.hasta);
    if (bin) bin.cantidad++;
  }
  return bins;
}
```

En `panel/js/charts.js`, al final:

```js
export function histogramaHTML({ bins }) {
  const total = bins.reduce((suma, b) => suma + b.cantidad, 0);
  if (total === 0) return `<p class="estado-vacio">Sin cierres registrados en esta selección.</p>`;
  const max = Math.max(...bins.map((b) => b.cantidad));
  const columnas = bins.map((b) => `
    <div class="histo-col" data-tooltip="${escapeHtml(`${b.etiqueta}: ${b.cantidad} de ${total}`)}">
      <span class="histo-valor">${b.cantidad}</span>
      <div class="histo-barra" style="height: ${(b.cantidad / max) * 100}%"></div>
      <span class="histo-etiqueta">${escapeHtml(b.etiqueta)}</span>
    </div>`).join("");
  return `<div class="histo" role="img" aria-label="Distribución de ${total} cierres respecto del vencimiento">${columnas}</div>`;
}
```

En `panel/js/ejecutivo.js`:
1. Sumar `histogramaCierre` al import de `./metrics.js` y `histogramaHTML` al de `./charts.js`.
2. Firma: agregar `inconsistencias = null` a las opciones desestructuradas.
3. Después del tile de "Baja frecuencia vencida", agregar el quinto (condicional: sin el resumen no se dibuja, así los tests viejos que no lo pasan siguen valiendo):
   ```js
   ${inconsistencias ? tileHTML({
     valor: inconsistencias.total, etiqueta: "Registros mal cargados", clase: "destaque",
     detalle: "5 RESULTADO contra el checklist", filtroCampo: "calidadTodos",
     filtroValor: "todos", filtroTab: "calidad",
   }) : ""}
   ```
4. Después del bloque de "Distribución de estados", agregar:
   ```js
   <h2>Cuándo se cierra</h2>
   <p class="ejec-nota">Días entre el cierre y el vencimiento, de las tareas EJECUTADO del período.</p>
   ${histogramaHTML({ bins: histogramaCierre(delPeriodo) })}
   ```

En `panel/js/app.js`:
- En `renderizarTab`, rama `ejecutivo`, pasar `inconsistencias: resumenInconsistencias(filtradas)` (importar `resumenInconsistencias` de `./metrics.js`).
- En el handler de `data-filtro-campo`, el pseudo-campo `calidadTodos` no debe llegar a ningún filtro: al navegar a `calidad` setear `state.calidadFiltroProblema = null` y no tocar `state.filtro`. Mismo patrón que el pseudo-filtro `periodoActual` que ya existe para Anomalías.

En `panel/styles.css`:

```css
/* Histograma de cierre: columnas de alto proporcional, con el conteo arriba y la etiqueta
   abajo. Sin libreria -- son 6 columnas, un flex alcanza. */
.histo { display: flex; align-items: flex-end; gap: var(--sp-2); height: 160px; margin-bottom: var(--sp-5); }
.histo-col { flex: 1; display: flex; flex-direction: column; justify-content: flex-end; align-items: center; height: 100%; gap: var(--sp-1); }
.histo-valor { font-size: var(--txt-sm); font-weight: 600; color: var(--color-texto-secundario); }
.histo-barra { width: 100%; min-height: 2px; border-radius: 4px 4px 0 0; background: linear-gradient(180deg, color-mix(in srgb, var(--color-acento) 85%, white 15%), var(--color-acento)); transition: height var(--dur-media) var(--ease-entra); }
.histo-etiqueta { font-size: var(--txt-xs); color: var(--color-texto-secundario); text-align: center; line-height: 1.2; }
```

Y en `@media print`: `.histo-barra { background: #000 !important; }`

- [ ] **Step 4: Correr los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **528 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js panel/js/charts.js panel/js/charts.test.js \
        panel/js/ejecutivo.js panel/js/ejecutivo.test.js panel/js/app.js panel/styles.css
git commit -m "feat(panel): histograma de cierre y tile de registros mal cargados"
```

---

### Task 7: Sparkline por fila en la tabla de Desglose

**Files:**
- Modify: `panel/js/render.js` (`filaCodigoHTML`, `filaPeriodosHTML`, `filaDetalleSucursalHTML`, `renderDesglose`)
- Test: `panel/js/render.test.js`

**Interfaces:**
- Consumes: `serieDePeriodos` y `sparklineSVG`, ya existentes.
- Produces: la tabla "Por Código de Tarea" pasa de **7 a 8 columnas**.

**⚠️ Los `colspan` cambian:** `filaPeriodosHTML` de `colspan="6"` a `colspan="7"`; `filaDetalleSucursalHTML` de `colspan="3"` a `colspan="4"` (celda de expandir + colspan + esperadas + cumplidas + % tiene que sumar 8). Si no, las filas expandidas quedan desalineadas — sin error, solo torcido.

- [ ] **Step 1: Escribir los tests que fallan**

En `render.test.js`:

```js
test("renderDesglose: cada fila de codigo trae su sparkline de tendencia", () => {
  const container = {};
  const inst = (mes, cerrada) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: `M${mes}`, responsable: "R1",
    start_date: `2026-0${mes}-01T00:00:00Z`, due_date: `2026-0${mes}-28T00:00:00Z`,
    status_type: cerrada ? "closed" : "open", status: cerrada ? "ejecutado" : "pendiente",
    date_closed: cerrada ? `2026-0${mes}-20T00:00:00Z` : null, criterios: [], comentario: "",
  });
  renderDesglose(container, [inst(7, true), inst(8, false)], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "area", filtro: null, orden: null, busqueda: "",
  });
  assert.match(container.innerHTML, /class="sparkline"/);
});

test("renderDesglose: la tabla de codigos tiene 8 columnas", () => {
  const container = {};
  renderDesglose(container, [{
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  }], { ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
        agruparPor: "area", filtro: null, orden: null, busqueda: "" });
  const encabezados = container.innerHTML.match(/<th[^>]*>/g) || [];
  assert.equal(encabezados.length, 8);
});

test("renderDesglose: los colspan de las filas expandidas suman 8 columnas", () => {
  const container = {};
  const base = {
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod: 7, nombre: "Arqueo",
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  };
  renderDesglose(container, [base], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "area", filtro: null, orden: null, busqueda: "",
    desgloseExpandido: new Set([7]), periodosExpandido: new Set(["7::S1::SEC"]),
  });
  assert.match(container.innerHTML, /colspan="4"/);
  assert.match(container.innerHTML, /colspan="7"/);
  assert.doesNotMatch(container.innerHTML, /colspan="3"/);
  assert.doesNotMatch(container.innerHTML, /colspan="6"/);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "8 columnas|colspan|sparkline de tendencia" | head -5`
Expected: FAIL — hay 7 `<th>`, no 8; y siguen los `colspan` de 3 y 6.

- [ ] **Step 3: Implementar**

En `panel/js/render.js`:
1. Sumar `serieDePeriodos` al import de `./metrics.js` y `sparklineSVG` al de `./charts.js`.
2. `filaPeriodosHTML`: `colspan="6"` → `colspan="7"`.
3. `filaDetalleSucursalHTML`: `colspan="3"` → `colspan="4"`.
4. `filaCodigoHTML` recibe un parámetro más y agrega la celda:

```js
function filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido, serieDe) {
  const expandida = desgloseExpandido.has(c.cod);
  const filaPrincipal = `
    <tr class="fila-${clasificar(c.porcentaje)} fila-codigo" data-toggle-expandir data-cod="${c.cod}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td>${c.cod}</td><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.area)}</td>
      <td>${c.esperadas}</td><td>${c.cumplidas}</td>
      <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
      <td class="celda-tendencia">${sparklineSVG({ serie: serieDe(c.cod), ancho: 80, alto: 20, conObjetivo: true })}</td>
    </tr>`;
  if (!expandida) return filaPrincipal;
  const sucursales = desglosePorSucursal(instanciasParaTabla, c.cod);
  return filaPrincipal + sucursales.map((s) => filaDetalleSucursalHTML(s, c.cod, c.nombre, periodosExpandido, instanciasParaTabla)).join("");
}
```

5. En `renderDesglose`, antes del template:

```js
  // Un serieDePeriodos por codigo. Medido contra el snapshot real (5.231 instancias, 78 codigos):
  // 26 ms en total, porque cada filter angosta el conjunto antes de calcular. No hace falta
  // ninguna version batcheada.
  //
  // Se calcula sobre `instances` (sin recortar por periodo) y NO sobre `filtradas`: la serie son
  // los ULTIMOS 12 periodos, que por definicion caen fuera de la ventana en pantalla.
  const serieDe = (cod) => serieDePeriodos(
    instances.filter((i) => i.cod === cod), { ventana, fecha, cantidad: 12 });
```

6. En el `<thead>`, agregar `<th scope="col">Tendencia</th>` al final (no ordenable: es un dibujo, no un valor comparable).
7. En el `<tbody>`, pasar `serieDe`: `porCodigo.map((c) => filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido, serieDe))`.

- [ ] **Step 4: Correr los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **531 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js panel/js/render.test.js
git commit -m "feat(panel): sparkline de tendencia por fila en el Desglose"
```

---

### Task 8: Línea de objetivo al 80%

**Files:**
- Modify: `panel/js/charts.js`, `panel/js/render.js`, `panel/js/ejecutivo.js`, `panel/styles.css`
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Produces: `export const OBJETIVO_PCT = 80;`; `barraHorizontalHTML({ ..., conObjetivo })` y `sparklineSVG({ ..., conObjetivo })`.

**Es opt-in a propósito:** `rankingBarrasHTML` pasa `porcentaje: count/max*100` con `valorTexto: count` — ahí la barra es un conteo, y una línea de objetivo encima no significa nada.

- [ ] **Step 1: Escribir los tests que fallan**

En `charts.test.js` (agregar `OBJETIVO_PCT` al import):

```js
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
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "objetivo|OBJETIVO" | head -4`
Expected: FAIL — `OBJETIVO_PCT is not defined`.

- [ ] **Step 3: Implementar**

En `panel/js/charts.js`:
1. Arriba, junto a `DONUT_RADIO`:
   ```js
   // Umbral 'alto' de clasificar(). Se dibuja como objetivo en barras y sparklines de porcentaje.
   // No se dibuja tambien el 50: dos lineas por barra es ruido.
   export const OBJETIVO_PCT = 80;
   ```
2. En `barraHorizontalHTML`, agregar `conObjetivo = false` a los parámetros y dentro de `.barra-track`, después del relleno:
   ```js
   ${conObjetivo ? `<span class="barra-objetivo" style="left: ${OBJETIVO_PCT}%" aria-hidden="true"></span>` : ""}
   ```
3. En `sparklineSVG`, agregar `conObjetivo = false` y antes de `linea`:
   ```js
   const yObjetivo = (alto - (OBJETIVO_PCT / 100) * alto).toFixed(1);
   const lineaObjetivo = conObjetivo
     ? `<line class="sparkline-objetivo" x1="0" y1="${yObjetivo}" x2="${ancho}" y2="${yObjetivo}" />`
     : "";
   ```
   e incluir `${lineaObjetivo}` **antes** de `${linea}` en el return (para que la serie quede dibujada encima).

Pasar `conObjetivo: true` en las barras que representan porcentajes:
- `panel/js/render.js`: la barra de sucursal de `renderResumen` y la de grupos de `renderDesglose`.
- `panel/js/ejecutivo.js`: `filaRankingHTML`, y el `sparklineSVG` del hero.

En `panel/styles.css`:

```css
/* Marca de objetivo, DENTRO de .barra-track y por encima del relleno, para que se vea tambien
   cuando la barra lo supera.
   .barra-track (linea 371) hoy es `background / border-radius / height / overflow: hidden`:
   hay que AGREGARLE `position: relative`, o el absolute se posiciona contra el viewport.
   Y el marcador va de top:0 a bottom:0, sin sobresalir: `overflow: hidden` recorta
   cualquier cosa que se salga de la pista. */
.barra-track { position: relative; }   /* agregar a la regla existente de la linea 371 */
.barra-objetivo {
  position: absolute; top: 0; bottom: 0; width: 2px;
  background: var(--color-texto-secundario); opacity: 0.55; pointer-events: none;
}
.sparkline-objetivo { stroke: var(--color-texto-secundario); stroke-width: 1; stroke-dasharray: 3 3; opacity: 0.6; }
```

Y en `@media print`:
```css
  .barra-objetivo { background: #000 !important; opacity: 1 !important; }
  .sparkline-objetivo { stroke: #000 !important; opacity: 1 !important; }
```

- [ ] **Step 4: Correr los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **537 tests**, 0 fail. (Si algún test viejo de `barraHorizontalHTML` compara el HTML completo con `assert.equal`, actualizarlo — el default `conObjetivo: false` no debería cambiar ninguna salida.)

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js panel/js/render.js panel/js/ejecutivo.js panel/styles.css
git commit -m "feat(panel): linea de objetivo al 80% en barras y sparklines de porcentaje"
```

---

### Task 9: `tipo` como dimensión de agrupación

**Files:**
- Modify: `panel/js/state.js`, `panel/js/render.js` (`renderDesglose`), `panel/api/chat.py`
- Test: `panel/js/state.test.js`, `panel/js/render.test.js`, `tests/test_panel_chat.py`

**Interfaces:**
- Produces: `AGRUPACIONES` con 5 elementos; `campo: "tipo"` aceptado en `get_desglose` y `listar_valores` del chat.

- [ ] **Step 1: Escribir los tests que fallan**

En `state.test.js`:
```js
test("AGRUPACIONES incluye tipo, la dimension que estaba en el snapshot sin usar", () => {
  assert.deepEqual(AGRUPACIONES, ["area", "frecuencia", "sucursal", "responsable", "tipo"]);
});

test("deserializarEstado: g=tipo es una agrupacion valida", () => {
  assert.equal(deserializarEstado("g=tipo").agruparPor, "tipo");
});
```

En `render.test.js`:
```js
test("renderDesglose: agrupa por tipo de tarea", () => {
  const container = {};
  const inst = (tipo, cod) => ({
    empresa: "E1", sucursal: "S1", sector_lista: "SEC", cod, nombre: "T", tipo,
    area: "TESORERIA", frecuencia: "Mensual", periodo: "M8", responsable: "R1",
    start_date: "2026-08-01T00:00:00Z", due_date: "2026-08-28T00:00:00Z",
    status_type: "closed", status: "ejecutado", date_closed: "2026-08-20T00:00:00Z",
    criterios: [], comentario: "",
  });
  renderDesglose(container, [inst("CAMPO", 1), inst("ANÁLISIS", 2)], {
    ventana: "mes", anio: 2026, mes: 8, fecha: "2026-08-01",
    agruparPor: "tipo", filtro: null, orden: null, busqueda: "",
  });
  assert.match(container.innerHTML, /CAMPO/);
  assert.match(container.innerHTML, /ANÁLISIS/);
  assert.match(container.innerHTML, /data-agrupar-por="tipo"[^>]*class="[^"]*toggle-activo|toggle-activo[^"]*"[^>]*data-agrupar-por="tipo"/);
});
```

En `tests/test_panel_chat.py`:
```python
def _enum_de_campo(nombre_tool):
    tool = next(t for t in chat.TOOLS if t["name"] == nombre_tool)
    return set(tool["parameters"]["properties"]["campo"]["enum"])


def test_get_desglose_y_listar_valores_aceptan_tipo():
    assert "tipo" in _enum_de_campo("get_desglose")
    assert "tipo" in _enum_de_campo("listar_valores")
```

**No existe** ningún helper `_campo_enum` en ese archivo: los tests de enums que ya están ahí
(`test_el_enum_de_ventana_de_las_tools_cubre_las_ventanas_reales_del_panel`) usan
`chat._VENTANA_PROP` y `_ventanas_declaradas_en_state_js()`, que sirven solo para `ventana`.
Verificar con `grep -n '"parameters"' panel/api/chat.py | head -2` que la ruta
`parameters.properties.campo.enum` es la real antes de escribir el helper de arriba.

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "AGRUPACIONES|por tipo" | head -3`
Run: `cd .. && python -m pytest tests/test_panel_chat.py -k tipo -q`
Expected: FAIL los tres.

- [ ] **Step 3: Implementar**

`panel/js/state.js`: `export const AGRUPACIONES = ["area", "frecuencia", "sucursal", "responsable", "tipo"];`

`panel/js/render.js`, en el `#toggle-agrupar` de `renderDesglose`, agregar como último botón:
```js
      <button type="button" class="toggle-btn${agruparPor === "tipo" ? " toggle-activo" : ""}" data-agrupar-por="tipo">Tipo de Tarea</button>
```

`panel/api/chat.py`: agregar `"tipo"` al `enum` de `campo` en `get_desglose` y en `listar_valores`, y describirlo en el texto del parámetro (`tipo de tarea: CAMPO, ANALISIS u OPERATIVA`).

- [ ] **Step 4: Correr los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **540 tests**, 0 fail.
Run: `cd .. && python -m pytest tests/ -q 2>&1 | tail -4`
Expected: PASS, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/state.js panel/js/state.test.js panel/js/render.js panel/js/render.test.js \
        panel/api/chat.py tests/test_panel_chat.py
git commit -m "feat(panel): tipo de tarea como dimension de agrupacion y del chat"
```

---

### Task 10: Vistas guardadas en la paleta `Ctrl+K`

**Files:**
- Create: `panel/js/vistas.js`, `panel/js/vistas.test.js`
- Modify: `panel/js/atajos.js`, `panel/js/app.js`
- Test: `panel/js/atajos.test.js`

**Interfaces:**
- Consumes: `serializarEstado`/`deserializarEstado` de `state.js`.
- Produces:
  ```
  guardarVista(vistas, { nombre, hash }) -> Vista[]      // reemplaza por nombre, no duplica
  borrarVista(vistas, nombre) -> Vista[]
  leerVistas(storage) -> Vista[]                          // [] ante cualquier fallo
  escribirVistas(storage, vistas) -> boolean
  Vista = { nombre, hash }
  construirIndicePaleta(instances, vistas = []) -> Item[]  // suma tipo "vista" y "accion"
  ```

**Sin control nuevo en el encabezado, a propósito:** es `sticky` y `#tabs` se cuelga de `--header-height`, así que cada control le come alto útil a la tabla en todo el scroll (misma razón por la que el encabezado tiene dos filas y no tres).

- [ ] **Step 1: Escribir los tests que fallan**

Crear `panel/js/vistas.test.js`:

```js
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
```

En `panel/js/atajos.test.js`:

```js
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
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "Cannot find module './vistas|tipo === \"vista\"" | head -3`
Expected: FAIL — `Cannot find module './vistas.js'`.

- [ ] **Step 3: Implementar**

Crear `panel/js/vistas.js`:

```js
// panel/js/vistas.js
// Vistas guardadas: un nombre + el hash de la URL que reproduce esa vista. Como todo el estado
// de vista ya se serializa al hash (state.js), guardar una vista es guardar un string.
//
// Viven SOLO en la paleta Ctrl+K, sin control nuevo en el encabezado: el encabezado es sticky y
// #tabs se cuelga de --header-height, asi que cada control le come alto util a la tabla en todo
// el scroll (misma razon por la que tiene dos filas y no tres).
//
// Las funciones son puras; el storage se inyecta para poder testear el caso de una ventana
// privada, donde el accesor mismo tira excepcion.
const CLAVE = "panel:vistas";

export function guardarVista(vistas, { nombre, hash }) {
  const limpio = String(nombre ?? "").trim();
  if (limpio === "") return vistas;
  return [...vistas.filter((v) => v.nombre !== limpio), { nombre: limpio, hash: String(hash ?? "") }]
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));
}

export function borrarVista(vistas, nombre) {
  return vistas.filter((v) => v.nombre !== nombre);
}

export function leerVistas(storage) {
  try {
    const crudo = storage.getItem(CLAVE);
    if (!crudo) return [];
    const datos = JSON.parse(crudo);
    if (!Array.isArray(datos)) return [];
    return datos.filter((v) => v && typeof v.nombre === "string" && typeof v.hash === "string");
  } catch {
    return [];
  }
}

export function escribirVistas(storage, vistas) {
  try {
    storage.setItem(CLAVE, JSON.stringify(vistas));
    return true;
  } catch {
    return false;
  }
}
```

En `panel/js/atajos.js`:
1. Firma: `export function construirIndicePaleta(instances, vistas = [])` — el default mantiene compatibles las llamadas y los tests que ya existen.
2. Después de la línea que arma `items` con `PESTANAS`, agregar:
```js
  // Las vistas guardadas van primero despues de las pestañas: son atajos que el usuario creo a
  // proposito, asi que pesan mas que una empresa cualquiera del indice.
  for (const v of vistas) items.push({ tipo: "vista", etiqueta: v.nombre, valor: v.hash });
  items.push({ tipo: "accion", etiqueta: "Guardar esta vista…", valor: "guardar-vista" });
```

En `panel/js/app.js`:
1. `import { guardarVista, borrarVista, leerVistas, escribirVistas } from "./vistas.js";`
2. Un módulo-level `let vistasGuardadas = leerVistas(window.localStorage);` (dentro del arranque, después de que exista `window`).
3. Donde se llama `construirIndicePaleta(...)`, pasar `vistasGuardadas` como segundo argumento.
4. En `ETIQUETA_TIPO` (app.js:497), agregar `vista: "Vista"` y `accion: "Acción"`.
5. En el handler de selección de la paleta (app.js:521 en adelante), agregar antes de las ramas existentes:
```js
  if (item.tipo === "accion" && item.valor === "guardar-vista") {
    cerrarPaleta();
    const nombre = window.prompt("Nombre para esta vista:");
    if (nombre === null) return;
    vistasGuardadas = guardarVista(vistasGuardadas, { nombre, hash: serializarEstado(state) });
    if (!escribirVistas(window.localStorage, vistasGuardadas)) {
      mostrarToast("No se pudo guardar la vista en este navegador.");
      return;
    }
    mostrarToast(`Vista guardada: ${String(nombre).trim()}`);
    return;
  }
  if (item.tipo === "vista") {
    cerrarPaleta();
    Object.assign(state, deserializarEstado(item.valor, crearEstadoInicial()));
    validarContraSnapshot();
    sincronizarControles();
    marcarTodoSucio();
    activarTab(state.tab);
    return;
  }
```
   `mostrarToast(mensaje)` ya existe en `app.js:251` — usarla tal cual, no crear otra.
6. Para borrar: en el render de resultados de la paleta, los ítems `tipo: "vista"` llevan un botón `data-borrar-vista="<nombre>"`; su handler hace `vistasGuardadas = borrarVista(vistasGuardadas, nombre); escribirVistas(window.localStorage, vistasGuardadas);` y vuelve a renderizar los resultados de la paleta. **`e.stopPropagation()` es obligatorio**, o el click también selecciona la vista y navega.

- [ ] **Step 4: Correr los tests**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **553 tests**, 0 fail.

- [ ] **Step 5: Commit**

```bash
git add panel/js/vistas.js panel/js/vistas.test.js panel/js/atajos.js panel/js/atajos.test.js panel/js/app.js
git commit -m "feat(panel): vistas guardadas en la paleta Ctrl+K"
```

---

### Task 11: Donut draw-on, fixture con inconsistencias y QA manual

**Files:**
- Modify: `panel/styles.css`, `panel/fixtures/generar-demo.mjs`
- Test: `panel/js/styles.test.js`

**Interfaces:** Consumes todo lo anterior. No produce API nueva.

**El fixture es indispensable:** hoy no genera ninguna inconsistencia de carga, así que la pestaña Calidad se vería vacía en QA local y parecería rota.

- [ ] **Step 1: Escribir los tests que fallan**

En `panel/js/styles.test.js`. Ese archivo ya lee el archivo completo en una constante llamada
**`CSS`** (mayúscula) y tiene un helper `bloque(selector)` que devuelve el cuerpo de una regla —
usar esos, no inventar otros:

```js
test("todo elemento nuevo que se togglea con hidden tiene su display:none explicito", () => {
  for (const sel of [".skeleton[hidden]", ".multiselect-panel[hidden]"]) {
    assert.ok(CSS.includes(sel), `falta la regla ${sel}`);
  }
});

test("el donut tiene animacion de entrada", () => {
  assert.match(CSS, /@keyframes donut-dibujar/);
  assert.match(CSS, /animation:\s*donut-dibujar/);
});

test("la paleta oscura sigue declarada en los dos lugares (media y data-theme)", () => {
  assert.ok(CSS.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(CSS.includes(':root[data-theme="oscuro"]'));
});

test("lo nuevo se imprime en blanco y negro", () => {
  const print = CSS.slice(CSS.indexOf("@media print"));
  for (const sel of [".tira-celda", ".histo-barra", ".barra-objetivo", ".sparkline-objetivo"]) {
    assert.ok(print.includes(sel), `${sel} no tiene regla de print`);
  }
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test 2>&1 | grep -E "donut-dibujar|regla de print" | head -3`
Expected: FAIL — no existe `@keyframes donut-dibujar`.

- [ ] **Step 3: Implementar**

En `panel/styles.css`, junto a las reglas del donut:

```css
/* Entrada del donut: el arco se "dibuja" desde cero. Es CSS puro y no toca el render, a
   diferencia de un morph de barras entre filtros, que exigiria DOM keyed en vez de innerHTML y
   romperia la testeabilidad de los seis renders sin jsdom. El bloque global de
   prefers-reduced-motion mas abajo ya la neutraliza. */
@keyframes donut-dibujar { from { stroke-dashoffset: var(--donut-circunferencia); } }
.donut-relleno {
  --donut-circunferencia: 251.33;   /* 2*PI*40, igual que DONUT_CIRCUNFERENCIA en charts.js */
  stroke-dashoffset: 0;
  animation: donut-dibujar var(--dur-media) var(--ease-entra) both;
}
```

En `panel/fixtures/generar-demo.mjs`, después del loop que llena `instances`, agregar los cuatro casos de inconsistencia con un comentario explicando para qué están:

```js
// Cuatro inconsistencias de carga, una por tipo de problema: sin esto la pestaña Calidad se ve
// vacia en QA local y parece rota. Los numeros no importan; que exista uno de cada si.
const plantilla = instances.find((i) => i.status_type === "closed" && i.frecuencia === "Mensual");
if (plantilla) {
  instances.push(
    { ...plantilla, cod: 901, nombre: "QA declara CON sin criterio", resultado: "CON ANOMALÍAS",
      criterios: [{ criterio: "Faltante de stock", resuelto: false, evidencia: null }] },
    { ...plantilla, cod: 902, nombre: "QA declara SIN con criterio", resultado: "SIN ANOMALÍAS",
      criterios: [{ criterio: "Faltante de stock", resuelto: true, evidencia: 12 }] },
    { ...plantilla, cod: 903, nombre: "QA cerrada sin resultado", resultado: "",
      criterios: [{ criterio: "Faltante de stock", resuelto: false, evidencia: null }] },
    { ...plantilla, cod: 904, nombre: "QA sin responsable", responsable: "",
      status_type: "open", status: "pendiente", date_closed: null },
  );
}
```

- [ ] **Step 4: Correr los tests y verificar a mano**

Run: `cd panel && npm test 2>&1 | tail -8`
Expected: PASS, **557 tests**, 0 fail.
Run: `cd .. && python -m pytest tests/ -q 2>&1 | tail -4`
Expected: PASS, 0 fail.

Después, el QA que ningún test puede cubrir (el panel no tiene jsdom: los tests cubren solo funciones puras). Correr `cd panel && npm run fixture && npm run dev` y abrir `http://localhost:4321`. Verificar los ocho puntos:

1. La pestaña **Calidad** aparece en el `<nav>`, la tecla `7` la abre, y `Ctrl+K` la encuentra.
2. Los cuatro tiles de Calidad filtran la tabla al clickearlos, y volver a clickear el mismo tile lo desactiva.
3. El toggle **Agrupadas / Detalle** de Anomalías cambia la tabla, y la tira de ocurrencias se dibuja (celdas rojas donde hubo anomalía).
4. La tabla de Desglose tiene la columna Tendencia con el sparkline, y **las filas expandidas quedan alineadas** (expandir un código y después una sucursal).
5. La línea de objetivo se ve en las barras de Resumen/Desglose/Ejecutivo, y **no** en los rankings de Anomalías.
6. El histograma de cierre se dibuja en Ejecutivo con las 6 columnas.
7. `Ctrl+K` → "Guardar esta vista…" pide el nombre, la vista aparece en la paleta, la restaura al elegirla, y el botón de borrar la saca sin navegar.
8. Recargar con un hash que traiga `tab=calidad&f_p=sin_resultado&q_c=cde` reproduce esa vista.

Y una impresión de prueba (`Ctrl+P`) para confirmar que la tira, el histograma y la línea de objetivo se leen en blanco y negro.

- [ ] **Step 5: Commit**

```bash
git add panel/styles.css panel/js/styles.test.js panel/fixtures/generar-demo.mjs
git commit -m "feat(panel): donut draw-on y fixture con inconsistencias de carga para QA"
```

---

### Task 12: Actualizar CLAUDE.md

**Files:**
- Modify: `CLAUDE.md`

- [ ] **Step 1: Escribir la sección**

En la sección "Panel de Control", agregar un bullet fechado `**Profundidad analítica (2026-09-03):**` que documente, en el mismo tono que los bullets existentes (decisión + por qué, no solo qué):

- Las 7 pestañas (antes 6) y **los cinco lugares** donde se declara una pestaña, ninguno de los cuales da error si falta.
- Que `anomaliasDe` **no** se modificó y por qué: el conteo de anomalías del panel sigue siendo el del checklist; los 53 registros que declaran `CON ANOMALÍAS` sin criterio tildado se muestran en Calidad como problema de carga, no como anomalía. Dos preguntas, dos funciones.
- Que la pestaña Calidad **cubre todo el año** y no el período en pantalla, al revés que las otras cinco.
- Que `inconsistenciasDeCarga` evalúa los tres problemas de `RESULTADO` **solo sobre `status_type === "closed"`**, porque incluir `NO EJECUTADO` (`type: done`) daría ~500 falsos positivos.
- Que `sin_responsable` sí aplica a todas las instancias, y que es el detector del fallo silencioso de asignación ya documentado.
- Que la tira de ocurrencias incluye las ejecuciones limpias (sin ellas no se distingue "3 de 3" de "3 de 40") y que se recorta a 24 períodos mientras `ocurrencias` y `racha` siguen siendo del año entero.
- Que la línea de objetivo es **opt-in** y por qué `rankingBarrasHTML` no la lleva.
- Que las vistas guardadas viven solo en `Ctrl+K` por el costo de alto del encabezado `sticky`.
- Que los bins del histograma son fijos para que dos períodos sean comparables.
- Que **no** se hizo morph de barras entre filtros, porque exigiría DOM keyed y rompería la testeabilidad sin jsdom.
- Que la performance se midió (40 ms el render más pesado, 0,36 MB gzip) y **no hace falta** virtualizar ni paginar; y que la evidencia numérica está 99% completa, así que no hay nada que arreglar ahí.
- Que todo el wiring nuevo es invisible para `npm test` y se verifica con `npm run fixture && npm run dev`.

- [ ] **Step 2: Verificar**

Run: `cd /c/Users/Apolo/Desktop/Controles/claude/ci_clickup && grep -c "Profundidad analítica" CLAUDE.md`
Expected: `1`

- [ ] **Step 3: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: profundidad analitica del panel en CLAUDE.md"
```

---

## Self-Review

**Cobertura del spec** — cada sección tiene su task:

| Spec | Task |
|---|---|
| Decisión 1 (`anomaliasDe` intacta) | Constraint global + Task 3 (test de `NO EJECUTADO`) + Task 12 |
| Decisión 2 (7ª pestaña) | 4, 5 |
| Decisión 3 (toggle Agrupadas/Detalle) | 1, 2 |
| Decisión 4 (sparkline directo) | 7 |
| Decisión 5 (objetivo 80% opt-in) | 8 |
| Decisión 6 (vistas solo en Ctrl+K) | 10 |
| Decisión 7 (bins fijos) | 6 |
| Decisión 8 (solo donut draw-on) | 11 |
| `tipo` como dimensión | 9 |
| Las 7 trampas | 5 (cinco lugares + tests de chat), 7 (colspans), 11 (`hidden`, print, fixture, QA manual) |
| Testing del spec | Tasks 1-11; el guard de desincronización está en 5 |

**Consistencia de tipos:** `agruparAnomalias` produce `tira: [{ periodo, start_date, tuvo }]` (Task 1) y `tiraOcurrenciasSVG` consume exactamente `{ periodo, tuvo }` (Task 2). `resumenInconsistencias` produce `{ declaraConSinCriterio, declaraSinConCriterio, sinResultado, sinResponsable, total }` (Task 3) y lo consumen `renderCalidad` vía `campoResumen` (Task 4) y el tile de Ejecutivo vía `.total` (Task 6). `histogramaCierre` produce `{ etiqueta, desde, hasta, cantidad }` (Task 6) y `histogramaHTML` consume `{ etiqueta, cantidad }` (Task 6). `OBJETIVO_PCT` se define en `charts.js` (Task 8) y se usa solo ahí.

**Conteos de tests acumulados:** 473 → 485 (T1) → 494 (T2) → 507 (T3) → 514 (T4) → 518 (T5) → 528 (T6) → 531 (T7) → 537 (T8) → 540 (T9) → 553 (T10) → 557 (T11). Son estimaciones: si el número real difiere en uno o dos, lo que importa es **0 fail**, no el total exacto.
