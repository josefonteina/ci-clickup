# Chip "Cumplidas a tiempo" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Agregar un tercer chip "Cumplidas a tiempo" al Resumen del Panel de Control, para que los tres chips de atraso (Vencidas sin cerrar / Cumplidas con atraso / Cumplidas a tiempo) sumen visiblemente el total de instancias esperadas.

**Architecture:** Cambio puramente frontend en `panel/js/`. `atrasoAgregadoPorEstado` (`metrics.js`) gana una tercera clave `cumplidasATiempo: { cantidad }`; `renderResumen` (`render.js`) le agrega un chip que reusa CSS y mecanismo de filtro ya existentes (`.badge-cumplida_a_tiempo`, filtro genérico por `estadoPeriodo`). Sin cambios de backend/snapshot.

**Tech Stack:** JavaScript (ES modules), `node --test` (Node.js built-in test runner) para `panel/js/*.test.js`.

## Global Constraints

- El grupo `cumplidasATiempo` NO lleva `promedioDias` — devuelve solo `{ cantidad }` (spec: "no tiene sentido para instancias sin atraso").
- No modificar `estadoPeriodo`, `periodosDeSucursal`, el filtro de Desglose (`render.js:190-193`), `styles.css`, ni ningún dato de `generar_snapshot_panel.py`/Upstash — ya soportan `"cumplida_a_tiempo"` o no aplican a este cambio.
- El chip nuevo va después de "Cumplidas con atraso" en la fila de chips del Resumen, sin sufijo "· X d prom." en su etiqueta.

---

### Task 1: Extender `atrasoAgregadoPorEstado` con el grupo `cumplidasATiempo`

**Files:**
- Modify: `panel/js/metrics.js:163-173`
- Test: `panel/js/metrics.test.js:367-410` (actualizar 4 tests existentes), agregar 1 test nuevo al final de ese bloque (antes de la línea 412, `agruparYCalcularAtraso: ...`)

**Interfaces:**
- Consumes: `diasAtraso(instance, now)` (ya existe, `metrics.js:146-153`) y `isCumplida(instance)` (ya existe, `metrics.js:7-10`) — sin cambios en ninguna de las dos.
- Produces: `atrasoAgregadoPorEstado(instances, now)` ahora devuelve `{ vencidas: {cantidad, promedioDias}, cumplidasTarde: {cantidad, promedioDias}, cumplidasATiempo: {cantidad} }` — Task 2 consume `resultado.cumplidasATiempo.cantidad`.

- [ ] **Step 1: Actualizar las 4 aserciones existentes para incluir `cumplidasATiempo`**

En `panel/js/metrics.test.js`, reemplazar el bloque de 4 tests (líneas 367-410) por:

```js
test("atrasoAgregadoPorEstado: separa vencidas abiertas de cumplidas tarde", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                     // vencida abierta, 6 dias
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde, 1 dia
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // sin atraso, aun no vence
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 1, promedioDias: 6 },
    cumplidasTarde: { cantidad: 1, promedioDias: 1 },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: promedia cada grupo de forma independiente", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                      // vencida abierta, 6 dias
    { due_date: "2026-07-08T00:00:00Z", date_closed: null, status_type: "open" },                       // vencida abierta, 8 dias
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde, 1 dia
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 2, promedioDias: 7 },
    cumplidasTarde: { cantidad: 1, promedioDias: 1 },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: un grupo vacio da promedioDias null sin afectar al otro", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },   // vencida abierta, 6 dias
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 1, promedioDias: 6 },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
    cumplidasATiempo: { cantidad: 0 },
  });
});

test("atrasoAgregadoPorEstado: instancias sin atraso: la cerrada antes de vencer cuenta en cumplidasATiempo, la que aun no vence no cuenta en ningun grupo", () => {
  const instances = [
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cerrada antes del vencimiento
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 0, promedioDias: null },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
    cumplidasATiempo: { cantidad: 1 },
  });
});

test("atrasoAgregadoPorEstado: los tres grupos suman el total de instancias resueltas", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                     // vencida abierta
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cumplida a tiempo
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence, no cuenta
  ];
  const resultado = atrasoAgregadoPorEstado(instances, NOW);
  const totalContado = resultado.vencidas.cantidad + resultado.cumplidasTarde.cantidad + resultado.cumplidasATiempo.cantidad;
  assert.equal(totalContado, 3);
});
```

- [ ] **Step 2: Correr los tests para verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: FAIL — los 5 tests de `atrasoAgregadoPorEstado` fallan porque el objeto devuelto todavía no tiene la clave `cumplidasATiempo` (`deepEqual` no matchea, falta la propiedad).

- [ ] **Step 3: Implementar `cumplidasATiempo` en `atrasoAgregadoPorEstado`**

En `panel/js/metrics.js:163-173`, reemplazar la función completa por:

```js
export function atrasoAgregadoPorEstado(instances, now = new Date()) {
  const conAtraso = instances.filter((i) => diasAtraso(i, now) !== null);
  const resumir = (grupo) => ({
    cantidad: grupo.length,
    promedioDias: grupo.length === 0 ? null : Math.round(grupo.reduce((a, i) => a + diasAtraso(i, now), 0) / grupo.length),
  });
  return {
    vencidas: resumir(conAtraso.filter((i) => !isCumplida(i))),
    cumplidasTarde: resumir(conAtraso.filter(isCumplida)),
    cumplidasATiempo: { cantidad: instances.filter((i) => isCumplida(i) && diasAtraso(i, now) === null).length },
  };
}
```

- [ ] **Step 4: Correr los tests para verificar que pasan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: PASS — todos los tests, incluidos los 5 de `atrasoAgregadoPorEstado` y el resto del archivo (68+ tests previos sin cambios).

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar grupo cumplidasATiempo a atrasoAgregadoPorEstado"
```

---

### Task 2: Chip "Cumplidas a tiempo" en el Resumen

**Files:**
- Modify: `panel/js/render.js:76-77`

**Interfaces:**
- Consumes: `atraso.cumplidasATiempo.cantidad` (producido por Task 1). `atraso` ya está en scope dentro de `renderResumen` (`render.js:59`, `const atraso = atrasoAgregadoPorEstado(filtradas);` — sin cambios en esa línea).
- Produces: nada consumido por otro task — es el último paso de este plan.

- [ ] **Step 1: Agregar el chip nuevo**

En `panel/js/render.js`, insertar una línea nueva inmediatamente después de la línea 77 (el chip "Cumplidas con atraso"), dentro del mismo `<div class="chips">`:

```html
      <button class="chip badge-cumplida_a_tiempo" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_a_tiempo" data-filtro-tab="desglose"><span class="chip-valor">${atraso.cumplidasATiempo.cantidad}</span><span class="chip-etiqueta">Cumplidas a tiempo</span></button>
```

El bloque completo (líneas 76-78 tras el cambio) queda:

```html
      <button class="chip badge-vencida_abierta" data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose"><span class="chip-valor">${atraso.vencidas.cantidad}</span><span class="chip-etiqueta">Vencidas sin cerrar${atraso.vencidas.promedioDias !== null ? ` · ${atraso.vencidas.promedioDias} d prom.` : ""}</span></button>
      <button class="chip badge-cumplida_tarde" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde" data-filtro-tab="desglose"><span class="chip-valor">${atraso.cumplidasTarde.cantidad}</span><span class="chip-etiqueta">Cumplidas con atraso${atraso.cumplidasTarde.promedioDias !== null ? ` · ${atraso.cumplidasTarde.promedioDias} d prom.` : ""}</span></button>
      <button class="chip badge-cumplida_a_tiempo" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_a_tiempo" data-filtro-tab="desglose"><span class="chip-valor">${atraso.cumplidasATiempo.cantidad}</span><span class="chip-etiqueta">Cumplidas a tiempo</span></button>
    </div>
```

- [ ] **Step 2: Correr la suite completa de tests del panel**

Run: `cd panel && npm test`
Expected: PASS — sin regresiones. `render.test.js` no tiene tests sobre los chips de `renderResumen` hoy, así que no debería haber ningún test roto ni ninguno nuevo que agregar ahí (confirmar leyendo `render.test.js` si el resultado sorprende).

- [ ] **Step 3: Verificación manual en el navegador**

Run: `cd panel && vercel dev` (no hay `README.md` en `panel/` — este es el comando estándar dado que el proyecto Vercel tiene Root Directory `panel/`, ver CLAUDE.md sección "Panel de Control").

En el navegador:
1. Abrir el panel, loguearse, ir a la pestaña Resumen.
2. Confirmar que aparecen 6 chips en la fila (Alto, Medio, Bajo, Vencidas sin cerrar, Cumplidas con atraso, Cumplidas a tiempo), en ese orden.
3. Confirmar visualmente que el chip nuevo es verde (mismo tono que "Alto"), consistente con `.badge-cumplida_a_tiempo { color: var(--color-alto) }`.
4. Clickear el chip "Cumplidas a tiempo" y confirmar que navega a la pestaña Desglose filtrada por ese estado (mismo comportamiento que clickear "Vencidas sin cerrar" o "Cumplidas con atraso").
5. Con un filtro de empresa/sucursal/mes activo, confirmar a ojo que `Vencidas sin cerrar + Cumplidas con atraso + Cumplidas a tiempo` (los 3 números de los chips) suma el `esperadas` mostrado en el KPI hero de arriba ("X de Y instancias cumplidas" → Y).

- [ ] **Step 4: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: agregar chip Cumplidas a tiempo al Resumen del panel"
```
