# Separar el chip "N con atraso" en vencidas sin cerrar / cumplidas con atraso

Fecha: 2026-07-22

## Contexto

En la pestaña Resumen del Panel de Control, el chip informativo "N con atraso · X d prom." (`panel/js/render.js:38`) mezcla dos situaciones muy distintas bajo un mismo número:

- Instancias que **siguen abiertas y ya vencieron** (el auditor todavía no cumplió el período).
- Instancias que **se cumplieron, pero después de la fecha límite** (el auditor cerró tarde).

Ambas están cubiertas hoy por `atrasoAgregado` (`panel/js/metrics.js:133`), que solo filtra por `diasAtraso(i) !== null` sin distinguir si la instancia está cumplida o no. El usuario quiere ver esas dos cantidades por separado, ya que representan riesgos distintos: una tarea vencida sin cerrar es un pendiente activo; una tarea cumplida tarde es historial.

El panel ya tiene el concepto de esta distinción en otro lugar: `estadoPeriodo()` (`panel/js/metrics.js:181`) clasifica cada instancia vencida como `"vencida_abierta"` o `"cumplida_tarde"`, y esas mismas etiquetas ya se usan en el detalle expandible de períodos (`ETIQUETAS_ESTADO_PERIODO`, `panel/js/render.js:85-90`) y tienen clases CSS de color ya definidas (`badge-vencida_abierta`, `badge-cumplida_tarde`, `panel/styles.css:68-70`). Este diseño reutiliza esa distinción en vez de introducir un concepto nuevo.

## Cálculo: `atrasoAgregadoPorEstado` (`panel/js/metrics.js`)

Nueva función que separa el conteo que hoy hace `atrasoAgregado`, agrupando por `isCumplida`:

```js
export function atrasoAgregadoPorEstado(instances, now = new Date()) {
  const conAtraso = instances.filter((i) => diasAtraso(i, now) !== null);
  const resumir = (grupo) => ({
    cantidad: grupo.length,
    promedioDias: grupo.length === 0 ? null : Math.round(grupo.reduce((a, i) => a + diasAtraso(i, now), 0) / grupo.length),
  });
  return {
    vencidas: resumir(conAtraso.filter((i) => !isCumplida(i))),
    cumplidasTarde: resumir(conAtraso.filter(isCumplida)),
  };
}
```

- `vencidas` corresponde al estado `"vencida_abierta"` de `estadoPeriodo`.
- `cumplidasTarde` corresponde al estado `"cumplida_tarde"`.
- Cada grupo calcula su propio promedio de días de atraso de forma independiente (no un promedio combinado), porque suelen tener magnitudes distintas.
- `atrasoAgregado` no se elimina — queda como está por si algún otro punto la usa — pero `renderResumen` deja de llamarla y pasa a usar `atrasoAgregadoPorEstado`.

## Render: dos chips en vez de uno (`panel/js/render.js` → `renderResumen`)

Línea 21, cambiar:
```js
const atraso = atrasoAgregado(filtradas);
```
por:
```js
const atraso = atrasoAgregadoPorEstado(filtradas);
```

Línea 38, reemplazar el chip único por dos botones clickeables (mismo patrón que los chips Alto/Medio/Bajo de las líneas 35-37: `data-filtro-campo`/`data-filtro-valor`/`data-filtro-tab` para filtrar y saltar a Desglose):

```html
<button class="chip badge-vencida_abierta" data-filtro-campo="estadoPeriodo" data-filtro-valor="vencida_abierta" data-filtro-tab="desglose">
  ${atraso.vencidas.cantidad} vencidas sin cerrar${atraso.vencidas.promedioDias !== null ? ` · ${atraso.vencidas.promedioDias} d prom.` : ""}
</button>
<button class="chip badge-cumplida_tarde" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_tarde" data-filtro-tab="desglose">
  ${atraso.cumplidasTarde.cantidad} cumplidas con atraso${atraso.cumplidasTarde.promedioDias !== null ? ` · ${atraso.cumplidasTarde.promedioDias} d prom.` : ""}
</button>
```

Las clases `badge-vencida_abierta` (rojo, mismo color que "Bajo"/"Vencidas") y `badge-cumplida_tarde` (ámbar, mismo color que "Medio") ya existen en `styles.css` — no hace falta CSS nuevo. Con 0 instancias en un grupo, el chip muestra "0 vencidas sin cerrar" / "0 cumplidas con atraso" sin sufijo de promedio, igual que hoy hacen los chips Alto/Medio/Bajo con conteo 0.

## Filtrado: nuevo campo `estadoPeriodo` en Desglose (`panel/js/render.js` → `renderDesglose`)

El mecanismo genérico de filtro (líneas 154-159) filtra instancias por `i[filtro.campo] === filtro.valor`, lo cual funciona para propiedades planas (`sucursal`, `area`, `responsable`, etc.) pero no para `estadoPeriodo`, que es un valor calculado a partir de `due_date`/`date_closed`/`status_type`, no una propiedad de la instancia.

Se agrega un caso especial, análogo al que ya existe para `clasificacion` (líneas 153, 164-166), pero a nivel de filtrado de instancias (no de filas agregadas por código):

```js
const filtroEsClasificacion = filtro && filtro.tab === "desglose" && filtro.campo === "clasificacion";
const filtroEsEstadoPeriodo = filtro && filtro.tab === "desglose" && filtro.campo === "estadoPeriodo";
const instanciasParaTabla = (filtro && filtro.tab === "desglose" && !filtroEsClasificacion)
  ? filtradas.filter((i) => {
      if (filtroEsEstadoPeriodo) return estadoPeriodo(i) === filtro.valor;
      const valor = filtro.campo === "responsable" ? (i.responsable || "Sin responsable") : i[filtro.campo];
      return String(valor) === String(filtro.valor);
    })
  : filtradas;
```

Requiere importar `estadoPeriodo` desde `metrics.js` en `render.js` (hoy no está importada, ver lista de imports en la línea 1-5). El resto de la tabla (recálculo de `porCodigo`, expansión por sucursal/período) no cambia — ya opera sobre `instanciasParaTabla` filtrado, igual que los demás filtros por campo plano.

**Etiqueta del filtro activo** (línea 190): hoy muestra el valor crudo del filtro (`Filtrado: ${filtro.valor}`), que para `estadoPeriodo` se vería como `Filtrado: vencida_abierta` en vez de texto legible. Se ajusta para usar `ETIQUETAS_ESTADO_PERIODO[filtro.valor]` cuando `filtro.campo === "estadoPeriodo"`, reutilizando las mismas etiquetas que ya muestra el detalle expandible de períodos (`"Vencida, sin cerrar"`, `"Cumplida tarde"`).

No se necesitan cambios en `app.js`: el manejo de click sobre `[data-filtro-campo]` (línea 141-152) ya es genérico y no depende del nombre del campo.

## Testing

- `panel/js/metrics.test.js`: casos nuevos para `atrasoAgregadoPorEstado`:
  - separa correctamente una mezcla de instancias vencidas-abiertas y cumplidas-tarde.
  - calcula el promedio de días de cada grupo de forma independiente (no combinado).
  - devuelve `promedioDias: null` en un grupo que queda vacío (ej. sin ninguna cumplida tarde), sin que eso afecte el conteo ni el promedio del otro grupo.
  - instancias sin atraso (`diasAtraso === null`) no cuentan en ningún grupo.
- No hace falta test para el cambio de filtrado en `renderDesglose` — no existe `render.test.js` hoy (el archivo de tests de esta capa, `charts.test.js`, cubre solo `charts.js`); consistente con la falta de cobertura actual de `renderResumen`/`renderDesglose`.

## Fuera de alcance

- No se toca `atrasoAgregado`, `agruparYCalcularAtraso`, `desglosePorSucursal`, `periodosDeSucursal`, `renderAnomalias`, ni ningún archivo de export/CSV.
- No se agrega un tercer chip para "en_plazo" ni para "cumplida_a_tiempo" — el pedido es específicamente separar el atraso existente en sus dos componentes, no rediseñar todo el resumen de estados.
