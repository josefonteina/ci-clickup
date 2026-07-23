# Panel de Control — Refresh Visual e Interacciones Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Refresh the Panel de Control's visual design and add purposeful motion/interaction (tokens, layout consolidation, animated KPI/bars/tabs, tooltips) without changing its architecture, data model, or any Python backend code.

**Architecture:** Same stack — static HTML/CSS/vanilla JS ES modules, zero runtime dependencies. Pure presentational helper functions (`charts.js`) get new optional parameters and one new exported helper (`animarNumero`, `estiloIndicadorTab`); `render.js` template functions pass through new data; `app.js` wires DOM measurement/animation orchestration; `styles.css`/`index.html` carry the visual weight.

**Tech Stack:** Vanilla JS (ES modules), `node --test` for unit tests, plain CSS with custom properties (design tokens), no build step, no external JS dependencies. One new external asset: Google Fonts (Inter).

## Global Constraints

- Zero new npm/runtime dependencies. No bundler, no framework.
- No changes to `panel/api/*.py`, `generar_snapshot_panel.py`, or the snapshot data shape.
- All existing exported function signatures in `charts.js`/`metrics.js`/`render.js` keep working with their current call sites unchanged (new params are optional with safe defaults) — `charts.test.js`, `export.test.js`, `metrics.test.js` must keep passing unmodified.
- All new motion (transitions/animations) must be neutralized under `prefers-reduced-motion: reduce` (spec §4).
- All new colors must meet WCAG contrast: 4.5:1 for text, 3:1 for the new `--color-destaque` accent, in both light and dark mode.
- No emojis or bare characters (`✕`) as icons — use inline SVG.
- Spec: `docs/superpowers/specs/2026-07-23-panel-control-refresh-visual-design.md`

---

## Task 1: Design tokens, reduced-motion guard, and font loading

**Files:**
- Modify: `panel/styles.css:1-39` (`:root` and dark-mode block)
- Modify: `panel/index.html:1-8` (`<head>`)

**Interfaces:**
- Produces (CSS custom properties every later task consumes): `--color-acento-hover`, `--color-destaque`, `--sombra-reposo`, `--sombra-hover`, `--sombra-flotante`, `--dur-rapida` (150ms), `--dur-media` (250ms), `--ease-entra` (`cubic-bezier(0,0,0.2,1)`), `--ease-sale` (`cubic-bezier(0.4,0,1,1)`), `--radio-card` (now 10px).

- [ ] **Step 1: Add Google Fonts link with preconnect to `index.html`**

In `panel/index.html`, inside `<head>`, right before the existing `<link rel="stylesheet" href="styles.css" />`:

```html
  <link rel="preconnect" href="https://fonts.googleapis.com" />
  <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
  <link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap" rel="stylesheet" />
```

- [ ] **Step 2: Rewrite the `:root` token block in `styles.css`**

Replace lines 1-20 of `panel/styles.css`:

```css
:root {
  color-scheme: light dark;

  --color-bg: #f8fafc;
  --color-bg-card: #ffffff;
  --color-texto: #0f172a;
  --color-texto-secundario: #475569;
  --color-borde: #e2e8f0;
  --color-acento: #1e3a5f;
  --color-acento-hover: #3b6ea5;
  --color-acento-texto: #ffffff;
  --color-destaque: #b45309;

  --color-alto: #15803d;
  --color-medio: #a16207;
  --color-bajo: #b91c1c;
  --color-sin-datos: #64748b;

  --sombra-reposo: 0 1px 3px rgba(15, 23, 42, 0.08), 0 1px 2px rgba(15, 23, 42, 0.06);
  --sombra-hover: 0 4px 10px rgba(15, 23, 42, 0.1), 0 2px 4px rgba(15, 23, 42, 0.08);
  --sombra-flotante: 0 10px 24px rgba(15, 23, 42, 0.14), 0 4px 8px rgba(15, 23, 42, 0.08);
  --radio-card: 10px;
  --espaciado: 8px;

  --dur-rapida: 150ms;
  --dur-media: 250ms;
  --ease-entra: cubic-bezier(0, 0, 0.2, 1);
  --ease-sale: cubic-bezier(0.4, 0, 1, 1);

  --fuente-base: 'Inter', system-ui, sans-serif;
}
```

Note: `--color-destaque: #b45309` (not `#d97706`) — this is the amber shade the spec called "adjusted for 3:1 contrast"; `#b45309` is the darker step that actually clears 3:1 against `--color-bg: #f8fafc` (verify in Step 5 below).

Replace the dark-mode block (old lines 22-39):

```css
@media (prefers-color-scheme: dark) {
  :root {
    --color-bg: #0b1220;
    --color-bg-card: #131c2e;
    --color-texto: #e2e8f0;
    --color-texto-secundario: #94a3b8;
    --color-borde: #263449;
    --color-acento: #3b6ea5;
    --color-acento-hover: #5b8bc4;
    --color-acento-texto: #0b1220;
    --color-destaque: #f0a94e;

    --color-alto: #4ade80;
    --color-medio: #facc15;
    --color-bajo: #f87171;
    --color-sin-datos: #94a3b8;

    --sombra-reposo: none;
    --sombra-hover: 0 4px 10px rgba(0, 0, 0, 0.3);
    --sombra-flotante: 0 10px 24px rgba(0, 0, 0, 0.4);
  }
}
```

- [ ] **Step 3: Apply the base font family and rename the shadow variable's only prior usage**

In `panel/styles.css`, the `body` rule currently reads `font-family: system-ui, sans-serif;` — change to:

```css
body {
  font-family: var(--fuente-base);
  margin: 0;
  background: var(--color-bg);
  color: var(--color-texto);
}
```

Then find every remaining usage of the old `--sombra-card` name (`grep -n "sombra-card" panel/styles.css`) and rename to `--sombra-reposo` (there is exactly one, in the `.card` rule).

- [ ] **Step 4: Add the global reduced-motion guard**

Append to the end of `panel/styles.css`:

```css
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

- [ ] **Step 5: Verify contrast of the new tokens**

Run (values from Step 2):

```bash
python3 - <<'EOF'
def luminance(hex_color):
    hex_color = hex_color.lstrip('#')
    r, g, b = (int(hex_color[i:i+2], 16) / 255 for i in (0, 2, 4))
    def lin(c):
        return c / 12.92 if c <= 0.03928 else ((c + 0.055) / 1.055) ** 2.4
    r, g, b = lin(r), lin(g), lin(b)
    return 0.2126 * r + 0.7152 * g + 0.0722 * b

def contrast(hex_a, hex_b):
    la, lb = luminance(hex_a), luminance(hex_b)
    lighter, darker = max(la, lb), min(la, lb)
    return (lighter + 0.05) / (darker + 0.05)

print("destaque vs bg (light):", contrast("#b45309", "#f8fafc"))
print("destaque vs bg (dark):", contrast("#f0a94e", "#0b1220"))
print("acento-hover text vs bg (light):", contrast("#3b6ea5", "#f8fafc"))
EOF
```

Expected: all three ratios print `>= 3.0` (the destaque lines) and `>= 4.5` (the acento-hover line, since it's used for text/links). If any ratio is below target, darken/lighten that hex by ~10% and re-run before moving on — do not proceed to Task 2 with a failing ratio.

- [ ] **Step 6: Run the existing test suite to confirm no regression**

```bash
cd panel && npm test
```

Expected: all existing tests in `charts.test.js`, `export.test.js`, `metrics.test.js` still PASS (this task touches no JS, so this is a pure sanity check).

- [ ] **Step 7: Commit**

```bash
git add panel/styles.css panel/index.html
git commit -m "style: rewrite design tokens (typography, color, elevation, motion) + reduced-motion guard"
```

---

## Task 2: `charts.js` — tooltip and stagger-index support on bar helpers (TDD)

**Files:**
- Modify: `panel/js/charts.js:39-68` (`barraHorizontalHTML`, `barraVerticalHTML`)
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: nothing new (pure functions, no dependency on Task 1).
- Produces: `barraHorizontalHTML({ ..., tooltip, indice })` — when `tooltip` is a non-empty string, adds `data-tooltip="<escaped tooltip>"` to the row `<div>`; when `indice` is a number, adds `style="--i: <indice>"` to the row `<div>`. Same two params on `barraVerticalHTML`. Later tasks (Task 5) call these with real tooltip text and index.

- [ ] **Step 1: Write the failing tests**

Add to `panel/js/charts.test.js` (after the existing `barraHorizontalHTML` tests, before `barraVerticalHTML` tests):

```javascript
test("barraHorizontalHTML: con tooltip agrega data-tooltip escapado", () => {
  const html = barraHorizontalHTML({
    id: "b1", label: "X", porcentaje: 50, color: "alto", tooltip: '12 de 15 "cumplidas"',
  });
  assert.match(html, /data-tooltip="12 de 15 &quot;cumplidas&quot;"/);
});

test("barraHorizontalHTML: sin tooltip no agrega data-tooltip", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /data-tooltip/);
});

test("barraHorizontalHTML: con indice agrega --i inline para el stagger de entrada", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto", indice: 3 });
  assert.match(html, /style="--i: 3"/);
});

test("barraHorizontalHTML: sin indice no agrega --i", () => {
  const html = barraHorizontalHTML({ id: "b1", label: "X", porcentaje: 50, color: "alto" });
  assert.doesNotMatch(html, /--i:/);
});
```

Add to the `barraVerticalHTML` section:

```javascript
test("barraVerticalHTML: con indice agrega --i inline", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio", indice: 5 });
  assert.match(html, /style="--i: 5"/);
});

test("barraVerticalHTML: con tooltip agrega data-tooltip escapado", () => {
  const html = barraVerticalHTML({ id: "mes-1", label: "Ene", porcentaje: 61, color: "medio", tooltip: "9 de 10" });
  assert.match(html, /data-tooltip="9 de 10"/);
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd panel && node --test js/charts.test.js
```

Expected: the 6 new tests FAIL (no `data-tooltip`/`--i` produced yet), all prior tests still PASS.

- [ ] **Step 3: Implement `barraHorizontalHTML` changes**

In `panel/js/charts.js`, replace the `barraHorizontalHTML` function:

```javascript
export function barraHorizontalHTML({ id, label, porcentaje, color, valorTexto, filtroCampo, filtroValor, filtroTab, activa = false, tooltip, indice }) {
  const ancho = anchoBarraPct(porcentaje);
  const texto = valorTexto ?? (porcentaje === null ? "Sin datos aún" : `${porcentaje}%`);
  const clickable = filtroCampo != null;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const escapedTexto = escapeHtml(texto);
  const escapedFiltroValor = escapeHtml(filtroValor);
  const atributoTab = filtroTab ? ` data-filtro-tab="${escapeHtml(filtroTab)}"` : "";
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  const atributoIndice = indice != null ? ` style="--i: ${Number(indice)}"` : "";
  const attrsClickable = clickable
    ? ` role="button" tabindex="0" data-filtro-campo="${filtroCampo}" data-filtro-valor="${escapedFiltroValor}"${atributoTab}`
    : "";
  return `<div class="barra-fila${activa ? " barra-activa" : ""}${clickable ? " barra-clickeable" : ""}" id="${escapedId}"${attrsClickable}${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${escapedTexto}">
    <span class="barra-label">${escapedLabel}</span>
    <div class="barra-track"><div class="barra-relleno barra-${color}" style="width: ${ancho}%"></div></div>
    <span class="barra-valor">${escapedTexto}</span>
  </div>`;
}
```

- [ ] **Step 4: Implement `barraVerticalHTML` changes**

Replace `barraVerticalHTML`:

```javascript
export function barraVerticalHTML({ id, label, porcentaje, color, tooltip, indice }) {
  const alto = anchoBarraPct(porcentaje);
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const escapedId = escapeHtml(id);
  const escapedLabel = escapeHtml(label);
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  const atributoIndice = indice != null ? ` style="--i: ${Number(indice)}"` : "";
  return `<div class="barra-vertical-col" id="${escapedId}"${atributoTooltip}${atributoIndice} aria-label="${escapedLabel}: ${texto}">
    <div class="barra-vertical-track"><div class="barra-vertical-relleno barra-${color}" style="height: ${alto}%"></div></div>
    <span class="barra-vertical-valor">${texto}</span>
    <span class="barra-vertical-label">${escapedLabel}</span>
  </div>`;
}
```

- [ ] **Step 5: Run tests to verify they pass**

```bash
cd panel && node --test js/charts.test.js
```

Expected: all tests PASS, including the 6 new ones.

- [ ] **Step 6: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: add optional tooltip and stagger-index params to bar helpers"
```

---

## Task 3: `charts.js` — `rankingBarrasHTML` stagger index (TDD)

**Files:**
- Modify: `panel/js/charts.js:70-83` (`rankingBarrasHTML`)
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: `barraHorizontalHTML({ ..., indice })` from Task 2.
- Produces: every bar `rankingBarrasHTML` emits now carries `--i` matching its position in the ranking (0-based), so the Anomalías tab's 4 ranking charts stagger their entrance automatically — no caller changes needed since `rankingBarrasHTML`'s existing callers in `render.js` already just pass the ranking array through.

- [ ] **Step 1: Write the failing test**

Add to `panel/js/charts.test.js` after the existing `rankingBarrasHTML` tests:

```javascript
test("rankingBarrasHTML: cada barra lleva --i segun su posicion en el ranking", () => {
  const ranking = [{ area: "TESORERÍA", count: 4 }, { area: "LOGÍSTICA", count: 2 }];
  const html = rankingBarrasHTML(ranking, { campo: "area", filtroCampo: "area", idPrefijo: "rk" });
  const barras = html.split('<div class="barra-fila');
  assert.match(barras[1], /--i: 0/);
  assert.match(barras[2], /--i: 1/);
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd panel && node --test js/charts.test.js
```

Expected: FAIL — no `--i` produced yet by `rankingBarrasHTML`.

- [ ] **Step 3: Implement**

In `panel/js/charts.js`, in `rankingBarrasHTML`, change the `.map((r, idx) => ...)` call to pass `indice: idx`:

```javascript
export function rankingBarrasHTML(ranking, { campo, labelField, filtroCampo, idPrefijo, valorActivo }) {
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
    activa: valorActivo != null && String(r[campo]) === String(valorActivo),
    indice: idx,
  })).join("");
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd panel && node --test js/charts.test.js
```

Expected: PASS, all tests green.

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: stagger ranking bars entrance by position"
```

---

## Task 4: `charts.js` — `animarNumero` helper (TDD)

**Files:**
- Modify: `panel/js/charts.js` (add new exported function, near the top after `formatEvidencia`)
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: nothing (self-contained, dependency-injected scheduler for testability).
- Produces: `animarNumero({ elemento, desde, hasta, duracionMs, formatear, reducirMovimiento, ahora, solicitarFrame })` — mutates `elemento.textContent` over time from `desde` to `hasta`. Task 6 (`app.js`) calls this with a real DOM element and `reducirMovimiento: matchMedia(...).matches`, and no `ahora`/`solicitarFrame` overrides (so it uses the real browser clock/`requestAnimationFrame`).

- [ ] **Step 1: Write the failing tests**

Add to `panel/js/charts.test.js` (add `animarNumero` to the import list at the top of the file first):

```javascript
import {
  anchoBarraPct, donutDasharray, donutSVG, barraHorizontalHTML, barraVerticalHTML, rankingBarrasHTML, DONUT_CIRCUNFERENCIA,
  formatEvidencia, animarNumero,
} from "./charts.js";
```

Then add these tests:

```javascript
test("animarNumero: con reducirMovimiento salta directo al valor final", () => {
  const elemento = { textContent: "" };
  animarNumero({ elemento, desde: 0, hasta: 82, reducirMovimiento: true });
  assert.equal(elemento.textContent, "82%");
});

test("animarNumero: desde igual a hasta fija el valor sin programar frames", () => {
  const elemento = { textContent: "" };
  let framesProgramados = 0;
  animarNumero({
    elemento, desde: 50, hasta: 50,
    solicitarFrame: () => { framesProgramados++; },
  });
  assert.equal(elemento.textContent, "50%");
  assert.equal(framesProgramados, 0);
});

test("animarNumero: progresa desde el valor inicial hasta el final via el scheduler inyectado", () => {
  const elemento = { textContent: "" };
  let tiempo = 0;
  const pendientes = [];
  const solicitarFrame = (cb) => pendientes.push(cb);
  animarNumero({
    elemento, desde: 0, hasta: 100, duracionMs: 100,
    ahora: () => tiempo,
    solicitarFrame,
  });
  assert.equal(elemento.textContent, "0%");
  tiempo = 50;
  pendientes.shift()();
  assert.equal(elemento.textContent, "50%");
  tiempo = 100;
  pendientes.shift()();
  assert.equal(elemento.textContent, "100%");
  assert.equal(pendientes.length, 0);
});

test("animarNumero: formatear personalizado controla el texto final", () => {
  const elemento = { textContent: "" };
  animarNumero({ elemento, desde: 0, hasta: 7, reducirMovimiento: true, formatear: (n) => `${Math.round(n)} items` });
  assert.equal(elemento.textContent, "7 items");
});
```

- [ ] **Step 2: Run tests to verify they fail**

```bash
cd panel && node --test js/charts.test.js
```

Expected: FAIL with "animarNumero is not a function" (or import error) — not implemented yet.

- [ ] **Step 3: Implement**

Add to `panel/js/charts.js`, after `formatEvidencia`:

```javascript
export function animarNumero({
  elemento, desde, hasta, duracionMs = 600,
  formatear = (n) => `${Math.round(n)}%`,
  reducirMovimiento = false,
  ahora = () => Date.now(),
  solicitarFrame = typeof requestAnimationFrame === "function"
    ? requestAnimationFrame
    : (cb) => setTimeout(() => cb(ahora()), 16),
}) {
  if (reducirMovimiento || desde === hasta) {
    elemento.textContent = formatear(hasta);
    return;
  }
  const inicio = ahora();
  function paso() {
    const progreso = Math.min(1, (ahora() - inicio) / duracionMs);
    elemento.textContent = formatear(desde + (hasta - desde) * progreso);
    if (progreso < 1) solicitarFrame(paso);
  }
  paso();
}
```

- [ ] **Step 4: Run tests to verify they pass**

```bash
cd panel && node --test js/charts.test.js
```

Expected: all tests PASS.

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: add animarNumero helper for counted KPI transitions"
```

---

## Task 5: `charts.js` — `estiloIndicadorTab` helper (TDD)

**Files:**
- Modify: `panel/js/charts.js` (add new exported function, after `animarNumero`)
- Test: `panel/js/charts.test.js`

**Interfaces:**
- Consumes: nothing.
- Produces: `estiloIndicadorTab({ left, width })` → returns a `cssText` string. Task 6 (`app.js`) calls it with `{ left: boton.offsetLeft, width: boton.offsetWidth }` and assigns the result to the sliding indicator's `style.cssText`.

- [ ] **Step 1: Write the failing test**

Add to `panel/js/charts.test.js` (add `estiloIndicadorTab` to the import list from Task 4):

```javascript
test("estiloIndicadorTab: genera transform y ancho a partir de la posicion del boton activo", () => {
  assert.equal(estiloIndicadorTab({ left: 24, width: 80 }), "transform: translateX(24px); width: 80px;");
});

test("estiloIndicadorTab: redondea valores no enteros", () => {
  assert.equal(estiloIndicadorTab({ left: 24.6, width: 79.2 }), "transform: translateX(25px); width: 79px;");
});
```

- [ ] **Step 2: Run test to verify it fails**

```bash
cd panel && node --test js/charts.test.js
```

Expected: FAIL — not implemented.

- [ ] **Step 3: Implement**

Add to `panel/js/charts.js`, after `animarNumero`:

```javascript
export function estiloIndicadorTab({ left, width }) {
  return `transform: translateX(${Math.round(left)}px); width: ${Math.round(width)}px;`;
}
```

- [ ] **Step 4: Run test to verify it passes**

```bash
cd panel && node --test js/charts.test.js
```

Expected: PASS, all tests green.

- [ ] **Step 5: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: add estiloIndicadorTab helper for the sliding tab indicator"
```

---

## Task 6: `render.js` — wire tooltips, stagger index, and SVG close icon

**Files:**
- Modify: `panel/js/render.js:1-6` (imports), `:29-53` (`renderResumen`), `:142-229` (`renderDesglose`), `:93-108` (`filaPeriodosHTML`), `:238-308` (`renderAnomalias`)

**Interfaces:**
- Consumes: `barraHorizontalHTML`/`barraVerticalHTML` with `tooltip`/`indice` (Task 2), `estiloIndicadorTab`/`animarNumero` are NOT used here (those are wired in `app.js`, Task 8).
- Produces: no new exports — this task only changes the HTML `render.js` builds, consumed visually by Task 9/10 CSS and by the existing `app.js` event delegation (unchanged, since `data-filtro-campo` etc. attributes are untouched).

No unit tests exist for `render.js` today (it operates on live `container.innerHTML`, no test file). Verify this task manually via the browser in Task 11's checklist — do not add a new test file for it (follow the existing test coverage pattern rather than introducing one unprompted).

- [ ] **Step 1: Update the import line to include the SVG-icon escape helper (no new import needed — `escapeHtml` is already imported)**

No change needed to the import line; confirm by reading `panel/js/render.js:6` that `escapeHtml` is already imported from `./charts.js`. Skip to Step 2.

- [ ] **Step 2: Add tooltip + index to the Resumen "Cumplimiento por Sucursal" bars**

In `renderResumen`, replace the `porSucursal.map(...)` block:

```javascript
      ${porSucursal.length === 0 ? `<p class="estado-vacio">No hay datos para esta selección.</p>` :
        porSucursal.map((s, idx) => barraHorizontalHTML({
          id: `resumen-sucursal-${s.sucursal}`,
          label: s.sucursal,
          porcentaje: s.porcentaje,
          color: clasificar(s.porcentaje),
          filtroCampo: "sucursal",
          filtroValor: s.sucursal,
          filtroTab: "desglose",
          tooltip: s.porcentaje === null ? "Sin datos aún" : `${s.cumplidas} de ${s.esperadas} instancias cumplidas`,
          indice: idx,
        })).join("")}
```

- [ ] **Step 3: Add tooltip + index to the Desglose group bars and monthly trend bars**

In `renderDesglose`, replace the `grupos.map(...)` block:

```javascript
      ${grupos.length === 0 ? `<p class="estado-vacio">No hay tareas para esta selección.</p>` :
        grupos.map((g, idx) => barraHorizontalHTML({
          id: `grupo-${g[agruparPor]}`,
          label: g[agruparPor],
          porcentaje: g.porcentaje,
          color: clasificar(g.porcentaje),
          filtroCampo: agruparPor,
          filtroValor: g[agruparPor],
          activa: filtro && filtro.tab === "desglose" && filtro.campo === agruparPor && String(filtro.valor) === String(g[agruparPor]),
          tooltip: g.porcentaje === null ? "Sin datos aún" : `${g.cumplidas} de ${g.esperadas} instancias cumplidas`,
          indice: idx,
        })).join("")}
```

And the `tendencia.map(...)` block:

```javascript
      <div class="tendencia-mensual">
        ${tendencia.map((t, idx) => barraVerticalHTML({
          id: `mes-${t.mes}`, label: NOMBRES_MES[idx], porcentaje: t.porcentaje, color: clasificar(t.porcentaje),
          tooltip: t.porcentaje === null ? "Sin datos aún" : `${t.cumplidas} de ${t.esperadas} instancias cumplidas`,
          indice: idx,
        })).join("")}
      </div>` : ""}
```

- [ ] **Step 4: Replace the "✕" character with an inline SVG close icon**

Add a small local helper near the top of `panel/js/render.js` (after the imports, before `renderResumen`):

```javascript
const ICONO_CERRAR = `<svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true"><path d="M1 1L11 11M11 1L1 11" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>`;
```

Then in `renderDesglose`, replace:

```javascript
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtroValorLabel)} <button data-limpiar-filtro>✕</button></div>` : ""}
```

with:

```javascript
    ${filtro && filtro.tab === "desglose" ? `<div class="chip-filtro-activo">Filtrado: ${escapeHtml(filtroValorLabel)} <button data-limpiar-filtro aria-label="Quitar filtro">${ICONO_CERRAR}</button></div>` : ""}
```

And in `renderAnomalias`, replace:

```javascript
    ${filtros.length > 0 ? `<div class="chips-filtro-activos">${filtros.map((f) => `
      <div class="chip-filtro-activo">${escapeHtml(ETIQUETA_CAMPO_ANOMALIA[f.campo] ?? f.campo)}: ${escapeHtml(f.valor)} <button data-limpiar-filtro data-campo="${escapeHtml(f.campo)}">✕</button></div>`).join("")}</div>` : ""}
```

with:

```javascript
    ${filtros.length > 0 ? `<div class="chips-filtro-activos">${filtros.map((f) => `
      <div class="chip-filtro-activo">${escapeHtml(ETIQUETA_CAMPO_ANOMALIA[f.campo] ?? f.campo)}: ${escapeHtml(f.valor)} <button data-limpiar-filtro data-campo="${escapeHtml(f.campo)}" aria-label="Quitar filtro">${ICONO_CERRAR}</button></div>`).join("")}</div>` : ""}
```

- [ ] **Step 5: Wrap the expandable "períodos" row content for the animated-expand CSS (Task 10)**

In `filaPeriodosHTML`, replace:

```javascript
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
```

with:

```javascript
function filaPeriodosHTML(periodos) {
  return `
    <tr class="fila-periodos">
      <td></td>
      <td colspan="6">
        <div class="fila-expandible">
          <div class="fila-expandible-inner">
            <div class="periodos-scroll">
              ${periodos.map(filaPeriodoHTML).join("")}
            </div>
          </div>
        </div>
      </td>
    </tr>`;
}
```

- [ ] **Step 6: Run the full test suite to confirm no regression**

```bash
cd panel && npm test
```

Expected: all existing tests PASS (this task doesn't touch `metrics.js`/`export.js`/`charts.js` logic, only `render.js` templates, which have no dedicated tests).

- [ ] **Step 7: Commit**

```bash
git add panel/js/render.js
git commit -m "feat: wire bar tooltips/stagger index and replace close-icon character with SVG"
```

---

## Task 7: `index.html` — header consolidation, mobile filter disclosure, tab indicator element

**Files:**
- Modify: `panel/index.html:21-39`

**Interfaces:**
- Consumes: tokens from Task 1 (visual only, via CSS in Task 8).
- Produces: new DOM structure/ids Task 8 (CSS) and Task 9 (`app.js`) depend on: `#app-header` now contains both the title and the filters (merged), a `<details id="filtros-mobile">` wrapping the filter controls, and a `<span id="tabs-indicador">` inside `#tabs` for the sliding underline.

- [ ] **Step 1: Replace the header + global-bar markup**

Replace lines 21-39 of `panel/index.html` (from `<div id="dashboard" hidden>` through the end of `<nav id="tabs">`):

```html
  <div id="dashboard" hidden>
    <header id="app-header">
      <h1>PANEL DE CONTROL - CONTROL INTERNO</h1>
      <details id="filtros-mobile">
        <summary>Filtros</summary>
        <div id="filtros-controles">
          <select id="filtro-empresa"><option value="todas">Todas las empresas</option></select>
          <select id="filtro-sucursal"><option value="todas">Todas las sucursales</option></select>
          <div class="toggle" id="toggle-ventana" role="group" aria-label="Ventana de tiempo">
            <button type="button" class="toggle-btn toggle-activo" data-ventana="mes">Mes actual</button>
            <button type="button" class="toggle-btn" data-ventana="anio">Año completo</button>
          </div>
          <input type="month" id="filtro-mes" />
          <button type="button" id="btn-descargar-csv" class="btn-descarga" disabled>Descargar CSV</button>
          <span id="ultima-actualizacion" aria-live="polite"></span>
        </div>
      </details>
    </header>

    <nav id="tabs">
      <button data-tab="resumen" class="tab-active">Resumen</button>
      <button data-tab="desglose">Desglose</button>
      <button data-tab="anomalias">Anomalías</button>
      <span id="tabs-indicador" aria-hidden="true"></span>
    </nav>
```

Note: `#global-bar` no longer exists as a separate element — its former children now live inside `#filtros-controles`. `#ultima-actualizacion` and `#btn-descargar-csv` keep their exact ids, so no JS in `app.js` needs an id change for those.

- [ ] **Step 2: Verify the rest of the file is untouched**

Read `panel/index.html` in full and confirm `<main>` (skeleton + tab panels) and the closing tags are unchanged from before this task.

- [ ] **Step 3: Commit**

```bash
git add panel/index.html
git commit -m "refactor: merge header+filter bar into one sticky bar, mobile filters in details, add tab indicator element"
```

---

## Task 8: `styles.css` — layout styles (header, details filters, sliding tab indicator, tab fade-in)

**Files:**
- Modify: `panel/styles.css` (`#app-header`, `#global-bar` rules removed/replaced; `#tabs` rules extended)

**Interfaces:**
- Consumes: tokens from Task 1; DOM structure from Task 7 (`#filtros-mobile`, `#filtros-controles`, `#tabs-indicador`).
- Produces: `.con-sombra` class (toggled by `app.js` in Task 9) that adds `--sombra-hover` to `#app-header`; `.tab-entrando` class (toggled by `app.js` in Task 9) that fades/slides in a `.tab-panel`.

- [ ] **Step 1: Replace the `#app-header` / `#global-bar` rules**

In `panel/styles.css`, remove the existing `#app-header { ... }`, `#app-header h1 { ... }`, `#global-bar { ... }`, `#global-bar select { ... }` rules (old lines 98-109) and replace with:

```css
#app-header {
  position: sticky; top: 0; z-index: 12;
  display: flex; align-items: center; justify-content: space-between; gap: 16px; flex-wrap: wrap;
  padding: 10px 16px; background: var(--color-acento); color: var(--color-acento-texto);
  transition: box-shadow var(--dur-media) var(--ease-entra);
}
#app-header.con-sombra { box-shadow: var(--sombra-flotante); }
#app-header h1 { margin: 0; font-size: 1rem; font-weight: 700; letter-spacing: 0.02em; }

#filtros-mobile { color: var(--color-acento-texto); }
#filtros-mobile summary {
  cursor: pointer; list-style: none; font-weight: 600; padding: 6px 10px; border-radius: 6px;
  transition: background-color var(--dur-rapida) var(--ease-entra);
}
#filtros-mobile summary::-webkit-details-marker { display: none; }
#filtros-mobile summary:hover { background: rgba(255, 255, 255, 0.12); }
#filtros-controles {
  display: flex; gap: 12px; align-items: center; flex-wrap: wrap; padding-top: 10px;
}
#filtros-controles select {
  padding: 6px 8px; border: 1px solid var(--color-borde); border-radius: 6px; background: var(--color-bg-card); color: var(--color-texto);
}

@media (min-width: 641px) {
  #filtros-mobile summary { cursor: default; pointer-events: none; display: none; }
  #filtros-mobile #filtros-controles { display: flex !important; padding-top: 0; }
}
```

Note: on desktop (`min-width: 641px`) the `<summary>` is hidden and `#filtros-controles` must stay visible even though `<details>` lacks the `open` attribute. The `!important` on `display: flex` is required because `<details>` without `[open]` sets `display: none` on its non-summary children via the user-agent stylesheet, which outranks author styles without it — the same category of bug already documented in this project's dark-mode skeleton fix (`.skeleton[hidden]` vs `display: flex`).

- [ ] **Step 2: Add the sliding tab indicator styles**

Replace the existing `#tabs` and `#tabs button` rules with:

```css
#tabs {
  position: sticky; top: 89px; z-index: 9;
  display: flex; gap: 4px; padding: 0 16px; background: var(--color-bg);
  border-bottom: 1px solid var(--color-borde);
}
#tabs button {
  padding: 10px 16px; border: none; background: none; color: var(--color-texto-secundario);
  cursor: pointer; font-size: 1rem; font-weight: 500;
  transition: color var(--dur-rapida) var(--ease-entra);
}
#tabs button.tab-active { color: var(--color-acento); font-weight: 600; }
#tabs-indicador {
  position: absolute; bottom: -1px; height: 2px; background: var(--color-acento);
  transition: transform var(--dur-media) var(--ease-entra), width var(--dur-media) var(--ease-entra);
}
```

Note: `#tabs` needs `position: sticky` (already has it) but the indicator's `position: absolute` requires `#tabs` to also establish a positioning context — add `position: relative` is redundant since `sticky` already does; no extra rule needed.

- [ ] **Step 3: Add the tab content fade-in animation**

Add near the `.tab-panel` usage (there's no existing `.tab-panel` CSS rule — add a new one):

```css
.tab-panel.tab-entrando {
  animation: tab-entrar var(--dur-media) var(--ease-entra);
}
@keyframes tab-entrar {
  from { opacity: 0; transform: translateY(8px); }
  to { opacity: 1; transform: translateY(0); }
}
```

- [ ] **Step 4: Adjust the mobile breakpoint block**

In the existing `@media (max-width: 640px)` block near the bottom of the file, replace:

```css
@media (max-width: 640px) {
  #global-bar { flex-direction: column; align-items: stretch; }
  #global-bar select, #global-bar .toggle, #global-bar input { width: 100%; }
```

with:

```css
@media (max-width: 640px) {
  #filtros-controles { flex-direction: column; align-items: stretch; }
  #filtros-controles select, #filtros-controles .toggle, #filtros-controles input { width: 100%; }
```

- [ ] **Step 5: Manual verification**

Run the panel locally (`cd panel && npx vercel dev` if Vercel CLI is configured, or open `index.html` directly with a local static server: `python3 -m http.server 8000` from `panel/` then visit `http://localhost:8000`). Confirm:
- Header shows title + filters in one bar on desktop; filters are visible without clicking anything.
- Below 640px width (browser devtools responsive mode), filters collapse behind a "Filtros" `<summary>` that expands on click/tap.
- Switching tabs shows the underline sliding (once Task 9 wires the JS — if `app.js` isn't updated yet, the indicator will stay at its default position; that's expected until Task 9).

- [ ] **Step 6: Commit**

```bash
git add panel/styles.css
git commit -m "style: consolidate header/filter bar, add sliding tab indicator and tab fade-in styles"
```

---

## Task 9: `app.js` — wire scroll shadow, sliding tab indicator, tab fade transition, animated KPI counter

**Files:**
- Modify: `panel/js/app.js:1-6` (imports), `:83-104` (`rerender`), `:101-104` (`activarTab`), `:236-256` (`iniciarDashboard`)

**Interfaces:**
- Consumes: `animarNumero`, `estiloIndicadorTab` from `charts.js` (Tasks 4-5); `.con-sombra`/`.tab-entrando`/`#tabs-indicador` from Task 8; `#filtros-mobile`/`#tabs-indicador` DOM from Task 7.
- Produces: no new exports (this is the top-level orchestration module, nothing imports from it).

- [ ] **Step 1: Add the new imports**

In `panel/js/app.js`, change:

```javascript
import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
import { toggleFiltro } from "./metrics.js";
```

to:

```javascript
import { renderResumen, renderDesglose, renderAnomalias } from "./render.js";
import { instanciasACsv, descargarCsv, nombreArchivoReporte } from "./export.js";
import { toggleFiltro } from "./metrics.js";
import { animarNumero, estiloIndicadorTab } from "./charts.js";
```

- [ ] **Step 2: Add the reduced-motion check and scroll-shadow listener**

Add near the top of the file, after the `state` object declaration:

```javascript
const prefiereReducirMovimiento = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

function wireScrollShadow() {
  const header = document.getElementById("app-header");
  window.addEventListener("scroll", () => {
    header.classList.toggle("con-sombra", window.scrollY > 0);
  }, { passive: true });
}
```

- [ ] **Step 3: Add the sliding tab indicator positioning function**

Add after `wireScrollShadow`:

```javascript
function posicionarIndicadorTab() {
  const activo = document.querySelector("#tabs button.tab-active");
  const indicador = document.getElementById("tabs-indicador");
  if (!activo || !indicador) return;
  indicador.style.cssText = estiloIndicadorTab({ left: activo.offsetLeft, width: activo.offsetWidth });
}
```

- [ ] **Step 4: Update `activarTab` to trigger the fade-in and reposition the indicator**

Replace `activarTab`:

```javascript
function activarTab(tab) {
  document.querySelectorAll("#tabs button").forEach((b) => b.classList.toggle("tab-active", b.dataset.tab === tab));
  posicionarIndicadorTab();
  document.querySelectorAll(".tab-panel").forEach((p) => {
    const esNuevo = p.id === `tab-${tab}`;
    p.hidden = !esNuevo;
    if (esNuevo && !prefiereReducirMovimiento()) {
      p.classList.remove("tab-entrando");
      void p.offsetWidth; // fuerza reflow para reiniciar la animacion si se repite el mismo tab
      p.classList.add("tab-entrando");
    }
  });
}
```

- [ ] **Step 5: Animate the KPI donut percentage in `rerender`**

Replace `rerender`:

```javascript
function rerender() {
  const filtradas = instanciasFiltradas();
  const donutPrevio = document.querySelector("#tab-resumen .donut-texto");
  const valorPrevioTexto = donutPrevio ? donutPrevio.textContent : null;
  const valorPrevio = valorPrevioTexto && valorPrevioTexto !== "—" ? Number(valorPrevioTexto.replace("%", "")) : 0;

  renderResumen(document.getElementById("tab-resumen"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
  });
  renderDesglose(document.getElementById("tab-desglose"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    agruparPor: state.agruparPor, filtro: state.filtro,
    orden: state.desgloseOrden, busqueda: state.desgloseBusqueda,
    desgloseExpandido: state.desgloseExpandido,
    periodosExpandido: state.periodosExpandido,
  });
  renderAnomalias(document.getElementById("tab-anomalias"), filtradas, {
    ventana: state.ventana, anio: state.anio, mes: state.mes,
    filtros: state.anomaliasFiltros, orden: state.anomaliasOrden, busqueda: state.anomaliasBusqueda,
  });

  const donutNuevo = document.querySelector("#tab-resumen .donut-texto");
  const textoNuevo = donutNuevo ? donutNuevo.textContent : null;
  if (donutNuevo && textoNuevo !== "—") {
    const valorNuevo = Number(textoNuevo.replace("%", ""));
    animarNumero({ elemento: donutNuevo, desde: valorPrevio, hasta: valorNuevo, reducirMovimiento: prefiereReducirMovimiento() });
  }

  posicionarIndicadorTab();
}
```

- [ ] **Step 6: Wire the scroll-shadow listener and initial indicator position on dashboard init**

In `iniciarDashboard`, after the line `document.getElementById("filtro-mes").hidden = state.ventana !== "mes";`, add:

```javascript
  wireScrollShadow();
  window.addEventListener("resize", posicionarIndicadorTab);
```

Only wire these once — guard with the existing `dashboardInitialized` flag. Move both lines inside the `if (!dashboardInitialized) { ... }` block instead, right after `wireFiltros();`:

```javascript
  if (!dashboardInitialized) {
    poblarFiltros(state.snapshot.instances);
    wireFiltros();
    wireScrollShadow();
    window.addEventListener("resize", posicionarIndicadorTab);
    dashboardInitialized = true;
  }
```

- [ ] **Step 7: Manual verification**

Run the panel locally (same as Task 8 Step 5). Confirm:
- Scrolling the page down adds a shadow under the header; scrolling back to top removes it.
- Switching tabs slides the underline to the clicked tab and fades the new tab's content in.
- Changing a filter (empresa/sucursal/ventana) makes the KPI donut percentage count up/down smoothly instead of jumping.
- With OS-level "reduce motion" enabled (Windows: Settings → Accessibility → Visual effects → Animation effects, off), the donut jumps directly to the final value and tab switches show no slide/fade — only the CSS-level reduced-motion guard from Task 1 needs to hold for the CSS-driven parts; confirm the JS-driven parts (`animarNumero`, `tab-entrando` class add) also respect it via the `prefiereReducirMovimiento()` checks added in this task.

- [ ] **Step 8: Commit**

```bash
git add panel/js/app.js
git commit -m "feat: wire scroll shadow, sliding tab indicator, tab fade-in, and animated KPI counter"
```

---

## Task 10: `styles.css` — KPI hero, chips, and bar visual upgrades

**Files:**
- Modify: `panel/styles.css` (`.donut`, `.chips`/`.chip`, `.barra-relleno`, new tooltip rule)

**Interfaces:**
- Consumes: tokens from Task 1; `data-tooltip`/`--i` attributes from Task 2/6.
- Produces: nothing new consumed by other tasks (purely visual, terminal in the dependency chain for this feature area).

- [ ] **Step 1: Give the donut ring a subtle depth effect**

Find `.donut { width: 120px; height: 120px; flex-shrink: 0; }` and replace with:

```css
.donut { width: 120px; height: 120px; flex-shrink: 0; filter: drop-shadow(0 2px 4px rgba(15, 23, 42, 0.12)); }
```

Find `.donut-relleno { fill: none; stroke-width: 10; stroke-linecap: round; transition: stroke-dasharray 0.4s ease; }` and replace the transition timing with the shared tokens:

```css
.donut-relleno { fill: none; stroke-width: 11; stroke-linecap: round; transition: stroke-dasharray var(--dur-media) var(--ease-entra); }
```

- [ ] **Step 2: Redesign `.chips` as stat cards**

Replace:

```css
.chips { display: flex; gap: 8px; margin-bottom: 24px; }
.chip {
  padding: 8px 14px; border-radius: 999px; border: 1px solid var(--color-borde);
  background: var(--color-bg-card); cursor: pointer; font-weight: 600;
}
.chip:hover { background: var(--color-bg); }
```

with:

```css
.chips { display: flex; gap: 12px; margin-bottom: 24px; flex-wrap: wrap; }
.chip {
  display: flex; flex-direction: column; align-items: flex-start; gap: 2px;
  padding: 10px 16px; border-radius: var(--radio-card); border: 1px solid var(--color-borde);
  background: var(--color-bg-card); cursor: pointer; box-shadow: var(--sombra-reposo);
  transition: box-shadow var(--dur-rapida) var(--ease-entra), transform var(--dur-rapida) var(--ease-entra), border-color var(--dur-rapida) var(--ease-entra);
}
.chip:hover { box-shadow: var(--sombra-hover); border-color: var(--color-acento-hover); }
.chip:active { transform: scale(0.97); }
.chip-valor { font-size: 1.2rem; font-weight: 700; font-variant-numeric: tabular-nums; }
.chip-etiqueta { font-size: 0.8rem; color: var(--color-texto-secundario); }
```

- [ ] **Step 3: Update the chip markup in `render.js` to use the new two-line structure**

In `panel/js/render.js`, `renderResumen`, replace the `.chips` block:

```javascript
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose">Alto: ${clasificaciones.alto}</button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose">Medio: ${clasificaciones.medio}</button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose">Bajo: ${clasificaciones.bajo}</button>
      <button class="chip badge-vencida_abierta" data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose">${atraso.vencidas.cantidad} vencidas sin cerrar${atraso.vencidas.promedioDias !== null ? ` · ${atraso.vencidas.promedioDias} d prom.` : ""}</button>
      <button class="chip badge-cumplida_tarde" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde" data-filtro-tab="desglose">${atraso.cumplidasTarde.cantidad} cumplidas con atraso${atraso.cumplidasTarde.promedioDias !== null ? ` · ${atraso.cumplidasTarde.promedioDias} d prom.` : ""}</button>
    </div>
```

with:

```javascript
    <div class="chips">
      <button class="chip badge-alto" data-filtro-campo="clasificacion" data-filtro-valor="alto" data-filtro-tab="desglose"><span class="chip-valor">${clasificaciones.alto}</span><span class="chip-etiqueta">Alto</span></button>
      <button class="chip badge-medio" data-filtro-campo="clasificacion" data-filtro-valor="medio" data-filtro-tab="desglose"><span class="chip-valor">${clasificaciones.medio}</span><span class="chip-etiqueta">Medio</span></button>
      <button class="chip badge-bajo" data-filtro-campo="clasificacion" data-filtro-valor="bajo" data-filtro-tab="desglose"><span class="chip-valor">${clasificaciones.bajo}</span><span class="chip-etiqueta">Bajo</span></button>
      <button class="chip badge-vencida_abierta" data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose"><span class="chip-valor">${atraso.vencidas.cantidad}</span><span class="chip-etiqueta">Vencidas sin cerrar${atraso.vencidas.promedioDias !== null ? ` · ${atraso.vencidas.promedioDias} d prom.` : ""}</span></button>
      <button class="chip badge-cumplida_tarde" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde" data-filtro-tab="desglose"><span class="chip-valor">${atraso.cumplidasTarde.cantidad}</span><span class="chip-etiqueta">Cumplidas con atraso${atraso.cumplidasTarde.promedioDias !== null ? ` · ${atraso.cumplidasTarde.promedioDias} d prom.` : ""}</span></button>
    </div>
```

- [ ] **Step 4: Add bar tooltip CSS and stagger keyframes**

Find `.barra-clickeable { cursor: pointer; border-radius: 6px; padding: 4px; }` and add directly after it:

```css
[data-tooltip] { position: relative; }
[data-tooltip]:hover::after, [data-tooltip]:focus-visible::after {
  content: attr(data-tooltip);
  position: absolute; left: 50%; bottom: 100%; transform: translateX(-50%) translateY(-6px);
  background: var(--color-texto); color: var(--color-bg-card); font-size: 0.8rem; font-weight: 500;
  padding: 4px 8px; border-radius: 6px; white-space: nowrap; z-index: 20;
  box-shadow: var(--sombra-flotante); pointer-events: none;
}
```

Find `.barra-relleno { height: 100%; border-radius: 4px; transition: width 0.4s ease; }` and replace with:

```css
.barra-relleno {
  height: 100%; border-radius: 4px; transition: width var(--dur-media) var(--ease-entra);
  animation: barra-entrar var(--dur-media) var(--ease-entra) both;
  animation-delay: calc(var(--i, 0) * 30ms);
}
@keyframes barra-entrar { from { width: 0 !important; } }
```

Note: the `from { width: 0 !important; }` combined with the element's own inline `style="width: X%"` (set by `barraHorizontalHTML`) means the animation only overrides the *starting* keyframe, letting the inline style act as the implicit `to` state — this is why `!important` is scoped only to the `from` keyframe (keyframe declarations are exempt from the usual `!important` cascade concerns since they only apply during the animation's active frame range).

Do the same for `.barra-vertical-relleno`: find `.barra-vertical-relleno { width: 100%; border-radius: 4px 4px 0 0; transition: height 0.4s ease; }` and replace with:

```css
.barra-vertical-relleno {
  width: 100%; border-radius: 4px 4px 0 0; transition: height var(--dur-media) var(--ease-entra);
  animation: barra-vertical-entrar var(--dur-media) var(--ease-entra) both;
  animation-delay: calc(var(--i, 0) * 30ms);
}
@keyframes barra-vertical-entrar { from { height: 0 !important; } }
```

- [ ] **Step 4b: Add a subtle gradient fill to the bar colors**

Find the four color rules (`.barra-alto, .donut-relleno.donut-alto { ... }` etc.) and replace all four `background:` declarations to layer a subtle top-to-bottom gradient over the same solid color (so the `stroke:` used by the donut is untouched, only `background` changes):

```css
.barra-alto, .donut-relleno.donut-alto { background: linear-gradient(180deg, color-mix(in srgb, var(--color-alto) 85%, white 15%), var(--color-alto)); stroke: var(--color-alto); }
.barra-medio, .donut-relleno.donut-medio { background: linear-gradient(180deg, color-mix(in srgb, var(--color-medio) 85%, white 15%), var(--color-medio)); stroke: var(--color-medio); }
.barra-bajo, .donut-relleno.donut-bajo { background: linear-gradient(180deg, color-mix(in srgb, var(--color-bajo) 85%, white 15%), var(--color-bajo)); stroke: var(--color-bajo); }
.barra-sin_datos, .donut-relleno.donut-sin_datos { background: linear-gradient(180deg, color-mix(in srgb, var(--color-sin-datos) 85%, white 15%), var(--color-sin-datos)); stroke: var(--color-sin-datos); }
.barra-accent { background: linear-gradient(180deg, color-mix(in srgb, var(--color-acento) 85%, white 15%), var(--color-acento)); }
```

Note: `.donut-relleno` only uses `stroke` (SVG), never `background` — the gradient addition to `background` here is inert for the donut ring and only visually affects `.barra-*`/`.barra-accent` (the horizontal/vertical bar fills), which is the intent.

- [ ] **Step 5: Run the full test suite**

```bash
cd panel && npm test
```

Expected: all tests PASS (this task is CSS + one markup change in `render.js` that doesn't alter any tested function signature or output structure the tests assert on — confirm by re-reading `charts.test.js` assertions against `barraHorizontalHTML`/`donutSVG`, none assert on `.chips` markup).

- [ ] **Step 6: Manual verification**

In the browser: hover over any sucursal/desglose/ranking bar and confirm a tooltip with exact counts appears above it; change a filter and confirm bars animate their width in with a slight stagger (top bar first, each subsequent bar ~30ms later); confirm chips show a two-line stat-card look and press with a slight scale-down.

- [ ] **Step 7: Commit**

```bash
git add panel/styles.css panel/js/render.js
git commit -m "style: donut depth, stat-card chips, bar tooltips and staggered entrance animation"
```

---

## Task 11: `styles.css` — tables, skeleton shimmer, and expandable-row animation

**Files:**
- Modify: `panel/styles.css` (`table`/`th`/`td` rules, `.skeleton-bloque`, new `.fila-expandible` rules)

**Interfaces:**
- Consumes: tokens from Task 1; `.fila-expandible`/`.fila-expandible-inner` markup from Task 6.
- Produces: nothing consumed elsewhere (terminal visual task).

- [ ] **Step 1: Add sticky table header and zebra striping**

Find `.tabla-scroll { overflow-x: auto; }` and the `table`/`th, td` rules right after it, replace with:

```css
.tabla-scroll { overflow-x: auto; max-height: 70vh; overflow-y: auto; }
table { border-collapse: collapse; width: 100%; }
th, td { padding: 8px 10px; border-bottom: 1px solid var(--color-borde); text-align: left; }
thead th { position: sticky; top: 0; background: var(--color-bg-card); z-index: 1; }
tbody tr:nth-child(even) { background: color-mix(in srgb, var(--color-bg) 60%, transparent); }
```

- [ ] **Step 2: Animate the sort-arrow indicator**

Find `th[data-orden] { cursor: pointer; user-select: none; }` and `th[data-orden]:hover { color: var(--color-acento); }`, replace with:

```css
th[data-orden] { cursor: pointer; user-select: none; transition: color var(--dur-rapida) var(--ease-entra); }
th[data-orden]:hover { color: var(--color-acento); }
```

(The arrow character itself is already conditionally rendered by `encabezadoOrdenable` in `render.js` — no markup change needed; the transition here only smooths the header's own color change, which was already instant before.)

- [ ] **Step 3: Add the animated expand for períodos rows**

Add near the existing `.periodos-scroll` rule:

```css
.fila-expandible { display: grid; grid-template-rows: 1fr; animation: fila-expandir var(--dur-media) var(--ease-entra); }
.fila-expandible-inner { overflow: hidden; min-height: 0; }
@keyframes fila-expandir { from { grid-template-rows: 0fr; } }
```

- [ ] **Step 4: Replace the skeleton pulse with a shimmer**

Replace:

```css
.skeleton-bloque {
  height: 80px; border-radius: var(--radio-card); background: var(--color-borde);
  animation: skeleton-pulso 1.2s ease-in-out infinite;
}
@keyframes skeleton-pulso { 0%, 100% { opacity: 0.6; } 50% { opacity: 1; } }
```

with:

```css
.skeleton-bloque {
  height: 80px; border-radius: var(--radio-card);
  background: linear-gradient(100deg, var(--color-borde) 30%, var(--color-bg-card) 50%, var(--color-borde) 70%);
  background-size: 200% 100%;
  animation: skeleton-shimmer 1.4s ease-in-out infinite;
}
@keyframes skeleton-shimmer { 0% { background-position: 200% 0; } 100% { background-position: -200% 0; } }
```

- [ ] **Step 5: Run the full test suite**

```bash
cd panel && npm test
```

Expected: all tests PASS (pure CSS task, no JS touched).

- [ ] **Step 6: Manual verification**

In the browser: expand a código row's sucursal detail, then click a sucursal row to expand its períodos — confirm the períodos panel grows open smoothly instead of snapping in; scroll a long table (Anomalías detail with many rows, or resize the window to force a shorter `.tabla-scroll`) and confirm the header stays pinned; reload the page and confirm the loading skeleton shows a shimmer sweep instead of a flat pulse.

- [ ] **Step 7: Commit**

```bash
git add panel/styles.css
git commit -m "style: sticky table header, zebra striping, animated period-row expand, skeleton shimmer"
```

---

## Task 12: Final integration pass

**Files:** none (verification only)

- [ ] **Step 1: Run the full automated test suite one more time**

```bash
cd panel && npm test
```

Expected: all tests PASS (should already be true after every prior task, this is the final confirmation).

- [ ] **Step 2: Full manual checklist in the browser**

Run the panel locally (`cd panel && npx vercel dev`, or a static server per Task 8 Step 5, with a real or mocked `/api/snapshot` response). Walk through:

- [ ] Light mode: header/tabs/chips/bars/tables all readable, no low-contrast text.
- [ ] Dark mode (toggle OS theme or devtools emulation): same check — colors must not have been tuned only for light mode.
- [ ] 375px width (devtools responsive mode): filters collapse into the "Filtros" disclosure, no horizontal overflow anywhere, tables scroll horizontally inside `.tabla-scroll` only (not the whole page).
- [ ] 1440px width: header/tabs/content look intentional, not stretched awkwardly.
- [ ] Keyboard-only pass: Tab through header filters → tabs → chips → bars → table headers → expandable rows; every interactive element shows a visible focus ring; Enter/Space activate `role="button"` elements (bars, expand rows).
- [ ] `prefers-reduced-motion: reduce` enabled at the OS level: no sliding tab indicator animation, no bar stagger, no donut count-up, no tab fade, skeleton shimmer static — but all content is still fully visible and functional.
- [ ] Filter interactions: change empresa/sucursal, toggle mes/año, apply a chip filter, clear it, sort a table column both directions, search in Desglose and Anomalías (confirm focus + cursor position is retained while typing, matching pre-existing behavior) — nothing regresses from before this feature.
- [ ] Download CSV button still works.

- [ ] **Step 3: Fix anything found in Step 2 before proceeding**

If any check fails, identify the specific task above whose CSS/JS is responsible, fix it there, re-run `npm test`, and re-verify the specific failing check in the browser.

- [ ] **Step 4: Final commit (only if Step 3 required fixes)**

```bash
git add -A
git commit -m "fix: address issues found in panel redesign integration pass"
```

If Step 2 passed with no fixes needed, skip this commit — the feature is already fully committed task-by-task.
