# Tercer nivel de expansión: detalle por período dentro de cada sucursal

Fecha: 2026-07-21

## Contexto

Tras el fix de "días de atraso" (ver `docs/superpowers/specs/2026-07-21-fixes-desglose-atraso-baja-frecuencia-design.md`), el usuario detectó un caso real (Tarea 115, BOX LUQUE) donde la fila de detalle por sucursal mostraba "1 día de atraso" junto a un 100% de cumplimiento. Verificado contra ClickUp real: no es un bug — el período del 2026-07-20 venció a las 23:59:59 y se cerró recién el 2026-07-21 a las 16:54 (~17hs tarde), lo que cuenta como "cumplida" (se cerró) pero también aporta 1 día de atraso al promedio de esa sucursal. El % de cumplimiento y el promedio de atraso son métricas independientes por diseño (documentado en CLAUDE.md).

El usuario entendió esto pero pidió que el desglose sea más claro: quiere ver **exactamente de qué fecha/período es el atraso**, no solo un promedio agregado por sucursal. Además pidió ver **todos los períodos**, uno por uno, no solo los que tuvieron atraso.

## Problema de volumen

Listar cada período individual de una sucursal puede ser mucho: para una tarea Diaria en la ventana "Año completo" son ~250 períodos (un día hábil por fila) por sucursal. El usuario eligió explícitamente resolver esto con un **tercer nivel de expansión con scroll interno**, en vez de limitar el detalle a la ventana "Mes" o mostrar todo sin límite.

## Diseño

### Arquitectura

Se extiende el patrón de expansión ya existente (código → sucursal) con un nivel más (sucursal → período):

```
Fila de código (clic expande)
  └─ Fila de detalle por sucursal (clic expande) [antes: no era clickeable]
       └─ Contenedor con scroll interno: fila por período
```

### `panel/js/metrics.js` — nueva función pura

```js
export function periodosDeSucursal(instances, cod, sucursal, now = new Date()) {
  return instances
    .filter((i) => i.cod === cod && i.sucursal === sucursal)
    .slice()
    .sort((a, b) => new Date(b.start_date ?? 0) - new Date(a.start_date ?? 0))
    .map((i) => ({
      periodo: i.periodo,
      estado: estadoPeriodo(i, now),
      diasAtraso: diasAtraso(i, now),
    }));
}
```

Ordena primero por `start_date` (instancias sin `start_date` quedan al final) y recién después mapea al objeto de salida — el objeto devuelto no incluye `start_date`, solo `periodo`/`estado`/`diasAtraso`, que es todo lo que `render.js` necesita.

`estadoPeriodo(instance, now)` es una función auxiliar nueva que clasifica cada instancia en uno de 4 estados, reutilizando `isCumplida`/`isResuelta`/`diasAtraso` ya existentes:
- `cumplida_a_tiempo`: cerrada (`status_type === "closed"`) y `diasAtraso === null` (no hubo atraso).
- `cumplida_tarde`: cerrada y `diasAtraso !== null` (se cerró después de vencer).
- `vencida_abierta`: no cerrada y `diasAtraso !== null` (venció y sigue abierta).
- `en_plazo`: no cerrada y `diasAtraso === null` (todavía no vence).

Ordena del período más reciente al más antiguo (más útil para ver problemas recientes primero).

### `panel/js/render.js`

- La fila de detalle de sucursal (`filaDetalleSucursalHTML`) pasa a ser clickeable (`data-toggle-expandir-periodo`, `role="button"`, mismo ícono ▸/▼ que ya usa la fila de código), usando una clave compuesta `${cod}::${sucursal}` para saber si está expandida.
- Al expandir, se agrega una única `<tr>` adicional inmediatamente después de la fila de detalle de sucursal, con un `<td colspan="7">` que contiene un `<div class="periodos-scroll">` (CSS: `max-height` fijo + `overflow-y: auto`) con una fila por período dentro (etiqueta del período, estado en texto/badge, días de atraso si aplica). Así se agrega una sola `<tr>` nativa a la tabla principal por sucursal expandida, sin importar cuántos períodos tenga adentro — el volumen vive dentro del `<div>` con scroll, no en filas de tabla.
- El resumen actual de la fila de sucursal (`↳ BOX LUQUE · Diario · 1 día de atraso`) se mantiene sin cambios como vista previa; el detalle por período es adicional, no un reemplazo.

### `panel/js/app.js`

- Nuevo estado de expansión `periodosExpandido` (un `Set<string>` con claves `${cod}::${sucursal}`), gestionado igual que el `desgloseExpandido` existente: se pasa a `renderDesglose`, se togglea en el handler de click, dispara un re-render.

### Alcance

- Se muestran **todos** los períodos de la sucursal dentro de la ventana seleccionada (mes o año completo), no solo los que tuvieron atraso — usando el mismo filtro (`instanciasParaTabla`) que ya alimenta el nivel de sucursal, sin lógica de filtrado nueva.
- No se toca `desglosePorSucursal`, `atrasoAgregado`, `agruparYCalcularAtraso`, `anomaliasDe`, `renderAnomalias`, ni ningún archivo de export/CSV.
- No se pagina ni se trunca la lista de períodos dentro del contenedor con scroll — el scroll interno es la única mitigación de volumen, según lo elegido por el usuario.

## Testing

- `panel/js/metrics.test.js`: tests para `periodosDeSucursal` cubriendo los 4 estados (`cumplida_a_tiempo`, `cumplida_tarde`, `vencida_abierta`, `en_plazo`) y el orden cronológico descendente por `start_date`.
- `panel/js/render.js` y `panel/js/app.js` siguen sin tests automatizados, consistente con la convención ya existente en este proyecto para código de DOM — se verifica manualmente en `vercel dev`.
