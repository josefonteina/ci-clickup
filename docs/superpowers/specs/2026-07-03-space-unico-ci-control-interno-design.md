# Space único CI CONTROL INTERNO — design

## Contexto

Hoy cada empresa vive en su propio Space de ClickUp (`APOLO IMPORT SA`, `NEOMARKET SA`), resuelto por nombre exacto de empresa vía `get_space_by_name(team_id, empresa)`. El usuario ya creó un Space nuevo llamado **`CI CONTROL INTERNO`** y quiere que todas las empresas (actuales y futuras) trabajen ahí dentro, en vez de tener un Space por empresa.

## Alcance

- Cambia **únicamente** dónde se resuelve el Space: una constante fija (`CI CONTROL INTERNO`) en vez del nombre de la empresa.
- No cambia la estructura interna: folders, listas, tareas, checklists, custom fields y nomenclatura siguen exactamente igual que hoy (incluyendo que los folders de NEOMARKET NO llevan prefijo de empresa — decisión explícita del usuario, aceptando el riesgo de colisión de nombres si en el futuro otra empresa tuviera una sucursal con el mismo nombre).
- **Arranque de cero**: no se migra ningún dato de los Spaces viejos. Las tareas nuevas se crean directamente en `CI CONTROL INTERNO` a partir de la próxima corrida de `create_tasks.py`/`renovar_tareas.py`.
- Los Spaces viejos (`APOLO IMPORT SA`, `NEOMARKET SA`, y el `CONTROL INTERNO` histórico ya documentado como sin uso) quedan intactos, sin tocar, fuera de este alcance.
- El flag `--empresa` en los scripts no cambia de significado: sigue filtrando filas del Excel por empresa. Deja de determinar el Space.

Fuera de alcance (explícitamente descartado durante el brainstorming):
- Reestructurar NEOMARKET para usar subtareas (tarea contenedora por sector + subtareas por período). Se evaluó y quedó descartado — el pedido real era solo consolidar Spaces.
- Resolver el acceso de `gtecontrolinterno@apolo.com.py` al nuevo Space (ver limitación conocida abajo) — el usuario confirmó que no lo necesita por ahora.
- Renombrar folders de NEOMARKET para agregar prefijo de empresa.

## Cambios de código

### 1. Constante compartida

En `renovar_tareas.py` (ya alberga los helpers compartidos `folder_name_for`/`list_name_for` que importa `create_tasks.py`):

```python
CLICKUP_SPACE_NAME = "CI CONTROL INTERNO"
```

### 2. `create_tasks.py`

Reemplaza `client.get_space_by_name(team_id, empresa)` por `client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)` (importando la constante desde `renovar_tareas.py`).

### 3. `renovar_tareas.py` — `main()` (línea ~445)

Mismo cambio: `space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)` en vez de `args.empresa`.

### 4. `exportar_tareas.py` — reescribir resolución de Space y atribución de empresa

Hoy (`export()`, líneas ~142-156):
```python
for empresa in empresas:
    space_id = client.get_space_by_name(team_id, empresa)
    for folder in client.get_folders(space_id):
        sucursal = sucursal_from_folder_name(folder["name"], empresa)
        ...
```

Esto rompe con un Space compartido: todas las empresas resolverían el mismo `space_id`, y cada vuelta del loop reprocesaría (y atribuiría mal, vía `sucursal_from_folder_name`) los folders de las demás empresas.

Nuevo enfoque:
1. Resolver `space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)` **una sola vez**, fuera del loop de empresas.
2. Traer todos los folders del Space una sola vez: `folders = client.get_folders(space_id)`.
3. Para cada empresa del Excel, calcular sus sucursales (`sorted(set(t["sucursal"] for t in tareas_de_esa_empresa))`) y el nombre de folder esperado para cada una vía `folder_name_for(empresa, sucursal, tareas_de_esa_sucursal)` (mismo helper que ya usa `create_tasks.py`, importado de `renovar_tareas.py`).
4. Construir un mapeo `{nombre_folder_esperado: (empresa, sucursal)}` y usarlo para atribuir cada folder real del Space a su empresa/sucursal, en vez de inferirlo con `sucursal_from_folder_name` (que asumía que todos los folders de un Space pertenecían a la misma empresa).
5. Un folder del Space que no matchee ningún nombre esperado (folder legacy, o creado a mano) se reporta con un `print` de advertencia y se omite — no se asume que pertenece a ninguna empresa por defecto.
6. `sucursal_from_folder_name` queda obsoleta y se elimina (reemplazada por el mapeo del paso 4).

### 5. `limpiar_tareas.py` — fix de seguridad obligatorio

Hoy, sin `--sucursal`, `target_folders` es **todos** los folders del Space sin ningún filtro por empresa (línea ~37-40) — esto era seguro porque el Space ya era exclusivo de una empresa. Con Space compartido, `limpiar_tareas.py --empresa "NEOMARKET SA"` (sin `--sucursal`) borraría también los folders de APOLO IMPORT SA.

Fix: antes de aplicar el filtro opcional de `--sucursal`, siempre filtrar primero por los folders que pertenecen a `args.empresa`. Se calcula igual que en `exportar_tareas.py`: leer el Excel, obtener las sucursales de esa empresa, calcular sus nombres de folder esperados vía `folder_name_for`, y usar esa lista como el universo de folders candidatos antes de aplicar `_matches_sucursal`.

Esto requiere que `limpiar_tareas.py` empiece a leer el Excel (hoy no lo hace) — se agrega `--excel` como argumento requerido nuevo.

### 6. `clickup_api.py`

Sin cambios — `get_space_by_name(team_id, name)` ya es genérico, solo cambia qué `name` se le pasa.

## Testing

- `tests/` ya cubre `_group_by_list`, `folder_name_for`, `list_name_for` — no deberían requerir cambios (siguen recibiendo `empresa` como parámetro explícito, ajenos a de dónde salió el `space_id`).
- Agregar/actualizar tests para:
  - `exportar_tareas.py`: la nueva lógica de atribución de folder→empresa (mapeo de nombres esperados), incluyendo el caso de folder no reconocido (se omite con warning, no rompe el export).
  - `limpiar_tareas.py`: el nuevo filtro por empresa antes del filtro por sucursal — un test que arme folders de dos empresas distintas en el mismo Space (mock) y verifique que `--empresa NEOMARKET SA` sin `--sucursal` no toca los folders de APOLO.

## Documentación (`CLAUDE.md`)

Actualizar la sección "Estado actual en ClickUp":
- Nuevo Space único `CI CONTROL INTERNO` conteniendo los folders de ambas empresas (estructura interna sin cambios respecto a lo ya documentado).
- Marcar `APOLO IMPORT SA`, `NEOMARKET SA` y el `CONTROL INTERNO` histórico como Spaces legacy, sin uso, sin datos migrados.
- **Nueva limitación conocida**: `gtecontrolinterno@apolo.com.py` no tiene acceso al Space `CI CONTROL INTERNO`. El problema de watcher que hoy afecta solo a NEOMARKET (400 "must have access to all lists") pasa a afectar **también a APOLO** en cuanto sus tareas se creen en el Space compartido — todas las tareas nuevas de ambas empresas quedan con un solo watcher (`controlinternoauditorcampo9@apolo.com.py`) hasta que se le dé acceso al Space. Confirmado con el usuario que no es necesario resolverlo ahora.

## Riesgos aceptados (decisión explícita del usuario)

- Folders de NEOMARKET sin prefijo de empresa: si en el futuro se agrega una tercera empresa con una sucursal de nombre igual a una de NEOMARKET, habría colisión de nombre de folder dentro del mismo Space. No se resuelve ahora.
- Sin migración de historial: las tareas/períodos ya creados en los Spaces viejos no van a aparecer en reportes futuros de `exportar_tareas.py` (que apunta solo al Space nuevo). Si se necesita el historial viejo, hay que exportarlo aparte antes de dejar de usar esos Spaces (fuera de alcance de este cambio).
