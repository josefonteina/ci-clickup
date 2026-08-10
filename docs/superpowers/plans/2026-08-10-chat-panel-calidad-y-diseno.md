# Chat del Panel — calidad de respuestas y diseño visual — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Fix the chat widget on the Panel de Control so it never silently mis-answers a question because of a name typo/abbreviation or the wrong tool for "how's today going", and give it a consistent, deterministic visual presentation (chips + rendered Markdown) instead of raw text dumps.

**Architecture:** All logic lives in pure, exported functions in `panel/js/chat.js`/`panel/js/metrics.js` that are unit-tested with `node:test` against plain JS objects (no DOM). The only DOM-touching code (`renderMensaje`, `enviarPregunta`, `initChat`) stays a thin wrapper around those pure functions and is verified manually in `vercel dev`, matching how the rest of `chat.js` is already tested today.

**Tech Stack:** Vanilla JS (ES modules), `node:test`/`node:assert/strict`, Python (`http.server`-based Vercel function), no new dependencies.

## Global Constraints

- No new npm/pip dependencies — this codebase intentionally has zero runtime dependencies in `panel/js/*.js` and a single `requests` dependency in `panel/api/*.py`.
- Every user-facing string stays in Spanish, matching the rest of the panel and the existing system prompt.
- `calcularCumplimiento` and `agruparYCalcular` (`panel/js/metrics.js`) keep their exact current return shape — they're consumed by the real Resumen/Desglose tabs (`panel/js/render.js`) and by existing tests with exact `deepEqual` assertions. Any new fields for the chat are merged only inside `panel/js/chat.js`'s dispatch functions, never inside `metrics.js`'s shared functions.
- Colors: reuse the existing tokens only (`--color-alto/medio/bajo/sin-datos`, `.badge-cumplida_a_tiempo`/`.badge-en_plazo`/`.badge-vencida_abierta`/`.badge-sin_datos` already in `panel/styles.css`) — no new hex values.
- Test command for JS: `node --test panel/js/<file>.test.js` (from repo root) or `cd panel && npm test` (all files).

---

### Task 1: `resumenEstados` — conteo por estado en `metrics.js`

**Files:**
- Modify: `panel/js/metrics.js` (add function after `estadoPeriodo`, currently ending at line 325)
- Test: `panel/js/metrics.test.js` (add tests after the `estadoPeriodo` tests, currently ending at line 576; update the import list at line 3)

**Interfaces:**
- Produces: `resumenEstados(instances, now = new Date())` → `{ cumplida_a_tiempo: number, cumplida_tarde: number, en_plazo: number, vencida_abierta: number, total: number }`. Consumes `estadoPeriodo` (already exported in this file).

- [ ] **Step 1: Write the failing tests**

Add to `panel/js/metrics.test.js`, right after the last `estadoPeriodo` test (after the block ending at line 576):

```js
test("resumenEstados: cuenta instancias por cada bucket de estadoPeriodo", () => {
  const instances = [
    { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" }, // cumplida_a_tiempo
    { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" }, // cumplida_tarde
    { status_type: "open", due_date: "2026-07-10T00:00:00Z", date_closed: null }, // vencida_abierta
    { status_type: "open", due_date: "2026-07-20T00:00:00Z", date_closed: null }, // en_plazo
  ];
  assert.deepEqual(resumenEstados(instances, NOW), {
    cumplida_a_tiempo: 1, cumplida_tarde: 1, en_plazo: 1, vencida_abierta: 1, total: 4,
  });
});

test("resumenEstados: sin instancias devuelve todos los conteos en cero", () => {
  assert.deepEqual(resumenEstados([], NOW), {
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 0,
  });
});
```

Update the import at the top of the file (line 3) to include `resumenEstados`:

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, filtrarInstanciasPorDia, filtrarInstanciasPorRango, filtrarHistoricoPorFecha, rangoSemana, rangoQuincena, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, aplicarFiltros, toggleFiltro, diasAtraso, atrasoAgregado, atrasoAgregadoPorEstado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, tendenciaMensualComparativa, tendenciaMensualComparativaTarea, estadoPeriodo, periodosDeSucursal, sucursalesDeEmpresa, sectoresDeSucursal, resumenEstados } from "./metrics.js";
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test panel/js/metrics.test.js`
Expected: FAIL — `resumenEstados is not defined` / import error.

- [ ] **Step 3: Implement `resumenEstados`**

In `panel/js/metrics.js`, add immediately after the `estadoPeriodo` function (after its closing `}`, currently line 325):

```js
export function resumenEstados(instances, now = new Date()) {
  const conteo = { cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 };
  for (const i of instances) conteo[estadoPeriodo(i, now)]++;
  return { ...conteo, total: instances.length };
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test panel/js/metrics.test.js`
Expected: PASS (all tests, including the two new ones).

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar resumenEstados (conteo por estado) a metrics.js"
```

---

### Task 2: Matching tolerante de nombres en `chat.js`

**Files:**
- Modify: `panel/js/chat.js` — add `resolverNombre`; rewrite `porEmpresaSucursalArea` (lines 59-75), `requerirSucursalSinAmbiguedad` (lines 118-127), the `sector_lista` branch of `get_evolucion` (lines 173-181), and `get_historico` (lines 205-212)
- Test: `panel/js/chat.test.js` (add tests after line 379, the end of the file)

**Interfaces:**
- Produces (internal, not exported — tested indirectly via `ejecutarTool`, same convention as `porEmpresaSucursalArea`/`requerirSucursalSinAmbiguedad` today): `resolverNombre(instances, campo, valorPedido)` → returns the real matching value from `instances[i][campo]`, or `null` if `valorPedido` is falsy, or throws `Error` if 0 or 2+ candidates match.
- Consumes: `normalizar` and `valoresUnicos` (already defined in this file).

- [ ] **Step 1: Write the failing tests**

Add to `panel/js/chat.test.js`, after the last test (end of file, after line 379):

```js
test("ejecutarTool: nombre de empresa parcial/abreviado ('Neomarket') se resuelve a 'NEOMARKET SA' si es la unica candidata", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "Neomarket" });
  assert.deepEqual(resultado, { esperadas: 2, cumplidas: 1, porcentaje: 50 });
});

test("ejecutarTool: nombre de empresa que no matchea ni exacto ni parcial devuelve un error explicito, no un resultado vacio", () => {
  const resultado = ejecutarTool(INSTANCES, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "Empresa Inexistente" });
  assert.match(resultado.error, /Empresa Inexistente/);
  assert.match(resultado.error, /NEOMARKET SA/);
});

test("ejecutarTool: nombre de empresa ambiguo tras match parcial (matchea mas de una empresa real) devuelve un error explicito", () => {
  const instances = [
    { empresa: "DUCHEFF SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T23:59:00Z", status_type: "open" },
    { empresa: "TRENTINO SA", sucursal: "MATRIZ", frecuencia: "Mensual", start_date: "2026-07-01T00:00:00Z", due_date: "2026-07-31T23:59:00Z", status_type: "open" },
  ];
  const resultado = ejecutarTool(instances, "get_cumplimiento", { anio: 2026, mes: 7, ventana: "mes", empresa: "SA" });
  assert.match(resultado.error, /DUCHEFF SA/);
  assert.match(resultado.error, /TRENTINO SA/);
});

test("ejecutarTool: get_historico resuelve empresa/sucursal parcial contra el propio historico, no contra instances", () => {
  const historico = [
    { empresa: "NEOMARKET SA", sucursal: "CDE", cod: 10, nombre: "Tarea 10", periodo: "2026-06-01", due_date: "2026-06-01T23:59:00Z", archivado_en: "2026-07-05T10:00:00Z" },
  ];
  const resultado = ejecutarTool([], "get_historico", { anio: 2026, mes: 7, empresa: "Neomarket" }, historico);
  assert.equal(resultado.total, 1);
  assert.equal(resultado.registros[0].sucursal, "CDE");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test panel/js/chat.test.js`
Expected: FAIL — first test gets `{ esperadas: 0, cumplidas: 0, porcentaje: null }` instead of the real numbers (today's exact-match bug); second/third tests get `{ esperadas: 0, ... }` instead of an `.error`; fourth test gets `total: 0` instead of `1`.

- [ ] **Step 3: Implement `resolverNombre` and wire it in**

In `panel/js/chat.js`, add this function right after `clavesConVariasEmpresas` (after its closing `}`, currently line 57) and before `porEmpresaSucursalArea`:

```js
// Antes, filtrar por "empresa"/"sucursal"/"area"/"responsable" exigia coincidencia EXACTA
// (normalizada) -- un nombre corto/abreviado (ej. "Neomarket" en vez de "NEOMARKET SA") no
// matcheaba nada y devolvia 0 filas en silencio, sin ningun error, haciendo que el chat
// reportara "no hay tareas" como si fuera un dato real. Prueba match exacto primero; si no hay,
// intenta un match parcial (contains, normalizado) -- con una sola candidata la resuelve sola,
// con 0 o 2+ candidatas lanza un error explicito en vez de devolver un resultado vacio.
function resolverNombre(instances, campo, valorPedido) {
  if (!valorPedido) return null;
  if (instances.some((i) => normalizar(i[campo]) === normalizar(valorPedido))) return valorPedido;

  const candidatos = [...new Set(
    instances.map((i) => i[campo]).filter((v) => v && normalizar(v).includes(normalizar(valorPedido)))
  )];
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length === 0) {
    const disponibles = valoresUnicos(instances, campo);
    throw new Error(`No encontre "${valorPedido}" en "${campo}". Valores reales disponibles: ${disponibles.join(", ")}.`);
  }
  throw new Error(`"${valorPedido}" es ambiguo para "${campo}" -- podria ser: ${candidatos.join(", ")}.`);
}
```

Replace `porEmpresaSucursalArea` (lines 59-75) with:

```js
function porEmpresaSucursalArea(instances, args) {
  const empresa = resolverNombre(instances, "empresa", args.empresa);
  const sucursal = resolverNombre(instances, "sucursal", args.sucursal);
  const area = resolverNombre(instances, "area", args.area);
  const responsable = resolverNombre(instances, "responsable", args.responsable);

  if (sucursal && !empresa) {
    const empresas = empresasConEsaSucursal(instances, sucursal);
    if (empresas.size > 1) {
      throw new Error(
        `Hay ${empresas.size} empresas con una sucursal llamada "${sucursal}" (${[...empresas].join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
      );
    }
  }
  return instances.filter((i) => {
    if (empresa && normalizar(i.empresa) !== normalizar(empresa)) return false;
    if (sucursal && normalizar(i.sucursal) !== normalizar(sucursal)) return false;
    if (area && normalizar(i.area) !== normalizar(area)) return false;
    if (responsable && normalizar(i.responsable) !== normalizar(responsable)) return false;
    return true;
  });
}
```

Replace `requerirSucursalSinAmbiguedad` (lines 118-127) with:

```js
function requerirSucursalSinAmbiguedad(instances, empresaPedida) {
  const empresa = resolverNombre(instances, "empresa", empresaPedida);
  if (empresa) return instances.filter((i) => normalizar(i.empresa) === normalizar(empresa));
  const ambiguas = clavesConVariasEmpresas(instances, "sucursal");
  if (ambiguas.length > 0) {
    throw new Error(
      `Hay sucursales con el mismo nombre en mas de una empresa (${ambiguas.join(", ")}) -- especifica tambien la empresa para no mezclarlas.`
    );
  }
  return instances;
}
```

In the `get_evolucion` dispatch, replace the `sector_lista` branch (lines 173-181) with:

```js
    if (args.campo === "sector_lista") {
      if (!args.empresa || !args.sucursal) {
        throw new Error("Para evolucion por sector hace falta indicar tambien 'empresa' y 'sucursal'.");
      }
      const empresa = resolverNombre(instances, "empresa", args.empresa);
      const sucursal = resolverNombre(instances, "sucursal", args.sucursal);
      const base = instances.filter(
        (i) => normalizar(i.empresa) === normalizar(empresa) && normalizar(i.sucursal) === normalizar(sucursal)
      );
      return tendenciaMensualComparativa(base, args.campo);
    }
```

Replace `get_historico` in `TOOL_DISPATCH` (lines 205-212) with:

```js
  get_historico: (instances, args, historico) => {
    // Resuelve contra "historico", no contra "instances" -- get_historico es un dato
    // deliberadamente desacoplado del snapshot de tareas vivas (ver test de mas abajo).
    const empresa = resolverNombre(historico, "empresa", args.empresa);
    const sucursal = resolverNombre(historico, "sucursal", args.sucursal);
    const filtrado = filtrarHistoricoPorFecha(historico, { anio: args.anio, mes: args.mes }).filter((h) => {
      if (empresa && normalizar(h.empresa) !== normalizar(empresa)) return false;
      if (sucursal && normalizar(h.sucursal) !== normalizar(sucursal)) return false;
      return true;
    });
    return { total: filtrado.length, registros: filtrado.slice(0, 30) };
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test panel/js/chat.test.js`
Expected: PASS — all tests, including the 4 new ones and every pre-existing test (exact-match behavior is preserved as the first branch of `resolverNombre`).

- [ ] **Step 5: Commit**

```bash
git add panel/js/chat.js panel/js/chat.test.js
git commit -m "fix: matching tolerante de empresa/sucursal/area/responsable en el chat"
```

---

### Task 3: `get_cumplimiento`/`get_desglose` devuelven conteo por estado

**Files:**
- Modify: `panel/js/chat.js` — import `resumenEstados`; rewrite `get_cumplimiento` and `get_desglose` in `TOOL_DISPATCH`
- Test: `panel/js/chat.test.js` — update 6 existing exact-shape assertions, add 1 new test

**Interfaces:**
- Consumes: `resumenEstados(instances, now)` from Task 1 (`panel/js/metrics.js`).
- Produces: `get_cumplimiento`'s tool result now has shape `{ esperadas, cumplidas, porcentaje, cumplida_a_tiempo, cumplida_tarde, en_plazo, vencida_abierta, total }`. `get_desglose` with `campo: "sucursal"` returns rows with the same 4 extra fields (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`) plus `total`, merged onto each `{ sucursal, esperadas, cumplidas, porcentaje }` row; `get_desglose` with any other `campo` is unchanged.

- [ ] **Step 1: Write the failing tests**

In `panel/js/chat.test.js`, add the `resumenEstados` import (top import line, add `resumenEstados` — not needed directly by the test file itself since we assert through `ejecutarTool`, so no import change needed here). Update these 5 existing assertions to their new expected shape:

Line 67 (test `"ejecutarTool: get_cumplimiento delega en calcularCumplimiento sobre el subconjunto filtrado"`):

```js
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
```

Line 125 (test `"ejecutarTool: get_cumplimiento con 'fecha' responde el dia puntual, no el acumulado del anio"`):

```js
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 0, porcentaje: 0,
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 1,
  });
```

Line 164 (test `"ejecutarTool: get_cumplimiento con ventana 'semana' calcula sobre esa semana..."`):

```js
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
```

Line 200 (test `"ejecutarTool: sucursal compartida SI se resuelve si se especifica tambien la empresa"`):

```js
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 1, porcentaje: 100,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1,
  });
```

Line 205 (test `"ejecutarTool: sucursal sin ambiguedad real (una sola empresa la tiene) no requiere especificar empresa"`):

```js
  assert.deepEqual(resultado, {
    esperadas: 1, cumplidas: 0, porcentaje: 0,
    cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 1,
  });
```

Also update the new test from Task 2 (`"nombre de empresa parcial/abreviado..."`), since it also calls `get_cumplimiento`:

```js
  assert.deepEqual(resultado, {
    esperadas: 2, cumplidas: 1, porcentaje: 50,
    cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2,
  });
```

Update line 295 (test `"ejecutarTool: get_desglose campo='sucursal' con 'empresa' se resuelve sin ambiguedad"`):

```js
  assert.deepEqual(resultado, [{
    sucursal: "MATRIZ", esperadas: 1, cumplidas: 1, porcentaje: 100,
    cumplida_a_tiempo: 0, cumplida_tarde: 1, en_plazo: 0, vencida_abierta: 0, total: 1,
  }]);
```

Add one new test, after the `get_desglose` tests (after line 296):

```js
test("ejecutarTool: get_desglose con campo distinto de 'sucursal' no agrega el conteo por estado (shape sin cambios)", () => {
  const resultado = ejecutarTool(INSTANCES, "get_desglose", { campo: "responsable", anio: 2026, mes: 7, ventana: "mes" });
  assert.deepEqual(Object.keys(resultado[0]).sort(), ["cumplidas", "esperadas", "porcentaje", "responsable"].sort());
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test panel/js/chat.test.js`
Expected: FAIL — the updated `deepEqual` assertions fail because `get_cumplimiento`/`get_desglose` don't yet return the extra fields.

- [ ] **Step 3: Implement the merge**

Add `resumenEstados` to the import from `./metrics.js` at the top of `panel/js/chat.js` (insert right after `calcularCumplimiento,`):

```js
import {
  filtrarInstanciasParaVentana,
  filtrarInstanciasPorFecha,
  filtrarInstanciasPorDia,
  filtrarInstanciasPorRango,
  filtrarHistoricoPorFecha,
  rangoSemana,
  rangoQuincena,
  calcularCumplimiento,
  resumenEstados,
  agruparYCalcular,
  agruparYCalcularAtraso,
  anomaliasDe,
  rankingAnomalias,
  tendenciaMensualComparativa,
  estadoPeriodo,
  diasAtraso,
  sucursalesDeEmpresa,
} from "./metrics.js";
```

Replace the `get_cumplimiento` and `get_desglose` entries in `TOOL_DISPATCH` with:

```js
  get_cumplimiento: (instances, args) => {
    const filtradas = instanciasFiltradas(instances, args);
    return { ...calcularCumplimiento(filtradas), ...resumenEstados(filtradas) };
  },
  get_desglose: (instances, args) => {
    const filtradas = requerirSucursalSinAmbiguedad(
      instanciasFiltradas(instances, args),
      args.campo === "sucursal" ? args.empresa : undefined
    );
    const filas = agruparYCalcular(filtradas, args.campo);
    // El conteo por estado (para las tarjetas de resumen del chat) solo se agrega cuando se
    // agrupa por sucursal -- es el unico caso que la Parte 2 del diseño necesita; los demas
    // campos (area/frecuencia/cod/responsable) mantienen el shape original de agruparYCalcular.
    if (args.campo !== "sucursal") return filas;
    return filas.map((fila) => ({
      ...fila,
      ...resumenEstados(filtradas.filter((i) => i.sucursal === fila.sucursal)),
    }));
  },
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test panel/js/chat.test.js`
Expected: PASS — all tests.

- [ ] **Step 5: Commit**

```bash
git add panel/js/chat.js panel/js/chat.test.js
git commit -m "feat: get_cumplimiento y get_desglose(sucursal) devuelven conteo por estado"
```

---

### Task 4: Markdown-lite para el texto del modelo

**Files:**
- Modify: `panel/js/chat.js` — add and export `markdownLiteAHtml`
- Test: `panel/js/chat.test.js` — add tests, update the import line

**Interfaces:**
- Produces: `export function markdownLiteAHtml(texto)` → sanitized HTML string. Consumes: `escapeHtml` (already imported from `./charts.js`).

- [ ] **Step 1: Write the failing tests**

Update the `chat.js` import at the top of `panel/js/chat.test.js` (line 3) to add `markdownLiteAHtml`:

```js
import { instanciasFiltradas, valoresUnicos, ejecutarTool, markdownLiteAHtml } from "./chat.js";
```

Add these tests at the end of the file:

```js
test("markdownLiteAHtml: negrita se convierte en <strong>", () => {
  assert.equal(markdownLiteAHtml("**NEOMARKET SA**"), "<p><strong>NEOMARKET SA</strong></p>");
});

test("markdownLiteAHtml: lista numerada consecutiva se convierte en <ol><li>", () => {
  const texto = "1. Primera tarea\n2. Segunda tarea";
  assert.equal(markdownLiteAHtml(texto), "<ol><li>Primera tarea</li><li>Segunda tarea</li></ol>");
});

test("markdownLiteAHtml: lista con vinetas consecutiva se convierte en <ul><li>", () => {
  const texto = "- Item uno\n- Item dos";
  assert.equal(markdownLiteAHtml(texto), "<ul><li>Item uno</li><li>Item dos</li></ul>");
});

test("markdownLiteAHtml: parrafos separados por linea en blanco quedan en <p> distintos", () => {
  const texto = "Resumen arriba.\n\nDetalle abajo.";
  assert.equal(markdownLiteAHtml(texto), "<p>Resumen arriba.</p><p>Detalle abajo.</p>");
});

test("markdownLiteAHtml: salto de linea simple dentro de un parrafo se convierte en <br>", () => {
  assert.equal(markdownLiteAHtml("Linea 1\nLinea 2"), "<p>Linea 1<br>Linea 2</p>");
});

test("markdownLiteAHtml: escapa HTML antes de aplicar markdown (sin XSS)", () => {
  const texto = "<script>alert(1)</script> **ok**";
  assert.equal(markdownLiteAHtml(texto), "<p>&lt;script&gt;alert(1)&lt;/script&gt; <strong>ok</strong></p>");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test panel/js/chat.test.js`
Expected: FAIL — `markdownLiteAHtml is not a function` / import error.

- [ ] **Step 3: Implement `markdownLiteAHtml`**

Add to `panel/js/chat.js`, right after the `MAX_VUELTAS`/`chatHistory` state declarations (before `widgetEls`, currently around line 233):

```js
function aplicarNegrita(texto) {
  return texto.replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>");
}

// Renderer de Markdown minimo y seguro: escapa TODO el texto primero (nunca al reves), y
// solo despues envuelve el resultado ya escapado en las etiquetas que controlamos (<strong>,
// <li>, <p>, <br>) -- sin libreria nueva, alcanza con lo que el system prompt ya genera
// (negrita, listas, parrafos). Sin soporte de links/tablas/codigo a proposito (CLAUDE.md).
export function markdownLiteAHtml(texto) {
  const escapado = escapeHtml(texto);
  return escapado
    .split(/\n{2,}/)
    .map((bloque) => {
      const lineas = bloque.split("\n");
      if (lineas.every((l) => /^\d+\.\s/.test(l.trim()))) {
        return `<ol>${lineas.map((l) => `<li>${aplicarNegrita(l.replace(/^\d+\.\s/, "").trim())}</li>`).join("")}</ol>`;
      }
      if (lineas.every((l) => /^[-*]\s/.test(l.trim()))) {
        return `<ul>${lineas.map((l) => `<li>${aplicarNegrita(l.replace(/^[-*]\s/, "").trim())}</li>`).join("")}</ul>`;
      }
      return `<p>${lineas.map(aplicarNegrita).join("<br>")}</p>`;
    })
    .join("");
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test panel/js/chat.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add panel/js/chat.js panel/js/chat.test.js
git commit -m "feat: renderer markdown-lite para el texto del chat"
```

---

### Task 5: Tarjeta de resumen (chips) determinística

**Files:**
- Modify: `panel/js/chat.js` — add and export `construirTarjetaResumen` and `tarjetaResumenAHtml`
- Test: `panel/js/chat.test.js` — add tests, update the import line

**Interfaces:**
- Consumes: the tool-result shapes produced by Task 3 (`get_cumplimiento`'s merged object; `get_desglose(campo="sucursal")`'s per-row merged object).
- Produces: `export function construirTarjetaResumen(nombreTool, args, resultado)` → `{ filas: [{ etiqueta: string, counts: object }] } | null`. `export function tarjetaResumenAHtml(tarjeta)` → HTML string (`""` if `tarjeta` is falsy).

- [ ] **Step 1: Write the failing tests**

Update the `chat.js` import in `panel/js/chat.test.js` again to add both new names:

```js
import { instanciasFiltradas, valoresUnicos, ejecutarTool, markdownLiteAHtml, construirTarjetaResumen, tarjetaResumenAHtml } from "./chat.js";
```

Add these tests at the end of the file:

```js
test("construirTarjetaResumen: get_cumplimiento devuelve una fila con etiqueta armada desde los args", () => {
  const resultado = { esperadas: 2, cumplidas: 1, porcentaje: 50, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 1, total: 2 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { empresa: "NEOMARKET SA", fecha: "2026-08-10" }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "NEOMARKET SA — 2026-08-10", counts: resultado }] });
});

test("construirTarjetaResumen: get_cumplimiento sin empresa/sucursal/fecha usa mes/anio para la etiqueta", () => {
  const resultado = { esperadas: 1, cumplidas: 1, porcentaje: 100, cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 1 };
  const tarjeta = construirTarjetaResumen("get_cumplimiento", { anio: 2026, mes: 7 }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "7/2026", counts: resultado }] });
});

test("construirTarjetaResumen: get_desglose con campo sucursal devuelve una fila por sucursal", () => {
  const resultado = [
    { sucursal: "BOX ABASTO", esperadas: 8, cumplidas: 8, porcentaje: 100, cumplida_a_tiempo: 8, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0, total: 8 },
  ];
  const tarjeta = construirTarjetaResumen("get_desglose", { campo: "sucursal" }, resultado);
  assert.deepEqual(tarjeta, { filas: [{ etiqueta: "BOX ABASTO", counts: resultado[0] }] });
});

test("construirTarjetaResumen: get_desglose con otro campo (no sucursal) no genera tarjeta", () => {
  const resultado = [{ area: "Finanzas", esperadas: 1, cumplidas: 1, porcentaje: 100 }];
  assert.equal(construirTarjetaResumen("get_desglose", { campo: "area" }, resultado), null);
});

test("construirTarjetaResumen: una tool sin mapeo (ej listar_instancias) no genera tarjeta", () => {
  assert.equal(construirTarjetaResumen("listar_instancias", {}, { total: 0, tareas: [] }), null);
});

test("construirTarjetaResumen: un resultado con error no genera tarjeta", () => {
  assert.equal(construirTarjetaResumen("get_cumplimiento", { anio: 2026 }, { error: "algo salio mal" }), null);
});

test("tarjetaResumenAHtml: renderiza un chip por cada estado con conteo > 0, con las clases badge- existentes", () => {
  const tarjeta = { filas: [{ etiqueta: "BOX ABASTO", counts: { cumplida_a_tiempo: 8, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.match(html, /BOX ABASTO/);
  assert.match(html, /badge-cumplida_a_tiempo/);
  assert.match(html, /8 cumplida a tiempo/);
  assert.doesNotMatch(html, /badge-en_plazo/);
});

test("tarjetaResumenAHtml: si todos los conteos son cero muestra un chip neutro 'sin tareas'", () => {
  const tarjeta = { filas: [{ etiqueta: "CD LUQUE", counts: { cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.match(html, /sin tareas/);
  assert.match(html, /badge-sin_datos/);
});

test("tarjetaResumenAHtml: escapa la etiqueta (nombre de empresa/sucursal viene de datos externos)", () => {
  const tarjeta = { filas: [{ etiqueta: "<b>hack</b>", counts: { cumplida_a_tiempo: 1, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 } }] };
  const html = tarjetaResumenAHtml(tarjeta);
  assert.doesNotMatch(html, /<b>hack<\/b>/);
  assert.match(html, /&lt;b&gt;hack&lt;\/b&gt;/);
});

test("tarjetaResumenAHtml: sin tarjeta (null) devuelve string vacio", () => {
  assert.equal(tarjetaResumenAHtml(null), "");
});
```

- [ ] **Step 2: Run tests to verify they fail**

Run: `node --test panel/js/chat.test.js`
Expected: FAIL — `construirTarjetaResumen`/`tarjetaResumenAHtml` not defined.

- [ ] **Step 3: Implement both functions**

Add to `panel/js/chat.js`, right after `markdownLiteAHtml` (from Task 4):

```js
function etiquetaResumen(args) {
  const partes = [args.empresa, args.sucursal].filter(Boolean);
  if (args.fecha) partes.push(args.fecha);
  else if (args.mes != null && args.anio != null) partes.push(`${args.mes}/${args.anio}`);
  else if (args.anio != null) partes.push(String(args.anio));
  return partes.length ? partes.join(" — ") : "Resultado";
}

// Las tarjetas de resumen las construye el codigo, nunca el modelo de IA -- un LLM no puede
// garantizar un formato visual exacto en texto libre (la primera version de este chat mandaba
// una lista cruda en vez de un resumen). Solo get_cumplimiento y get_desglose(sucursal) mapean
// limpio a "conteo por estado agrupado"; el resto de las tools sigue mostrandose como texto.
export function construirTarjetaResumen(nombreTool, args, resultado) {
  if (!resultado || resultado.error) return null;
  if (nombreTool === "get_cumplimiento") {
    return { filas: [{ etiqueta: etiquetaResumen(args), counts: resultado }] };
  }
  if (nombreTool === "get_desglose" && args?.campo === "sucursal") {
    return { filas: resultado.map((r) => ({ etiqueta: r.sucursal, counts: r })) };
  }
  return null;
}

const ESTADO_ORDEN = ["cumplida_a_tiempo", "cumplida_tarde", "en_plazo", "vencida_abierta"];
const ESTADO_LABEL = {
  cumplida_a_tiempo: "cumplida a tiempo",
  cumplida_tarde: "cumplida tarde",
  en_plazo: "en plazo",
  vencida_abierta: "vencida",
};

export function tarjetaResumenAHtml(tarjeta) {
  if (!tarjeta || !tarjeta.filas.length) return "";
  const filasHtml = tarjeta.filas.map((fila) => {
    const chips = ESTADO_ORDEN
      .filter((estado) => (fila.counts[estado] ?? 0) > 0)
      .map((estado) => `<span class="chat-chip-estado badge-${estado}">${fila.counts[estado]} ${ESTADO_LABEL[estado]}</span>`)
      .join("");
    const contenidoChips = chips || `<span class="chat-chip-estado badge-sin_datos">sin tareas</span>`;
    return `<div class="chat-tarjeta-fila"><span class="chat-tarjeta-etiqueta">${escapeHtml(fila.etiqueta)}</span>${contenidoChips}</div>`;
  }).join("");
  return `<div class="chat-tarjeta-resumen">${filasHtml}</div>`;
}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `node --test panel/js/chat.test.js`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add panel/js/chat.js panel/js/chat.test.js
git commit -m "feat: tarjeta de resumen (chips) deterministica para el chat"
```

---

### Task 6: Conectar markdown/tarjeta al render del widget

**Files:**
- Modify: `panel/js/chat.js` — `renderMensaje` and `enviarPregunta` (currently lines 245-299)

**Interfaces:**
- Consumes: `markdownLiteAHtml` (Task 4), `construirTarjetaResumen`/`tarjetaResumenAHtml` (Task 5).
- No new exports — this task only changes the DOM-facing glue.

- [ ] **Step 1: Implement**

This task has no automated test (DOM manipulation isn't covered by `node:test` in this codebase — `initChat`/`renderMensaje`/`enviarPregunta` are exercised manually today, same convention this task follows). Write the implementation directly.

Replace `renderMensaje`'s body (currently lines 245-253) — change only the `innerHTML` line:

```js
function renderMensaje(rol, texto) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = `chat-mensaje chat-mensaje--${rol}`;
  div.innerHTML = markdownLiteAHtml(texto);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
  return div;
}
```

Add a sibling render function right after it:

```js
function renderTarjeta(tarjeta) {
  const { mensajes } = widgetEls();
  const div = document.createElement("div");
  div.className = "chat-mensaje chat-mensaje--asistente chat-mensaje--tarjeta";
  div.innerHTML = tarjetaResumenAHtml(tarjeta);
  mensajes.appendChild(div);
  mensajes.scrollTop = mensajes.scrollHeight;
}
```

Replace `enviarPregunta` (currently lines 259-299) with:

```js
async function enviarPregunta(textoUsuario) {
  chatHistory.push({ role: "user", parts: [{ text: textoUsuario }] });
  renderMensaje("usuario", textoUsuario);
  const cargando = renderMensaje("cargando", "Pensando…");

  let ultimaTarjeta = null;
  let vueltas = 0;
  while (vueltas < MAX_VUELTAS) {
    let data;
    try {
      const resp = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ contents: chatHistory }),
      });
      data = await resp.json();
    } catch {
      cargando.remove();
      renderMensaje("asistente", "No pude responder, proba de nuevo en un momento.");
      return;
    }

    const parts = data.parts || [];
    chatHistory.push({ role: "model", parts });
    const functionCall = parts.find((p) => p.functionCall)?.functionCall;

    if (!functionCall) {
      cargando.remove();
      if (ultimaTarjeta) renderTarjeta(ultimaTarjeta);
      renderMensaje("asistente", extraerTexto(parts) || "No pude responder, proba reformular la pregunta.");
      return;
    }

    const resultado = ejecutarTool(getInstances(), functionCall.name, functionCall.args || {}, getHistorico());
    const tarjeta = construirTarjetaResumen(functionCall.name, functionCall.args || {}, resultado);
    if (tarjeta) ultimaTarjeta = tarjeta;
    chatHistory.push({
      role: "user",
      parts: [{ functionResponse: { name: functionCall.name, response: { result: resultado } } }],
    });
    vueltas++;
  }
  cargando.remove();
  renderMensaje("asistente", "No pude completar la respuesta, proba reformular la pregunta.");
}
```

- [ ] **Step 2: Run the existing automated tests to confirm no regression**

Run: `node --test panel/js/chat.test.js`
Expected: PASS (this task doesn't change any tested function, only DOM glue).

- [ ] **Step 3: Manual verification in `vercel dev`**

From `panel/`, run `vercel dev`, open the panel, log in, and in the chat:
1. Ask a question that triggers `get_cumplimiento` for a single company/day (e.g. "cómo va Neomarket hoy" — using the short name on purpose) — confirm a chip row renders above the model's text, and the text itself renders bold/lists instead of literal `**`/`1. `.
2. Ask a question spanning multiple sucursales (e.g. "cómo va Neomarket este mes por sucursal") — confirm one chip row per sucursal.
3. Ask a help/usage question (e.g. "qué significa Quincenal") — confirm no chip card renders, only text.
4. Ask about a made-up company name — confirm the assistant asks for clarification instead of claiming "no hay tareas".

- [ ] **Step 4: Commit**

```bash
git add panel/js/chat.js
git commit -m "feat: renderizar markdown-lite y tarjeta de resumen en el widget de chat"
```

---

### Task 7: System prompt — resumen primero, uso correcto del nuevo conteo por estado

**Files:**
- Modify: `panel/api/chat.py` — `_system_instruction()` (currently lines 41-81) and the `get_cumplimiento` entry's `"description"` in `TOOLS` (currently lines 114-119)

**Interfaces:** None (prompt text only, no code interface changes).

- [ ] **Step 1: Implement**

No automated test for prompt text (same convention as the rest of `chat.py` — verified manually against the real Gemini API). Replace `_system_instruction()` entirely with:

```python
def _system_instruction() -> str:
    hoy = datetime.now(PARAGUAY_TZ).strftime("%Y-%m-%d")
    return (
        f"Hoy es {hoy} (hora Paraguay). Usa siempre esta fecha como 'ahora' -- "
        "nunca asumas el anio/mes actual por tu cuenta de entrenamiento. Si te preguntan por "
        "'hoy' o por un dia puntual (no un mes ni el anio completo), pasa el parametro 'fecha' "
        "en formato YYYY-MM-DD (usa la fecha de hoy de arriba si dicen 'hoy') en las tools que lo "
        "acepten -- eso filtra por el dia exacto en vez de traer el acumulado del mes o del anio, "
        "que es un dato distinto al que te estan pidiendo. Si preguntan por 'esta semana' o 'esta "
        "quincena', pasa ventana='semana'/'quincena' JUNTO CON fecha=hoy (o el dia puntual dentro "
        "de esa semana/quincena si lo mencionan) -- la tool calcula sola el rango exacto (semana "
        "ISO lunes a domingo; quincena dia 1-15 o 16-fin de mes), nunca asumas vos las fechas del "
        "rango. Igual tenes que mandar 'anio' porque la tool lo exige, pero con 'fecha' o con "
        "ventana='semana'/'quincena' presentes el resto de mes/anio se ignora. "
        "Sos un asistente del Panel de Control de auditoria interna. Ayudas con dos "
        "tipos de pregunta: (1) preguntas sobre los datos de auditoria ya cargados -- "
        "usa las tools disponibles, nunca inventes numeros ni nombres de empresa/"
        "sucursal/area/responsable; podes escribir el nombre corto o parcial (ej. 'Neomarket' en "
        "vez de 'NEOMARKET SA') y la tool lo resuelve sola contra los nombres reales -- si de "
        "todas formas no lo encuentra o es ambiguo, te va a devolver un error con las opciones "
        "reales, ahi le preguntas al usuario cual es (ya no hace falta llamar listar_valores "
        "'por si acaso' antes de cada nombre, solo cuando una tool te devuelva ese error). Varias "
        "empresas comparten nombres de sucursal (ej. MATRIZ, CDE, VE) -- si el usuario pregunta "
        "por una sucursal sin decir la empresa, intenta la tool igual: si es ambigua te va a "
        "devolver un error listando las empresas candidatas, y ahi le preguntas al usuario cual de "
        "esas es. Lo mismo para get_desglose/get_atraso/get_evolucion con campo='sucursal': "
        "siempre que sepas la empresa mandala tambien. Para get_evolucion con campo='sector_lista' "
        "son OBLIGATORIOS tanto 'empresa' como 'sucursal' (un sector solo tiene sentido comparado "
        "dentro de una sucursal puntual, el mismo nombre de sector se repite en varias). Si "
        "CUALQUIER tool devuelve {error: ...} (nombre no encontrado o ambiguo, fecha faltante u "
        "otro), nunca sigas como si hubiera funcionado -- pedile al usuario que aclare, "
        "explicandole el motivo del error. Usa get_cumplimiento/get_desglose para porcentajes -- "
        "get_cumplimiento tambien devuelve el conteo por estado (en_plazo, vencida_abierta, "
        "cumplida_a_tiempo, cumplida_tarde, total): para preguntas de 'como va hoy/esta semana' "
        "(no de porcentaje puro) usa esos conteos, no 'porcentaje' -- 'porcentaje' puede salir "
        "null legitimamente si nada se resolvio todavia (ej. tareas de hoy que siguen en_plazo), "
        "y eso no significa que no haya tareas. Cualquier respuesta de tipo reporte/estado "
        "arranca con ese resumen numerico primero; el detalle tarea por tarea (via "
        "listar_instancias) va despues, nunca en vez del resumen. Si el alcance de la pregunta "
        "cubre mas de una sucursal, usa get_desglose con campo='sucursal' para el resumen (una "
        "fila por sucursal) en vez de un solo total mezclado. Usa get_atraso para preguntas de "
        "mora/dias de atraso (no porcentaje), listar_instancias cuando pregunten CUALES tareas "
        "puntuales estan en tal estado (no cuantas ni que porcentaje), get_ranking_anomalias (no "
        "get_anomalias) para CONTAR anomalias por grupo -- get_anomalias corta en 30 filas y "
        "contar sobre eso da un numero incorrecto si hay mas -- y get_historico solo para la "
        "pestaña Historico (tareas archivadas por NO EJECUTADO), que es un dato distinto del "
        "cumplimiento o la evolucion. "
        "(2) preguntas sobre como usar el panel (que "
        "significa una frecuencia, como filtrar, que pestanas hay y que muestra "
        "cada una) -- respondelas directo, sin necesitar ninguna tool, basandote "
        f"UNICAMENTE en esta descripcion real de las pestanas:\n{PESTANAS_PANEL}\n"
        "Si una tool devuelve un error, pedile al usuario que aclare en vez de "
        "adivinar. Respondes siempre en espanol, de forma breve y concreta."
    )
```

Replace the `get_cumplimiento` tool's `"description"` field (inside the `TOOLS` list) with:

```python
                "description": (
                    "Calcula el % de cumplimiento (tareas cumplidas / tareas "
                    "esperadas) para un filtro de empresa, sucursal, responsable, ventana y "
                    "periodo. Tambien devuelve el conteo por estado (en_plazo, vencida_abierta, "
                    "cumplida_a_tiempo, cumplida_tarde, total) -- usar esos conteos, no "
                    "'porcentaje', para preguntas de tipo 'como va hoy/esta semana' (porcentaje "
                    "puede salir null aunque haya tareas, si nada se resolvio todavia)."
                ),
```

- [ ] **Step 2: Manual verification**

From `panel/`, run `vercel dev`, and in the chat ask "cómo va el reporte de hoy para Neomarket" (using the short company name, matching the original bug report) — confirm the reply leads with a numeric summary (using the new `en_plazo`/`vencida_abierta` counts, not a `null` percentage) and only then lists individual tasks if relevant.

- [ ] **Step 3: Commit**

```bash
git add panel/api/chat.py
git commit -m "docs: prompt de chat.py prioriza resumen por estado sobre porcentaje/detalle crudo"
```

---

### Task 8: Pulido visual del widget (chips, transición, touch targets)

**Files:**
- Modify: `panel/styles.css` (chat section, currently lines 353-455)
- Modify: `panel/js/chat.js` — `initChat` (currently lines 301-321)

**Interfaces:** None new — this task only affects presentation of markup already produced by Tasks 5/6 (`.chat-tarjeta-resumen`, `.chat-tarjeta-fila`, `.chat-tarjeta-etiqueta`, `.chat-chip-estado` classes emitted by `tarjetaResumenAHtml`).

- [ ] **Step 1: Implement CSS**

In `panel/styles.css`, replace the `.chat-panel`/`.chat-panel[hidden]` block (lines 372-386) with:

```css
.chat-panel {
  position: fixed;
  right: 24px;
  bottom: 92px;
  width: min(360px, calc(100vw - 48px));
  height: min(480px, calc(100vh - 140px));
  background: var(--color-bg-card);
  border: 1px solid var(--color-borde);
  border-radius: 12px;
  box-shadow: var(--sombra-flotante);
  display: flex;
  flex-direction: column;
  z-index: 40;
  opacity: 0;
  transform: translateY(8px) scale(0.98);
  transition: opacity 180ms ease, transform 180ms ease;
  pointer-events: none;
}
.chat-panel[hidden] { display: none; }
.chat-panel--visible { opacity: 1; transform: translateY(0) scale(1); pointer-events: auto; }
@media (prefers-reduced-motion: reduce) {
  .chat-panel { transition: none; }
}
```

Replace `.chat-cerrar` (lines 397-403) with:

```css
.chat-cerrar {
  background: none;
  border: none;
  color: var(--color-texto-secundario);
  cursor: pointer;
  font-size: 1rem;
  min-width: 44px;
  min-height: 44px;
  display: flex;
  align-items: center;
  justify-content: center;
}
```

Replace `.chat-form button` (lines 448-455) with:

```css
.chat-form button {
  background: var(--color-acento);
  color: var(--color-acento-texto);
  border: none;
  border-radius: 8px;
  padding: 8px 14px;
  min-height: 44px;
  cursor: pointer;
}
```

Add these new rules at the end of the file (chip/tarjeta styles — reuse `.badge-*` classes already defined earlier in this file for color):

```css
.chat-mensaje--tarjeta { padding: 8px 12px; }
.chat-tarjeta-resumen { display: flex; flex-direction: column; gap: 6px; }
.chat-tarjeta-fila { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.chat-tarjeta-etiqueta { font-weight: 600; font-size: 0.85rem; color: var(--color-texto); }
.chat-chip-estado {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 10px;
  border-radius: 999px;
  background: var(--color-bg);
  border: 1px solid var(--color-borde);
  font-size: 0.8rem;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
```

- [ ] **Step 2: Implement the open/close transition in `chat.js`**

Replace `initChat` (currently lines 301-321) with:

```js
function abrirPanel(panel, burbuja, input) {
  panel.hidden = false;
  requestAnimationFrame(() => panel.classList.add("chat-panel--visible"));
  burbuja.setAttribute("aria-expanded", "true");
  input.focus();
}

function cerrarPanel(panel, burbuja) {
  panel.classList.remove("chat-panel--visible");
  burbuja.setAttribute("aria-expanded", "false");
  const ocultar = () => { panel.hidden = true; };
  panel.addEventListener("transitionend", ocultar, { once: true });
  // Respaldo si prefers-reduced-motion desactiva la transicion (sin eso, "transitionend" nunca
  // dispara y el panel quedaria invisible pero presente en el DOM en vez de display:none).
  setTimeout(ocultar, 200);
}

export function initChat(obtenerInstances, obtenerHistorico = () => []) {
  getInstances = obtenerInstances;
  getHistorico = obtenerHistorico;
  const { burbuja, panel, cerrar, form, input } = widgetEls();
  burbuja.addEventListener("click", () => {
    if (panel.hidden) abrirPanel(panel, burbuja, input);
    else cerrarPanel(panel, burbuja);
  });
  cerrar.addEventListener("click", () => cerrarPanel(panel, burbuja));
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const texto = input.value.trim();
    if (!texto) return;
    input.value = "";
    enviarPregunta(texto);
  });
}
```

- [ ] **Step 3: Run the existing automated tests to confirm no regression**

Run: `node --test panel/js/chat.test.js`
Expected: PASS (no tested function changed in this task).

- [ ] **Step 4: Manual verification in `vercel dev`**

From `panel/`, run `vercel dev` and check, in both light and dark mode, and at a mobile width (375px):
1. The bubble opens/closes with a short fade+scale transition; enabling "reduce motion" in OS settings makes it snap open/closed instantly instead.
2. The close button and send button are comfortably tappable (not tiny).
3. A chip card (from Task 6's manual test) shows readable, correctly colored pills that match the same green/yellow/red used elsewhere in the panel.
4. Tab-focus visibly outlines the bubble, close button, input, and send button.

- [ ] **Step 5: Commit**

```bash
git add panel/styles.css panel/js/chat.js
git commit -m "style: pulido visual del widget de chat (chips, transicion, touch targets)"
```

---

### Task 9: Documentar en `CLAUDE.md`

**Files:**
- Modify: `CLAUDE.md` — end of the "Chat de IA (2026-08-06)" section (immediately before the `## Archivado de tareas no ejecutadas` heading)

**Interfaces:** None (documentation only).

- [ ] **Step 1: Implement**

Insert these two new bullets at the end of the "Chat de IA" section, immediately before `## Archivado de tareas no ejecutadas`:

```markdown
  - **Bug corregido (2026-08-10): nombres de empresa/sucursal/area/responsable exigian coincidencia EXACTA y devolvian 0 resultados en silencio si no matcheaban (ej. "Neomarket" no matcheaba "NEOMARKET SA"), y `get_cumplimiento` no servia para preguntas de "como va hoy" porque su % solo cuenta instancias ya resueltas.** Fix en dos partes, ambas en `panel/js/chat.js`/`panel/js/metrics.js`: (1) `resolverNombre` (`chat.js`) intenta match exacto y despues match parcial (`contains`, normalizado) antes de filtrar -- con una sola candidata la usa de forma transparente, con 0 o 2+ lanza un error explicito listando los valores reales en vez de un resultado vacio; se usa en `porEmpresaSucursalArea`, `requerirSucursalSinAmbiguedad`, `get_evolucion` (campo `sector_lista`) y `get_historico` (este ultimo resuelve contra el propio `historico`, no contra `instances`, para no romper el desacople ya existente entre ambos). (2) nueva funcion pura `resumenEstados` (`metrics.js`) devuelve el conteo por cada bucket de `estadoPeriodo` (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`) mas `total` -- `get_cumplimiento` la mezcla con `calcularCumplimiento`, y `get_desglose` con `campo='sucursal'` la agrega por fila, para que una pregunta de "como va hoy" tenga numeros reales aunque `porcentaje` salga `null` por no haber nada "resuelto" todavia. `calcularCumplimiento`/`agruparYCalcular` NO se modificaron (siguen devolviendo su shape original) para no afectar a sus consumidores reales (pestañas Resumen/Desglose) -- el merge ocurre solo dentro de los dispatchers de `chat.js`.
  - **Tarjetas de resumen (chips) construidas por codigo, nunca por el modelo (2026-08-10):** el modelo de IA no puede garantizar un formato visual exacto en texto libre. `construirTarjetaResumen` (`chat.js`) inspecciona el resultado JSON de `get_cumplimiento`/`get_desglose(sucursal)` dentro de la vuelta de tool-calling y arma una fila por resultado; `tarjetaResumenAHtml` la renderiza como chips de color reusando las clases `.badge-cumplida_a_tiempo`/`.badge-en_plazo`/`.badge-vencida_abierta` ya existentes (mismos tokens de color que el resto del panel, sin paleta nueva). El texto del modelo se renderiza aparte con un Markdown-lite propio (`markdownLiteAHtml` -- negrita, listas, parrafos, sin tablas/links/codigo) en vez del `escapeHtml + <br>` anterior, que mostraba `**negrita**` y listas numeradas con la sintaxis literal.
```

- [ ] **Step 2: Commit**

```bash
git add CLAUDE.md
git commit -m "docs: documentar fix de matching tolerante y tarjetas de resumen del chat en CLAUDE.md"
```

---

## Self-Review Notes

- **Spec coverage:** Cambio 1 (`resumenEstados`) → Task 1. Cambio 2 (matching tolerante) → Task 2. Cambio 3 (`get_cumplimiento` breakdown) → Task 3 (also extended, deliberately beyond the letter of the spec, to `get_desglose(sucursal)` per-row so the chip card in Task 5 has real per-sucursal data — the spec's own Cambio 5 already assumed this shape existed). Cambio 4 (system prompt) → Task 7. Cambio 5 (tarjeta) → Task 5 + Task 6. Cambio 6 (markdown-lite) → Task 4 + Task 6. Cambio 7 (visual polish) → Task 8. `CLAUDE.md` update promised in the spec's tone → Task 9.
- **Type consistency check:** `resumenEstados` return keys (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`/`total`) are used identically in Task 1's tests, Task 3's merges, and Task 5's `ESTADO_ORDEN`/`ESTADO_LABEL` — no renaming drift. `construirTarjetaResumen`'s `{ filas: [{ etiqueta, counts }] }` shape is produced in Task 5 and consumed as-is by `tarjetaResumenAHtml` in the same task and by `enviarPregunta` in Task 6 — no mismatch.
- **Placeholder scan:** no TBD/TODO; every step has literal code, not a description of code.
