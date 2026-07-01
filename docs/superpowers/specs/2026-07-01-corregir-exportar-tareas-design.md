# Corregir `exportar_tareas.py`: Resultado, criterios cumplidos, horario Paraguay — Diseño

Fecha: 2026-07-01
Alcance: `exportar_tareas.py` únicamente (no toca `renovar_tareas.py`, `create_tasks.py` ni el checklist real en ClickUp).

## Contexto

Tras la corrida real de `exportar_tareas.py` (`docs/superpowers/plans/2026-07-01-exportar-tareas-csv.md`), aparecieron 3 problemas confirmados contra datos reales de ClickUp:

1. **`Resultado` sale como `1`/`0` en vez de texto.** `RESULTADO` es un campo `drop_down` de ClickUp. El valor crudo que devuelve la API (`custom_fields[].value`) es el `orderindex` de la opción seleccionada (`0` = "SIN ANOMALÍAS", `1` = "CON ANOMALÍAS"), no su texto — confirmado en vivo:
   ```json
   {
     "name": "RESULTADO", "type": "drop_down",
     "type_config": {"options": [
       {"name": "SIN ANOMALÍAS", "orderindex": 0},
       {"name": "CON ANOMALÍAS", "orderindex": 1}
     ]},
     "value": 0
   }
   ```
   `task_to_row` hoy lee `Resultado` con `_custom_field_value`, que devuelve `f.get("value")` tal cual (el índice crudo).

2. **Se exportan todos los criterios del checklist, no solo los cumplidos.** Cada item del checklist `"CRITERIOS"` tiene un booleano `resolved` que el auditor tilda cuando ese criterio se cumplió en la ejecución de esa tarea — confirmado en vivo:
   ```json
   {"resolved": true,  "name": "Sin anomalías"},
   {"resolved": false, "name": "Faltante — Evidencia: 0"},
   {"resolved": false, "name": "Sobrante — Evidencia: 0"},
   {"resolved": false, "name": "Incumplimiento de procedimientos — Evidencia: 0"}
   ```
   `task_to_row` hoy vuelca los 4 items sin filtrar por `resolved`.

3. **Las fechas salen en UTC, no en horario de Paraguay.** `_format_epoch_ms` usa `tz=timezone.utc`. El resto del proyecto (GitHub Actions, `CLAUDE.md`) asume Paraguay como offset fijo `UTC-4` sin reglas de horario de verano ("6:00 AM Paraguay (UTC-4 = 10:00 UTC)").

## Cambio 1 — `Resultado` decodifica la opción del dropdown

Nuevo helper puro:

```python
def _dropdown_option_name(field: dict) -> str:
    value = field.get("value")
    if value is None:
        return ""
    for opt in field.get("type_config", {}).get("options", []):
        if opt.get("orderindex") == value:
            return opt.get("name", "")
    return ""
```

En `task_to_row`, la línea `"Resultado": _custom_field_value(task, "RESULTADO"),` pasa a resolver el campo primero y decodificarlo:

```python
resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "RESULTADO"), None)
...
"Resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
```

Si el campo no tiene `value` (tarea sin resultado cargado aún), sigue devolviendo `""` — mismo comportamiento visible que hoy para tareas pendientes, solo cambia el caso donde sí hay valor.

## Cambio 2 — Solo criterios con `resolved: true`, renumerados

En `task_to_row`, el loop que expande el checklist pasa de iterar todos los items a filtrar primero por `resolved` y enumerar sobre el subconjunto filtrado (no sobre la posición original):

```python
if criterios_checklist:
    cumplidos = [item for item in criterios_checklist.get("items", []) if item.get("resolved")]
    for i, item in enumerate(cumplidos, start=1):
        criterio, evidencia = parse_checklist_item(item["name"])
        row[f"Criterio {i}"] = criterio
        row[f"Evidencia {i}"] = evidencia or ""
```

Si `cumplidos` queda vacío (ningún criterio tildado — tarea todavía no trabajada), el `for` no agrega ninguna clave `Criterio N`/`Evidencia N`, igual que hoy cuando no hay checklist `"CRITERIOS"` en absoluto. `export()` no cambia: `max_criterios` ya se calcula contando claves `"Criterio "` presentes en cada fila, así que automáticamente pasa a reflejar el máximo de *cumplidos* por tarea en vez del máximo de items totales del checklist.

## Cambio 3 — Fechas en horario de Paraguay (UTC-4 fijo)

`_format_epoch_ms` pasa de `timezone.utc` a un offset fijo:

```python
from datetime import datetime, timedelta, timezone

PARAGUAY_TZ = timezone(timedelta(hours=-4))

def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=PARAGUAY_TZ).strftime("%Y-%m-%d %H:%M")
```

Afecta por igual a `Fecha Inicio`, `Fecha Vencimiento` y `Fecha Actualización/Cierre` (las tres pasan por este mismo helper). No se usa `zoneinfo`/IANA `America/Asuncion` a propósito — el resto del proyecto (cron de GitHub Actions) ya asume un offset fijo sin horario de verano, y mezclar un cálculo de zona horaria "real" aquí generaría inconsistencia con esa convención existente en vez de corregirla.

## Testing

- `tests/test_exportar_tareas.py`:
  - `_dropdown_option_name`: valor con match (`value: 1` → `"CON ANOMALÍAS"`), valor `None`/ausente → `""`, valor sin opción correspondiente (dato corrupto) → `""` sin excepción.
  - `task_to_row` (actualizar el fixture existente y/o agregar casos): un item `resolved: true` entre varios `false` → solo ese aparece como `Criterio 1`/`Evidencia 1`; ningún item `resolved: true` → no aparecen claves `Criterio N`; campo `RESULTADO` con `value` seteado → columna `Resultado` con el texto de la opción, no el índice.
  - Fechas: recalcular los valores esperados del fixture existente con el offset `UTC-4` (ya no coinciden con los valores UTC actuales del test — hay que reemplazarlos, no agregarlos).
- Sin tests de integración contra ClickUp real (convención del proyecto).

## Fuera de alcance

- Cambiar el tipo del campo `RESULTADO` en ClickUp o sus opciones — solo cambia cómo se lee para el CSV.
- Agregar una columna visible de "cumplido"/tildado — el booleano `resolved` se usa como filtro interno, no se expone como columna (decisión ya tomada en el diseño original de `exportar_tareas.py`).
- Horario de verano / zona horaria real vía `zoneinfo` — se mantiene el mismo offset fijo que ya usa el resto del proyecto.
