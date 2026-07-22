# Filtros cruzados (cross-filter) en la pestaña Anomalías

## Contexto

La pestaña Anomalías del Panel de Control muestra 4 gráficos de ranking (Sucursal, Área de Control, Sector, Criterio — ver `docs/superpowers/specs/2026-07-22-anomalias-orden-graficos-design.md`) por encima de una tabla de detalle.

Hoy, hacer click en una barra de cualquiera de los 4 gráficos filtra **solo la tabla de detalle** (los propios gráficos siguen mostrando los totales sin filtrar), y el filtro es único: un segundo click en otra barra (de cualquier gráfico) **reemplaza** el filtro anterior en vez de sumarse. El usuario quiere poder combinar varios filtros a la vez (ej. Sucursal=CD SAN LORENZO **y** Área=OPERACIONES simultáneamente) y que los 4 gráficos reflejen los filtros activos, no solo la tabla.

## Alcance

Este cambio aplica **únicamente a la pestaña Anomalías**. Las pestañas Resumen y Desglose no se tocan: siguen usando el mecanismo de filtro único compartido (`state.filtro`) que ya tienen hoy, incluyendo el chip que salta de Resumen a Desglose (`filtroTab`).

## Modelo de datos

Nuevo estado en `panel/js/app.js`: `state.anomaliasFiltros` — un array de `{ campo, valor }`, independiente y sin relación con `state.filtro` (que sigue existiendo tal cual para Resumen/Desglose). Como máximo un filtro activo por campo (`sucursal`, `area`, `sector_lista`, `criterio`); distintos campos se combinan con AND.

Persistencia: los filtros de Anomalías se mantienen al cambiar de pestaña y volver, y al cambiar empresa/sucursal/ventana/mes (mismo comportamiento que tiene hoy el filtro único) — solo se quitan a mano.

## Reglas de interacción (click)

Al hacer click en una barra con campo `C` y valor `V`, dentro de la pestaña Anomalías:

1. Si no hay ningún filtro activo para el campo `C` → se agrega `{ campo: C, valor: V }`.
2. Si ya hay un filtro activo para `C` con un valor **distinto** de `V` → se reemplaza (no se acumulan dos valores del mismo campo a la vez).
3. Si ya hay un filtro activo para `C` con el **mismo** valor `V` → se saca (toggle off).

Cada chip de filtro activo también tiene su propio botón ✕ para sacar ese filtro puntual, sin afectar a los demás. No hay botón "limpiar todos" (no se pidió; alcanza con sacar cada uno individualmente — YAGNI).

## Cálculo de los gráficos (self-exclusion / cross-filter estándar)

Cada uno de los 4 gráficos se calcula excluyendo el filtro de su **propio** campo, pero aplicando todos los demás filtros activos:

- Gráfico de Sucursal: se calcula con los filtros activos de Área/Sector/Criterio (si los hay), pero **no** con el propio filtro de Sucursal — así sigue mostrando todas las sucursales (bajo el resto de condiciones), resaltando la que está activa, permitiendo cambiar de una sucursal a otra con un solo click sin tener que sacar el filtro primero.
- Mismo criterio simétrico para los otros 3 gráficos.

La tabla de Detalle, en cambio, aplica **todos** los filtros activos a la vez (intersección completa, AND sobre los N campos) — ahí sí se quiere ver únicamente las filas que matchean todas las condiciones.

Caso de borde aceptado: si la combinación de filtros de otros ejes deja a la barra actualmente activa de un gráfico sin ningún dato (count = 0), esa barra simplemente no aparece en su ranking aunque el chip siga activo — es el comportamiento estándar de cualquier cross-filter (Tableau/Power BI) y no se considera un bug.

## Dónde vive cada pieza

**`panel/js/metrics.js`** (funciones puras, con tests — es la lógica con más superficie de bug de todo el cambio):
- `aplicarFiltros(anomalias, filtros)`: intersección AND genérica — aplica secuencialmente cada `{campo, valor}` de `filtros` sobre `anomalias`, comparando `String(fila[campo]) === String(valor)`.
- `toggleFiltro(filtros, campo, valor)`: dada la lista actual de filtros y un click nuevo, devuelve la lista resultante aplicando las 3 reglas de interacción de arriba. No toca el DOM ni el estado global — recibe y devuelve arrays planos.

**`panel/js/render.js`** (`renderAnomalias`):
- Cambia su firma: recibe `filtros` (array) en vez de `filtro` (objeto único).
- Para cada uno de los 4 gráficos, arma el subconjunto con `aplicarFiltros(anomaliasBase, filtros.filter(f => f.campo !== campoDelGrafico))` antes de llamar a `rankingAnomalias`.
- Para la tabla de Detalle, usa `aplicarFiltros(anomaliasBase, filtros)` (todos los filtros).
- Renderiza un chip por cada entrada de `filtros` (ver sección UI).

**`panel/js/app.js`**:
- Agrega `anomaliasFiltros: []` al estado inicial.
- En el click handler: si el click de `[data-filtro-campo]` ocurre con la pestaña Anomalías activa (y no trae `data-filtro-tab`, que sigue siendo exclusivo del salto Resumen→Desglose), usa `toggleFiltro` para actualizar `state.anomaliasFiltros` en vez de `state.filtro`.
- En el manejo de `[data-limpiar-filtro]`: si el botón trae `data-campo`, saca solo esa entrada de `state.anomaliasFiltros`; si no trae `data-campo` (chips de Resumen/Desglose), sigue limpiando `state.filtro` como hoy.
- Pasa `filtros: state.anomaliasFiltros` a `renderAnomalias` en `rerender()`.

**`panel/js/charts.js`** (`rankingBarrasHTML`):
- Nuevo parámetro opcional `valorActivo`: si se pasa, cada barra cuyo valor coincida (`String(r[campo]) === String(valorActivo)`) se marca `activa: true` (reutiliza el soporte que `barraHorizontalHTML` ya tiene para esto, usado hoy en Desglose). Sin este parámetro, el comportamiento no cambia (compatibilidad hacia atrás, aunque en la práctica el único llamador es `renderAnomalias`).

## UI de los chips

En vez del chip único genérico de hoy (`Filtrado: <valor> ✕`), se muestra un chip por cada filtro activo, con el nombre del campo para que no sea ambiguo al haber varios a la vez:

```
Sucursal: CD SAN LORENZO ✕     Área de Control: OPERACIONES ✕
```

Mapeo de campo a etiqueta: `sucursal` → "Sucursal", `area` → "Área de Control", `sector_lista` → "Sector", `criterio` → "Criterio" (mismos textos que los títulos de cada gráfico).

Los chips ya son `inline-flex` (se acomodan uno al lado del otro), pero hoy no tienen separación entre sí al no haber nunca más de uno. Se envuelven en un contenedor simple con `gap` en `panel/styles.css` para que no queden pegados cuando hay varios.

## Fuera de alcance

- Resumen y Desglose no cambian: siguen con `state.filtro` único tal cual existe hoy.
- El buscador de texto libre y el orden de columnas de la tabla de Detalle no cambian de comportamiento — solo ahora operan sobre el resultado de la intersección de varios filtros en vez de uno solo (mismo punto de aplicación que hoy, después del filtrado).
- No se agrega un botón "limpiar todos los filtros" — cada chip se saca individualmente, o clickeando de nuevo la barra activa.
- No se permite elegir más de un valor para el mismo campo a la vez (ej. dos sucursales simultáneas con OR) — un click en otra barra del mismo gráfico reemplaza, no suma.

## Testing

- `panel/js/metrics.test.js`: tests nuevos para `aplicarFiltros` (intersección con 0, 1 y 2+ filtros) y `toggleFiltro` (agregar, reemplazar, toggle-off, con múltiples campos independientes).
- `panel/js/render.js` y `panel/js/app.js` no tienen tests unitarios (convención ya establecida en este proyecto — ver spec previa de la misma pestaña). Verificación manual vía `vercel dev`:
  1. Click en una barra de Sucursal → aparece su chip, la tabla se filtra, los otros 3 gráficos se acotan por esa sucursal, y el propio gráfico de Sucursal sigue mostrando todas las sucursales con la elegida resaltada.
  2. Click en una barra de Área de Control (con el filtro de Sucursal ya activo) → aparecen los 2 chips, la tabla queda con la intersección de ambos, y cada gráfico excluye solo su propio eje del cálculo.
  3. Click de nuevo en la misma barra de Sucursal ya activa → se saca ese filtro (chip desaparece), el de Área sigue.
  4. Click en la ✕ de un chip → saca ese filtro puntual sin afectar al otro.
  5. Cambiar de pestaña y volver a Anomalías → los filtros siguen activos.
  6. El buscador de texto libre y el orden de columnas de la tabla siguen funcionando sobre el resultado filtrado.
