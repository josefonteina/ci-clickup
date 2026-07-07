# Reasignar auditor responsable (rotación por sucursal)

## Contexto

Los auditores de Control Interno rotan de sucursal cada cierto período. Hoy no
existe forma de reasignar el responsable de las tareas ya creadas en ClickUp:
`CORREO RESPONSABLE` del Excel solo se usa al **crear** una tarea (primera vez
o nuevo período); las tareas existentes nunca actualizan su assignee al
re-ejecutar `create_tasks.py` o `renovar_tareas.py` (comportamiento documentado
en `CLAUDE.md`, sección "Notificaciones ClickUp").

Cuando un auditor deja de cubrir una sucursal, todas sus tareas abiertas en
ClickUp (incluidas las atrasadas) deben pasar al auditor nuevo. Este documento
diseña un script standalone, `reasignar_auditor.py`, para ese caso.

## Alcance

- **Sí** reasigna: el/los assignee(s) de las **subtareas abiertas** (status
  type `open` o `custom`, no `closed`) de una sucursal, cuando el auditor
  anterior está entre sus assignees actuales.
- **No** toca: tareas contenedoras (nunca tienen assignee — puramente
  organizativas), tareas ya `EJECUTADO` (historial de auditoría, debe reflejar
  quién la hizo en su momento), watchers (siguen siendo el equipo fijo de
  `CLICKUP_WATCHER_EMAILS`, no relacionado al auditor de campo), y el Excel
  `ci_clickup.xlsx` (la fuente de verdad para futuras renovaciones la edita el
  usuario a mano, por separado).
- Si una tarea tiene co-responsables además del auditor anterior (assignees
  múltiples, viene de `CORREO RESPONSABLE` con varios correos separados por
  coma en el Excel), los co-responsables quedan intactos — solo se remueve al
  auditor anterior y se agrega el nuevo.

## Entrada: archivo de swaps

Un archivo Excel (`swaps.xlsx` por convención, cualquier nombre vale) con una
fila por cambio y columnas:

| Columna | Uso |
|---------|-----|
| `EMPRESA` | Nombre exacto del folder en ClickUp (ej. "APOLO IMPORT SA") |
| `SUCURSAL` | Nombre exacto de la lista dentro de ese folder (ej. "CDE") |
| `CORREO_ANTERIOR` | Email del auditor que deja la sucursal |
| `CORREO_NUEVO` | Email del auditor que la toma |

Permite varios cambios (distintas sucursales, distintos pares de auditores) en
una sola corrida. Cada fila se procesa de forma independiente y en orden —
si dos filas afectan la misma sucursal en cadena (A→B en la fila 1, B→C en la
fila 2), la segunda ve el estado ya actualizado por la primera porque cada
fila vuelve a leer las tareas actuales desde ClickUp.

## CLI

```bash
# Vista previa sin tocar ClickUp
python reasignar_auditor.py --swaps swaps.xlsx --dry-run

# Ejecución real
python reasignar_auditor.py --swaps swaps.xlsx
```

## Lógica, por fila del archivo de swaps

1. Resolver `EMPRESA` → folder existente en el Space `CI CONTROL INTERNO`
   (`client.get_folders` + match por nombre exacto). Si no existe: `[ERROR]`,
   se salta la fila. **No se crea** el folder — este script solo opera sobre
   lo que ya existe.
2. Resolver `SUCURSAL` → lista existente dentro de ese folder
   (`client.get_lists` + match por nombre exacto). Si no existe: `[ERROR]`,
   se salta la fila. Tampoco se crea.
3. Resolver `CORREO_ANTERIOR` y `CORREO_NUEVO` contra `client.get_members()`.
   Si alguno no existe en el workspace: `[ERROR]` en esa fila específica, se
   continúa con las demás filas del archivo (no se frena toda la corrida).
4. Si `CORREO_ANTERIOR == CORREO_NUEVO`: `[--] Sin cambios`, se salta la fila
   sin llamar a la API.
5. Traer todas las tareas de la lista (`client.get_all_tasks(list_id,
   include_subtasks=True)`) y filtrar las que:
   - no están cerradas (`task["status"]["type"] != "closed"`),
   - tienen el id del auditor anterior entre sus `assignees` actuales.

   Las tareas contenedoras quedan excluidas naturalmente (nunca tienen
   assignees, nunca matchean el filtro).
6. Para cada tarea que matchea: `client.update_task_assignees(task_id,
   add=[id_nuevo], rem=[id_anterior])` — nuevo método en `clickup_api.py`
   que hace `PUT /task/{id}` con body
   `{"assignees": {"add": [id_nuevo], "rem": [id_anterior]}}`.
7. Si ninguna tarea abierta de la sucursal tiene al auditor anterior asignado:
   `[--] 0 tareas con ese auditor` — no es error, puede ser una fila ya
   aplicada antes o un typo que no se puede distinguir automáticamente.
8. Log por tarea reasignada (`[OK] {nombre de tarea}` / `[ERROR] {nombre}:
   {excepción}`) + resumen por fila (`N reasignadas | M errores`) + resumen
   final de todo el archivo al terminar.

## `--dry-run`

Ejecuta los pasos 1-5 (resolución de folder/lista/correos + matching de
tareas) e imprime qué tareas *se reasignarían*, sin llamar a
`update_task_assignees`. Mismo patrón que `create_tasks.py --dry-run`.

## Cambios en `clickup_api.py`

Nuevo método:

```python
def update_task_assignees(self, task_id: str, add: list = None, rem: list = None) -> None:
    self._put(f"/task/{task_id}", {"assignees": {"add": add or [], "rem": rem or []}})
```

## Testing (`tests/test_reasignar_auditor.py`)

Mismo patrón de mocking que `tests/test_clickup_api.py`
(`unittest.mock.patch` sobre `requests.Session.request`) y de fixtures de
tareas que `tests/test_renovar_tareas.py`. Casos:

- Parseo del archivo de swaps: filas válidas, columnas faltantes, archivo
  vacío.
- Reasignación reemplaza al auditor anterior y preserva co-responsables
  existentes en la tarea.
- Tareas `EJECUTADO` (cerradas) no se tocan — no se les llama
  `update_task_assignees`.
- Tareas contenedoras (sin assignees) no matchean el filtro, no se tocan.
- `CORREO_ANTERIOR` o `CORREO_NUEVO` no existen en el workspace → `[ERROR]`
  en esa fila, continúa procesando las demás filas del archivo.
- `CORREO_ANTERIOR == CORREO_NUEVO` → se salta sin llamar a la API.
- `EMPRESA`/`SUCURSAL` sin folder/lista existente → `[ERROR]`, no crea nada.
- `--dry-run` no invoca `update_task_assignees`.
- `update_task_assignees` en `clickup_api.py`: payload PUT correcto.

## Fuera de alcance

- No actualiza `ci_clickup.xlsx` — el usuario sigue editando `CORREO
  RESPONSABLE` a mano para que las próximas renovaciones (`renovar_tareas.py`)
  usen el auditor correcto.
- No toca watchers.
- No reasigna tareas cerradas (historial).
- No crea folders/listas nuevas — solo opera sobre estructura ya existente en
  ClickUp.
