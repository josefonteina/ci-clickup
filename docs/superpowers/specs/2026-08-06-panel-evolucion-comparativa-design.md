# Pestaña "Evolución": comparativo mensual de cumplimiento por empresa y por sucursal

Fecha: 2026-08-06

## Contexto

El panel hoy muestra el % de cumplimiento agregado de la selección activa (Resumen) y una tendencia mensual de una sola serie dentro de Desglose (`tendenciaMensual`, barras verticales, visible solo con ventana "Año completo", respeta los filtros globales de empresa/sucursal). El usuario pidió poder comparar **cómo va cerrando el cumplimiento mes a mes, entre empresas y entre sucursales** — algo que la tendencia actual no cubre porque solo grafica una serie a la vez (la que resulte de los filtros globales).

El panel tiene ~15 empresas y hasta ~26 sucursales en una sola empresa (NEOMARKET SA). Un gráfico de líneas clásico con una serie por empresa/sucursal deja de ser legible por encima de 7-8 series (más allá de ese punto ninguna paleta categórica garantiza distinguir los colores) — hace falta una forma que escale a ese volumen sin perder detalle por fila.

## Decisiones tomadas con el usuario

- **Forma visual:** tabla-heatmap, no gráfico de líneas. Filas = empresa o sucursal, columnas = Ene–Dic + una columna "Promedio". Cada celda combina color (clasificación alto/medio/bajo/sin_datos, las mismas que ya usa todo el panel) y el % como texto — nunca color solo. Al ser una tabla HTML real, es su propia vista de datos accesible; no hace falta un componente alternativo para lectores de pantalla.
- **Dos modos, un toggle** (mismo patrón visual que "Agrupar por" en Desglose):
  - **Por Empresa** (default): siempre las ~15 empresas completas — ignora los filtros globales de empresa/sucursal.
  - **Por Sucursal**: sucursales de la empresa activa en el filtro global de Empresa — ignora el filtro global de Sucursal (para no reducir la comparación a una sola fila). Si el filtro global está en "Todas las empresas", se muestra un estado vacío pidiendo elegir una.
- **Drill-down:** en modo "Por Empresa", click en el nombre de una fila selecciona esa empresa en el filtro global de Empresa y cambia el toggle a "Por Sucursal" automáticamente.
- **Ubicación:** pestaña nueva "Evolución", junto a Resumen/Desglose/Anomalías/Histórico.
- **Redundancia:** se elimina la sección "Evolución mensual" (una sola serie) de Desglose — la pestaña nueva cubre el mismo concepto con más detalle.
- **Alcance temporal:** siempre el año seleccionado en el estado global (`state.anio`), igual que ya usa la tendencia mensual actual. No se agrega un selector de año propio.
- **Frecuencias incluidas:** las mismas que ya usa la ventana "Año completo" (`filtrarInstanciasParaVentana` con `ventana: "anio"`) — excluye `S/necesidad`, igual que hoy.

## Diseño

### `panel/js/metrics.js`

Nueva función pura, reutilizando `tendenciaMensual` y `calcularCumplimiento` ya existentes:

```js
export function tendenciaMensualComparativa(instances, campo, now = new Date()) {
  const grupos = new Map();
  for (const inst of instances) {
    const key = inst[campo];
    if (!grupos.has(key)) grupos.set(key, []);
    grupos.get(key).push(inst);
  }
  return Array.from(grupos.entries())
    .map(([key, group]) => ({
      [campo]: key,
      meses: tendenciaMensual(group, now),
      ...calcularCumplimiento(group, now),
    }))
    .sort((a, b) => (b.porcentaje ?? -1) - (a.porcentaje ?? -1));
}
```

- `campo` es `"empresa"` o `"sucursal"`.
- `meses` trae el desglose de 12 meses (mismo shape que ya devuelve `tendenciaMensual`: `{ mes, esperadas, cumplidas, porcentaje }`).
- El spread de `calcularCumplimiento(group, now)` da el promedio general del grupo, usado para la columna "Promedio" y para ordenar las filas de mejor a peor cumplimiento (mismo criterio que ya usan `porSucursal` en Resumen y `grupos` en Desglose).
- No filtra por año ni por frecuencia — eso es responsabilidad del caller (`renderEvolucion`), igual que hoy hace `renderDesglose` antes de llamar a `tendenciaMensual`.

### `panel/js/charts.js`

Nueva función pura para la celda de la matriz, mismo patrón que `barraHorizontalHTML`/`barraVerticalHTML`:

```js
export function celdaMatrizHTML({ porcentaje, tooltip }) {
  const clasificacion = clasificar(porcentaje); // import desde metrics.js
  const texto = porcentaje === null ? "—" : `${porcentaje}%`;
  const atributoTooltip = tooltip ? ` data-tooltip="${escapeHtml(tooltip)}"` : "";
  return `<td class="celda-mes celda-${clasificacion}"${atributoTooltip}>${texto}</td>`;
}
```

`clasificar` ya vive en `metrics.js`; `charts.js` no importa hoy de `metrics.js` (la dependencia va al revés: `render.js` importa de ambos) — se agrega ese import puntual, sin crear un ciclo porque `metrics.js` no importa de `charts.js`.

### `panel/js/render.js`

Nueva función `renderEvolucion(container, instances, { empresa, anio, modo, busqueda })`:

1. Si `modo === "sucursal"` y `empresa === "todas"`: `container.innerHTML` con el toggle + `<p class="estado-vacio">Elegí una empresa en el filtro para comparar sus sucursales.</p>`, sin tabla.
2. Si no:
   - `base = modo === "sucursal" ? instances.filter(i => i.empresa === empresa) : instances`
   - `filtradas = filtrarInstanciasParaVentana(base, { ventana: "anio", anio, mes: null })`
   - `campo = modo === "empresa" ? "empresa" : "sucursal"`
   - `filas = tendenciaMensualComparativa(filtradas, campo)`
   - Si `busqueda`: filtrar `filas` por `String(f[campo]).toLowerCase().includes(busqueda.toLowerCase())`.
3. Render: leyenda estática de 4 swatches (Alto/Medio/Bajo/Sin datos, no clickeables — solo referencia de color), toggle de modo, buscador (`#evolucion-buscador`, mismo patrón que `#desglose-buscador`), y la tabla envuelta en `.tabla-scroll`:
   - `<th class="celda-entidad" data-evolucion-drill data-valor="${key}" role="button" tabindex="0">` solo cuando `modo === "empresa"` (drill-down); en modo sucursal la celda de nombre no es clickeable.
   - 12 `celdaMatrizHTML(...)` (uno por mes, `tooltip` = `"${cumplidas} de ${esperadas} instancias cumplidas"` o `null` si `porcentaje === null`).
   - Celda final "Promedio" con la misma lógica de color/texto que una celda de mes, usando el `porcentaje`/`cumplidas`/`esperadas` generales de la fila.
   - Si `filas.length === 0`: `<p class="estado-vacio">No hay tareas para esta selección.</p>` en vez de la tabla.

Se elimina de `renderDesglose`:
- El bloque `tendencia` (cálculo + render de "Evolución mensual").
- El import de `tendenciaMensual` en `render.js` (sigue exportada desde `metrics.js` porque la usa `tendenciaMensualComparativa` y sus propios tests).
- Se evalúa en implementación si `barraVerticalHTML` (`charts.js`) queda sin otros usos — de ser así, se elimina junto con su test, ya que el proyecto evita código muerto.

### `panel/js/app.js`

- Nuevo tab: `<button data-tab="evolucion">Evolución</button>` y `<section id="tab-evolucion" class="tab-panel" hidden></section>` en `index.html` — la lógica genérica de tabs (`activarTab`, `#tabs button`) ya soporta cualquier tab nuevo sin cambios.
- Nuevo estado: `state.evolucionModo = "empresa"`, `state.evolucionBusqueda = ""`.
- `rerender()` llama a `renderEvolucion(document.getElementById("tab-evolucion"), state.snapshot.instances, { empresa: state.empresa, anio: state.anio, modo: state.evolucionModo, busqueda: state.evolucionBusqueda })` — nótese que usa `state.snapshot.instances` (sin pasar por `instanciasFiltradas()`), porque el modo "Por Empresa" ignora los filtros globales por diseño y el modo "Por Sucursal" solo respeta el de empresa.
- `wireFiltros()`: agrega el toggle de modo (mismo patrón que `#toggle-ventana`/`#toggle-agrupar`) y el drill-down (`[data-evolucion-drill]` → setea `state.empresa`, sincroniza el `<select>` de filtro de empresa y `poblarSucursales`, pone `state.evolucionModo = "sucursal"`, re-renderiza).
- `BUSQUEDA_STATE_KEY` gana la entrada `"evolucion-buscador": "evolucionBusqueda"` — el manejador de `input` ya genérico no necesita más cambios.

### `panel/styles.css`

- `.celda-mes`, `.celda-entidad`: padding, `text-align: center` (celdas), tipografía numérica tabular (`font-variant-numeric: tabular-nums`) para que los % no salten de ancho entre filas.
- `.celda-alto/.celda-medio/.celda-bajo/.celda-sin_datos`: fondo tintado (`color-mix` sobre `--color-alto/medio/bajo/sin-datos`, mismas variables que ya existen) + color de texto con contraste verificado (ver "Riesgos" abajo) — es un uso nuevo de estas variables (antes solo como texto o relleno de barra/donut, nunca como fondo detrás de texto), así que el contraste no está heredado de ningún estilo existente y se valida en implementación.
- Columna de nombre (`.celda-entidad`) con `position: sticky; left: 0` + `background` opaco, para no perder el nombre de fila al scrollear los meses en mobile — misma idea que ya usa `.tabla-scroll` para el resto de las tablas anchas del panel, extendida con sticky porque acá las columnas son fijas (meses) y muchas (13).

## Riesgos / verificación pendiente en implementación

- **Contraste de las celdas tintadas:** antes de cerrar la tarea, verificar que el texto de cada celda cumple ≥4.5:1 contra su fondo tintado, en modo claro y oscuro (los tokens `--color-alto/medio/bajo/sin-datos` ya cambian entre temas). Si algún par falla, ajustar la opacidad del tinte, no el color base.
- **Volumen en modo Por Sucursal:** NEOMARKET SA tiene ~26 sucursales — la tabla puede quedar larga verticalmente. Se acepta scroll vertical de página normal (sin virtualización); el buscador ya mitiga el caso de necesitar encontrar una sucursal puntual.

## Alcance

- No se agrega selector de año propio para esta pestaña — reutiliza `state.anio` (cambiable hoy solo indirectamente, vía el input de mes con ventana "Mes actual", mismo mecanismo que ya usa Desglose).
- No se toca `exportar_tareas.py`, `generar_snapshot_panel.py`, ni el CSV descargable del panel (`export.js`) — esta pestaña es puramente de lectura sobre datos que el snapshot ya trae.
- No se pagina ni se limita la cantidad de filas — el buscador y el scroll (horizontal contenido + vertical de página) son la única mitigación de volumen, consistente con el criterio ya usado en `docs/superpowers/specs/2026-07-21-desglose-por-periodo-design.md`.
- No se modifica `tendenciaMensual` ni su firma — se reutiliza tal cual.

## Testing

- `panel/js/metrics.test.js`: tests para `tendenciaMensualComparativa` — agrupa por `campo`, cada grupo trae 12 meses, orden descendente por `porcentaje` general, grupos sin ninguna instancia resuelta quedan con `porcentaje: null` sin romper el orden.
- `panel/js/charts.test.js`: tests para `celdaMatrizHTML` — clasificación correcta según `porcentaje`, texto `"—"` cuando es `null`, atributo `data-tooltip` presente/ausente según corresponda.
- `panel/js/render.js` y `panel/js/app.js` siguen sin tests automatizados para lógica de DOM, consistente con la convención ya existente en este proyecto — se verifica manualmente en `vercel dev` (incluida la verificación de contraste mencionada arriba).
