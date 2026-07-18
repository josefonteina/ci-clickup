# Panel de Control: fix de login, comparativos y tendencia — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Corregir el bug por el cual el dashboard queda oculto tras el login, fijar el título "PANEL DE CONTROL - CONTROL INTERNO", y agregar comparativos por sucursal/responsable, un indicador de atraso y una tendencia mensual al Panel de Control, sin introducir una pestaña nueva ni tocar las fórmulas de cumplimiento existentes.

**Architecture:** Backend (`generar_snapshot_panel.py`) agrega un campo `responsable` al snapshot. Frontend: nuevas funciones puras en `panel/js/metrics.js` (atraso, tendencia mensual) y `panel/js/charts.js` (barra vertical, `filtroTab` en la barra horizontal), consumidas por `panel/js/render.js` en las 3 pestañas existentes. `panel/js/app.js` no se modifica — su mecanismo genérico de `data-filtro-tab`/`data-agrupar-por` ya soporta los campos nuevos sin cambios.

**Tech Stack:** Python 3 + pytest (backend), JS vanilla (ES modules) + `node --test` (frontend), CSS custom properties existentes.

## Global Constraints

- No se modifican `panel/api/login.py`, `panel/api/snapshot.py`, `panel/api/_auth.py`, `panel/api/_upstash.py`, ni el flujo de autenticación/publicación del snapshot.
- No se modifican las fórmulas existentes en `metrics.js` (`calcularCumplimiento`, `clasificar`, `filtrarInstanciasParaVentana`, `agruparYCalcular`, `estadoBajaFrecuencia`, `tareasBajaFrecuencia`, `anomaliasDe`, `rankingAnomalias`) — solo se agregan funciones nuevas al lado.
- No se agrega la captura de `6 COMENTARIOS` de ClickUp (columna Comentario de Anomalías sigue vacía).
- No se agrega ninguna librería externa de gráficos ni de testing — se sigue usando SVG/HTML a medida y `node:test`/`node:assert`.
- No se agrega una pestaña de navegación nueva.
- Todo el código nuevo en `panel/js/` sigue el estilo existente: funciones puras exportadas en `metrics.js`/`charts.js`, con parámetro `now = new Date()` cuando dependen de la fecha actual, testeadas con `node:test`.

---

### Task 1: Backend — campo `responsable` en el snapshot

**Files:**
- Modify: `generar_snapshot_panel.py:71-94` (función `instance_to_dict`)
- Test: `tests/test_generar_snapshot_panel.py`

**Interfaces:**
- Produces: `instance_to_dict(...)` ahora incluye la clave `"responsable"` (string) en el dict que retorna — usada por todas las funciones de frontend que lean instancias del snapshot (Tasks 6, 7, 8).

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `tests/test_generar_snapshot_panel.py` (después de `test_instance_to_dict_missing_excel_lookup_leaves_area_frecuencia_blank`, línea 115):

```python
def test_instance_to_dict_responsable_empty_string_when_no_assignees():
    row = instance_to_dict(
        _tarea_fixture(), empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == ""


def test_instance_to_dict_responsable_single_assignee():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"email": "auditor1@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "auditor1@apolo.com.py"


def test_instance_to_dict_responsable_joins_multiple_emails():
    tarea = _tarea_fixture()
    tarea["assignees"] = [{"email": "auditor1@apolo.com.py"}, {"email": "auditor2@apolo.com.py"}]
    row = instance_to_dict(
        tarea, empresa="APOLO IMPORT SA", sucursal="CDE",
        container_name="Tarea 12: Arqueo de caja", excel_lookup=_excel_lookup_fixture(),
    )
    assert row["responsable"] == "auditor1@apolo.com.py, auditor2@apolo.com.py"
```

**Step 1b:** Agregar esta línea al final de la función `test_instance_to_dict_extracts_all_fields` (línea 105, justo después del `assert row["criterios"] == [...]`):

```python
    assert row["responsable"] == ""
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v -k responsable`
Expected: FAIL — `KeyError: 'responsable'`

- [ ] **Step 3: Implementar el campo en `instance_to_dict`**

En `generar_snapshot_panel.py`, dentro del dict que retorna `instance_to_dict` (línea 79-94), agregar la clave `"responsable"` después de `"resultado"`:

```python
    return {
        "empresa": empresa,
        "sucursal": sucursal,
        "sector_lista": container_name,
        "cod": int(cod),
        "nombre": nombre,
        "area": excel_def.get("area", ""),
        "frecuencia": excel_def.get("frecuencia", ""),
        "periodo": periodo,
        "start_date": _epoch_ms_to_iso(task.get("start_date")),
        "due_date": _epoch_ms_to_iso(task.get("due_date")),
        "status_type": task.get("status", {}).get("type", ""),
        "date_closed": _epoch_ms_to_iso(task.get("date_closed")),
        "resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "responsable": ", ".join(a["email"] for a in task.get("assignees", []) if a.get("email")),
        "criterios": checklist_criterios(task),
    }
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `python -m pytest tests/test_generar_snapshot_panel.py -v`
Expected: PASS (todos, incluidos los 4 nuevos/modificados)

- [ ] **Step 5: Commit**

```bash
git add generar_snapshot_panel.py tests/test_generar_snapshot_panel.py
git commit -m "feat: agregar campo responsable al snapshot del Panel de Control"
```

---

### Task 2: `metrics.js` — funciones de atraso y tendencia mensual

**Files:**
- Modify: `panel/js/metrics.js` (agregar al final del archivo)
- Test: `panel/js/metrics.test.js`

**Interfaces:**
- Consumes: nada nuevo — usa `calcularCumplimiento` ya definida en el mismo archivo (línea 11-19).
- Produces:
  - `diasAtraso(instance, now = new Date())` → `number | null`
  - `atrasoAgregado(instances, now = new Date())` → `{ cantidad: number, promedioDias: number | null }`
  - `agruparYCalcularAtraso(instances, campo, now = new Date())` → `Array<{ [campo]: any, cantidad: number, promedioDias: number | null }>`
  - `tendenciaMensual(instances, now = new Date())` → `Array<{ mes: number, esperadas: number, cumplidas: number, porcentaje: number | null }>` (siempre 12 entradas, meses 1-12)
  - Todas consumidas por `panel/js/render.js` en las Tasks 6 y 7.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `panel/js/metrics.test.js`:

```js
test("diasAtraso: sin due_date devuelve null (caso S/necesidad)", () => {
  assert.equal(diasAtraso({ due_date: null, date_closed: null }, NOW), null);
});

test("diasAtraso: cerrada antes o en la fecha limite da 0", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-09T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), 0);
});

test("diasAtraso: cerrada despues de la fecha limite cuenta los dias de atraso", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-15T00:00:00Z" };
  assert.equal(diasAtraso(inst, NOW), 5);
});

test("diasAtraso: abierta y vencida cuenta el atraso contra 'now'", () => {
  const inst = { due_date: "2026-07-10T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), 6);
});

test("diasAtraso: abierta y no vencida da 0", () => {
  const inst = { due_date: "2026-07-20T00:00:00Z", date_closed: null };
  assert.equal(diasAtraso(inst, NOW), 0);
});

test("atrasoAgregado: promedia solo las instancias con atraso mayor a 0", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null },   // 6 dias de atraso
    { due_date: "2026-07-14T00:00:00Z", date_closed: null },   // 2 dias de atraso
    { due_date: "2026-07-20T00:00:00Z", date_closed: null },   // sin atraso, aun no vence
  ];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 2, promedioDias: 4 });
});

test("atrasoAgregado: sin instancias con atraso devuelve promedioDias null", () => {
  const instances = [{ due_date: "2026-07-20T00:00:00Z", date_closed: null }];
  assert.deepEqual(atrasoAgregado(instances, NOW), { cantidad: 0, promedioDias: null });
});

test("agruparYCalcularAtraso: agrupa el atraso por el campo dado", () => {
  const instances = [
    { sucursal: "CDE", due_date: "2026-07-10T00:00:00Z", date_closed: null },                          // 6 dias
    { sucursal: "CDE", due_date: "2026-07-20T00:00:00Z", date_closed: null },                          // sin atraso
    { sucursal: "MATRIZ", due_date: "2026-07-01T00:00:00Z", date_closed: "2026-07-11T00:00:00Z" },     // 10 dias
  ];
  const result = agruparYCalcularAtraso(instances, "sucursal", NOW);
  assert.deepEqual(result.find((r) => r.sucursal === "CDE"), { sucursal: "CDE", cantidad: 1, promedioDias: 6 });
  assert.deepEqual(result.find((r) => r.sucursal === "MATRIZ"), { sucursal: "MATRIZ", cantidad: 1, promedioDias: 10 });
});

test("tendenciaMensual: agrupa por mes de start_date, siempre devuelve 12 meses", () => {
  const instances = [
    { status_type: "closed", date_closed: "2026-01-10T00:00:00Z", due_date: "2026-01-10T23:59:00Z", start_date: "2026-01-05T00:00:00Z" },
    { status_type: "open", date_closed: null, due_date: "2026-02-01T00:00:00Z", start_date: "2026-02-01T00:00:00Z" },
  ];
  const result = tendenciaMensual(instances, NOW);
  assert.equal(result.length, 12);
  assert.deepEqual(result[0], { mes: 1, esperadas: 1, cumplidas: 1, porcentaje: 100 });
  assert.deepEqual(result[1], { mes: 2, esperadas: 1, cumplidas: 0, porcentaje: 0 });
  assert.deepEqual(result[2], { mes: 3, esperadas: 0, cumplidas: 0, porcentaje: null });
});
```

Y agregar `diasAtraso, atrasoAgregado, agruparYCalcularAtraso, tendenciaMensual` al import de la línea 3 de `panel/js/metrics.test.js`:

```js
import { isResuelta, isCumplida, calcularCumplimiento, agruparYCalcular, clasificar, frecuenciasParaVentana, filtrarInstanciasParaVentana, estadoBajaFrecuencia, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias, diasAtraso, atrasoAgregado, agruparYCalcularAtraso, tendenciaMensual } from "./metrics.js";
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: FAIL — `diasAtraso is not defined` (y similares para las otras 3 funciones)

- [ ] **Step 3: Implementar las funciones**

Agregar al final de `panel/js/metrics.js` (después de la línea 118, cierre de `rankingAnomalias`):

```js
export function diasAtraso(instance, now = new Date()) {
  if (!instance.due_date) return null;
  const due = new Date(instance.due_date);
  const referencia = instance.date_closed ? new Date(instance.date_closed) : now;
  const dias = Math.floor((referencia.getTime() - due.getTime()) / 86400000);
  return Math.max(0, dias);
}

export function atrasoAgregado(instances, now = new Date()) {
  const atrasos = instances.map((i) => diasAtraso(i, now)).filter((d) => d !== null && d > 0);
  return {
    cantidad: atrasos.length,
    promedioDias: atrasos.length === 0 ? null : Math.round(atrasos.reduce((a, b) => a + b, 0) / atrasos.length),
  };
}

export function agruparYCalcularAtraso(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries()).map(([key, group]) => ({
    [campo]: key,
    ...atrasoAgregado(group, now),
  }));
}

export function tendenciaMensual(instances, now = new Date()) {
  const meses = Array.from({ length: 12 }, (_, i) => i + 1);
  return meses.map((mes) => {
    const delMes = instances.filter((inst) => inst.start_date && new Date(inst.start_date).getUTCMonth() + 1 === mes);
    return { mes, ...calcularCumplimiento(delMes, now) };
  });
}
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `cd panel && node --test js/metrics.test.js`
Expected: PASS (todos)

- [ ] **Step 5: Commit**

```bash
git add panel/js/metrics.js panel/js/metrics.test.js
git commit -m "feat: agregar calculo de atraso y tendencia mensual a metrics.js"
```

---

### Task 3: `charts.js` — `filtroTab` en la barra horizontal + barra vertical

**Files:**
- Modify: `panel/js/charts.js:33-49` (función `barraHorizontalHTML`)
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: `escapeHtml`, `anchoBarraPct` (ya definidas en el mismo archivo, líneas 4-16).
- Produces:
  - `barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, filtroTab, activa })` — mismo contrato que antes, `filtroTab` es un parámetro nuevo **opcional**: cuando se pasa, agrega el atributo `data-filtro-tab="<valor>"` (ya leído genéricamente por `panel/js/app.js:129,133`); cuando se omite, comportamiento idéntico al actual.
  - `barraVerticalHTML({ id, label, porcentaje, color })` → string HTML de una columna con barra vertical, usada por `panel/js/render.js` (Task 7) para la tendencia mensual.

- [ ] **Step 1: Escribir los tests que fallan**

Agregar al final de `panel/js/charts.test.js`:

```js
test("barraHorizontalHTML: con filtroTab agrega data-filtro-tab", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "CDE", porcentaje: 70, color: "medio",
    filtroCampo: "sucursal", filtroValor: "CDE", filtroTab: "desglose",
  });
  assert.match(html, /data-filtro-tab="desglose"/);
});

test("barraHorizontalHTML: sin filtroTab no agrega el atributo", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "CDE", porcentaje: 70, color: "medio", filtroCampo: "sucursal", filtroValor: "CDE",
  });
  assert.doesNotMatch(html, /data-filtro-tab/);
});

test("barraVerticalHTML: alto proporcional al porcentaje y clase de color", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio" });
  assert.match(html, /height: 61%/);
  assert.match(html, /barra-medio/);
  assert.match(html, />Ene</);
  assert.match(html, />61%</);
});

test("barraVerticalHTML: sin datos muestra guion", () => {
  const html = barraVerticalHTML({ id: "mes-3", label: "Mar", porcentaje: null, color: "sin_datos" });
  assert.match(html, /height: 0%/);
  assert.match(html, />—</);
});

test("barraVerticalHTML: escapa HTML en el label", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "<b>Ene</b>", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /<b>Ene<\/b>/);
  assert.match(html, /&lt;b&gt;/);
});
```

Y agregar `barraVerticalHTML` al import de la línea 3-5 de `panel/js/charts.test.js`:

```js
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, DONUT_CIRCUNFERENCIA,
} from "./charts.js";
```

- [ ] **Step 2: Correr los tests para confirmar que fallan**

Run: `cd panel && node --test js/charts.test.js`
Expected: FAIL — `barraVerticalHTML is not defined`, y el test de `data-filtro-tab` falla por no encontrar el atributo.

- [ ] **Step 3: Implementar los cambios**

Reemplazar la función `barraHorizontalHTML` completa (`panel/js/charts.js:33-49`) por:

```js
export function barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, filtroTab, activa = false }) {
  const ancho = anchoBarraPct(porcentaje);
  const texto = valorTexto ?? (porcentaje === null ? "Sin datos aún" : `${porcentaje}%`);
  const clickable = filtroCampo != null;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const escapedTexto = escapeHtml(texto);
  const escapedFiltroValor = escapeHtml(filtroValor);
  const atributoTab = filtroTab ? ` data-filtro-tab="${escapeHtml(filtroTab)}"` : "";
  const attrsClickable = clickable
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapedFiltroValor}"${atributoTab}`
    : "";
  return `<div class="barra-fila${activa ? " barra-activa" : ""}${clickable ? " barra-clickeable" : ""}" id="${escapedId}"${attrsClickable} aria-label="${escapedLabel}: ${escapedTexto}">
    <span class="barra-label">${escapedLabel}</span>
    <div class="barra-track"><div class="barra-relleno barra-${color}" style="width: ${ancho}%"></div></div>
    <span class="barra-valor">${escapedTexto}</span>
  </div>`;
}

export function barraVerticalHTML({ id, label, porcentaje, color }) {
  const alto = anchoBarraPct(porcentaje);
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  return `<div class="barra-vertical-col" id="${escapedId}" aria-label="${escapedLabel}: ${texto}">
    <div class="barra-vertical-track"><div class="barra-vertical-relleno barra-${color}" style="height: ${alto}%"></div></div>
    <span class="barra-vertical-valor">${texto}</span>
    <span class="barra-vertical-label">${escapedLabel}</span>
  </div>`;
}
```

- [ ] **Step 4: Correr los tests para confirmar que pasan**

Run: `cd panel && node --test js/charts.test.js`
Expected: PASS (todos, incluidos los existentes — confirma que no se rompió nada)

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: agregar filtroTab a barraHorizontalHTML y nueva barraVerticalHTML"
```

---

### Task 4: Fix del bug de login + título "PANEL DE CONTROL - CONTROL INTERNO"

**Files:**
- Modify: `panel/styles.css:85` (regla `#login-screen`), `panel/styles.css:86-88` (`.login-card`/`.login-subtitulo`)
- Modify: `panel/index.html:6` (`<title>`), `panel/index.html:10-20` (bloque `#login-screen`)

**Interfaces:** ninguna — cambios de markup/CSS puros, sin funciones JS involucradas.

- [ ] **Step 1: Fix del bug — agregar la regla que faltaba**

En `panel/styles.css`, inmediatamente después de la línea 85 (`#login-screen { display: flex; align-items: center; justify-content: center; height: 100vh; padding: var(--espaciado); }`), agregar:

```css
#login-screen[hidden] { display: none; }
```

- [ ] **Step 2: Simplificar el título del login a una sola línea**

En `panel/styles.css`, reemplazar las líneas 86-88:

```css
.login-card { width: 100%; max-width: 320px; }
.login-card h1 { margin: 0 0 4px; font-size: 1.4rem; }
.login-subtitulo { margin: 0 0 16px; color: var(--color-texto-secundario); }
```

por:

```css
.login-card { width: 100%; max-width: 320px; }
.login-card h1 { margin: 0 0 16px; font-size: 1.3rem; letter-spacing: 0.02em; }
```

- [ ] **Step 3: Actualizar el HTML del login y el `<title>`**

En `panel/index.html`, reemplazar la línea 6:

```html
  <title>Panel de Control — Control Interno</title>
```

por:

```html
  <title>PANEL DE CONTROL - CONTROL INTERNO</title>
```

Y reemplazar las líneas 10-20 (bloque `#login-screen`):

```html
  <div id="login-screen">
    <div class="card login-card">
      <form id="login-form">
        <h1>Panel de Control</h1>
        <p class="login-subtitulo">Control Interno</p>
        <input type="password" id="login-password" placeholder="Contraseña" required autocomplete="current-password" />
        <button type="submit" id="login-submit">Entrar</button>
        <p id="login-error" class="error" hidden></p>
      </form>
    </div>
  </div>
```

por:

```html
  <div id="login-screen">
    <div class="card login-card">
      <form id="login-form">
        <h1>PANEL DE CONTROL - CONTROL INTERNO</h1>
        <input type="password" id="login-password" placeholder="Contraseña" required autocomplete="current-password" />
        <button type="submit" id="login-submit">Entrar</button>
        <p id="login-error" class="error" hidden></p>
      </form>
    </div>
  </div>
```

- [ ] **Step 4: Verificación manual**

Abrir `panel/index.html` directamente en el navegador (doble click o `file://`). Confirmar: la pestaña del navegador dice "PANEL DE CONTROL - CONTROL INTERNO"; la tarjeta de login muestra un único título, sin subtítulo separado. (El fix de `#login-screen[hidden]` se verifica end-to-end con sesión real en la Task 9, junto con el encabezado nuevo del dashboard que se agrega en la Task 5.)

- [ ] **Step 5: Commit**

```bash
git add panel/index.html panel/styles.css
git commit -m "fix: el login no se ocultaba tras iniciar sesion (mismo bug que el skeleton); titulo PANEL DE CONTROL - CONTROL INTERNO"
```

---

### Task 5: HTML/CSS — encabezado fijo del dashboard y estilos nuevos

**Files:**
- Modify: `panel/index.html:22-32` (apertura de `#dashboard` y `#global-bar`)
- Modify: `panel/styles.css` (`#global-bar`, `#tabs`, `.toggle`, `.chips`, `.grafico-barras`, `.rankings` y los `@media` existentes)

**Interfaces:** define las clases CSS `chip-informativo`, `barra-vertical-col`, `barra-vertical-track`, `barra-vertical-relleno`, `barra-vertical-valor`, `barra-vertical-label` que consumen las Tasks 6 y 7 en `render.js`, y el elemento `#app-header` (sin JS asociado, puramente visual).

- [ ] **Step 1: Agregar el encabezado fijo al HTML**

En `panel/index.html`, reemplazar la línea 22 (apertura de `#dashboard`):

```html
  <div id="dashboard" hidden>
    <header id="global-bar">
```

por:

```html
  <div id="dashboard" hidden>
    <header id="app-header"><h1>PANEL DE CONTROL - CONTROL INTERNO</h1></header>
    <header id="global-bar">
```

- [ ] **Step 2: Estilos del encabezado y ajuste de los offsets sticky**

En `panel/styles.css`, reemplazar la línea 95-99 (regla `#global-bar`):

```css
#global-bar {
  position: sticky; top: 0; z-index: 10;
  display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  padding: 12px 16px; background: var(--color-bg-card); border-bottom: 1px solid var(--color-borde);
}
```

por:

```css
#app-header {
  position: sticky; top: 0; z-index: 12;
  padding: 10px 16px; background: var(--color-acento); color: var(--color-acento-texto);
}
#app-header h1 { margin: 0; font-size: 1rem; font-weight: 700; letter-spacing: 0.02em; }

#global-bar {
  position: sticky; top: 40px; z-index: 10;
  display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  padding: 12px 16px; background: var(--color-bg-card); border-bottom: 1px solid var(--color-borde);
}
```

Y reemplazar la línea 111-115 (regla `#tabs`):

```css
#tabs {
  position: sticky; top: 49px; z-index: 9;
  display: flex; gap: 4px; padding: 0 16px; background: var(--color-bg);
  border-bottom: 1px solid var(--color-borde);
}
```

por:

```css
#tabs {
  position: sticky; top: 89px; z-index: 9;
  display: flex; gap: 4px; padding: 0 16px; background: var(--color-bg);
  border-bottom: 1px solid var(--color-borde);
}
```

(89px = 40px de `#app-header` + 49px de `#global-bar`. Estos valores son un punto de partida — se verifican y ajustan en la Task 9 si al probar en el navegador el header, la barra y las pestañas no calzan exactamente unas debajo de otras al hacer scroll.)

- [ ] **Step 3: Permitir que el toggle de 4 opciones haga wrap en pantallas chicas**

En `panel/styles.css`, reemplazar la línea 102:

```css
.toggle { display: inline-flex; border: 1px solid var(--color-borde); border-radius: 6px; overflow: hidden; }
```

por:

```css
.toggle { display: inline-flex; flex-wrap: wrap; border: 1px solid var(--color-borde); border-radius: 6px; overflow: hidden; }
```

- [ ] **Step 4: Chip informativo (no clickeable) para el atraso en Resumen**

En `panel/styles.css`, inmediatamente después de la línea 143 (`.chip:hover { background: var(--color-bg); }`), agregar:

```css
.chip-informativo { cursor: default; }
.chip-informativo:hover { background: var(--color-bg-card); }
```

- [ ] **Step 5: Estilos de la barra vertical (tendencia mensual)**

En `panel/styles.css`, inmediatamente después de la línea 165 (`.barra-valor { font-size: 0.85rem; font-weight: 600; }`), agregar:

```css
.tendencia-mensual { display: flex; align-items: flex-end; gap: 8px; margin: 16px 0; }
.barra-vertical-col { display: flex; flex-direction: column; align-items: center; gap: 4px; flex: 1; }
.barra-vertical-track {
  width: 100%; max-width: 32px; height: 120px; background: var(--color-borde);
  border-radius: 4px 4px 0 0; display: flex; flex-direction: column; justify-content: flex-end; overflow: hidden;
}
.barra-vertical-relleno { width: 100%; border-radius: 4px 4px 0 0; transition: height 0.4s ease; }
.barra-vertical-valor { font-size: 0.75rem; font-weight: 600; }
.barra-vertical-label { font-size: 0.75rem; color: var(--color-texto-secundario); }
```

- [ ] **Step 6: Grid de 4 rankings en Anomalías**

En `panel/styles.css`, reemplazar las líneas 185-189:

```css
.rankings { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 24px; }

@media (max-width: 900px) {
  .rankings { grid-template-columns: 1fr; }
}
```

por:

```css
.rankings { display: grid; grid-template-columns: repeat(4, 1fr); gap: 16px; margin-bottom: 24px; }

@media (max-width: 1100px) {
  .rankings { grid-template-columns: repeat(2, 1fr); }
}
```

Y en el bloque `@media (max-width: 640px)` existente (líneas 191-196), agregar `.rankings` y `.tendencia-mensual` a la lista de ajustes — reemplazar:

```css
@media (max-width: 640px) {
  #global-bar { flex-direction: column; align-items: stretch; }
  #global-bar select, #global-bar .toggle, #global-bar input { width: 100%; }
  .barra-fila { grid-template-columns: 90px 1fr 50px; }
  .barra-label { font-size: 0.8rem; }
}
```

por:

```css
@media (max-width: 640px) {
  #global-bar { flex-direction: column; align-items: stretch; }
  #global-bar select, #global-bar .toggle, #global-bar input { width: 100%; }
  .barra-fila { grid-template-columns: 90px 1fr 50px; }
  .barra-label { font-size: 0.8rem; }
  .rankings { grid-template-columns: 1fr; }
  .tendencia-mensual { gap: 4px; }
  .barra-vertical-track { max-width: 20px; }
}
```

- [ ] **Step 7: Verificación manual**

Abrir `panel/index.html` en el navegador (todavía sin sesión real, pero se puede quitar manualmente el atributo `hidden` de `#dashboard` desde las devtools para una revisión visual rápida): confirmar que el encabezado azul con el título queda arriba de la barra de filtros, que el toggle de agrupar (cuando se agreguen los 4 botones en la Task 7) no se corta, y que no hay errores de CSS en la consola. La verificación completa con sesión real y scroll se hace en la Task 9.

- [ ] **Step 8: Commit**

```bash
git add panel/index.html panel/styles.css
git commit -m "feat: encabezado fijo del dashboard y estilos para chip de atraso, barra vertical y grid de 4 rankings"
```

---

### Task 6: `render.js` — Resumen: comparativo por sucursal + chip de atraso

**Files:**
- Modify: `panel/js/render.js:1-50` (imports y función `renderResumen`)

**Interfaces:**
- Consumes: `agruparYCalcular`, `clasificar` (ya importadas); `atrasoAgregado` (nueva, Task 2); `barraHorizontalHTML` (ya importada, ahora acepta `filtroTab`, Task 3).
- Produces: sin cambios de firma — `renderResumen(container, instances, opts)` sigue igual, solo cambia el HTML que genera.

- [ ] **Step 1: Actualizar el import de `metrics.js`**

En `panel/js/render.js`, reemplazar la línea 1-4:

```js
import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
} from "./metrics.js";
```

por:

```js
import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
  atrasoAgregado, agruparYCalcularAtraso, tendenciaMensual,
} from "./metrics.js";
```

(`agruparYCalcularAtraso` y `tendenciaMensual` se usan en la Task 7 — se importan ya en este paso para no volver a tocar esta línea.)

- [ ] **Step 2: Reemplazar `renderResumen`**

Reemplazar la función completa `renderResumen` (`panel/js/render.js:7-50`) por:

```js
export function renderResumen(container, instances, { ventana, anio, mes }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const general = calcularCumplimiento(filtradas);
  const porCodigo = agruparYCalcular(filtradas, "cod");
  const clasificaciones = { alto: 0, medio: 0, bajo: 0 };
  for (const c of porCodigo) {
    const clase = clasificar(c.porcentaje);
    if (clase !== "sin_datos") clasificaciones[clase]++;
  }
  const bajaFrecuencia = tareasBajaFrecuencia(instances, ventana);
  const clasificacionGeneral = clasificar(general.porcentaje);
  const porSucursal = agruparYCalcular(filtradas, "sucursal")
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
  const atraso = atrasoAgregado(filtradas);

  const columnas = [
    { estado: "vencida", titulo: "Vencidas" },
    { estado: "en_plazo", titulo: "En plazo" },
    { estado: "cumplida", titulo: "Cumplidas" },
  ];

  container.innerHTML = `
    <div class="card kpi-hero">
      ${donutSVG({ porcentaje: general.porcentaje, clasificacion: clasificacionGeneral })}
      <p class="kpi-detalle">${general.porcentaje === null ? "Sin datos aún" : `${general.cumplidas} de ${general.esperadas} instancias cumplidas`}</p>
    </div>
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose">Alto: ${clasificaciones.alto}</button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose">Medio: ${clasificaciones.medio}</button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose">Bajo: ${clasificaciones.bajo}</button>
      <span class="chip chip-informativo">${atraso.cantidad} con atraso${atraso.promedioDias !== null ? ` · ${atraso.promedioDias} d prom.` : ""}</span>
    </div>
    <h2>Cumplimiento por Sucursal</h2>
    <div class="grafico-barras">
      ${porSucursal.length === 0 ? `<p class="estado-vacio">No hay datos para esta selección.</p>` :
        porSucursal.map((s) => barraHorizontalHTML({
          id: `resumen-sucursal-${s.sucursal}`,
          label: s.sucursal,
          porcentaje: s.porcentaje,
          color: clasificar(s.porcentaje),
          filtroCampo: "sucursal",
          filtroValor: s.sucursal,
          filtroTab: "desglose",
        })).join("")}
    </div>
    <h2>Tareas de baja frecuencia</h2>
    ${bajaFrecuencia.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="kanban">
        ${columnas.map((col) => `
          <div class="kanban-columna">
            <h3 class="badge-${col.estado}">${col.titulo}</h3>
            ${bajaFrecuencia.filter((t) => t.estado === col.estado).map((t) => `
              <div class="card kanban-tarjeta">
                <p class="kanban-cod">Tarea ${t.cod}</p>
                <p class="kanban-nombre">${escapeHtml(t.nombre)}</p>
                <p class="kanban-fecha">${t.due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(t.due_date)) : "—"}</p>
              </div>`).join("") || `<p class="estado-vacio">—</p>`}
          </div>`).join("")}
      </div>`}
  `;
}
```

- [ ] **Step 3: Correr los tests existentes para confirmar que nada se rompió**

Run: `cd panel && npm test`
Expected: PASS (todos — `render.js` no tiene tests propios, pero esto confirma que `metrics.js`/`charts.js` siguen intactos)

- [ ] **Step 4: Verificación manual**

Con `vercel dev` corriendo dentro de `panel/` (ver Task 9 si todavía no está configurado el entorno local), iniciar sesión y confirmar en Resumen: el chip de atraso muestra un conteo razonable; aparece "Cumplimiento por Sucursal" con una barra por sucursal, ordenadas de mayor a menor %; **click en una barra de sucursal** cambia a la pestaña Desglose (el filtro visual todavía no se aplica del todo — eso se termina de conectar en la Task 7).

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: comparativo por sucursal y chip de atraso en la pestaña Resumen"
```

---

### Task 7: `render.js` — Desglose: toggle de 4 opciones, columna de atraso y tendencia mensual

**Files:**
- Modify: `panel/js/render.js` (función `renderDesglose`)

**Interfaces:**
- Consumes: `agruparYCalcularAtraso`, `tendenciaMensual` (Task 2, ya importadas en el Step 1 de la Task 6); `barraVerticalHTML` (Task 3).
- Produces: sin cambios de firma — `renderDesglose(container, instances, opts)` sigue igual. `opts.agruparPor` ahora acepta también `"sucursal"` y `"responsable"` (ya soportado de forma genérica por `app.js`, que solo lee `data-agrupar-por` del botón clickeado sin validarlo contra una lista fija).

- [ ] **Step 1: Actualizar el import de `charts.js`**

En `panel/js/render.js`, reemplazar la línea 5:

```js
import { donutSVG, barraHorizontalHTML, rankingBarrasHTML, escapeHtml } from "./charts.js";
```

por:

```js
import { donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, escapeHtml } from "./charts.js";
```

- [ ] **Step 2: Reemplazar `renderDesglose`**

Reemplazar la función completa `renderDesglose` por:

```js
const NOMBRES_MES = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];

export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor, filtro, orden, busqueda }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });

  const instanciasParaGrafico = agruparPor === "responsable"
    ? filtradas.map((i) => ({ ...i, responsable: i.responsable || "Sin responsable" }))
    : filtradas;
  const grupos = agruparYCalcular(instanciasParaGrafico, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";
  const frecuenciaDe = (cod) => filtradas.find((i) => i.cod === cod)?.frecuencia ?? "";

  const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
  const instanciasParaTabla = (filtro && filtro.tab === "desglose" && !filtroEsClasificacion)
    ? filtradas.filter((i) => {
        const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
        return String(valor) === String(filtro.valor);
      })
    : filtradas;

  let porCodigo = agruparYCalcular(instanciasParaTabla, "cod")
    .map((c) => ({ ...c, nombre: nombreDe(c.cod), area: areaDe(c.cod), frecuencia: frecuenciaDe(c.cod) }));

  if (filtroEsClasificacion) {
    porCodigo = porCodigo.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }

  const atrasoPorCod = new Map(agruparYCalcularAtraso(instanciasParaTabla, "cod").map((a) => [a.cod, a]));
  porCodigo = porCodigo.map((c) => ({ ...c, atrasoPromedioDias: atrasoPorCod.get(c.cod)?.promedioDias ?? null }));

  if (busqueda) {
    const q = busqueda.toLowerCase();
    porCodigo = porCodigo.filter((c) => String(c.cod).includes(q) || c.nombre.toLowerCase().includes(q));
  }
  if (orden) {
    const { campo, dir } = orden;
    porCodigo = [...porCodigo].sort((a, b) => {
      const va = a[campo] ?? -1, vb = b[campo] ?? -1;
      const cmp = va > vb ? 1 : va < vb ? -1 : 0;
      return dir === "asc" ? cmp : -cmp;
    });
  }

  const tendencia = ventana === "anio" ? tendenciaMensual(filtradas) : null;

  container.innerHTML = `
    <div class="toggle" id="toggle-agrupar" role="group" aria-label="Agrupar por">
      <button type="button" class="toggle-btn${agruparPor === "area" ? " toggle-activo" : ""}" data-agrupar-por="area">Área de Control</button>
      <button type="button" class="toggle-btn${agruparPor === "frecuencia" ? " toggle-activo" : ""}" data-agrupar-por="frecuencia">Frecuencia</button>
      <button type="button" class="toggle-btn${agruparPor === "sucursal" ? " toggle-activo" : ""}" data-agrupar-por="sucursal">Sucursal</button>
      <button type="button" class="toggle-btn${agruparPor === "responsable" ? " toggle-activo" : ""}" data-agrupar-por="responsable">Responsable</button>
    </div>
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtro.valor)} <button data-limpiar-filtro>✕</button></div>` : ""}
    <div class="grafico-barras">
      ${grupos.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` :
        grupos.map((g) => barraHorizontalHTML({
          id: `grupo-${g[agruparPor]}`,
          label: g[agruparPor],
          porcentaje: g.porcentaje,
          color: clasificar(g.porcentaje),
          filtroCampo: agruparPor,
          filtroValor: g[agruparPor],
          activa: filtro && filtro.tab === "desglose" && filtro.campo === agruparPor && String(filtro.valor) === String(g[agruparPor]),
        })).join("")}
    </div>
    ${tendencia ? `
      <h3>Evolución mensual</h3>
      <div class="tendencia-mensual">
        ${tendencia.map((t, idx) => barraVerticalHTML({
          id: `mes-${t.mes}`, label: NOMBRES_MES[idx], porcentaje: t.porcentaje, color: clasificar(t.porcentaje),
        })).join("")}
      </div>` : ""}
    <h3>Por Código de Tarea</h3>
    <input type="search" id="desglose-buscador" placeholder="Buscar por código o nombre" value="${escapeHtml(busqueda ?? "")}" />
    ${porCodigo.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("area", "Área", orden)}
        ${encabezadoOrdenable("frecuencia", "Frecuencia", orden)}
        ${encabezadoOrdenable("esperadas", "Esperadas", orden)}
        ${encabezadoOrdenable("cumplidas", "Cumplidas", orden)}
        ${encabezadoOrdenable("porcentaje", "%", orden)}
        ${encabezadoOrdenable("atrasoPromedioDias", "Días de atraso", orden)}
      </tr></thead><tbody>
        ${porCodigo.map((c) => `
          <tr class="fila-${clasificar(c.porcentaje)}">
            <td>${c.cod}</td><td>${escapeHtml(c.nombre)}</td><td>${escapeHtml(c.area)}</td><td>${escapeHtml(c.frecuencia)}</td>
            <td>${c.esperadas}</td><td>${c.cumplidas}</td>
            <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
            <td>${c.atrasoPromedioDias === null ? "—" : c.atrasoPromedioDias + " d"}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

- [ ] **Step 3: Correr los tests existentes para confirmar que nada se rompió**

Run: `cd panel && npm test`
Expected: PASS (todos)

- [ ] **Step 4: Verificación manual**

Con `vercel dev` corriendo: en Desglose, confirmar que el toggle "Agrupar por" ahora tiene 4 botones y que "Sucursal"/"Responsable" muestran barras correctas (incluida una barra "Sin responsable" si hay instancias sin asignar); la tabla "Por Código de Tarea" tiene la columna "Días de atraso" y es ordenable; **volver a Resumen y click en una barra de sucursal** ahora sí filtra correctamente la tabla de Desglose a esa sucursal (con el chip "Filtrado: X" visible); cambiar la ventana global a "Año completo" muestra el gráfico "Evolución mensual" con 12 barras arriba de la tabla, que desaparece al volver a "Mes actual".

- [ ] **Step 5: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: agrupar por Sucursal/Responsable, columna de atraso y tendencia mensual en Desglose"
```

---

### Task 8: `render.js` — Anomalías: ranking por Sucursal + columna Responsable

**Files:**
- Modify: `panel/js/render.js` (función `renderAnomalias`)

**Interfaces:** sin cambios de firma — `renderAnomalias(container, instances, opts)` sigue igual.

- [ ] **Step 1: Reemplazar `renderAnomalias`**

Reemplazar la función completa `renderAnomalias` por:

```js
export function renderAnomalias(container, instances, { ventana, anio, mes, filtro, orden, busqueda }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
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
    <h3>Detalle</h3>
    <input type="search" id="anomalias-buscador" placeholder="Buscar por código, nombre o criterio" value="${escapeHtml(busqueda ?? "")}" />
    ${anomalias.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("empresa", "Empresa", orden)}
        ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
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
            <td>${escapeHtml(a.empresa)}</td><td>${escapeHtml(a.sucursal)}</td><td>${a.cod}</td><td>${escapeHtml(a.nombre)}</td>
            <td>${escapeHtml(a.responsable ?? "")}</td>
            <td>${escapeHtml(a.periodo)}</td><td>${escapeHtml(a.criterio)}</td><td>${a.evidencia ?? ""}</td><td>${escapeHtml(a.comentario ?? "")}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

- [ ] **Step 2: Correr los tests existentes para confirmar que nada se rompió**

Run: `cd panel && npm test`
Expected: PASS (todos)

- [ ] **Step 3: Verificación manual**

Con `vercel dev` corriendo: en Anomalías, confirmar que ahora hay 4 rankings (Área, Código, Criterio, Sucursal) en un grid de 4/2/1 columnas según el ancho de la ventana; click en una barra del ranking "Por Sucursal" filtra la tabla de detalle; la tabla de detalle muestra la columna "Responsable" entre "Nombre" y "Período", ordenable como las demás.

- [ ] **Step 4: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: ranking por Sucursal y columna Responsable en Anomalias"
```

---

### Task 9: QA manual final end-to-end

**Files:** ninguno (task de verificación; solo se tocan archivos si surge un fix puntual durante la revisión).

**Interfaces:** ninguna — task terminal del plan.

- [ ] **Step 1: Levantar el entorno local**

```bash
cd panel
vercel dev
```

(Requiere Vercel CLI instalado y un `.env` local con `PANEL_PASSWORD`, `PANEL_SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` apuntando a los mismos valores que ya están configurados en Vercel/GitHub — ver sección "Panel de Control" de `CLAUDE.md`.)

- [ ] **Step 2: Recorrer el checklist manual del spec**

Con el sitio abierto en el navegador (`http://localhost:3000` o el puerto que indique `vercel dev`), iniciar sesión y confirmar cada uno de estos puntos (sección "Testing" de `docs/superpowers/specs/2026-07-18-panel-control-datos-comparativos-design.md`):

- [ ] Tras iniciar sesión, la pestaña Resumen aparece de inmediato, sin necesidad de hacer scroll para verla (el fix de la Task 4).
- [ ] El encabezado "PANEL DE CONTROL - CONTROL INTERNO" queda visible arriba de la barra de filtros en las 3 pestañas, y la pestaña del navegador muestra el mismo texto.
- [ ] Al hacer scroll dentro de cualquier pestaña, el encabezado, la barra de filtros y las pestañas quedan pegadas arriba sin superponerse ni dejar huecos (si no calzan, ajustar los valores `top` de `#global-bar`/`#tabs` en `panel/styles.css`, agregados en la Task 5).
- [ ] Resumen: el chip de atraso muestra un número razonable; el comparativo "Cumplimiento por Sucursal" se ve correctamente en modo claro y oscuro; click en una barra de sucursal salta a Desglose ya filtrado por esa sucursal.
- [ ] Desglose: el toggle "Agrupar por" tiene 4 opciones (Área/Frecuencia/Sucursal/Responsable) y ninguna se corta en mobile; agrupar por Responsable muestra "Sin responsable" para instancias sin asignar, sin romper nada; la columna "Días de atraso" tiene valores coherentes con las fechas de las tareas; con la ventana global en "Año completo" aparece el gráfico de evolución mensual con 12 barras, y desaparece en "Mes actual".
- [ ] Anomalías: el 4º ranking "Por Sucursal" funciona igual que los otros 3 (click filtra la tabla); la columna "Responsable" muestra el email esperado para las instancias que ya tienen assignee capturado por el snapshot.
- [ ] Navegación completa por teclado (Tab, Shift+Tab, Enter, Espacio) en los componentes nuevos: barras de sucursal en Resumen, botones del toggle de 4 opciones, barras verticales de la tendencia, ranking por sucursal.
- [ ] Reducir el ancho de la ventana (o modo mobile de devtools): ninguna tabla desborda la página, el toggle de 4 opciones y el grid de 4 rankings colapsan de forma legible.

- [ ] **Step 3: Correr toda la suite automatizada una última vez**

```bash
python -m pytest tests/ -v
cd panel && npm test
```

Expected: PASS en ambas suites.

- [ ] **Step 4: Commit final (si hubo ajustes durante la QA manual)**

```bash
git add -A
git commit -m "fix: ajustes de QA manual del panel (offsets sticky, etc.)"
```

(Omitir este paso si la QA no requirió ningún cambio de código.)

---

## Self-Review

**Cobertura del spec:**
1. Fix del bug de login + título → Task 4.
2. Encabezado fijo en el dashboard → Task 5, Step 1.
3. Campo `responsable` en el snapshot → Task 1.
4. Mini-comparativo por sucursal + chip de atraso en Resumen → Task 6.
5. Toggle de 4 opciones + columna de atraso + tendencia mensual en Desglose → Task 7 (funciones de soporte en Tasks 2 y 3).
6. Ranking por Sucursal + columna Responsable en Anomalías → Task 8.
7. Pulido estético (jerarquía tipográfica, paleta, transiciones, espaciado) → cubierto de forma incremental en cada task que toca CSS (Tasks 4, 5) reusando los tokens y transiciones ya existentes (`transition: width`/`height`, paleta alto/medio/bajo); no se abre una task separada porque el spec no pide cambios de paleta de fondo — solo extender lo ya validado en el rediseño anterior a los componentes nuevos.
8. Manejo de errores/casos borde del spec (instancia sin responsable, atraso sin `date_closed`, mes sin datos, sucursal con 0 instancias) → cubiertos explícitamente en el código de las Tasks 2, 6 y 7 (`|| "Sin responsable"`, `referencia = date_closed ?? now`, 12 meses siempre presentes, grupos vacíos no se listan por comportamiento ya existente de `agruparYCalcular`).
9. Testing automatizado (metrics.test.js, charts.test.js, pytest) → Tasks 1, 2, 3. Testing manual → Task 9.

**Placeholder scan:** sin "TBD"/"TODO"/pasos sin código — cada step de código incluye el bloque completo a agregar o el bloque completo de reemplazo.

**Consistencia de tipos/firmas:** verificado que `atrasoAgregado`/`agruparYCalcularAtraso`/`tendenciaMensual` (Task 2) se importan con esos mismos nombres en `render.js` (Task 6, Step 1) y se usan con esos nombres en las Tasks 6-7; `barraVerticalHTML` (Task 3) se importa y usa con ese mismo nombre en la Task 7; `filtroTab` como nombre de parámetro coincide entre `charts.js` (Task 3) y su uso en `render.js` (Task 6).
