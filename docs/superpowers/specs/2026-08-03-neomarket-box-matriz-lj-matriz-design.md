# NEOMARKET SA: rename de sucursal MATRIZ → BOX MATRIZ y alta de LJ MATRIZ — Diseño

Fecha: 2026-08-03
Alcance: `clickup_api.py`, `tests/test_clickup_api.py`, migración puntual contra ClickUp real (no queda como script permanente), `CLAUDE.md`.

## Contexto

El usuario actualizó `ci_clickup.xlsx`: la sucursal de NEOMARKET SA que antes se llamaba `MATRIZ` (3 tareas: cod 2, 65, 91) ahora es `BOX MATRIZ` y trae además 3 códigos nuevos (161, 92, 59). Al mismo tiempo aparece `LJ MATRIZ`, una sucursal totalmente nueva (cod 92, 59) sin ningún historial previo — sigue el mismo patrón que las demás sucursales `LJ ...` ya existentes (LJ JACARANDA, LJ GRAL AQUINO, etc.).

Se confirmó revisando `excel_parser.py`, `renovar_tareas.py`, `create_tasks.py`, `doc_builder.py`, `reasignar_auditor.py`, `exportar_tareas.py`, `generar_snapshot_panel.py` y `archivar_no_ejecutadas.py` que ninguno tiene el nombre de una sucursal hardcodeado — todo se resuelve dinámicamente desde la columna `SUCURSAL` del Excel. El único problema real es del lado de ClickUp: hoy existe una List real llamada `MATRIZ` (bajo el Folder "NEOMARKET SA") con historial de auditoría real (checklists, evidencia, comentarios) de las tareas 2, 65 y 91. El sistema no tiene ningún mecanismo para renombrar una List — si se corren los scripts tal cual con el Excel nuevo, `create_list` (get-or-create por nombre) no encuentra ninguna List llamada `BOX MATRIZ`, crea una nueva vacía, y la List `MATRIZ` vieja queda huérfana para siempre (con su historial, pero sin recibir más períodos).

Pregunta aparte del usuario, resuelta sin necesidad de cambios: si el status `NO EJECUTADO` (agregado el 2026-08-01, ver `CLAUDE.md`) faltando en las Lists viejas de NEOMARKET SA iba a afectar la corrida de `archivar_no_ejecutadas.py` del día 5. No afecta — `procesar_lista` (`archivar_no_ejecutadas.py:93`) ya llama `client.update_list_statuses(list_id)` (override completo del array `STATUSES`, que ya incluye `NO EJECUTADO`) la primera vez que encuentra al menos una tarea candidata en esa List, sea cual sea su set de statuses actual. Las Lists viejas de NEOMARKET SA lo reciben solas, sin acción manual.

## Decisiones de diseño

- **Preservar el historial de MATRIZ vía rename, no recreación.** Se renombra la List existente en ClickUp (mismo List ID) en vez de dejar que los scripts creen una `BOX MATRIZ` vacía — la alternativa partiría el historial de auditoría de las tareas 2/65/91 en dos Lists para siempre.
- **Nuevo método mínimo en `clickup_api.py`, no un script permanente de migración.** `update_list_name` es un wrapper de una línea, análogo a `update_list_statuses` ya existente — una primitiva genérica y reutilizable (por si hace falta otro rename de sucursal en el futuro), no una abstracción especial para este caso puntual. La migración en sí (resolver Space → Folder → List y llamar al método una vez) se ejecuta ad hoc contra ClickUp real, no queda como script versionado — es una operación de una sola vez, igual criterio que otras correcciones puntuales ya hechas en el proyecto (ej. "cambio responsable" en el historial de commits).
- **Completar lo que falta con los scripts existentes, sin backfill histórico.** Los códigos nuevos (161, 92, 59 en BOX MATRIZ; 92, 59 en LJ MATRIZ) nunca existieron antes — se crean con `create_tasks.py --desde 2026-08-03` (hoy) para que cada uno arranque en su período vigente, mismo criterio ya usado y documentado en `CLAUDE.md` para la carga inicial de las 13 empresas nuevas (evita cientos de períodos ya vencidos desde enero).
- **`reasignar_auditor.py` como paso final, no `create_tasks.py` a ciegas para todo.** Ya es el mecanismo estándar del proyecto para detectar asignaciones silenciosamente fallidas (guest sin acceso todavía a una List) y compartir/marcar `[ACCIÓN MANUAL]` lo que corresponda — se corre acotado a NEOMARKET SA al final, en vez de duplicar esa lógica.

## Cambio 1 — `update_list_name` en `clickup_api.py`

```python
def update_list_name(self, list_id: str, name: str) -> None:
    self._put(f"/list/{list_id}", {"name": name})
```

Se agrega junto a `update_list_statuses` (misma sección del archivo). Test nuevo en `tests/test_clickup_api.py`, mismo estilo que el test existente de `update_list_statuses` (verifica el PUT con el path y payload esperados).

## Cambio 2 — Migración contra ClickUp real (ad hoc, no versionada)

1. Resolver `space_id` (Space "Control Interno", `CLICKUP_SPACE_NAME`) → `folder_id` (Folder "NEOMARKET SA") → `list_id` (List "MATRIZ" dentro de ese folder).
2. `client.update_list_name(list_id, "BOX MATRIZ")`.
3. Verificar contra ClickUp real que la List quedó renombrada y que las tareas 2/65/91 siguen ahí con su historial intacto.

## Cambio 3 — Completar con los scripts existentes

Con `--dry-run` primero en ambos casos para confirmar el conteo antes de tocar ClickUp real:

```bash
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "BOX MATRIZ" --keep-old --desde 2026-08-03 --dry-run
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "BOX MATRIZ" --keep-old --desde 2026-08-03

python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "LJ MATRIZ" --keep-old --desde 2026-08-03 --dry-run
python create_tasks.py --empresa "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "LJ MATRIZ" --keep-old --desde 2026-08-03
```

Para `BOX MATRIZ`: `create_list` encuentra la List ya renombrada por nombre y la reutiliza (get-or-create), reaplica `update_list_statuses` (idempotente, no remapea tareas existentes) y verifica/crea los custom fields (también get-or-create, ya existentes desde que NEOMARKET SA se recreó el 2026-07-11, después del 2026-07-01). Los contenedores por sector (`ADMINISTRACION`, `CUENTAS A PAGAR`, `RRHH`) ya existen — se reutilizan para los códigos nuevos que comparten sector. Solo se crean subtareas nuevas para 161, 92 y 59; los códigos 2, 65 y 91 no generan nada nuevo (ya idempotentes, sus períodos hasta hoy ya fueron creados por el cron diario bajo el nombre viejo).

Para `LJ MATRIZ`: List completamente nueva — se crea de punta a punta (folder ya existe, no se toca), se comparte con los responsables de esos 2 códigos, se crea la contenedora `ADMINISTRACION` y las 2 subtareas.

## Cambio 4 — `reasignar_auditor.py`

```bash
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --dry-run
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```

Corrige cualquier asignación silenciosamente fallida (`assignees: []`) si el guest responsable de los códigos nuevos todavía no tenía la List compartida en el momento de crear la subtarea, y sincroniza el guest access de `LJ MATRIZ` (List nueva) compartiéndola con los responsables esperados — imprime `[ACCIÓN MANUAL]` si el plan de ClickUp no permite compartir/revocar por API (comportamiento ya documentado, sin cambios).

## Testing

- `tests/test_clickup_api.py`: nuevo test para `update_list_name` (verifica el PUT a `/list/{list_id}` con `{"name": name}`).
- Sin tests de integración contra ClickUp real (convención ya establecida en el resto de los specs del proyecto) — la migración en sí se verifica manualmente contra el workspace real con `--dry-run` antes de aplicar.

## Riesgos y fuera de alcance

- **La migración no es re-ejecutable de forma idempotente por nombre una vez hecho el rename**: si por error se corriera el rename dos veces apuntando a una List que ya se llama "BOX MATRIZ", el segundo PUT es un no-op (mismo nombre), sin riesgo.
- **Orden importa**: el rename debe hacerse *antes* de correr `create_tasks.py --sucursal "BOX MATRIZ"` — si se corriera antes con el nombre viejo todavía en Excel ya cambiado, `_get_sucursales` no encontraría ninguna fila con sucursal `"MATRIZ"` y no haría nada útil; si se corriera después del rename pero el Excel todavía dijera `MATRIZ`, crearía una List `MATRIZ` nueva vacía por error. Se verifica el estado del Excel y de ClickUp antes de cada paso.
- **No se modifican** `renovar_tareas.py`, `doc_builder.py`, `excel_parser.py`, `exportar_tareas.py`, `generar_snapshot_panel.py`, `archivar_no_ejecutadas.py` — todos ya son data-driven por el Excel y no requieren ningún cambio para este caso.
- **Panel de Control**: los snapshots históricos van a mostrar `MATRIZ` como sucursal hasta el momento del rename, y `BOX MATRIZ` de ahí en adelante bajo el mismo List ID — sin discontinuidad en ClickUp, pero sí un cambio de etiqueta visible en el panel si alguien filtra por nombre de sucursal en un rango de fechas que cruce la migración. No se considera un problema a resolver (es exactamente el comportamiento esperado de un rename real).

## Actualización de `CLAUDE.md`

Se documentará, al terminar la implementación: el rename de `MATRIZ` a `BOX MATRIZ` (con el List ID preservado) y el alta de `LJ MATRIZ`, siguiendo el estilo de la sección "Incorporación de las 13 empresas nuevas" — mencionando el método `update_list_name` nuevo en `clickup_api.py` como precedente para futuros renames de sucursal.
