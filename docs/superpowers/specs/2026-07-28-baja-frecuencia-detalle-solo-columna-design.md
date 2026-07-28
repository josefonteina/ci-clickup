# Kanban de baja frecuencia: el desplegable muestra solo las sucursales de esa columna

Fecha: 2026-07-28

## Contexto

Este spec amplía/corrige `docs/superpowers/specs/2026-07-28-baja-frecuencia-por-sucursal-design.md`, ya implementado y en producción. Ese diseño resolvió que una tarea de baja frecuencia (ej. Tarea 163) aparezca en cada columna del kanban (Vencidas/En plazo/Cumplidas) donde tenga al menos una sucursal en ese estado, con una tarjeta desplegable.

En esa primera versión, el desplegable mostraba **todas** las sucursales de la tarea, sin importar desde qué columna se abriera — la decisión tomada en su momento (ver spec original, sección "Render") fue mostrar el panorama completo en cualquiera de sus apariciones. Tras verificar el resultado real en el panel, el usuario pidió lo contrario: al desplegar la tarjeta de la Tarea 163 en la columna "Cumplida", solo debe listarse la sucursal BOX MINGA GUAZU (la que efectivamente está cumplida) — no las demás sucursales de esa tarea que están en otro estado. Cada columna debe desplegar únicamente su propio subconjunto de sucursales.

## Cambio: `tarjetaBajaFrecuenciaHTML` (`panel/js/render.js`)

La función ya calcula `relevantes` — las sucursales de la tarea cuyo estado coincide con el de la columna actual (`estadoColumna`) — y hoy solo lo usa para elegir la fecha más urgente de la tarjeta contraída (`fechaMasUrgente(relevantes)`). El desplegable, en cambio, itera sobre `t.sucursales` (la lista completa).

El cambio es reemplazar, dentro del bloque del desplegable, `t.sucursales.map(...)` por `relevantes.map(...)`:

```js
function tarjetaBajaFrecuenciaHTML(t, estadoColumna, expandido) {
  const relevantes = t.sucursales.filter((s) => s.estado === estadoColumna);
  const fecha = fechaMasUrgente(relevantes);
  return `
    <div class="card kanban-tarjeta">
      <div class="kanban-tarjeta-header" data-toggle-expandir-baja data-cod="${t.cod}" role="button" tabindex="0" aria-expanded="${expandido}">
        <span class="celda-expandir">${expandido ? "▼" : "▸"}</span>
        <div>
          <p class="kanban-cod">Tarea ${t.cod}</p>
          <p class="kanban-nombre">${escapeHtml(t.nombre)}</p>
          <p class="kanban-fecha">${formatFechaVencimiento(fecha)}</p>
        </div>
      </div>
      ${expandido ? `
        <div class="kanban-detalle">
          ${relevantes.map((s) => `
            <div class="kanban-sucursal-item badge-${s.estado}">
              <span>${escapeHtml(s.sucursal)}</span>
              <span>${ETIQUETAS_ESTADO_BAJA[s.estado]}${s.due_date ? ` · ${formatFechaVencimiento(s.due_date)}` : ""}</span>
            </div>`).join("")}
        </div>` : ""}
    </div>`;
}
```

Nada más cambia en esta función ni en su firma. `estadoColumna` es siempre el mismo para todas las filas del desplegable resultante, así que `badge-${s.estado}` pinta todas las filas del mismo color dentro de una misma tarjeta — es una consecuencia esperada del cambio (cada aparición de la tarea ahora es "monocromática" en su desplegable), no un defecto a corregir.

## Fuera de alcance

- No cambia `metrics.js` (`tareasBajaFrecuencia`, `estadoBajaFrecuencia`) ni el shape que devuelven — la tarea sigue trayendo el listado completo de `sucursales`, el filtrado a `relevantes` sigue pasando en `render.js`.
- No cambia `app.js` — `bajaFrecuenciaExpandido` sigue siendo un `Set` por `cod`, compartido entre columnas. Expandir la tarjeta de una tarea en una columna la deja igual de expandida en las demás columnas donde aparezca — solo cambia qué subconjunto de sucursales muestra cada una.
- No se agrega ninguna indicación visual nueva de "estas son solo las sucursales de esta columna" (ej. un contador o texto aclaratorio) — no fue pedido.

## Testing

- `panel/js/render.test.js`: se actualiza el test `"renderResumen: al expandir la tarjeta de baja frecuencia muestra el detalle de todas las sucursales"` (de la implementación anterior), que hoy espera ver ambas sucursales (`MATRIZ` y `CDE`) en cualquiera de las dos tarjetas expandidas. Pasa a dos tests separados:
  - la tarjeta de la Tarea 163 expandida en la columna "Cumplida" muestra `MATRIZ` (la sucursal cumplida) pero **no** muestra `CDE` (la sucursal en_plazo).
  - la tarjeta de la Tarea 163 expandida en la columna "En plazo" muestra `CDE` pero **no** muestra `MATRIZ`.
- El test `"renderResumen: una tarea con sucursales en estados distintos aparece en ambas columnas del kanban"` y `"renderResumen: sin expandir, la tarjeta de baja frecuencia no muestra el detalle por sucursal"` no cambian — siguen siendo válidos tal cual.
