# Estructura por Sector en NEOMARKET SA — Diseño

Fecha: 2026-06-30
Alcance: solo NEOMARKET SA (APOLO IMPORT SA no cambia).

## Contexto

El Excel (`ci_clickup.xlsx`) ahora tiene una columna `SECTOR` para las tareas de NEOMARKET SA (ej. `SALA VENTA`, `DEPOSITO`). APOLO IMPORT SA no usa esta columna (queda vacía/NaN en todas sus filas).

Hoy la jerarquía en ClickUp es:
```
Space (empresa) → Folder "PANEL {EMPRESA} - {SUCURSAL}" → Lista "Tarea {cod}: {nombre}" → Tarea (un período)
```

Se quiere, para las filas que tengan `SECTOR`:
```
Space (empresa, sin cambios) → Folder "PANEL {SUCURSAL}" → Lista "{SECTOR}" → Tarea de ClickUp (un período de una tarea de control)
```

ClickUp no tiene un nivel de contenedor entre Lista y Tarea — la única forma de lograr 4 niveles visibles (Space/Sucursal/Sector/Tareas) es que la Lista sea el Sector, y que cada control (ej. Tarea 55, 65, 130, todas de SALA VENTA) deje de ser su propia Lista y pase a ser tareas de ClickUp dentro de la Lista del Sector — varias definiciones de tarea comparten una Lista.

## Decisión de diseño: activado por datos, no por nombre de empresa

El comportamiento se decide por la presencia de `SECTOR` en los datos de cada fila, no por un `if empresa == "NEOMARKET SA"` hardcodeado:

- **Con sector:** la lista se agrupa por `(sucursal, sector)`. El nombre del folder es `PANEL {SUCURSAL}` (sin prefijo de empresa — el Space ya la identifica). El nombre de la lista es el sector tal cual (`SALA VENTA`, `DEPOSITO`).
- **Sin sector (caso APOLO, sin cambios):** la lista se agrupa por `(sucursal, cod)`, una lista por tarea, exactamente como hoy. Folder `PANEL {EMPRESA} - {SUCURSAL}`, lista `Tarea {cod}: {nombre}`.
- El nombre de cada tarea de ClickUp (el período) no cambia: `Tarea {cod}: {nombre} - {periodo}` — sigue identificando a qué control pertenece dentro de una lista que ahora puede ser compartida.

Esto generaliza solo: si en el futuro otra empresa agrega `SECTOR` a su Excel, automáticamente se agrupa igual, sin tocar código.

## Cambio 1 — `excel_parser.py`

Agregar el campo `sector` al dict que devuelve `parse_excel`:

```python
'sector': safe_str('SECTOR'),
```

Si la columna no existe en el Excel (como hoy en empresas sin sector), `row.get('SECTOR', '')` devuelve `''`, consistente con el resto de los campos opcionales.

## Cambio 2 — Helpers de agrupación en `renovar_tareas.py`

Nuevas funciones puras, junto a `criterios_field_name`:

```python
def _group_by_list(tareas: list[dict]) -> list[list[dict]]:
    """Agrupa definiciones de tarea que comparten una Lista de ClickUp.
    Con sector: agrupa por sector. Sin sector: cada tarea es su propio grupo."""
    groups = {}
    for t in tareas:
        key = ("sector", t["sector"]) if t.get("sector") else ("cod", t["cod"])
        groups.setdefault(key, []).append(t)
    return list(groups.values())


def folder_name_for(empresa: str, sucursal: str, tareas: list[dict]) -> str:
    if any(t.get("sector") for t in tareas):
        return f"PANEL {sucursal}"
    return f"PANEL {empresa} - {sucursal}"


def list_name_for(group: list[dict]) -> str:
    if group[0].get("sector"):
        return group[0]["sector"]
    return f"Tarea {group[0]['cod']}: {group[0]['nombre']}"
```

`_group_by_list` asume que, dentro de una misma sucursal, todas las filas tienen sector o ninguna lo tiene (válido con los datos actuales: todas las filas de NEOMARKET SA tienen sector, todas las de APOLO no). `folder_name_for` decide por la sucursal completa (mirando todas sus tareas), no fila por fila.

## Cambio 3 — `renovar_tareas.py`: `_setup_infra` pasa a operar sobre un grupo

Reemplaza la función actual (que crea infraestructura para UNA `tarea_def`) por una versión que crea infraestructura para un GRUPO de `tarea_def`s que comparten lista:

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

    for tarea_def in group:
        if tarea_def.get("criterios"):
            client.create_labels_field(list_id, criterios_field_name(tarea_def["cod"]), tarea_def["criterios"])
        for criterio in tarea_def.get("criterios", []):
            if _es_sin_anomalias(criterio):
                continue
            client.create_custom_field(list_id, evidencia_field_name(criterio), "number")

    client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
    client.create_list_view(list_id)
    return list_id, field_ids
```

Nota: `field_ids` (los 5 campos genéricos de `CUSTOM_FIELDS_DEF`) son los mismos para cualquier tarea_def del grupo — `run()` los usa solo para volcar valores genéricos (`TIPO DE TAREA`, `COD. TAREA`, etc.) en cada tarea de ClickUp, así que un solo `field_ids` compartido alcanza. Esto también elimina el valor de retorno `evidencia_field_ids` que `_setup_infra` devolvía sin usar (la revisión final del cambio anterior ya había marcado eso como código muerto mantenido "por simetría" — ahora se limpia porque ya no aplica).

`main()` cambia su loop:

```python
space_id = client.get_space_by_name(team_id, args.empresa)

for sucursal in target:
    suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
    for group in _group_by_list(suc_tasks):
        list_id, field_ids = _setup_infra(client, space_id, args.empresa, sucursal, group)
        for tarea_def in group:
            run(
                tarea_def=tarea_def, año=args.año, desde=desde,
                client=client, members=members, admin_id=admin_id,
                list_id=list_id, field_ids=field_ids, watcher_ids=watcher_ids,
            )
```

La función `run()` (creación de tareas por período) no cambia — ya recibe `list_id`/`field_ids` como parámetros y no le importa si la lista es compartida por varias `tarea_def`s o no; el chequeo de duplicados (`existing_names`) sigue funcionando porque compara por nombre completo de tarea (`"Tarea {cod}: ... - {periodo}"`), que ya es único entre distintas `tarea_def`s.

## Cambio 4 — `create_tasks.py::run()`

Mismo cambio de agrupación que en `renovar_tareas.py`, adaptado a la firma actual de `create_tasks.py::run()` (que crea folder una vez por sucursal y antes iteraba `tarea_def` por `tarea_def`):

```python
for s in target:
    suc_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
    folder_name = folder_name_for(empresa, s, suc_tasks)
    print(f"\nObteniendo/creando folder '{folder_name}'...")
    folder_id = client.get_or_create_folder(space_id, folder_name)

    for group in _group_by_list(suc_tasks):
        list_name = list_name_for(group)
        print(f"\n  Creando lista '{list_name}'...")
        list_id = client.create_list(folder_id, list_name)

        print("  Creando campos personalizados...")
        field_ids = {}
        for fname, ftype in CUSTOM_FIELDS_DEF:
            field_ids[fname] = client.create_custom_field(list_id, fname, ftype)

        vista_fields = []
        for tarea_def in group:
            if tarea_def.get("criterios"):
                fname = criterios_field_name(tarea_def["cod"])
                print(f"  Creando campo '{fname}' ({len(tarea_def['criterios'])} criterios)...")
                criterio_id, _ = client.create_labels_field(list_id, fname, tarea_def["criterios"])
                vista_fields.append(criterio_id)
            for criterio in tarea_def.get("criterios", []):
                if _es_sin_anomalias(criterio):
                    continue
                fname = evidencia_field_name(criterio)
                print(f"  Creando campo '{fname}'...")
                vista_fields.append(client.create_custom_field(list_id, fname, "number"))

        print(f"  Creando campo '{RESULTADO_FIELD_NAME}'...")
        resultado_id = client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
        vista_fields.append(resultado_id)

        print("  Creando/actualizando vista 'Vista CI'...")
        client.create_list_view(list_id, custom_field_ids=vista_fields)

        for tarea_def in group:
            print("  Creando tareas por periodo...")
            renovar_run(
                tarea_def=tarea_def, año=año, desde=desde,
                client=client, members=members, admin_id=admin_id,
                list_id=list_id, field_ids=field_ids, watcher_ids=watcher_ids,
            )
```

Importa `_group_by_list` y `folder_name_for` además de lo que ya importa de `renovar_tareas`.

### `dry_run()`

Se actualiza para reflejar el agrupamiento (sin tocar ClickUp, solo impresión):

```python
for s in target:
    s_tasks = [t for t in empresa_tasks if t["sucursal"] == s]
    folder_name = folder_name_for(empresa, s, s_tasks)
    groups = _group_by_list(s_tasks)
    print(f"\n[DRY RUN] Folder: {folder_name} | {len(groups)} listas a crear\n")

    for group in groups:
        list_label = list_name_for(group)
        print(f"  Lista: {list_label}")
        for t in group:
            base_name = f"Tarea {t['cod']}: {t['nombre']}"
            periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
            labels    = [period_label(t["frecuencia"], ps) for ps, _ in periods]
            total_periodos += len(periods)
            print(f"    {base_name}")
            print(f"    Frecuencia : {t['frecuencia']} | Periodos a crear: {len(periods)}")
            preview = labels[:6]
            suffix  = f" ... (+{len(labels)-6} mas)" if len(labels) > 6 else ""
            print(f"    Periodos   : {', '.join(preview)}{suffix}")
            print(f"    Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
            print(f"    Responsables: {', '.join(t['correos'])}")
            print()
```

## Cambio 5 — `limpiar_tareas.py`: matching de folder sin prefijo de empresa

Como cada empresa ya tiene su propio Space (cambio de la migración anterior), el filtro por nombre de empresa en el folder es redundante — el Space ya scopea todo. Se simplifica:

```python
def _matches_sucursal(folder_name: str, sucursal: str) -> bool:
    return folder_name == f"PANEL {sucursal}" or folder_name.endswith(f"- {sucursal}")

target_folders = [
    f for f in folders
    if args.sucursal is None or _matches_sucursal(f["name"], args.sucursal)
]
```

Sin `--sucursal`, se toman todos los folders del Space (ya no hace falta el prefijo `PANEL {empresa} -`). Con `--sucursal`, matchea tanto `PANEL {SUCURSAL}` (folders nuevos con sector) como `PANEL {EMPRESA} - {SUCURSAL}` (folders sin sector, ej. Apolo).

## Migración de los datos de prueba existentes

Los 20 tareas/6 listas/2 folders creados en NEOMARKET SA con la estructura vieja (sesión anterior) se eliminan y se recrean:

```bash
python limpiar_tareas.py --empresa "NEOMARKET SA"
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-26
```

No se toca APOLO IMPORT SA en ningún paso de este cambio.

## Testing

- `tests/test_excel_parser.py`: agregar caso para `sector` (presente y ausente/vacío).
- `tests/test_renovar_tareas.py`: agregar casos para `_group_by_list` (agrupa por sector cuando hay sector, una tarea por grupo cuando no hay sector), `folder_name_for` (con y sin sector) y `list_name_for` (con y sin sector).
- No se agregan tests nuevos de integración contra ClickUp real (igual que el resto del proyecto) — la validación final es manual contra ClickUp, como en el cambio anterior.

## Fuera de alcance

- Cualquier cambio a APOLO IMPORT SA.
- Asignación de responsables en NEOMARKET SA (hoy ninguna fila tiene `CORREO RESPONSABLE`, eso queda para otro momento).
- El watcher faltante (`gtecontrolinterno@apolo.com.py`) en el Space NEOMARKET SA — pendiente de que se le dé acceso manualmente, ya documentado en `CLAUDE.md`.
