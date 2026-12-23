# Panel de Control — contexto del dashboard web

Dashboard de solo lectura para gerencia y auditores. Se carga al trabajar en `panel/`; leerlo también
antes de tocar `generar_snapshot_panel.py`, `unidades_evidencia.py` (ambos en la raíz del repo),
`exportar_tareas.py` o lo que escriba en Upstash.

Acá están las reglas vigentes. El porqué, las mediciones y los bugs de origen están en
`docs/panel-detalle.md`: buscar ahí por función, pestaña o fecha **antes de "corregir" algo que parezca
un error**, porque muchas asimetrías son deliberadas. Al agregar contexto: la regla acá, la historia allá.

## Arquitectura

```
generar_snapshot_panel.py (raíz)  una fila cruda por instancia → Upstash "panel:snapshot"
api/login.py · snapshot.py        cookie HMAC (_auth.py) · sirve el gzip de Upstash tal cual
api/chat.py                       proxy stateless a Gemini: schemas de las tools y system prompt
js/state.js                       constantes (TABS, VENTANAS, modos) y estado ↔ hash de la URL
js/metrics.js                     todos los cálculos, puros
js/magnitud.js · vistaMagnitud.js evidencia sumada por unidad · su vista
js/render.js · ejecutivo.js · calidad.js · mapa.js    HTML de cada pestaña
js/charts.js                      gráficos (SVG/HTML propios), escapeHtml, formatEvidencia
js/animaciones.js                 transiciones entre dos renders de la misma pestaña
js/chat.js                        widget y ejecución de las tools en el navegador
js/app.js                         estado, eventos (wire*), render lazy
js/vivo.js · tema.js · atajos.js · vistas.js · export.js   auto-refresh, tema, Ctrl+K, vistas guardadas, CSV
```

El backend no calcula nada: el snapshot es crudo y el % sale en el navegador. La única dependencia
externa es Leaflet (cdnjs + teselas de OpenStreetMap), cargada recién al abrir Mapa.

## Desarrollo y verificación

```bash
cd panel
npm test                          # solo funciones puras
npm run fixture && npm run dev    # http://localhost:4321, datos sintéticos, cualquier contraseña
```

- **No hay harness de DOM.** Todo lo de `app.js` (`wire*`, dropdowns, toggles, foco, atajos, vistas
  guardadas) se verifica mirando el panel en el navegador, en tema claro y oscuro y a 390 px.
- `dev-server.mjs` no proxea `/api/chat`: el chat se prueba con `vercel dev` o en el deploy.
- Al buscar en `js/metrics.js` usar `grep -a`: contiene un byte NUL y grep lo toma por binario.
- El fixture genera de por sí ~60 registros con `declara_con_sin_criterio`; no es un bug. Los casos
  puestos a propósito tienen un `nombre` que empieza con `QA `.
- En tests, el `due_date` de una instancia tiene que ser el de su propio período; para que
  `isResuelta()` dé `true` no alcanza con ponerle un año viejo.
- Para contar columnas por regex usar `/<th[\s>]/g`: `/<th[^>]*>/` también matchea `<thead>`.
- Capturas headless: `data-theme` va en `<html>` con `claro`/`oscuro`; para anchos de celular, un
  `<iframe>` de 390 px (la ventana no baja de ~500).
- Rendimiento medido con ~5.200 instancias: 40 ms el render más pesado. No hace falta virtualizar ni paginar.

**Vercel:** Root Directory = `panel/`. `vercel.json` queda en `{}` (declarar `runtime` rompe el
deploy). Cada función agrega su directorio a `sys.path` antes de importar `_auth`/`_upstash`. Las
variables tienen que estar en Production, Preview **y** Development (`vercel env ls`). El error
`InvalidSchema: No connection adapters` significa URL y token de Upstash cruzados.

## Reglas de render y estado

- Todo texto del Excel o de ClickUp pasa por `escapeHtml` antes de interpolarse.
- **Agregar una pestaña son seis lugares**, y ninguno falla en runtime si falta: `TABS` (`state.js`),
  `renderizarTab` (`app.js`), `PESTANAS` (`atajos.js`), `PESTANAS_PANEL` y `_TABS_VALIDAS` (`chat.py`),
  y el `<nav id="tabs">` con su `<section>` (`index.html`). `tests/test_panel_chat.py` ata las listas de
  `chat.py` a `state.js`.
- **Render lazy:** solo se dibuja la pestaña activa; el resto queda sucia. Un handler que cambia estado
  y salta de pestaña llama a `marcarTodoSucio()` antes de `activarTab`.
- `state.fecha` es la única fuente de verdad del período; `anio`/`mes` se derivan con `anioMesDe`.
- El estado va al hash, salvo el snapshot, las filas expandidas y `evolucionOcultas`.
  `validarContraSnapshot` descarta de un link lo que ya no existe y conserva lo válido.
- Se renderiza con `innerHTML` y los renders no saben de animaciones: eso los mantiene testeables.
  `renderizarTab` mide el DOM antes (`capturar`) y anima después (`animarCambio`, `animaciones.js`).
- Un elemento con `display` propio necesita su regla `[hidden] { display: none }`.
- `Esc` limpia empresa, sucursal y drill-down, **no** el período ni la ventana. Con el dropdown de
  sucursal abierto, solo lo cierra.
- El auto-refresh (5 min y al recuperar el foco) manda `?desde=<generated_at>` y recibe
  `{"sin_cambios": true}` si no hay novedad. `publish_snapshot` escribe `panel:snapshot_generated_at`
  **después** de `panel:snapshot`. Si falla, se conserva el snapshot en memoria.
- "Descargar vista" exporta lo filtrado; "Todo el año", el dataset completo. El CSV del panel lleva
  separador de miles y el de `exportar_tareas.py` no, a propósito.

## Cumplimiento y ventanas de tiempo

- **%:** una instancia es *esperada* si cerró o ya venció; *cumple* si está cerrada, a tiempo o tarde.
  `clasificar`: < 50 bajo, < 80 medio, el resto alto. Se escribe "87 cumplidas de 95 esperadas"
  (`textoCumplimiento`).
- **Las seis ventanas filtran por `due_date`**, con fallback a `start_date` solo para `S/necesidad`.
  Así cada ventana contiene a la menor (hay test) y Evolución bucketea igual. No volver a `start_date`:
  una quincena llegó a mostrar más vencidas que su propio mes. `filtrarInstanciasPorFecha` y
  `filtrarInstanciasParaVentana` son de esa época y solo las usan tests.
- Una frecuencia entra al % solo si su período completo cabe en la ventana (`frecuenciasParaVentana`):
  en `mes`, hasta Mensual; en `trimestre`, hasta Trimestral; en `anio`, todas. `S/necesidad` nunca.
- **Dos filtros, según la pregunta:**
  - `filtrarPorVentana` (con frecuencia): todo lo que sea un **%** de cumplimiento.
  - `filtrarPorVentanaSinFrecuencia`: lo **operativo**, para no esconder una Mensual o una `S/necesidad`:
    Anomalías, Calidad, "Requiere atención", conteos por mes de Evolución, auditores del Mapa y las
    tools operativas del chat.
- `diasAtraso` redondea para arriba. `histogramaCierre` usa `ceil` del lado tarde, igual que ella, y
  `round` del lado temprano. Los bins son fijos, para comparar períodos.
- `deltaPuntos` es `null`, nunca 0, si un período no tiene resueltas. Tendencias con escala fija 0-100.
- **Un período en curso se compara contra el anterior a la misma altura** (`corteAnterior`): 23 días
  contra 23 días, y lo cerrado después del corte cuenta como abierto (`instanciasAlCorte`). Terminado el
  período, entero contra entero. Las columnas de los 12 períodos muestran siempre el % final, así que
  noviembre puede decir 69 en su columna y 58 en la comparación: es correcto.
- **`etiquetaPeriodo("semana")` usa el año calendario del lunes, no el ISO**, como `period_label()` de
  `renovar_tareas.py`: el lunes 29/12/2025 es `Semana 1 2025`, igual que en ClickUp.
- `rangoPeriodoTexto` delega en `rangoCalendario`, para que la etiqueta no se separe de los datos.

## Identidad de sucursales e instancias

- **El nombre de sucursal se repite entre empresas** (`MATRIZ` en 14). Todo gráfico "por sucursal"
  agrupa por `sucursal_clave` (`conSucursalClave`), nunca por `sucursal`; el Mapa ubica por
  `(empresa, sucursal)`; `Ctrl+K` aplica la empresa junto con la sucursal.
- `claveNatural` = `(empresa, sucursal, cod, periodo, sector_lista)`; cambia junto con
  `merge_instancias` y `purgar_instancias_antiguas.py`.
- **Filtro de sucursal:** `state.sucursales` es un array, `[]` = todas. Matchea por nombre. La clave del
  hash sigue siendo `sucursal`, repetida; no unirla por coma.
- Cambiar de empresa **vacía** la selección de sucursales; un link, en cambio, conserva las válidas.
- `poblarSucursales` reconstruye la lista; `sincronizarFiltroSucursal` actualiza etiqueta y tildes.
  Llamar a la segunda en todo camino que cambie `state.sucursales`. El buscador solo oculta filas.

## Pestañas

### Ejecutivo (por defecto)

- El ranking de empresas ignora los filtros de empresa y sucursal, para poder comparar.
- Ranking: punto gris = período anterior, punto de color = actual (`filaCambioHTML`).
- **"Ritmo del período"** (`ritmoPeriodo`): su último punto tiene que ser igual a la cifra grande. No
  existe en la ventana Hoy; con más de 62 días va por semana.
- **"Próximos vencimientos"** es siempre desde hoy, no desde el período en pantalla, y respeta empresa y
  sucursal. Las Diarias futuras no figuran porque se crean recién en su fecha.
- El tile de baja frecuencia cuenta todas; la tabla lista 10 y dice de cuántas.
- `titularEjecutivo` usa solo números que ya están en pantalla.
- **"Requiere atención"** se limita al período en pantalla. **"Arrastradas de baja frecuencia"**
  (`bajaFrecuenciaVencida`) lista las Trimestral a Anual vencidas de cualquier período del año, sin
  repetir las del bloque anterior (`excluir`), y alimenta también el tile.
- No confundirla con `tareasBajaFrecuencia` (kanban del Resumen): esa da el estado actual por
  `cod` + sucursal, con la instancia más reciente.
- El tile de anomalías muestra cantidad de criterios y `93 de 612 ejecutadas · 15%`. Su denominador no
  coincide con el del % principal porque incluye `S/necesidad`; se explica en el `title`. No alinearlos.

### Resumen

- Matriz sucursal × área (`matrizSucursalArea`), de peor a mejor. El % general, los estados y el atraso
  promedio están solo en el Ejecutivo: no repetirlos acá.

### Desglose

- La tendencia de cada fila (`miniColumnasHTML`) lleva el mismo filtro que la fila, salvo el de estado.
- La clave de una fila expandida es `cod::empresa::sucursal::sector`, armada en `render.js` y `app.js`.

### Evolución

- Heatmap mensual con cuatro niveles: empresa → sucursal → sector → tarea. Recibe siempre
  `state.snapshot.instances`, **nunca las filtradas**. "Por Empresa" ignora todos los filtros; los demás
  respetan solo el de empresa.
- El drill de empresa cambia el filtro global; los de sucursal y sector viven en `evolucionSucursal` y
  `evolucionSector`. El toggle limpia solo lo que el nivel destino no necesita.
- Dos gráficos de columnas: **instancias** (períodos generados) y **tareas** (controles distintos). El
  total de tareas es del año, no la suma de los meses. Comparten series, orden de colores y series
  apagadas. Top 5 + "Otras". Las series apagadas valen solo para su contexto (`contextoEvolucion`).

### Anomalías

- Una anomalía es un **criterio tildado** (`anomaliasDe`). Lo que declara CON ANOMALÍAS sin criterio
  tildado es un problema de carga y va a Calidad; no sumarlo acá.
- **Tasa** = ejecuciones afectadas / ejecuciones (`isCumplida`): instancias, no criterios, y sin las no
  ejecutadas. Por criterio, el denominador son las ejecuciones cuyo checklist lo incluye. Los chips
  recortan también el denominador (`ejecutadasSegun`). Es el modo por defecto del ranking.
- En modo tasa el orden es estrictamente por %, sin relegar ni atenuar muestras chicas: **una regla que
  depende de un dato que no está en pantalla se lee como un bug**. El detalle va en el tooltip.
- En `agruparAnomalias`, la tira y la racha se arman solo sobre lo ejecutado, incluidas las limpias.
  `ejecucionesConAnomalia` (numerador de la tasa) no es lo mismo que `ocurrencias`.
- Las vistas agrupadas y detalle comparten `anomaliasOrden` aunque no todas las columnas existan en
  ambas; no limpiarlo al cambiar. Sin orden explícito manda el de `agruparAnomalias`.

### Magnitud (tercera vista de Anomalías)

- Suma la evidencia en su unidad, declarada a mano en `unidades_evidencia.py`. La tabla viaja en el
  snapshot, fuera del cache de instancias.
- `normalizarCriterio` (JS) y `normalizar_criterio` (Python) tienen que dar lo mismo, y las constantes de
  atípicos están en ambos lados (hay tests).
- **Nunca mezclar unidades ni compensar faltante con sobrante.** `gs_otro` y `otro` no van a los tiles,
  solo a "Otras mediciones, por criterio", sin tabla única.
- Arqueos e inventarios van separados, cada uno con su escala. `origenGs` clasifica por nombre de tarea
  y devuelve `null` si no es ninguno (hoy, la 82 Aparceros): eso va a "Otras mediciones".
- **Atípicos:** sobre el tope de la unidad (`TOPES_ATIPICO`) o 1000× la mediana de su grupo, calculada
  sobre todo el snapshot. En Gs rige solo el tope. Quedan fuera de los totales y se listan aparte.
- Los incumplimientos se muestran como suma de casos, sin toggle. El gráfico mensual es siempre del año.
- `magnitud.js` no importa de `metrics.js`: sería un ciclo.

### Calidad

- Cubre el período en pantalla, igual que su tile del Ejecutivo; para el acumulado está la ventana Año.
- Los problemas de resultado y evidencia se evalúan solo sobre `status_type === "closed"` (`NO
  EJECUTADO` daría cientos de falsos positivos). `sin_responsable`, sobre todas.
- `anomalia_sin_evidencia`: declara CON ANOMALÍAS y un criterio tildado quedó en 0 (el default) o
  `null`. No incluye las que declaran SIN ANOMALÍAS: esas ya salen en `declara_sin_con_criterio`, y ahí
  lo correcto es destildar. La fila lista solo los criterios sin evidencia.
- Si cambia un detector, `necesita_revision_de_calidad` (`generar_snapshot_panel.py`) no puede quedar
  más angosta: decide qué se refetchea a diario.

### Mapa

- El auditor **no se geolocaliza** (decisión del usuario): se ubica en las sucursales de sus tareas.
- El select de empresa reenvía a `#filtro-empresa`; no crear un estado aparte.
- Varias sucursales comparten coordenada: `puntosDelMapa` las junta en un punto. Una sin coordenada se
  lista debajo del mapa. Sin CDN hay aviso y la tabla sigue funcionando.
- El mapa se destruye y recrea en cada render; `invalidateSize` va en `requestAnimationFrame`.

## Chat de IA

`chat.py` solo reenvía a Gemini; las tools corren en el navegador (`ejecutarTool`, `chat.js`) sobre
`state.snapshot.instances` y reusan `metrics.js`. El modelo ve solo lo que devuelven las tools. El formato es el
nativo de Gemini y no hay persistencia.

- **Modelo:** `GEMINI_MODEL` en `chat.py` (hoy `gemini-3.5-flash-lite`). Un 404 suele ser un modelo dado
  de baja. Es la capa gratis, elegida a sabiendas de que Google puede usar el contenido; tiene un límite
  bajo de requests, y el 429 lleva mensaje propio.
- **Saturación de Google (503):** `_pedir_a_gemini` alterna `GEMINI_MODEL` y `GEMINI_MODEL_RESPALDO`, hasta
  4 intentos y 40 s. Un fallo final viaja con `error: true` y `chat.js` saca esa pregunta del historial.
  Los `gemini-2.5-*` dan 404 con esta cuenta.
- La causa real de un error va a stderr. La API key va en el header `x-goog-api-key`, nunca en la URL.
- **La vista del panel se inyecta en código** (`aplicarVista`), no se confía al prompt: el modelo copia
  los filtros de forma inconsistente. Reglas:
  - Lo explícito del modelo gana; `empresa='todas'` es el opt-out. `campo='empresa'` queda exento.
  - Un `mes` sin `ventana` se descarta si el panel no está en `mes`: ante la duda, el número coincide
    con la pantalla. Para otro período, el modelo manda `ventana` junto con `mes`.
  - La fecha ancla se inyecta solo si la ventana no trae su propio parámetro (`traePeriodoPropio`).
- Lo que llega del navegador al system prompt se valida contra whitelists, en una sola línea y recortado.
- Las tools filtran con las mismas funciones que la pestaña equivalente; no reimplementar filtros.
- **Un parámetro faltante o ambiguo devuelve un error legible, nunca cero filas.** `resolverNombre`
  busca contra el dataset completo, no contra lo ya filtrado por período.
- `args.sucursal` puede llegar como array: usar `resolverSucursales`.
  `grep -n 'resolverNombre([^)]*args\.sucursal' panel/js/chat.js` no debe devolver nada.
- `responsable` llega unido por coma: agrupar con `paraAgrupar`/`porPersona`. La tarea de equipo cuenta
  para cada integrante.
- Una tool nueva se suma también a `GUIA_PREGUNTAS` (`chat.py`), y todo número visible en el panel debe
  salir de alguna tool: si no, el modelo lo inventa.
- `MAX_VUELTAS` = 6; la última se pide sin tools (`forzarRespuesta`). Por eso el prompt limita a 3 las
  llamadas "una por sucursal".
- Las tarjetas de resumen las arma el código (`construirTarjetaResumen`), no el modelo. El texto se
  muestra con `markdownLiteAHtml`, sin links, tablas ni código.
- **Ubicación** (decisión del usuario; no moverlo sin preguntar): desde 1240 px, el botón es la última
  pieza del riel y la conversación, un cajón de alto completo que sale de él. Desde 1600 px el cajón corre
  el contenido (`:has(.chat-panel--visible)`); entre 1240 y 1600 lo tapa, porque el encabezado no entraría
  en dos filas. Debajo de 1240 px no hay riel: píldora flotante abajo a la derecha. Es el único acceso.
- `#chat-contexto` muestra la vista sobre la que responde; lo pinta `pintarResumenFiltros`.
- `Esc` dentro del chat lo cierra y no toca los filtros.
- La luz del borde solo gira en hover/foco/abierto; `--chat-giro` y `--chat-luz` requieren `@property`.

## Diseño visual

"Sala de control" (2026-12-22): riel de navegación petróleo, fondo gris y paneles blancos. El usuario
pidió varias veces que no se vea genérico. Tipografía Archivo, con títulos y cifras a `font-stretch: 112%`.

- **El petróleo (`--color-acento`) es solo para controles**, nunca para datos. Verde, ámbar y rojo son
  solo de estado. Un dato sin estado va en gris: `--neutro-dato` / `--neutro-dato-fuerte`.
- **`--color-medio` es para texto y `--relleno-medio` para barras y puntos**: el ámbar que cumple
  contraste como texto se lee marrón como relleno.
- **`--serie-1..5` + `--serie-otras`** están validadas para daltonismo. No agregar un sexto color a mano:
  correr `validate_palette.js` del skill dataviz.
- **Los tokens de color viven en cuatro bloques:** `:root`, el `@media` oscuro,
  `:root[data-theme="oscuro"]` y `:root[data-theme="claro"]`. Cambiarlos en todos los que corresponda.
  El tema "sistema" no estampa `data-theme`. Los `--riel-*` son iguales en los dos temas y van solo en `:root`.
- **Todo el estilo vigente está en un único bloque al final de `styles.css`** ("Diseño vigente"), en
  `@media screen`: pisa las reglas base por orden y no afecta la impresión, que tiene su `@media print`.
  Editar ahí; no agregar otro bloque de overrides debajo.
- Cada sección va en un `.panel` (o `.card` hija directa de `.tab-panel`), con su `h2`. Nunca un panel
  dentro de otro. Los controles de la vista van arriba, en `.barra-vista`.
- **Gráfico principal del Ejecutivo** (`tendenciaColumnasHTML`): 12 períodos en escala fija 0-100; solo
  el período en pantalla lleva color de estado y un período sin datos es un hueco, no un 0. Cada columna
  lleva el panel a ese período (`data-ir-ancla`); en la ventana Año son meses y además pasa a Mes.
- Las columnas numéricas llevan `num`. Un tile en cero lleva `tile-cero`. La gravedad es un punto de
  color, con el texto en tinta. El nivel (Alto/Medio/Bajo) va siempre también en palabras.
- `.tiles` usa `auto-fit`, no un número fijo de columnas (hay test). Los montos en Gs llevan `tiles--montos`.
- Tooltips: `::after` sobre `[data-tooltip]`, que no existe dentro de un `<svg>` (ahí va `<title>`).
  Funcionan con hover, foco y tap.
- La línea de objetivo (80%) va solo en porcentajes, nunca en conteos.
- **Riel (desde 1240 px):** `#tabs` pasa a columna y el `<h1>` del encabezado se fija arriba con
  `position: fixed`; un `transform` o `filter` en `#app-header` lo rompería. El encabezado son dos filas
  y nada más, porque es `sticky`; muestra la sección y el período (`pintarTituloPeriodo`). Las vistas
  guardadas viven solo en `Ctrl+K`.
- **Debajo de 1240 px** las pestañas son una fila horizontal pegada arriba y el encabezado se va con el
  scroll. `.tabs-lista` conserva su `position: relative` (ancla de `#tabs-indicador`).
- **Nada puede desbordar la página de costado:** en celular el botón del chat queda fuera de pantalla.
  Una fila que no entre necesita su propio scroll. Verificar `scrollWidth` contra `clientWidth` a 390 px.
- En celular los filtros arrancan plegados.
- **Tablas como tarjetas (≤ 640 px):** una tabla `tabla-tarjetas` marca en cada `<td>` `tarjeta-primero` (lo
  que importa), `tarjeta-titulo` (la tarea) o `data-etiqueta`; un `<td>` sin marca sale sin rótulo.
- **Animaciones:** solo las que muestran un cambio de dato, de menos de 500 ms y nulas con
  `prefers-reduced-motion`. Cada elemento se identifica por su dato (`claveDeElemento`), nunca por su
  posición. Nada de gráficos 3D: la perspectiva deforma la comparación contra el 80%.
