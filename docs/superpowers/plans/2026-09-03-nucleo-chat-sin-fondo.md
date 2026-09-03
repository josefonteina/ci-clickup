# Núcleo de chat sin fondo Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Mostrar el núcleo orbital del chat a escala completa, sin disco azul visible, conservando un área de clic de 56 × 56 px.

**Architecture:** `panel/styles.css` conservará el botón como contenedor fijo, pero su superficie y sombra serán transparentes. `panel/index.html` hará que el SVG ocupe los 56 px del contenedor; las capas SVG y las animaciones existentes se preservan. Una prueba estática asegura las dimensiones, transparencia y accesibilidad.

**Tech Stack:** HTML con SVG inline, CSS, Node.js `node:test`.

## Global Constraints

- `#chat-burbuja` conserva una caja de clic de 56 × 56 px y su posición actual.
- El botón no muestra fondo azul ni sombra en reposo, hover o foco.
- El SVG usa 56 × 56 px visuales y mantiene `aria-hidden="true"`.
- El `aria-label`, el comportamiento de abrir/cerrar y las animaciones de movimiento reducido no cambian.

---

### Task 1: Núcleo a escala completa sin disco

**Files:**
- Modify: `panel/js/styles.test.js`
- Modify: `panel/styles.css:515-555`
- Modify: `panel/index.html:169-188`

**Interfaces:**
- Consumes: `.chat-burbuja`, `.chat-nucleo` y los keyframes existentes.
- Produces: Botón transparente de 56 px con SVG de núcleo de 56 px y contratos estáticos contra regresiones visuales.

- [ ] **Step 1: Write the failing test**

Agregar al final de `panel/js/styles.test.js`:

```js
test("el núcleo del chat ocupa el botón transparente completo", () => {
  const boton = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));
  const estilosBoton = bloque(".chat-burbuja");
  assert.match(estilosBoton, /width:\s*56px/);
  assert.match(estilosBoton, /height:\s*56px/);
  assert.match(estilosBoton, /background:\s*transparent/);
  assert.match(estilosBoton, /box-shadow:\s*none/);
  assert.match(boton, /<svg class="chat-nucleo" width="56" height="56"/);
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- js/styles.test.js`

Expected: FAIL en `el núcleo del chat ocupa el botón transparente completo`, porque el botón aún usa color y sombra, y el SVG mide 24 px.

- [ ] **Step 3: Write minimal implementation**

Modificar el bloque `.chat-burbuja` en `panel/styles.css` y la regla hover:

```css
.chat-burbuja {
  background: transparent;
  box-shadow: none;
}
.chat-burbuja:hover { background: transparent; }
```

En `panel/index.html`, cambiar solamente la apertura del SVG del chat:

```html
<svg class="chat-nucleo" width="56" height="56" viewBox="0 0 24 24" aria-hidden="true">
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- js/styles.test.js`

Expected: PASS; la prueba nueva y las existentes finalizan sin fallos.

- [ ] **Step 5: Run complete suite**

Run: `npm test`

Expected: PASS con cero fallos en todas las pruebas de `panel/js/**/*.test.js`.

- [ ] **Step 6: Commit**

```bash
git add panel/index.html panel/styles.css panel/js/styles.test.js
git commit -m "feat(panel): ampliar nucleo del chat sin fondo"
```
