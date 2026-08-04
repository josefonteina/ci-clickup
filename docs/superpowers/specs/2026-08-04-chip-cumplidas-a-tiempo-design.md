# Chip "Cumplidas a tiempo" en el Resumen del Panel de Control

Fecha: 2026-08-04

## Contexto

El Resumen del panel (`panel/js/render.js:renderResumen`) muestra dos chips de atraso, alimentados por `atrasoAgregadoPorEstado` (`panel/js/metrics.js:163-173`):

- "Vencidas sin cerrar" (`atraso.vencidas`)
- "Cumplidas con atraso" (`atraso.cumplidasTarde`)

Estos dos grupos no cubren el total de instancias esperadas (`general.esperadas`, ver `calcularCumplimiento`) — el tercer grupo, las instancias cumplidas **sin** atraso (cerradas antes o el mismo día del vencimiento), no tiene chip propio y hoy solo se puede deducir restando a mano (`esperadas - vencidas - cumplidasTarde`). Un usuario reportó confusión por esto al ver los dos chips y no encontrar cómo cerraban las cuentas contra el total.

La clasificación de tres (en realidad cuatro, contando `en_plazo`) estados ya existe como concepto en el código — `estadoPeriodo` (`metrics.js:215-221`) ya devuelve `"cumplida_a_tiempo"` como uno de sus cuatro valores posibles, usado hoy en el detalle de períodos por sucursal (`periodosDeSucursal`, `filaPeriodoHTML` en `render.js`). El CSS `.badge-cumplida_a_tiempo` (`panel/styles.css:83`, `color: var(--color-alto)`) también ya existe. El filtro de la pestaña Desglose por `estadoPeriodo` (`render.js:190-193`) ya es genérico — compara `estadoPeriodo(i) === filtro.valor` para cualquier valor, así que ya soporta `"cumplida_a_tiempo"` sin cambios. Este cambio solo agrega la agregación y el chip que faltan; no introduce ningún concepto nuevo.

## Cambio: `atrasoAgregadoPorEstado` (`panel/js/metrics.js`)

Agregar un tercer grupo al resultado, calculado sobre las instancias cumplidas cuyo `diasAtraso` es `null` (cerradas a tiempo):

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
    cumplidasATiempo: { cantidad: instances.filter((i) => isCumplida(i) && diasAtraso(i, now) === null).length },
  };
}
```

- `cumplidasATiempo` no lleva `promedioDias` — por definición estas instancias no tienen atraso (`diasAtraso === null`), así que un promedio de días siempre sería `0`/`null` y no aporta información. Las otras dos claves no cambian de forma.
- No hace falta iterar sobre `conAtraso` para este grupo (esas instancias por definición tienen `diasAtraso !== null`) — se filtra directamente sobre `instances`.

## Cambio: chip nuevo (`panel/js/render.js`)

En `renderResumen`, agregar un chip después de "Cumplidas con atraso" (línea 77), mismo patrón que los otros dos:

```html
<button class="chip badge-cumplida_a_tiempo" data-filtro-campo="estadoPeriodo" data-filtro-valor="cumplida_a_tiempo" data-filtro-tab="desglose">
  <span class="chip-valor">${atraso.cumplidasATiempo.cantidad}</span>
  <span class="chip-etiqueta">Cumplidas a tiempo</span>
</button>
```

- Sin sufijo "· X d prom." en la etiqueta (a diferencia de los otros dos chips) — no hay `promedioDias` que mostrar.
- Reutiliza `.badge-cumplida_a_tiempo` (ya existe en `styles.css`, sin cambios ahí) y el mecanismo de filtro por click ya genérico de `render.js:190-193` — clickear el chip filtra la pestaña Desglose a los períodos con `estadoPeriodo === "cumplida_a_tiempo"`, igual que los otros dos chips.
- Orden final de la fila de chips: Alto, Medio, Bajo, Vencidas sin cerrar, Cumplidas con atraso, **Cumplidas a tiempo** (agrupa los tres estados de atraso de peor a mejor, al final de la fila).

## Testing (`panel/js/metrics.test.js`)

Actualizar las 4 aserciones existentes de `atrasoAgregadoPorEstado` (líneas 367-410) para incluir la clave `cumplidasATiempo` en el objeto esperado:

- `"separa vencidas abiertas de cumplidas tarde"` (línea 367): agregar `cumplidasATiempo: { cantidad: 0 }` (ninguna de las 3 instancias del fixture está cumplida a tiempo — la tercera aún no vence, no es "a tiempo", es "no vencida").
- `"promedia cada grupo de forma independiente"` (línea 379): agregar `cumplidasATiempo: { cantidad: 0 }`.
- `"un grupo vacio da promedioDias null sin afectar al otro"` (línea 391): agregar `cumplidasATiempo: { cantidad: 0 }`.
- `"instancias sin atraso no cuentan en ningun grupo"` (línea 401): **renombrar** a `"instancias sin atraso: la cerrada antes de vencer cuenta en cumplidasATiempo, la que aun no vence no cuenta en ningun grupo"` — el fixture ya tiene una instancia cerrada antes del vencimiento (`due_date: "2026-07-10", date_closed: "2026-07-05"`), que con el cambio pasa a contar en `cumplidasATiempo: { cantidad: 1 }` en vez de quedar fuera de los tres grupos. Actualizar el `deepEqual` esperado:
  ```js
  assert.deepEqual(atrasoAgregadoPorEstado(instances, NOW), {
    vencidas: { cantidad: 0, promedioDias: null },
    cumplidasTarde: { cantidad: 0, promedioDias: null },
    cumplidasATiempo: { cantidad: 1 },
  });
  ```

Agregar un test nuevo que verifique que los tres grupos suman el total de instancias cumplidas-o-vencidas del fixture (la propiedad que motivó este cambio), con un fixture que mezcle los tres estados más una instancia aún no vencida (que no debe contarse en ningún grupo):

```js
test("atrasoAgregadoPorEstado: los tres grupos suman el total de instancias resueltas", () => {
  const instances = [
    { due_date: "2026-07-10T00:00:00Z", date_closed: null, status_type: "open" },                     // vencida abierta
    { due_date: "2026-07-14T00:00:00Z", date_closed: "2026-07-15T00:00:00Z", status_type: "closed" },  // cumplida tarde
    { due_date: "2026-07-10T00:00:00Z", date_closed: "2026-07-05T00:00:00Z", status_type: "closed" },  // cumplida a tiempo
    { due_date: "2026-07-20T00:00:00Z", date_closed: null, status_type: "open" },                      // aun no vence, no cuenta
  ];
  const resultado = atrasoAgregadoPorEstado(instances, NOW);
  const totalContado = resultado.vencidas.cantidad + resultado.cumplidasTarde.cantidad + resultado.cumplidasATiempo.cantidad;
  assert.equal(totalContado, 3);
});
```

No se necesitan cambios en `render.test.js` — el archivo no tiene hoy ningún test que enumere los chips de `renderResumen` uno por uno (confirmar al implementar; si existiera alguno que cuente los chips totales, actualizarlo).

## Fuera de alcance

- No se toca `estadoPeriodo`, `periodosDeSucursal`, ni el filtro de Desglose (`render.js:190-193`) — ya soportan `"cumplida_a_tiempo"` desde antes de este cambio.
- No se agrega `promedioDias` (ni ningún otro dato) al grupo `cumplidasATiempo` — no tiene sentido para instancias sin atraso.
- No se cambia el snapshot (`generar_snapshot_panel.py`) ni ningún dato de Upstash — este chip se calcula 100% en el navegador a partir de datos que el snapshot ya trae hoy (`due_date`, `date_closed`, `status`/`status_type`).
- No se agrega un chip equivalente a la pestaña Anomalías ni a Desglose — el pedido fue específicamente para la fila de chips del Resumen.
- La propiedad de que los tres chips (Vencidas sin cerrar + Cumplidas con atraso + Cumplidas a tiempo) suman el total de instancias esperadas vale para el flujo automatizado del sistema, pero no es un invariante universal: una instancia cerrada manualmente con status `NO EJECUTADO` *antes* de su `due_date` (posible desde la UI de ClickUp, aunque `archivar_no_ejecutadas.py` nunca produce este caso porque solo archiva instancias ya vencidas) queda con `isCumplida=false` y `diasAtraso=null` — no cuenta en ninguno de los tres chips, y la suma quedaría por debajo del total en ese caso. No amerita cambio de código; se documenta acá para que no se lea como garantía absoluta.
