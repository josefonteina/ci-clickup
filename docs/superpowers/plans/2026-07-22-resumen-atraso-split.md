# Separar chip de atraso en Resumen (vencidas / cumplidas tarde) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reemplazar el chip único "N con atraso" del Resumen del Panel de Control por dos chips clickeables — "vencidas sin cerrar" y "cumplidas con atraso" — cada uno con su propio promedio de días y capaces de filtrar la pestaña Desglose por ese estado.

**Architecture:** Nueva función pura `atrasoAgregadoPorEstado` en `panel/js/metrics.js` que separa el cálculo existente por `isCumplida`; `panel/js/render.js` consume esa función en `renderResumen` para pintar los dos chips, y `renderDesglose` gana un caso especial de filtrado (`filtro.campo === "estadoPeriodo"`) que reutiliza la función ya existente `estadoPeriodo`.

**Tech Stack:** JavaScript ES modules puro (sin framework), `node --test` para unit tests, Vercel (`vercel dev`) para verificación manual en navegador.

## Global Constraints

- No modificar `atrasoAgregado`, `agruparYCalcularAtraso`, `desglosePorSucursal`, `periodosDeSucursal`, `renderAnomalias`, ni ningún archivo de export/CSV (fuera de alcance, spec `docs/superpowers/specs/2026-07-22-resumen-atraso-split-design.md`).
- Reutilizar las clases CSS ya existentes `badge-vencida_abierta` / `badge-cumplida_tarde` (`panel/styles.css:68-70`) — no crear CSS nuevo.
- Reutilizar las etiquetas ya existentes en `ETIQUETAS_ESTADO_PERIODO` (`panel/js/render.js:85-90`: `"Vencida, sin cerrar"` / `"Cumplida tarde"`) — no inventar textos nuevos para el filtro activo.
- No crear `panel/js/render.test.js` — el spec confirma que hoy no existe cobertura de tests para la capa de render y este cambio no la introduce.
- No agregar un tercer chip para `en_plazo` ni `cumplida_a_tiempo`.

---

## Task 1: `atrasoAgregadoPorEstado` en metrics.js

**Files:**
- Modify: `panel/js/metrics.js` (agregar función nueva después de `atrasoAgregado`, línea 139)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: `diasAtraso(instance, now)` (ya existe, `panel/js/metrics.js:124`) e `isCumplida(instance)` (ya existe, `panel/js/metrics.js:7`).
- Produces: `atrasoAgregadoPorEstado(instances, now = new Date())` → `{ vencidas: { cantidad: number, promedioDias: number|null }, cumplidasTarde: { cantidad: number, promedioDias: number|null } }`. Usado por Task 2.

- [ ] **Step 1: Escribir los tests que fallan**

En `panel/js/metrics.test.js`, actualizar el import de la línea 3 agregando `atrasoAgregadoPorEstado`:

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, diasAtraso, atrasoAgregado, atrasoAgregadoPorEstado, agruparYCalcularAtraso, desglosePorSucursal, tendenciaMensual, estadoPeriodo, periodosDeSucursal } from "./metrics.js";
```

Insertar los siguientes tests nuevos justo después del test `"atrasoAgregado: cuenta instancias vencidas hace menos de 24hs, no solo dias completos"` (termina en la línea 247) y antes del test `"agruparYCalcularAtraso: agrupa el atraso por el campo dado"` (línea 249):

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
  });
});

test("atrasoAgregadoPorEstado: un grupo vacio da promedioDias null sin afectar al otro", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },   // vencida abierta, 6 dias
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 1, promedioDias: 6 },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
  });
});

test("atrasoAgregadoPorEstado: instancias sin atraso no cuentan en ningun grupo", () => {
  const instances = [
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cerrada antes del vencimiento
  ];
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 0, promedioDias: null },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
  });
});
```

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: FAIL — `atrasoAgregadoPorEstado is not defined` (o `is not a function`) en los 4 tests nuevos.

- [ ] **Step 3: Implementar la función**

En `panel/js/metrics.js`, agregar inmediatamente después del cierre de `atrasoAgregado` (después de la línea 139, antes de `export function agruparYCalcularAtraso`):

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
  };
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: PASS — todos los tests, incluidos los 4 nuevos de `atrasoAgregadoPorEstado`.

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar atrasoAgregadoPorEstado para separar vencidas de cumplidas tarde"
```

---

## Task 2: Dos chips en Resumen + filtro por estado en Desglose

**Files:**
- Modify: `panel/js/render.js` (imports línea 1-6; `renderResumen` líneas 21 y 34-39; `renderDesglose` líneas 153-159 y 190)

**Interfaces:**
- Consumes: `atrasoAgregadoPorEstado(instances, now)` y `estadoPeriodo(instance, now)` de `panel/js/metrics.js` (Task 1 y ya existente respectivamente).
- Produces: en `renderResumen`, dos `<button class="chip">` con `data-filtro-campo="estadoPeriodo"` y `data-filtro-valor` en `"vencida_abierta"` / `"cumplida_tarde"` — consumidos por el handler genérico de clicks ya existente en `panel/js/app.js:141-152` (sin cambios ahí). En `renderDesglose`, filtrado de `instanciasParaTabla` por ese mismo campo/valor.

- [ ] **Step 1: Actualizar el import de metrics.js en render.js**

En `panel/js/render.js`, reemplazar las líneas 1-5:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregado, tendenciaMensual, desglosePorSucursal, periodosDeSucursal,
} from "./metrics.js";
```

por:

```js
import {
  filtrarInstanciasParaVentana, filtrarInstanciasPorFecha, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregadoPorEstado, tendenciaMensual, desglosePorSucursal, periodosDeSucursal, estadoPeriodo,
} from "./metrics.js";
```

- [ ] **Step 2: Usar la nueva función en `renderResumen`**

En `panel/js/render.js`, reemplazar la línea 21:

```js
  const atraso = atrasoAgregado(filtradas);
```

por:

```js
  const atraso = atrasoAgregadoPorEstado(filtradas);
```

- [ ] **Step 3: Reemplazar el chip único por los dos chips clickeables**

En `panel/js/render.js`, dentro de `renderResumen`, reemplazar las líneas 34-39:

```html
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose">Alto: ${clasificaciones.alto}</button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose">Medio: ${clasificaciones.medio}</button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose">Bajo: ${clasificaciones.bajo}</button>
      <span class="chip chip-informativo">${atraso.cantidad} con atraso${atraso.promedioDias !== null ? ` · ${atraso.promedioDias} d prom.` : ""}</span>
    </div>
```

por:

```html
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose">Alto: ${clasificaciones.alto}</button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose">Medio: ${clasificaciones.medio}</button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose">Bajo: ${clasificaciones.bajo}</button>
      <button class="chip badge-vencida_abierta" data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose">${atraso.vencidas.cantidad} vencidas sin cerrar${atraso.vencidas.promedioDias !== null ? ` · ${atraso.vencidas.promedioDias} d prom.` : ""}</button>
      <button class="chip badge-cumplida_tarde" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde" data-filtro-tab="desglose">${atraso.cumplidasTarde.cantidad} cumplidas con atraso${atraso.cumplidasTarde.promedioDias !== null ? ` · ${atraso.cumplidasTarde.promedioDias} d prom.` : ""}</button>
    </div>
```

- [ ] **Step 4: Agregar el caso especial de filtrado por `estadoPeriodo` en `renderDesglose`**

En `panel/js/render.js`, dentro de `renderDesglose`, reemplazar las líneas 153-159:

```js
  const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
  const instanciasParaTabla = (filtro && filtro.tab === "desglose" && !filtroEsClasificacion)
    ? filtradas.filter((i) => {
        const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
        return String(valor) === String(filtro.valor);
      })
    : filtradas;
```

por:

```js
  const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
  const filtroEsEstadoPeriodo = filtro && filtro.tab === "desglose" && filtro.campo === "estadoPeriodo";
  const instanciasParaTabla = (filtro && filtro.tab === "desglose" && !filtroEsClasificacion)
    ? filtradas.filter((i) => {
        if (filtroEsEstadoPeriodo) return estadoPeriodo(i) === filtro.valor;
        const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
        return String(valor) === String(filtro.valor);
      })
    : filtradas;
  const filtroValorLabel = filtroEsEstadoPeriodo ? ETIQUETAS_ESTADO_PERIODO[filtro.valor] : filtro?.valor;
```

- [ ] **Step 5: Usar la etiqueta legible en el chip de filtro activo**

En `panel/js/render.js`, dentro de `renderDesglose`, reemplazar la línea 190:

```js
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtro.valor)} <button data-limpiar-filtro>✕</button></div>` : ""}
```

por:

```js
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtroValorLabel)} <button data-limpiar-filtro>✕</button></div>` : ""}
```

- [ ] **Step 6: Correr la suite completa para verificar que no hay regresiones**

Run: `cd panel && npm test`
Expected: PASS — todos los tests de `metrics.test.js` y `charts.test.js` (no hay `render.test.js` que cubra este archivo, ver Global Constraints).

- [ ] **Step 7: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: separar chip de atraso en vencidas/cumplidas tarde con filtro en Desglose"
```

---

## Task 3: Verificación manual en navegador (requiere al usuario)

Este panel no tiene tests automatizados de render/DOM (ver Global Constraints), y CLAUDE.md ya documenta un bug de este panel que solo se detectó con QA manual real en `vercel dev` (el skeleton de carga, 2026-07-18) — la revisión estática de código no alcanza para confirmar que el layout y el click funcionan en un navegador real. Este paso requiere que un humano con acceso a navegador confirme el resultado; quien ejecute el plan debe pausar acá y pedirle al usuario que lo haga (o hacerlo él mismo si tiene acceso a navegador).

**Files:** Ninguno (solo verificación, sin cambios de código).

- [ ] **Step 1: Levantar el panel localmente**

Run (en la carpeta `panel/`, deja el proceso corriendo en segundo plano):
```bash
cd panel && vercel dev
```
Expected: el CLI imprime una URL local (típicamente `http://localhost:3000`) y queda escuchando. Las variables de entorno (`PANEL_PASSWORD`, `UPSTASH_REDIS_REST_URL`, etc.) ya están en `panel/.env.local`.

- [ ] **Step 2: Iniciar sesión**

Abrir la URL local en el navegador e ingresar la contraseña (`PANEL_PASSWORD`, valor en `panel/.env.local`).
Expected: entra al panel y carga la pestaña "Resumen" con datos reales.

- [ ] **Step 3: Verificar los dos chips nuevos**

En la pestaña "Resumen", confirmar:
- Ya no aparece el chip único "N con atraso".
- Aparecen dos chips: uno rojo "`N` vencidas sin cerrar · `X` d prom." y uno ámbar "`N` cumplidas con atraso · `X` d prom." (el sufijo "· X d prom." solo aparece si `N > 0`).
- La suma de ambos `N` coincide con lo que antes mostraba el chip único combinado (se puede confirmar contra `git show HEAD~2:panel/js/render.js` si hace falta comparar).

- [ ] **Step 4: Verificar que el chip "vencidas sin cerrar" filtra Desglose**

Click en el chip rojo "vencidas sin cerrar".
Expected: la vista cambia automáticamente a la pestaña "Desglose", aparece un indicador "Filtrado: Vencida, sin cerrar ✕" arriba de la tabla, y la tabla "Por Código de Tarea" solo muestra códigos con al menos una instancia vencida sin cerrar en la ventana seleccionada.

- [ ] **Step 5: Verificar que el chip "cumplidas con atraso" filtra Desglose**

Click en "✕" para limpiar el filtro, volver a "Resumen", click en el chip ámbar "cumplidas con atraso".
Expected: cambia a "Desglose" con el indicador "Filtrado: Cumplida tarde ✕", y la tabla muestra solo códigos con al menos una instancia cumplida tarde en la ventana seleccionada.

- [ ] **Step 6: Confirmar con el usuario**

Reportar al usuario el resultado de los pasos 3-5 (con capturas si es posible) y esperar su confirmación de que el comportamiento es el esperado antes de dar la tarea por terminada.

---

## Self-Review

**Cobertura del spec:**
- Cálculo `atrasoAgregadoPorEstado` → Task 1. ✅
- Dos chips clickeables con promedio independiente → Task 2, Step 3. ✅
- Filtro `estadoPeriodo` en Desglose (caso especial, no propiedad plana) → Task 2, Step 4. ✅
- Etiqueta legible en "Filtrado: …" reutilizando `ETIQUETAS_ESTADO_PERIODO` → Task 2, Step 5. ✅
- Reutilización de clases CSS existentes (`badge-vencida_abierta`/`badge-cumplida_tarde`) sin CSS nuevo → Task 2, Step 3 (no se toca `styles.css`). ✅
- Tests solo en `metrics.test.js`, sin `render.test.js` nuevo → Global Constraints + Task 3 explica por qué la verificación es manual. ✅
- Fuera de alcance (`atrasoAgregado`, `agruparYCalcularAtraso`, `desglosePorSucursal`, `periodosDeSucursal`, `renderAnomalias`, export/CSV) → ninguna tarea los toca. ✅

**Placeholders:** ninguno — todo paso de código trae el snippet completo a aplicar.

**Consistencia de tipos/nombres:** `atrasoAgregadoPorEstado` se define en Task 1 con la forma `{ vencidas: {cantidad, promedioDias}, cumplidasTarde: {cantidad, promedioDias} }` y Task 2 la consume exactamente con `atraso.vencidas.cantidad`, `atraso.vencidas.promedioDias`, `atraso.cumplidasTarde.cantidad`, `atraso.cumplidasTarde.promedioDias` — coincide. `estadoPeriodo` ya existe con la firma `estadoPeriodo(instance, now = new Date())` (`panel/js/metrics.js:181`) y Task 2 la llama como `estadoPeriodo(i)` (usa el default `now = new Date()`), consistente con cómo ya se usa en `periodosDeSucursal` (línea 197).
