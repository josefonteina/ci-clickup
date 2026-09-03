# Panel de Control: profundidad analítica (2026-09-03)

## Problema

El panel responde muy bien *"¿cuánto por ciento?"*. No responde nada de:

- ¿esto **se repite**? Un control que falla 12 períodos seguidos no es un incidente, es un
  control roto — hoy se ve como 12 filas sueltas en una tabla ordenable, indistinguibles de
  12 anomalías de 12 tareas distintas.
- ¿el dato es **consistente**? El panel deriva las anomalías exclusivamente del checklist e
  ignora el campo `5 RESULTADO`. Los dos no coinciden en 164 registros reales.
- ¿**cuándo** se cierra? Existe "días de atraso promedio"; no existe la distribución, que es
  donde se ve la cola larga.
- Dos dimensiones del snapshot (`tipo`, `resultado`) no se usan en **ninguna** de las 6
  pestañas.

La capa de presentación ya está madura (tokens, 3 temas, print, `Ctrl+K`, estado en URL,
render lazy, auto-refresh, deltas, sparklines, 473 tests). El hueco es analítico, no visual.

### Medido contra el snapshot real de producción (2026-09-03T09:32Z)

5.231 instancias · 15 empresas · 51 sucursales · 78 códigos · 54 responsables · 8 áreas.
4,92 MB de JSON → **0,36 MB gzip**. Render más pesado: `renderEjecutivo` **40 ms**.

**La performance no es un problema y no se toca nada por eso.** Virtualizar tablas o paginar
el snapshot sería trabajo sin retorno; queda descartado explícitamente para que no vuelva a
proponerse.

Hallazgos que justifican cada pieza de este spec:

| Hallazgo | Número real |
|---|---|
| Cerradas que declaran `CON ANOMALÍAS` y no tienen ningún criterio tildado | **53** (invisibles en toda la pestaña Anomalías: ~11% de subregistro) |
| Cerradas que declaran `SIN ANOMALÍAS` y sí tienen un criterio tildado | **73** (aparecen como anomalía contradiciendo al auditor) |
| Cerradas sin cargar `5 RESULTADO` | **38** |
| Instancias sin ningún responsable asignado | **17** (7 en NEOMARKET/BOX LUQUE, 3 en DUCHEFF/CDE…) |
| Filas de anomalía → problemas distintos | **463 filas → 319 issues**; 240 con 1 ocurrencia, 64 con 2-3, **15 con 4+**. Peor: `NEOMARKET SA / BOX SAN JOSE / T55 Arqueo en riñoneras de supervisores`, 13 períodos |
| Distribución de cierre (2.122 cerradas con ambas fechas) | mediana **−1 d**, p75 **+1**, p90 **+6**, máx **+35**. **859 cierran exactamente el día de vencimiento**, 199 con 8+ días de anticipación, 202 entre 8 y 30 días tarde. 549 (26%) tarde |
| `tipo`, dimensión sin usar | CAMPO 3.586 · ANÁLISIS 1.514 · OPERATIVA 131 |

**Lo que se midió y resultó NO ser un problema** (para no "arreglarlo"): la evidencia numérica
de las anomalías está **99% completa** (458 de 463). Y sumar evidencia entre criterios
distintos daría un número sin sentido, porque mezcla unidades — 69,8 M en Inventarios contra
352 k en RR.HH. **No se agrega ningún total de evidencia.**

## Alcance

Todo del lado del cliente. **Cero cambios** en los scripts Python de ClickUp, en el shape del
snapshot, en Upstash o en el cron. Los datos de los cuatro hallazgos ya viajan en el snapshot.

Única excepción: `panel/api/chat.py` (prompt de 6→7 pestañas, enum de `tipo`) y sus tests en
`tests/test_panel_chat.py`.

## Las ocho decisiones de diseño

### 1. `anomaliasDe` NO se modifica

Los 53 registros que declaran `CON ANOMALÍAS` sin criterio tildado **no** se suman al conteo de
anomalías del panel.

Dos razones. Cambiaría todo número de anomalías ya publicado, sin que nadie pueda auditar el
salto. Y son dos preguntas distintas: *"¿qué anomalías se detectaron?"* (el checklist, que es
el registro con criterio y evidencia) contra *"¿qué registros están mal cargados?"*. El repo ya
tiene ese precedente resuelto así: `tareasBajaFrecuencia` (estado actual por tarea) y
`bajaFrecuenciaVencida` (toda vencida sin cerrar) responden preguntas distintas y son dos
funciones, en vez de una función con un flag.

La inconsistencia se muestra en la pestaña Calidad, como problema de carga — no como anomalía.

### 2. Séptima pestaña "Calidad", no un bloque en Ejecutivo

Las 164 filas tienen columnas propias (qué declaró el auditor contra qué dice el checklist) y
necesitan orden y buscador. Ejecutivo está topeado en 10 filas por bloque y es *"del período en
pantalla"* por diseño; acá se necesita lo contrario — ver todo el año para ir a corregir en
ClickUp.

En Ejecutivo va **un tile** con el total, que navega a la pestaña (patrón `data-filtro-tab` ya
existente en los otros cuatro tiles).

Costo asumido, con las cinco listas que hay que actualizar juntas (ver "Trampas").

### 3. Anomalías: toggle `Agrupadas / Detalle`, default `Agrupadas`

No se reemplaza la tabla de detalle: se usa, y es la que se corresponde con el CSV.

Un **issue** es la clave `(empresa, sucursal, cod, criterio)`, con ocurrencias, primera vez,
última vez, tira de ocurrencias y racha activa. Es el modelo de Sentry: no lista eventos, lista
problemas con `first seen` / `last seen` / `events`.

### 4. Sparkline por fila en Desglose: implementación directa

Medido: llamar `serieDePeriodos` una vez por código cuesta **26 ms** para los 78 códigos, porque
cada `filter` angosta el conjunto antes de calcular. No se escribe ninguna función batcheada —
sería complejidad sin retorno.

### 5. Línea de objetivo solo al 80%

80 es el umbral `alto` de `clasificar`. No se dibuja también el 50: dos líneas por barra es
ruido visual. En `@media print` pasa a punteada negra, porque el color no sobrevive al blanco y
negro (mismo criterio que ya usa `.celda-valor` en el heatmap).

**Es opt-in (`conObjetivo`), no automático:** `rankingBarrasHTML` pasa
`porcentaje: count/max*100` con `valorTexto: count` — ahí la barra representa un conteo, no un
porcentaje, y una línea de "objetivo" sobre eso no significa nada.

### 6. Vistas guardadas: solo en `Ctrl+K`, sin control nuevo en el encabezado

El encabezado es `sticky` y `#tabs` se cuelga de `--header-height`: cada control que se agrega
le come alto útil a la tabla en **todo** el scroll. Ya está documentado en CLAUDE.md como la
razón de que el encabezado tenga dos filas y no tres.

El nombre se pide con `window.prompt`. Es la única acción del panel que necesita texto libre
fuera de un buscador; construir un modal con input para eso es desproporcionado. Decisión de
simplicidad deliberada, no un olvido.

### 7. Histograma de cierre con bins fijos

Bins: `≤ −8`, `−7 a −1`, `0`, `+1 a +7`, `+8 a +30`, `> +30` días respecto del vencimiento.

Fijos y no automáticos para que dos períodos sean comparables entre sí — con bins derivados de
los datos, el mismo dibujo significaría cosas distintas en dos meses.

El bin `0` concentra 859 de 2.122 cierres: la mayoría cierra justo el día de vencimiento, que es
información que el promedio de atraso esconde por completo.

### 8. De animaciones, solo el donut draw-on

El morph de barras al cambiar de filtro exigiría DOM keyed (actualizar nodos existentes) en vez
de `container.innerHTML`, y eso rompe la invariante que hace testeables los seis renders sin
jsdom: hoy se testean con `const container = {}` porque ninguna función de render toca
`document`. **No se hace.** El costo sería perder la testeabilidad de todo el panel a cambio de
una transición.

Se hace solo la entrada del donut (`stroke-dashoffset` animado), que es CSS puro y no toca el
render. El bloque global de `prefers-reduced-motion` ya la cubre.

## Componentes

### `panel/js/metrics.js` — funciones puras nuevas

```
agruparAnomalias(instancias, { topeTira = 24 } = {}) -> Issue[]
  Issue = { empresa, sucursal, sector_lista, cod, nombre, area, frecuencia, criterio,
            responsable, ocurrencias, primera, ultima, ultimaEvidencia, ultimoComentario,
            tira: [{ periodo, start_date, tuvo }], racha }
```

- Deriva las anomalías con `anomaliasDe(instancias)` (sin modificarla) y agrupa por
  `(empresa, sucursal, cod, criterio)`.
- `tira` recorre **todas** las instancias de ese `(empresa, sucursal, cod)` ordenadas por
  `start_date` — no solo las anómalas — marcando en cuáles ese criterio estaba tildado. Sin las
  ejecuciones limpias no se puede distinguir "falló 3 de 3" de "falló 3 de 40".
- `racha` = celdas marcadas consecutivas al final de la tira. Es la señal de "sigue fallando",
  y se calcula sobre la tira **completa**, antes de recortarla.
- **La tira se recorta a los últimos `topeTira` (24) períodos.** Una tarea Diario tiene más de
  200 períodos en el año: dibujarlos todos daría celdas de menos de un píxel dentro de una fila
  de tabla. 24 es el tope visual; el conteo de `ocurrencias` y `primera` siguen siendo del año
  entero, así que el número nunca miente aunque el dibujo esté recortado.
- Ninguna de las dos funciones recibe `now`: trabajan sobre `start_date`, `date_closed` y
  `due_date` del propio dato. Un parámetro `now` sin uso invita a pasarlo y a creer que filtra
  algo.
- Orden: `ocurrencias` desc, después `ultima` desc.

```
inconsistenciasDeCarga(instancias) -> Fila[]
  Fila = { empresa, sucursal, sector_lista, cod, nombre, periodo, frecuencia, responsable,
           due_date, problema, declarado, criteriosTildados }
  problema ∈ "declara_con_sin_criterio" | "declara_sin_con_criterio" | "sin_resultado" | "sin_responsable"
resumenInconsistencias(instancias) -> { declaraConSinCriterio, declaraSinConCriterio,
                                        sinResultado, sinResponsable, total }
```

- El campo se llama **`problema`** y no `tipo`: `tipo` ya es un campo de la instancia (tipo de
  tarea, CAMPO/ANÁLISIS/OPERATIVA) y pisarlo haría que la fila mienta sobre sí misma.
- Los tres primeros problemas se evalúan **solo sobre `status_type === "closed"`**. Una
  `NO EJECUTADO` (`type: done`) no tiene `5 RESULTADO` cargado por definición — incluirla daría
  502 falsos positivos que ahogarían los 164 reales.
- `sin_responsable` es el único que se evalúa sobre **todas** las instancias: una tarea abierta
  sin asignado es justamente el caso accionable, y es el síntoma del fallo silencioso de
  asignación que ya documenta CLAUDE.md (`assignees: []` sin error).

```
histogramaCierre(instancias) -> [{ etiqueta, desde, hasta, cantidad }]
```

Bins fijos del punto 7, sobre las cerradas con `date_closed` y `due_date`.

### `panel/js/charts.js` — primitivas nuevas

```
tiraOcurrenciasSVG({ tira, ancho, alto }) -> string
histogramaHTML({ bins }) -> string
```

`tiraOcurrenciasSVG` es una tira de celdas (una por período, patrón del contribution graph de
GitHub), **no** un sparkline: el dato es binario (tuvo anomalía o no) y una línea implicaría
interpolación entre períodos que no existe.

Cambios en primitivas existentes:

- `barraHorizontalHTML`: parámetro opcional `conObjetivo` que dibuja la marca al 80% dentro de
  `.barra-track`.
- `sparklineSVG`: línea punteada de objetivo al 80% (la escala vertical fija 0-100 que ya tiene
  hace que la posición sea siempre la misma, que es lo que la vuelve legible).

### `panel/js/calidad.js` — nuevo, render de la 7ª pestaña

```
renderCalidad(container, instances, { orden, busqueda, filtroProblema })
```

Archivo aparte y no dentro de `render.js`, siguiendo el precedente de `ejecutivo.js`:
`render.js` ya tiene 574 líneas y cinco renders.

Contenido: cuatro tiles (uno por tipo de problema, clickeables para filtrar la tabla), buscador,
y tabla ordenable con `Empresa · Sucursal · Sector · Tarea · Período · Problema · Declarado ·
Criterios tildados · Responsable`.

### `panel/js/vistas.js` — nuevo

```
guardarVista(vistas, { nombre, hash }) -> Vista[]     // reemplaza por nombre, no duplica
borrarVista(vistas, nombre) -> Vista[]
leerVistas(storage) -> Vista[]                        // try/catch, [] ante cualquier fallo
escribirVistas(storage, vistas) -> boolean
```

Funciones puras más un envoltorio fino de `localStorage`. Cada lectura y escritura va en
try/catch: en una ventana privada o con site data bloqueada el accesor mismo tira excepción.

### Integración

| Archivo | Cambio |
|---|---|
| `js/state.js` | `TABS` += `"calidad"`; `AGRUPACIONES` += `"tipo"`; estado nuevo `anomaliasModo` (`"agrupadas"`/`"detalle"`), `calidadOrden`, `calidadBusqueda`, `calidadFiltroProblema`, todos serializados al hash |
| `js/app.js` | `renderizarTab` += rama `calidad`; wiring del toggle de Anomalías, de la tabla de Calidad y de las vistas guardadas en la paleta |
| `js/atajos.js` | `PESTANAS` += Calidad; `construirIndicePaleta(instances, vistas)` suma ítems `tipo: "vista"` y la acción `guardar-vista` |
| `js/render.js` | Desglose: columna sparkline, toggle de `tipo`, **colspans**; Anomalías: toggle y render agrupado |
| `js/ejecutivo.js` | Tile de Calidad (5º) e histograma de cierre |
| `index.html` | `<button data-tab="calidad">` en el `<nav>` |
| `styles.css` | Tira de ocurrencias, histograma, marca de objetivo, donut draw-on, `[hidden]` de lo nuevo, reglas de print |
| `api/chat.py` | `PESTANAS_PANEL` 6→7 con Calidad; `tipo` en el enum de `get_desglose` y `listar_valores` |

## Trampas conocidas, para no redescubrirlas

1. **Una pestaña nueva se declara en cinco lugares**, y si falta en uno **no hay error en
   consola**: `TABS` (`state.js`), `renderizarTab` (`app.js`), `PESTANAS` (`atajos.js`),
   `PESTANAS_PANEL` (`chat.py`) y el `<nav>` (`index.html`). Si falta en `TABS` nunca se marca
   sucia y queda con datos viejos; si falta en `renderizarTab` queda en blanco.
2. **`test_pestanas_panel_describe_las_seis_pestanas_reales`** (`tests/test_panel_chat.py`)
   afirma el literal `"EXACTAMENTE estas 6"`. Hay que actualizar el test **y** renombrarlo, no
   solo el prompt.
3. **Los atajos numéricos NO hay que tocarlos:** `app.js` ya usa
   `numero <= TABS.length`, así que la tecla `7` funciona sola. Pero el diálogo de ayuda del
   `index.html` dice `1…6` literal y sí hay que cambiarlo.
4. **La columna de sparkline rompe los `colspan` del Desglose.** La tabla pasa de 7 a 8
   columnas: `filaPeriodosHTML` pasa de `colspan="6"` a `colspan="7"`, y
   `filaDetalleSucursalHTML` de `colspan="3"` a `colspan="4"` (celda de expandir + colspan +
   esperadas + cumplidas + % tiene que sumar 8). Si no, las filas expandidas quedan
   desalineadas — sin error, solo torcido.
5. **Todo elemento nuevo que se togglee con `hidden` necesita su `display: none` explícito.**
   Los estilos de autor le ganan siempre al default del user-agent. Ya pasó dos veces
   (`.skeleton`, `.multiselect-panel`).
6. **El wiring no tiene cobertura automática.** El panel no tiene jsdom: los tests cubren solo
   funciones puras. El toggle de Anomalías, el filtro de tiles de Calidad y las vistas guardadas
   se verifican a mano con `cd panel && npm run fixture && npm run dev`.
7. **El fixture no genera inconsistencias de carga.** `fixtures/generar-demo.mjs` hay que
   extenderlo con los cuatro casos (declara con / declara sin / sin resultado / sin responsable)
   o la pestaña Calidad se ve vacía en QA local y parece rota.

## Testing

- Funciones puras nuevas: `metrics.test.js` (agrupación, tira, racha, los cuatro problemas de
  carga, bins del histograma), `charts.test.js` (las dos primitivas y la marca de objetivo),
  `vistas.test.js` (guardar/borrar/leer con storage que tira excepción).
- `calidad.test.js` con `const container = {}`, igual que `ejecutivo.test.js`.
- Guard contra la desincronización de la pestaña nueva: un test que compara `TABS` de `state.js`
  contra los `data-tab` del `index.html` y contra `PESTANAS` de `atajos.js`. Es el tipo de bug
  que este spec identifica como invisible, así que conviene que falle solo.
- `tests/test_panel_chat.py`: 7 pestañas y `tipo` en los enums.
- Verificación manual en `npm run dev` de los siete puntos de wiring, más una impresión de
  prueba con la línea de objetivo y la tira en blanco y negro.

## Fuera de alcance, a propósito

- Cualquier cambio de performance (virtualización, paginado del snapshot, cache incremental del
  lado del cliente): medido, no hace falta.
- Totales de evidencia: mezclan unidades.
- Morph de barras entre filtros: rompería la testeabilidad de los renders.
- Cambiar `anomaliasDe`, `tareasBajaFrecuencia`, `calcularCumplimiento` o `agruparYCalcular`:
  ningún porcentaje ya publicado cambia con este spec.
