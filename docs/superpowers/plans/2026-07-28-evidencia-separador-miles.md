# Evidencia con separador de miles — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `formatEvidencia` muestra los enteros grandes con separador de miles (ej. `3424209` → `"3.424.209"`), formato paraguayo, en vez del número plano actual.

**Architecture:** Reemplazar el cuerpo de `formatEvidencia` (`panel/js/charts.js`) por una llamada a `Intl.NumberFormat("es-PY")`, el mismo patrón ya usado en `render.js` para formatear fechas (`Intl.DateTimeFormat("es-PY", ...)`).

**Tech Stack:** JavaScript vanilla, `node --test` + `node:assert/strict`.

## Global Constraints

- No se toca `_normalizar_evidencia` ni `_evidencia_a_numero` (Python) — cambio puramente de presentación en el frontend.
- No se cambia la firma de `formatEvidencia(valor)` ni sus dos call sites (`panel/js/render.js:354`, `panel/js/export.js:48`).
- Todos los tests corren con `cd panel && node --test js/**/*.test.js`. Baseline antes de esta tarea: 119 tests, todos en verde.

---

### Task 1: `formatEvidencia` usa `Intl.NumberFormat("es-PY")`

**Files:**
- Modify: `panel/js/charts.js:13-17` (función `formatEvidencia`)
- Test: `panel/js/charts.test.js:8-19` (tests de `formatEvidencia`)

**Interfaces:**
- Consumes: nada nuevo.
- Produces: `formatEvidencia(valor: number|null|undefined) -> string` — misma firma que hoy; nada más en el plan la consume (single-task plan).

- [ ] **Step 1: Actualizar el test existente y agregar el caso nuevo**

En `panel/js/charts.test.js`, reemplazar el test de las líneas 8-10:
```js
test("formatEvidencia: entero se muestra tal cual, sin decimales", () => {
  assert.equal(formatEvidencia(5400), "5400");
});
```
por:
```js
test("formatEvidencia: entero se muestra con separador de miles (formato paraguayo)", () => {
  assert.equal(formatEvidencia(5400), "5.400");
});

test("formatEvidencia: entero de millones se muestra con separador de miles", () => {
  assert.equal(formatEvidencia(3424209), "3.424.209");
});
```

Los tests de las líneas 12-19 (`"decimal se muestra con coma..."`, `"null/undefined se muestran vacios"`) no cambian.

- [ ] **Step 2: Correr los tests y verificar que fallan**

Run: `cd panel && node --test js/charts.test.js`
Expected: FAIL — `formatEvidencia(5400)` sigue devolviendo `"5400"` (sin separador), y `formatEvidencia(3424209)` devuelve `"3424209"`, hasta que se implemente el Step 3.

- [ ] **Step 3: Reemplazar la implementación de `formatEvidencia`**

En `panel/js/charts.js`, reemplazar las líneas 13-17:
```js
export function formatEvidencia(valor) {
  if (valor === null || valor === undefined) return "";
  if (Number.isInteger(valor)) return String(valor);
  return String(valor).replace(".", ",");
}
```
por:
```js
export function formatEvidencia(valor) {
  if (valor === null || valor === undefined) return "";
  return new Intl.NumberFormat("es-PY").format(valor);
}
```

- [ ] **Step 4: Correr los tests y verificar que pasan**

Run: `cd panel && node --test js/charts.test.js`
Expected: PASS — todos los tests de `formatEvidencia`, incluido el caso nuevo.

- [ ] **Step 5: Correr toda la suite y confirmar que no se rompió nada más**

Run: `cd panel && node --test js/**/*.test.js`
Expected: PASS — 120 tests (119 previos + 1 nuevo), 0 fallas.

- [ ] **Step 6: Commit**

```bash
git add panel/js/charts.js panel/js/charts.test.js
git commit -m "feat: formatEvidencia muestra el separador de miles (formato paraguayo)"
```
