# Reordenar y cambiar gráficos de ranking en Anomalías Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la pestaña Anomalías del Panel de Control, reordenar los 4 gráficos de ranking a Sucursal → Área de Control → Sector → Criterio, reemplazando el ranking "Por Código de Tarea" por uno "Por Sector".

**Architecture:** Cambio de un solo archivo (`panel/js/render.js`, función `renderAnomalias`): reordenar las llamadas existentes a `seccionRanking(...)` y cambiar la definición de una de ellas para agrupar por `sector_lista` (vía `rankingAnomalias`, que ya es genérica) en vez de por `cod`. No se toca `metrics.js` ni `charts.js`.

**Tech Stack:** JavaScript vanilla (ES modules), Node's `node --test` como test runner del panel (`panel/package.json`).

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-22-anomalias-orden-graficos-design.md`.
- Orden final exacto de los 4 gráficos: Sucursal, Área de Control, Sector, Criterio.
- El nuevo ranking "Por Sector" agrupa por el campo `sector_lista` (mismo campo que la columna "Sector" de la tabla de detalle de Anomalías y que usa `desglosePorSucursal` en `panel/js/metrics.js`).
- El ranking "Por Código de Tarea" se elimina de esta pestaña; no se agrega ninguna alternativa de filtro-por-click para código (aceptado en la spec).
- No modificar `panel/js/metrics.js` ni `panel/js/charts.js` — `rankingAnomalias` y `rankingBarrasHTML` ya son genéricos y no requieren cambios.
- No hay tests unitarios de `panel/js/render.js` hoy; la verificación de este cambio es manual (`vercel dev`), según la spec.

---

### Task 1: Reordenar y reemplazar los gráficos de ranking en `renderAnomalias`

**Files:**
- Modify: `panel/js/render.js:265-272` (bloque `<div class="rankings">...</div>` dentro de `renderAnomalias`)

**Interfaces:**
- Consumes: `rankingAnomalias(anomalias, campo, labelField?)` de `panel/js/metrics.js` (ya importado en `render.js:3`) — devuelve `Array<{ [campo]: valor, count, ...(labelField ? {[labelField]: texto} : {}) }>` ordenado de mayor a menor `count`.
- Consumes: `seccionRanking(titulo, ranking, opts)` — helper local ya definido en `renderAnomalias` (`render.js:259-263`), donde `opts = { campo, labelField?, filtroCampo, idPrefijo }`.
- Produces: sin cambios de firma pública — `renderAnomalias(container, instances, { ventana, anio, mes, filtro, orden, busqueda })` sigue igual para quien la llama (`panel/js/main.js` o equivalente).

Estado actual de `render.js:231-272` (para ubicar el cambio exacto):

```js
export function renderAnomalias(container, instances, { ventana, anio, mes, filtro, orden, busqueda }) {
  // Filtro solo por fecha (no por frecuencia): a diferencia del % de cumplimiento,
  // las anomalías de tareas S/necesidad también deben verse acá — de lo contrario
  // quedan invisibles en todo el panel.
  const filtradas = filtrarInstanciasPorFecha(instances, { ventana, anio, mes });
  let anomalias = anomaliasDe(filtradas);

  const porArea = rankingAnomalias(anomalias, "area");
  const porCodigo = rankingAnomalias(anomalias, "cod", "nombre");
  const porCriterio = rankingAnomalias(anomalias, "criterio");
  const porSucursal = rankingAnomalias(anomalias, "sucursal");

  anomalias = aplicarFiltroActivo(anomalias, filtro, "anomalias");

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

  const seccionRanking = (titulo, ranking, opts) => `
    <div>
      <h3>${titulo}</h3>
      ${rankingBarrasHTML(ranking, opts) || `<p class="estado-vacio">No hay anomalías para esta selección.</p>`}
    </div>`;

  container.innerHTML = `
    ${filtro && filtro.tab === "anomalias" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtro.valor)} <button data-limpiar-filtro>✕</button></div>` : ""}
    <div class="rankings">
      ${seccionRanking("Por Área de Control", porArea, { campo: "area", filtroCampo: "area", idPrefijo: "rk-area" })}
      ${seccionRanking("Por Código de Tarea", porCodigo, { campo: "cod", labelField: "nombre", filtroCampo: "cod", idPrefijo: "rk-cod" })}
      ${seccionRanking("Por Criterio", porCriterio, { campo: "criterio", filtroCampo: "criterio", idPrefijo: "rk-criterio" })}
      ${seccionRanking("Por Sucursal", porSucursal, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk-sucursal" })}
    </div>
    ...
```

- [ ] **Step 1: Reemplazar `porCodigo` por `porSector` (agrupado por `sector_lista`)**

En `render.js`, dentro de `renderAnomalias`, cambiar:

```js
  const porArea = rankingAnomalias(anomalias, "area");
  const porCodigo = rankingAnomalias(anomalias, "cod", "nombre");
  const porCriterio = rankingAnomalias(anomalias, "criterio");
  const porSucursal = rankingAnomalias(anomalias, "sucursal");
```

por:

```js
  const porArea = rankingAnomalias(anomalias, "area");
  const porSector = rankingAnomalias(anomalias, "sector_lista");
  const porCriterio = rankingAnomalias(anomalias, "criterio");
  const porSucursal = rankingAnomalias(anomalias, "sucursal");
```

Nota: `sector_lista` no lleva `labelField` — no necesita un texto legible aparte, el propio valor de `sector_lista` ya es el nombre a mostrar (igual que `area`, `criterio` y `sucursal`, y a diferencia de `cod` que sí necesitaba `"nombre"` como label).

- [ ] **Step 2: Reordenar y actualizar el bloque `<div class="rankings">`**

Cambiar:

```js
    <div class="rankings">
      ${seccionRanking("Por Área de Control", porArea, { campo: "area", filtroCampo: "area", idPrefijo: "rk-area" })}
      ${seccionRanking("Por Código de Tarea", porCodigo, { campo: "cod", labelField: "nombre", filtroCampo: "cod", idPrefijo: "rk-cod" })}
      ${seccionRanking("Por Criterio", porCriterio, { campo: "criterio", filtroCampo: "criterio", idPrefijo: "rk-criterio" })}
      ${seccionRanking("Por Sucursal", porSucursal, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk-sucursal" })}
    </div>
```

por:

```js
    <div class="rankings">
      ${seccionRanking("Por Sucursal", porSucursal, { campo: "sucursal", filtroCampo: "sucursal", idPrefijo: "rk-sucursal" })}
      ${seccionRanking("Por Área de Control", porArea, { campo: "area", filtroCampo: "area", idPrefijo: "rk-area" })}
      ${seccionRanking("Por Sector", porSector, { campo: "sector_lista", filtroCampo: "sector_lista", idPrefijo: "rk-sector" })}
      ${seccionRanking("Por Criterio", porCriterio, { campo: "criterio", filtroCampo: "criterio", idPrefijo: "rk-criterio" })}
    </div>
```

- [ ] **Step 3: Correr la suite de tests del panel para confirmar que no hay regresiones**

Run: `cd panel && npm test`
Expected: todos los tests existentes (`charts.test.js`, `export.test.js`, `metrics.test.js`) siguen en PASS — ninguno ejercita `render.js` directamente, así que este comando no cubre el cambio en sí, solo confirma que no se rompió nada en `metrics.js`/`charts.js` (que no se tocaron).

- [ ] **Step 4: Verificación manual en `vercel dev`**

Run: `cd panel && vercel dev` (dejarlo corriendo)

En el navegador:
1. Iniciar sesión en el panel con `PANEL_PASSWORD`.
2. Ir a la pestaña **Anomalías**, elegir una ventana/período con anomalías cargadas (idealmente datos de más de una empresa, para ver `sector_lista` agrupando distinto entre Neomarket y Apolo).
3. Confirmar que los 4 gráficos aparecen en este orden: **Sucursal**, **Área de Control**, **Sector**, **Criterio**.
4. Hacer click en una barra del gráfico "Por Sector" y confirmar que la tabla de detalle de abajo se filtra por esa sucursal/sector (columna "Sector"), y que aparece el chip `Filtrado: <valor>` removible.
5. Confirmar que la tabla de detalle todavía permite ordenar por la columna "Código" (click en el header) y buscar por código en el buscador de texto libre — este comportamiento no debería haber cambiado.
6. Cerrar `vercel dev` (Ctrl+C) una vez confirmado.

Expected: los 4 puntos anteriores se cumplen visualmente en el navegador.

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: reordenar graficos de Anomalias y cambiar Codigo por Sector"
```
