# Kanban de baja frecuencia por sucursal — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En el Resumen del Panel de Control, una tarea de baja frecuencia (Trimestral/Semestral/Anual) que se cumplió en algunas sucursales pero no en otras debe aparecer en todas las columnas del kanban que correspondan (Vencidas/En plazo/Cumplidas), con una tarjeta desplegable que muestra el detalle por sucursal.

**Architecture:** `tareasBajaFrecuencia` (`panel/js/metrics.js`) pasa de agrupar por `cod` a agrupar por `cod`+`sucursal`, devolviendo por tarea la lista completa de sus sucursales con el estado individual de cada una. `renderResumen` (`panel/js/render.js`) usa esa lista para pintar la tarjeta en cada columna donde aplique, y la hace desplegable (mismo patrón de `role="button"`/`data-toggle-*` que ya usa Desglose). El estado de "desplegado" vive en `app.js`, en un `Set` nuevo (`bajaFrecuenciaExpandido`) paralelo a `desgloseExpandido`.

**Tech Stack:** JavaScript vanilla (sin framework), `node --test` + `node:assert/strict` para tests, HTML generado por template strings, CSS con variables ya definidas en `panel/styles.css`.

## Global Constraints

- No se modifica `desglosePorSucursal`, `periodosDeSucursal`, `renderAnomalias`, ni ningún archivo de export/CSV (fuera de alcance, spec `docs/superpowers/specs/2026-07-28-baja-frecuencia-por-sucursal-design.md`).
- El detalle desplegable muestra el estado **actual** de cada sucursal, no historial de períodos pasados — a diferencia del desplegable de Desglose.
- El estado de "desplegado" se guarda por `cod` (compartido entre columnas), no por columna — si se expande la tarjeta de la Tarea 163 en "Cumplidas", su tarjeta en "En plazo" aparece igual de expandida.
- Todos los tests corren con `cd panel && node --test js/**/*.test.js` (o el script `npm test` dentro de `panel/`). Baseline actual: 112 tests, todos en verde.

---

### Task 1: `tareasBajaFrecuencia` agrupa por cod+sucursal

**Files:**
- Modify: `panel/js/metrics.js:75-93` (función `tareasBajaFrecuencia`)
- Test: `panel/js/metrics.test.js:141-159` (tests existentes de `tareasBajaFrecuencia`, se reescriben) + tests nuevos

**Interfaces:**
- Consumes: `estadoBajaFrecuencia(instance, now)` ya existente (`panel/js/metrics.js:66-70`), sin cambios.
- Produces: `tareasBajaFrecuencia(instances, ventana, now)` devuelve `Array<{ cod: number, nombre: string, sucursales: Array<{ sucursal: string, estado: "cumplida"|"vencida"|"en_plazo", due_date: string|null }> }>` — este es el shape que consume `renderResumen` en el Task 2.

- [ ] **Step 1: Reescribir los tests existentes de `tareasBajaFrecuencia` al nuevo shape**

Reemplazar en `panel/js/metrics.test.js` las líneas 141-159 (los dos tests actuales de `tareasBajaFrecuencia`) por:

```js
test("tareasBajaFrecuencia: ventana mes incluye Trimestral/Semestral/Anual, pero NO S/necesidad ni Diario", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", sucursal: "MATRIZ", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
    { cod: 12, nombre: "Diaria", frecuencia: "Diario", sucursal: "MATRIZ", start_date: "2026-07-15T00:00:00Z", due_date: "2026-07-15T23:59:00Z", status_type: "closed" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  const cods = result.map((r) => r.cod).sort();
  assert.deepEqual(cods, [3]);   // ni la Diaria (cod 12) ni el Ad-hoc S/necesidad (cod 7) son de baja frecuencia aqui
  assert.deepEqual(result[0].sucursales, [{ sucursal: "MATRIZ", estado: "en_plazo", due_date: "2026-12-31T00:00:00Z" }]);
});

test("tareasBajaFrecuencia: ventana anio no incluye ninguna frecuencia (Trimestral/Semestral/Anual ya entran al %, S/necesidad quedo fuera del panel)", () => {
  const instances = [
    { cod: 3, nombre: "Revision anual", frecuencia: "Anual", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 7, nombre: "Ad-hoc", frecuencia: "S/necesidad", sucursal: "MATRIZ", start_date: "2026-07-01T00:00:00Z", due_date: null, status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "anio", NOW);
  assert.deepEqual(result, []);
});

test("tareasBajaFrecuencia: una tarea con sucursales en estados distintos aparece con ambos estados en su lista de sucursales", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-06-30T00:00:00Z", status_type: "closed" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "CDE", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result.length, 1);
  const estados = result[0].sucursales.map((s) => s.estado).sort();
  assert.deepEqual(estados, ["cumplida", "en_plazo"]);
});

test("tareasBajaFrecuencia: una tarea con todas sus sucursales en el mismo estado devuelve ese estado por cada sucursal, sin colapsar", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "CDE", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result.length, 1);
  assert.equal(result[0].sucursales.length, 2);
  assert.ok(result[0].sucursales.every((s) => s.estado === "en_plazo"));
});

test("tareasBajaFrecuencia: toma la instancia mas reciente por cod+sucursal cuando hay mas de un periodo para la misma sucursal", () => {
  const instances = [
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-01-01T00:00:00Z", due_date: "2026-03-31T00:00:00Z", status_type: "closed" },
    { cod: 163, nombre: "Control X", frecuencia: "Trimestral", sucursal: "MATRIZ", start_date: "2026-04-01T00:00:00Z", due_date: "2026-12-31T00:00:00Z", status_type: "open" },
  ];
  const result = tareasBajaFrecuencia(instances, "mes", NOW);
  assert.equal(result[0].sucursales.length, 1);
  assert.equal(result[0].sucursales[0].estado, "en_plazo");
  assert.equal(result[0].sucursales[0].due_date, "2026-12-31T00:00:00Z");
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: FAIL — los tests nuevos y los reescritos fallan porque `result[0].sucursales` es `undefined` con la implementación actual (hoy `tareasBajaFrecuencia` devuelve `{ cod, nombre, due_date, estado }`, sin campo `sucursales`).

- [ ] **Step 3: Reemplazar la implementación de `tareasBajaFrecuencia`**

En `panel/js/metrics.js`, reemplazar las líneas 75-93 por:

```js
export function tareasBajaFrecuencia(instances, ventana, now = new Date()) {
  const frecuenciasIncluidas = ventana === "anio" ? FRECUENCIAS_BAJA_ANIO : FRECUENCIAS_BAJA_MES;
  const relevantes = instances.filter((inst) => frecuenciasIncluidas.has(inst.frecuencia));

  const porCodSucursal = new Map();
  for (const inst of relevantes) {
    const clave = `${inst.cod}::${inst.sucursal}`;
    const actual = porCodSucursal.get(clave);
    if (!actual || new Date(inst.start_date) > new Date(actual.start_date)) {
      porCodSucursal.set(clave, inst);
    }
  }

  const porCod = new Map();
  for (const inst of porCodSucursal.values()) {
    if (!porCod.has(inst.cod)) porCod.set(inst.cod, { cod: inst.cod, nombre: inst.nombre, sucursales: [] });
    porCod.get(inst.cod).sucursales.push({
      sucursal: inst.sucursal,
      estado: estadoBajaFrecuencia(inst, now),
      due_date: inst.due_date,
    });
  }

  return Array.from(porCod.values());
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: PASS — todos los tests de `metrics.test.js`, incluidos los 5 de `tareasBajaFrecuencia` (2 reescritos + 3 nuevos).

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "fix: tareasBajaFrecuencia agrupa por cod+sucursal en vez de una sola instancia por tarea"
```

---

### Task 2: `renderResumen` pinta la tarjeta en cada columna aplicable y la hace desplegable

**Files:**
- Modify: `panel/js/render.js:1-73` (imports, kanban dentro de `renderResumen`)
- Test: `panel/js/render.test.js` (agregar tests nuevos, importar `renderResumen`)

**Interfaces:**
- Consumes: `tareasBajaFrecuencia(instances, ventana)` con el shape del Task 1 (`{ cod, nombre, sucursales: [{ sucursal, estado, due_date }] }`); `escapeHtml` ya importado desde `./charts.js` (`panel/js/render.js:6`).
- Produces: `renderResumen(container, instances, { ventana, anio, mes, bajaFrecuenciaExpandido = new Set() })` — el nuevo parámetro `bajaFrecuenciaExpandido` (un `Set<number>` de códigos de tarea expandidos) lo consume `app.js` en el Task 3. Marcado HTML nuevo: `data-toggle-expandir-baja` + `data-cod="<cod>"` en el header de cada tarjeta, clase `.kanban-detalle` en el contenedor del desplegable — ambos los consume el Task 3 (el handler de click) y el Task 4 (CSS).

- [ ] **Step 1: Agregar el import de `renderResumen` en `render.test.js` y escribir los tests nuevos**

En `panel/js/render.test.js`, cambiar la línea 3:
```js
import { renderResumen, renderDesglose } from "./render.js";
```

Y agregar al final del archivo (después del test de la línea 44):

```js

test("renderResumen: una tarea con sucursales en estados distintos aparece en ambas columnas del kanban", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7 });
  const ocurrencias = container.innerHTML.match(/data-toggle-expandir-baja data-cod="163"/g) || [];
  assert.equal(ocurrencias.length, 2);
});

test("renderResumen: sin expandir, la tarjeta de baja frecuencia no muestra el detalle por sucursal", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7 });
  assert.doesNotMatch(container.innerHTML, /kanban-detalle/);
});

test("renderResumen: al expandir la tarjeta de baja frecuencia muestra el detalle de todas las sucursales", () => {
  const instances = [
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "MATRIZ", status_type: "closed", date_closed: "2026-06-15" }),
    instanciaBase({ cod: 163, nombre: "Control trimestral", frecuencia: "Trimestral", sucursal: "CDE", status_type: "open", due_date: "2030-12-31" }),
  ];
  const container = {};
  renderResumen(container, instances, { ventana: "mes", anio: 2026, mes: 7, bajaFrecuenciaExpandido: new Set([163]) });
  assert.match(container.innerHTML, /kanban-detalle[^]*?MATRIZ/);
  assert.match(container.innerHTML, /kanban-detalle[^]*?CDE/);
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && node --test js/render.test.js`
Expected: FAIL — `renderResumen` no está exportado/importado todavía en el test (o, tras agregar el import, los 3 tests nuevos fallan porque el kanban actual sigue usando `t.estado`/`t.due_date` planos y nunca genera `data-toggle-expandir-baja` ni `kanban-detalle`).

- [ ] **Step 3: Reemplazar el bloque del kanban en `renderResumen`**

En `panel/js/render.js`, agregar estas constantes y funciones nuevas justo después de la línea 8 (`const ICONO_CERRAR = ...`):

```js
const ETIQUETAS_ESTADO_BAJA = { vencida: "Vencida", en_plazo: "En plazo", cumplida: "Cumplida" };

function formatFechaVencimiento(due_date) {
  return due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(due_date)) : "—";
}

function fechaMasUrgente(sucursales) {
  const conFecha = sucursales.filter((s) => s.due_date);
  if (conFecha.length === 0) return null;
  return conFecha.reduce((min, s) => (new Date(s.due_date) < new Date(min.due_date) ? s : min)).due_date;
}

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
          ${t.sucursales.map((s) => `
            <div class="kanban-sucursal-item badge-${s.estado}">
              <span>${escapeHtml(s.sucursal)}</span>
              <span>${ETIQUETAS_ESTADO_BAJA[s.estado]}${s.due_date ? ` · ${formatFechaVencimiento(s.due_date)}` : ""}</span>
            </div>`).join("")}
        </div>` : ""}
    </div>`;
}
```

Luego cambiar la firma de `renderResumen` (línea 10) de:
```js
export function renderResumen(container, instances, { ventana, anio, mes }) {
```
a:
```js
export function renderResumen(container, instances, { ventana, anio, mes, bajaFrecuenciaExpandido = new Set() }) {
```

Y reemplazar el bloque del kanban (líneas 58-71: desde `<h2>Tareas de baja frecuencia</h2>` hasta el `</div>` de cierre) por:

```js
    <h2>Tareas de baja frecuencia</h2>
    ${bajaFrecuencia.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="kanban">
        ${columnas.map((col) => `
          <div class="kanban-columna">
            <h3 class="badge-${col.estado}">${col.titulo}</h3>
            ${bajaFrecuencia.filter((t) => t.sucursales.some((s) => s.estado === col.estado))
              .map((t) => tarjetaBajaFrecuenciaHTML(t, col.estado, bajaFrecuenciaExpandido.has(t.cod)))
              .join("") || `<p class="estado-vacio">—</p>`}
          </div>`).join("")}
      </div>`}
  `;
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/render.test.js`
Expected: PASS — los 5 tests de `render.test.js` (2 existentes de `renderDesglose` + 3 nuevos de `renderResumen`).

- [ ] **Step 5: Correr toda la suite y confirmar que no se rompió nada más**

Run: `cd panel && node --test js/**/*.test.js`
Expected: PASS — 118 tests (112 originales + 3 nuevos de `tareasBajaFrecuencia` del Task 1 + 3 nuevos de `renderResumen` de este task), 0 fallas.

- [ ] **Step 6: Commit**

```bash
git add panel/js/render.js panel/js/render.test.js
git commit -m "feat: kanban de baja frecuencia muestra la tarea en cada columna aplicable, con detalle desplegable por sucursal"
```

---

### Task 3: Estado de "desplegado" y wiring de clicks en `app.js`

**Files:**
- Modify: `panel/js/app.js:52-53` (definición de `state`), `panel/js/app.js:123-125` (llamada a `renderResumen` dentro de `rerender()`), `panel/js/app.js:253-260` (handlers de click, agregar uno nuevo junto a `data-toggle-expandir-periodo`)

**Interfaces:**
- Consumes: el atributo `data-toggle-expandir-baja` + `data-cod` generado por `tarjetaBajaFrecuenciaHTML` (Task 2); el parámetro `bajaFrecuenciaExpandido` de `renderResumen` (Task 2).
- Produces: nada que otro task consuma — es el punto final de wiring de esta feature.

No hay test automatizado para este archivo (no existe `app.test.js` en el repo — es código de wiring de DOM real, mismo criterio que ya aplica al resto de `app.js`). La verificación es manual, en el Step 3.

- [ ] **Step 1: Agregar el estado nuevo**

En `panel/js/app.js`, en la definición de `state` (línea 40), agregar una línea después de `periodosExpandido: new Set(),` (línea 53):

```js
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
  bajaFrecuenciaExpandido: new Set(),
  anomaliasOrden: null,
```

- [ ] **Step 2: Pasar el estado a `renderResumen` y agregar el handler de click**

En `panel/js/app.js`, dentro de `rerender()` (línea 123), cambiar:
```js
  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
  });
```
por:
```js
  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    bajaFrecuenciaExpandido: state.bajaFrecuenciaExpandido,
  });
```

Y en el bloque de handlers de click (después del bloque `expandirPeriodoEl`, línea 260, antes de `const ordenEl = ...`), agregar:

```js
    const expandirBajaEl = e.target.closest("[data-toggle-expandir-baja]");
    if (expandirBajaEl) {
      const cod = Number(expandirBajaEl.dataset.cod);
      if (state.bajaFrecuenciaExpandido.has(cod)) state.bajaFrecuenciaExpandido.delete(cod);
      else state.bajaFrecuenciaExpandido.add(cod);
      rerender();
      return;
    }
```

- [ ] **Step 3: Verificación manual**

Run: `cd panel && node --test js/**/*.test.js`
Expected: PASS — 118 tests, 0 fallas (este task no agrega tests nuevos, pero confirma que el wiring no rompió nada de lo ya cubierto).

Si hay acceso a un entorno con `vercel dev` y credenciales de Upstash configuradas, abrir el panel, ir a Resumen, y confirmar a simple vista con datos reales:
- una tarea de baja frecuencia con sucursales en estados distintos aparece en más de una columna.
- al hacer click en la tarjeta, se despliega la lista de sucursales con su badge de color correspondiente.
- al hacer click de nuevo, se contrae.
- expandir la tarjeta desde una columna también deja expandida la misma tarea en la otra columna donde aparece.

Si no hay credenciales disponibles en este entorno, documentar en el mensaje de la tarea que este paso quedó pendiente de verificación manual por quien tenga acceso al panel desplegado.

- [ ] **Step 4: Commit**

```bash
git add panel/js/app.js
git commit -m "feat: wiring de estado y clicks para desplegar el detalle por sucursal en el kanban de baja frecuencia"
```

---

### Task 4: CSS de la tarjeta desplegable + documentar el fix en CLAUDE.md

**Files:**
- Modify: `panel/styles.css:209-219` (bloque `.kanban`)
- Modify: `CLAUDE.md` (sección "Panel de Control (dashboard web)")

**Interfaces:**
- Consumes: las clases `.kanban-tarjeta-header`, `.kanban-detalle`, `.kanban-sucursal-item` generadas por `tarjetaBajaFrecuenciaHTML` (Task 2); las clases `badge-cumplida`/`badge-en_plazo`/`badge-vencida` ya existentes (`panel/styles.css:79-81`).
- Produces: nada — task final, solo estilo visual y documentación.

- [ ] **Step 1: Agregar el CSS nuevo**

En `panel/styles.css`, después de la línea `.kanban-fecha { margin: 0; font-size: 0.85rem; color: var(--color-texto-secundario); }` (línea 214), agregar:

```css
.kanban-tarjeta-header { display: flex; gap: 8px; cursor: pointer; border-radius: 6px; padding: 4px; margin: -4px; }
.kanban-tarjeta-header:hover { background: var(--color-bg); }
.kanban-detalle {
  margin-top: 8px; padding-top: 8px; border-top: 1px solid var(--color-borde);
  display: flex; flex-direction: column; gap: 4px;
}
.kanban-sucursal-item { display: flex; justify-content: space-between; gap: 8px; font-size: 0.85rem; }
```

- [ ] **Step 2: Verificación visual**

Run: `cd panel && node --test js/**/*.test.js`
Expected: PASS — 118 tests (el CSS no afecta los tests, esto es solo para confirmar que el repo sigue en verde antes del commit final).

Si hay forma de previsualizar `panel/index.html` en un navegador (con datos reales o de prueba), confirmar que:
- las tarjetas del kanban conservan su aspecto actual cuando están contraídas.
- al expandir, la lista de sucursales se ve alineada y con separación clara del encabezado de la tarjeta.
- los colores de los badges (verde/ámbar/rojo) coinciden con la columna de la tarjeta padre para el estado que corresponde a cada sucursal.

- [ ] **Step 3: Documentar el fix en `CLAUDE.md`**

En `CLAUDE.md`, dentro de la sección `## Panel de Control (dashboard web)`, al final de la lista de bullets que empieza con "**Decisiones de alcance tomadas conscientemente...**" (justo después del bullet que termina en "Sigue sin resolverse tras el rediseño visual — no tocó Python."), agregar un bullet nuevo:

```markdown
- **Bug corregido (2026-07-28):** el kanban de "Tareas de baja frecuencia" del Resumen mostraba un solo estado por tarea (`tareasBajaFrecuencia`, `panel/js/metrics.js`), tomando arbitrariamente la instancia de `start_date` más reciente entre todas las sucursales — una tarea ejecutada en algunas sucursales pero no en otras (ej. Tarea 163) aparecía con un estado que no reflejaba la realidad de todas sus sucursales. Fix: se agrupa por `cod`+`sucursal` en vez de solo `cod`, y la tarjeta aparece en cada columna donde tenga al menos una sucursal en ese estado, con un desplegable que muestra el detalle completo por sucursal (mismo patrón de expandir que ya usa Desglose).
```

- [ ] **Step 4: Commit**

```bash
git add panel/styles.css CLAUDE.md
git commit -m "style: pulir la tarjeta desplegable del kanban de baja frecuencia y documentar el fix"
```
