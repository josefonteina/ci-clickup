# Rediseño visual del Panel de Control — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rediseñar el frontend del Panel de Control (`panel/`) para que sea visualmente profesional, interactivo (gráficos SVG clickeables que filtran tablas) y dinámico (transiciones, loading states), reusando exactamente el mismo cálculo de métricas y el mismo esquema de snapshot que ya existen.

**Architecture:** Sistema de diseño basado en CSS custom properties (paleta corporativa + semántica de cumplimiento) sobre el `styles.css` existente. Un nuevo módulo `panel/js/charts.js` genera gráficos SVG (donut de KPI, barras horizontales) como funciones puras testeadas con `node:test`, igual que `metrics.js`. `render.js` se reescribe función por función para consumir `charts.js` y agregar orden/búsqueda a las tablas. `app.js` gana un puñado de manejadores de evento delegados (click/input/keydown sobre `<main>`) que cubren clics en gráficos, chips de clasificación, headers de tabla ordenables y buscadores — sin tocar el fetch ni el cálculo de estado existente.

**Tech Stack:** Vanilla JS (ES modules, sin build step, sin dependencias externas), SVG a medida (sin Chart.js), CSS custom properties, Node's built-in `node:test` + `node:assert/strict` (mismo runner que `metrics.test.js`, corrido con `npm test` desde `panel/`).

## Global Constraints

- No modificar `panel/api/*.py` ni `generar_snapshot_panel.py` — el esquema del snapshot no cambia.
- No modificar `panel/js/metrics.js` ni `panel/js/metrics.test.js` — las fórmulas de cumplimiento/clasificación ya están correctas y testeadas.
- Sin librerías externas de gráficos (Chart.js u otras) — todo gráfico es SVG a medida en `charts.js`.
- Sin fuentes externas — tipografía `system-ui` únicamente.
- Los 4 colores semánticos (verde/ámbar/rojo/gris = alto/medio/bajo/sin_datos) son exclusivos para representar cumplimiento/clasificación — nunca decorativos en otro contexto.
- Umbrales de clasificación fijos (ya en `metrics.js`, no se tocan): 0-49% bajo, 50-79% medio, 80-100% alto.
- Contraste AA en modo claro y oscuro; foco de teclado visible (`:focus-visible`) en todo elemento interactivo, incluidos los SVG con `role="button"`.
- Tablas anchas deben scrollear horizontalmente dentro de su propio contenedor (`.tabla-scroll { overflow-x: auto }`), nunca desbordar la página.
- Tests JS: `cd panel && npm test` (corre `node --test js/**/*.test.js`).
- Spec: `docs/superpowers/specs/2026-07-17-panel-control-redesign-design.md` — cada task de abajo implementa una sección de ese documento.

---

### Task 1: Sistema de diseño — tokens CSS y utilidades semánticas

**Files:**
- Modify: `panel/styles.css` (reemplaza las líneas 1-2 actuales, agrega bloque nuevo al inicio del archivo)

**Interfaces:**
- Produces: custom properties CSS (`--color-bg`, `--color-bg-card`, `--color-texto`, `--color-texto-secundario`, `--color-borde`, `--color-acento`, `--color-acento-texto`, `--color-alto`, `--color-medio`, `--color-bajo`, `--color-sin-datos`, `--sombra-card`, `--radio-card`, `--espaciado`), clase `.card`, clase `.estado-vacio`, y las clases semánticas `.badge-*` (texto), `.fila-*` (borde izquierdo de fila), `.barra-*`/`.donut-*` (fill/stroke de gráficos). Todas las tasks siguientes consumen estas variables y clases.

- [ ] **Step 1: Reemplazar el inicio de `panel/styles.css`**

Reemplazar estas dos líneas actuales:

```css
:root { color-scheme: light dark; }
body { font-family: system-ui, sans-serif; margin: 0; }
```

por:

```css
:root {
  color-scheme: light dark;

  --color-bg: #f8fafc;
  --color-bg-card: #ffffff;
  --color-texto: #0f172a;
  --color-texto-secundario: #475569;
  --color-borde: #e2e8f0;
  --color-acento: #1e3a5f;
  --color-acento-texto: #ffffff;

  --color-alto: #15803d;
  --color-medio: #a16207;
  --color-bajo: #b91c1c;
  --color-sin-datos: #94a3b8;

  --sombra-card: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.06);
  --radio-card: 8px;
  --espaciado: 8px;
}

@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #0b1220;
    --color-bg-card: #131c2e;
    --color-texto: #e2e8f0;
    --color-texto-secundario: #94a3b8;
    --color-borde: #263449;
    --color-acento: #3b6ea5;
    --color-acento-texto: #0b1220;

    --color-alto: #4ade80;
    --color-medio: #facc15;
    --color-bajo: #f87171;
    --color-sin-datos: #64748b;

    --sombra-card: none;
  }
}

* { box-sizing: border-box; }

body {
  font-family: system-ui, sans-serif;
  margin: 0;
  background: var(--color-bg);
  color: var(--color-texto);
}

button, input, select { font-family: inherit; font-size: 1rem; }

:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }

.card {
  background: var(--color-bg-card);
  border: 1px solid var(--color-borde);
  border-radius: var(--radio-card);
  box-shadow: var(--sombra-card);
  padding: calc(var(--espaciado) * 2);
}

.estado-vacio { color: var(--color-texto-secundario); font-style: italic; }

.badge-alto, .badge-cumplida { color: var(--color-alto); }
.badge-medio, .badge-en_plazo { color: var(--color-medio); }
.badge-bajo, .badge-vencida { color: var(--color-bajo); }
.badge-sin_datos { color: var(--color-sin-datos); }

.fila-alto { border-left: 3px solid var(--color-alto); }
.fila-medio { border-left: 3px solid var(--color-medio); }
.fila-bajo { border-left: 3px solid var(--color-bajo); }
.fila-sin_datos { border-left: 3px solid var(--color-sin-datos); }

.barra-alto, .donut-relleno.donut-alto { background: var(--color-alto); stroke: var(--color-alto); }
.barra-medio, .donut-relleno.donut-medio { background: var(--color-medio); stroke: var(--color-medio); }
.barra-bajo, .donut-relleno.donut-bajo { background: var(--color-bajo); stroke: var(--color-bajo); }
.barra-sin_datos, .donut-relleno.donut-sin_datos { background: var(--color-sin-datos); stroke: var(--color-sin-datos); }
.barra-accent { background: var(--color-acento); }

.donut-relleno { fill: none; stroke-width: 10; stroke-linecap: round; transition: stroke-dasharray 0.4s ease; }
.donut-fondo { fill: none; stroke: var(--color-borde); stroke-width: 10; }
```

El resto del archivo (`#login-screen`, `#global-bar`, `#tabs`, `table`, etc.) queda sin tocar por ahora — se reemplaza en las tasks 3, 4 y 5.

- [ ] **Step 2: Verificación manual**

Abrir `panel/index.html` directamente en el navegador (doble click o `file://`). El login se ve igual que antes (todavía no se tocó su HTML/CSS específico), pero el fondo de la página y el color de texto ya deberían reflejar los nuevos tokens (fondo gris azulado clarito en modo claro). Cambiar el tema del SO a oscuro y confirmar que el fondo/texto invierten sin romperse.

- [ ] **Step 3: Commit**

```bash
git add panel/styles.css
git commit -m "design: agregar tokens CSS del sistema de diseño (paleta, tipografia, superficies)"
```

---

### Task 2: `charts.js` — gráficos SVG a medida (funciones puras)

**Files:**
- Create: `panel/js/charts.js`
- Create: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: nada (módulo independiente, sin importar `metrics.js`).
- Produces: `DONUT_CIRCUNFERENCIA: number`, `anchoBarraPct(porcentaje: number|null) -> number` (0-100), `donutDasharray(porcentaje: number|null) -> string`, `donutSVG({ porcentaje, clasificacion }) -> string` (markup SVG), `barraHorizontalHTML({ id, label, porcentaje, color, valorTexto?, filtroCampo?, filtroValor?, activa? }) -> string`, `rankingBarrasHTML(ranking: Array<{count: number, [campo]: any}>, { campo, labelField?, filtroCampo, idPrefijo }) -> string`. Las tasks 4, 5 y 6 (`render.js`) importan y usan estas 5 funciones exportadas.

- [ ] **Step 1: Escribir los tests que van a fallar**

```js
// panel/js/charts.test.js
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, rankingBarrasHTML, DONUT_CIRCUNFERENCIA,
} from "./charts.js";

test("anchoBarraPct: null se trata como 0", () => {
  assert.equal(anchoBarraPct(null), 0);
});

test("anchoBarraPct: clamps a 0-100", () => {
  assert.equal(anchoBarraPct(-5), 0);
  assert.equal(anchoBarraPct(150), 100);
  assert.equal(anchoBarraPct(61), 61);
});

test("donutDasharray: 0% no rellena nada, 100% rellena toda la circunferencia", () => {
  assert.equal(donutDasharray(0), `0.00 ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
  assert.equal(donutDasharray(100), `${DONUT_CIRCUNFERENCIA.toFixed(2)} ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
});

test("donutDasharray: null se trata como 0%", () => {
  assert.equal(donutDasharray(null), `0.00 ${DONUT_CIRCUNFERENCIA.toFixed(2)}`);
});

test("donutSVG: muestra el porcentaje y la clase de clasificacion", () => {
  const svg = donutSVG({ porcentaje: 61, clasificacion: "medio" });
  assert.match(svg, />61%</);
  assert.match(svg, /donut-medio/);
});

test("donutSVG: sin datos muestra guion y aria-label explicito", () => {
  const svg = donutSVG({ porcentaje: null, clasificacion: "sin_datos" });
  assert.match(svg, />—</);
  assert.match(svg, /aria-label="Sin datos aún"/);
});

test("barraHorizontalHTML: ancho proporcional al porcentaje y clase de color", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "TESORERÍA", porcentaje: 61, color: "medio" });
  assert.match(html, /width: 61%/);
  assert.match(html, /barra-medio/);
  assert.match(html, /TESORERÍA/);
});

test("barraHorizontalHTML: sin filtroCampo no es clickeable (sin role=button)", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /role="button"/);
});

test("barraHorizontalHTML: con filtroCampo agrega atributos de filtro y accesibilidad", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "X", porcentaje: 50, color: "alto", filtroCampo: "area", filtroValor: "TESORERÍA",
  });
  assert.match(html, /role="button"/);
  assert.match(html, /tabindex="0"/);
  assert.match(html, /data-filtro-campo="area"/);
  assert.match(html, /data-filtro-valor="TESORERÍA"/);
});

test("barraHorizontalHTML: valorTexto explicito reemplaza el porcentaje mostrado", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 40, color: "accent", valorTexto: "7" });
  assert.match(html, />7</);
});

test("rankingBarrasHTML: escala cada barra relativa al maximo del ranking", () => {
  const ranking = [{ area: "TESORERÍA", count: 4 }, { area: "LOGÍSTICA", count: 2 }];
  const html = rankingBarrasHTML(ranking, { campo: "area", filtroCampo: "area", idPrefijo: "rk" });
  assert.match(html, /width: 100%/);
  assert.match(html, /width: 50%/);
});

test("rankingBarrasHTML: ranking vacio devuelve string vacio", () => {
  assert.equal(rankingBarrasHTML([], { campo: "area", filtroCampo: "area", idPrefijo: "rk" }), "");
});
```

- [ ] **Step 2: Correr los tests y confirmar que fallan**

Run: `cd panel && npm test`
Expected: FAIL — `Cannot find module './charts.js'` o similar (el archivo todavía no existe).

- [ ] **Step 3: Implementar `panel/js/charts.js`**

```js
// panel/js/charts.js

const DONUT_RADIO = 40;
export const DONUT_CIRCUNFERENCIA = 2 * Math.PI * DONUT_RADIO;

export function anchoBarraPct(porcentaje) {
  if (porcentaje === null || porcentaje === undefined) return 0;
  return Math.max(0, Math.min(100, porcentaje));
}

export function donutDasharray(porcentaje) {
  const relleno = (anchoBarraPct(porcentaje) / 100) * DONUT_CIRCUNFERENCIA;
  return `${relleno.toFixed(2)} ${DONUT_CIRCUNFERENCIA.toFixed(2)}`;
}

export function donutSVG({ porcentaje, clasificacion }) {
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const ariaLabel = porcentaje === null ? "Sin datos aún" : `${porcentaje} por ciento de cumplimiento`;
  return `<svg class="donut" viewBox="0 0 100 100" role="img" aria-label="${ariaLabel}">
    <circle class="donut-fondo" cx="50" cy="50" r="${DONUT_RADIO}"></circle>
    <circle class="donut-relleno donut-${clasificacion}" cx="50" cy="50" r="${DONUT_RADIO}" stroke-dasharray="${donutDasharray(porcentaje)}" transform="rotate(-90 50 50)"></circle>
    <text x="50" y="56" text-anchor="middle" class="donut-texto">${texto}</text>
  </svg>`;
}

export function barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, activa = false }) {
  const ancho = anchoBarraPct(porcentaje);
  const texto = valorTexto ?? (porcentaje === null ? "Sin datos aún" : `${porcentaje}%`);
  const clickable = filtroCampo != null;
  const attrsClickable = clickable
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${filtroValor}"`
    : "";
  return `<div class="barra-fila${activa ? " barra-activa" : ""}${clickable ? " barra-clickeable" : ""}" id="${id}"${attrsClickable} aria-label="${label}: ${texto}">
    <span class="barra-label">${label}</span>
    <div class="barra-track"><div class="barra-relleno barra-${color}" style="width: ${ancho}%"></div></div>
    <span class="barra-valor">${texto}</span>
  </div>`;
}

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

- [ ] **Step 4: Correr los tests y confirmar que pasan**

Run: `cd panel && npm test`
Expected: PASS — todos los tests de `charts.test.js` en verde, y los de `metrics.test.js` siguen en verde (no se tocaron).

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: agregar charts.js con generadores SVG de donut y barras horizontales"
```

---

### Task 3: Login y barra global — rediseño de `index.html` + interactividad en `app.js`

**Files:**
- Modify: `panel/index.html` (reescritura completa)
- Modify: `panel/js/app.js` (funciones `mostrarUltimaActualizacion`, `iniciarDashboard`, el listener de `#login-form`, y el wiring de tabs; agrega `activarTab`)
- Modify: `panel/styles.css` (agrega bloque para login, barra global, tabs, toggle, skeleton — al final del archivo)

**Interfaces:**
- Consumes: tokens CSS de Task 1 (`.card`, variables de color).
- Produces: helper `activarTab(tab: string) -> void` en `app.js`, usado por Task 4 para saltar de pestaña desde un chip. IDs estables en el HTML que Task 4/5/6 targetean: `#tab-resumen`, `#tab-desglose`, `#tab-anomalias`, `#main-skeleton`, `#main-contenido`.

- [ ] **Step 1: Reescribir `panel/index.html` completo**

```html
<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Panel de Control — Control Interno</title>
  <link rel="stylesheet" href="styles.css" />
</head>
<body>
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

  <div id="dashboard" hidden>
    <header id="global-bar">
      <select id="filtro-empresa"><option value="todas">Todas las empresas</option></select>
      <select id="filtro-sucursal"><option value="todas">Todas las sucursales</option></select>
      <div class="toggle" id="toggle-ventana" role="group" aria-label="Ventana de tiempo">
        <button type="button" class="toggle-btn toggle-activo" data-ventana="mes">Mes actual</button>
        <button type="button" class="toggle-btn" data-ventana="anio">Año completo</button>
      </div>
      <input type="month" id="filtro-mes" />
      <span id="ultima-actualizacion"></span>
    </header>

    <nav id="tabs">
      <button data-tab="resumen" class="tab-active">Resumen</button>
      <button data-tab="desglose">Desglose</button>
      <button data-tab="anomalias">Anomalías</button>
    </nav>

    <main>
      <div id="main-skeleton" class="skeleton" hidden>
        <div class="skeleton-bloque"></div>
        <div class="skeleton-bloque"></div>
        <div class="skeleton-bloque"></div>
      </div>
      <div id="main-contenido">
        <section id="tab-resumen" class="tab-panel"></section>
        <section id="tab-desglose" class="tab-panel" hidden></section>
        <section id="tab-anomalias" class="tab-panel" hidden></section>
      </div>
    </main>
  </div>

  <script type="module" src="js/app.js"></script>
</body>
</html>
```

Nota: se eliminan el `<select id="desglose-agrupar-por">` y el `<div id="desglose-contenido">` que existían antes — `renderDesglose` (Task 5) ahora genera ese toggle y todo su contenido dentro de `#tab-desglose` en un solo `innerHTML`, igual patrón que `renderResumen`/`renderAnomalias`.

- [ ] **Step 2: Actualizar `panel/js/app.js` — helper `activarTab`, wiring de tabs, skeleton, toggle-ventana, status dot, login con estado de carga**

Reemplazar la función `mostrarUltimaActualizacion` actual por:

```js
function mostrarUltimaActualizacion(generatedAt) {
  const el = document.getElementById("ultima-actualizacion");
  const minutos = Math.round((Date.now() - new Date(generatedAt).getTime()) / 60000);
  const estado = minutos < 60 ? "alto" : minutos <= 180 ? "medio" : "bajo";
  el.innerHTML = `<span class="punto-estado punto-${estado}"></span> Última actualización: hace ${minutos} min`;
}
```

Agregar esta función nueva (antes de `wireFiltros`):

```js
function activarTab(tab) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("tab-active", b.dataset.tab === tab));
  document.querySelectorAll(".tab-panel").forEach((p) => { p.hidden = p.id !== `tab-${tab}`; });
}
```

Dentro de `wireFiltros`, reemplazar el bloque del `for (const btn of document.querySelectorAll("#tabs button"))` (que hoy manipula clases a mano) por:

```js
for (const btn of document.querySelectorAll("#tabs button")) {
  btn.addEventListener("click", () => activarTab(btn.dataset.tab));
}
```

Y reemplazar el listener de `document.getElementById("filtro-ventana").addEventListener("change", ...)` (el `<select>` ya no existe en el HTML) por el wiring del toggle:

```js
document.getElementById("toggle-ventana").addEventListener("click", (e) => {
  const btn = e.target.closest(".toggle-btn");
  if (!btn) return;
  state.ventana = btn.dataset.ventana;
  document.querySelectorAll("#toggle-ventana .toggle-btn").forEach((b) => b.classList.toggle("toggle-activo", b === btn));
  document.getElementById("filtro-mes").hidden = state.ventana !== "mes";
  rerender();
});
```

Reemplazar `iniciarDashboard` completo por:

```js
async function iniciarDashboard() {
  document.getElementById("login-screen").hidden = true;
  document.getElementById("dashboard").hidden = false;
  document.getElementById("main-skeleton").hidden = false;
  document.getElementById("main-contenido").hidden = true;
  state.snapshot = await cargarSnapshot();
  document.getElementById("main-skeleton").hidden = true;
  document.getElementById("main-contenido").hidden = false;
  if (!dashboardInitialized) {
    poblarFiltros(state.snapshot.instances);
    wireFiltros();
    dashboardInitialized = true;
  }
  document.getElementById("filtro-mes").value = `${state.anio}-${String(state.mes).padStart(2, "0")}`;
  document.getElementById("filtro-mes").hidden = state.ventana !== "mes";
  mostrarUltimaActualizacion(state.snapshot.generated_at);
  rerender();
}
```

Reemplazar el listener de `#login-form` por:

```js
document.getElementById("login-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const errorEl = document.getElementById("login-error");
  const submitBtn = document.getElementById("login-submit");
  errorEl.hidden = true;
  submitBtn.disabled = true;
  submitBtn.textContent = "Verificando…";
  try {
    await login(document.getElementById("login-password").value);
    await iniciarDashboard();
  } catch (err) {
    errorEl.textContent = err.message;
    errorEl.hidden = false;
  } finally {
    submitBtn.disabled = false;
    submitBtn.textContent = "Entrar";
  }
});
```

- [ ] **Step 3: Agregar el bloque de CSS de login/barra global/tabs/toggle/skeleton al final de `panel/styles.css`**

Eliminar las reglas viejas `#login-screen`, `#login-form`, `.error`, `#global-bar`, `#tabs`, `#tabs button`, `#tabs button.tab-active` (siguen desde la Task 1, todavía sin reemplazar) y agregar:

```css
#login-screen { display: flex; align-items: center; justify-content: center; height: 100vh; padding: var(--espaciado); }
.login-card { width: 100%; max-width: 320px; }
.login-card h1 { margin: 0 0 4px; font-size: 1.4rem; }
.login-subtitulo { margin: 0 0 16px; color: var(--color-texto-secundario); }
#login-form { display: flex; flex-direction: column; gap: 12px; }
#login-form input { padding: 8px 10px; border: 1px solid var(--color-borde); border-radius: 6px; background: var(--color-bg); color: var(--color-texto); }
#login-submit { padding: 8px 10px; border: none; border-radius: 6px; background: var(--color-acento); color: var(--color-acento-texto); cursor: pointer; }
#login-submit:disabled { opacity: 0.7; cursor: wait; }
.error { color: var(--color-bajo); margin: 0; transition: opacity 0.15s ease; }

#global-bar {
  position: sticky; top: 0; z-index: 10;
  display: flex; gap: 12px; align-items: center; flex-wrap: wrap;
  padding: 12px 16px; background: var(--color-bg-card); border-bottom: 1px solid var(--color-borde);
}
#global-bar select { padding: 6px 8px; border: 1px solid var(--color-borde); border-radius: 6px; background: var(--color-bg); color: var(--color-texto); }

.toggle { display: inline-flex; border: 1px solid var(--color-borde); border-radius: 6px; overflow: hidden; }
.toggle-btn { padding: 6px 12px; border: none; background: var(--color-bg-card); color: var(--color-texto); cursor: pointer; }
.toggle-btn.toggle-activo { background: var(--color-acento); color: var(--color-acento-texto); }

.punto-estado { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-right: 4px; }
.punto-estado.punto-alto { background: var(--color-alto); }
.punto-estado.punto-medio { background: var(--color-medio); }
.punto-estado.punto-bajo { background: var(--color-bajo); }

#tabs {
  position: sticky; top: 49px; z-index: 9;
  display: flex; gap: 4px; padding: 0 16px; background: var(--color-bg);
  border-bottom: 1px solid var(--color-borde);
}
#tabs button {
  padding: 10px 16px; border: none; background: none; color: var(--color-texto-secundario);
  cursor: pointer; font-size: 1rem; border-bottom: 2px solid transparent;
  transition: color 0.15s ease, border-color 0.15s ease;
}
#tabs button.tab-active { color: var(--color-acento); border-bottom-color: var(--color-acento); font-weight: 600; }

main { padding: 16px; }

.skeleton { display: flex; flex-direction: column; gap: 12px; }
.skeleton-bloque {
  height: 80px; border-radius: var(--radio-card); background: var(--color-borde);
  animation: skeleton-pulso 1.2s ease-in-out infinite;
}
@keyframes skeleton-pulso { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }
```

- [ ] **Step 4: Verificación manual**

Correr `vercel dev` desde `panel/` (requiere Vercel CLI y las env vars `PANEL_PASSWORD`/`PANEL_SESSION_SECRET`/`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` en un `.env` local — mismo mecanismo que se usó para verificar el deploy original). Abrir la URL local, confirmar: la tarjeta de login se ve centrada con sombra; al enviar, el botón dice "Verificando…" brevemente; tras loguear aparece el skeleton pulsante un instante antes del contenido; el toggle "Mes actual/Año completo" cambia de color al click y el selector de mes se oculta al elegir "Año completo"; el punto de color junto a "Última actualización" es verde recién cargado.

- [ ] **Step 5: Commit**

```bash
git add panel/index.html panel/js/app.js panel/styles.css
git commit -m "feat: rediseñar login y barra global con toggle, skeleton y estado de actualizacion"
```

---

### Task 4: Pestaña Resumen — KPI hero con donut, chips clickeables, kanban de baja frecuencia

**Files:**
- Modify: `panel/js/render.js` (función `renderResumen`, agrega import de `charts.js`)
- Modify: `panel/js/app.js` (agrega `state.filtro`, primer manejador delegado de click en `main`)
- Modify: `panel/styles.css` (agrega bloque para kpi-hero, chips, kanban — al final del archivo)

**Interfaces:**
- Consumes: `donutSVG` de `panel/js/charts.js` (Task 2); `activarTab` de `panel/js/app.js` (Task 3).
- Produces: `state.filtro: { tab: string, campo: string, valor: string } | null` en `app.js` — Task 5 y 6 lo leen y lo pueden sobrescribir/limpiar. Atributos `data-filtro-campo`/`data-filtro-valor`/`data-filtro-tab` en el HTML de los chips — el manejador delegado de click en `main` (definido en este task) es el mecanismo genérico que Task 5 extiende con más ramas (no crea uno nuevo).

- [ ] **Step 1: Reescribir `renderResumen` en `panel/js/render.js`**

Reemplazar la línea de import al inicio del archivo:

```js
import {
  filtrarInstanciasParaVentana, calcularCumplimiento, agruparYCalcular,
  clasificar, tareasBajaFrecuencia, anomaliasDe, rankingAnomalias,
} from "./metrics.js";
import { donutSVG } from "./charts.js";
```

Reemplazar la función `renderResumen` completa por:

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
                <p class="kanban-nombre">${t.nombre}</p>
                <p class="kanban-fecha">${t.due_date ? new Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" }).format(new Date(t.due_date)) : "—"}</p>
              </div>`).join("") || `<p class="estado-vacio">—</p>`}
          </div>`).join("")}
      </div>`}
  `;
}
```

- [ ] **Step 2: Agregar el estado de filtro y el manejador delegado de click en `panel/js/app.js`**

En el objeto `state`, agregar el campo `filtro: null`:

```js
const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
};
```

Dentro de `wireFiltros`, agregar (junto al resto de listeners que se registran una sola vez):

```js
document.querySelector("main").addEventListener("click", (e) => {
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
  }
});
```

- [ ] **Step 3: Agregar CSS de kpi-hero, chips y kanban al final de `panel/styles.css`**

```css
.kpi-hero { display: flex; align-items: center; gap: 24px; margin-bottom: 16px; }
.donut { width: 120px; height: 120px; flex-shrink: 0; }
.donut-texto { font-size: 1.1rem; font-weight: 700; fill: var(--color-texto); }
.kpi-detalle { font-size: 1.1rem; margin: 0; }

.chips { display: flex; gap: 8px; margin-bottom: 24px; }
.chip {
  padding: 8px 14px; border-radius: 999px; border: 1px solid var(--color-borde);
  background: var(--color-bg-card); cursor: pointer; font-weight: 600;
}
.chip:hover { background: var(--color-bg); }

.kanban { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; }
.kanban-columna h3 { margin: 0 0 8px; }
.kanban-tarjeta { margin-bottom: 8px; }
.kanban-cod { margin: 0; font-weight: 600; }
.kanban-nombre { margin: 2px 0; color: var(--color-texto-secundario); }
.kanban-fecha { margin: 0; font-size: 0.85rem; color: var(--color-texto-secundario); }

@media (max-width: 640px) {
  .kanban { grid-template-columns: 1fr; }
  .kpi-hero { flex-direction: column; text-align: center; }
}
```

- [ ] **Step 4: Verificación manual**

Con `vercel dev` corriendo (o reusando la sesión de la Task 3), ir a la pestaña Resumen. Confirmar: el donut muestra el % con el color de clasificación correcto; los 3 chips muestran los conteos; **click en el chip "Bajo"** cambia automáticamente a la pestaña Desglose (aunque Desglose todavía no filtre nada visualmente — eso llega en la Task 5, pero el salto de pestaña ya debe funcionar); las tarjetas de baja frecuencia se ven agrupadas en 3 columnas.

- [ ] **Step 5: Correr los tests JS existentes para confirmar que nada se rompió**

Run: `cd panel && npm test`
Expected: PASS (no se tocó `metrics.js` ni `charts.js`, solo se agregó código sin tests propios por ser generación de markup DOM — igual criterio que el resto de `render.js`, que no tiene tests unitarios hoy).

- [ ] **Step 6: Commit**

```bash
git add panel/js/render.js panel/js/app.js panel/styles.css
git commit -m "feat: redisenar pestana Resumen con donut, chips clickeables y kanban de baja frecuencia"
```

---

### Task 5: Pestaña Desglose — gráfico de barras clickeable, tabla con orden/búsqueda, filtro activo

**Files:**
- Modify: `panel/js/render.js` (función `renderDesglose`, agrega helpers internos `aplicarFiltroActivo` y `encabezadoOrdenable`, actualiza import)
- Modify: `panel/js/app.js` (extiende el manejador de click de la Task 4, agrega manejador de `input` con retención de foco y manejador de `keydown`, agrega campos de estado, actualiza la llamada a `renderDesglose` dentro de `rerender`)
- Modify: `panel/styles.css` (agrega bloque para gráfico de barras, tabla, chip de filtro activo)

**Interfaces:**
- Consumes: `barraHorizontalHTML` de `panel/js/charts.js` (Task 2); `state.filtro` (Task 4).
- Produces: helper interno `aplicarFiltroActivo(rows, filtro)` en `render.js` (no exportado — Task 6 define su propia copia idéntica dentro de `renderAnomalias`, ya que es una función de 3 líneas y no amerita un módulo compartido nuevo). Mapas `BUSQUEDA_STATE_KEY` y `ORDEN_STATE_KEY` en `app.js` — Task 6 solo necesita agregarles una entrada cada uno, sin tocar el resto del manejador de eventos.

- [ ] **Step 1: Reescribir `renderDesglose` en `panel/js/render.js`**

Actualizar el import al inicio del archivo:

```js
import { donutSVG, barraHorizontalHTML } from "./charts.js";
```

Agregar este helper antes de `renderDesglose` (se usa también en Task 6):

```js
function encabezadoOrdenable(campo, texto, orden) {
  const indicador = orden && orden.campo === campo ? (orden.dir === "asc" ? " ▲" : " ▼") : "";
  return `<th data-orden="${campo}" role="button" tabindex="0">${texto}${indicador}</th>`;
}

function aplicarFiltroActivo(rows, filtro, tabEsperado) {
  if (!filtro || filtro.tab !== tabEsperado) return rows;
  if (filtro.campo === "clasificacion") {
    return rows.filter((r) => clasificar(r.porcentaje) === filtro.valor);
  }
  return rows.filter((r) => String(r[filtro.campo]) === String(filtro.valor));
}
```

Reemplazar la función `renderDesglose` completa por:

```js
export function renderDesglose(container, instances, { ventana, anio, mes, agruparPor, filtro, orden, busqueda }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  const grupos = agruparYCalcular(filtradas, agruparPor)
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));

  const nombreDe = (cod) => filtradas.find((i) => i.cod === cod)?.nombre ?? "";
  const areaDe = (cod) => filtradas.find((i) => i.cod === cod)?.area ?? "";
  const frecuenciaDe = (cod) => filtradas.find((i) => i.cod === cod)?.frecuencia ?? "";

  let porCodigo = agruparYCalcular(filtradas, "cod")
    .map((c) => ({ ...c, nombre: nombreDe(c.cod), area: areaDe(c.cod), frecuencia: frecuenciaDe(c.cod) }));

  porCodigo = aplicarFiltroActivo(porCodigo, filtro, "desglose");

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

  container.innerHTML = `
    <div class="toggle" id="toggle-agrupar" role="group" aria-label="Agrupar por">
      <button type="button" class="toggle-btn${agruparPor === "area" ? " toggle-activo" : ""}" data-agrupar-por="area">Área de Control</button>
      <button type="button" class="toggle-btn${agruparPor === "frecuencia" ? " toggle-activo" : ""}" data-agrupar-por="frecuencia">Frecuencia</button>
    </div>
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${filtro.valor} <button data-limpiar-filtro>✕</button></div>` : ""}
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
    <h3>Por Código de Tarea</h3>
    <input type="search" id="desglose-buscador" placeholder="Buscar por código o nombre" value="${busqueda ?? ""}" />
    ${porCodigo.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("area", "Área", orden)}
        ${encabezadoOrdenable("frecuencia", "Frecuencia", orden)}
        ${encabezadoOrdenable("esperadas", "Esperadas", orden)}
        ${encabezadoOrdenable("cumplidas", "Cumplidas", orden)}
        ${encabezadoOrdenable("porcentaje", "%", orden)}
      </tr></thead><tbody>
        ${porCodigo.map((c) => `
          <tr class="fila-${clasificar(c.porcentaje)}">
            <td>${c.cod}</td><td>${c.nombre}</td><td>${c.area}</td><td>${c.frecuencia}</td>
            <td>${c.esperadas}</td><td>${c.cumplidas}</td>
            <td>${c.porcentaje === null ? "Sin datos aún" : c.porcentaje + "%"}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

- [ ] **Step 2: Extender `panel/js/app.js` — estado, delegación de eventos, retención de foco**

Actualizar el objeto `state`:

```js
const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
  agruparPor: "area",
  desgloseOrden: null,
  desgloseBusqueda: "",
};
```

Reemplazar el manejador de click agregado en la Task 4 (el que solo tenía la rama `[data-filtro-campo]`) por esta versión extendida:

```js
const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda" };
const ORDEN_STATE_KEY = { "tab-desglose": "desgloseOrden", "tab-anomalias": "anomaliasOrden" };

document.querySelector("main").addEventListener("click", (e) => {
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

  const agruparEl = e.target.closest("[data-agrupar-por]");
  if (agruparEl) {
    state.agruparPor = agruparEl.dataset.agruparPor;
    rerender();
    return;
  }

  const ordenEl = e.target.closest("[data-orden]");
  if (ordenEl) {
    const contenedor = ordenEl.closest(".tab-panel");
    const key = ORDEN_STATE_KEY[contenedor?.id];
    if (!key) return;
    const campo = ordenEl.dataset.orden;
    const actual = state[key];
    state[key] = actual && actual.campo === campo && actual.dir === "asc" ? { campo, dir: "desc" } : { campo, dir: "asc" };
    rerender();
  }
});

document.querySelector("main").addEventListener("keydown", (e) => {
  if ((e.key === "Enter" || e.key === " ") && e.target.matches('[role="button"]')) {
    e.preventDefault();
    e.target.click();
  }
});

document.querySelector("main").addEventListener("input", (e) => {
  const key = BUSQUEDA_STATE_KEY[e.target.id];
  if (!key) return;
  const cursor = e.target.selectionStart;
  state[key] = e.target.value;
  rerender();
  const nuevo = document.getElementById(e.target.id);
  if (nuevo) { nuevo.focus(); nuevo.setSelectionRange(cursor, cursor); }
});
```

Actualizar la llamada a `renderDesglose` dentro de `rerender()`:

```js
renderDesglose(document.getElementById("tab-desglose"), filtradas, {
  ventana: state.ventana, anio: state.anio, mes: state.mes,
  agruparPor: state.agruparPor, filtro: state.filtro,
  orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
});
```

(Eliminar del `rerender()` la línea vieja que targeteaba `#desglose-contenido` con `agruparPor` leído desde `document.getElementById("desglose-agrupar-por").value` — ya no existe ese elemento.)

- [ ] **Step 3: Agregar CSS de gráfico de barras, tabla y chip de filtro activo al final de `panel/styles.css`**

```css
.grafico-barras { display: flex; flex-direction: column; gap: 8px; margin: 16px 0; }
.barra-fila { display: grid; grid-template-columns: 160px 1fr 60px; align-items: center; gap: 8px; }
.barra-clickeable { cursor: pointer; border-radius: 6px; padding: 4px; }
.barra-clickeable:hover { background: var(--color-bg); }
.barra-activa { outline: 2px solid var(--color-acento); border-radius: 6px; }
.barra-label { font-size: 0.9rem; text-align: right; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.barra-track { background: var(--color-borde); border-radius: 4px; height: 12px; overflow: hidden; }
.barra-relleno { height: 100%; border-radius: 4px; transition: width 0.4s ease; }
.barra-valor { font-size: 0.85rem; font-weight: 600; }

.chip-filtro-activo {
  display: inline-flex; align-items: center; gap: 6px; margin-bottom: 12px;
  padding: 4px 10px; border-radius: 999px; background: var(--color-bg); border: 1px solid var(--color-borde);
}
.chip-filtro-activo button { border: none; background: none; cursor: pointer; font-weight: 700; color: var(--color-texto-secundario); }

.tabla-scroll { overflow-x: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 8px 10px; border-bottom: 1px solid var(--color-borde); text-align: left; }
th[data-orden] { cursor: pointer; user-select: none; }
th[data-orden]:hover { color: var(--color-acento); }
tr.fila-alto, tr.fila-medio, tr.fila-bajo, tr.fila-sin_datos { background: var(--color-bg-card); }

#desglose-buscador, #anomalias-buscador {
  padding: 6px 10px; border: 1px solid var(--color-borde); border-radius: 6px;
  background: var(--color-bg); color: var(--color-texto); margin: 8px 0; width: 100%; max-width: 320px;
}
```

- [ ] **Step 4: Verificación manual**

Con `vercel dev` corriendo: en Desglose, click en una barra del gráfico filtra la tabla de abajo y la resalta; el chip "Filtrado: X" aparece arriba de la tabla con un botón ✕ que al clickearlo limpia el filtro; click en un header de tabla ordena y muestra ▲/▼; escribir en el buscador filtra la tabla **sin perder el foco entre letras** (confirmar tecleando varios caracteres seguidos); volver a Resumen y click en el chip "Bajo" salta a Desglose ya filtrado por clasificación bajo.

- [ ] **Step 5: Correr los tests JS**

Run: `cd panel && npm test`
Expected: PASS (sin cambios en `metrics.js`/`charts.js`).

- [ ] **Step 6: Commit**

```bash
git add panel/js/render.js panel/js/app.js panel/styles.css
git commit -m "feat: redisenar pestana Desglose con grafico de barras clickeable y tabla ordenable/buscable"
```

---

### Task 6: Pestaña Anomalías — rankings clickeables, tabla de detalle con orden/búsqueda

**Files:**
- Modify: `panel/js/render.js` (función `renderAnomalias`, actualiza import)
- Modify: `panel/js/app.js` (una línea en `BUSQUEDA_STATE_KEY`, campos de estado nuevos, actualiza llamada a `renderAnomalias` en `rerender`)
- Modify: `panel/styles.css` (agrega bloque para rankings — reusa casi todo de Task 5)

**Interfaces:**
- Consumes: `rankingBarrasHTML` de `panel/js/charts.js` (Task 2); `encabezadoOrdenable`/`aplicarFiltroActivo`, ya definidos como funciones de nivel de módulo en `panel/js/render.js` por la Task 5 — al vivir en el mismo archivo, `renderAnomalias` las llama directo, sin redefinirlas ni importarlas. `ORDEN_STATE_KEY`/`BUSQUEDA_STATE_KEY` de `app.js` (Task 5 — ya contienen la entrada `tab-anomalias`, solo falta la de búsqueda).
- Produces: nada nuevo para tasks siguientes — esta es la última pestaña.

- [ ] **Step 1: Reescribir `renderAnomalias` en `panel/js/render.js`**

Actualizar el import al inicio del archivo:

```js
import { donutSVG, barraHorizontalHTML, rankingBarrasHTML } from "./charts.js";
```

Reemplazar la función `renderAnomalias` completa (y eliminar la función `tablaRanking`, que ya no se usa) por:

```js
export function renderAnomalias(container, instances, { ventana, anio, mes, filtro, orden, busqueda }) {
  const filtradas = filtrarInstanciasParaVentana(instances, { ventana, anio, mes });
  let anomalias = anomaliasDe(filtradas);

  const porArea = rankingAnomalias(anomalias, "area");
  const porCodigo = rankingAnomalias(anomalias, "cod", "nombre");
  const porCriterio = rankingAnomalias(anomalias, "criterio");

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
    ${filtro && filtro.tab === "anomalias" ? `<div class="chip-filtro-activo">Filtrado: ${filtro.valor} <button data-limpiar-filtro>✕</button></div>` : ""}
    <div class="rankings">
      ${seccionRanking("Por Área de Control", porArea, { campo: "area", filtroCampo: "area", idPrefijo: "rk-area" })}
      ${seccionRanking("Por Código de Tarea", porCodigo, { campo: "cod", labelField: "nombre", filtroCampo: "cod", idPrefijo: "rk-cod" })}
      ${seccionRanking("Por Criterio", porCriterio, { campo: "criterio", filtroCampo: "criterio", idPrefijo: "rk-criterio" })}
    </div>
    <h3>Detalle</h3>
    <input type="search" id="anomalias-buscador" placeholder="Buscar por código, nombre o criterio" value="${busqueda ?? ""}" />
    ${anomalias.length === 0 ? `<p class="estado-vacio">No hay anomalías para esta selección.</p>` : `
      <div class="tabla-scroll"><table><thead><tr>
        ${encabezadoOrdenable("empresa", "Empresa", orden)}
        ${encabezadoOrdenable("sucursal", "Sucursal", orden)}
        ${encabezadoOrdenable("cod", "Código", orden)}
        ${encabezadoOrdenable("nombre", "Nombre", orden)}
        ${encabezadoOrdenable("periodo", "Período", orden)}
        ${encabezadoOrdenable("criterio", "Criterio", orden)}
        ${encabezadoOrdenable("evidencia", "Evidencia", orden)}
        <th>Comentario</th>
      </tr></thead><tbody>
        ${anomalias.map((a) => `
          <tr>
            <td>${a.empresa}</td><td>${a.sucursal}</td><td>${a.cod}</td><td>${a.nombre}</td>
            <td>${a.periodo}</td><td>${a.criterio}</td><td>${a.evidencia ?? ""}</td><td>${a.comentario ?? ""}</td>
          </tr>`).join("")}
      </tbody></table></div>`}
  `;
}
```

- [ ] **Step 2: Extender `panel/js/app.js`**

Agregar `anomaliasOrden: null, anomaliasBusqueda: ""` al objeto `state`:

```js
const state = {
  snapshot: null,
  empresa: "todas",
  sucursal: "todas",
  ventana: "mes",
  anio: new Date().getUTCFullYear(),
  mes: new Date().getUTCMonth() + 1,
  filtro: null,
  agruparPor: "area",
  desgloseOrden: null,
  desgloseBusqueda: "",
  anomaliasOrden: null,
  anomaliasBusqueda: "",
};
```

Agregar la entrada de búsqueda de Anomalías al mapa ya existente (`ORDEN_STATE_KEY` ya tiene `"tab-anomalias"` desde la Task 5, no requiere cambios):

```js
const BUSQUEDA_STATE_KEY = { "desglose-buscador": "desgloseBusqueda", "anomalias-buscador": "anomaliasBusqueda" };
```

Actualizar la llamada a `renderAnomalias` dentro de `rerender()`:

```js
renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
  ventana: state.ventana, anio: state.anio, mes: state.mes,
  filtro: state.filtro, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
});
```

- [ ] **Step 3: Agregar CSS de rankings al final de `panel/styles.css`**

```css
.rankings { display: grid; grid-template-columns: repeat(3, 1fr); gap: 16px; margin-bottom: 24px; }

@media (max-width: 900px) {
  .rankings { grid-template-columns: 1fr; }
}
```

- [ ] **Step 4: Verificación manual**

En Anomalías: los 3 rankings muestran barras de color acento (azul marino, no verde/rojo — las anomalías son un conteo, no un % de cumplimiento); click en una barra de cualquier ranking filtra la tabla de detalle y muestra el chip removible; ordenar por columna y buscar texto libre funcionan igual que en Desglose sin perder el foco al escribir.

- [ ] **Step 5: Correr los tests JS**

Run: `cd panel && npm test`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add panel/js/render.js panel/js/app.js panel/styles.css
git commit -m "feat: redisenar pestana Anomalias con rankings clickeables y tabla de detalle ordenable/buscable"
```

---

### Task 7: Accesibilidad, responsive y pulido cruzado

**Files:**
- Modify: `panel/styles.css` (agrega reglas responsive y de accesibilidad al final del archivo)
- Modify: `panel/index.html` (agrega `lang`/`aria-live` donde falte)

**Interfaces:**
- Consumes: todo lo construido en las Tasks 1-6. No agrega funciones nuevas — es una pasada de pulido sobre el trabajo ya hecho.

- [ ] **Step 1: Agregar `aria-live` a la zona de "última actualización" en `panel/index.html`**

Reemplazar:

```html
<span id="ultima-actualizacion"></span>
```

por:

```html
<span id="ultima-actualizacion" aria-live="polite"></span>
```

- [ ] **Step 2: Agregar reglas responsive y de accesibilidad al final de `panel/styles.css`**

```css
@media (max-width: 640px) {
  #global-bar { flex-direction: column; align-items: stretch; }
  #global-bar select, #global-bar .toggle, #global-bar input { width: 100%; }
  .barra-fila { grid-template-columns: 90px 1fr 50px; }
  .barra-label { font-size: 0.8rem; }
}

[role="button"]:focus-visible { outline: 2px solid var(--color-acento); outline-offset: 2px; }
```

- [ ] **Step 3: Verificación manual — checklist de accesibilidad y responsive**

Con `vercel dev` corriendo:
1. Reducir el ancho de la ventana del navegador (o usar las devtools en modo mobile, ej. iPhone 12): confirmar que `#global-bar` se apila verticalmente, que ninguna tabla desborda la página (deben aparecer con scroll horizontal contenido dentro de `.tabla-scroll`), y que los gráficos de barras siguen siendo legibles.
2. Navegar el panel completo solo con teclado (Tab, Shift+Tab, Enter, Espacio): confirmar que se puede entrar a cada chip, cada barra clickeable, cada header de tabla ordenable y cada botón de toggle, con un anillo de foco visible en todos, y que Enter/Espacio los activa igual que un click.
3. Repetir el punto 1 y 2 en modo oscuro (cambiar el tema del SO) y confirmar contraste legible en ambos modos.

- [ ] **Step 4: Commit**

```bash
git add panel/index.html panel/styles.css
git commit -m "fix: accesibilidad de teclado y responsive movil en el panel"
```

---

### Task 8: QA manual final end-to-end

**Files:** ninguno (task de verificación, sin cambios de código salvo fixes puntuales que surjan).

**Interfaces:** ninguna — task terminal del plan.

- [ ] **Step 1: Levantar el entorno local**

```bash
cd panel
vercel dev
```

(Requiere Vercel CLI instalado y un `.env` local con `PANEL_PASSWORD`, `PANEL_SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` apuntando a los mismos valores que ya están configurados en Vercel/GitHub — ver sección "Panel de Control" de `CLAUDE.md`.)

- [ ] **Step 2: Recorrer el checklist manual del spec**

Con el sitio abierto en el navegador, confirmar cada uno de estos puntos (de la sección "Testing" del spec `docs/superpowers/specs/2026-07-17-panel-control-redesign-design.md`):

- [ ] Modo claro y modo oscuro se ven ambos pulidos en desktop y mobile.
- [ ] Navegación completa por teclado, incluidas las barras SVG.
- [ ] Click en chip de Resumen → salta a Desglose ya filtrado; el chip de filtro activo se puede remover con ✕.
- [ ] Click en barra de Desglose → filtra la tabla de Código de Tarea y la resalta.
- [ ] Click en barra de ranking de Anomalías → filtra la tabla de detalle.
- [ ] Buscar texto en Desglose y en Anomalías no hace perder el foco entre letras.
- [ ] Ordenar por columna en ambas tablas alterna asc/desc con indicador ▲/▼.
- [ ] Las tablas anchas no desbordan la página en mobile (scroll horizontal contenido).
- [ ] Estados vacíos ("No hay tareas/anomalías para esta selección") se ven con estilo, no como texto plano roto.
- [ ] El punto de color junto a "Última actualización" cambia de verde a ámbar a rojo según la antigüedad del snapshot (se puede forzar editando temporalmente `generated_at` en la respuesta de red vía devtools para probar los 3 casos).
- [ ] Filtro Empresa/Sucursal sin datos para la selección muestra el estado vacío correcto en las 3 pestañas.

- [ ] **Step 3: Si algo falla, volver a la task correspondiente**

Cualquier hallazgo de este checklist se corrige en un commit nuevo referenciando la task que lo originó (no se amontonan fixes sin trazabilidad). No hay un "Step 4" de commit genérico — los commits de fix van task por task según corresponda.

---

## Resumen de tasks

1. Sistema de diseño — tokens CSS (`styles.css`)
2. `charts.js` — donut y barras SVG (con tests)
3. Login + barra global (`index.html`, `app.js`, `styles.css`)
4. Pestaña Resumen (`render.js`, `app.js`, `styles.css`)
5. Pestaña Desglose (`render.js`, `app.js`, `styles.css`)
6. Pestaña Anomalías (`render.js`, `app.js`, `styles.css`)
7. Accesibilidad y responsive cruzado
8. QA manual final end-to-end
