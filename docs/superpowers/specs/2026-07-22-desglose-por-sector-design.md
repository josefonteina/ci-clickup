# Desglose por sucursal + sector en "Por Código de Tarea"

## Contexto

En la pestaña Desglose del Panel de Control, al expandir un código de tarea
en la tabla "Por Código de Tarea", cada fila hija es una sucursal
(`desglosePorSucursal` en `panel/js/metrics.js`) que agrupa **todas** las
instancias de esa sucursal para ese código, sin importar a qué sector
(tarea contenedora en ClickUp) pertenece cada una.

Esto oculta un caso real: un código de tarea puede tener más de una
instancia en la misma sucursal bajo sectores distintos (ej. Tarea 96 en
LJ JACARANDA tiene instancias tanto bajo el contenedor `ADMINISTRACION`
como bajo `MATRIZ`) — hoy esas instancias se funden en una sola fila
sumada, sin que se note la duplicación de sector.

El snapshot ya trae este dato: `instance_to_dict`
(`generar_snapshot_panel.py`) guarda el nombre de la tarea contenedora en
el campo `sector_lista` de cada instancia. No hace falta ningún cambio de
backend — el fix es enteramente frontend (`panel/js/metrics.js`,
`panel/js/render.js`, `panel/js/app.js`).

## Cambio 1 — `panel/js/metrics.js`

### `desglosePorSucursal(instances, cod, now)`

Pasa de agrupar solo por `sucursal` a agrupar por la combinación
`sucursal + sector_lista`. Cada objeto del resultado gana un campo nuevo
`sector` (copia de `sector_lista` de las instancias agrupadas).

Orden del resultado: primero por `sucursal` (alfabético), y dentro de la
misma sucursal, por `sector` (alfabético) — así las filas de una misma
sucursal quedan visualmente contiguas.

Ejemplo: si el código 96 tiene 2 instancias en LJ JACARANDA bajo
`ADMINISTRACION` y 2 bajo `MATRIZ`, el resultado tiene 2 entradas para
"LJ JACARANDA" (una por sector), cada una con su propio
`esperadas`/`cumplidas`/`porcentaje`/`frecuencia`/`atrasoPromedioDias`,
en vez de 1 sola entrada fusionada.

`metrics.js` no decide si el sector se muestra u oculta en pantalla —
eso es responsabilidad de la capa de presentación (Cambio 2). El campo
`sector` siempre lleva el valor real de `sector_lista`.

### `periodosDeSucursal(instances, cod, sucursal, sector, now)`

Gana el parámetro `sector` (se inserta antes de `now`, que sigue siendo
el último parámetro opcional). Filtra por `cod`, `sucursal` **y**
`sector_lista === sector`, para que al expandir el detalle de períodos de
una fila sucursal+sector no se mezclen los períodos del otro sector de
esa misma sucursal.

## Cambio 2 — `panel/js/render.js`

### `filaDetalleSucursalHTML`

Gana un parámetro `nombre` (el nombre de la tarea, ya calculado en
`renderDesglose` vía `nombreDe(cod)` y disponible para pasar a esta
función).

Regla de redundancia: si `s.sector === \`Tarea ${cod}: ${nombre}\`` (caso
de una empresa sin sectores reales, ej. APOLO IMPORT SA, donde
`container_name_for` — `renovar_tareas.py` — usa ese mismo texto como
nombre de contenedor), el sector se considera redundante y no se muestra:
la fila queda igual que hoy, `↳ {sucursal} · {frecuencia}{atraso}`.

Si el sector no es redundante (caso NEOMARKET SA, sectores reales como
`ADMINISTRACION`, `SALA VENTA`, etc.), se agrega entre paréntesis:
`↳ {sucursal} ({sector}) · {frecuencia}{atraso}`.

La clave usada para el estado de expandido de períodos pasa de
`${cod}::${sucursal}` a `${cod}::${sucursal}::${sector}`, y la fila agrega
un atributo `data-sector="${escapeHtml(s.sector)}"` (junto al
`data-sucursal` que ya tiene), para que dos sectores de la misma sucursal
no compartan estado de expandido ni se confundan al hacer clic.

La llamada a `periodosDeSucursal` dentro de esta función pasa también
`s.sector` como argumento nuevo.

### `filaCodigoHTML`

Pasa el `nombre` del código (ya lo tiene vía `c.nombre`) a
`filaDetalleSucursalHTML` para cada sucursal del desglose.

### Fuera de alcance en render.js

- El toggle "Área de Control / Frecuencia / Sucursal / Responsable" de
  arriba de la pestaña Desglose no cambia — sigue agrupando por sucursal
  sin desagregar por sector.
- La fila agregada del código (nivel 1, `filaCodigoHTML`) no cambia — sigue
  sumando todas las instancias del código sin importar sector.
- La pestaña Anomalías no cambia.

## Cambio 3 — `panel/js/app.js`

El handler de clic para `data-toggle-expandir-periodo` arma la clave de
estado leyendo también `data-sector`:

```js
const clave = `${expandirPeriodoEl.dataset.cod}::${expandirPeriodoEl.dataset.sucursal}::${expandirPeriodoEl.dataset.sector}`;
```

(antes: `${cod}::${sucursal}`, sin sector).

## Tests

En `panel/js/metrics.test.js`:

- Actualizar las fixtures de los tests existentes de `desglosePorSucursal`
  y `periodosDeSucursal` para incluir `sector_lista` en cada instancia (y
  el campo `sector` esperado en los resultados de `desglosePorSucursal`),
  sin cambiar el comportamiento que ya verifican.
- Test nuevo: mismo código, misma sucursal, dos sectores distintos →
  `desglosePorSucursal` devuelve 2 filas separadas (una por sector), cada
  una con su propio `esperadas`/`cumplidas`/`porcentaje`, no una sola fila
  fusionada.
- Test nuevo: orden — mismo código, misma sucursal, dos sectores → las
  filas quedan ordenadas alfabéticamente por sector dentro de la misma
  sucursal.
- Test actualizado: `periodosDeSucursal` filtra también por sector — dos
  instancias del mismo cod+sucursal pero distinto sector no se mezclan al
  pedir los períodos de una de ellas.

`render.js` y `app.js` no tienen test unitario propio hoy (convención ya
existente en el repo, no se introduce en este cambio).

## Sin backfill / sin cambios de backend

`sector_lista` ya existe en el snapshot desde antes de este cambio — no
hace falta tocar `generar_snapshot_panel.py` ni esperar a que el próximo
snapshot se regenere con un campo nuevo. El cambio es 100% frontend y
toma efecto en el próximo deploy de `panel/`.
