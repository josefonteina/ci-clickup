# Panel de Control: rediseño, nuevas funcionalidades e interactividad

**Fecha:** 2026-08-20
**Estado:** aprobado (diseño), pendiente de plan de implementación
**Alcance:** solo `panel/` (frontend estático + nada de backend). No toca ClickUp, ni
`generar_snapshot_panel.py`, ni ningún workflow de GitHub Actions.

## Contexto

El Panel de Control (ver sección "Panel de Control" en `CLAUDE.md`) funciona y está en
producción desde 2026-07-17, con 5 pestañas (Resumen, Desglose, Evolución, Anomalías,
Histórico), chat de IA, y 238 tests pasando. La arquitectura es sólida: `metrics.js` son
funciones puras bien testeadas, `render.js` es presentación, `app.js` maneja estado y
eventos, y los gráficos son SVG a medida sin dependencias externas.

La revisión del 2026-08-20 encontró estos huecos:

| # | Hueco | Impacto |
|---|-------|---------|
| 1 | Cero persistencia de estado: recargar pierde empresa/ventana/pestaña. Sin deep-link, no se puede compartir una vista | Alto |
| 2 | `rerender()` (`app.js`) renderiza las 5 pestañas, incluidas las ocultas, en cada tecla de cualquier buscador | Performance |
| 3 | El CSV exporta `state.snapshot.instances` completo, ignorando los filtros activos de la vista | Engañoso |
| 4 | Sin auto-refresh: el cron publica cada 3h pero la página nunca revalida; "hace N min" queda congelado desde la carga | Medio |
| 5 | La UI solo ofrece ventana `Mes`/`Año`, aunque `filtrarInstanciasPorDia`, `rangoSemana` y `rangoQuincena` ya existen en `metrics.js` — hoy las usa **solo el chat** | Desperdicio |
| 6 | Sin comparación contra el período anterior (deltas) | Alto para gerencia |
| 7 | Sin vista accionable (top atrasos, ranking comparativo de empresas) | Alto |
| 8 | Sin toggle de tema manual, sin gráfico de tendencia, sin vista imprimible, tooltips solo hover (invisibles en touch) | Medio |
| 9 | Buscadores sin debounce que re-renderizan todo y re-enfocan a mano | Jank |

## Decisiones tomadas

- **Audiencia primaria: gerencia.** "Ver el estado en 5 segundos" manda sobre la densidad
  operativa. Los números grandes, los deltas y las comparativas entre empresas tienen
  prioridad sobre las listas exhaustivas.
- **Stack: JS vanilla sin build step.** ES modules + SVG a medida + `node --test`, igual que
  hoy. Sin Chart.js, sin Vite, sin React. Razón: cero build en el deploy de Vercel, cero
  dependencias externas que puedan romperse o cambiar, y los 238 tests existentes siguen
  valiendo. Los gráficos nuevos (sparkline, barra apilada) se escriben a mano como los
  actuales.
- **Layout: desktop-first.** Se prioriza densidad y multi-columna aprovechando el ancho. El
  celular queda funcional pero simple (no se convierten tablas en tarjetas).
- **Enfoque: evolución de la arquitectura actual, no reescritura.** Se arreglan las dos
  debilidades estructurales (render de las 5 pestañas, estado no serializable) y lo nuevo se
  construye encima. Se descartaron: (a) un runtime de componentes con diffing manual —
  rompería los ~260 tests que asertan sobre `innerHTML` y agrega un runtime propio que
  mantener; (b) agregar features sin tocar el núcleo — cada pestaña nueva empeoraría el
  problema de performance.
- **El cron NO cambia.** `panel_snapshot.yml` sigue corriendo cada 3 horas (6am-8pm Paraguay)
  con el mismo script. El auto-refresh de W6 es exclusivamente del lado del navegador:
  revalida `/api/snapshot`, que solo lee la clave `panel:snapshot` ya publicada en Upstash.
  **Cero requests adicionales a la API de ClickUp.**

## Arquitectura

Se agregan tres módulos nuevos al frontend, todos con la misma separación que ya existe
(lógica pura testeable ↔ presentación ↔ eventos):

```
panel/js/
  state.js      (NUEVO) estado + serializar/deserializar a hash de URL (funciones puras)
  metrics.js    (extendido) ventanas de tiempo nuevas, deltas, comparativas
  charts.js     (extendido) sparkline, barra apilada, indicador de delta
  render.js     (extendido) renderEjecutivo + retoques a las pestañas existentes
  app.js        (refactor) render lazy por pestaña, auto-refresh, atajos, paleta de comandos
  ejecutivo.js  (NUEVO) renderEjecutivo -- va aparte y no dentro de render.js, que ya tiene
                498 lineas y cinco renders; sumarle el sexto (el mas compuesto de todos) lo
                empujaria a ~650 y volveria el archivo dificil de sostener en contexto
  atajos.js     (NUEVO) paleta de comandos + atajos de teclado
  styles.css    (extendido) escalas de token, tema manual, print, contenedor de ancho máximo
```

Regla que se mantiene: **todo el cálculo sigue siendo cliente sobre el snapshot crudo**. No
se agrega ningún endpoint ni se cambia el shape de `instance_to_dict` — por lo tanto no hay
que bumpear `CACHE_SCHEMA` en `generar_snapshot_panel.py`.

---

## W1 · Núcleo: estado, URL y render lazy

Habilitador del resto. Sin esto, cada pestaña nueva empeora el problema de performance.

### `state.js` (nuevo)

Extrae el objeto `state` de `app.js` y agrega dos funciones puras:

- `serializarEstado(state) -> string` — produce el fragmento de URL.
- `deserializarEstado(hash, defaults) -> state` — reconstruye, tolerando parámetros
  desconocidos, faltantes o corruptos (cae al default de cada campo, nunca lanza).

**Qué se serializa** (estado de vista, compartible):
`empresa, sucursal, ventana, anio, mes, fecha (ancla), tab, agruparPor, evolucionModo,
evolucionSucursal, evolucionSector, filtro (tab+campo+valor), anomaliasFiltros,
desgloseBusqueda, anomaliasBusqueda, historicoBusqueda, evolucionBusqueda,
desgloseOrden, anomaliasOrden, historicoOrden`.

**Qué NO se serializa** (estado efímero de interacción): `snapshot`, los tres `Set` de
expandido (`desgloseExpandido`, `periodosExpandido`, `bajaFrecuenciaExpandido`). Razón:
ensucian la URL sin aportar a una vista compartida.

Formato: `#empresa=NEOMARKET+SA&ventana=mes&anio=2026&mes=8&tab=ejecutivo`. Los valores se
codifican con `encodeURIComponent`. Se omiten los campos que están en su valor default para
que la URL de la vista inicial quede limpia.

### Render lazy por pestaña

`rerender()` deja de llamar a las 6 funciones de render. En su lugar:

- Un `Set` de pestañas sucias. Un cambio de estado marca **todas** como sucias.
- `rerender()` renderiza únicamente la pestaña activa y la saca del set.
- `activarTab(tab)` renderiza la pestaña destino si está sucia, antes de mostrarla.

Efecto: de 6 renders por tecla a 1. Se preserva el contrato de las funciones `render*`
(reciben container + datos + opciones y escriben `innerHTML`), así que **ningún test de
`render.test.js` cambia**.

### Historial del navegador

- `history.replaceState` en cada cambio de filtro (no ensucia el historial).
- `history.pushState` al cambiar de pestaña → el botón "atrás" navega entre pestañas.
- Handler de `popstate` que re-hidrata el estado desde el hash y re-renderiza.

### Buscadores

Debounce de 150 ms sobre el `input`, y el estado del cursor se preserva como hoy. Con render
lazy, el re-render afecta solo la pestaña visible, lo que reduce el jank sin cambiar el
mecanismo de re-foco existente.

---

## W2 · Ventanas de tiempo reales

El toggle pasa de `Mes actual | Año completo` a seis opciones:

**Hoy · Semana · Quincena · Mes · Trimestre · Año**

Reusa lo que ya existe y está testeado en `metrics.js` (`filtrarInstanciasPorDia`,
`rangoSemana`, `rangoQuincena`, `filtrarInstanciasPorRango`) — funciones escritas para el
chat que la UI nunca expuso. Se agrega `rangoTrimestre(fecha)`, análoga a las anteriores y
alineada con `period_label()` de `renovar_tareas.py`.

### Ancla de período y navegación

Un único control de ancla, contextual a la ventana:
- Hoy / Semana / Quincena → `input[type=date]` (el día ancla determina la semana/quincena)
- Mes → `input[type=month]` (como hoy)
- Trimestre → `input[type=month]`, y el mes elegido determina el trimestre (ej. cualquier mes
  de agosto ancla en el 3er trimestre). Se eligió reusar el control de mes en vez de agregar
  un selector de trimestre dedicado: es un control nativo que el usuario ya conoce del panel
  actual, y el trimestre queda igualmente identificado sin sumar un widget más
- Año → selector de año (`input[type=number]` acotado a los años presentes en el snapshot)

Más dos botones **‹ ›** que mueven el ancla un período hacia atrás/adelante según la ventana
activa. Para gerencia este es el control más usado ("¿y el mes pasado?") y hoy exige abrir un
date picker.

### Qué frecuencias entran al % en cada ventana

`frecuenciasParaVentana` hoy solo define `mes` y `anio`. Se extiende con la regla explícita:
**una frecuencia entra al % de una ventana solo si su período completo cabe dentro de la
ventana.**

| Ventana | Frecuencias incluidas |
|---------|----------------------|
| Hoy | Diario |
| Semana | Diario, Semanal |
| Quincena | Diario, Semanal, Quincenal |
| Mes | Diario, Semanal, Quincenal, Mensual *(sin cambios)* |
| Trimestre | Diario, Semanal, Quincenal, Mensual, Trimestral |
| Año | todas menos `S/necesidad` *(sin cambios)* |

`S/necesidad` sigue sin entrar al % en ninguna ventana, y las anomalías siguen mostrándose
sin filtrar por frecuencia (`filtrarInstanciasPorFecha`), tal como se corrigió el 2026-07-20.

Las ventanas nuevas filtran por `due_date` (rango), coherente con lo que ya hacen
`filtrarInstanciasPorDia`/`PorRango` para el chat. `Mes` y `Año` conservan su filtro actual
por `start_date` para no alterar ningún número histórico ya publicado.

---

## W3 · Deltas contra el período anterior

### `metrics.js`

`compararConPeriodoAnterior(instances, { ventana, ancla }, now)` → devuelve
`{ actual: {esperadas, cumplidas, porcentaje}, anterior: {...}, deltaPuntos }`.
`deltaPuntos` es `null` si cualquiera de los dos períodos no tiene instancias resueltas
(no se inventa un delta contra cero).

`serieDePeriodos(instances, { ventana, ancla, cantidad }, now)` → array de los últimos N
períodos con su `{ etiqueta, porcentaje }`, para el sparkline.

### `charts.js`

- `indicadorDeltaHTML({ deltaPuntos })` → flecha + valor + clase de color. **Accesible: el
  signo y la palabra van en el texto**, el color es refuerzo, no el único canal (requisito
  para un panel que se imprime en blanco y negro).
- `sparklineSVG({ serie })` → polilínea SVG de N puntos, sin ejes, con el último punto
  marcado. Escala vertical fija 0-100 (es un porcentaje: una escala automática mentiría sobre
  la magnitud del cambio).

Convención de color del delta: sube = `--color-alto`, baja = `--color-bajo`, estable (0) =
`--color-sin-datos`. Sin datos = sin indicador (no un "0%").

---

## W4 · Pestaña "Ejecutivo" (nueva, primera, default)

Responde directamente al objetivo de gerencia. Se inserta como primera pestaña y pasa a ser
la que abre por default; `Resumen` se mantiene sin cambios de contenido detrás de ella.

Composición, de arriba hacia abajo:

1. **KPI hero** — % de cumplimiento del período, grande; indicador de delta vs. período
   anterior; sparkline de los últimos 12 períodos; y el detalle "X de Y instancias cumplidas"
   que ya existe.
2. **Cuatro stat tiles**, todas clickeables (llevan a la pestaña correspondiente con el
   filtro ya aplicado, usando el mecanismo `data-filtro-tab` que ya existe):
   vencidas sin cerrar · cumplidas con atraso (con días promedio) · anomalías del período ·
   tareas de baja frecuencia en riesgo.
3. **Ranking comparativo de empresas** — barras horizontales con % y delta por empresa.
   Hoy no existe ninguna vista comparativa de empresas fuera del heatmap de Evolución.
   Ignora el filtro global de empresa a propósito (igual que el modo "Por Empresa" de
   Evolución, y por la misma razón: sirve para comparar entre ellas). Esta asimetría se
   documenta en el código con un comentario, siguiendo el precedente ya establecido en
   `renderEvolucion`.
4. **"Requiere atención"** — top-10 accionable de pares (sucursal, tarea) ordenado por
   impacto: primero las vencidas sin cerrar con más días de atraso, después el peor % con
   volumen relevante. Cada fila es clickeable al Desglose con el filtro puesto.
5. **Distribución de estados** — barra apilada de las 4 categorías de `estadoPeriodo`
   (a tiempo / tarde / en plazo / vencida), reusando `resumenEstados` de `metrics.js`, otra
   función que hoy solo consume el chat.

Los `data-filtro-campo`/`data-filtro-valor`/`data-filtro-tab` reusan el handler delegado que
ya existe en `app.js`, sin agregar un mecanismo paralelo de navegación.

---

## W5 · Rediseño visual

### Tokens

Se formalizan escalas sobre los tokens actuales, sin cambiar la paleta base (es la identidad
del panel y funciona en claro y oscuro):

- **Tipografía**: escala explícita (`--txt-xs` … `--txt-3xl`) reemplazando los `rem` ad hoc
  esparcidos por el CSS.
- **Espaciado**: escala derivada de `--espaciado` (`--sp-1` … `--sp-8`), en vez de los
  `calc(var(--espaciado) * 2)` y píxeles sueltos actuales.
- **Elevación**: se conservan las tres sombras existentes, nombradas por nivel.

### Layout

- Contenedor de ancho máximo centrado para el contenido (`main` hoy es
  `padding: 16px` sin tope: en un monitor ancho las tablas se estiran a miles de píxeles y
  las filas se vuelven ilegibles).
- Grid para la pestaña Ejecutivo (KPI + tiles + ranking en columnas).

### Barra de filtros

Rework del header: el **período activo pasa a ser el protagonista** (ventana + ancla + ‹ ›),
con los filtros de empresa/sucursal a su lado y una fila de chips de filtro activos globales,
removibles. Hoy los chips de filtro solo existen dentro de Desglose y Anomalías.

### Tema

Toggle de tres estados **claro / oscuro / sistema**, persistido en `localStorage`, aplicado
como `data-theme` en `:root`. El bloque `@media (prefers-color-scheme: dark)` actual se
mantiene como comportamiento de "sistema", y se agregan reglas equivalentes bajo
`:root[data-theme="dark"]` y `:root[data-theme="light"]` para que la elección explícita gane
en ambas direcciones.

### Tooltips accesibles

El `[data-tooltip]:hover::after` actual es invisible en touch y se corta con
`white-space: nowrap`. Se reemplaza por un patrón que también dispara en `:focus-visible` y
en tap, con ancho máximo y wrap.

### Vista imprimible

`@media print`: oculta header/tabs/chat/botones, expande las tablas (sin `max-height` ni
scroll interno), fuerza colores legibles en blanco y negro, e imprime un encabezado con
empresa, sucursal y período activos. Objetivo concreto: llevar el panel impreso a una
reunión.

---

## W6 · Dinamismo

### Auto-refresh (no toca el cron)

**El cron `panel_snapshot.yml` no cambia: sigue cada 3 horas, mismo script, mismo horario.**

El navegador revalida `/api/snapshot` (que solo lee `panel:snapshot` de Upstash, sin tocar
ClickUp):
- cada 5 minutos con la pestaña visible,
- y en `visibilitychange` al volver el foco, si pasaron más de 60 s desde la última carga.

Si `generated_at` es distinto al actual, se reemplaza `state.snapshot`, se marcan todas las
pestañas como sucias, se re-renderiza la activa y se muestra un toast "Datos actualizados".
Si la revalidación falla, **se conserva el snapshot en memoria y no se muestra error
bloqueante** (un panel con datos de hace 20 minutos es mejor que un panel vacío); solo el
indicador de frescura refleja el problema.

El indicador "hace N min" se recalcula con un timer de 60 s. Hoy se calcula una sola vez en
`mostrarUltimaActualizacion` y queda congelado, así que un panel abierto hace 4 horas sigue
diciendo "hace 2 min".

### Paleta de comandos

`Ctrl/Cmd + K` abre un buscador único sobre empresas, sucursales, códigos de tarea y
pestañas. Seleccionar un resultado aplica el filtro y salta a la pestaña adecuada. Para
gerencia reemplaza una secuencia de 3-4 clicks. La lógica de matching y ranking de resultados
va en `atajos.js` como función pura testeable; el render del overlay es presentación.

### Atajos de teclado

`1-6` pestañas · `←/→` período anterior/siguiente · `/` foco al buscador de la pestaña
activa · `Esc` cierra overlay o limpia filtros. Todos se ignoran si el foco está en un input
(salvo `Esc`), y se documentan en un panel de ayuda accesible con `?`.

---

## Arreglos incluidos al pasar por el código

- **El CSV exporta la vista filtrada.** Hoy `descargarReporteCsv` usa
  `state.snapshot.instances` completo, ignorando empresa/sucursal/período — el archivo no
  coincide con lo que el usuario ve en pantalla. Pasa a exportar las instancias filtradas,
  con una opción explícita para bajar el dataset completo. El nombre del archivo refleja el
  alcance.
- **El donut deja de leer su valor previo del DOM.** `rerender()` hoy parsea
  `document.querySelector("#tab-resumen .donut-texto").textContent` para animar desde el
  valor anterior. Con render lazy ese nodo puede no existir. El valor previo pasa a vivir en
  el estado.

## Fuera de alcance (decidido a propósito)

- **No se cambia el snapshot ni el backend.** Nada de campos nuevos en `instance_to_dict`,
  por lo tanto nada de bumpear `CACHE_SCHEMA` ni invalidar el cache de Upstash.
- **No se toca el chat de IA.** Las tools nuevas que podrían derivarse de las métricas nuevas
  (deltas, ventanas nuevas) quedan para un cambio posterior: el chat ya tiene 9 tools y su
  propia superficie de bugs documentada; mezclarlo acá agranda el riesgo sin necesidad.
- **No se convierten las tablas en tarjetas en mobile.** El uso es desktop.
- **No se agrega filtrado por rol/usuario.** Sigue siendo una contraseña compartida y todos
  ven el panel completo, como está documentado.

## Estrategia de testing

- **TDD** con `node --test` (el runner que ya usa el proyecto). Las funciones nuevas de
  `state.js`, `metrics.js`, `charts.js` y `atajos.js` son puras → test primero.
- **Round-trip** obligatorio en `state.js`: `deserializar(serializar(s)) === s` para el
  estado de vista, más casos de hash corrupto/desconocido que deben caer al default sin
  lanzar.
- **Regresión**: los 238 tests actuales deben seguir pasando. El render lazy no cambia la
  firma de ninguna función `render*`, así que `render.test.js` no debería requerir cambios; si
  alguno falla, es señal de que el refactor rompió el contrato.
- **QA manual en navegador real, no opcional.** El bug del skeleton documentado en
  `CLAUDE.md` (`.skeleton { display: flex }` ganándole al `hidden` del user-agent) pasó la
  revisión estática y solo apareció en el navegador. Se verifica con el panel servido local
  contra un snapshot de prueba: los seis toggles de ventana, la navegación ‹ ›, el
  deep-link (copiar URL → abrir en pestaña nueva → misma vista), el botón atrás, el toggle de
  tema en los tres estados, el auto-refresh, la paleta de comandos y la vista de impresión.

## Riesgos

| Riesgo | Mitigación |
|--------|-----------|
| El refactor a render lazy rompe alguna interacción que dependía de que las 5 pestañas estuvieran renderizadas (ej. un `querySelector` global) | Buscar en `app.js` todo acceso a nodos de pestañas no activas antes de refactorizar. El `posicionarIndicadorTab` y la lectura del donut son los dos casos conocidos |
| Las ventanas de tiempo nuevas cambian números que gerencia ya conoce | `Mes` y `Año` conservan exactamente su lógica actual (filtro por `start_date`, mismas frecuencias). Lo nuevo es aditivo |
| El estado en URL expone nombres de empresa en links compartidos | Ya son visibles para cualquiera con la contraseña del panel; el hash ni siquiera viaja al servidor |
| La pestaña Ejecutivo duplica lógica de Resumen | Ambas consumen las mismas funciones de `metrics.js`; la diferencia es composición, no cálculo |
