// Invariantes de styles.css que no se pueden verificar sin navegador pero si leyendo el archivo.
// Mismo criterio que tests/test_panel_chat.py, que lee VENTANAS de state.js para que el prompt
// no se desincronice del panel.
//
// Nacio de un bug real (2026-09-02): el dropdown de sucursales quedo ilegible en los DOS temas
// porque declaraba `background` sin `color`. #app-header declara
// `color: var(--color-acento-texto)`, asi que cualquier popover que se cuelgue de ahi hereda ese
// color -- blanco sobre blanco en tema claro, casi negro sobre azul oscuro en tema oscuro.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const CSS = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8");

// Devuelve el cuerpo de la primera regla con ese selector exacto.
function bloque(selector) {
  const i = CSS.indexOf(`${selector} {`);
  assert.notEqual(i, -1, `no encontre la regla "${selector}" en styles.css`);
  const desde = CSS.indexOf("{", i);
  const hasta = CSS.indexOf("}", desde);
  return CSS.slice(desde + 1, hasta);
}

// Los popovers que viven dentro de #app-header. Si se agrega otro, sumarlo aca.
const POPOVERS_DEL_ENCABEZADO = [".multiselect-panel"];

for (const selector of POPOVERS_DEL_ENCABEZADO) {
  test(`${selector}: declara 'color' junto con 'background' (vive dentro de #app-header)`, () => {
    const reglas = bloque(selector);
    assert.match(reglas, /background:/, "deberia declarar su propio fondo");
    assert.match(
      reglas,
      /(^|[;\s])color:/,
      "sin 'color' propio hereda el --color-acento-texto del encabezado y queda ilegible en los dos temas",
    );
  });
}

// Contenedores que acomodan una fila de controles. Tienen que declarar su propio `display`: si
// dependen de que sus hijos sean inline (como .grupo-control, que no tenia ninguna regla y se
// veia bien solo porque sus hijos eran <select>), meter un solo hijo block los parte en varias
// lineas -- y no hay error en ningun lado.
const FILAS_DE_CONTROLES = [".grupo-control", ".periodo-control", ".header-fila", ".header-acciones"];

for (const selector of FILAS_DE_CONTROLES) {
  test(`${selector}: declara su propio display flex (no depende de que sus hijos sean inline)`, () => {
    assert.match(
      bloque(selector),
      /display:\s*(inline-)?flex/,
      `sin display propio, un hijo block parte la fila en dos lineas sin ningun error`,
    );
  });
}

// El atributo hidden del navegador tiene display:none como estilo de user-agent, y los estilos
// de autor le ganan SIEMPRE sin importar la especificidad. Cualquier regla que le ponga un
// display distinto de none a un elemento que se oculta con [hidden] necesita su propia regla
// [hidden] { display: none } o el elemento no se oculta nunca (ver el bug de .skeleton).
const OCULTABLES_CON_DISPLAY_PROPIO = [".multiselect-panel", ".multiselect-opcion"];

for (const selector of OCULTABLES_CON_DISPLAY_PROPIO) {
  test(`${selector}: tiene regla [hidden] explicita (el display de autor le gana al del user-agent)`, () => {
    assert.match(
      CSS,
      new RegExp(`\\${selector}\\[hidden\\]\\s*\\{[^}]*display:\\s*none`),
      `falta "${selector}[hidden] { display: none }"`,
    );
  });
}

// Task 11: entrada del donut (draw-on) y guards que la acompanan.
test("el donut tiene animacion de entrada", () => {
  assert.match(CSS, /@keyframes donut-dibujar/);
  assert.match(CSS, /animation:\s*donut-dibujar/);
});

test("la paleta oscura sigue declarada en los dos lugares (media y data-theme)", () => {
  assert.ok(CSS.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(CSS.includes(':root[data-theme="oscuro"]'));
});

test("lo nuevo se imprime en blanco y negro", () => {
  const print = CSS.slice(CSS.indexOf("@media print"));
  for (const sel of [".tira-celda", ".histo-barra", ".barra-objetivo", ".sparkline-objetivo"]) {
    assert.ok(print.includes(sel), `${sel} no tiene regla de print`);
  }
});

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

test("el botón de chat contiene el SVG de núcleo orbital accesible", () => {
  const boton = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));
  assert.match(boton, /aria-label="Abrir chat del panel"/);
  assert.match(boton, /<svg class="chat-nucleo"[^>]*aria-hidden="true"/);
  assert.match(boton, /<linearGradient id="chat-nucleo-degradado"/);
  assert.match(boton, /class="chat-nucleo-centro"/);
  assert.equal((boton.match(/class="chat-nucleo-orbita(?:\s|")/g) ?? []).length, 2);
  assert.equal((boton.match(/chat-nucleo-particula/g) ?? []).length, 3);
});

test("el núcleo del chat ocupa el botón transparente completo", () => {
  const boton = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));
  const estilosBoton = bloque(".chat-burbuja");
  assert.match(estilosBoton, /width:\s*56px/);
  assert.match(estilosBoton, /height:\s*56px/);
  assert.match(estilosBoton, /background:\s*transparent/);
  assert.match(estilosBoton, /box-shadow:\s*none/);
  assert.match(boton, /<svg class="chat-nucleo" width="56" height="56"/);
});
