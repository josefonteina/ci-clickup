# Permisos de auditores guest: acceso por List, no por Folder — Diseño

Fecha: 2026-07-13
Alcance: `clickup_api.py`, `create_tasks.py`, `renovar_tareas.py`, `reasignar_auditor.py`, nuevo script `checklist_permisos.py`, `CLAUDE.md`.

## Contexto

Los auditores están dados de alta en el workspace de ClickUp como **Guests** (no Members). Hoy tienen acceso compartido a nivel de **Folder** (ej. el Folder `NEOMARKET SA`), lo cual en ClickUp otorga visibilidad automática a **todas las Lists (sucursales) de ese Folder** — de ahí que cualquier auditor vea las tareas de todos los demás, aunque no sea watcher ni asignado.

El flag `"private": True` con el que se crean las tareas (`clickup_api.py`, `create_task`) no soluciona esto: ese flag restringe la visibilidad frente a alguien que **no tiene ningún acceso** al contenedor (Space/Folder/List); una vez que un Guest tiene acceso compartido al Folder, ve todo lo de adentro sin importar el flag.

Se confirmó con el usuario:
- Los auditores son **Guests**, no Members.
- **Una List (sucursal) tiene un solo auditor responsable a la vez** — nunca hay dos auditores distintos con sectores distintos asignados simultáneamente dentro de la misma sucursal. Esto es lo que hace suficiente compartir a nivel de List (no hace falta gestionar privacidad por tarea individual).
- El plan de ClickUp del workspace no se conoce con certeza. Se investigó que los endpoints de API `Add Guest To List` / `Remove Guest From List` son exclusivos del **plan Enterprise** — en planes inferiores existe la funcionalidad de compartir una List con un guest específico, pero solo desde la UI, no por API.

La razón por la que se le dio acceso a nivel de Folder (en vez de List) fue evitar tener que re-compartir manualmente cada vez que un auditor rota de sucursal. La solución correcta de ClickUp para este caso es compartir a nivel de **List**, y automatizar ese compartir/revocar dentro de los mismos scripts que ya gestionan la rotación y la creación de sucursales — así se resuelve la privacidad sin perder la comodidad operativa que buscaba el acceso a Folder.

## Decisión de diseño

**Nivel de sharing: List, nunca Folder.** Un auditor guest solo debe tener acceso compartido a la(s) List(s) de su sucursal activa. El Folder de la empresa no se comparte con guests.

**Automatización con fallback manual explícito.** Los tres puntos del flujo donde hoy se toca ClickUp para creación/rotación intentan gestionar el sharing de List vía API; si la llamada falla (403 por plan no Enterprise, o cualquier otro error), el script **no aborta** — imprime una instrucción `[ACCIÓN MANUAL]` con el detalle exacto (List, correo, acción a realizar en la UI) y continúa con el resto del trabajo. La reasignación de tareas (la parte crítica, funciona en cualquier plan) nunca queda bloqueada por esto.

**Tres puntos de integración:**

1. **`create_tasks.py`** (creación de una List/sucursal nueva): después de `client.create_list(folder_id, s)`, intentar compartir esa List con el/los correo(s) responsable(s) de esa sucursal.
2. **`renovar_tareas.py`**: no gestiona creación de Lists (eso ya existe, `create_tasks.py` es quien crea sucursales) — sin cambios funcionales aquí más allá de reutilizar el mismo helper de sharing si en el futuro creara Lists directamente. Se documenta como no aplica hoy.
3. **`reasignar_auditor.py`** (`process_swap`): después de reasignar las tareas abiertas de `correo_anterior` a `correo_nuevo` (comportamiento ya existente, sin cambios), agregar:
   - Compartir la List con `correo_nuevo` (si todavía no la tiene).
   - Revocar el acceso de `correo_anterior` a esa List — válido porque, tras el swap, `correo_anterior` no tiene ninguna tarea abierta restante en esa List (una List = un solo responsable a la vez).

**Nuevo script `checklist_permisos.py`** — apoya la limpieza inicial manual (quitar el acceso a Folder que hoy tienen todos los auditores, y compartir cada List solo con su responsable vigente). Lee `ci_clickup.xlsx`, agrupa por `empresa` + `sucursal`, y por cada sucursal activa imprime el/los correo(s) que deberían tener acceso a esa List — de forma que el usuario pueda hacer el resharing manual en la UI de ClickUp sin tener que revisar el Excel sucursal por sucursal. Es de solo lectura (no toca ClickUp), igual que `exportar_tareas.py`.

## Cambio 1 — `clickup_api.py`: helpers de guest sharing por List

Nuevos métodos en `ClickUpClient`:

- `_delete(path)`: helper genérico HTTP DELETE (hoy `delete_list` hace el `DELETE` inline; se reutiliza el patrón de `_get`/`_post`/`_put`).
- `add_guest_to_list(list_id: str, guest_id: int, permission_level: str = "view") -> bool`: `POST /list/{list_id}/guest/{guest_id}` con body `{"permission_level": permission_level}`. Devuelve `True` si tuvo éxito.
- `remove_guest_from_list(list_id: str, guest_id: int) -> bool`: `DELETE /list/{list_id}/guest/{guest_id}`. Devuelve `True` si tuvo éxito.

Ambos capturan cualquier excepción de la llamada HTTP (403 por plan no Enterprise, guest inexistente, etc.) y devuelven `False` en vez de propagar — quien llama decide qué mensaje imprimir. Este es el único punto del cliente que puede fallar "esperablemente" según el plan del workspace, a diferencia del resto de los métodos que sí propagan errores.

## Cambio 2 — resolución de `guest_id` por correo

Los auditores son Guests, y `get_members(team_id)` (hoy usado por `reasignar_auditor.py` y `renovar_tareas.py`) consulta `GET /team/{team_id}`. La primera tarea de implementación es verificar contra el workspace real si `team.members` incluye Guests:

- **Si los incluye** (con su `user.id` normal): `get_members` ya alcanza, sin cambios.
- **Si no los incluye**: agregar `get_guests(team_id)` que resuelva `correo → guest_id` por el mecanismo que exponga la API para ese plan (endpoint de guests del team, o el `id` que devuelve la respuesta de invitar/consultar un guest ya invitado). En caso de no poder resolver el `guest_id` por ningún medio (ej. plan sin API de guests en absoluto), el sharing de List se degrada directamente al mensaje `[ACCIÓN MANUAL]` — el flujo no depende de tener el `guest_id` resuelto para poder imprimir la instrucción manual, solo necesita el correo.

## Cambio 3 — `create_tasks.py`: compartir la List al crearla

En `run()`, después de `list_id = client.create_list(folder_id, s)`: resolver el/los correo(s) responsable(s) únicos de esa sucursal (unión de `correos` entre todas las definiciones de tarea de esa sucursal en el Excel) e intentar `add_guest_to_list` para cada uno. Si falla, imprimir `[ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp`.

No se comparte nada a nivel de Folder — `get_or_create_folder` queda sin cambios.

## Cambio 4 — `reasignar_auditor.py`: sharing de List en el swap

En `process_swap`, antes del loop de `reassign_task` (que reasigna las tareas abiertas), agregar:

```python
if correo_nuevo aún no comparte la List:
    ok_add = client.add_guest_to_list(list_id, new_id)
    print("  [OK] List compartida con {correo_nuevo}" si ok_add
          else "  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo_nuevo} desde la UI")

ok_rem = client.remove_guest_from_list(list_id, old_id)
print("  [OK] Acceso de {correo_anterior} revocado" si ok_rem
      else "  [ACCIÓN MANUAL] Revocar el acceso de {correo_anterior} a la List '{sucursal}' desde la UI")
```

Respeta `--dry-run`: en modo dry-run se imprime qué se compartiría/revocaría sin llamar a la API, igual que ya hace con la reasignación de tareas.

Este paso corre **siempre**, incluso si `tasks_to_reassign` devuelve 0 tareas — el objetivo es la corrección del acceso a la List, no solo la reasignación de tareas (puede haber un swap de auditor sin tareas abiertas pendientes en ese momento, y aun así hay que corregir el acceso). Por eso se ejecuta antes del loop de reasignación, de forma que siempre se alcanza sin depender de cuántas tareas se necesite reasignar.

## Cambio 5 — nuevo script `checklist_permisos.py`

Script de solo lectura (no llama a la API de ClickUp, mismo espíritu que `exportar_tareas.py` pero sin tocar ClickUp en absoluto — solo lee el Excel):

```
python checklist_permisos.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```

Agrupa las filas del Excel por `sucursal`, junta el conjunto de correos únicos de `CORREO RESPONSABLE` de todas las tareas de esa sucursal, e imprime por sucursal la lista de correos que deberían tener acceso exclusivo a esa List — para guiar la limpieza manual inicial (quitar el Folder compartido, compartir cada List individualmente).

## Manejo de errores

- Ninguna falla de `add_guest_to_list`/`remove_guest_from_list` interrumpe el script — se degrada a un mensaje `[ACCIÓN MANUAL]` y continúa.
- La reasignación de tareas (`update_task_assignees`) sigue siendo la operación crítica y mantiene su manejo de errores actual, sin cambios.
- No se detecta ni valida el plan de ClickUp de antemano — se descubre en runtime por el resultado (éxito/fracaso) de la primera llamada de sharing.

## Testing

Mocks de `ClickUpClient` (mismo patrón que `tests/test_reasignar_auditor.py`):

- `test_add_guest_to_list_devuelve_true_en_exito`.
- `test_add_guest_to_list_devuelve_false_en_403` (plan no Enterprise) — no propaga excepción.
- `test_remove_guest_from_list_devuelve_false_en_error`.
- `test_process_swap_comparte_list_con_correo_nuevo_y_revoca_anterior`: mock con ambas llamadas exitosas → verifica que se llaman con los IDs correctos.
- `test_process_swap_imprime_accion_manual_si_falla_sharing`: mock donde `add_guest_to_list`/`remove_guest_from_list` devuelven `False` → verifica que se imprime `[ACCIÓN MANUAL]` y el resto del swap (reasignación de tareas) no se ve afectado.
- `test_process_swap_gestiona_sharing_aunque_no_haya_tareas_abiertas`: `tasks_to_reassign` devuelve `[]` → igual se intenta compartir/revocar la List.
- `checklist_permisos.py`: `test_agrupa_por_sucursal_y_junta_correos_unicos` sobre un Excel de ejemplo con dos filas de la misma sucursal y correos distintos.

Sin tests de integración contra ClickUp real (convención del proyecto).

## Fuera de alcance

- Automatizar la limpieza inicial de Folder (quitar el acceso actual de todos los guests) — es manual, una sola vez, guiada por `checklist_permisos.py`.
- Resolver el caso "varios auditores por sucursal" — el usuario confirmó que no ocurre; si en el futuro cambiara, este diseño no alcanza (habría que compartir a nivel de tarea individual, no de List).
- Detectar o validar el plan de ClickUp del workspace de forma programática.
- Cambios al modelo de Members/watchers (`CLICKUP_ADMIN_EMAIL`, `CLICKUP_WATCHER_EMAILS`) — siguen siendo Members con visibilidad completa del Space, sin cambios.
- `permission_level` distinto de `"view"` para el sharing de List — el auditor ya tiene edición de sus propias tareas vía asignación; no necesita permiso de edición a nivel de List completa.
