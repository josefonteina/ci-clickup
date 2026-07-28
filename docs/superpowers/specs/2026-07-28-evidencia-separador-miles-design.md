# Mostrar la evidencia con separador de miles

Fecha: 2026-07-28

## Contexto

En la tabla de detalle de Anomalías del Panel de Control y en el CSV descargable del panel, `formatEvidencia` (`panel/js/charts.js:13-17`) muestra un entero grande como `3424209` tal cual, sin separador de miles — difícil de leer de un vistazo. Ya muestra los decimales con coma en vez de punto (formato paraguayo, ej. `27.52` → `"27,52"`), pero no aplica el mismo criterio de formato al agrupamiento de miles.

## Cambio: `formatEvidencia` usa `Intl.NumberFormat("es-PY")`

`panel/js/render.js` ya usa `Intl.DateTimeFormat("es-PY", { timeZone: "America/Asuncion" })` (`formatFechaVencimiento`) para formatear fechas en convención paraguaya — este cambio sigue el mismo patrón para números:

```js
export function formatEvidencia(valor) {
  if (valor === null || valor === undefined) return "";
  return new Intl.NumberFormat("es-PY").format(valor);
}
```

`Intl.NumberFormat("es-PY")` produce exactamente el formato ya usado en el resto del panel: punto como separador de miles, coma como decimal (verificado: `.format(3424209)` → `"3.424.209"`, `.format(27.52)` → `"27,52"`, `.format(5400)` → `"5.400"`). La función se simplifica — ya no hace falta distinguir a mano entero vs. decimal (`Number.isInteger`) ni hacer el reemplazo manual de `.` por `,`.

No hay otros cambios: los dos consumidores (`panel/js/render.js:354`, tabla de Anomalías; `panel/js/export.js:48`, CSV del panel) siguen llamando `formatEvidencia(valor)` sin cambios en su firma. El ordenamiento de la tabla de Anomalías por columna `evidencia` sigue comparando el valor numérico crudo de la instancia (`a[campo]`), no el texto formateado, así que agregar el separador de miles no afecta el orden.

## Testing

En `panel/js/charts.test.js`:
- Se actualiza `"formatEvidencia: entero se muestra tal cual, sin decimales"` (línea 8-10): con `5400` como input, la aserción pasa de esperar `"5400"` a esperar `"5.400"` — mismo caso de prueba, nuevo comportamiento esperado.
- Se agrega un caso nuevo con un entero de millones (ej. `3424209` → `"3.424.209"`), el caso real que motivó este cambio.
- `"formatEvidencia: decimal se muestra con coma..."` y `"formatEvidencia: null/undefined se muestran vacios"` no cambian.

## Fuera de alcance

- No se toca `_normalizar_evidencia` ni `_evidencia_a_numero` (Python) — ya convierten correctamente el string a `int`/`float`; este cambio es puramente de presentación en el frontend.
- No se cambia el formato de fecha ni ningún otro campo — solo `formatEvidencia`.
