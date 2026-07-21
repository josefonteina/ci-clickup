# Desglose por sucursal en la tabla "Por Código de Tarea"

## Problema

En la pestaña Desglose del Panel de Control, la tabla "Por Código de Tarea"
(`panel/js/render.js`, `renderDesglose`) muestra una fila por código con una
columna `Frecuencia`. Esa columna se calcula con `frecuenciaDe(cod)`, que toma
la frecuencia de la **primera** instancia encontrada con ese código —
sin importar la sucursal.

Cuando un mismo código de tarea tiene distinta frecuencia según la sucursal
(ej. Tarea 115: mensual en algunas sucursales, diaria en otras), la tabla
muestra una sola frecuencia arbitraria, que no representa la realidad de la
tarea agregada. El renglón agregado (esperadas 9, cumplidas 1, 11%) sigue
siendo correcto — es solo la etiqueta de frecuencia la que miente.

## Solución

1. La fila principal por código deja de mostrar la columna `Frecuencia`. Sigue
   mostrando el agregado real: Esperadas, Cumplidas, %, Días de atraso —
   sumando todas las sucursales, cualquiera sea su frecuencia individual.
2. La fila es expandible (acordeón inline): al hacer click, se despliegan
   sub-filas debajo, una por sucursal, cada una con su propia Frecuencia,
   Esperadas, Cumplidas, %, Días de atraso.
3. Este comportamiento aplica a **todas** las filas de código, no solo a las
   de frecuencia mixta — consistencia de interacción en toda la tabla, y
   sigue siendo útil ver el desglose por sucursal aunque la frecuencia sea
   uniforme.
4. Se pueden tener varias filas expandidas simultáneamente (no es un
   acordeón exclusivo de una sola fila a la vez).

## Capa de datos (`panel/js/metrics.js`)

Nueva función pura:

```js
export function desglosePorSucursal(instances, cod) {
  const delCod = instances.filter((i) => i.cod === cod);
  const porSucursal = agruparYCalcular(delCod, "sucursal");
  const atrasoPorSucursal = new Map(
    agruparYCalcularAtraso(delCod, "sucursal").map((a) => [a.sucursal, a])
  );
  const frecuenciaDe = (sucursal) =>
    delCod.find((i) => i.sucursal === sucursal)?.frecuencia ?? "";

  return porSucursal
    .map((s) => ({
      ...s,
      frecuencia: frecuenciaDe(s.sucursal),
      atrasoPromedioDias: atrasoPorSucursal.get(s.sucursal)?.promedioDias ?? null,
    }))
    .sort((a, b) => a.sucursal.localeCompare(b.sucursal));
}
```

- Reutiliza `agruparYCalcular` y `agruparYCalcularAtraso`, ya existentes —
  mismo patrón que usa hoy `renderDesglose` para la fila por código.
- `frecuenciaDe` aquí es segura: dentro de una sucursal, un mismo código
  tiene una única frecuencia (la ambigüedad ocurre solo *entre* sucursales,
  que es justo el nivel al que estamos bajando el desglose).
- Orden alfabético por sucursal — es una vista de detalle, no un ranking.
- `instances` recibido debe ser el mismo conjunto ya filtrado por ventana
  (`filtrarInstanciasParaVentana`) y por el filtro activo que usa la tabla
  principal (`instanciasParaTabla` en `renderDesglose`) — el desglose de un
  código respeta los mismos filtros que ya determinan qué instancias entran
  en su fila agregada.

`renderDesglose` dentro de `render.js` deja de calcular `frecuencia` por
código vía `frecuenciaDe(cod)`, que se elimina. Deja de incluirse en el
objeto `porCodigo` y en la tabla.

## Tabla y renderizado (`panel/js/render.js`)

**Columnas de la fila de código** (antes: Código, Nombre, Área, Frecuencia,
Esperadas, Cumplidas, %, Días de atraso):

```
▸  Código  Nombre  Área  Esperadas  Cumplidas  %  Días de atraso
```

- Primera columna: ícono expandir/colapsar (▸ cerrado / ▼ abierto).
- Toda la fila es clickeable (no solo el ícono), con `role="button"` y
  `tabindex="0"` — mismo patrón de accesibilidad por teclado (Enter/Espacio)
  que ya maneja el listener global en `app.js` (línea ~170) para otros
  elementos `[role="button"]`.
- El resto de las columnas (Código, Nombre, Área, Esperadas, Cumplidas, %,
  Días de atraso) no cambian de significado ni de orden relativo entre sí.

**Sub-filas** (una por sucursal, solo si el código está expandido):

```
—  Sucursal  Frecuencia  Esperadas  Cumplidas  %  Días de atraso
```

- Visualmente indentadas y con fondo sutil distinto (clase CSS nueva,
  ej. `.fila-detalle-sucursal`) para diferenciarlas de las filas de código.
- Mismo esquema de color por clasificación (`clasificar(porcentaje)`) que ya
  usan las filas de código (`fila-alto`/`fila-medio`/`fila-bajo`).
- No son clickeables ni tienen su propio expand — es el nivel hoja.

**Orden y búsqueda existentes**: sin cambios de comportamiento — siguen
operando únicamente sobre las filas de código (ordenar por columna, buscar
por código/nombre). Si un código expandido queda filtrado por una búsqueda,
sus sub-filas de sucursal lo acompañan (se ocultan junto con la fila padre).

## Estado (`panel/js/app.js`)

Nuevo campo en `state`:

```js
desgloseExpandido: new Set(), // códigos de tarea actualmente expandidos
```

- El click sobre una fila de código (nuevo selector `[data-toggle-expandir]`
  con `data-cod`) hace toggle: si el código está en el Set lo saca, si no
  está lo agrega, y llama a `rerender()`.
- Al ser parte de `state` (no derivado del render), el conjunto de códigos
  expandidos persiste correctamente a través de cambios de orden, búsqueda,
  filtro de ventana, o cambio de empresa/sucursal en los selectores globales
  — no se resetea con cada `rerender()`.
- No se persiste entre sesiones (recarga de página) ni se resetea
  explícitamente al cambiar de pestaña — vive mientras dura la sesión del
  navegador, igual que el resto del `state` del panel hoy.

`renderDesglose` recibe `desgloseExpandido` como parte de sus opciones y lo
usa para decidir, por cada fila de código, si renderiza sus sub-filas de
sucursal (llamando a `desglosePorSucursal`) y qué ícono mostrar.

## Estilos (`panel/styles.css`)

- Nueva clase para sub-filas (fondo sutil, indentación en la primera celda
  de texto, sin el borde/padding pesado de una fila normal).
- Rotación del ícono ▸→▼ vía transición CSS simple al expandir (igual de
  liviano que el resto del panel, sin animaciones nuevas de librería).

## Fuera de alcance

- No se modifica el gráfico de barras de arriba (agrupado por
  área/frecuencia/sucursal/responsable vía el toggle existente) — el cambio
  es exclusivo de la tabla "Por Código de Tarea".
- No se agrega un nuevo nivel de filtro clickeable en las sub-filas de
  sucursal (no setean `state.filtro` al hacer click) — son de solo lectura,
  el filtrado por sucursal ya existe vía el toggle "Sucursal" del gráfico de
  barras de arriba.
- No se persiste `desgloseExpandido` en localStorage ni se sincroniza con la
  URL — se resetea al recargar la página.
