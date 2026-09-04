# Ícono de chat como núcleo animado Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Sustituir el ícono de burbuja del chat por un núcleo orbital animado cian/violeta, accesible y respetuoso de la preferencia de movimiento reducido.

**Architecture:** El marcado del botón conservará su ID, etiqueta y comportamiento, reemplazando solamente el contenido del SVG por capas semánticamente aisladas: halo, núcleo, órbitas y partículas. `styles.css` aplicará color y animaciones exclusivamente a esas clases, sin JavaScript ni dependencias externas. Un test estático verificará los contratos CSS relevantes.

**Tech Stack:** HTML con SVG inline, CSS (keyframes y media query), Node.js `node:test`.

## Global Constraints

- Mantener `#chat-burbuja`, `aria-label="Abrir chat del panel"` y `aria-expanded` sin cambios.
- El SVG permanece con `aria-hidden="true"` y usa solo SVG/CSS estándares, sin recursos externos.
- El aspecto energético usa cian/violeta y conserva el espacio de 24 × 24 del icono actual.
- En `prefers-reduced-motion: reduce` no debe ejecutarse ninguna animación nueva.
- No modificar JavaScript ni la mecánica de abrir/cerrar el chat.

---

### Task 1: Contrato de estilos del núcleo

**Files:**
- Modify: `panel/js/styles.test.js`
- Modify: `panel/styles.css:515-533`

**Interfaces:**
- Consumes: `CSS`, la cadena de `panel/styles.css` leída por el test existente.
- Produces: Selectores `.chat-nucleo`, `.chat-nucleo-orbita`, keyframes `chat-nucleo-pulso` y `chat-nucleo-giro`, y una regla de movimiento reducido para esas clases.

- [ ] **Step 1: Write the failing test**

Agregar al final de `panel/js/styles.test.js`:

```js
test("el núcleo del chat tiene animación y respeta movimiento reducido", () => {
  assert.match(CSS, /\.chat-nucleo\s*\{/);
  assert.match(CSS, /\.chat-nucleo-orbita\s*\{/);
  assert.match(CSS, /@keyframes chat-nucleo-pulso/);
  assert.match(CSS, /@keyframes chat-nucleo-giro/);
  assert.match(
    CSS,
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.chat-nucleo[^{]*\{[^}]*animation:\s*none/s,
  );
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- js/styles.test.js`

Expected: FAIL in `el núcleo del chat tiene animación y respeta movimiento reducido`, porque los selectores y keyframes aún no existen.

- [ ] **Step 3: Write minimal implementation**

En `panel/styles.css`, después de `.chat-burbuja:hover`, agregar las reglas exactas:

```css
.chat-nucleo { overflow: visible; filter: drop-shadow(0 0 5px #40e6ff); }
.chat-nucleo-centro { animation: chat-nucleo-pulso 2.4s ease-in-out infinite; transform-origin: center; }
.chat-nucleo-orbita { transform-origin: center; animation: chat-nucleo-giro 5s linear infinite; }
.chat-nucleo-orbita--inversa { animation-direction: reverse; animation-duration: 3.6s; }
.chat-nucleo-particula { animation: chat-nucleo-pulso 1.8s ease-in-out infinite; }
.chat-burbuja:hover .chat-nucleo,
.chat-burbuja:focus-visible .chat-nucleo { filter: drop-shadow(0 0 9px #a855f7) drop-shadow(0 0 4px #40e6ff); }
@keyframes chat-nucleo-pulso { 50% { opacity: .72; transform: scale(1.12); } }
@keyframes chat-nucleo-giro { to { transform: rotate(360deg); } }
@media (prefers-reduced-motion: reduce) {
  .chat-nucleo-centro, .chat-nucleo-orbita, .chat-nucleo-particula { animation: none; }
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- js/styles.test.js`

Expected: PASS; el nuevo test y los invariantes existentes finalizan sin fallos.

- [ ] **Step 5: Commit**

```bash
git add panel/js/styles.test.js panel/styles.css
git commit -m "feat(panel): animar nucleo del icono de chat"
```

### Task 2: Composición SVG accesible del núcleo

**Files:**
- Modify: `panel/index.html:169-173`
- Test: `panel/js/styles.test.js` (suite completa como regresión de estilos)

**Interfaces:**
- Consumes: Las clases CSS de Task 1.
- Produces: Un SVG de 24 × 24 con `class="chat-nucleo"`, degradado cian/violeta, un núcleo, dos órbitas y tres partículas.

- [ ] **Step 1: Write the failing test**

Agregar en `panel/js/styles.test.js` la comprobación estática del marcado:

```js
const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");

test("el botón de chat contiene el SVG de núcleo orbital accesible", () => {
  const boton = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));
  assert.match(boton, /aria-label="Abrir chat del panel"/);
  assert.match(boton, /<svg class="chat-nucleo"[^>]*aria-hidden="true"/);
  assert.match(boton, /<linearGradient id="chat-nucleo-degradado"/);
  assert.match(boton, /class="chat-nucleo-centro"/);
  assert.equal((boton.match(/class="chat-nucleo-orbita(?:\s|")/g) ?? []).length, 2);
  assert.equal((boton.match(/chat-nucleo-particula/g) ?? []).length, 3);
});
```

Cambiar el import existente para incluir `readFileSync`:

```js
import { readFileSync } from "node:fs";
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- js/styles.test.js`

Expected: FAIL en `el botón de chat contiene el SVG de núcleo orbital accesible`, porque el HTML aún contiene el icono de burbuja.

- [ ] **Step 3: Write minimal implementation**

Reemplazar el SVG dentro de `#chat-burbuja` por:

```html
<svg class="chat-nucleo" width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
  <defs>
    <linearGradient id="chat-nucleo-degradado" x1="4" y1="4" x2="20" y2="20">
      <stop offset="0" stop-color="#40e6ff" />
      <stop offset="1" stop-color="#a855f7" />
    </linearGradient>
  </defs>
  <circle cx="12" cy="12" r="5.5" fill="url(#chat-nucleo-degradado)" opacity=".24" />
  <circle class="chat-nucleo-centro" cx="12" cy="12" r="3.1" fill="url(#chat-nucleo-degradado)" />
  <g class="chat-nucleo-orbita"><ellipse cx="12" cy="12" rx="9" ry="3.6" fill="none" stroke="#77efff" stroke-width="1" /></g>
  <g class="chat-nucleo-orbita chat-nucleo-orbita--inversa"><ellipse cx="12" cy="12" rx="3.8" ry="9" fill="none" stroke="#c084fc" stroke-width="1" /></g>
  <circle class="chat-nucleo-particula" cx="20.5" cy="12" r="1" fill="#d8fbff" />
  <circle class="chat-nucleo-particula" cx="12" cy="3" r=".8" fill="#e9d5ff" />
  <circle class="chat-nucleo-particula" cx="5" cy="16" r=".7" fill="#d8fbff" />
</svg>
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- js/styles.test.js`

Expected: PASS; tanto el contrato CSS como el marcado del icono se encuentran en los archivos del panel.

- [ ] **Step 5: Commit**

```bash
git add panel/index.html panel/js/styles.test.js
git commit -m "feat(panel): usar nucleo orbital en chat"
```

### Task 3: Verificación integrada y visual

**Files:**
- Verify: `panel/index.html`
- Verify: `panel/styles.css`
- Verify: `panel/js/styles.test.js`

**Interfaces:**
- Consumes: El icono SVG de Task 2 y las animaciones CSS de Task 1.
- Produces: Evidencia de que las pruebas del panel y la revisión visual cumplen la especificación.

- [ ] **Step 1: Run the complete automated suite**

Run: `npm test`

Expected: PASS con cero fallos en todas las pruebas de `panel/js/**/*.test.js`.

- [ ] **Step 2: Start local QA server**

Run: `npm run dev`

Expected: Mensaje `Panel de QA en http://localhost:4321`.

- [ ] **Step 3: Perform visual and accessibility check**

Abrir `http://localhost:4321`, iniciar sesión con cualquier contraseña (el servidor QA lo permite), y verificar:

```text
- El botón sigue en la esquina inferior derecha, con 56 px por lado.
- El núcleo cian/violeta muestra pulso y órbitas con giro diferenciado.
- Hover y foco visible intensifican el halo sin desplazar el botón.
- Al activar “reducir movimiento” en el sistema, núcleo, partículas y órbitas quedan estáticos.
- Click en el botón abre el chat y cerrar conserva su comportamiento actual.
```

- [ ] **Step 4: Commit verification-only changes if needed**

No crear commit si no hubo cambios. Si la revisión obliga a una corrección, aplicar primero una prueba que falle, luego el ajuste mínimo, ejecutar `npm test`, y crear un commit `fix(panel): ajustar nucleo del chat` que incluya el test y la corrección.
