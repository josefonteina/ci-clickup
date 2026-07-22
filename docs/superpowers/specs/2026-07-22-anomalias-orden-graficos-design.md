# Reordenar y cambiar gráficos de ranking en la pestaña Anomalías

## Contexto

La pestaña Anomalías del Panel de Control (`panel/js/render.js`, función `renderAnomalias`) muestra 4 gráficos de barras horizontales (ranking) antes de la tabla de detalle, cada uno agrupando las anomalías cargadas por un campo distinto: Área de Control, Código de Tarea, Criterio y Sucursal, en ese orden.

El usuario pidió cambiar el orden y el contenido de estos 4 gráficos.

## Cambio

**Orden actual:** Área de Control → Código de Tarea → Criterio → Sucursal

**Orden nuevo:** Sucursal → Área de Control → Sector → Criterio

Esto implica dos cambios sobre `renderAnomalias`:

1. **Reordenar** las 4 llamadas a `seccionRanking(...)` según el nuevo orden.
2. **Reemplazar** el ranking "Por Código de Tarea" (`rankingAnomalias(anomalias, "cod", "nombre")`) por un nuevo ranking "Por Sector" usando `rankingAnomalias(anomalias, "sector_lista")` — el mismo campo `sector_lista` que ya se muestra en la columna "Sector" de la tabla de detalle de esta misma pestaña y que ya usa la pestaña Desglose (`desglosePorSucursal` en `panel/js/metrics.js`).

El gráfico nuevo usa `filtroCampo: "sector_lista"` en `seccionRanking`/`rankingBarrasHTML`, para que el click-to-filter de la barra filtre la tabla de detalle por la columna correcta (que es `sector_lista`, no `sector`).

## Fuera de alcance / consecuencias aceptadas

- **Se pierde el click-to-filter por Código de Tarea** en esta pestaña: hoy se puede filtrar la tabla de detalle haciendo click en una barra del ranking "Por Código". Tras este cambio esa vía desaparece. La tabla de detalle sigue permitiendo ordenar y buscar por columna Código (`encabezadoOrdenable("cod", ...)`, buscador de texto libre) — no se agrega ninguna alternativa nueva de filtro por código.
- **Granularidad distinta de "Por Sector" según empresa:** para empresas sin columna `SECTOR` en el Excel (hoy APOLO IMPORT SA), `sector_lista` vale `"Tarea {cod}: {nombre}"` (una contenedora exclusiva por definición de tarea — ver `container_name_for` en `renovar_tareas.py`), por lo que el gráfico "Por Sector" mostrará en la práctica una barra por tarea, de forma muy similar a como se veía "Por Código". Para NEOMARKET SA, que sí declara sector en el Excel, el gráfico agrupará por sector real (ej. SALA VENTA, DEPÓSITO). Esta diferencia de granularidad entre empresas es un comportamiento existente del dato (`sector_lista` ya se comporta así en la tabla de detalle y en Desglose) y se acepta conscientemente, no es un bug a resolver en este cambio.

## Archivos afectados

- `panel/js/render.js`: función `renderAnomalias` — reordenar las 4 secciones y cambiar la definición del ranking de Código a Sector.

Sin cambios en:
- `panel/js/metrics.js` — `rankingAnomalias` ya es genérica (agrupa por cualquier campo); no requiere modificación, solo se la llama con `"sector_lista"` en vez de `"cod"`.
- `panel/js/charts.js` — `rankingBarrasHTML`/`barraHorizontalHTML` no cambian.
- CSS — sin cambios visuales de estilo, solo de contenido/orden.
- Tabla de detalle de Anomalías — columnas y comportamiento sin cambios.

## Verificación

No existen tests unitarios de `render.js` (es generación de HTML/DOM, cubierta hoy solo por verificación manual). Verificación:

1. Correr `vercel dev` en `panel/`.
2. Ir a la pestaña Anomalías con datos que tengan anomalías cargadas en más de una empresa (para ver ambos comportamientos de `sector_lista`).
3. Confirmar el orden de los 4 gráficos: Sucursal, Área de Control, Sector, Criterio.
4. Confirmar que hacer click en una barra del gráfico "Por Sector" filtra correctamente la tabla de detalle por esa sucursal/sector (columna Sector).
5. Confirmar que la tabla de detalle sigue permitiendo ordenar por columna Código y buscar por código en el buscador de texto libre.
