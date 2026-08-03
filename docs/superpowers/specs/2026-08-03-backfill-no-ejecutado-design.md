# Backfill de status NO EJECUTADO en todas las Lists existentes — Diseño

Fecha: 2026-08-03
Alcance: script ad hoc (no versionado), sin cambios en `clickup_api.py` ni en ningún otro archivo del repo.

## Contexto

`create_list` (`clickup_api.py:100-126`) solo llama a `update_list_statuses` (que aplica el array `STATUSES` completo, override) cuando la List es nueva o le falta el status `pendiente` — una optimización agregada hoy (commit `30da34b`) para no reaplicar el override en cada corrida sobre Lists ya inicializadas. Efecto secundario no buscado: cualquier List que ya tuviera `pendiente` antes de que se agregara `NO EJECUTADO` a `STATUSES` (2026-08-01) nunca lo recibe vía `create_tasks.py` ni vía el cron diario (`renovar_tareas.py:500` llama al mismo `create_list`) — confirmado hoy contra ClickUp real comparando `BOX MATRIZ` (List vieja, sin `NO EJECUTADO`) contra `LJ MATRIZ` (List nueva, con `NO EJECUTADO`).

`archivar_no_ejecutadas.py` ya corrige esto lista por lista, pero solo como efecto colateral de encontrar una tarea candidata a archivar en esa List (`procesar_lista`, línea 93) — no es un backfill deliberado, y una List sin ninguna tarea candidata simplemente nunca lo recibe. El usuario pidió una corrección explícita ahora, para todas las empresas, en vez de esperar a que se dé por casualidad el día 5 de cada mes.

## Decisión de diseño

Script ad hoc (no se versiona, mismo criterio que el script de rename de `MATRIZ`→`BOX MATRIZ` de hoy) porque es una operación de una sola vez sobre el estado actual de ClickUp — no se modifica `create_list` ni ningún otro archivo del repo (cambiar esa lógica reabriría el problema de rate-limit ya documentado extensamente en el proyecto si cada corrida del cron reaplicara statuses a las ~100+ Lists existentes).

## Lógica

1. Resolver `space_id` = `client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)`.
2. Para cada `folder` en `client.get_folders(space_id)` (una por empresa):
3. Para cada `lst` en `client.get_lists(folder["id"])` (una por sucursal):
   - `statuses = {s["status"] for s in client._get(f"/list/{lst['id']}").get("statuses", [])}`
   - Si `"no ejecutado" not in statuses`: es candidata. En modo real, `client.update_list_statuses(lst["id"])`.
4. `--dry-run` imprime qué List se tocaría (empresa/sucursal) sin llamar `update_list_statuses`; sin el flag, aplica de verdad.
5. Resiliente por List: `try/except` alrededor de cada List — si una falla (network, permisos, etc.), se loguea y se sigue con las demás, no aborta la corrida completa (mismo patrón que `archivar_no_ejecutadas.py`/`renovar_tareas.py:main()`).
6. Al final, resumen: cuántas Lists se escanearon, cuántas eran candidatas, cuántas se corrigieron (o se corregirían, en dry-run), y cualquier error.

## Riesgos y fuera de alcance

- No se toca `create_list` ni la lógica de skip-reapply — es intencional, ver "Decisión de diseño".
- `update_list_statuses` ya está confirmado como seguro de reaplicar sobre una List con tareas existentes (override_statuses no remapea tareas, ver `CLAUDE.md` y el spec del 2026-07-30) — no hay riesgo de romper el estado de tareas ya creadas.
- Volumen esperado: ~15 empresas, NEOMARKET SA sola tiene 27+ sucursales — en el orden de 100-150 Lists totales. Cada List necesita 1 GET + a lo sumo 1 PUT — bien dentro de los márgenes de rate-limit ya manejados por el retry-con-backoff existente en `clickup_api.py`.
- No se agrega ningún test — es un script ad hoc de una sola corrida, no código versionado.
