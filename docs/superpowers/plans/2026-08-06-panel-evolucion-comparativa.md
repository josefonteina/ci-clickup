# Pestaña "Evolución" (comparativo mensual por empresa/sucursal) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar una pestaña "Evolución" al Panel de Control que muestre, como tabla-heatmap (empresa/sucursal × mes), cómo va cerrando el % de cumplimiento mes a mes — comparando entre las ~15 empresas o entre las sucursales de una empresa puntual.

**Architecture:** Reutiliza el pipeline puro-función-por-capa ya existente (`metrics.js` calcula, `charts.js` construye HTML de piezas visuales atómicas, `render.js` orquesta y arma el HTML de cada pestaña, `app.js` maneja estado y wiring de DOM). Una función nueva en `metrics.js` (`tendenciaMensualComparativa`) agrupa por empresa o sucursal reutilizando `tendenciaMensual`/`calcularCumplimiento` ya existentes; una función nueva en `charts.js` (`celdaMatrizHTML`) renderiza cada celda del heatmap como un chip de color sólido (no un fondo tintado — ver "Nota de contraste" abajo); `render.js` gana `renderEvolucion(...)`; se elimina la sección "Evolución mensual" (una sola serie) que hoy vive en Desglose porque queda redundante.

**Tech Stack:** JavaScript vanilla (ES modules), sin build step, tests con `node:test`/`node:assert/strict` (`npm test` dentro de `panel/`, que corre `node --test js/**/*.test.js`). Sin frameworks ni dependencias nuevas.

## Global Constraints

- No introducir paleta de colores nueva: reutilizar exclusivamente `--color-alto`, `--color-medio`, `--color-bajo`, `--color-sin-datos`, `--color-acento-texto` ya definidos en `panel/styles.css` (light y dark ya tienen sus propios valores ahí).
- Todo texto interpolado en HTML generado pasa por `escapeHtml` (mismo patrón que el resto de `render.js`/`charts.js`) — nunca interpolar directo.
- Nomenclatura en español para funciones/variables/`data-*`, igual que el resto del código (`renderEvolucion`, `data-evolucion-modo`, etc.).
- Cobertura de tests: `metrics.js` y `charts.js` son funciones puras — cada una lleva sus tests en el `.test.js` correspondiente. `render.js` también tiene tests (`render.test.js`, usando `container = {}` y matcheando `container.innerHTML` con regex — **no** es verdad que "render.js no tiene tests", como asumía el spec; se sigue esa convención real). `app.js` e `index.html` no tienen tests automatizados en este proyecto — se verifican manualmente.
- **Nota de contraste (reemplaza el riesgo abierto del spec):** el spec dejaba pendiente verificar contraste de "fondo tintado + texto" en las celdas. Cálculo real (fórmula de luminancia relativa WCAG) muestra que un tinte liviano (~8-15%) queda en el límite o por debajo de 4.5:1 para `--color-alto` contra fondo blanco. Este plan usa en cambio un **chip de color sólido** (fondo = color completo, texto = `var(--color-acento-texto)`, que ya es blanco en claro / `#0b1220` en oscuro) — contraste calculado ≥4.5:1 en las 8 combinaciones (4 colores × 2 temas), con margen de sobra (4.76:1 a 12.2:1). El paso de verificación visual manual (Task 7) sigue existiendo como chequeo final, no como el único mecanismo de garantía.

---

### Task 1: `tendenciaMensualComparativa` en `metrics.js`

**Files:**
- Modify: `panel/js/metrics.js:214` (agregar función nueva justo después de `tendenciaMensual`, antes de `sucursalesDeEmpresa`)
- Modify: `panel/js/metrics.test.js:3` (import), `panel/js/metrics.test.js:569` (agregar tests al final del archivo)

**Interfaces:**
- Consumes: `tendenciaMensual(group, now)` y `calcularCumplimiento(group, now)`, ya definidas en `metrics.js`.
- Produces: `tendenciaMensualComparativa(instances, campo, now = new Date())` → `Array<{ [campo]: string, meses: Array<{mes:number, esperadas:number, cumplidas:number, porcentaje:number|null}>, esperadas:number, cumplidas:number, porcentaje:number|null }>`, ordenado descendente por `porcentaje` (los `null` se tratan como -1, es decir quedan al final).

- [ ] **Step 1: Escribir los tests que van a fallar**

Editar la línea de import en `panel/js/metrics.test.js:3` para agregar `tendenciaMensualComparativa` (después de `tendenciaMensual,`):

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros, toggleFiltro, diasAtraso, atrasoAgregado, atrasoAgregadoPorEstado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, tendenciaMensualComparativa, estadoPeriodo, periodosDeSucursal, sucursalesDeEmpresa } from "./metrics.js";
```

Agregar al final del archivo (después de la línea 569, último test de `sucursalesDeEmpresa`):

```js

test("tendenciaMensualComparativa: agrupa por el campo indicado, cada grupo trae 12 meses", () => {
  const instances = [
    { empresa: "APOLO IMPORT SA", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "NEOMARKET SA", status_type: "open", date_closed: null, due_date: "2026-02-01T00:00:00Z", start_date: "2026-02-01T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "empresa", NOW);
  assert.equal(result.length, 2);
  const apolo = result.find((r) => r.empresa === "APOLO IMPORT SA");
  assert.equal(apolo.meses.length, 12);
  assert.deepEqual(apolo.meses[0], { mes: 1, esperadas: 1, cumplidas: 1, porcentaje: 100 });
  assert.equal(apolo.porcentaje, 100);
});

test("tendenciaMensualComparativa: ordena descendente por porcentaje general; los grupos sin ninguna instancia resuelta quedan al final con porcentaje null", () => {
  const instances = [
    { empresa: "A", status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "B", status_type: "open", date_closed: null, due_date: "2020-01-01T00:00:00Z", start_date: "2026-01-05T00:00:00Z" },
    { empresa: "C", status_type: "open", date_closed: null, due_date: "2099-01-01T00:00:00Z", start_date: "2026-01-05T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "empresa", NOW);
  assert.deepEqual(result.map((r) => r.empresa), ["A", "B", "C"]);
  assert.equal(result[0].porcentaje, 100);
  assert.equal(result[1].porcentaje, 0);
  assert.equal(result[2].porcentaje, null);
});

test("tendenciaMensualComparativa: agrupa por sucursal cuando ese es el campo pedido", () => {
  const instances = [
    { sucursal: "CDE", status_type: "closed", date_closed: "2026-03-10T00:00:00Z", due_date: "2026-03-10T23:59:00Z", start_date: "2026-03-05T00:00:00Z" },
    { sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-03-10T00:00:00Z", due_date: "2026-03-10T23:59:00Z", start_date: "2026-03-05T00:00:00Z" },
  ];
  const result = tendenciaMensualComparativa(instances, "sucursal", NOW);
  assert.deepEqual(result.map((r) => r.sucursal).sort(), ["CDE", "MATRIZ"]);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: FAIL — `tendenciaMensualComparativa is not defined` (o `is not a function`) en los 3 tests nuevos.

- [ ] **Step 3: Implementar la función mínima**

En `panel/js/metrics.js`, insertar inmediatamente después del cierre de `tendenciaMensual` (línea 214, antes de `export function sucursalesDeEmpresa`):

```js
export function tendenciaMensualComparativa(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries())
    .map(([key, group]) => ({
      [campo]: key,
      meses: tendenciaMensual(group, now),
      ...calcularCumplimiento(group, now),
    }))
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `node --test js/metrics.test.js`
Expected: PASS (todos, incluidos los 3 nuevos).

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar tendenciaMensualComparativa para agrupar cumplimiento mensual por empresa o sucursal"
```

---

### Task 2: `celdaMatrizHTML` en `charts.js`

**Files:**
- Modify: `panel/js/charts.js` (agregar función nueva al final del archivo, después de `rankingBarrasHTML`)
- Modify: `panel/js/charts.test.js:3-6` (import), agregar tests al final del archivo (después de la línea 254)

**Interfaces:**
- Consumes: `escapeHtml` (ya definida en el mismo archivo).
- Produces: `celdaMatrizHTML({ porcentaje: number|null, color: string, tooltip: string|null })` → string HTML de un `<td class="celda-mes">...</td>`. Si `porcentaje === null`, ignora `color` y renderiza un guion sin chip de color (`<span class="celda-sindatos">—</span>`). Si no, renderiza `<span class="celda-valor celda-${color}">${porcentaje}%</span>`.

- [ ] **Step 1: Escribir los tests que van a fallar**

Editar el import en `panel/js/charts.test.js:3-6`:

```js
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, celdaMatrizHTML, DONUT_CIRCUNFERENCIA,
  formatEvidencia, animarNumero, estiloIndicadorTab,
} from "./charts.js";
```

Agregar al final del archivo (después de la línea 254, último test de `estiloIndicadorTab`):

```js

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
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `node --test js/charts.test.js`
Expected: FAIL — `celdaMatrizHTML is not defined`.

- [ ] **Step 3: Implementar la función mínima**

Agregar al final de `panel/js/charts.js`:

```js

export function celdaMatrizHTML({ porcentaje, color, tooltip }) {
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  if (porcentaje === null) {
    return `<td class="celda-mes"${atributoTooltip}><span class="celda-sindatos">—</span></td>`;
  }
  return `<td class="celda-mes"${atributoTooltip}><span class="celda-valor celda-${color}">${porcentaje}%</span></td>`;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `node --test js/charts.test.js`
Expected: PASS (todos, incluidos los 4 nuevos).

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: agregar celdaMatrizHTML para renderizar celdas de la tabla-heatmap de evolucion"
```

---

### Task 3: `renderEvolucion` en `render.js`

**Files:**
- Modify: `panel/js/render.js:1-6` (imports), agregar función nueva al final del archivo (después de `renderHistorico`)
- Modify: `panel/js/render.test.js:3` (import), agregar tests al final del archivo (después de la línea 126)

**Interfaces:**
- Consumes: `filtrarInstanciasParaVentana`, `clasificar` (ya importadas en `render.js` desde `metrics.js`); `tendenciaMensualComparativa` (nueva, Task 1, desde `metrics.js`); `celdaMatrizHTML`, `escapeHtml` (`celdaMatrizHTML` nueva, Task 2, desde `charts.js`); `NOMBRES_MES` (const ya existente en `render.js:122`).
- Produces: `renderEvolucion(container, instances, { empresa: string, anio: number, modo: "empresa"|"sucursal", busqueda: string })` — pinta `container.innerHTML`. No modifica `instances`.

- [ ] **Step 1: Escribir los tests que van a fallar**

Editar el import en `panel/js/render.test.js:3`:

```js
import { renderResumen, renderDesglose, renderHistorico, renderEvolucion } from "./render.js";
```

Agregar al final del archivo (después de la línea 126, cierre del último test de `renderHistorico`):

```js

test("renderEvolucion: modo sucursal sin empresa seleccionada muestra estado vacio y el toggle sigue disponible", () => {
  const container = {};
  renderEvolucion(container, [], { empresa: "todas", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.match(container.innerHTML, /Elegí una empresa en el filtro/);
  assert.match(container.innerHTML, /data-evolucion-modo="empresa"/);
});

test("renderEvolucion: modo empresa muestra una fila por empresa con 12 celdas de mes mas la de promedio", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", start_date: "2026-02-05", status_type: "open", date_closed: null, due_date: "2020-01-01" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(container.innerHTML, />APOLO IMPORT SA</);
  assert.match(container.innerHTML, />NEOMARKET SA</);
  const filaApolo = container.innerHTML.split(">APOLO IMPORT SA<")[1].split("</tr>")[0];
  const celdas = filaApolo.match(/class="celda-mes"/g) || [];
  assert.equal(celdas.length, 13);
});

test("renderEvolucion: en modo empresa el nombre de fila es clickeable para drill-down; en modo sucursal no", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const contEmpresa = {};
  renderEvolucion(contEmpresa, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(contEmpresa.innerHTML, /data-evolucion-drill data-valor="APOLO IMPORT SA"/);

  const contSucursal = {};
  renderEvolucion(contSucursal, instances, { empresa: "APOLO IMPORT SA", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.doesNotMatch(contSucursal.innerHTML, /data-evolucion-drill/);
});

test("renderEvolucion: modo sucursal solo incluye instancias de la empresa activa", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", sucursal: "CDE", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", sucursal: "MATRIZ", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "APOLO IMPORT SA", anio: 2026, modo: "sucursal", busqueda: "" });
  assert.match(container.innerHTML, />CDE</);
  assert.doesNotMatch(container.innerHTML, /MATRIZ/);
});

test("renderEvolucion: la busqueda filtra filas por nombre", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
    instanciaBase({ empresa: "NEOMARKET SA", start_date: "2026-01-05", status_type: "closed", date_closed: "2026-01-06" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "neo" });
  assert.doesNotMatch(container.innerHTML, /APOLO IMPORT SA/);
  assert.match(container.innerHTML, /NEOMARKET SA/);
});

test("renderEvolucion: una instancia sin ninguna resuelta en el anio muestra celda sin datos (guion) en su mes", () => {
  const instances = [
    instanciaBase({ empresa: "APOLO IMPORT SA", start_date: "2026-03-05", status_type: "open", date_closed: null, due_date: "2099-01-01" }),
  ];
  const container = {};
  renderEvolucion(container, instances, { empresa: "todas", anio: 2026, modo: "empresa", busqueda: "" });
  assert.match(container.innerHTML, /celda-sindatos">—</);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `node --test js/render.test.js`
Expected: FAIL — `renderEvolucion is not defined`.

- [ ] **Step 3: Implementar la función mínima**

Editar el bloque de imports en `panel/js/render.js:1-6` (agregar `tendenciaMensualComparativa` a la primera línea de import y `celdaMatrizHTML` a la segunda; **no quitar todavía** `tendenciaMensual` ni `barraVerticalHTML` — los sigue usando `renderDesglose` hasta la Task 4):

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros,
  atrasoAgregadoPorEstado, tendenciaMensual, tendenciaMensualComparativa, desglosePorSucursal, periodosDeSucursal, estadoPeriodo,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, celdaMatrizHTML, escapeHtml, formatEvidencia } from "./charts.js";
```

Agregar al final de `panel/js/render.js` (después del cierre de `renderHistorico`):

```js

const NOMBRE_COLUMNA_MATRIZ = { empresa: "Empresa", sucursal: "Sucursal" };

function filaMatrizHTML(fila, campo, modo) {
  const nombre = fila[campo];
  const encabezado = modo === "empresa"
    ? `<th class="celda-entidad" scope="row" data-evolucion-drill data-valor="${escapeHtml(nombre)}" role="button" tabindex="0">${escapeHtml(nombre)}</th>`
    : `<th class="celda-entidad" scope="row">${escapeHtml(nombre)}</th>`;
  const celdasMes = fila.meses.map((m) => celdaMatrizHTML({
    porcentaje: m.porcentaje,
    color: clasificar(m.porcentaje),
    tooltip: m.porcentaje === null ? null : `${m.cumplidas} de ${m.esperadas} instancias cumplidas`,
  })).join("");
  const celdaPromedio = celdaMatrizHTML({
    porcentaje: fila.porcentaje,
    color: clasificar(fila.porcentaje),
    tooltip: fila.porcentaje === null ? null : `${fila.cumplidas} de ${fila.esperadas} instancias cumplidas`,
  });
  return `<tr>${encabezado}${celdasMes}${celdaPromedio}</tr>`;
}

function toggleEvolucionModoHTML(modo) {
  return `
    <div class="toggle" id="toggle-evolucion-modo" role="group" aria-label="Comparar por">
      <button type="button" class="toggle-btn${modo === "empresa" ? " toggle-activo" : ""}" data-evolucion-modo="empresa">Por Empresa</button>
      <button type="button" class="toggle-btn${modo === "sucursal" ? " toggle-activo" : ""}" data-evolucion-modo="sucursal">Por Sucursal</button>
    </div>`;
}

export function renderEvolucion(container, instances, { empresa, anio, modo, busqueda }) {
  if (modo === "sucursal" && empresa === "todas") {
    container.innerHTML = `
      ${toggleEvolucionModoHTML(modo)}
      <p class="estado-vacio">Elegí una empresa en el filtro para comparar sus sucursales.</p>
    `;
    return;
  }

  const campo = modo === "sucursal" ? "sucursal" : "empresa";
  const base = modo === "sucursal" ? instances.filter((i) => i.empresa === empresa) : instances;
  const filtradas = filtrarInstanciasParaVentana(base, { ventana: "anio", anio });
  let filas = tendenciaMensualComparativa(filtradas, campo);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    filas = filas.filter((f) => String(f[campo]).toLowerCase().includes(q));
  }

  container.innerHTML = `
    ${toggleEvolucionModoHTML(modo)}
    <div class="leyenda-clasificacion">
      <span class="leyenda-item"><span class="punto-estado punto-alto"></span>Alto (≥80%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-medio"></span>Medio (50–79%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-bajo"></span>Bajo (&lt;50%)</span>
      <span class="leyenda-item"><span class="punto-estado punto-sin_datos"></span>Sin datos</span>
    </div>
    <input type="search" id="evolucion-buscador" placeholder="Buscar por ${modo === "empresa" ? "empresa" : "sucursal"}" value="${escapeHtml(busqueda ?? "")}" />
    ${filas.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table class="tabla-matriz"><thead><tr>
        <th class="celda-entidad" scope="col">${NOMBRE_COLUMNA_MATRIZ[campo]}</th>
        ${NOMBRES_MES.map((m) => `<th scope="col">${m}</th>`).join("")}
        <th scope="col">Promedio</th>
      </tr></thead><tbody>
        ${filas.map((f) => filaMatrizHTML(f, campo, modo)).join("")}
      </tbody></table></div>`}
  `;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `node --test js/render.test.js`
Expected: PASS (todos, incluidos los 6 nuevos).

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js panel/js/render.test.js
git commit -m "feat: agregar renderEvolucion (tabla-heatmap comparativa por empresa/sucursal)"
```

---

### Task 4: Quitar la tendencia mensual (una sola serie) de Desglose y el código que queda muerto

**Files:**
- Modify: `panel/js/render.js` (quitar bloque `tendencia` de `renderDesglose`; quitar `tendenciaMensual` y `barraVerticalHTML` de los imports)
- Modify: `panel/js/charts.js` (quitar la función `barraVerticalHTML`)
- Modify: `panel/js/charts.test.js` (quitar `barraVerticalHTML` del import y sus 5 tests)

**Interfaces:**
- No agrega interfaces nuevas — es limpieza de código que queda sin uso tras la Task 3.

- [ ] **Step 1: Confirmar que `barraVerticalHTML` no se usa en ningún otro lugar antes de borrarlo**

Run: `grep -rn "barraVerticalHTML" panel/js`
Expected: solo 3 coincidencias — la definición en `charts.js`, el uso dentro del bloque `tendencia` de `renderDesglose` en `render.js`, y el import + los tests en `charts.test.js`. Si aparece en algún otro archivo, no continuar con este Task sin revisar ese uso.

- [ ] **Step 2: Quitar el bloque de tendencia mensual de `renderDesglose`**

En `panel/js/render.js`, dentro de `renderDesglose`, quitar la línea:

```js
  const tendencia = ventana === "anio" ? tendenciaMensual(filtradas) : null;
```

Y quitar el bloque condicional dentro del template de `container.innerHTML` (entre el cierre de `.grafico-barras` y el `<h3>Por Código de Tarea</h3>`):

```js
    ${tendencia ? `
      <h3>Evolución mensual</h3>
      <div class="tendencia-mensual">
        ${tendencia.map((t, idx) => barraVerticalHTML({
          id: `mes-${t.mes}`, label: NOMBRES_MES[idx], porcentaje: t.porcentaje, color: clasificar(t.porcentaje),
          tooltip: t.porcentaje === null ? "Sin datos aún" : `${t.cumplidas} de ${t.esperadas} instancias cumplidas`,
          indice: idx,
        })).join("")}
      </div>` : ""}
```

- [ ] **Step 3: Quitar los imports que quedaron sin uso en `render.js`**

Confirmar con `grep -n "tendenciaMensual\b" panel/js/render.js` y `grep -n "barraVerticalHTML" panel/js/render.js` que ninguno de los dos aparece ya fuera de la línea de import (si el Step 2 se hizo bien, no deberían aparecer). Editar las líneas de import (las mismas de la Task 3, Step 3) para quitarlos:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros,
  atrasoAgregadoPorEstado, tendenciaMensualComparativa, desglosePorSucursal, periodosDeSucursal, estadoPeriodo,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML, rankingBarrasHTML, celdaMatrizHTML, escapeHtml, formatEvidencia } from "./charts.js";
```

- [ ] **Step 4: Correr los tests de `render.js` y verificar que siguen pasando**

Run: `node --test js/render.test.js`
Expected: PASS (nada dependía del bloque de tendencia mensual de Desglose — no hay test que lo cubriera).

- [ ] **Step 5: Quitar `barraVerticalHTML` de `charts.js` y de `charts.test.js`**

En `panel/js/charts.js`, borrar la función completa:

```js
export function barraVerticalHTML({ id, label, porcentaje, color, tooltip, indice }) {
  const alto = anchoBarraPct(porcentaje);
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  const atributoIndice = indice != null ? ` style="--i: ${Number(indice)}"` : "";
  return `<div class="barra-vertical-col" id="${escapedId}"${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${texto}">
    <div class="barra-vertical-track"><div class="barra-vertical-relleno barra-${color}" style="height: ${alto}%"></div></div>
    <span class="barra-vertical-valor">${texto}</span>
    <span class="barra-vertical-label">${escapedLabel}</span>
  </div>`;
}
```

En `panel/js/charts.test.js`, quitar `barraVerticalHTML` del import (queda `anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, rankingBarrasHTML, celdaMatrizHTML, DONUT_CIRCUNFERENCIA, formatEvidencia, animarNumero, estiloIndicadorTab`) y borrar estos 5 tests:

```js
test("barraVerticalHTML: alto proporcional al porcentaje y clase de color", () => { ... });
test("barraVerticalHTML: sin datos muestra guion", () => { ... });
test("barraVerticalHTML: escapa HTML en el label", () => { ... });
test("barraVerticalHTML: con indice agrega --i inline", () => { ... });
test("barraVerticalHTML: con tooltip agrega data-tooltip escapado", () => { ... });
```

(Son los 5 tests entre el que dice `"barraVerticalHTML: alto proporcional..."` y el que dice `"barraVerticalHTML: con tooltip agrega data-tooltip escapado"`, inclusive — justo antes de los tests de `animarNumero`.)

- [ ] **Step 6: Correr toda la suite y verificar que pasa**

Run (desde `panel/`): `npm test`
Expected: PASS — ninguna referencia rota a `barraVerticalHTML`.

- [ ] **Step 7: Commit**

```bash
git add panel/js/render.js panel/js/charts.js panel/js/charts.test.js
git commit -m "refactor: quitar la tendencia mensual de una sola serie de Desglose (redundante con la pestaña Evolucion)"
```

---

### Task 5: Cablear la pestaña nueva en `index.html` y `app.js`

**Files:**
- Modify: `panel/index.html:51-57` (nav de tabs), `panel/index.html:65-70` (secciones)
- Modify: `panel/js/app.js:2` (import), `panel/js/app.js:40-59` (estado), `panel/js/app.js:157-190` (`rerender`), `panel/js/app.js:206-349` (`wireFiltros`)

**Interfaces:**
- Consumes: `renderEvolucion` (Task 3, desde `render.js`).
- No produce interfaces nuevas para otros archivos — es la capa final de wiring de DOM.

- [ ] **Step 1: Agregar el tab y la sección en `index.html`**

En `panel/index.html:51-57`, agregar el botón de tab después de "Desglose":

```html
    <nav id="tabs">
      <button data-tab="resumen" class="tab-active">Resumen</button>
      <button data-tab="desglose">Desglose</button>
      <button data-tab="evolucion">Evolución</button>
      <button data-tab="anomalias">Anomalías</button>
      <button data-tab="historico">Histórico</button>
      <span id="tabs-indicador" aria-hidden="true"></span>
    </nav>
```

En `panel/index.html:65-70`, agregar la sección después de `tab-desglose`:

```html
      <div id="main-contenido">
        <section id="tab-resumen" class="tab-panel"></section>
        <section id="tab-desglose" class="tab-panel" hidden></section>
        <section id="tab-evolucion" class="tab-panel" hidden></section>
        <section id="tab-anomalias" class="tab-panel" hidden></section>
        <section id="tab-historico" class="tab-panel" hidden></section>
      </div>
```

- [ ] **Step 2: Agregar el import y el estado en `app.js`**

En `panel/js/app.js:2`:

```js
import { renderResumen, renderDesglose, renderAnomalias, renderHistorico, renderEvolucion } from "./render.js";
```

En el objeto `state` (`panel/js/app.js:40-59`), agregar dos campos (después de `agruparPor: "area",`):

```js
  evolucionModo: "empresa",
  evolucionBusqueda: "",
```

- [ ] **Step 3: Llamar a `renderEvolucion` desde `rerender()`**

En `panel/js/app.js`, dentro de `rerender()` (después de la llamada a `renderDesglose` y antes de la llamada a `renderAnomalias`):

```js
  renderEvolucion(document.getElementById("tab-evolucion"), state.snapshot.instances, {
    empresa: state.empresa, anio: state.anio, modo: state.evolucionModo, busqueda: state.evolucionBusqueda,
  });
```

- [ ] **Step 4: Agregar el manejo de clicks del toggle de modo y del drill-down**

En `panel/js/app.js`, dentro de `wireFiltros()`, en el listener de click sobre `main`, agregar este bloque inmediatamente antes de `const agruparEl = e.target.closest("[data-agrupar-por]");`:

```js
    const evolucionModoEl = e.target.closest("[data-evolucion-modo]");
    if (evolucionModoEl) {
      state.evolucionModo = evolucionModoEl.dataset.evolucionModo;
      rerender();
      return;
    }

    const evolucionDrillEl = e.target.closest("[data-evolucion-drill]");
    if (evolucionDrillEl) {
      state.empresa = evolucionDrillEl.dataset.valor;
      poblarSucursales(state.snapshot.instances, state.empresa);
      document.getElementById("filtro-empresa").value = state.empresa;
      state.sucursal = "todas";
      document.getElementById("filtro-sucursal").value = "todas";
      state.evolucionModo = "sucursal";
      rerender();
      return;
    }

```

- [ ] **Step 5: Conectar el buscador al manejador genérico de búsqueda**

En `panel/js/app.js`, en la constante `BUSQUEDA_STATE_KEY` (dentro de `wireFiltros()`):

```js
  const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda", "anomalias-buscador": "anomaliasBusqueda", "historico-buscador": "historicoBusqueda", "evolucion-buscador": "evolucionBusqueda" };
```

- [ ] **Step 6: Correr toda la suite y verificar que sigue pasando**

Run (desde `panel/`): `npm test`
Expected: PASS. (`app.js` no tiene tests automatizados — este paso solo confirma que no se rompió nada en los archivos que sí los tienen.)

- [ ] **Step 7: Commit**

```bash
git add panel/index.html panel/js/app.js
git commit -m "feat: cablear la pestana Evolucion (tab, estado, toggle de modo, drill-down y buscador)"
```

---

### Task 6: Estilos de la tabla-heatmap en `styles.css`

**Files:**
- Modify: `panel/styles.css:314` (agregar `#evolucion-buscador` al selector compartido de buscadores)
- Modify: `panel/styles.css` (agregar bloque nuevo de estilos, después del bloque de media query de `.rankings`/mobile en la línea 333, antes de la regla `[role="button"]:focus-visible` en la línea 335)

**Interfaces:** Ninguna — solo CSS, sin impacto en JS.

- [ ] **Step 1: Sumar `#evolucion-buscador` al selector de buscadores existente**

En `panel/styles.css:314`:

```css
#desglose-buscador, #anomalias-buscador, #historico-buscador, #evolucion-buscador {
  padding: 6px 10px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-bg); color: var(--color-texto); margin: 8px 0; width: 100%; max-width: 320px;
}
```

- [ ] **Step 2: Agregar los estilos nuevos de la tabla-heatmap**

Insertar este bloque después de la línea 333 (cierre del `@media (max-width: 640px)` que ajusta `.rankings`) y antes de la línea 335 (`[role="button"]:focus-visible`):

```css
.leyenda-clasificacion { display: flex; gap: 16px; flex-wrap: wrap; margin: 8px 0 16px; font-size: 0.85rem; color: var(--color-texto-secundario); }
.leyenda-item { display: inline-flex; align-items: center; }
.punto-estado.punto-sin_datos { background: var(--color-sin-datos); }

.tabla-matriz th, .tabla-matriz td { text-align: center; font-variant-numeric: tabular-nums; }
.tabla-matriz .celda-entidad {
  text-align: left; position: sticky; left: 0; z-index: 1;
  background: var(--color-bg-card);
}
.tabla-matriz thead th.celda-entidad { z-index: 3; }
.tabla-matriz .celda-entidad[data-evolucion-drill] { cursor: pointer; }
.tabla-matriz .celda-entidad[data-evolucion-drill]:hover { color: var(--color-acento); }

.celda-valor {
  display: inline-block; min-width: 42px; padding: 2px 6px; border-radius: 4px;
  font-weight: 600; color: var(--color-acento-texto);
}
.celda-valor.celda-alto { background: var(--color-alto); }
.celda-valor.celda-medio { background: var(--color-medio); }
.celda-valor.celda-bajo { background: var(--color-bajo); }
.celda-sindatos { color: var(--color-texto-secundario); }
```

- [ ] **Step 3: Commit**

```bash
git add panel/styles.css
git commit -m "style: agregar estilos de la tabla-heatmap de Evolucion (chips de color, columna sticky, leyenda)"
```

---

### Task 7: Verificación manual end-to-end

**Files:** Ninguno modificado — solo verificación.

**Interfaces:** N/A.

- [ ] **Step 1: Correr toda la suite de tests una vez más de punta a punta**

Run (desde `panel/`): `npm test`
Expected: PASS, todos los archivos `.test.js`.

- [ ] **Step 2: Levantar el panel localmente**

Run (desde `panel/`): `vercel dev`
(Requiere `panel/.env.local` con `PANEL_PASSWORD`, `PANEL_SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` ya presentes — confirmar con `cat panel/.env.local` si el comando pide alguna variable faltante.)

- [ ] **Step 3: Probar el flujo completo en el navegador**

Abrir el panel, iniciar sesión, y verificar manualmente:
- La pestaña "Evolución" aparece entre "Desglose" y "Anomalías" y carga sin error de consola.
- Modo "Por Empresa" (default): una fila por empresa, 12 columnas de mes + "Promedio", ordenadas de mayor a menor %.
- Click en el nombre de una empresa: cambia el filtro global de Empresa a esa empresa, pasa a modo "Por Sucursal" y muestra sus sucursales.
- Con el filtro global de Empresa en "Todas las empresas" y el toggle en "Por Sucursal": aparece el estado vacío pidiendo elegir una empresa.
- El buscador filtra filas por nombre en ambos modos.
- Las celdas sin datos muestran un guion en gris, sin chip de color.
- La columna de nombre queda fija (sticky) al hacer scroll horizontal en una ventana angosta (probar con las herramientas de desarrollador en modo mobile, ~375px).
- La pestaña "Desglose" ya no muestra la sección "Evolución mensual" antigua.

- [ ] **Step 4: Verificar contraste visualmente en ambos temas**

Con las herramientas de desarrollador del navegador, forzar `prefers-color-scheme: light` y luego `dark`, e inspeccionar un chip de cada color (alto/medio/bajo) con el selector de color/contraste del inspector (por ejemplo, el picker de contraste de Chrome DevTools al inspeccionar el texto). Confirmar que ninguno marca advertencia de contraste (deberían pasar AA holgadamente según el cálculo de la sección "Nota de contraste" arriba — esto es una confirmación visual, no un nuevo cálculo).

- [ ] **Step 5: Confirmar que no queda ningún resto de la sección vieja**

Run: `grep -rn "Evolución mensual\|tendencia-mensual\|barraVerticalHTML" panel/`
Expected: sin resultados (aparte de, potencialmente, este mismo plan/spec en `docs/`, que no cuenta).

Si algún paso de esta task falla, volver a la task correspondiente (1-6), corregir, y repetir la verificación — no marcar esta task como completa hasta que los 5 pasos pasen.

## Self-Review

- **Cobertura del spec:** ubicación (Task 5), forma tabla-heatmap (Task 2/3), dos modos + drill-down (Task 3/5), redundancia con Desglose eliminada (Task 4), alcance temporal via `state.anio` (Task 3/5, sin selector propio), frecuencias via `filtrarInstanciasParaVentana` con `ventana: "anio"` (Task 3), riesgo de contraste resuelto con chip sólido en vez de tinte (Global Constraints + Task 6), riesgo de volumen en modo sucursal mitigado con buscador + scroll (`tabla-scroll` ya tiene `max-height: 70vh; overflow-y: auto`, Task 6 no necesita agregarlo). Todo cubierto.
- **Placeholders:** ninguno — cada step tiene código real, comandos reales y resultados esperados concretos.
- **Consistencia de tipos/nombres:** `campo` es siempre `"empresa"|"sucursal"` en `tendenciaMensualComparativa`, `filaMatrizHTML` y `renderEvolucion`. `modo` es siempre `"empresa"|"sucursal"` en `renderEvolucion`, `toggleEvolucionModoHTML` y el wiring de `app.js`. `celdaMatrizHTML({ porcentaje, color, tooltip })` se llama igual en Task 2 (test) y Task 3 (uso real). Verificado.
