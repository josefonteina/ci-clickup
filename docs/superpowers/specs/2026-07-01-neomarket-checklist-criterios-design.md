# Checklist por tarea para CRITERIOS/EVIDENCIA en NEOMARKET SA — Diseño

Fecha: 2026-07-01
Alcance: solo NEOMARKET SA (APOLO IMPORT SA no cambia).

## Contexto

Desde la migración a estructura por sector (`docs/superpowers/specs/2026-06-30-neomarket-estructura-sector-design.md`), varias definiciones de tarea comparten una misma Lista de ClickUp cuando tienen el mismo `SECTOR` (ej. `SALA VENTA` agrupa Tarea 55, 65 y 130).

En ClickUp los campos personalizados pertenecen a la **Lista**, no a la tarea: cualquier campo creado en una lista aparece en el detalle de **todas** las tareas de esa lista, sin importar si su nombre es único por tarea. Como resultado, una tarea de ClickUp de "Tarea 55" muestra también los campos `CRITERIOS T65`, `CRITERIOS T130`, `EVIDENCIA {criterio de la 65}`, etc. — campos que no le corresponden. No es un bug de nombres; es un límite del modelo de datos de ClickUp.

ClickUp no tiene ningún campo personalizado (incluyendo tipo `number`) cuya visibilidad pueda acotarse a una sola tarea dentro de una lista compartida. Lo único que ClickUp aísla de forma nativa por tarea individual son **Checklists**, descripción y comentarios — ninguno tiene un input numérico dedicado, son texto editable.

## Decisión de diseño

Mover `CRITERIOS T{cod}` (campo labels) y `EVIDENCIA {criterio}` (campo number) de campos de Lista a un **Checklist creado por tarea vía API**, con el número de evidencia como texto editable dentro de cada item. Los checklists de ClickUp son intrínsecamente exclusivos de la tarea que los contiene — nunca aparecen en tareas hermanas de la misma lista, sin importar cuántas definiciones de tarea compartan esa lista.

Los métodos `create_checklist(task_id, name)` y `add_checklist_item(task_id, checklist_id, item_name)` ya existen en `clickup_api.py` (no se usan actualmente en el flujo de creación de tareas).

Los 5 campos genéricos compartidos (`TIPO DE TAREA`, `ÁREA DE CONTROL`, `COD. TAREA`, `FRECUENCIA`, `COMENTARIOS`) y `RESULTADO` **no cambian** — son uno-por-tarea-de-ClickUp con valor propio (cada tarea carga su propio valor), no causan clutter cruzado, y son igualmente relevantes para cualquier tarea de la lista.

## Cambio 1 — Helper para el texto del item de checklist

En `renovar_tareas.py`, junto a `_es_sin_anomalias`:

```python
def checklist_item_text(criterio: str) -> str:
    if _es_sin_anomalias(criterio):
        return criterio
    return f"{criterio} — Evidencia: 0"
```

- Criterio normal: `"Sobrante — Evidencia: 0"` — el auditor tilda el check si encontró anomalía en ese criterio durante el período, y edita el número al final del texto con la cantidad de evidencia revisada.
- Criterio "Sin anomalías": `"Sin anomalías"` sin sufijo (igual que hoy no se le crea campo EVIDENCIA a este criterio especial).

## Cambio 2 — Crear el checklist al crear cada tarea

En `renovar_tareas.py::run()`, dentro del loop que crea tareas por período, inmediatamente después de `client.create_task(...)`:

```python
task_id = client.create_task(
    list_id=list_id,
    name=task_name,
    assignee_ids=assignee_ids,
    start_ms=int(period_start.timestamp() * 1000),
    due_ms=int(period_end.timestamp() * 1000),
    private=True,
    custom_fields=cf_values,
    description=description,
)

if t.get("criterios"):
    checklist_id = client.create_checklist(task_id, "CRITERIOS")
    for criterio in t["criterios"]:
        client.add_checklist_item(task_id, checklist_id, checklist_item_text(criterio))

for wid in watcher_ids:
    client.add_watcher(task_id, wid)
```

Esto ocurre solo al crear una tarea nueva — mismo punto donde hoy se aplican `custom_fields` y `description`, dentro del mismo bloque `try` existente. El resto del bloque (`print`, `created += 1`, `existing_names.add(task_name)`, manejo de `except`) no cambia. Consistente con el resto del sistema: las tareas existentes no se actualizan retroactivamente al re-ejecutar el script (ya documentado en `CLAUDE.md`, sección "Notificaciones ClickUp").

## Cambio 3 — Eliminar creación de campos de Lista para criterios/evidencia

En `renovar_tareas.py::_setup_infra()`:

```python
def _setup_infra(client, space_id, empresa, sucursal, group: list[dict]) -> tuple:
    """Devuelve (list_id, field_ids) para un grupo de tarea_defs que comparten una lista."""
    folder_name = folder_name_for(empresa, sucursal, group)
    folder_id   = client.get_or_create_folder(space_id, folder_name)
    list_name   = list_name_for(group)
    list_id     = client.create_list(folder_id, list_name)

    field_ids = {}
    for fname, ftype in CUSTOM_FIELDS_DEF:
        field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids
```

Se elimina el loop `for tarea_def in group: ... create_labels_field(...) / create_custom_field(..., "number")`.

Se eliminan las funciones ya sin uso `criterios_field_name` y `evidencia_field_name`.

En `create_tasks.py::run()`, mismo recorte: se elimina el bloque que crea `CRITERIOS T{cod}` y `EVIDENCIA {criterio}` por `tarea_def`, y sus imports (`criterios_field_name`, `evidencia_field_name`). `vista_fields` queda solo con `resultado_id`:

```python
print("  Creando campos personalizados...")
field_ids = {}
for fname, ftype in CUSTOM_FIELDS_DEF:
    field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

print("  Creando/actualizando vista 'Vista CI'...")
client.create_list_view(list_id, custom_field_ids=[resultado_id])
```

`_es_sin_anomalias` no se usa en ningún otro lugar de `create_tasks.py` una vez eliminado ese bloque, así que se quita también del import (junto con `criterios_field_name` y `evidencia_field_name`).

## Migración de los datos existentes en NEOMARKET SA

Las tareas de NEOMARKET SA ya creadas (desde 2026-06-26) quedaron con la estructura vieja (campos `CRITERIOS T{cod}`/`EVIDENCIA` compartidos a nivel de lista). Se eliminan y recrean, igual que en la migración anterior de sector:

```bash
python limpiar_tareas.py --empresa "NEOMARKET SA"
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26
```

## Testing

- `tests/test_renovar_tareas.py`:
  - Quitar los tests de `evidencia_field_name` (función eliminada).
  - Agregar tests para `checklist_item_text`: criterio normal → sufijo `" — Evidencia: 0"`; `"Sin anomalías"` (y variantes de mayúsculas/espacios) → texto sin sufijo.
- No se agregan tests de integración contra ClickUp real (igual que el resto del proyecto) — la validación final es manual contra ClickUp.

## Fuera de alcance

- APOLO IMPORT SA no se toca — nunca agrupó tareas por sector (cada lista ya es de una sola definición de tarea), así que no tuvo el problema de clutter y no usa `CRITERIOS T{cod}`/`EVIDENCIA` de forma compartida.
- Reportar o filtrar por evidencia numérica desde la vista de lista — al pasar a texto dentro de un checklist, deja de ser un campo filtrable/agrupable en la "Vista CI". No se pidió esa capacidad.
- Cualquier ajuste al campo `RESULTADO` o a los 5 campos genéricos (`TIPO DE TAREA`, `ÁREA DE CONTROL`, `COD. TAREA`, `FRECUENCIA`, `COMENTARIOS`) — no cambian.
