# Diseño: Columnas visibles en "Vista CI"

**Fecha:** 2026-06-29
**Estado:** Aprobado

## Problema

La vista "Vista CI" que el sistema crea en cada lista de ClickUp solo muestra
columnas built-in (Persona asignada, Fecha límite, Fecha actualización). Los
campos personalizados Resultado, Criterio y Evidencia no aparecen como columnas,
lo que obliga al usuario a abrir cada tarea para ver esos valores.

## Objetivo

Que la "Vista CI" muestre exactamente estas columnas:

| Columna | Tipo |
|---------|------|
| Nombre | Built-in (siempre visible) |
| Persona asignada | Built-in (`assignee`) |
| Fecha límite | Built-in (`dueDate`) |
| Fecha actualización | Built-in (`dateUpdated`) |
| Resultado | Campo personalizado (dropdown) |
| Criterio | Campo personalizado (labels) |
| Evidencia | Campo personalizado (number) |

Aplicar a listas **existentes y nuevas**.

## Cambios

### `clickup_api.py` — `create_list_view`

**Firma actual:**
```python
def create_list_view(self, list_id: str) -> str:
```

**Firma nueva:**
```python
def create_list_view(self, list_id: str, custom_field_ids: list[str] = None) -> str:
```

Comportamiento:
- Construir el payload de columnas con los campos built-in existentes más una
  entrada por cada ID en `custom_field_ids`.
- Si la vista "Vista CI" **no existe** → `POST /list/{id}/view` (comportamiento actual).
- Si la vista "Vista CI" **ya existe** → `PUT /view/{view_id}` para actualizarla
  (actualmente retorna early sin modificar nada).

Formato de columna para campos personalizados (ClickUp API v2):
```json
{"field": "custom_fields", "field_id": "<uuid>", "hidden": false}
```
> Nota: este formato debe verificarse en la primera ejecución real.
> Si la API retorna 400, ajustar a `{"field": "<uuid>", "hidden": false}`.

Agregar método auxiliar privado `_upsert_view` para separar la lógica
de POST vs PUT y mantener `create_list_view` legible.

### `create_tasks.py` — capturar IDs de campos

Actualmente los IDs de RESULTADO y CRITERIOS no se guardan:

```python
# Antes — IDs perdidos
client.create_labels_field(list_id, fname, tarea_def["criterios"])
client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
client.create_list_view(list_id)
```

```python
# Después — IDs capturados y pasados a la vista
criterio_id = None
if tarea_def.get("criterios"):
    fname = criterios_field_name(tarea_def["cod"])
    criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])

resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)

vista_fields = [field_ids["EVIDENCIA"], resultado_id]
if criterio_id:
    vista_fields.append(criterio_id)

client.create_list_view(list_id, custom_field_ids=vista_fields)
```

## Aplicar a listas existentes

Todos los métodos de creación son idempotentes: retornan el ID existente si el
recurso ya existe. Re-ejecutar con `--keep-old` recorre las listas existentes,
recupera los field IDs ya creados, y llama a `create_list_view` que ahora
actualiza la vista en lugar de retornar early.

```bash
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --keep-old
```

No se crean tareas duplicadas. No se eliminan listas ni tareas existentes.

## Archivos modificados

| Archivo | Cambio |
|---------|--------|
| `clickup_api.py` | Modificar `create_list_view` para aceptar `custom_field_ids` y actualizar vistas existentes vía PUT |
| `create_tasks.py` | Capturar IDs de RESULTADO y CRITERIOS; pasarlos a `create_list_view` |

## Archivos NO modificados

- `renovar_tareas.py` — no crea vistas
- `limpiar_tareas.py` — no crea vistas
- `excel_parser.py`, `doc_builder.py` — sin relación

## Riesgo conocido

El formato exacto de columnas custom en el payload de vistas de ClickUp v2 no
está documentado en los quirks del proyecto. Si la API retorna 400, hay un
fallback documentado en el diseño.
