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

test("la paleta oscura sigue declarada en los dos lugares (media y data-theme)", () => {
  assert.ok(CSS.includes('@media (prefers-color-scheme: dark)'));
  assert.ok(CSS.includes(':root[data-theme="oscuro"]'));
});

test("lo nuevo se imprime en blanco y negro", () => {
  const print = CSS.slice(CSS.indexOf("@media print"));
  for (const sel of [".tira-celda", ".histo-barra", ".barra-objetivo", ".mini-barra", ".cambio-punto", ".ritmo-linea--cumplidas"]) {
    assert.ok(print.includes(sel), `${sel} no tiene regla de print`);
  }
});

test(".tiles no fija el numero de columnas: se adapta a cuantos tiles haya", () => {
  // Con `repeat(4, 1fr)` el quinto tile de Ejecutivo y Calidad caia solo a una segunda fila.
  // Un numero fijo vuelve a partir la fila en cuanto una pestaña gane o pierda un tile.
  const reglas = bloque(".tiles");
  assert.match(reglas, /grid-template-columns:\s*repeat\(auto-fit,/);
  assert.doesNotMatch(reglas, /repeat\(\d+,/);
});

test(".chips (Resumen) se reparte el ancho igual que .tiles, no queda amontonado a la izquierda", () => {
  const reglas = bloque(".chips");
  assert.match(reglas, /display:\s*grid/);
  assert.match(reglas, /grid-template-columns:\s*repeat\(auto-fit,/);
  assert.doesNotMatch(reglas, /repeat\(\d+,/);
});

const BOTON = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));

test("el botón del chat dice que es un asistente IA, con texto visible", () => {
  // Con un icono solo (el globo de plasma, quitado el 2026-09-23) nadie que no conociera el
  // panel sabia que era un chat. El texto visible es tambien el nombre accesible.
  assert.match(BOTON, /<svg class="chat-burbuja-icono"[^>]*aria-hidden="true"/);
  assert.match(BOTON, /<\/svg><span class="chat-burbuja-texto">Asistente IA</);
  assert.match(BOTON, /aria-expanded="false"/);
  assert.match(HTML, /class="chat-aviso">Respuestas generadas por IA/);
  // Ya no hay icono aparte ni etiqueta aparte: que no vuelvan a medias.
  assert.doesNotMatch(HTML + CSS, /chat-nucleo|chat-etiqueta/);
  // Es el unico acceso al chat: no se esconde en celular.
  assert.doesNotMatch(CSS, /\.chat-burbuja\s*\{\s*display:\s*none/);
});

test("la luz del borde del botón del chat gira y se frena con movimiento reducido", () => {
  // El angulo tiene que estar registrado con @property o no se interpola y salta de golpe.
  assert.match(CSS, /@property --chat-giro\s*\{[^}]*syntax:\s*"<angle>"/);
  assert.match(bloque(".chat-burbuja"), /conic-gradient\(from var\(--chat-giro\)/);
  assert.match(bloque(".chat-burbuja"), /animation:\s*chat-giro/);
  // Quieto en reposo, se enciende y gira al pasar el puntero (2026-09-24). La luz aparece con
  // transicion solo si --chat-luz esta registrada: un gradiente no se transiciona.
  assert.match(bloque(".chat-burbuja"), /animation:[^;]*paused/);
  assert.match(CSS, /@property --chat-luz\s*\{[^}]*syntax:\s*"<percentage>"/);
  assert.match(CSS, /\.chat-burbuja:hover,[^{]*\{[^}]*--chat-luz:\s*100%[^}]*animation-play-state:\s*running/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.chat-burbuja\s*\{\s*animation:\s*none/);
  // Area tactil minima.
  assert.match(bloque(".chat-burbuja"), /height:\s*44px/);
});

test("la paleta de la luz vive en los 4 bloques de tema", () => {
  // En el riel el botón redefine la suya, igual en los dos temas: ese bloque no cuenta.
  const temas = CSS.slice(0, CSS.indexOf("Diseño vigente"));
  for (const token of ["--chat-brillo", "--chat-plasma", "--chat-glow"]) {
    assert.equal((temas.match(new RegExp(`${token}:`, "g")) ?? []).length, 4, `${token} no está en los 4 bloques de tema`);
  }
  // El panel abierto del chat tiene colores propios para no confundirse con las tarjetas de atras.
  for (const token of ["--chat-fondo", "--chat-borde", "--chat-cabecera", "--chat-cabecera-texto"]) {
    assert.equal((CSS.match(new RegExp(`${token}:`, "g")) ?? []).length, 4, `${token} no está en los 4 bloques de tema`);
  }
  assert.match(bloque(".chat-panel"), /background:\s*var\(--chat-fondo\)/);
  // Nombres de paletas anteriores que no deben volver.
  assert.doesNotMatch(CSS, /--chat-cian|--chat-violeta|--chat-profundo/);
});

test("en escritorio el chat vive en el riel y con ancho de sobra no tapa los datos", () => {
  const riel = CSS.slice(CSS.indexOf("Asistente: última pieza del riel"));
  assert.match(riel, /\.chat-panel\s*\{[^}]*left:\s*var\(--riel-ancho\)/);
  assert.match(riel, /#dashboard:has\(\.chat-panel--visible\)[^{]*\{\s*margin-left:\s*var\(--chat-ancho\)/);
  // Antes de <main>: con Tab se llega al asistente sin recorrer todos los datos.
  assert.ok(HTML.indexOf('id="chat-burbuja"') < HTML.indexOf("<main"));
});

test("las pestañas se desplazan en su propia fila y no agrandan la página", () => {
  // Bug real (2026-09-23): a 390px la fila de pestañas media 758px, agrandaba la pagina entera y
  // en el celular el boton flotante del chat quedaba fuera de la pantalla.
  assert.match(CSS, /\.tabs-lista\s*\{[^}]*overflow-x:\s*auto/);
  assert.match(CSS, /#tabs button\s*\{[^}]*flex-shrink:\s*0/);
  // Con overflow en la fila, un indicador en bottom:-1px queda recortado.
  assert.doesNotMatch(bloque("#tabs-indicador"), /bottom:\s*-/);
});

test(".rankings-encabezado deja la nota y el toggle en la misma linea", () => {
  const reglas = bloque(".rankings-encabezado");
  assert.match(reglas, /display:\s*flex/);
  assert.match(reglas, /justify-content:\s*space-between/);
  // Sin wrap, el toggle se sale de la pantalla en el ancho de un celular.
  assert.match(reglas, /flex-wrap:\s*wrap/);
});

test("una tabla seguida de otro contenido no se monta sobre él", () => {
  // Bug real (2026-12-23): en Magnitud el margen negativo dejaba un título sobre la última fila.
  assert.match(CSS, /\.panel > \.tabla-scroll:not\(:last-child\)\s*\{\s*margin-bottom:\s*\d/);
});
