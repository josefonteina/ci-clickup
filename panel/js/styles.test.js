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

test(".tiles no fija el numero de columnas: se adapta a cuantos tiles haya", () => {
  // Con `repeat(4, 1fr)` el quinto tile de Ejecutivo y Calidad caia solo a una segunda fila.
  // Un numero fijo vuelve a partir la fila en cuanto una pestaña gane o pierda un tile.
  const reglas = bloque(".tiles");
  assert.match(reglas, /grid-template-columns:\s*repeat\(auto-fit,/);
  assert.doesNotMatch(reglas, /repeat\(\d+,/);
});

// El boton flotante del chat, una sola vez: lo miran varios tests.
const BOTON = HTML.slice(HTML.indexOf('id="chat-burbuja"'), HTML.indexOf('id="chat-panel"'));

test("el globo del chat tiene animación y respeta movimiento reducido", () => {
  assert.match(CSS, /\.chat-nucleo\s*\{/);
  assert.match(CSS, /\.chat-nucleo-set\s*\{/);
  assert.match(CSS, /@keyframes chat-nucleo-pulso/);
  assert.match(CSS, /@keyframes chat-nucleo-giro/);
  assert.match(CSS, /@keyframes chat-nucleo-onda/);
  assert.match(CSS, /@keyframes chat-nucleo-chispa/);
  assert.match(
    CSS,
    /@media \(prefers-reduced-motion: reduce\)\s*\{[\s\S]*\.chat-nucleo[^{]*\{[^}]*animation:\s*none/s,
  );
});

test("todas las capas animadas del núcleo se frenan con movimiento reducido", () => {
  // Hay tres bloques de reduced-motion en el archivo; interesa el del núcleo.
  const inicio = CSS.lastIndexOf("@media (prefers-reduced-motion: reduce)", CSS.indexOf(".chat-nucleo-centro, "));
  const reduce = CSS.slice(inicio, CSS.indexOf("}", CSS.indexOf("{", inicio + 40)));
  const frenadas = new Set(reduce.split("{")[1].split(",").map((x) => x.trim()));
  // Cualquier clase del nucleo con `animation:` propia tiene que estar en la lista de arriba.
  const animadas = [...CSS.matchAll(/^(\.chat-nucleo-[a-z-]+)\s*\{([^}]*)\}/gm)]
    .filter(([, , cuerpo]) => /animation:/.test(cuerpo)).map(([, sel]) => sel);
  assert.ok(animadas.length >= 5, `esperaba varias capas animadas, encontre ${animadas.length}`);
  for (const sel of animadas) assert.ok(frenadas.has(sel), `${sel} sigue animándose con reduced-motion`);
});

test("los filamentos van recortados contra la esfera y las ondas NO", () => {
  // El clip es lo que hace que los filamentos mueran exactamente en la cascara, como en un globo
  // de plasma real. Sin el, se escapan de la bola y el icono deja de ser un globo.
  assert.match(BOTON, /<clipPath id="chat-nucleo-recorte"/);
  const desde = BOTON.indexOf('clip-path="url(#chat-nucleo-recorte)"');
  assert.notEqual(desde, -1);
  const recortado = BOTON.slice(desde, BOTON.indexOf("</g>", BOTON.lastIndexOf("chat-nucleo-filamento")));
  assert.match(recortado, /chat-nucleo-filamento/);
  // Las ondas son las de AFUERA: si entraran al recorte desaparecerian, justo lo contrario.
  assert.doesNotMatch(recortado, /chat-nucleo-onda/);
  assert.ok(BOTON.indexOf("chat-nucleo-onda") < desde, "las ondas tienen que ir antes del recorte");
});

test("las ondas no se sincronizan entre sí: cada una con su duración", () => {
  // Con la misma duración los tres anillos salen en fila y parece un radar, no una fluctuación.
  const duraciones = new Set([bloque(".chat-nucleo-onda"), bloque(".chat-nucleo-onda--2"), bloque(".chat-nucleo-onda--3")]
    .map((b) => (b.match(/animation(?:-duration)?:[^;]*?([\d.]+)s/) ?? [])[1]));
  assert.equal(duraciones.size, 3);
});

test("el globo usa la paleta por tema, no colores fijos: se ve también en modo claro", () => {
  // Un azul que se ve bien en el tema oscuro casi no se ve sobre el fondo claro -- el bug que
  // motivó que el icono tenga tokens propios en vez de usar --color-acento directo, aunque la
  // paleta salga de esa misma familia: el icono necesita el gradiente invertido por tema.
  const chat = CSS.slice(CSS.indexOf(".chat-nucleo-stop-brillo"), CSS.indexOf(".chat-panel {"));
  assert.doesNotMatch(chat, /#[0-9a-f]{3,8}/i, "el globo no debe tener colores hardcodeados");
  for (const token of ["--chat-brillo", "--chat-plasma", "--chat-profundo", "--chat-glow"]) {
    // Los 4 lugares donde vive toda la paleta: :root, el @media dark y los dos [data-theme].
    assert.equal((CSS.match(new RegExp(`${token}:`, "g")) ?? []).length, 4, `${token} no está en los 4 bloques de tema`);
  }
  // Dos nombres que quedaron obsoletos al cambiar la paleta (cian cuando pasó a magenta,
  // violeta cuando pasó al azul del panel): ninguno debe volver.
  assert.doesNotMatch(CSS, /--chat-cian|--chat-violeta/);
});

test("el botón de chat es un globo de plasma: filamentos adentro, ondas afuera", () => {
  assert.match(BOTON, /aria-label="Abrir chat del panel"/);
  assert.match(BOTON, /<svg class="chat-nucleo"[^>]*aria-hidden="true"/);
  // Radial, no lineal: un degradado lineal pinta un disco plano en vez de una esfera.
  assert.match(BOTON, /<radialGradient id="chat-nucleo-degradado"/);
  assert.match(BOTON, /class="chat-nucleo-centro"/);
  assert.match(BOTON, /class="chat-nucleo-cascara"/);
  assert.equal((BOTON.match(/class="chat-nucleo-filamento"/g) ?? []).length, 8);
  assert.equal((BOTON.match(/class="chat-nucleo-set(?:\s|")/g) ?? []).length, 3);
  assert.equal((BOTON.match(/class="chat-nucleo-onda(?:\s|")/g) ?? []).length, 3);
  // Historial de lo que ya se probó y se descartó mirando el render, para no reintroducirlo:
  // órbitas con partículas (leía como átomo), reflejo especular (implica una luz externa, y el
  // globo emite la propia), y la corona de rayos con fulguraciones (el pedido cambió a un globo
  // contenido, con las ondas afuera).
  assert.doesNotMatch(BOTON, /chat-nucleo-orbita|chat-nucleo-particula|chat-nucleo-reflejo/);
  assert.doesNotMatch(BOTON, /chat-nucleo-rayo|chat-nucleo-fulguracion|chat-nucleo-lengua/);
});

test("el degradado abarca exactamente la esfera y su hotspot está centrado", () => {
  // Bug real: con r="76%" el stop del offset=1 cae en r=9,12 para un círculo de radio 6, así que
  // NUNCA se alcanza -- el borde se queda a dos tercios y el disco sale pastel en los dos temas.
  // Y descentrado (estuvo en cx=36% cy=32%) se lee como una esfera con una lámpara apuntándole.
  assert.match(BOTON, /<radialGradient id="chat-nucleo-degradado" cx="50%" cy="50%" r="50%">/);
});

test("los 8 filamentos parpadean cada uno a su ritmo", () => {
  const decimos = [...CSS.matchAll(/\.chat-nucleo-set--\d > path:nth-child\(\d\)\s*\{[^}]*--d:\s*([\d.]+)s/g)]
    .map(([, d]) => Math.round(Number(d) * 10));
  assert.equal(decimos.length, 8, "esperaba una duración propia por filamento");
  assert.equal(new Set(decimos).size, 8, "dos filamentos comparten duración: parpadean juntos");
  // Distintas no alcanza: 1,3s y 2,6s vuelven a coincidir cada 2,6s y el globo parpadea en bloque.
  // Por eso las 11 son primas en décimas de segundo -- no-múltiplos por construcción.
  const orden = [...decimos].sort((a, b) => a - b);
  for (let i = 0; i < orden.length; i++) {
    for (let j = i + 1; j < orden.length; j++) {
      assert.notEqual(orden[j] % orden[i], 0, `${orden[j] / 10}s es múltiplo de ${orden[i] / 10}s`);
    }
  }
});

test("el ángulo del filamento va horneado en el path, no en un transform", () => {
  // La única transform en juego adentro de la esfera es el giro del set. Si el filamento tuviera
  // su propio `transform`, el de CSS del set y el del atributo se pisarían entre sí.
  const paths = [...BOTON.matchAll(/<path class="chat-nucleo-filamento"[^>]*>/g)].map(([m]) => m);
  assert.equal(paths.length, 8);
  for (const p of paths) assert.doesNotMatch(p, /transform=/);
  assert.doesNotMatch(bloque(".chat-nucleo-filamento"), /transform/);
  // Cada filamento arranca cerca del centro (de ahí nace el plasma) y cruza r=6 para que el clip
  // lo corte en la cáscara: un tronco que no llegue al borde deja el globo con flecos cortos.
  for (const p of paths) {
    const [, x, y] = p.match(/d="M([\d.]+) ([\d.]+)/);
    assert.ok(Math.hypot(x - 12, y - 12) < 1.2, `el filamento arranca en (${x},${y}), lejos del centro`);
  }
});

test("los tres sets de filamentos giran a ritmos distintos", () => {
  // Con la misma duración los 8 filamentos giran en bloque y se lee una rueda, no plasma.
  const dur = [bloque(".chat-nucleo-set"), bloque(".chat-nucleo-set--2"), bloque(".chat-nucleo-set--3")]
    .map((b) => (b.match(/animation(?:-duration)?:[^;]*?(\d+)s/) ?? [])[1]);
  assert.equal(new Set(dur).size, 3, `los sets comparten duración: ${dur}`);
  assert.match(bloque(".chat-nucleo-set--2"), /animation-direction:\s*reverse/);
});

test("el núcleo del chat ocupa el botón transparente completo", () => {
  const estilosBoton = bloque(".chat-burbuja");
  assert.match(estilosBoton, /width:\s*56px/);
  assert.match(estilosBoton, /height:\s*56px/);
  assert.match(estilosBoton, /background:\s*transparent/);
  assert.match(estilosBoton, /box-shadow:\s*none/);
  assert.match(BOTON, /<svg class="chat-nucleo" width="56" height="56"/);
});

test("el chat se identifica como IA para quien no conoce el panel", () => {
  // El globo solo, sin texto, no dice que es un chat: la etiqueta visible y el title lo dicen.
  assert.match(HTML, /id="chat-etiqueta"[^>]*aria-hidden="true"[^>]*>Asistente IA</);
  assert.match(BOTON, /title="Asistente IA/);
  assert.match(HTML, /class="chat-aviso">Respuestas generadas por IA/);
  // Fuera del celular: ahi el ancho vale mas que la etiqueta.
  assert.match(CSS, /@media \(max-width: 640px\)\s*\{\s*\.chat-etiqueta\s*\{\s*display:\s*none/);
  // La luz que gira: el angulo tiene que estar registrado con @property o no se interpola y salta.
  assert.match(CSS, /@property --chat-etiqueta-giro\s*\{[^}]*syntax:\s*"<angle>"/);
  assert.match(bloque(".chat-etiqueta"), /animation:\s*chat-etiqueta-giro/);
  assert.match(CSS, /@media \(prefers-reduced-motion: reduce\)\s*\{\s*\.chat-etiqueta\s*\{\s*animation:\s*none/);
});

test(".rankings-encabezado deja la nota y el toggle en la misma linea", () => {
  const reglas = bloque(".rankings-encabezado");
  assert.match(reglas, /display:\s*flex/);
  assert.match(reglas, /justify-content:\s*space-between/);
  // Sin wrap, el toggle se sale de la pantalla en el ancho de un celular.
  assert.match(reglas, /flex-wrap:\s*wrap/);
});
