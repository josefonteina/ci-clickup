# Filtro de sucursal con selección múltiple — Panel de Control

Fecha: 2026-09-02

## Problema

El filtro de sucursal del Panel de Control es un `<select>` de valor único: se ve una sucursal
o todas, sin nada en el medio. No hay forma de comparar dos o tres sucursales entre sí sin
bajarse el CSV completo o mirarlas de a una, anotando los números aparte.

## Alcance

Solo el filtro de sucursal pasa a selección múltiple. El filtro de empresa **no** se toca: sigue
siendo de valor único.

La semántica del filtro tampoco cambia: sigue matcheando por **nombre** de sucursal, no por el
par empresa+sucursal. Con empresa = "todas", elegir `MATRIZ` ya matchea hoy las 14 empresas que
comparten ese nombre en `ci_clickup.xlsx`; con selección múltiple sigue siendo así. Convertirlo a
pares empresa+sucursal obligaría a rehacer también el filtro de empresa y queda fuera de alcance.

## 1. Estado y URL (`panel/js/state.js`)

`sucursal: "todas"` pasa a **`sucursales: []`**. La lista vacía *es* "todas las sucursales": usar
un centinela `["todas"]` obligaría a filtrarlo en cada iteración sobre la lista.

`CAMPOS_VISTA` cambia `sucursal` por `sucursales`.

**Serialización:** el campo sale de `CLAVES_SIMPLES` (que asume un escalar) y pasa a un bloque
propio, con la clave `sucursal` **repetida** — `p.append("sucursal", s)` por cada una — igual que
ya hace `fa` para los filtros de anomalías. Repetir la clave en vez de unir por coma tiene dos
razones: un nombre de sucursal con coma sobrevive el round-trip, y la retrocompatibilidad sale
gratis (ver abajo).

**Deserialización:** `p.getAll("sucursal")`, descartando vacíos y deduplicando con `Set` para que
un hash escrito a mano con la misma sucursal repetida no la duplique.

**Retrocompatibilidad:** un link ya compartido con `#sucursal=CDE` deserializa como `["CDE"]` sin
ningún código especial, porque `getAll` sobre una clave que aparece una sola vez devuelve un
array de un elemento. La clave del hash se mantiene en singular (`sucursal`) exactamente por eso.

## 2. Control de UI (`panel/index.html`, `panel/styles.css`, `panel/js/app.js`)

El `<select id="filtro-sucursal">` se reemplaza por un dropdown propio: un botón que abre un panel
con un checkbox por sucursal.

- El botón mide `var(--alto-control)` (32px), como todo control del encabezado.
- Etiqueta del botón: `[]` → "Todas las sucursales"; una → su nombre; N → "N sucursales".
- "Todas las sucursales" es la primera opción y es **exclusiva**: tildarla vacía la selección, y
  tildar cualquier sucursal la destilda.
- El panel incluye un buscador de texto libre, **siempre presente** y no condicionado a la
  cantidad: NEOMARKET SA tiene 27 sucursales y con empresa = "todas" la lista pasa de 100. El
  buscador solo oculta filas: una sucursal ya tildada que no matchee el término **sigue
  seleccionada** y se sigue viendo como chip en el encabezado, así que buscar nunca cambia el
  filtro aplicado.
- Cada tilde actualiza la etiqueta del botón y llama `rerender()`. **No** re-renderiza la lista de
  checkboxes: eso destruiría el foco del checkbox recién tildado, el mismo cuidado que ya tienen
  los buscadores de las tablas.
- Se cierra con click afuera, con `Tab` fuera del panel y con `Esc`.

**`Esc` necesita cuidado explícito.** `wireAtajosGlobales` ya usa `Esc` para `limpiarFiltros`. Con
el dropdown abierto, su handler tiene que consumir el evento; si no, `Esc` cerraría el dropdown y
además borraría todos los filtros del panel de un saque.

**Impresión:** `@media print` ya oculta `#app-header` completo, así que el dropdown queda cubierto
sin cambios de CSS.

## 3. Consumidores (`panel/js/app.js`, `panel/js/render.js`)

Renombrar el campo a `sucursales` es deliberado, no cosmético. Si conservara el nombre `sucursal`
con un array adentro, los 12 `state.sucursal !== "todas"` de `app.js` seguirían compilando y
evaluando a `true` siempre (un array nunca es `!== "todas"`), y después `i.sucursal !== state.sucursal`
también sería siempre `true`: **cero filas, sin ningún error en consola**. Con el nombre nuevo,
cualquier consumidor que quede sin migrar falla de forma ruidosa.

| Consumidor | Cambio |
|---|---|
| `instanciasFiltradas`, `historicoFiltrado` | `Set` construido una vez fuera del `filter`, no por fila. Set vacío = sin filtro. |
| `validarContraSnapshot` | **Filtra** las sucursales inexistentes en vez de resetear todo: un link viejo con 3 sucursales donde una fue renombrada en ClickUp conserva las 2 válidas. |
| `wireFiltros` (cambio de empresa) | **Vacía** la selección. Ver "Cambio de empresa" abajo. |
| `chipsGlobalesHTML` (`render.js`) | Su argumento pasa de `{empresa, sucursal}` a `{empresa, sucursales}`. Emite un chip por sucursal, con `data-valor` para que el handler quite solo esa. Quitar la empresa sigue limpiando todas las sucursales. |
| `alcanceActual` (nombre del CSV) | Una → su nombre; 2-3 → unidas con `+`; 4+ → "N sucursales", para no generar nombres de archivo kilométricos. |
| `print-encabezado` | Las une con `, ` **sin tope**: es el respaldo de auditoría y tiene que decir exactamente qué se filtró. |
| Paleta `Ctrl+K` (item de sucursal) | **Reemplaza** (`= [item.valor]`), no acumula: es un salto a esa sucursal. Sigue aplicando también su empresa. |
| `hayFiltrosActivos`, `limpiarFiltros` | `.length > 0` / `= []`. |
| Drill de Evolución, nivel empresa | `= []`. |

La pestaña **Evolución no se toca**: ya recibe el dataset completo y perfora con
`state.evolucionSucursal`, que es el drill-down y no el filtro global (asimetría deliberada, ya
documentada en `CLAUDE.md`).

## 3b. Cambio de empresa: la selección se vacía

Cambiar el filtro de empresa vacía la selección de sucursales, en vez de conservar las que
existan también en la empresa nueva.

Esto **rompe a propósito** el comportamiento heredado del `<select>` de valor único, que sí
conservaba la sucursal cuando su nombre existía en la empresa nueva
(`if (![...options].some((o) => o.value === state.sucursal)) state.sucursal = "todas"`).

Por qué, decidido tras verlo en QA con datos reales (elegir CDE + VE + MATRIZ en APOLO IMPORT SA
y pasar a DUCHEFF SA dejaba CDE y MATRIZ puestas):

- **CDE de APOLO no es CDE de DUCHEFF.** Son sucursales distintas que comparten nombre;
  conservarlas es una coincidencia de texto, no la intención del usuario. `MATRIZ` la comparten
  14 empresas del Excel, así que el caso no es raro: es el común.
- **La supervivencia era parcial y arbitraria.** De 3 elegidas quedaban 2, y cuáles dependía de
  una coincidencia invisible. No era ni "mantener la selección" ni "resetear", sino un tercer
  estado que nadie pidió.
- **Con selección múltiple el radio de daño creció.** El `<select>` mostraba "CDE" y se veía; el
  botón del dropdown dice "2 sucursales", así que es fácil leer los números creyendo que son de
  toda la empresa nueva.

**`validarContraSnapshot` sigue filtrando, no vaciando** — es el caso opuesto: un link trae una
selección pedida explícitamente *para esa empresa*, así que descartar los nombres inexistentes y
conservar los válidos es lo correcto ahí.

Costo aceptado: quien quiera comparar las mismas sucursales entre empresas tiene que re-elegirlas.
Es el flujo menos frecuente, y para comparar entre empresas ya existe el modo "Por Empresa" de la
pestaña Evolución.

## 4. Chat de IA (`panel/js/chat.js`, `panel/api/chat.py`)

El chat tiene que respetar la selección múltiple. Dejarlo afuera reintroduciría el bug del
2026-08-21 —el chat contestando sobre un recorte distinto del que muestra la pantalla, con otro
número, y especulando de dónde salía el número del usuario— que ya se arregló dos veces.

**El schema de las tools no cambia.** El modelo sigue mandando `sucursal` como un string; el array
lo produce únicamente el código al inyectar la vista activa.

- El closure de vista (`app.js`) manda `sucursales` y **nada más**. No se conserva además un
  `sucursal` escalar "por compatibilidad": dos campos que dicen lo mismo es precisamente cómo se
  desincronizan.
- `filtroDeVista` → `filtroListaDeVista`: descarta vacíos y el centinela `todas`, y devuelve
  `null` si no queda nada, **un string** si queda una sola, o el array si quedan varias. Devolver
  un string cuando hay una sola mantiene idénticos los mensajes de error y el `filtros_aplicados`
  del caso de siempre.
- `porEmpresaSucursalArea`: `sucursal` acepta string o array. `resolverNombre` corre **por cada
  valor** —así un nombre inexistente sigue lanzando el error explícito con los valores reales
  disponibles, en vez de devolver cero filas en silencio— y el filtro final pasa a membresía en un
  `Set` normalizado.
- **`aplicarVista` inyecta `args.sucursal` en todas las tools, y hay tres sitios que resuelven ese
  argumento, no uno.** Con un array, `normalizar(["CDE","VE"])` da `"cde,ve"`, que no matchea nada:
  la tool devolvería un error de "no encontré" contra un nombre inventado. Los tres se resuelven
  con un helper compartido, `resolverSucursales(universo, valor)`, cada uno contra su propio
  universo de nombres:
  - `porEmpresaSucursalArea` — soporta la lista (es un filtro de pertenencia).
  - `get_historico` — soporta la lista, resuelta contra `historico` y no contra `instances`
    (desacople ya existente y deliberado).
  - `get_evolucion` con `campo="sector_lista"` — **la rechaza** con un error legible. El nivel
    "sector" es de una sola sucursal por definición (el mismo nombre de sector se repite entre
    sucursales), igual que el modo "Por Sector" de la pestaña Evolución.
- `etiquetaResumen` interpola `args.sucursal` en el chip de la tarjeta de resumen: con un array, el
  `toString` implícito lo dibujaría como `"CDE,VE"`, sin espacio. Se unen con `", "`.
- La guarda de ambigüedad (`empresasConEsaSucursal`) se evalúa por cada sucursal de la lista: si
  alguna existe en más de una empresa y no vino `empresa`, lanza el mismo error que hoy.
- `aplicarVista`: el opt-out por centinela `todas` que manda el modelo sigue igual; solo cambia la
  función con la que se rellena el hueco.
- `_describir_vista` (`chat.py`) acepta `sucursales` como lista: "sucursal 'CDE'" con una,
  "sucursales 'CDE', 'VE'" con varias, "todas las sucursales (sin filtro)" con la lista vacía.
  Cada nombre pasa por `_texto_seguro` (una sola línea, 80 chars) como hoy, y el listado se
  **recorta a 10 nombres + "y N más"** para que 100 sucursales no inflen el system prompt.

## 5. Tests

Cubierto por `npm test` (en `panel/`) y `pytest`:

- `state.test.js`: round-trip de 0, 1 y N sucursales; retrocompatibilidad del hash viejo
  `sucursal=CDE`; deduplicación.
- `render.test.js`: N chips con su `data-valor`; escapado de un nombre con `<`, `>`, `&`, `"`.
- `chat.test.js`: `porEmpresaSucursalArea` con array (unión de las sucursales, no intersección
  vacía); nombre inexistente dentro del array sigue lanzando error; ambigüedad con array;
  `aplicarVista` inyectando lista, inyectando una sola como string, y respetando el opt-out;
  `get_historico` con array; `get_evolucion` por sector rechazando el array; `etiquetaResumen`
  uniendo con `", "`. Más un `grep` en el plan que verifica que quede un solo sitio resolviendo
  nombres de sucursal.
- `tests/test_panel_chat.py`: `_describir_vista` con lista de una, de varias, vacía, y con el tope
  de 10.

**Fuera del alcance de los tests, a verificar a mano:** todo el wiring del dropdown (abrir,
cerrar, `Esc`, foco entre tildes, intersección al cambiar de empresa). El panel no tiene harness
de DOM —el mismo límite ya documentado para las funciones `wire*` de `app.js`—, así que la
verificación es `cd panel && npm run fixture && npm run dev`. El fixture ya trae 4 empresas con
sucursales de nombre repetido entre empresas, que es justamente el caso que importa acá.

`/api/chat` **no está proxeado** por `dev-server.mjs`, así que la parte del chat no se puede
probar de punta a punta en `npm run dev`: requiere `vercel dev` o el deploy.

## Riesgos aceptados

- **La ambigüedad de nombres se multiplica.** Con empresa = "todas", elegir 3 sucursales de nombre
  repetido puede traer datos de muchas más empresas de las que el usuario cree. Es la semántica
  que el filtro ya tiene hoy con una sola sucursal; no se cambia acá.
- **El wiring del dropdown queda sin cobertura automática.** Aceptado por la falta de harness de
  DOM, mitigado con la verificación manual del punto 5.
