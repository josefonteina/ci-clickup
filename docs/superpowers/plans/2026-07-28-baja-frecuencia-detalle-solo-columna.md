# Kanban de baja frecuencia: desplegable solo con sucursales de esa columna — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En el kanban de "Tareas de baja frecuencia" del Resumen, el desplegable de cada tarjeta debe mostrar solo las sucursales cuyo estado coincide con el de esa columna (ej. la tarjeta de la Tarea 163 en "Cumplida" despliega solo BOX MINGA GUAZU), no todas las sucursales de la tarea.

**Architecture:** `tarjetaBajaFrecuenciaHTML` (`panel/js/render.js`) ya calcula `relevantes` — las sucursales de la tarea cuyo estado coincide con la columna actual — y hoy solo lo usa para la fecha más urgente de la tarjeta contraída. El desplegable pasa de iterar `t.sucursales` (lista completa) a iterar `relevantes` (solo las de esa columna). Es un cambio de una línea en una función ya existente; no cambia ninguna firma ni ningún otro archivo.

**Tech Stack:** JavaScript vanilla, `node --test` + `node:assert/strict`.

## Global Constraints

- No se modifica `panel/js/metrics.js` (`tareasBajaFrecuencia`, `estadoBajaFrecuencia`) ni el shape que devuelven.
- No se modifica `panel/js/app.js` — `bajaFrecuenciaExpandido` sigue siendo un `Set` por `cod`, compartido entre columnas.
- No se agrega ningún indicador visual nuevo (contador, texto aclaratorio) — no fue pedido.
- Todos los tests corren con `cd panel && node --test js/**/*.test.js`. Baseline antes de esta tarea: 118 tests, todos en verde.

---

### Task 1: El desplegable itera sobre `relevantes` en vez de `t.sucursales`

**Files:**
- Modify: `panel/js/render.js:22-44` (función `tarjetaBajaFrecuenciaHTML`)
- Test: `panel/js/render.test.js:66-75` (reemplaza el test existente por dos tests, uno por columna)

**Interfaces:**
- Consumes: nada nuevo — `tarjetaBajaFrecuenciaHTML(t, estadoColumna, expandido)` ya recibe todo lo necesario; `relevantes` ya existe en el cuerpo de la función (línea 23: `const relevantes = t.sucursales.filter((s) => s.estado === estadoColumna);`).
- Produces: nada que otro task consuma — es la única tarea de este plan.

- [ ] **Step 1: Reemplazar el test que hoy espera ver todas las sucursales**

En `panel/js/render.test.js`, reemplazar el test de las líneas 66-75 (`"renderResumen: al expandir la tarjeta de baja frecuencia muestra el detalle de todas las sucursales"`) por estos dos tests:

```js
test("renderResumen: al expandir la tarjeta de baja frecuencia en 'En plazo', solo muestra las sucursales en_plazo", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, bajaFrecuenciaExpandido: new Set([163]) });
  const seccionEnPlazo = container.innerHTML.split('badge-en_plazo">En plazo</h3>')[1].split('badge-cumplida">Cumplidas</h3>')[0];
  assert.match(seccionEnPlazo, /kanban-detalle[^]*?CDE/);
  assert.doesNotMatch(seccionEnPlazo, /MATRIZ/);
});

test("renderResumen: al expandir la tarjeta de baja frecuencia en 'Cumplidas', solo muestra las sucursales cumplidas", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, bajaFrecuenciaExpandido: new Set([163]) });
  const seccionCumplida = container.innerHTML.split('badge-cumplida">Cumplidas</h3>')[1];
  assert.match(seccionCumplida, /kanban-detalle[^]*?MATRIZ/);
  assert.doesNotMatch(seccionCumplida, /CDE/);
});
```

Estos dos tests reemplazan por completo el test anterior (que esperaba ver `MATRIZ` y `CDE` juntas en cualquiera de las dos tarjetas expandidas) — ya no debe quedar ningún test que afirme eso. Los otros dos tests de `renderResumen` ya existentes (líneas 46-64: "aparece en ambas columnas" y "sin expandir no muestra el detalle") no cambian.

Nota sobre el split: las columnas se renderizan en el orden Vencidas → En plazo → Cumplidas (`columnas` en `render.js`), así que `container.innerHTML.split('badge-en_plazo">En plazo</h3>')[1]` da todo el HTML desde el inicio de la columna "En plazo" en adelante, y cortar ese resultado en `'badge-cumplida">Cumplidas</h3>'` aísla el contenido que pertenece solo a esa columna (sin arrastrar la columna "Cumplidas" que viene después). Para la columna "Cumplidas" no hace falta el segundo corte porque es la última columna del kanban.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && node --test js/render.test.js`
Expected: FAIL — con la implementación actual, el desplegable de la tarjeta "En plazo" también incluye `MATRIZ` (falla `assert.doesNotMatch(seccionEnPlazo, /MATRIZ/)`), y el de "Cumplidas" también incluye `CDE` (falla `assert.doesNotMatch(seccionCumplida, /CDE/)`), porque `tarjetaBajaFrecuenciaHTML` todavía itera sobre `t.sucursales` completo.

- [ ] **Step 3: Cambiar `t.sucursales.map` por `relevantes.map` en el desplegable**

En `panel/js/render.js`, dentro de `tarjetaBajaFrecuenciaHTML` (función completa, para ubicar el cambio exacto):

```js
function tarjetaBajaFrecuenciaHTML(t, estadoColumna, expandido) {
  const relevantes = t.sucursales.filter((s) => s.estado === estadoColumna);
  const fecha = fechaMasUrgente(relevantes);
  return `
    <div class="card kanban-tarjeta">
      <div class="kanban-tarjeta-header" data-toggle-expandir-baja data-cod="${t.cod}" role="button" tabindex="0" aria-expanded="${expandido}">
        <span class="celda-expandir">${expandido ? "▼" : "▸"}</span>
        <div>
          <p class="kanban-cod">Tarea ${t.cod}</p>
          <p class="kanban-nombre">${escapeHtml(t.nombre)}</p>
          <p class="kanban-fecha">${formatFechaVencimiento(fecha)}</p>
        </div>
      </div>
      ${expandido ? `
        <div class="kanban-detalle">
          ${relevantes.map((s) => `
            <div class="kanban-sucursal-item badge-${s.estado}">
              <span>${escapeHtml(s.sucursal)}</span>
              <span>${ETIQUETAS_ESTADO_BAJA[s.estado]}${s.due_date ? ` · ${formatFechaVencimiento(s.due_date)}` : ""}</span>
            </div>`).join("")}
        </div>` : ""}
    </div>`;
}
```

El único cambio real frente a la versión actual es reemplazar `${t.sucursales.map((s) => \`` por `${relevantes.map((s) => \`` en el bloque del desplegable — el resto de la función queda idéntico.

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/render.test.js`
Expected: PASS — los 4 tests de `renderResumen` (2 sin cambios + 2 nuevos de esta tarea).

- [ ] **Step 5: Correr toda la suite y confirmar que no se rompió nada más**

Run: `cd panel && node --test js/**/*.test.js`
Expected: PASS — 119 tests (118 previos, menos 1 test reemplazado, más 2 nuevos), 0 fallas.

- [ ] **Step 6: Commit**

```bash
git add panel/js/render.js panel/js/render.test.js
git commit -m "fix: el desplegable del kanban de baja frecuencia muestra solo las sucursales de esa columna"
```
