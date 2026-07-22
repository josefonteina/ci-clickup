# Filtros cruzados en Anomalías Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la pestaña Anomalías del Panel de Control, hacer que un click en una barra de cualquiera de los 4 gráficos (Sucursal/Área/Sector/Criterio) filtre todos los demás gráficos y la tabla de detalle, permitiendo acumular varios filtros a la vez (uno por campo).

**Architecture:** Nuevo estado independiente `state.anomaliasFiltros` (array de `{campo, valor}`) en `panel/js/app.js`, separado del `state.filtro` único que ya usan Resumen/Desglose (sin tocar). Dos funciones puras nuevas en `panel/js/metrics.js` (`aplicarFiltros`, `toggleFiltro`) hacen la intersección AND y la lógica de agregar/reemplazar/toggle. `renderAnomalias` (`panel/js/render.js`) calcula cada uno de los 4 gráficos excluyendo el filtro de su propio campo (self-exclusion / cross-filter estándar) y la tabla con la intersección completa. `rankingBarrasHTML` (`panel/js/charts.js`) gana un parámetro opcional `valorActivo` para resaltar la barra activa de cada gráfico.

**Tech Stack:** JavaScript vanilla (ES modules), `node --test` como test runner del panel (`panel/package.json`).

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-22-anomalias-filtros-cruzados-design.md`.
- Alcance: **solo** la pestaña Anomalías. Resumen y Desglose no se tocan — siguen usando `state.filtro` (único) tal cual existe hoy.
- `state.anomaliasFiltros`: array de `{ campo, valor }`, como máximo un filtro activo por campo (`sucursal`, `area`, `sector_lista`, `criterio`). Distintos campos se combinan con AND.
- Reglas de click sobre una barra con campo `C` y valor `V`: si no hay filtro activo para `C` → se agrega; si hay uno para `C` con otro valor → se reemplaza; si hay uno para `C` con el mismo valor `V` → se saca (toggle off).
- Cada uno de los 4 gráficos se calcula excluyendo el filtro de su **propio** campo, pero aplicando todos los demás filtros activos (self-exclusion). La tabla de Detalle aplica **todos** los filtros activos (intersección completa).
- Cada chip de filtro activo tiene su propio botón ✕ para sacar ese filtro puntual. No hay botón "limpiar todos".
- Mapeo de campo a etiqueta de chip: `sucursal` → "Sucursal", `area` → "Área de Control", `sector_lista` → "Sector", `criterio` → "Criterio".
- No se permite más de un valor simultáneo para el mismo campo (un click en otra barra del mismo gráfico reemplaza, no suma).
- Los filtros de Anomalías persisten al cambiar de pestaña/ventana/mes — solo se quitan a mano (por chip o clickeando de nuevo la barra activa).

---

### Task 1: Funciones puras de filtrado en `metrics.js`

**Files:**
- Modify: `panel/js/metrics.js` (agregar después de `rankingAnomalias`, línea 122)
- Test: `panel/js/metrics.test.js` (agregar después de los tests de `rankingAnomalias`, línea 196, antes del test de `diasAtraso`)

**Interfaces:**
- Produces: `aplicarFiltros(anomalias: Array<object>, filtros: Array<{campo: string, valor: string}>) => Array<object>` — intersección AND: aplica cada filtro en orden sobre el array, comparando `String(fila[campo]) === String(valor)`.
- Produces: `toggleFiltro(filtros: Array<{campo, valor}>, campo: string, valor: string) => Array<{campo, valor}>` — dado el estado actual de filtros y un click nuevo, devuelve el array resultante (agrega / reemplaza / saca), sin mutar el array recibido.
- Ambas funciones son puras (sin DOM, sin estado global) — las usarán Task 2 (`render.js`, solo `aplicarFiltros`) y Task 3 (`app.js`, solo `toggleFiltro`).

- [ ] **Step 1: Escribir los tests que fallan**

En `panel/js/metrics.test.js`, agregar estos tests inmediatamente después de la línea 196 (después del test `"rankingAnomalias: labelField opcional..."`, antes de `test("diasAtraso: ...")`):

```js
test("aplicarFiltros: sin filtros devuelve todo sin cambios", () => {
  const anomalias = [{ sucursal: "CDE" }, { sucursal: "MATRIZ" }];
  assert.deepEqual(aplicarFiltros(anomalias, []), anomalias);
});

test("aplicarFiltros: un filtro deja solo las filas que matchean ese campo", () => {
  const anomalias = [{ sucursal: "CDE", area: "OPERACIONES" }, { sucursal: "MATRIZ", area: "OPERACIONES" }];
  const result = aplicarFiltros(anomalias, [{ campo: "sucursal", valor: "CDE" }]);
  assert.deepEqual(result, [{ sucursal: "CDE", area: "OPERACIONES" }]);
});

test("aplicarFiltros: varios filtros se combinan con AND (interseccion)", () => {
  const anomalias = [
    { sucursal: "CDE", area: "OPERACIONES" },
    { sucursal: "CDE", area: "TESORERÍA" },
    { sucursal: "MATRIZ", area: "OPERACIONES" },
  ];
  const result = aplicarFiltros(anomalias, [{ campo: "sucursal", valor: "CDE" }, { campo: "area", valor: "OPERACIONES" }]);
  assert.deepEqual(result, [{ sucursal: "CDE", area: "OPERACIONES" }]);
});

test("toggleFiltro: agrega un filtro nuevo para un campo sin filtro activo", () => {
  const result = toggleFiltro([], "sucursal", "CDE");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "CDE" }]);
});

test("toggleFiltro: click en otra barra del mismo campo reemplaza el valor", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "sucursal", "MATRIZ");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "MATRIZ" }]);
});

test("toggleFiltro: click en la barra ya activa la saca (toggle off)", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "sucursal", "CDE");
  assert.deepEqual(result, []);
});

test("toggleFiltro: un campo distinto se agrega sin afectar los existentes", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  const result = toggleFiltro(filtros, "area", "OPERACIONES");
  assert.deepEqual(result, [{ campo: "sucursal", valor: "CDE" }, { campo: "area", valor: "OPERACIONES" }]);
});

test("toggleFiltro: no muta el array recibido", () => {
  const filtros = [{ campo: "sucursal", valor: "CDE" }];
  toggleFiltro(filtros, "area", "OPERACIONES");
  assert.deepEqual(filtros, [{ campo: "sucursal", valor: "CDE" }]);
});
```

Actualizar el import de la línea 3 de `panel/js/metrics.test.js` agregando `aplicarFiltros, toggleFiltro` a la lista:

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros, toggleFiltro, diasAtraso, atrasoAgregado, atrasoAgregadoPorEstado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, estadoPeriodo, periodosDeSucursal } from "./metrics.js";
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — `aplicarFiltros is not defined` / `toggleFiltro is not defined` (no existen todavía en `metrics.js`).

- [ ] **Step 3: Implementar las funciones**

En `panel/js/metrics.js`, agregar inmediatamente después de `rankingAnomalias` (después de la línea 122, antes de `export function diasAtraso`):

```js
export function aplicarFiltros(anomalias, filtros) {
  return filtros.reduce((acc, f) => acc.filter((a) => String(a[f.campo]) === String(f.valor)), anomalias);
}

export function toggleFiltro(filtros, campo, valor) {
  const existente = filtros.find((f) => f.campo === campo);
  if (existente && existente.valor === valor) {
    return filtros.filter((f) => f.campo !== campo);
  }
  if (existente) {
    return filtros.map((f) => (f.campo === campo ? { campo, valor } : f));
  }
  return [...filtros, { campo, valor }];
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test`
Expected: PASS — todos los tests, incluidos los 8 nuevos.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar aplicarFiltros y toggleFiltro para filtros cruzados en Anomalias"
```

---

### Task 2: Gráficos cruzados y chips múltiples (`charts.js` + `render.js` + CSS)

**Files:**
- Modify: `panel/js/charts.js:70-82` (`rankingBarrasHTML`)
- Test: `panel/js/charts.test.js` (agregar después de la línea 88, tests existentes de `rankingBarrasHTML`)
- Modify: `panel/js/render.js:1-6` (import), `panel/js/render.js:231-297` (`renderAnomalias`)
- Modify: `panel/styles.css:192-196` (`.chip-filtro-activo`)

**Interfaces:**
- Consumes: `aplicarFiltros(anomalias, filtros)` de Task 1 (`panel/js/metrics.js`).
- Consumes: `rankingAnomalias(anomalias, campo, labelField?)` (ya existente, sin cambios).
- Produces: `rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo, valorActivo })` — `valorActivo` es un parámetro opcional nuevo; cuando se pasa, la barra cuyo `String(r[campo]) === String(valorActivo)` se renderiza con la clase `barra-activa` (vía el `activa` que `barraHorizontalHTML` ya soporta). Sin `valorActivo`, el comportamiento es idéntico al actual.
- Produces: `renderAnomalias(container, instances, { ventana, anio, mes, filtros, orden, busqueda })` — el parámetro se llama ahora `filtros` (array), reemplazando al `filtro` (objeto único) que tenía antes. Task 3 (`app.js`) debe pasarle `filtros: state.anomaliasFiltros`.

- [ ] **Step 1: Escribir el test que falla para `valorActivo`**

En `panel/js/charts.test.js`, agregar después de la línea 88 (después del test `"rankingBarrasHTML: ranking vacio devuelve string vacio"`):

```js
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
```

- [ ] **Step 2: Correr los tests para verificar que el primero falla**

Run: `cd panel && npm test`
Expected: FAIL en `"rankingBarrasHTML: valorActivo marca solo la barra correspondiente como activa"` (ninguna barra tiene `barra-activa` porque `rankingBarrasHTML` todavía no usa `valorActivo`).

- [ ] **Step 3: Implementar `valorActivo` en `rankingBarrasHTML`**

Reemplazar en `panel/js/charts.js:70-82`:

```js
export function rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo }) {
  if (ranking.length === 0) return "";
  const max = Math.max(...ranking.map((r) => r.count));
  return ranking.map((r, idx) => barraHorizontalHTML({
    id: `${idPrefijo}-${idx}`,
    label: labelField ? r[labelField] : String(r[campo]),
    porcentaje: (r.count / max) * 100,
    color: "accent",
    valorTexto: String(r.count),
    filtroCampo,
    filtroValor: r[campo],
  })).join("");
}
```

por:

```js
export function rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo, valorActivo }) {
  if (ranking.length === 0) return "";
  const max = Math.max(...ranking.map((r) => r.count));
  return ranking.map((r, idx) => barraHorizontalHTML({
    id: `${idPrefijo}-${idx}`,
    label: labelField ? r[labelField] : String(r[campo]),
    porcentaje: (r.count / max) * 100,
    color: "accent",
    valorTexto: String(r.count),
    filtroCampo,
    filtroValor: r[campo],
    activa: valorActivo != null && String(r[campo]) === String(valorActivo),
  })).join("");
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && npm test`
Expected: PASS — todos los tests, incluidos los 2 nuevos de `rankingBarrasHTML`.

- [ ] **Step 5: Actualizar el import de `metrics.js` en `render.js`**

En `panel/js/render.js:1-6`, reemplazar:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregadoPorEstado, tendenciaMensual, desglosePorSucursal, periodosDeSucursal, estadoPeriodo,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, escapeHtml, formatEvidencia } from "./charts.js";
```

por:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros,
  atrasoAgregadoPorEstado, tendenciaMensual, desglosePorSucursal, periodosDeSucursal, estadoPeriodo,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, escapeHtml, formatEvidencia } from "./charts.js";
```

- [ ] **Step 6: Reescribir `renderAnomalias`**

Reemplazar `panel/js/render.js:231-297` (toda la función `renderAnomalias`) por:

```js
const ETIQUETA_CAMPO_ANOMALIA = {
  sucursal: "Sucursal",
  area: "Área de Control",
  sector_lista: "Sector",
  criterio: "Criterio",
};

export function renderAnomalias(container, instances, { ventana, anio, mes, filtros, orden, busqueda }) {
  // Filtro solo por fecha (no por frecuencia): a diferencia del % de cumplimiento,
  // las anomalías de tareas S/necesidad también deben verse acá — de lo contrario
  // quedan invisibles en todo el panel.
  const filtradas = filtrarInstanciasPorFecha(instances, { ventana, anio, mes });
  const anomaliasBase = anomaliasDe(filtradas);

  const seccionRanking = (titulo, ranking, opts) => `
    <div>
      <h3>${titulo}</h3>
      ${rankingBarrasHTML(ranking, opts) || `<p class="estado-vacio">No hay anomalías para esta selección.</p>`}
    </div>`;

  const graficoCruzado = (campo, titulo, idPrefijo) => {
    const otrosFiltros = filtros.filter((f) => f.campo !== campo);
    const subset = aplicarFiltros(anomaliasBase, otrosFiltros);
    const ranking = rankingAnomalias(subset, campo);
    const activo = filtros.find((f) => f.campo === campo)?.valor ?? null;
    return seccionRanking(titulo, ranking, { campo, filtroCampo: campo, idPrefijo, valorActivo: activo });
  };

  let anomalias = aplicarFiltros(anomaliasBase, filtros);

  if (busqueda) {
    const q = busqueda.toLowerCase();
    anomalias = anomalias.filter((a) =>
      String(a.cod).includes(q) || a.nombre.toLowerCase().includes(q) || a.criterio.toLowerCase().includes(q));
  }
  if (orden) {
    const { campo, dir } = orden;
    anomalias = [...anomalias].sort((a, b) => {
      const va = a[campo] ?? "", vb = b[campo] ?? "";
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  container.innerHTML = `
    ${filtros.length > 0 ? `<div class="chips-filtro-activos">${filtros.map((f) => `
      <div class="chip-filtro-activo">${escapeHtml(ETIQUETA_CAMPO_ANOMALIA[f.campo] ?? f.campo)}: ${escapeHtml(f.valor)} <button data-limpiar-filtro data-campo="${escapeHtml(f.campo)}">✕</button></div>`).join("")}</div>` : ""}
    <div class="rankings">
      ${graficoCruzado("sucursal", "Por Sucursal", "rk-sucursal")}
      ${graficoCruzado("area", "Por Área de Control", "rk-area")}
      ${graficoCruzado("sector_lista", "Por Sector", "rk-sector")}
      ${graficoCruzado("criterio", "Por Criterio", "rk-criterio")}
    </div>
    <h3>Detalle</h3>
    <input type="search" id="anomalias-buscador" placeholder="Buscar por código, nombre o criterio" value="${escapeHtml(busqueda ?? "")}" />
    ${anomalias.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("empresa", "Empresa", orden)}
        ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
        ${encabezadoOrdenable("sector_lista", "Sector", orden)}
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("responsable", "Responsable", orden)}
        ${encabezadoOrdenable("periodo", "Período", orden)}
        ${encabezadoOrdenable("criterio", "Criterio", orden)}
        ${encabezadoOrdenable("evidencia", "Evidencia", orden)}
        <th>Comentario</th>
      </tr></thead><tbody>
        ${anomalias.map((a) => `
          <tr>
            <td>${escapeHtml(a.empresa)}</td><td>${escapeHtml(a.sucursal)}</td><td>${escapeHtml(a.sector_lista ?? "")}</td><td>${a.cod}</td><td>${escapeHtml(a.nombre)}</td>
            <td>${escapeHtml(a.responsable ?? "")}</td>
            <td>${escapeHtml(a.periodo)}</td><td>${escapeHtml(a.criterio)}</td><td>${formatEvidencia(a.evidencia)}</td>
            <td class="comentario-celda" data-toggle-comentario role="button" tabindex="0">${escapeHtml(a.comentario ?? "")}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

Importante: `aplicarFiltroActivo` (definida en `panel/js/render.js:76-82`) NO se toca — la sigue usando `renderDesglose` y debe quedar exactamente igual.

- [ ] **Step 7: Agregar el contenedor de chips múltiples en el CSS**

En `panel/styles.css`, reemplazar (líneas 192-196):

```css
.chip-filtro-activo {
  display: inline-flex; align-items: center; gap: 6px; margin-bottom: 12px;
  padding: 4px 10px; border-radius: 999px; background: var(--color-bg); border: 1px solid var(--color-borde);
}
.chip-filtro-activo button { border: none; background: none; cursor: pointer; font-weight: 700; color: var(--color-texto-secundario); }
```

por:

```css
.chip-filtro-activo {
  display: inline-flex; align-items: center; gap: 6px; margin-bottom: 12px;
  padding: 4px 10px; border-radius: 999px; background: var(--color-bg); border: 1px solid var(--color-borde);
}
.chip-filtro-activo button { border: none; background: none; cursor: pointer; font-weight: 700; color: var(--color-texto-secundario); }

.chips-filtro-activos { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 12px; }
.chips-filtro-activos .chip-filtro-activo { margin-bottom: 0; }
```

(`.chip-filtro-activo` sola, sin el wrapper, la siguen usando Resumen/Desglose sin cambios — el wrapper nuevo solo se usa desde `renderAnomalias`.)

- [ ] **Step 8: Correr toda la suite para confirmar que no hay regresiones**

Run: `cd panel && npm test`
Expected: PASS — todos los tests (incluidos los de Task 1 y los 2 nuevos de este task). `render.js`/`app.js` no tienen tests unitarios (convención ya establecida en este proyecto), así que esto no cubre `renderAnomalias` directamente — la verificación de esa parte es manual (ver sección final del plan).

- [ ] **Step 9: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js panel/js/render.js panel/styles.css
git commit -m "feat: graficos cruzados y chips multiples en Anomalias (render.js/charts.js)"
```

---

### Task 3: Estado y wiring de clicks en `app.js`

**Files:**
- Modify: `panel/js/app.js:1-20` (imports + estado inicial)
- Modify: `panel/js/app.js:93-96` (llamada a `renderAnomalias` dentro de `rerender()`)
- Modify: `panel/js/app.js:141-159` (click handler: bloques `filtroEl` y `limpiarEl`)

**Interfaces:**
- Consumes: `toggleFiltro(filtros, campo, valor)` de Task 1 (`panel/js/metrics.js`).
- Consumes: `renderAnomalias(container, instances, { ventana, anio, mes, filtros, orden, busqueda })` de Task 2 (`panel/js/render.js`) — nota que el parámetro se llama `filtros`, no `filtro`.
- No produce ninguna interfaz nueva para otros tasks — este es el último task de código del plan.

No hay tests unitarios para `app.js` hoy (es wiring de DOM/eventos, sin test harness — misma convención ya establecida para `render.js`). La verificación de este task es manual, junto con el resto del flujo (ver sección final del plan).

- [ ] **Step 1: Agregar el import de `toggleFiltro` y el estado inicial**

En `panel/js/app.js`, línea 2, reemplazar:

```js
import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
```

por:

```js
import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
import { toggleFiltro } from "./metrics.js";
```

En el objeto `state` (línea 5-20), agregar `anomaliasFiltros: [],` inmediatamente después de `filtro: null,` (línea 12):

```js
const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
  anomaliasFiltros: [],
  agruparPor: "area",
  desgloseOrden: null,
  desgloseBusqueda: "",
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
  anomaliasOrden: null,
  anomaliasBusqueda: "",
};
```

- [ ] **Step 2: Pasar `state.anomaliasFiltros` a `renderAnomalias`**

En `rerender()` (`panel/js/app.js:93-96`), reemplazar:

```js
  renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    filtro: state.filtro, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
  });
```

por:

```js
  renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    filtros: state.anomaliasFiltros, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
  });
```

- [ ] **Step 3: Reescribir el manejo de click en gráficos y chips**

En el click handler (`panel/js/app.js:141-159`), reemplazar:

```js
    const filtroEl = e.target.closest("[data-filtro-campo]");
    if (filtroEl) {
      const tabActual = document.querySelector("#tabs button.tab-active").dataset.tab;
      state.filtro = {
        tab: filtroEl.dataset.filtroTab || tabActual,
        campo: filtroEl.dataset.filtroCampo,
        valor: filtroEl.dataset.filtroValor,
      };
      if (filtroEl.dataset.filtroTab) activarTab(filtroEl.dataset.filtroTab);
      rerender();
      return;
    }

    const limpiarEl = e.target.closest("[data-limpiar-filtro]");
    if (limpiarEl) {
      state.filtro = null;
      rerender();
      return;
    }
```

por:

```js
    const filtroEl = e.target.closest("[data-filtro-campo]");
    if (filtroEl) {
      const tabActual = document.querySelector("#tabs button.tab-active").dataset.tab;
      if (filtroEl.dataset.filtroTab) {
        state.filtro = {
          tab: filtroEl.dataset.filtroTab,
          campo: filtroEl.dataset.filtroCampo,
          valor: filtroEl.dataset.filtroValor,
        };
        activarTab(filtroEl.dataset.filtroTab);
        rerender();
        return;
      }
      if (tabActual === "anomalias") {
        state.anomaliasFiltros = toggleFiltro(state.anomaliasFiltros, filtroEl.dataset.filtroCampo, filtroEl.dataset.filtroValor);
        rerender();
        return;
      }
      state.filtro = {
        tab: tabActual,
        campo: filtroEl.dataset.filtroCampo,
        valor: filtroEl.dataset.filtroValor,
      };
      rerender();
      return;
    }

    const limpiarEl = e.target.closest("[data-limpiar-filtro]");
    if (limpiarEl) {
      if (limpiarEl.dataset.campo) {
        state.anomaliasFiltros = state.anomaliasFiltros.filter((f) => f.campo !== limpiarEl.dataset.campo);
      } else {
        state.filtro = null;
      }
      rerender();
      return;
    }
```

Notar: los chips de Resumen (`data-filtro-tab="desglose"`) y las barras propias de Desglose (sin `data-filtro-tab`, `tabActual === "desglose"`) siguen usando `state.filtro` exactamente igual que antes — la única rama nueva es `tabActual === "anomalias"`.

- [ ] **Step 4: Correr la suite completa para confirmar que no hay regresiones**

Run: `cd panel && npm test`
Expected: PASS — `app.js` no tiene tests propios, así que este comando solo confirma que `metrics.js`/`charts.js` (que sí se tocaron en Tasks 1-2) siguen sin romperse.

- [ ] **Step 5: Commit**

```bash
git add panel/js/app.js
git commit -m "feat: wiring de filtros cruzados en Anomalias (app.js)"
```

---

## Verificación manual (la ejecuta el usuario, no un subagente)

`render.js` y `app.js` no tienen tests unitarios — la verificación real de este comportamiento (clicks, resaltado de barras, chips) requiere un navegador. Basado en la experiencia del plan anterior de esta misma pestaña: **este paso lo corre el usuario directamente**, no un subagente implementador (no hay forma segura de que un subagente obtenga `PANEL_PASSWORD`/`UPSTASH_*`, que solo existen en Vercel para Preview/Production, no Development).

Checklist a validar en `vercel dev` (pestaña Anomalías, con datos de más de una empresa/sucursal si es posible):

1. Click en una barra de Sucursal → aparece su chip (`Sucursal: <valor> ✕`), la tabla se filtra, los otros 3 gráficos se acotan por esa sucursal, y el propio gráfico de Sucursal sigue mostrando todas las sucursales con la elegida resaltada (no desaparecen las demás).
2. Con ese filtro activo, click en una barra de Área de Control → aparecen los 2 chips a la vez, la tabla queda con la intersección de ambos filtros, y cada gráfico sigue excluyendo solo su propio eje.
3. Click de nuevo en la misma barra de Sucursal ya activa → se saca ese filtro (su chip desaparece), el de Área sigue activo.
4. Click en la ✕ de un chip → saca ese filtro puntual sin afectar al otro.
5. Cambiar de pestaña (Resumen o Desglose) y volver a Anomalías → los filtros siguen activos.
6. El buscador de texto libre y el orden de columnas de la tabla de Detalle siguen funcionando sobre el resultado filtrado.
7. Confirmar que Resumen y Desglose no cambiaron de comportamiento (su filtro único sigue funcionando igual que antes de este plan).
