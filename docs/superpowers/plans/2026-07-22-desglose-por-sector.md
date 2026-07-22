# Desglose por sucursal + sector en "Por Código de Tarea" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** En la tabla "Por Código de Tarea" del Panel de Control, la fila de detalle por sucursal (segundo nivel de expansión) se desagrega también por sector (tarea contenedora de ClickUp), para que un código con instancias en más de un sector de una misma sucursal se vea como 2 filas separadas en vez de 1 sola fila fusionada.

**Architecture:** Todo el cambio es frontend puro (`panel/js/metrics.js`, `panel/js/render.js`, `panel/js/app.js`) — el campo `sector_lista` ya existe en cada instancia del snapshot (`generar_snapshot_panel.py`, sin cambios). `desglosePorSucursal` pasa de agrupar por `sucursal` a agrupar por `sucursal + sector_lista`; `periodosDeSucursal` gana un filtro adicional por sector; `render.js` propaga el sector a través de la clave de expandido y del atributo `data-sector`; `app.js` arma esa misma clave en el handler de click.

**Tech Stack:** JavaScript ES modules, `node --test` (panel/), sin build step.

## Global Constraints

- Spec de referencia: `docs/superpowers/specs/2026-07-22-desglose-por-sector-design.md`.
- El toggle "Área de Control / Frecuencia / Sucursal / Responsable" de arriba de la pestaña Desglose no cambia.
- La fila agregada del código (nivel 1) no cambia — sigue sumando todas las instancias del código sin importar sector.
- La pestaña Anomalías no cambia.
- Cuando el sector es exactamente `Tarea {cod}: {nombre}` (empresas sin sectores reales, ej. APOLO IMPORT SA), no se muestra en la fila de sucursal — la fila se ve igual que antes de este cambio.
- Tests JS: correr desde `panel/` con `npm test` (equivalente a `node --test js/**/*.test.js`). Baseline actual: 81 tests, 0 fallidos.
- `render.js` y `app.js` no tienen tests automatizados en este proyecto (convención ya existente) — se verifican con un script manual de Node que ejercita las funciones puras de templating, sin navegador real.
- Sin backfill ni cambios de backend — `sector_lista` ya existe en el snapshot.

---

### Task 1: `desglosePorSucursal` y `periodosDeSucursal` agrupan/filtran por sector en metrics.js

**Files:**
- Modify: `panel/js/metrics.js:154-197` (`desglosePorSucursal` y `periodosDeSucursal`)
- Test: `panel/js/metrics.test.js:260-343`

**Interfaces:**
- Consumes: `calcularCumplimiento(instances, now) -> {esperadas, cumplidas, porcentaje}` (ya existe, línea 11-19), `atrasoAgregado(instances, now) -> {cantidad, promedioDias}` (ya existe, línea 133-139), `estadoPeriodo(instance, now) -> string` y `diasAtraso(instance, now) -> number|null` (ya existen, sin cambios).
- Produces: `desglosePorSucursal(instances, cod, now = new Date()) -> Array<{sucursal, sector, esperadas, cumplidas, porcentaje, frecuencia, atrasoPromedioDias}>`, ordenado por `sucursal` y luego por `sector`. `periodosDeSucursal(instances, cod, sucursal, sector, now = new Date()) -> Array<{periodo, estado, diasAtraso}>` — **el parámetro `sector` se inserta como 4to argumento, antes de `now`; el orden de argumentos cambió respecto a la versión anterior**. Ambas funciones las consume Task 2 (`render.js`).

- [ ] **Step 1: Escribir los tests que fallan**

En `panel/js/metrics.test.js`, reemplazar el bloque completo desde `test("desglosePorSucursal: agrupa las instancias de un código por sucursal, con su propia frecuencia y atraso"` (línea 260) hasta el cierre de `test("desglosePorSucursal: ordena alfabéticamente por sucursal, no por porcentaje"` (línea 284) por:

```js
test("desglosePorSucursal: agrupa las instancias de un código por sucursal y sector, con su propia frecuencia y atraso", () => {
  const instances = [
    { cod: 115, sucursal: "MATRIZ", sector_lista: "ADMINISTRACION", frecuencia: "Mensual", status_type: "closed", date_closed: "2026-07-05T00:00:00Z", due_date: "2026-07-10T00:00:00Z" },
    { cod: 115, sucursal: "CDE", sector_lista: "DEPOSITO", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-10T00:00:00Z" },
    { cod: 999, sucursal: "MATRIZ", sector_lista: "ADMINISTRACION", frecuencia: "Semanal", status_type: "open", date_closed: null, due_date: "2026-07-20T00:00:00Z" }, // otro codigo, se excluye
  ];
  const result = desglosePorSucursal(instances, 115, NOW);
  assert.deepEqual(result, [
    { sucursal: "CDE", sector: "DEPOSITO", esperadas: 1, cumplidas: 0, porcentaje: 0, frecuencia: "Diario", atrasoPromedioDias: 6 },
    { sucursal: "MATRIZ", sector: "ADMINISTRACION", esperadas: 1, cumplidas: 1, porcentaje: 100, frecuencia: "Mensual", atrasoPromedioDias: null },
  ]);
});

test("desglosePorSucursal: ordena alfabéticamente por sucursal, no por porcentaje", () => {
  const instances = [
    { cod: 1, sucursal: "VILLA ELISA", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "closed", date_closed: "2026-07-01T00:00:00Z", due_date: "2026-07-01T23:59:00Z" },
    { cod: 1, sucursal: "CDE", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: "2026-07-01T00:00:00Z" },
  ];
  const result = desglosePorSucursal(instances, 1, NOW);
  // CDE (0%) queda antes que VILLA ELISA (100%): si estuviera ordenado por %
  // desc, el orden sería el inverso. Confirma que el criterio es alfabético.
  assert.deepEqual(result.map((r) => r.sucursal), ["CDE", "VILLA ELISA"]);
  assert.equal(result[0].porcentaje, 0);
  assert.equal(result[1].porcentaje, 100);
});

test("desglosePorSucursal: mismo codigo y sucursal en 2 sectores distintos produce 2 filas separadas", () => {
  const instances = [
    { cod: 96, sucursal: "LJ JACARANDA", sector_lista: "ADMINISTRACION", frecuencia: "S/necesidad", status_type: "closed", date_closed: "2026-07-21T15:31:46Z", due_date: null },
    { cod: 96, sucursal: "LJ JACARANDA", sector_lista: "MATRIZ", frecuencia: "S/necesidad", status_type: "open", date_closed: null, due_date: null },
  ];
  const result = desglosePorSucursal(instances, 96, NOW);
  assert.deepEqual(result, [
    { sucursal: "LJ JACARANDA", sector: "ADMINISTRACION", esperadas: 1, cumplidas: 1, porcentaje: 100, frecuencia: "S/necesidad", atrasoPromedioDias: null },
    { sucursal: "LJ JACARANDA", sector: "MATRIZ", esperadas: 0, cumplidas: 0, porcentaje: null, frecuencia: "S/necesidad", atrasoPromedioDias: null },
  ]);
});

test("desglosePorSucursal: dentro de la misma sucursal, ordena alfabéticamente por sector", () => {
  const instances = [
    { cod: 1, sucursal: "CDE", sector_lista: "SALA VENTA", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: null },
    { cod: 1, sucursal: "CDE", sector_lista: "ADMINISTRACION", frecuencia: "Diario", status_type: "open", date_closed: null, due_date: null },
  ];
  const result = desglosePorSucursal(instances, 1, NOW);
  assert.deepEqual(result.map((r) => r.sector), ["ADMINISTRACION", "SALA VENTA"]);
});
```

Más abajo en el mismo archivo, reemplazar el bloque completo desde `test("periodosDeSucursal: filtra por cod y sucursal, ordena por fecha descendente, con estado y dias de atraso por periodo"` (línea 318) hasta el cierre de `test("periodosDeSucursal: instancias sin start_date quedan al final del orden"` (línea 343) por:

```js
test("periodosDeSucursal: filtra por cod, sucursal y sector, ordena por fecha descendente, con estado y dias de atraso por periodo", () => {
  const instances = [
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-20", start_date: "2026-07-20T00:00:00Z",
      status_type: "closed", due_date: "2026-07-20T23:59:59Z", date_closed: "2026-07-21T16:54:26Z" },
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T16:41:27Z" },
    { cod: 115, sucursal: "BOX LUQUE", sector_lista: "MATRIZ", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T09:00:00Z" }, // otro sector, se excluye
    { cod: 115, sucursal: "BOX MOG", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "closed", due_date: "2026-07-21T23:59:59Z", date_closed: "2026-07-21T10:00:00Z" },
    { cod: 999, sucursal: "BOX LUQUE", sector_lista: "ADMINISTRACION", periodo: "2026-07-21", start_date: "2026-07-21T00:00:00Z",
      status_type: "open", due_date: "2026-07-25T00:00:00Z", date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 115, "BOX LUQUE", "ADMINISTRACION", NOW);
  assert.deepEqual(result, [
    { periodo: "2026-07-21", estado: "cumplida_a_tiempo", diasAtraso: null },
    { periodo: "2026-07-20", estado: "cumplida_tarde", diasAtraso: 1 },
  ]);
});

test("periodosDeSucursal: instancias sin start_date quedan al final del orden", () => {
  const instances = [
    { cod: 1, sucursal: "CDE", sector_lista: "MATRIZ", periodo: "sin-fecha", status_type: "open", due_date: null, date_closed: null },
    { cod: 1, sucursal: "CDE", sector_lista: "MATRIZ", periodo: "2026-07-15", start_date: "2026-07-15T00:00:00Z", status_type: "open", due_date: null, date_closed: null },
  ];
  const result = periodosDeSucursal(instances, 1, "CDE", "MATRIZ", NOW);
  assert.deepEqual(result.map((p) => p.periodo), ["2026-07-15", "sin-fecha"]);
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run (desde `panel/`): `node --test js/metrics.test.js`
Expected: FAIL — los tests nuevos/actualizados esperan un campo `sector` que `desglosePorSucursal` todavía no produce, y `periodosDeSucursal` todavía no acepta el 4to argumento `sector` (el `now` que se le pasa hoy en esa posición no es una fecha válida, así que el filtro y el resultado no van a coincidir con lo esperado).

- [ ] **Step 3: Implementar el nuevo agrupado y filtro por sector**

En `panel/js/metrics.js`, reemplazar el bloque completo de `desglosePorSucursal` (líneas 154-169) por:

```js
export function desglosePorSucursal(instances, cod, now = new Date()) {
  const delCod = instances.filter((i) => i.cod === cod);
  const grupos = new Map();
  for (const inst of delCod) {
    const clave = `${inst.sucursal}::${inst.sector_lista}`;
    if (!grupos.has(clave)) grupos.set(clave, []);
    grupos.get(clave).push(inst);
  }
  return Array.from(grupos.values())
    .map((group) => ({
      sucursal: group[0].sucursal,
      sector: group[0].sector_lista,
      frecuencia: group[0].frecuencia,
      ...calcularCumplimiento(group, now),
      atrasoPromedioDias: atrasoAgregado(group, now).promedioDias,
    }))
    .sort((a, b) => a.sucursal.localeCompare(b.sucursal) || a.sector.localeCompare(b.sector));
}
```

Y reemplazar el bloque completo de `periodosDeSucursal` (líneas 187-197 del archivo original) por:

```js
export function periodosDeSucursal(instances, cod, sucursal, sector, now = new Date()) {
  return instances
    .filter((i) => i.cod === cod && i.sucursal === sucursal && i.sector_lista === sector)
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
Expected: PASS (todos)

- [ ] **Step 5: Correr la suite completa de JS para descartar efectos colaterales**

Run (desde `panel/`): `npm test`
Expected: PASS, 83 tests (81 anteriores + 2 nuevos: los 2 tests agregados de `desglosePorSucursal` — los otros 2 reemplazos son actualizaciones de tests existentes, no altas), 0 fallidos

- [ ] **Step 6: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: desglosePorSucursal y periodosDeSucursal agrupan/filtran tambien por sector

Un codigo de tarea con instancias en mas de un sector de una misma
sucursal (ej. Tarea 96 en LJ JACARANDA, ADMINISTRACION + MATRIZ) ya no
se funde en una sola fila sumada: desglosePorSucursal agrupa por
sucursal+sector_lista y devuelve una entrada por cada combinacion.
periodosDeSucursal gana el filtro correspondiente para no mezclar los
periodos de un sector con los del otro."
```

---

### Task 2: Mostrar el sector en la fila de sucursal en render.js

**Files:**
- Modify: `panel/js/render.js:109-137` (`filaDetalleSucursalHTML` y `filaCodigoHTML`)

**Interfaces:**
- Consumes: `desglosePorSucursal(instances, cod, now) -> Array<{sucursal, sector, esperadas, cumplidas, porcentaje, frecuencia, atrasoPromedioDias}>` y `periodosDeSucursal(instances, cod, sucursal, sector, now) -> Array<{periodo, estado, diasAtraso}>` (Task 1 — noten el nuevo orden de argumentos de `periodosDeSucursal`, `sector` va antes de `now`).
- Produces: `filaDetalleSucursalHTML(s, cod, nombre, periodosExpandido, instanciasParaTabla)` — **gana el parámetro `nombre` en 3ra posición** (antes tenía `(s, cod, periodosExpandido, instanciasParaTabla)`); las filas `<tr data-toggle-expandir-periodo>` que produce ahora incluyen un atributo `data-sector` además del `data-sucursal` que ya tenían, y la clave de `periodosExpandido` pasa a ser `` `${cod}::${sucursal}::${sector}` ``. Esta clave exacta (3 partes separadas por `::`) es la que Task 3 (`app.js`) debe construir en el handler de click — cualquier otro formato rompe la coincidencia entre ambos archivos.

- [ ] **Step 1: Reemplazar `filaDetalleSucursalHTML` y `filaCodigoHTML`**

En `panel/js/render.js`, reemplazar el bloque completo desde `function filaDetalleSucursalHTML(s, cod, periodosExpandido, instanciasParaTabla) {` hasta el cierre de `filaCodigoHTML` (líneas 109-137 del archivo actual) por:

```js
function filaDetalleSucursalHTML(s, cod, nombre, periodosExpandido, instanciasParaTabla) {
  const atraso = s.atrasoPromedioDias === null ? "" : ` · ${s.atrasoPromedioDias} d de atraso`;
  const sectorEsRedundante = s.sector === `Tarea ${cod}: ${nombre}`;
  const sectorSufijo = sectorEsRedundante ? "" : ` (${escapeHtml(s.sector)})`;
  const clave = `${cod}::${s.sucursal}::${s.sector}`;
  const expandida = periodosExpandido.has(clave);
  const filaSucursal = `
    <tr class="fila-detalle-sucursal fila-${clasificar(s.porcentaje)}" data-toggle-expandir-periodo data-cod="${cod}" data-sucursal="${escapeHtml(s.sucursal)}" data-sector="${escapeHtml(s.sector)}" role="button" tabindex="0" aria-expanded="${expandida}">
      <td class="celda-expandir">${expandida ? "▼" : "▸"}</td>
      <td colspan="3">↳ ${escapeHtml(s.sucursal)}${sectorSufijo} · ${escapeHtml(s.frecuencia)}${atraso}</td>
      <td>${s.esperadas}</td><td>${s.cumplidas}</td>
      <td>${s.porcentaje === null ? "Sin datos aún" : s.porcentaje + "%"}</td>
    </tr>`;
  if (!expandida) return filaSucursal;
  const periodos = periodosDeSucursal(instanciasParaTabla, cod, s.sucursal, s.sector);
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
  return filaPrincipal + sucursales.map((s) => filaDetalleSucursalHTML(s, c.cod, c.nombre, periodosExpandido, instanciasParaTabla)).join("");
}
```

- [ ] **Step 2: Verificación manual (sin navegador) — ejercitar el templating puro**

`renderDesglose` solo asigna texto a `container.innerHTML`; no usa ninguna API del DOM real, así que se puede ejercitar con un objeto plano en Node, sin levantar el panel completo.

Desde `panel/js/`, correr:

```bash
node --input-type=module -e "
import { renderDesglose } from './render.js';
const container = { innerHTML: '' };
const instances = [
  { cod: 96, sucursal: 'LJ JACARANDA', sector_lista: 'ADMINISTRACION', nombre: 'Confirmacion de ajustes de stock', area: 'INVENTARIO', frecuencia: 'S/necesidad',
    periodo: '2026-07-21', start_date: '2026-07-21T00:00:00Z', due_date: null,
    date_closed: '2026-07-21T15:31:46Z', status_type: 'closed', responsable: 'a@apolo.com.py' },
  { cod: 96, sucursal: 'LJ JACARANDA', sector_lista: 'MATRIZ', nombre: 'Confirmacion de ajustes de stock', area: 'INVENTARIO', frecuencia: 'S/necesidad',
    periodo: '2026-07-21', start_date: '2026-07-21T00:00:00Z', due_date: null,
    date_closed: null, status_type: 'open', responsable: 'b@apolo.com.py' },
];
renderDesglose(container, instances, {
  ventana: 'mes', anio: 2026, mes: 7, agruparPor: 'area', filtro: null, orden: null, busqueda: '',
  desgloseExpandido: new Set([96]),
  periodosExpandido: new Set(['96::LJ JACARANDA::ADMINISTRACION']),
});
const html = container.innerHTML;
console.log(html.includes('(ADMINISTRACION)') ? 'OK sector ADMINISTRACION visible' : 'FALLO sector ADMINISTRACION ausente');
console.log(html.includes('(MATRIZ)') ? 'OK sector MATRIZ visible' : 'FALLO sector MATRIZ ausente');
console.log((html.match(/fila-detalle-sucursal/g) || []).length === 2 ? 'OK 2 filas de sucursal separadas' : 'FALLO no hay 2 filas separadas');
console.log(html.includes('data-sector=\"ADMINISTRACION\"') ? 'OK atributo data-sector' : 'FALLO atributo data-sector ausente');
console.log(html.includes('periodos-scroll') ? 'OK periodo expandido' : 'FALLO periodo expandido ausente');
"
```

Expected: las 5 líneas impresas empiezan con `OK`.

- [ ] **Step 3: Verificación manual — caso redundante (sin sectores reales)**

Desde `panel/js/`, correr:

```bash
node --input-type=module -e "
import { renderDesglose } from './render.js';
const container = { innerHTML: '' };
const instances = [
  { cod: 55, sucursal: 'CDE', sector_lista: 'Tarea 55: Arqueo en riñoneras de supervisores', nombre: 'Arqueo en riñoneras de supervisores', area: 'CALIDAD', frecuencia: 'Diario',
    periodo: '2026-07-21', start_date: '2026-07-21T00:00:00Z', due_date: '2026-07-21T23:59:59Z',
    date_closed: '2026-07-21T15:00:00Z', status_type: 'closed', responsable: 'a@apolo.com.py' },
];
renderDesglose(container, instances, {
  ventana: 'mes', anio: 2026, mes: 7, agruparPor: 'area', filtro: null, orden: null, busqueda: '',
  desgloseExpandido: new Set([55]),
  periodosExpandido: new Set(),
});
const html = container.innerHTML;
console.log(html.includes('↳ CDE ·') ? 'OK sin sufijo de sector redundante' : 'FALLO aparece sufijo de sector redundante');
"
```

Expected: la línea impresa empieza con `OK`.

- [ ] **Step 4: Correr la suite completa de JS para confirmar que nada se rompió**

Run (desde `panel/`): `npm test`
Expected: PASS, 83 tests, 0 fallidos (sin cambios de conteo respecto a Task 1, ya que este task no modifica `metrics.js` ni sus tests)

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: mostrar el sector en la fila de sucursal del desglose por codigo

filaDetalleSucursalHTML ahora recibe el nombre de la tarea para poder
detectar cuando el sector es redundante (empresas sin sectores reales,
ej. APOLO IMPORT SA, donde el sector es literalmente 'Tarea {cod}:
{nombre}') y ocultarlo en ese caso. Cuando el sector es real (ej.
ADMINISTRACION, MATRIZ en NEOMARKET SA) se muestra entre parentesis
junto al nombre de la sucursal. La clave de expandido de periodos y el
atributo data-sector incorporan el sector para no confundir 2 sectores
de la misma sucursal."
```

---

### Task 3: Wiring de la clave con sector en app.js

**Files:**
- Modify: `panel/js/app.js:171-178`

**Interfaces:**
- Consumes: `renderDesglose(container, instances, { ..., periodosExpandido })` (ya existente) — la clave del `Set` debe construirse exactamente como `` `${cod}::${sucursal}::${sector}` `` (Task 2), leyendo `dataset.cod`, `dataset.sucursal` y `dataset.sector` del elemento clickeado.
- Produces: nada consumido por otro archivo — es el punto final de la cadena de wiring.

- [ ] **Step 1: Actualizar la clave del handler de click**

En `panel/js/app.js`, reemplazar el bloque (líneas 171-178):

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

por:

```js
    const expandirPeriodoEl = e.target.closest("[data-toggle-expandir-periodo]");
    if (expandirPeriodoEl) {
      const clave = `${expandirPeriodoEl.dataset.cod}::${expandirPeriodoEl.dataset.sucursal}::${expandirPeriodoEl.dataset.sector}`;
      if (state.periodosExpandido.has(clave)) state.periodosExpandido.delete(clave);
      else state.periodosExpandido.add(clave);
      rerender();
      return;
    }
```

- [ ] **Step 2: Verificación manual — sintaxis y coincidencia de claves**

`app.js` depende de `document`/`fetch` reales y no tiene test automatizado en este proyecto (mismo criterio ya aplicado al resto del wiring de clicks existente).

Run (desde `panel/`): `node --check js/app.js`
Expected: sin salida (sintaxis válida).

Releer a mano `panel/js/app.js` (el bloque de Step 1) junto con `panel/js/render.js` (`filaDetalleSucursalHTML`, Task 2 Step 1) y confirmar que ambos construyen la clave exactamente como `` `${cod}::${sucursal}::${sector}` `` con el mismo separador `::`, mismo orden de campos, y sin espacios adicionales — cualquier diferencia hace que el `Set.has()` nunca encuentre coincidencia y el click no expanda ni colapse la fila correcta.

- [ ] **Step 3: Commit**

```bash
git add panel/js/app.js
git commit -m "fix: incluir el sector en la clave de expandido de periodos en app.js

El handler de click de data-toggle-expandir-periodo arma la clave con
cod::sucursal::sector (antes solo cod::sucursal), para que 2 sectores
de la misma sucursal no compartan estado de expandido ni se pisen al
togglear uno de los dos."
```

---

## Verificación final

- [ ] **Correr la suite completa de JS una vez más tras las 3 tareas**

Run (desde `panel/`): `npm test`
Expected: PASS, 83 tests, 0 fallidos

- [ ] **Repetir las verificaciones manuales de Task 2 (Steps 2 y 3)** para confirmar que el flujo completo (estado en `app.js` → render en `render.js` → datos de `metrics.js`) sigue produciendo el HTML esperado tras el cambio de Task 3.
