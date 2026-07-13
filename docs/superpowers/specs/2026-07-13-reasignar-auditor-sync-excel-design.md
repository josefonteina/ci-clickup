# Reasignar auditor sincronizado con `ci_clickup.xlsx` (sin `swaps.xlsx`)

## Contexto

`reasignar_auditor.py` (diseñado en `2026-07-07-reasignar-auditor-design.md`)
hoy necesita un archivo separado, `swaps.xlsx`, con columnas `EMPRESA`,
`SUCURSAL`, `CORREO_ANTERIOR`, `CORREO_NUEVO`, para saber qué auditor
reemplaza a cuál. Eso obliga a mantener dos fuentes de verdad sincronizadas a
mano: `ci_clickup.xlsx` (quién *debería* estar asignado) y `swaps.xlsx` (quién
*estaba* asignado antes).

El pedido: que el script deje de depender de `swaps.xlsx` y en su lugar
compare directamente contra `ci_clickup.xlsx` — si el auditor asignado hoy en
ClickUp difiere del `CORREO RESPONSABLE` del Excel para esa sucursal, lo
reasigna. El "auditor anterior" ya no se declara: se detecta comparando el
estado real de ClickUp contra el Excel.

Se verificó contra el Excel real (2026-07-13) que hoy cada sucursal tiene un
único `CORREO RESPONSABLE` uniforme entre todas sus filas — consistente con el
supuesto ya documentado en `CLAUDE.md` ("una List tiene un solo auditor
responsable a la vez"). El diseño se apoya en ese supuesto: opera a nivel de
sucursal/List completa, no tarea por tarea.

## Alcance

- **Sí** reasigna: los assignees de las **subtareas abiertas** (status type
  `open` o `custom`, no `closed`) de una sucursal, cuando no coinciden
  exactamente con el `CORREO RESPONSABLE` agregado de esa sucursal en el
  Excel — sin importar a qué `COD. TAREA` pertenezca cada subtarea.
- **No** toca: tareas contenedoras (`parent is None` — nunca tienen assignee),
  tareas ya `EJECUTADO` (historial de auditoría), watchers, ni
  `ci_clickup.xlsx` (solo lectura).
- Cubre igual el caso de "primera asignación" (tarea creada sin assignee,
  ej. por `create_tasks.py` cuando el guest todavía no tenía la List
  compartida) — un assignee vacío simplemente no coincide con lo esperado, se
  trata igual que cualquier otra diferencia.
- **Fuera de alcance (heredado, sin cambios):** el caso de varios auditores
  distintos dentro de una misma sucursal — si `CORREO RESPONSABLE` varía
  entre filas de una misma sucursal, el conjunto agregado (unión de todos los
  correos de esas filas) se trata como el "correo esperado" único de la
  List completa.

## Entrada

`ci_clickup.xlsx` (mismo archivo y parser — `excel_parser.parse_excel` — que
usan `create_tasks.py` y `renovar_tareas.py`). Se elimina el concepto de
archivo de swaps.

## CLI

```bash
# Vista previa sin tocar ClickUp, todas las empresas/sucursales
python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run

# Ejecución real
python reasignar_auditor.py --excel ci_clickup.xlsx

# Acotar a una empresa o sucursal puntual
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"
```

`--excel` requerido; `--empresa`/`--sucursal` opcionales para acotar (mismo
patrón que `create_tasks.py`); `--dry-run` opcional. Se elimina `--swaps`.

## Lógica, por sucursal

1. Agrupar las tareas del Excel por `(EMPRESA, SUCURSAL)` (filtrando por
   `--empresa`/`--sucursal` si se pasaron) y calcular, por grupo, el
   **correo esperado**: unión ordenada y sin duplicados de `CORREO
   RESPONSABLE` de todas las filas de ese grupo (misma lógica que
   `_responsables_for_sucursal` de `create_tasks.py`, reimplementada
   localmente para no importar un helper privado entre módulos).
2. Si el grupo no tiene ningún correo (`CORREO RESPONSABLE` vacío en todas sus
   filas): `[--] Sin CORREO RESPONSABLE definido en el Excel`, se salta sin
   tocar ClickUp.
3. Validar que todos los correos esperados existan en `client.get_members()`.
   Si falta alguno: `[ERROR] Correos no encontrados en el workspace: [...]`,
   se salta la sucursal, se continúa con las demás.
4. Resolver `EMPRESA` → folder y `SUCURSAL` → lista existentes en ClickUp
   (mismo `find_folder_id`/`find_list_id` de hoy, por nombre exacto). Si no
   existen: `[ERROR]`, se salta la sucursal. No se crea nada.
5. Traer todas las subtareas abiertas de esa lista (`client.get_all_tasks`,
   excluyendo `parent is None` y `status.type == "closed"`).
6. Para cada subtarea: comparar el conjunto de emails de sus `assignees`
   actuales contra el correo esperado del paso 1.
   - Si coinciden exactamente: no se toca (sin llamada a la API).
   - Si difieren: `client.update_task_assignees(task_id, add=<ids
     esperados>, rem=<ids actuales>)`. Log `[OK] {nombre de tarea}` /
     `[ERROR] {nombre}: {excepción}`.
7. Terminada la lista, si hubo al menos una reasignación: sincronizar guest
   access de la List.
   - Compartir (`add_guest_to_list`) cada correo esperado.
   - Revocar (`remove_guest_from_list`) cada id que tenía al menos una tarea
     asignada en esa lista antes del paso 6 y ya no forma parte del correo
     esperado (unión de todos los `assignees.id` vistos en el paso 5,
     descontando los ids esperados).
   - Mismo patrón `[OK]` / `[ACCIÓN MANUAL]` que hoy si `add_guest_to_list`/
     `remove_guest_from_list` devuelven `False`.
   - Si no hubo ninguna reasignación en la lista, no se toca el guest access
     (ya está sincronizado).
8. Resumen por sucursal (`N reasignadas | M errores`) + resumen final de toda
   la corrida.

## `--dry-run`

Ejecuta los pasos 1-6 (resolución + comparación) e imprime qué tareas *se
reasignarían*, sin llamar a `update_task_assignees` ni a
`add_guest_to_list`/`remove_guest_from_list`. Mismo patrón que hoy.

## Cambios de interfaz en `reasignar_auditor.py`

**Se elimina:** `parse_swaps`, `SWAP_COLUMNS`, `process_swap`,
`tasks_to_reassign(client, list_id, old_id)` (el filtro por `old_id` deja de
tener sentido), `reassign_task(client, task, old_id, new_id, dry_run)`,
`sync_list_guest_access(..., old_id, new_id, ...)` en su forma actual de un
solo par viejo/nuevo.

**Se agrega:**

```python
def expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict:
    """Agrupa tasks (de parse_excel) por (empresa, sucursal) -> lista
    ordenada de correos únicos (union de CORREO RESPONSABLE de esas filas).
    Filtra por empresa/sucursal si se pasan."""

def open_subtareas(client, list_id: str) -> list:
    """Subtareas abiertas de una lista (excluye contenedoras y cerradas)."""

def sync_sucursal(client, empresa: str, sucursal: str, correos_esperados: list,
                   members: dict, space_id: str, dry_run: bool = False) -> dict:
    """Resuelve folder/list, compara cada subtarea abierta contra
    correos_esperados, reasigna las que difieren, sincroniza guest access de
    la List si hubo cambios. Devuelve {"reasignadas": int, "errores": int}."""
```

`update_task_assignees` (`clickup_api.py`, ya existente) no cambia.

## Testing (`tests/test_reasignar_auditor.py`)

Se reemplazan los tests actuales de `parse_swaps`/`process_swap`/
`tasks_to_reassign(old_id=...)`/`sync_list_guest_access(old_id=...)` por:

- `expected_correos_by_sucursal`: agrupa y deduplica correctamente; filtra
  por `--empresa`/`--sucursal`; grupo sin ningún correo devuelve lista vacía.
- `open_subtareas`: excluye cerradas y excluye contenedora (`parent=None`);
  incluye abiertas con o sin assignees.
- `sync_sucursal`:
  - Subtarea ya coincide con el correo esperado → no llama
    `update_task_assignees`.
  - Subtarea sin assignee (primera asignación) → se asigna el correo
    esperado, sin intentar remover nada.
  - Subtarea con auditor distinto → se remueve el actual y se agrega el
    esperado.
  - Co-responsables: correo esperado con varios emails → se asignan todos.
  - Ningún cambio en la List → no se llama a
    `add_guest_to_list`/`remove_guest_from_list`.
  - Al menos un cambio → comparte con los correos esperados y revoca los que
    quedaron sin ninguna tarea en esa List.
  - Correo esperado no existe en el workspace → `[ERROR]`, no toca ClickUp
    para esa sucursal, sigue con las demás.
  - Folder/List inexistente → `[ERROR]`, no crea nada.
  - `dry_run=True` no llama a `update_task_assignees` ni a
    `add_guest_to_list`/`remove_guest_from_list`.
- `main()`: parsea `ci_clickup.xlsx` con `--excel`, agrupa, llama
  `sync_sucursal` por grupo, imprime resumen total.

## Cambios en `CLAUDE.md`

- Bloque de comandos bajo `## Cómo ejecutar`: reemplazar los ejemplos de
  `--swaps swaps.xlsx` por `--excel ci_clickup.xlsx` (+ `--empresa`/
  `--sucursal` opcionales).
- Sección "Permisos de auditores guest": actualizar el paso 3 del "Flujo
  recomendado" — ya no se declara `CORREO_ANTERIOR`, alcanza con que
  `ci_clickup.xlsx` tenga el correo correcto y correr
  `reasignar_auditor.py --excel ci_clickup.xlsx`.
- Docstring del propio `reasignar_auditor.py`: ya no menciona `swaps.xlsx`.

## Fuera de alcance

- No actualiza `ci_clickup.xlsx` — sigue siendo de solo lectura.
- No resuelve el caso de varios auditores simultáneos dentro de una misma
  sucursal (ya documentado como no aplicable hoy).
- No crea folders/listas nuevas — solo opera sobre estructura ya existente en
  ClickUp, igual que antes.
- No cambia `update_task_assignees` en `clickup_api.py`.
