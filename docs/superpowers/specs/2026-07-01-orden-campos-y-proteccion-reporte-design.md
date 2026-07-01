# Orden de campos en ClickUp + protección del reporte contra ediciones — Diseño

Fecha: 2026-07-01
Alcance: `renovar_tareas.py`, `exportar_tareas.py`, migración de datos en ClickUp para APOLO IMPORT SA y NEOMARKET SA.

## Contexto

**Problema 1 — orden de campos.** ClickUp ordena alfabéticamente el panel "Custom Fields" del detalle de tarea (confirmado contra datos reales: el orden visto hoy es `AREA DE CONTROL, COD. TAREA, COMENTARIOS, Empresa, FRECUENCIA, RESULTADO, TIPO DE TAREA` — exactamente alfabético, sin relación con el orden de creación de los campos en nuestro código). No existe endpoint de la API v2 para fijar el orden de campos ni para renombrar/eliminar un campo ya creado (`PUT/DELETE /list/{id}/field/{fid}` devuelve 405 siempre, ya documentado en `CLAUDE.md`). El campo `Empresa` que aparece en el medio no es nuestro — es un campo de Space/workspace preexistente, compartido entre varios proyectos, con opciones para otras empresas del mismo workspace de ClickUp (Apolo, Neomarket, Agro, Compartido/Grupo, Logipar, Ducheff); no hay forma de eliminarlo ni ocultarlo vía API.

**Problema 2 — riesgo de datos en el reporte.** `TIPO DE TAREA`, `ÁREA DE CONTROL` y `FRECUENCIA` son atributos fijos de la definición de tarea (no cambian entre períodos de una misma tarea). Hoy `exportar_tareas.py` los lee del campo personalizado de ClickUp, que cualquier persona con acceso de edición puede modificar por error — ese valor erróneo se propagaría silenciosamente al reporte gerencial. Ya se descartó bloquear la edición en ClickUp (no existe esa función vía API, y moverlos a la descripción tampoco los vuelve no-editables, solo cambia la fricción).

## Decisión de diseño

**Truco de ordenamiento por prefijo numérico:** como ClickUp ordena alfabéticamente y los dígitos (`0-9`) siempre preceden a las letras en ese orden, renombrar los campos con un número al principio fuerza el orden deseado — y como efecto secundario empuja el campo ajeno `Empresa` al final (nunca al principio, ya que "E" > cualquier dígito). Nombres nuevos:

```
1 AREA DE CONTROL
2 COD. TAREA
3 FRECUENCIA
4 TIPO DE TAREA
5 RESULTADO
6 COMENTARIOS
```

Esto solo puede aplicarse a **listas nuevas** — no se puede renombrar un campo ya creado. Las listas existentes de ambas empresas se recrean (`limpiar_tareas.py` + `create_tasks.py`) para que muestren el orden nuevo de inmediato.

**Protección del reporte:** en vez de depender de que nadie edite el campo en ClickUp, `exportar_tareas.py` deja de leer `Tipo de Tarea`/`Área de Control`/`Frecuencia` de ClickUp y los lee directamente de `ci_clickup.xlsx` (la misma fuente que usa `create_tasks.py`/`renovar_tareas.py` para crear las tareas), indexado por `(empresa, cod)`. Verificado contra el Excel real: `(empresa, cod)` es una clave única y consistente — 13 combinaciones distintas en 24 filas, sin que ninguna tenga valores de tipo/área/frecuencia contradictorios entre sus filas (una tarea puede repetirse por sucursal, pero con los mismos valores). `Resultado` y `Comentarios` **siguen leyéndose de ClickUp** — son datos que cambian por ejecución, no atributos fijos de la definición.

## Cambio 1 — Renombrar campos en `renovar_tareas.py`

Reemplazar (líneas 43-52):

```python
CUSTOM_FIELDS_DEF = [
    ("TIPO DE TAREA",   "short_text"),
    ("AREA DE CONTROL", "short_text"),
    ("COD. TAREA",      "number"),
    ("FRECUENCIA",      "short_text"),
    ("COMENTARIOS",     "text"),
]

RESULTADO_FIELD_NAME = "RESULTADO"
RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]
```

por:

```python
CUSTOM_FIELDS_DEF = [
    ("4 TIPO DE TAREA",   "short_text"),
    ("1 AREA DE CONTROL", "short_text"),
    ("2 COD. TAREA",      "number"),
    ("3 FRECUENCIA",      "short_text"),
    ("6 COMENTARIOS",     "text"),
]

RESULTADO_FIELD_NAME = "5 RESULTADO"
RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]
```

Y `build_custom_field_values` (líneas 210-216), actualizar los 4 lookups por los nombres nuevos:

```python
def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["4 TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["1 AREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["2 COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["3 FRECUENCIA"],      "value": task["frecuencia"]},
    ]
```

`create_tasks.py` no requiere cambios — usa `CUSTOM_FIELDS_DEF`/`RESULTADO_FIELD_NAME` importados, sin nombres literales propios.

## Cambio 2 — `exportar_tareas.py` lee Tipo/Área/Frecuencia del Excel

`export()` construye una tabla de búsqueda una sola vez, a partir del mismo `parse_excel()` que ya ejecuta:

```python
all_tasks = parse_excel(excel_path)
empresas = sorted(set(t["empresa"] for t in all_tasks if t.get("empresa")))
excel_lookup = {(t["empresa"], t["cod"]): t for t in all_tasks}
```

y la pasa a cada llamada de `task_to_row`:

```python
rows.append(task_to_row(task, empresa, sucursal, lst["name"], excel_lookup))
```

`task_to_row` gana un quinto parámetro y usa la tabla para los 3 campos fijos, buscando por `(empresa, int(cod))` (`cod` es un string en `task_to_row`, viene de `parse_task_name`; el Excel lo guarda como `int`):

```python
def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str, excel_lookup: dict) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = excel_lookup.get((empresa, int(cod)), {})
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": list_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": excel_def.get("tipo", ""),
        "Área de Control": excel_def.get("area", ""),
        "Frecuencia": excel_def.get("frecuencia", ""),
        "Resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "Comentarios": _custom_field_value(task, "6 COMENTARIOS"),
        "Responsable(s)": ", ".join(emails),
        "Status": task.get("status", {}).get("status", ""),
        "Fecha Inicio": _format_epoch_ms(task.get("start_date")),
        "Fecha Vencimiento": _format_epoch_ms(task.get("due_date")),
        "Fecha Actualización/Cierre": fecha_actualizacion_cierre,
    }
    ...
```

Si `(empresa, cod)` no existe en el Excel actual (una tarea se eliminó del Excel pero sigue en ClickUp), `excel_def` es `{}` y los 3 campos quedan en blanco — mismo comportamiento que hoy tiene cualquier campo ausente, no rompe el export.

## Migración

```bash
python limpiar_tareas.py --empresa "APOLO IMPORT SA"
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26

python limpiar_tareas.py --empresa "NEOMARKET SA"
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26
```

Mismo patrón ya usado en migraciones anteriores de este proyecto. Al recrearse, APOLO IMPORT SA también queda con el checklist "CRITERIOS" (formato nuevo, ver `docs/superpowers/specs/2026-07-01-neomarket-checklist-criterios-design.md`) en vez de los campos viejos de criterios que le quedaban desde antes de esa migración — efecto colateral esperado y ya discutido en esta conversación, no algo nuevo que este cambio introduce.

## Testing

- `tests/test_exportar_tareas.py`: actualizar el fixture (`_tarea_55_fixture`) para que su campo `RESULTADO` se llame `"5 RESULTADO"`; actualizar todas las llamadas a `task_to_row(...)` para pasar un `excel_lookup` de prueba; agregar caso para `(empresa, cod)` ausente del `excel_lookup` → `Tipo de Tarea`/`Área de Control`/`Frecuencia` en blanco, sin excepción.
- Sin tests de integración contra ClickUp real (convención del proyecto) — la validación final es manual, corriendo la migración y el export contra ambas empresas.

## Fuera de alcance

- Ocultar el campo `Empresa` — no existe esa capacidad vía API; queda al final del panel como efecto secundario del prefijo numérico, no oculto.
- Bloquear la edición de `RESULTADO`/`COMENTARIOS` en ClickUp — son datos que cambian por ejecución, se siguen leyendo de ClickUp tal cual están.
- Cambiar el orden de columnas del CSV exportado — no se toca `FIXED_COLUMNS` en `export()`, solo de dónde se obtiene el *valor* de 3 de esas columnas.
