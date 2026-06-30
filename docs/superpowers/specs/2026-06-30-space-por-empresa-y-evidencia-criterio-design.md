# Space por empresa + EVIDENCIA por criterio — Diseño

Fecha: 2026-06-30
Alcance: empresa APOLO IMPORT SA (NEOMARKET SA se migra al mismo tiempo porque su Space ya existe vacío; las demás empresas quedan para más adelante).

## Contexto

Hoy todo el código apunta a una única variable `CLICKUP_SPACE_ID`, que es el Space "CONTROL INTERNO" (`90176162847`). En ese Space conviven los folders `PANEL {EMPRESA} - {SUCURSAL}` de todas las empresas.

En ClickUp ya existen (vacíos) los Spaces:
- `APOLO IMPORT SA` (`90176219637`)
- `NEOMARKET SA` (`90176217379`)

Además, cada tarea tiene hoy un único campo genérico `EVIDENCIA` (number), sin relación con los criterios de esa tarea específica.

## Cambio 1 — Resolución de Space por nombre de empresa

**Decisión:** el nombre del Space coincide exactamente con la columna `EMPRESA` del Excel. En vez de una variable de entorno fija, el código busca el Space por nombre en cada ejecución.

### `clickup_api.py`

Nuevo método:

```python
def get_space_by_name(self, team_id: str, name: str) -> str:
    spaces = self._get(f"/team/{team_id}/space?archived=false").get("spaces", [])
    for s in spaces:
        if s["name"] == name:
            return s["id"]
    raise ValueError(
        f"No se encontró un Space llamado '{name}' en el workspace. "
        "Creálo manualmente en ClickUp antes de continuar."
    )
```

No auto-crea el Space si no existe — un Space nuevo requiere configuración manual (no queremos improvisar eso vía API).

### Puntos de llamada

- `create_tasks.py::run()`: reemplaza `space_id = os.environ["CLICKUP_SPACE_ID"]` por `space_id = client.get_space_by_name(team_id, empresa)`. Se calcula una sola vez por ejecución (una empresa por corrida).
- `renovar_tareas.py::main()`: mismo cambio. `_setup_infra()` ya recibe `space_id` como parámetro, no necesita tocarse.
- `limpiar_tareas.py::main()`: reemplaza el uso directo de `os.environ["CLICKUP_SPACE_ID"]` por `client.get_space_by_name(team_id, args.empresa)` (requiere instanciar el cliente antes y leer `CLICKUP_TEAM_ID` del entorno, que no se usaba en este script hasta ahora).
- `create_tasks.py::dry_run()`: no llama a la API de ClickUp, no requiere cambios.

### Limpieza de configuración

- Se elimina `CLICKUP_SPACE_ID` de `.env`, `.env.example`, `.github/workflows/renovar_diario.yml` y de la tabla de secrets en `CLAUDE.md`.
- El secret `CLICKUP_SPACE_ID` en GitHub queda obsoleto — borrarlo manualmente en Settings → Secrets (fuera del alcance de este cambio de código).
- `CLICKUP_TEAM_ID` pasa a ser requerido también en `limpiar_tareas.py`.

### Datos existentes

El Space "CONTROL INTERNO" y sus folders `PANEL APOLO IMPORT SA - *` **no se tocan**: quedan como archivo histórico. Las ejecuciones nuevas crean los folders desde cero en los Spaces `APOLO IMPORT SA` y `NEOMARKET SA`, sin arrastrar historial (períodos, resultados, comentarios previos quedan solo en el Space viejo).

### Errores

Si el Space buscado no existe para una empresa, el script falla con un `ValueError` explícito antes de crear nada — no hay fallback silencioso a otro Space.

## Cambio 2 — Campos EVIDENCIA por criterio

**Decisión:** reemplazar el campo genérico `EVIDENCIA` (number) por un campo `EVIDENCIA {CRITERIO}` (number) por cada criterio real de la tarea, excluyendo el criterio "Sin anomalías".

### `renovar_tareas.py`

- Se quita `("EVIDENCIA", "number")` de `CUSTOM_FIELDS_DEF`.
- Nueva función junto a `criterios_field_name`:

```python
def evidencia_field_name(criterio: str) -> str:
    normalizado = " ".join(criterio.upper().split())
    return f"EVIDENCIA {normalizado}"

def _es_sin_anomalias(criterio: str) -> bool:
    return " ".join(criterio.strip().lower().split()) == "sin anomalías"
```

`evidencia_field_name` colapsa saltos de línea y espacios múltiples a uno solo (ej. `"Diferencia entre Declaración vs sistema\nMonto Gs."` → `"EVIDENCIA DIFERENCIA ENTRE DECLARACIÓN VS SISTEMA MONTO GS."`).

- `_setup_infra()` (usado por la corrida standalone de `renovar_tareas.py`): después de crear el campo de labels `CRITERIOS T{cod}`, crea un campo `number` por cada criterio que no sea "Sin anomalías":

```python
evidencia_field_ids = {}
for criterio in tarea_def.get("criterios", []):
    if _es_sin_anomalias(criterio):
        continue
    evidencia_field_ids[criterio] = client.create_custom_field(
        list_id, evidencia_field_name(criterio), "number"
    )
```

`_setup_infra()` devuelve también `evidencia_field_ids` (cambia su firma de retorno de `(list_id, field_ids)` a `(list_id, field_ids, evidencia_field_ids)`); `main()` se actualiza para recibir la tupla nueva (no se usa luego, pero se mantiene simetría con `create_tasks.py`).

### `create_tasks.py::run()`

Mismo bloque de creación de campos EVIDENCIA por criterio, ubicado junto a la creación del campo `CRITERIOS T{cod}` existente (líneas ~137-141).

La línea:
```python
vista_fields = [field_ids["EVIDENCIA"], resultado_id]
```
pasa a:
```python
vista_fields = list(evidencia_field_ids.values()) + [resultado_id]
```
(`field_ids["EVIDENCIA"]` ya no existe). Como ya documenta `create_list_view`, estos IDs no se aplican realmente a las columnas de la vista por una limitación de la API — la visibilidad se sigue activando a mano en la UI. Este cambio es solo para no romper la firma con una clave inexistente.

### Sin cambios

- `build_custom_field_values()` no cambia: los campos EVIDENCIA (genéricos o por criterio) nunca se completaron automáticamente al crear la tarea: los carga el responsable durante la ejecución del control. Igual sigue siendo así con los nuevos campos.
- El campo de labels `CRITERIOS T{cod}` sigue incluyendo "Sin anomalías" como opción seleccionable — la exclusión aplica solo a la creación de campos EVIDENCIA.

## Testing

- `tests/test_clickup_api.py`: agregar `test_get_space_by_name_returns_id` y `test_get_space_by_name_raises_when_not_found`.
- `tests/test_renovar_tareas.py` (nuevo archivo): `evidencia_field_name()` con criterio simple, con salto de línea, con espacios múltiples; `_es_sin_anomalias()` con variantes de capitalización ("Sin anomalías", "SIN ANOMALÍAS", "  sin anomalías  ").

## Fuera de alcance

- Migrar o borrar las tareas existentes del Space "CONTROL INTERNO".
- Extender la resolución de Space a empresas más allá de APOLO IMPORT SA y NEOMARKET SA.
- Cualquier cambio a la lógica de períodos, asignación de responsables o descripción de tareas.
