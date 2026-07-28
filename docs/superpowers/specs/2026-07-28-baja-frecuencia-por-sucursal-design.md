# Kanban de baja frecuencia: reflejar el estado real por sucursal

Fecha: 2026-07-28

## Contexto

En la pestaña Resumen del Panel de Control, la sección "Tareas de baja frecuencia" (kanban con columnas Vencidas/En plazo/Cumplidas) muestra una sola tarjeta por código de tarea. `tareasBajaFrecuencia` (`panel/js/metrics.js:75-93`) agrupa las instancias relevantes (Trimestral/Semestral/Anual) **solo por `cod`**, y de todas las instancias que matchean se queda con **una única** — la de `start_date` más reciente entre todas las sucursales — para representar el estado de toda la tarea.

Esto es incorrecto cuando una tarea de baja frecuencia se ejecuta en algunas sucursales y en otras no: la Tarea 163 hoy aparece como "Cumplida" únicamente porque la instancia con `start_date` más reciente (de alguna sucursal puntual) está cerrada, mientras otras sucursales de esa misma tarea pueden seguir abiertas y en plazo. El usuario necesita ver la Tarea 163 (y cualquier tarea en la misma situación) reflejada en **ambas** columnas a la vez, con la posibilidad de desplegar el detalle por sucursal.

## Cálculo: `tareasBajaFrecuencia` (`panel/js/metrics.js`)

Se cambia la clave de agrupación de `cod` a `cod` + `sucursal`, y el resultado deja de ser una lista plana de una tarjeta por tarea para convertirse en una tarjeta por tarea con la lista completa de sus sucursales:

```js
export function tareasBajaFrecuencia(instances, ventana, now = new Date()) {
  const frecuenciasIncluidas = ventana === "anio" ? FRECUENCIAS_BAJA_ANIO : FRECUENCIAS_BAJA_MES;
  const relevantes = instances.filter((inst) => frecuenciasIncluidas.has(inst.frecuencia));

  const porCodSucursal = new Map();
  for (const inst of relevantes) {
    const clave = `${inst.cod}::${inst.sucursal}`;
    const actual = porCodSucursal.get(clave);
    if (!actual || new Date(inst.start_date) > new Date(actual.start_date)) {
      porCodSucursal.set(clave, inst);
    }
  }

  const porCod = new Map();
  for (const inst of porCodSucursal.values()) {
    if (!porCod.has(inst.cod)) porCod.set(inst.cod, { cod: inst.cod, nombre: inst.nombre, sucursales: [] });
    porCod.get(inst.cod).sucursales.push({
      sucursal: inst.sucursal,
      estado: estadoBajaFrecuencia(inst, now),
      due_date: inst.due_date,
    });
  }

  return Array.from(porCod.values());
}
```

- Sigue tomando, por cada `cod`+`sucursal`, únicamente la instancia con `start_date` más reciente (mismo criterio que hoy, aplicado ahora por sucursal en vez de globalmente).
- `estadoBajaFrecuencia` no cambia — sigue clasificando una instancia individual como `"cumplida"` / `"vencida"` / `"en_plazo"`.
- Con ventana `"anio"` sigue devolviendo `[]` sin cambios (Trimestral/Semestral/Anual ya entran al % en esa ventana; ver `FRECUENCIAS_BAJA_ANIO`).

## Render: tarjetas por columna con desplegable (`panel/js/render.js` → `renderResumen`)

Cada columna del kanban (`Vencidas` / `En plazo` / `Cumplidas`) muestra una tarjeta por cada tarea que tenga **al menos una sucursal** en ese estado — una misma tarea puede así aparecer en más de una columna simultáneamente.

**Fecha en la tarjeta contraída:** entre las sucursales de esa tarea que caen en esa columna, se muestra la `due_date` más urgente (la mínima) — la más próxima a vencer en "En plazo", la más atrasada en "Vencidas". En "Cumplidas" se usa el mismo criterio (mínima) solo por consistencia de implementación, sin que tenga un significado de urgencia particular ahí.

**Desplegable:** al hacer clic en la tarjeta (mismo patrón que las filas expandibles de Desglose, `filaDetalleSucursalHTML` en `render.js:118-134`) se muestra la lista **completa** de sucursales de esa tarea con su propio badge de estado (reutilizando `badge-cumplida`/`badge-en_plazo`/`badge-vencida`, ya definidos en `styles.css:79-81`) y su `due_date` — el mismo detalle completo sin importar desde qué columna se despliegue.

El estado de "desplegado" se guarda por `cod` (no por columna), en un nuevo `Set` `state.bajaFrecuenciaExpandido` en `app.js`, siguiendo el mismo patrón que `state.desgloseExpandido`. Esto significa que si se despliega la tarjeta de la Tarea 163 desde "Cumplidas", su tarjeta en "En plazo" aparece igual de desplegada — es intencional: el detalle mostrado es idéntico en ambas, así que compartir el estado evita una UI inconsistente entre las dos apariciones de la misma tarea.

Nuevo atributo `data-toggle-expandir-baja` (paralelo a `data-toggle-expandir` de Desglose) con su handler correspondiente en `app.js`.

## Fuera de alcance

- No se agrega orden ni conteo por columna — se mantiene el orden de inserción actual.
- No se toca `desglosePorSucursal`, `periodosDeSucursal`, ni la pestaña Desglose/Anomalías.
- No se agrega historial de períodos pasados dentro del desplegable de baja frecuencia — solo el estado actual por sucursal (a diferencia del desplegable de Desglose, que sí baja hasta el historial de períodos vía `periodosDeSucursal`).

## Testing

- `panel/js/metrics.test.js`: se reescriben los tests existentes de `tareasBajaFrecuencia` al nuevo shape (`{ cod, nombre, sucursales: [...] }`), y se agregan casos para:
  - una tarea con sucursales en estados distintos (ej. una cumplida, una en_plazo) devuelve ambos estados en su lista de `sucursales`.
  - una tarea con todas sus sucursales en el mismo estado (comportamiento equivalente al actual, sin regresión).
  - se sigue tomando la instancia más reciente por `cod`+`sucursal` cuando hay más de un período para la misma sucursal.
- No hace falta test para el render del kanban ni para el cálculo de "fecha más urgente por columna" en `renderResumen` — no existe cobertura de tests para esa función hoy (consistente con la falta de tests de `renderDesglose`/`renderAnomalias`, ver spec `2026-07-22-resumen-atraso-split-design.md`).
