# Tercer nivel de expansión: detalle por período — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar un tercer nivel de expansión al Desglose ("Por Código de Tarea"): al hacer click en una fila de detalle por sucursal (ya expandida), se despliega la lista de todos los períodos individuales de esa sucursal en la ventana seleccionada, cada uno con su estado y días de atraso si corresponde.

**Architecture:** Se extiende el patrón de expansión ya existente (código → sucursal) con un nivel más (sucursal → período), sin tocar el nivel de agregado por código ni por sucursal. `metrics.js` gana una función pura nueva (`periodosDeSucursal`) que devuelve las instancias individuales ya clasificadas; `render.js` la consume para pintar una única fila `<tr>` adicional por sucursal expandida, con un contenedor interno de scroll (para no inflar la tabla con cientos de filas nativas en la ventana "Año completo"); `app.js` gestiona el nuevo estado de expansión con el mismo patrón que ya usa para el nivel de código.

**Tech Stack:** JavaScript ES modules, `node --test` (panel/), sin build step.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-21-desglose-por-periodo-design.md`.
- Se muestran **todos** los períodos de la sucursal dentro de la ventana seleccionada, no solo los que tuvieron atraso.
- Mitigación de volumen: una única `<tr>` adicional por sucursal expandida, con un `<div>` de scroll interno adentro — nunca una `<tr>` nativa por período. Sin paginación.
- No modificar `desglosePorSucursal`, `atrasoAgregado`, `agruparYCalcularAtraso`, `anomaliasDe`, `renderAnomalias`, ni ningún archivo de export/CSV.
- Tests JS: correr desde `panel/` con `node --test js/**/*.test.js` (equivalente a `npm test`).
- `render.js` y `app.js` no tienen tests automatizados en este proyecto (convención ya existente para código de DOM) — se verifican con un script manual de Node que ejercita las funciones puras de templating sin necesitar un navegador real.

---

### Task 1: `periodosDeSucursal` en metrics.js

**Files:**
- Modify: `panel/js/metrics.js` (agregar al final del archivo, después de `tendenciaMensual`, línea 178)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `isCumplida(instance) -> boolean` (ya existe, línea 7-9), `diasAtraso(instance, now) -> number | null` (ya existe, línea 124-131).
- Produces: `estadoPeriodo(instance, now = new Date()) -> "cumplida_a_tiempo" | "cumplida_tarde" | "vencida_abierta" | "en_plazo"` y `periodosDeSucursal(instances, cod, sucursal, now = new Date()) -> Array<{periodo: string, estado: string, diasAtraso: number|null}>`, ordenado por `start_date` descendente (más reciente primero). Ambas funciones las consume Task 2 (`render.js`).

- [ ] **Step 1: Escribir los tests que fallan para `estadoPeriodo`**

Agregar al final de `panel/js/metrics.test.js` (después del último test del archivo, `"tendenciaMensual: agrupa por mes de start_date, siempre devuelve 12 meses"`, línea 296):

```js
test("estadoPeriodo: cerrada antes del vencimiento es cumplida_a_tiempo", () => {
  const inst = { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(estadoPeriodo(inst, NOW), "cumplida_a_tiempo");
});

test("estadoPeriodo: cerrada despues del vencimiento es cumplida_tarde", () => {
  const inst = { status_type: "closed", due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" };
  assert.equal(estadoPeriodo(inst, NOW), "cumplida_tarde");
});

test("estadoPeriodo: abierta y vencida es vencida_abierta", () => {
  const inst = { status_type: "open", due_date: "2026-07-10T00:00:00Z", date_closed: null };
  assert.equal(estadoPeriodo(inst, NOW), "vencida_abierta");
});

test("estadoPeriodo: abierta y no vencida es en_plazo", () => {
  const inst = { status_type: "open", due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(estadoPeriodo(inst, NOW), "en_plazo");
});

test("periodosDeSucursal: filtra por cod y sucursal, ordena por fecha descendente, con estado y dias de atraso por periodo", () => {
  const instances = [
    { cod: 115, sucursal: "BOX LUQUE", periodo: "2026-07-20", start_date: "2026-07-20T00:00:00Z",
      status_type: "closed", due_date: "2026-07-20T23:59:59Z", date_closed: "2026-07-21T16:54:26Z" },
    { cod: 115, sucursal: "BOX LUQUE", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T16:41:27Z" },
    { cod: 115, sucursal: "BOX MOG", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T10:00:00Z" },
    { cod: 999, sucursal: "BOX LUQUE", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "open", due_date: "2026-07-25T00:00:00Z", date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 115, "BOX LUQUE", NOW);
  assert.deepEqual(result, [
    { periodo: "2026-07-21", estado: "cumplida_a_tiempo", diasAtraso: null },
    { periodo: "2026-07-20", estado: "cumplida_tarde", diasAtraso: 1 },
  ]);
});

test("periodosDeSucursal: instancias sin start_date quedan al final del orden", () => {
  const instances = [
    { cod: 1, sucursal: "CDE", periodo: "sin-fecha", status_type: "open", due_date: null, date_closed: null },
    { cod: 1, sucursal: "CDE", periodo: "2026-07-15", start_date: "2026-07-15T00:00:00Z", status_type: "open", due_date: null, date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 1, "CDE", NOW);
  assert.deepEqual(result.map((p) => p.periodo), ["2026-07-15", "sin-fecha"]);
});
```

Actualizar el import de la línea 3 para incluir las dos funciones nuevas:

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, diasAtraso, atrasoAgregado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, estadoPeriodo, periodosDeSucursal } from "./metrics.js";
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: FAIL — `estadoPeriodo`/`periodosDeSucursal` no existen todavía en `metrics.js` (error de import/undefined function).

- [ ] **Step 3: Implementar `estadoPeriodo` y `periodosDeSucursal`**

Agregar al final de `panel/js/metrics.js` (después de `tendenciaMensual`, línea 178):

```js
export function estadoPeriodo(instance, now = new Date()) {
  const atraso = diasAtraso(instance, now);
  if (isCumplida(instance)) {
    return atraso === null ? "cumplida_a_tiempo" : "cumplida_tarde";
  }
  return atraso === null ? "en_plazo" : "vencida_abierta";
}

export function periodosDeSucursal(instances, cod, sucursal, now = new Date()) {
  return instances
    .filter((i) => i.cod === cod && i.sucursal === sucursal)
    .slice()
    .sort((a, b) => new Date(b.start_date ?? 0) - new Date(a.start_date ?? 0))
    .map((i) => ({
      periodo: i.periodo,
      estado: estadoPeriodo(i, now),
      diasAtraso: diasAtraso(i, now),
    }));
}
```

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: PASS (todos, incluidos los 6 tests nuevos)

- [ ] **Step 5: Correr la suite completa de JS para descartar efectos colaterales**

Run (desde `panel/`): `npm test`
Expected: PASS, 81 tests (75 anteriores + 6 nuevos: 4 de `estadoPeriodo` + 2 de `periodosDeSucursal`), 0 fallidos

- [ ] **Step 6: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar periodosDeSucursal para el detalle por periodo en Desglose

Nueva funcion pura que devuelve, para un (cod, sucursal), cada periodo
individual dentro de la ventana ya filtrada, clasificado en uno de 4
estados (cumplida_a_tiempo, cumplida_tarde, vencida_abierta, en_plazo)
y con sus dias de atraso si corresponde. Es la base de datos para el
tercer nivel de expansion en la tabla Por Codigo de Tarea."
```

---

### Task 2: Render del tercer nivel en `render.js` + estilos

**Files:**
- Modify: `panel/js/render.js:1-108` (imports, `filaDetalleSucursalHTML`, `filaCodigoHTML`, y la firma de `renderDesglose`)
- Modify: `panel/styles.css` (agregar reglas nuevas cerca de las existentes `.fila-detalle-sucursal`/`.badge-*`, líneas 64-68 y 205-208)

**Interfaces:**
- Consumes: `periodosDeSucursal(instances, cod, sucursal, now) -> Array<{periodo, estado, diasAtraso}>` (Task 1). `desglosePorSucursal`, `escapeHtml`, `clasificar` sin cambios (ya importados).
- Produces: `renderDesglose(container, instances, opts)` gana un nuevo campo opcional en `opts`: `periodosExpandido` (un `Set<string>` con claves `"${cod}::${sucursal}"`, default `new Set()`). Esta clave exacta (número de `cod` interpolado como string, `::` como separador, `sucursal` tal cual) es la que Task 3 (`app.js`) debe construir en el handler de click para que el toggle funcione — cualquier otro formato de clave rompe la coincidencia entre ambos archivos.

- [ ] **Step 1: Agregar `periodosDeSucursal` al import de metrics.js**

En `panel/js/render.js`, reemplazar el bloque de import completo (líneas 1-6) por:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregado, tendenciaMensual, desglosePorSucursal, periodosDeSucursal,
} from "./metrics.js";
import { donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, escapeHtml, formatEvidencia } from "./charts.js";
```

- [ ] **Step 2: Reemplazar `filaDetalleSucursalHTML` y `filaCodigoHTML`, agregar `filaPeriodoHTML`/`filaPeriodosHTML`**

En `panel/js/render.js`, reemplazar el bloque completo desde `function filaDetalleSucursalHTML(s) {` hasta el final de `filaCodigoHTML` (líneas 85-108 del archivo actual):

```js
const ETIQUETAS_ESTADO_PERIODO = {
  cumplida_a_tiempo: "Cumplida a tiempo",
  cumplida_tarde: "Cumplida tarde",
  vencida_abierta: "Vencida, sin cerrar",
  en_plazo: "En plazo",
};

function filaPeriodoHTML(p) {
  const atraso = p.diasAtraso === null ? "" : ` (${p.diasAtraso} d de atraso)`;
  return `<div class="periodo-item badge-${p.estado}">${escapeHtml(p.periodo)} — ${ETIQUETAS_ESTADO_PERIODO[p.estado]}${atraso}</div>`;
}

function filaPeriodosHTML(periodos) {
  return `
    <tr class="fila-periodos">
      <td></td>
      <td colspan="6">
        <div class="periodos-scroll">
          ${periodos.map(filaPeriodoHTML).join("")}
        </div>
      </td>
    </tr>`;
}

function filaDetalleSucursalHTML(s, cod, periodosExpandido, instanciasParaTabla) {
  const atraso = s.atrasoPromedioDias === null ? "" : ` · ${s.atrasoPromedioDias} d de atraso`;
  const clave = `${cod}::${s.sucursal}`;
  const expandida = periodosExpandido.has(clave);
  const filaSucursal = `
    <tr class="fila-detalle-sucursal fila-${clasificar(s.porcentaje)}" data-toggle-expandir-periodo data-cod="${cod}" data-sucursal="${escapeHtml(s.sucursal)}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td colspan="3">↳ ${escapeHtml(s.sucursal)} · ${escapeHtml(s.frecuencia)}${atraso}</td>
      <td>${s.esperadas}</td><td>${s.cumplidas}</td>
      <td>${s.porcentaje === null ? "Sin datos aún" : s.porcentaje + "%"}</td>
    </tr>`;
  if (!expandida) return filaSucursal;
  const periodos = periodosDeSucursal(instanciasParaTabla, cod, s.sucursal);
  return filaSucursal + filaPeriodosHTML(periodos);
}

function filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido) {
  const expandida = desgloseExpandido.has(c.cod);
  const filaPrincipal = `
    <tr class="fila-${clasificar(c.porcentaje)} fila-codigo" data-toggle-expandir data-cod="${c.cod}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td>${c.cod}</td><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.area)}</td>
      <td>${c.esperadas}</td><td>${c.cumplidas}</td>
      <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
    </tr>`;
  if (!expandida) return filaPrincipal;
  const sucursales = desglosePorSucursal(instanciasParaTabla, c.cod);
  return filaPrincipal + sucursales.map((s) => filaDetalleSucursalHTML(s, c.cod, periodosExpandido, instanciasParaTabla)).join("");
}
```

- [ ] **Step 3: Propagar `periodosExpandido` en `renderDesglose`**

En `panel/js/render.js`, la firma de `renderDesglose` (línea 110 del archivo actual):

```js
export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor, filtro, orden, busqueda, desgloseExpandido = new Set(), periodosExpandido = new Set() }) {
```

Y la línea que arma las filas de la tabla (línea 191 del archivo actual, dentro del template de `container.innerHTML`):

```js
        ${porCodigo.map((c) => filaCodigoHTML(c, instanciasParaTabla, desgloseExpandido, periodosExpandido)).join("")}
```

- [ ] **Step 4: Agregar estilos nuevos en `panel/styles.css`**

Cerca de las reglas `.badge-*` existentes (después de la línea 67, `​.badge-sin_datos`), agregar:

```css
.badge-cumplida_a_tiempo { color: var(--color-alto); }
.badge-cumplida_tarde { color: var(--color-medio); }
.badge-vencida_abierta { color: var(--color-bajo); }
```

Cerca de `.fila-detalle-sucursal` existente (línea 208), agregar (sin borrar la regla existente):

```css
.fila-detalle-sucursal { cursor: pointer; }
.fila-detalle-sucursal:hover { background: var(--color-bg-card); }
.fila-periodos td { background: var(--color-bg); padding: 6px 10px; }
.periodos-scroll { max-height: 200px; overflow-y: auto; display: flex; flex-direction: column; gap: 4px; }
.periodo-item { font-size: 0.85rem; }
```

- [ ] **Step 5: Verificación manual (sin navegador) — ejercitar el templating puro**

`renderDesglose` solo asigna texto a `container.innerHTML`; no usa ninguna API del DOM real, así que se puede ejercitar con un objeto plano en Node, sin levantar el panel completo.

Desde `panel/js/`, correr:

```bash
node --input-type=module -e "
import { renderDesglose } from './render.js';
const container = { innerHTML: '' };
const instances = [
  { cod: 115, sucursal: 'BOX LUQUE', nombre: 'Control cronograma inventarios', area: 'CALIDAD', frecuencia: 'Diario',
    periodo: '2026-07-20', start_date: '2026-07-20T00:00:00Z', due_date: '2026-07-20T23:59:59Z',
    date_closed: '2026-07-21T16:54:26Z', status_type: 'closed', responsable: 'a@apolo.com.py' },
  { cod: 115, sucursal: 'BOX LUQUE', nombre: 'Control cronograma inventarios', area: 'CALIDAD', frecuencia: 'Diario',
    periodo: '2026-07-21', start_date: '2026-07-21T00:00:00Z', due_date: '2026-07-21T23:59:59Z',
    date_closed: '2026-07-21T16:41:27Z', status_type: 'closed', responsable: 'a@apolo.com.py' },
];
renderDesglose(container, instances, {
  ventana: 'mes', anio: 2026, mes: 7, agruparPor: 'area', filtro: null, orden: null, busqueda: '',
  desgloseExpandido: new Set([115]),
  periodosExpandido: new Set(['115::BOX LUQUE']),
});
const html = container.innerHTML;
console.log(html.includes('periodos-scroll') ? 'OK periodos-scroll' : 'FALLO periodos-scroll ausente');
console.log(html.includes('data-toggle-expandir-periodo') ? 'OK atributo toggle' : 'FALLO atributo toggle ausente');
console.log(html.includes('Cumplida tarde') ? 'OK etiqueta cumplida_tarde' : 'FALLO etiqueta ausente');
console.log(html.includes('1 d de atraso') ? 'OK dias de atraso del periodo' : 'FALLO dias de atraso ausentes');
"
```

Expected: las 4 líneas impresas empiezan con `OK`.

- [ ] **Step 6: Correr la suite completa de JS para confirmar que nada se rompió**

Run (desde `panel/`): `npm test`
Expected: PASS (sin cambios de conteo respecto a Task 1, ya que este task no modifica `metrics.js` ni sus tests)

- [ ] **Step 7: Commit**

```bash
git add panel/js/render.js panel/styles.css
git commit -m "feat: pintar el tercer nivel de expansion (detalle por periodo) en Desglose

La fila de detalle por sucursal ahora es clickeable (mismo patron que
la fila de codigo) y, al expandirse, agrega una sola fila adicional
con un contenedor de scroll interno listando cada periodo individual
de esa sucursal en la ventana seleccionada, con su estado y dias de
atraso si corresponde. Una sola <tr> nativa por sucursal expandida,
sin importar cuantos periodos tenga adentro."
```

---

### Task 3: Estado de expansión y wiring de click en `app.js`

**Files:**
- Modify: `panel/js/app.js:5-19` (estado inicial), `panel/js/app.js:80-95` (`rerender`), `panel/js/app.js:160-167` (handler de click)

**Interfaces:**
- Consumes: `renderDesglose(container, instances, { ..., periodosExpandido })` (Task 2) — la clave del `Set` debe construirse exactamente como `` `${cod}::${sucursal}` `` (cod como viene de `dataset.cod`, un string; sucursal como viene de `dataset.sucursal`), para calzar con la clave que arma `filaDetalleSucursalHTML` en `render.js`.
- Produces: nada consumido por otro archivo — es el punto final de la cadena de wiring.

- [ ] **Step 1: Agregar el estado `periodosExpandido`**

En `panel/js/app.js`, dentro del objeto `state` (línea 5-19), agregar el campo después de `desgloseExpandido` (línea 16):

```js
  desgloseExpandido: new Set(),
  periodosExpandido: new Set(),
```

- [ ] **Step 2: Pasar el estado a `renderDesglose` en `rerender()`**

En `panel/js/app.js`, dentro de `rerender()` (líneas 85-90 del archivo actual), agregar el campo:

```js
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: state.agruparPor, filtro: state.filtro,
    orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
    desgloseExpandido: state.desgloseExpandido,
    periodosExpandido: state.periodosExpandido,
  });
```

- [ ] **Step 3: Agregar el handler de click para el toggle de período**

En `panel/js/app.js`, dentro del listener de click de `document.querySelector("main")` (líneas 132-179 del archivo actual), agregar un bloque nuevo inmediatamente después del bloque existente `data-toggle-expandir` (después de la línea 167, antes del bloque `data-orden`):

```js
    const expandirPeriodoEl = e.target.closest("[data-toggle-expandir-periodo]");
    if (expandirPeriodoEl) {
      const clave = `${expandirPeriodoEl.dataset.cod}::${expandirPeriodoEl.dataset.sucursal}`;
      if (state.periodosExpandido.has(clave)) state.periodosExpandido.delete(clave);
      else state.periodosExpandido.add(clave);
      rerender();
      return;
    }
```

- [ ] **Step 4: Verificación manual — sintaxis y coincidencia de claves**

`app.js` depende de `document`/`fetch` reales y no tiene test automatizado en este proyecto (mismo criterio ya aplicado al resto del wiring de clicks existente). Verificar en dos pasos sin navegador:

Run (desde `panel/`): `node --check js/app.js`
Expected: sin salida (sintaxis válida).

Releer a mano `panel/js/app.js` (el bloque agregado en Step 3) junto con `panel/js/render.js` (`filaDetalleSucursalHTML`, Task 2 Step 2) y confirmar que ambos construyen la clave exactamente como `` `${cod}::${sucursal}` `` con el mismo separador `::` y sin espacios adicionales — cualquier diferencia (ej. un espacio extra, o invertir el orden) hace que el `Set.has()` nunca encuentre coincidencia y el click no expanda nada.

- [ ] **Step 5: Commit**

```bash
git add panel/js/app.js
git commit -m "feat: wiring de estado y click para expandir el detalle por periodo

Nuevo Set periodosExpandido (clave compuesta cod::sucursal), gestionado
con el mismo patron que el desgloseExpandido existente para el nivel
de codigo: togglea al hacer click en la fila de detalle de sucursal y
dispara un re-render."
```

---

## Verificación final

- [ ] **Correr la suite completa de JS una vez más tras las 3 tareas**

Run (desde `panel/`): `npm test`
Expected: PASS

- [ ] **Repetir la verificación manual de Task 2 Step 5** para confirmar que el flujo completo (estado en `app.js` → render en `render.js` → datos de `metrics.js`) sigue produciendo el HTML esperado tras los cambios de Task 3.
