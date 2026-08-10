# Chat de IA del Panel — mejora de calidad de respuestas y diseño visual

Fecha: 2026-08-10
Alcance: `panel/js/chat.js`, `panel/js/metrics.js` (+ `metrics.test.js`, `chat.test.js`), `panel/api/chat.py`, `panel/styles.css`, `panel/index.html`. No cambia la arquitectura de tool-use en el navegador ni agrega tools nuevas — corrige comportamiento de las tools existentes y cómo se muestra la respuesta.

## Contexto

El chat (ver `CLAUDE.md`, sección "Chat de IA") respondía mal a una pregunta real: "cómo va el reporte del día de hoy para Neomarket". Primera respuesta: "no registra tareas" (falso). Corregido a mano por el usuario, la segunda respuesta mostró datos reales pero como una lista cruda de 8 tareas sin ningún resumen, sin agrupar por sucursal, y en texto plano con Markdown sin renderizar (los `**negritas**` y listas numeradas del modelo se ven literales).

Se identificaron dos causas de fondo, independientes del prompt:

1. **Matching de nombres exige coincidencia exacta.** `porEmpresaSucursalArea` (y los helpers de ambigüedad de sucursal) comparan `normalizar(valor) === normalizar(pedido)` — `"Neomarket"` nunca es igual a `"neomarket sa"`. Sin match, el filtro devuelve simplemente 0 filas, no un error; el modelo reporta "no hay tareas" como si fuera un dato real en vez de un fallo de nombre.
2. **`get_cumplimiento` no es la tool correcta para "cómo va hoy".** Su % se calcula solo sobre instancias *resueltas* (cerradas o ya vencidas) — una tarea con vencimiento hoy que todavía está `en_plazo` no es "resuelta" y no entra en el cálculo. Preguntar el % de hoy da `{esperadas: 0, porcentaje: null}` aunque existan 8 tareas programadas — el número no es un bug, pero no responde lo que se preguntó.

Además, `renderMensaje` (`chat.js`) hace `escapeHtml(texto).replace(/\n/g, "<br>")` — no interpreta Markdown, así que cualquier `**negrita**` o lista numerada del modelo se ve con la sintaxis literal en vez de formateada.

## Decisiones de diseño (resumen)

- **Matching tolerante con fallback a error explícito**, no solo mejorar el mensaje de error: si el nombre exacto no matchea, se prueba una coincidencia parcial (`contains`, normalizada); con una sola candidata se usa esa de forma transparente; con 0 o 2+ candidatas se lanza un error legible (mismo estilo que el error de ambigüedad de sucursal ya existente) en vez de un resultado vacío en silencio.
- **`get_cumplimiento` devuelve también el desglose por estado** (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`), no solo `%` — así una pregunta de "cómo va hoy" tiene números reales aunque nada esté técnicamente "resuelto" todavía. La función pura que calcula esto (`resumenEstados`) vive en `metrics.js`, junto a `calcularCumplimiento`, no en `chat.js` — mismo criterio arquitectónico ya establecido ("sin duplicación de lógica de agregación", `CLAUDE.md`).
- **Las tarjetas de resumen (chips) las construye el código, nunca el modelo.** El modelo de IA no puede garantizar un formato visual exacto y consistente en texto libre — por eso el primer intento produjo una lista cruda. En vez de pedirle al modelo que "dibuje" chips en Markdown, `chat.js` inspecciona el resultado JSON de `get_cumplimiento`/`get_desglose` (campo `sucursal`) dentro de la vuelta de tool-calling y renderiza una tarjeta de chips determinística con esos números; el texto del modelo queda como narración alrededor (intro + detalle), nunca repitiendo los números él mismo.
- **Los chips reusan los tokens de color ya existentes** (`--color-alto/medio/bajo/sin-datos`, ya mapeados a los estados vía `.badge-cumplida_a_tiempo`/`.badge-en_plazo`/`.badge-vencida_abierta` en `styles.css`) — no se introduce paleta nueva.
- **Markdown-lite propio, sin librería nueva**: negrita, listas (numeradas y con viñetas) y párrafos — suficiente para lo que el modelo ya genera, manteniendo el enfoque sin dependencias de `panel/js`.
- El resto de la arquitectura documentada en `CLAUDE.md` (tool-use en el navegador, Gemini free tier, sin persistencia) no cambia.

## Cambio 1 — `metrics.js`: nueva función `resumenEstados`

```js
export function resumenEstados(instances, now = new Date()) {
  const conteo = { cumplida_a_tiempo: 0, cumplida_tarde: 0, en_plazo: 0, vencida_abierta: 0 };
  for (const i of instances) conteo[estadoPeriodo(i, now)]++;
  return { ...conteo, total: instances.length };
}
```

Pura, sin dependencias nuevas — reusa `estadoPeriodo` (ya exportada). Se agrega junto a `calcularCumplimiento`, sin modificarla (`calcularCumplimiento` sigue usándose tal cual en Resumen/Desglose/Anomalías; no se le cambia el shape para no romper esos consumidores).

## Cambio 2 — `chat.js`: matching tolerante

Nuevo helper compartido:

```js
function resolverNombre(instances, campo, valorPedido) {
  if (!valorPedido) return null;
  const exacto = valorPedido; // ya hay match exacto -> se usa tal cual, sin costo extra
  if (instances.some((i) => normalizar(i[campo]) === normalizar(exacto))) return exacto;

  const candidatos = [...new Set(
    instances.map((i) => i[campo]).filter((v) => v && normalizar(v).includes(normalizar(valorPedido)))
  )];
  if (candidatos.length === 1) return candidatos[0];
  if (candidatos.length === 0) {
    const disponibles = valoresUnicos(instances, campo);
    throw new Error(`No encontre "${valorPedido}" en "${campo}". Valores reales disponibles: ${disponibles.join(", ")}.`);
  }
  throw new Error(`"${valorPedido}" es ambiguo para "${campo}" -- podria ser: ${candidatos.join(", ")}.`);
}
```

- `porEmpresaSucursalArea` resuelve `empresa`/`sucursal`/`area`/`responsable` con `resolverNombre` antes de filtrar (en vez de comparar directo contra el valor crudo del argumento).
- Mismo tratamiento en `empresasConEsaSucursal` (compara sucursal), `requerirSucursalSinAmbiguedad` (compara sucursal, y también empresa cuando se le pasa ese argumento) y en el filtro de `get_historico` (empresa/sucursal) — son los otros puntos que hoy comparan con `normalizar(...) !== normalizar(...)`/`===` directo contra el valor crudo del argumento.
- `get_evolucion` con `campo='sector_lista'` ya exige `empresa`+`sucursal` explícitos con error propio si faltan — ese error no cambia, pero el filtro por esos dos valores pasa a usar `resolverNombre` igual que el resto.
- Errores de `resolverNombre` se propagan tal cual through `ejecutarTool`'s try/catch existente (`{error: "..."}`) — el modelo ya sabe (por el system prompt) que ante `{error: ...}` debe pedir aclaración, no seguir como si hubiera funcionado.

No cambia la firma pública de `ejecutarTool`/`instanciasFiltradas` — el fix queda encapsulado en los puntos de filtrado.

## Cambio 3 — `chat.js`: `get_cumplimiento` con desglose por estado

```js
get_cumplimiento: (instances, args) => {
  const filtradas = instanciasFiltradas(instances, args);
  return { ...calcularCumplimiento(filtradas), ...resumenEstados(filtradas) };
},
```

`total` de `resumenEstados` coincide con la cantidad total de instancias filtradas (resueltas + no resueltas) — distinto de `esperadas` de `calcularCumplimiento` (solo resueltas). Ambos quedan expuestos porque responden preguntas distintas ("% de cumplimiento" vs. "cómo viene hoy/esta semana").

`chat.test.js` ya tiene una aserción exacta sobre el shape de `get_cumplimiento` (`assert.deepEqual(resultado, { esperadas: 2, cumplidas: 1, porcentaje: 50 })`) — se actualiza para incluir los 4 campos nuevos de `resumenEstados` sobre el mismo fixture.

## Cambio 4 — `panel/api/chat.py`: system prompt

Ajustes a `_system_instruction()` (sin cambios de parámetros/schema en `TOOLS`, salvo la descripción de `get_cumplimiento`):

- Explicar que `get_cumplimiento` ahora también devuelve conteo por estado (`en_plazo`, `vencida_abierta`, `cumplida_a_tiempo`, `cumplida_tarde`, `total`) y que para preguntas tipo "cómo va hoy/esta semana" (no de % puro) hay que **leer esos conteos**, no `porcentaje` (que puede salir `null` legítimamente si nada se resolvió todavía).
- Instrucción de formato: toda respuesta de tipo reporte/estado debe empezar con el resumen numérico; el detalle tarea-por-tarea (via `listar_instancias`) va después, nunca reemplaza al resumen.
- Si el alcance de la pregunta cubre más de una sucursal, usar `get_desglose` con `campo='sucursal'` para el resumen (una fila por sucursal) en vez de un solo total mezclado.
- Ya no es obligatorio llamar `listar_valores` antes de cualquier nombre "por si acaso" (el matching tolerante ahora resuelve variantes razonables) — se mantiene como recurso solo para el caso de error de ambigüedad/no-encontrado, igual que hoy.

## Cambio 5 — `chat.js`: tarjeta de resumen (chips) determinística

`enviarPregunta` ya recorre las vueltas de tool-calling en un `while`. Se agrega un acumulador simple por pregunta:

```js
let ultimaTarjeta = null; // { filas: [{ etiqueta, counts }] } | null

// dentro del while, después de ejecutarTool:
if (functionCall.name === "get_cumplimiento") {
  ultimaTarjeta = { filas: [{ etiqueta: etiquetaDeArgs(functionCall.args), counts: resultado }] };
} else if (functionCall.name === "get_desglose" && functionCall.args.campo === "sucursal") {
  ultimaTarjeta = { filas: resultado.map((r) => ({ etiqueta: r.sucursal, counts: r })) };
}
```

`etiquetaDeArgs(args)` arma un texto corto tipo `"NEOMARKET SA — hoy (10/08/2026)"` a partir de `empresa`/`sucursal`/`fecha`/`mes`/`anio` presentes en los argumentos (sin inventar nada — solo concatena lo que el modelo ya mandó).

Al llegar el texto final (cuando `functionCall` es `undefined`), si `ultimaTarjeta` no es `null`, se renderiza primero la tarjeta (`renderTarjetaResumen(ultimaTarjeta)`, HTML propio construido con los datos, no interpolado del modelo) y después el mensaje del modelo con `renderMensaje` (Markdown-lite, Cambio 6). Si `get_desglose`/`get_cumplimiento` no fueron parte de esta pregunta (ej. pregunta de ayuda/uso del panel), no se renderiza tarjeta — solo el texto.

`renderTarjetaResumen`: por cada fila, un renglón con la etiqueta y un chip por cada bucket de `counts` con valor > 0 (`en_plazo` amarillo, `vencida_abierta` rojo, `cumplida_a_tiempo`/`cumplida_tarde` verde) — mismas clases `.badge-*`/color que ya usa el resto del panel, en una pill nueva `.chat-chip-estado` (geometría de `.chip-filtro-activo`). Si todos los buckets relevantes son 0 (ej. sucursal sin tareas ese período), la fila muestra un chip neutro "sin tareas" (`--color-sin-datos`) en vez de omitir la fila en silencio.

Alcance deliberadamente acotado a `get_cumplimiento`/`get_desglose(campo=sucursal)`: son los únicos dos shapes de resultado que mapean limpio a "conteo por estado agrupado". `get_atraso`/`get_anomalias`/`get_historico`/`listar_instancias`/`get_evolucion`/`get_ranking_anomalias` siguen mostrándose solo como el texto (Markdown) del modelo — no se fuerza un chip donde no encaja naturalmente.

## Cambio 6 — `chat.js`: Markdown-lite en `renderMensaje`

Reemplaza `escapeHtml(texto).replace(/\n/g, "<br>")` por un renderer chico y seguro (sanitiza primero, transforma después — nunca al revés):

- `**texto**` → `<strong>texto</strong>`
- Líneas que empiezan con `\d+\. ` consecutivas → `<ol><li>...</li></ol>`
- Líneas que empiezan con `- `/`* ` consecutivas → `<ul><li>...</li></ul>`
- Líneas en blanco separan párrafos (`<p>`)
- Cualquier otro texto: como hoy, `\n` dentro de un párrafo → `<br>`

Sin soporte para links/tablas/código — no los usa el system prompt actual y agregarlos ahora sería especular sin necesidad.

## Cambio 7 — `panel/styles.css` / `panel/index.html`: pulido visual del widget

Sin tocar la paleta ni introducir tokens nuevos, ajustes puntuales sobre `.chat-burbuja`/`.chat-panel`/`.chat-mensaje` existentes:

- `.chat-panel`: transición de apertura/cierre (fade + scale corto, 150–200ms) en vez del salto instantáneo actual vía `[hidden]`; envuelta en `@media (prefers-reduced-motion: reduce)` para saltar directo sin animar.
- Tamaño táctil de `.chat-burbuja`/`.chat-cerrar`/botón de enviar verificado ≥44×44px (ya son botones grandes, se confirma explícitamente en la implementación, sin asumir).
- Nuevas clases `.chat-tarjeta-resumen` (contenedor de las filas de chips) y `.chat-chip-estado` (pill individual) — mismo radio/padding que `.chip-filtro-activo`, color vía las clases `.badge-*` ya existentes.
- Foco visible (`:focus-visible`) en burbuja/input/botones del chat — ya heredan la regla global de `styles.css`, se verifica que ningún override local la tape.

## Manejo de errores

- **Nombre no resuelto ni por match exacto ni parcial** (`resolverNombre` sin candidatos): error explícito con la lista de valores reales — igual criterio que los errores de ambigüedad de sucursal ya existentes, nunca un resultado `{esperadas: 0}` en silencio.
- **Nombre ambiguo tras match parcial** (2+ candidatos, ej. "box" matchea varias sucursales `BOX ...`): mismo patrón, error listando las candidatas.
- **Pregunta sin tool relevante** (ayuda/uso del panel): sin cambios — sigue respondiendo solo texto, sin tarjeta.
- **Errores de red/rate-limit de Gemini**: sin cambios (ya cubierto en `chat.py`, ver `CLAUDE.md`).

## Testing

- `metrics.test.js`: casos nuevos para `resumenEstados` (mezcla de los 4 estados sobre un fixture con `now` fijo, igual patrón que los tests existentes de `estadoPeriodo`/`calcularCumplimiento`).
- `chat.test.js`: actualizar la aserción existente de `get_cumplimiento` para incluir los campos de `resumenEstados`; casos nuevos para `resolverNombre` (match exacto, match parcial único, 0 candidatos, 2+ candidatos) vía `ejecutarTool` con `empresa`/`sucursal` mal escritos sobre el fixture ya existente.
- Verificación manual en `vercel dev` con datos reales: la pregunta original del reporte ("cómo va hoy para Neomarket" con el nombre corto, sin "SA"), una pregunta que abarque varias sucursales (para confirmar que la tarjeta muestra una fila por sucursal), una pregunta de ayuda/uso (para confirmar que no aparece tarjeta), y una revisión visual en claro/oscuro y en mobile del widget.

## Riesgos y fuera de alcance

- **El match parcial es `contains`, no fuzzy/Levenshtein** — un typo que cambia una letra en vez de omitir palabras (ej. "Neomerket") no va a matchear. Aceptado a propósito: cubre el caso real observado (nombre corto/abreviado) sin la complejidad de un algoritmo de distancia de edición; si aparecen typos reales sin resolver, revisar entonces.
- **La tarjeta de chips no se genera para `get_atraso`/`listar_instancias`/etc.** — decisión consciente (ver Cambio 5); esas respuestas siguen siendo texto narrado por el modelo.
- **No se agrega historial/streaming ni cambia el proveedor (Gemini free tier)** — fuera de alcance de este cambio.
- **El Markdown-lite no soporta tablas/links/código** — no hace falta hoy; si el system prompt empieza a generar esas estructuras, revisar.
