# Frecuencia "S/necesidad" (tareas a demanda) — Diseño

Fecha: 2026-07-02
Alcance: `clickup_api.py`, `renovar_tareas.py`, `create_tasks.py`, `CLAUDE.md`.

## Contexto

Todas las frecuencias actuales (Diario, Semanal, Quincenal, Mensual, Trimestral, Semestral, Anual) son calendario: `generate_periods(frecuencia, año, until, desde)` calcula rangos de fecha de forma pura (sin tocar ClickUp) y `period_label(frecuencia, period_start)` produce su etiqueta. `run()` en `renovar_tareas.py` compara esos rangos contra los nombres de tareas ya existentes en ClickUp para decidir qué crear.

Se necesita soportar tareas que el auditor ejecuta "según necesidad", sin fecha fija: deben estar disponibles (una instancia abierta en ClickUp, sin fecha de vencimiento) y, apenas el auditor cierra esa instancia, debe aparecer una nueva automáticamente — sin que nadie dispare nada a mano.

Esto es fundamentalmente distinto de las frecuencias calendario: no hay ningún cálculo de fecha que determine cuándo toca crear la siguiente instancia — depende del **estado real de la tarea anterior en ClickUp** (¿está cerrada?). Meter esto dentro de `generate_periods`/`period_label` las convertiría en funciones con estado (necesitarían recibir la lista de tareas de ClickUp), rompiendo su contrato actual de funciones puras fecha→fecha y sus tests existentes. Por eso esta frecuencia se resuelve con una rama separada en `run()`, que ya trae `all_tasks` (todas las tareas de la lista, abiertas y cerradas) antes de decidir qué crear.

El sistema no tiene webhooks de ClickUp — la única automatización periódica es el cron diario de GitHub Actions que corre `renovar_tareas.py` a las 6am (`CLAUDE.md`, sección GitHub Actions). La detección de "la anterior se cerró, hay que crear la siguiente" se resuelve en esa misma corrida diaria — hasta ~24hs de demora entre que el auditor cierra la tarea y aparece la próxima, aceptado explícitamente por el usuario.

## Decisión de diseño

**Valor literal en el Excel:** `S/necesidad` en la columna `FRECUENCIA` (comparación exacta con `==`, igual que el resto de las frecuencias).

**Ciclo de vida:** una única instancia abierta por vez. `run()` busca, entre `all_tasks`, las que pertenecen a esta definición de tarea (nombre con prefijo `"Tarea {cod}: {nombre} - "`) y mira su `status.type`:
- Si alguna tiene `status.type != "closed"` (o sea, está en `PENDIENTE` u `EN EJECUCIÓN`) → ya hay una disponible, no se crea nada.
- Si todas están `closed` (`EJECUTADO`) — o no existe ninguna todavía, primera corrida — se crea una instancia nueva.

**Nomenclatura:** `Tarea {cod}: {nombre} - {fecha de creación}` (formato `YYYY-MM-DD`, igual que Diario), pero calculada directamente en `run()`/`_run_bajo_demanda`, **no** a través de `period_label` (esta frecuencia no pasa por `period_label` ni por `generate_periods`).

**Fechas:** `start_date` = fecha de creación (hoy), **sin** `due_date`. Requiere que `ClickUpClient.create_task` acepte `due_ms=None`.

**Idempotencia same-day:** si por alguna razón el script corre más de una vez el mismo día después de que la instancia anterior ya se cerró, no debe crear dos tareas con el mismo nombre (mismo día). Antes de crear, se verifica que `f"{base_name} - {hoy}"` no esté ya en `existing_names` (el mismo set de nombres que usa el resto de `run()` para deduplicar).

**Confirmado con el usuario, explícitamente fuera de alcance:**
- Detección inmediata (webhook) — se acepta la demora de hasta 24hs del cron diario.
- Migración de filas existentes del Excel — hoy no existe ninguna fila con esta frecuencia; se activa recién cuando se agregue una.

## Cambio 1 — `clickup_api.py`: `create_task` acepta `due_ms=None`

Reemplazar (líneas 133-148):

```python
    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int, private: bool,
                    custom_fields: list, description: str = "") -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "due_date": due_ms,
            "due_date_time": True,
            "private": private,
            "custom_fields": custom_fields,
            "status": "PENDIENTE",
        }
        return self._post(f"/list/{list_id}/task", payload)["id"]
```

por:

```python
    def create_task(self, list_id: str, name: str, assignee_ids: list,
                    start_ms: int, due_ms: int = None, private: bool = True,
                    custom_fields: list = None, description: str = "") -> str:
        payload = {
            "name": name,
            "description": description,
            "assignees": assignee_ids,
            "start_date": start_ms,
            "start_date_time": True,
            "private": private,
            "custom_fields": custom_fields or [],
            "status": "PENDIENTE",
        }
        if due_ms is not None:
            payload["due_date"] = due_ms
            payload["due_date_time"] = True
        return self._post(f"/list/{list_id}/task", payload)["id"]
```

Todos los llamadores existentes (`renovar_tareas.py`) siguen pasando `due_ms` explícito, sin cambio de comportamiento para ellos.

## Cambio 2 — `renovar_tareas.py`: helper `_crear_tarea` + rama `_run_bajo_demanda`

**Constante nueva** (junto a `MONTHS_ES`/`TRIMESTRE_ORDINAL`):

```python
FRECUENCIA_BAJO_DEMANDA = "S/necesidad"
```

**Extraer el bloque de creación** (hoy inline dentro del loop de `run()`, líneas 295-321) a un helper reutilizable:

```python
def _crear_tarea(t: dict, empresa: str, task_name: str, start_ms: int, due_ms,
                  client: ClickUpClient, list_id: str, assignee_ids: list,
                  cf_values: list, description: str, watcher_ids: list) -> bool:
    """Crea una tarea de ClickUp + checklist CRITERIOS + watchers. True si tuvo éxito."""
    try:
        task_id = client.create_task(
            list_id=list_id,
            name=task_name,
            assignee_ids=assignee_ids,
            start_ms=start_ms,
            due_ms=due_ms,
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
        print(f"  [OK] {task_name}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task_name}: {e}")
        return False
```

**El loop de periodos existente** dentro de `run()` pasa a usar este helper, sin cambiar su comportamiento observable (mismos prints, mismo orden):

```python
    created = errors = 0
    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        ok = _crear_tarea(
            t, empresa, task_name,
            start_ms=int(period_start.timestamp() * 1000),
            due_ms=int(period_end.timestamp() * 1000),
            client=client, list_id=list_id, assignee_ids=assignee_ids,
            cf_values=cf_values, description=description, watcher_ids=watcher_ids,
        )
        if ok:
            created += 1
            existing_names.add(task_name)
        else:
            errors += 1

    print(f"  Resumen: {created} creadas | {errors} errores.")
```

**Rama nueva** para la detección de instancia abierta/cerrada:

```python
def _run_bajo_demanda(t: dict, empresa: str, base_name: str, all_tasks: list,
                       existing_names: set, now: datetime,
                       client: ClickUpClient, list_id: str, field_ids: dict,
                       members: dict, watcher_ids: list) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [S/necesidad]")

    prefix = f"{base_name} - "
    mis_instancias = [task for task in all_tasks if task["name"].startswith(prefix)]
    if any(task["status"]["type"] != "closed" for task in mis_instancias):
        print("  [--] Ya hay una instancia abierta, no se crea otra.")
        return

    hoy = now.strftime("%Y-%m-%d")
    task_name = f"{base_name} - {hoy}"
    if task_name in existing_names:
        print(f"  [--] Ya se creó una instancia hoy ({task_name}).")
        return

    assignee_ids = [members[e] for e in t["correos"] if e in members]
    missing      = [e for e in t["correos"] if e not in members]
    if missing:
        print(f"  [WARN] Correos no encontrados: {missing}")

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    start_ms    = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)

    ok = _crear_tarea(t, empresa, task_name, start_ms, None,
                       client, list_id, assignee_ids, cf_values, description, watcher_ids)
    print(f"  Resumen: {1 if ok else 0} creada | {0 if ok else 1} error.")
```

**Wiring en `run()`** — inmediatamente después de calcular `base_name` (línea actual 270), antes de llamar a `generate_periods`:

```python
    base_name = f"Tarea {t['cod']}: {t['nombre']}"

    if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA:
        _run_bajo_demanda(t, empresa, base_name, all_tasks, existing_names, now,
                           client, list_id, field_ids, members, watcher_ids)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)
```

Nada más de `run()` cambia — el resto del flujo (cálculo de `to_create`, `assignee_ids`, `cf_values`, `description`, el loop) queda igual, solo usando `_crear_tarea` en vez del `try/except` inline.

## Cambio 3 — `create_tasks.py`: `dry_run()` no llama a ClickUp, no puede predecir esta frecuencia

`dry_run()` es explícitamente "sin tocar ClickUp" — no puede saber si ya existe una instancia abierta. Se agrega un caso especial que evita llamar a `generate_periods` (que devolvería `0 periodos` de forma engañosa) y en su lugar explica el comportamiento:

Dentro del loop `for t in group:` (línea actual 76), antes de `periods = generate_periods(...)`:

```python
            for t in group:
                base_name = f"Tarea {t['cod']}: {t['nombre']}"
                if t["frecuencia"] == "S/necesidad":
                    print(f"    {base_name}")
                    print(f"    Frecuencia : S/necesidad — no genera periodos fijos.")
                    print(f"    (se crea una instancia la primera vez; una nueva cada vez que la anterior se cierra)")
                    print(f"    Criterios  : {len(t['criterios'])} ({', '.join(t['criterios'][:3])}{'...' if len(t['criterios']) > 3 else ''})")
                    print(f"    Responsables: {', '.join(t['correos'])}")
                    print()
                    continue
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

## Cambio 4 — `CLAUDE.md`

Agregar una sección nueva después de "Estructura por sector (NEOMARKET SA)":

```markdown
## Frecuencia "S/necesidad" (tareas a demanda)

Para tareas que el auditor ejecuta según necesidad (sin periodo fijo), la fila del Excel lleva `FRECUENCIA` = `S/necesidad`. A diferencia de las demás frecuencias, no pasa por `period_label`/`generate_periods` (esas son funciones de calendario puras; esta depende del estado real de la tarea en ClickUp) — la resuelve una rama separada en `run()` (`renovar_tareas.py`):

- Se mantiene **una sola instancia abierta a la vez**, sin `due_date` (solo `start_date` = fecha de creación).
- Nombre: `Tarea {cod}: {nombre} - {fecha de creación}` (formato `YYYY-MM-DD`).
- Cuando el auditor cierra la instancia (`EJECUTADO`), la siguiente corrida diaria de `renovar_tareas.py` (cron 6am, ver sección GitHub Actions) detecta que no queda ninguna abierta y crea la próxima — demora de hasta ~24hs, no es instantáneo (el sistema no tiene webhooks de ClickUp).
- `create_tasks.py --dry-run` no puede predecir esta frecuencia (no toca ClickUp) — solo indica que es a demanda, sin contar periodos.
```

Y en la tabla de columnas del Excel, actualizar la fila `FRECUENCIA`:

```
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Semestral / Anual / S/necesidad |
```

## Testing

`_crear_tarea` y `_run_bajo_demanda` reciben `client` como parámetro — se testean pasando un `unittest.mock.MagicMock()` en vez de mockear HTTP:

- `test_crear_tarea_success_calls_checklist_and_watchers`: `t` con 2 criterios, `watcher_ids=[111, 222]`, `client.create_task.return_value = "task_123"`, `client.create_checklist.return_value = "checklist_1"` → verifica `client.create_checklist.assert_called_once_with("task_123", "CRITERIOS")`, `client.add_checklist_item.call_count == 2`, `client.add_watcher.call_count == 2`, retorna `True`.
- `test_crear_tarea_sin_criterios_omite_checklist`: `t["criterios"] = []` → `client.create_checklist.assert_not_called()`.
- `test_crear_tarea_devuelve_false_si_falla`: `client.create_task.side_effect = Exception("boom")` → retorna `False`, no propaga la excepción.
- `test_run_bajo_demanda_crea_primera_instancia_si_no_hay_ninguna`: `all_tasks=[]`, `existing_names=set()` → `client.create_task` se llama una vez con `name="Tarea 82: Revision especial - {hoy}"` y `due_ms=None` (usando `freezegun`-free approach: pasar `now` fijo como parámetro, ya que la función lo recibe inyectado, no lo calcula con `datetime.now()` internamente).
- `test_run_bajo_demanda_no_crea_si_hay_instancia_abierta`: `all_tasks=[{"name": "Tarea 82: Revision especial - 2026-06-01", "status": {"type": "open"}}]` → `client.create_task.assert_not_called()`.
- `test_run_bajo_demanda_crea_siguiente_si_todas_cerradas`: `all_tasks=[{"name": "Tarea 82: Revision especial - 2026-06-01", "status": {"type": "closed"}}]` → se crea una nueva con el nombre de hoy.
- `test_run_bajo_demanda_no_duplica_mismo_dia`: `existing_names` ya contiene `f"Tarea 82: Revision especial - {hoy}"` → `client.create_task.assert_not_called()`.
- `clickup_api.py`: `test_create_task_omite_due_date_si_es_none`: verifica que el `json` pasado a `_post` (patcheando `requests.Session.request`) no contiene las claves `due_date`/`due_date_time` cuando se llama con `due_ms=None`.

Fixture de `t` reutilizada en los tests de `_crear_tarea`/`_run_bajo_demanda`:

```python
{
    "cod": 82, "nombre": "Revision especial", "empresa": "APOLO IMPORT SA",
    "tipo": "CAMPO", "area": "Finanzas", "frecuencia": "S/necesidad",
    "correos": ["auditor@apolo.com.py"], "criterios": ["Sobrante", "Faltante"],
    "metodologia": "", "premisas": "", "evidencia_instruc": "",
}
```

Sin tests de integración contra ClickUp real (convención del proyecto).

## Fuera de alcance

- Detección inmediata (webhook de ClickUp) al cerrar la tarea — se acepta la demora del cron diario existente.
- Cambios en `excel_parser.py` — `frecuencia` ya se lee como string libre sin validación.
- Cambios en `doc_builder.py`/`exportar_tareas.py` — consumen `frecuencia`/nombre de tarea de forma genérica; el período exportado para una tarea S/necesidad será simplemente la fecha de creación (mismo formato que Diario), sin necesidad de cambios en el parseo existente.
- Migrar o agregar filas al Excel real (`ci_clickup.xlsx`) — queda a criterio del usuario.
- Un límite de reintentos o alerta si `create_checklist`/`add_watcher` fallan después de crear la tarea — mismo manejo de errores que ya tienen las demás frecuencias (`_crear_tarea` atrapa cualquier excepción del bloque completo y la reporta como `[ERROR]`).
