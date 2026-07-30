# Archivado de tareas no ejecutadas, histórico en el panel y cache de snapshot — Diseño

Fecha: 2026-07-30
Alcance: `clickup_api.py`, `archivar_no_ejecutadas.py` (nuevo), `.github/workflows/archivar_no_ejecutadas.yml` (nuevo), `.github/workflows/renovar_diario.yml`, `generar_snapshot_panel.py`, `panel/js/metrics.js`, `panel/js/render.js`, `panel/js/app.js`, `CLAUDE.md`.

## Contexto

Las tareas Diario/Semanal/Quincenal/Mensual que no se cierran dentro de su período quedan abiertas indefinidamente en ClickUp — `renovar_tareas.py` nunca las toca (solo agrega períodos nuevos, no revisa los viejos), así que ClickUp las sigue mostrando vencidas en rojo para siempre. Esto ensucia la vista de las Lists y puede confundir al auditor o a gerencia sobre qué sigue realmente pendiente hoy. Excepción explícita: las tareas de conciliación (ej. Tarea 2, "Conciliacion Banco") a veces se cierran legítimamente más adelante de lo previsto, y no deben archivarse solo por estar vencidas.

Además, el usuario pidió que la información de lo no ejecutado quede guardada de forma duradera para el dashboard, y de forma independiente se decidió sumar una optimización al generador del snapshot del panel (`generar_snapshot_panel.py`), que hoy repide el detalle completo de todas las instancias del año en cada corrida (cada 3 horas) — ya señalado como optimización conscientemente diferida en `CLAUDE.md` ("Decisiones de alcance tomadas conscientemente"), y motivado por el historial de incidentes de rate-limit/timeout ya documentado en el proyecto.

## Decisiones de diseño (resumen)

- **Archivar = cambiar de status, no borrar.** Se agrega un status nuevo `NO EJECUTADO` (`type: closed`) a `STATUSES`. La tarea sigue existiendo en ClickUp (auditable, exportable), solo deja de aparecer como vencida activa.
- **Alcance de frecuencias:** solo Diario, Semanal, Quincenal, Mensual. Trimestral/Cuatrimestral/Semestral/Anual (baja frecuencia) y `S/necesidad` (ya tiene su propio mecanismo de reemplazo, ver `_run_bajo_demanda`) quedan fuera.
- **Excepción por código de tarea:** lista fija en el script, `COD_EXCLUIDOS = {2}` — nunca se archiva una tarea cuyo `cod` esté en ese set, sin importar cuánto tiempo lleve vencida.
- **Corte temporal:** barrido mensual, el día 5 de cada mes, sobre cualquier instancia candidata cuyo `due_date` sea anterior al primer día del mes en curso (no solo "el mes recién cerrado" — cualquier atraso viejo que quedara sin barrer se atrapa igual, mismo espíritu idempotente que el resto del proyecto).
- **Script nuevo** (`archivar_no_ejecutadas.py`) + **cron nuevo** — sigue el patrón de un script por responsabilidad ya usado en el repo (`limpiar_tareas.py`, `exportar_tareas.py`, `reasignar_auditor.py`), no se mezcla con `renovar_tareas.py`.
- **Invariante crítico de cumplimiento:** el % de cumplimiento de un mes ya cerrado **no puede cambiar** por archivar una tarea. Hoy una vencida-sin-cerrar ya cuenta como "no cumplida" (`isCumplida` → `status_type === "closed"` es `false` mientras esté abierta). Como `NO EJECUTADO` también es `type: closed`, `isCumplida` debe aprender a excluirlo explícitamente — de lo contrario el archivado convertiría instancias "no cumplidas" en "cumplidas" por error, inflando retroactivamente el % de meses ya cerrados.
- **Histórico:** nueva clave Upstash acumulativa `panel:historico_no_ejecutadas`, escrita por `archivar_no_ejecutadas.py`. Se embebe en el mismo `panel:snapshot` que ya sirve `panel/api/snapshot.py` (sin endpoint ni auth nuevos) para alimentar una pestaña nueva del panel.
- **Optimización de snapshot:** cache incremental en Upstash (`panel:instances_cache`) keyeado por `task_id`, invalidado por `date_updated` — evita volver a pedir el detalle (`get_task_detail`, la llamada cara) de instancias que no cambiaron desde la corrida anterior.

## Cambio 1 — Nuevo status `NO EJECUTADO` (`clickup_api.py`)

```python
STATUSES = [
    {"status": "PENDIENTE",    "type": "open",   "color": "#d3d3d3"},
    {"status": "EN EJECUCIÓN", "type": "custom", "color": "#4169e1"},
    {"status": "EJECUTADO",    "type": "closed", "color": "#008000"},
    {"status": "NO EJECUTADO", "type": "closed", "color": "#b00020"},
]
```

`create_list` (línea 91-108) ya aplica `STATUSES` completo vía `update_list_statuses` a cada List nueva — las Lists creadas de acá en adelante reciben el status nuevo automáticamente. Para las Lists **ya existentes**, `archivar_no_ejecutadas.py` llama `client.update_list_statuses(list_id)` la primera vez que va a archivar algo en esa List (ver Cambio 2). Es seguro: `override_statuses: True` reemplaza el array completo, pero como el array nuevo incluye los 3 statuses actuales más el nuevo, ninguna tarea existente queda sin status válido (no hay remapeo forzado).

## Cambio 2 — Script nuevo `archivar_no_ejecutadas.py`

Recorre el Space `Control Interno` completo (todas las empresas del Excel, como `exportar_tareas.py`/`generar_snapshot_panel.py`), no una empresa a la vez — evita duplicar el setup de Excel/ClickUp y permite un solo paso de CI.

```python
FRECUENCIAS_ARCHIVABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
COD_EXCLUIDOS = {2}  # Tarea 2 (Conciliacion Banco) y cualquier otra que se agregue acá
NUEVO_STATUS = "NO EJECUTADO"
```

Uso:
```bash
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"   # acotar para pruebas
```

Lógica por sucursal (Folder → List), reusando `build_excel_lookup`/`resolve_excel_def`/`parse_task_name` de `exportar_tareas.py` igual que `generar_snapshot_panel.py`:

1. `all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)` — **una sola vez por List** (lección del incidente de rate-limit 2026-07-28, ver `CLAUDE.md`), nunca dentro de un loop por tarea.
2. Para cada subtarea (`parent is not None`): resolver `(cod, nombre, periodo)` con `parse_task_name`, y la definición de Excel con `resolve_excel_def` (para `frecuencia`).
3. Es candidata a archivar si **todo** lo siguiente es cierto:
   - `frecuencia in FRECUENCIAS_ARCHIVABLES`
   - `cod not in COD_EXCLUIDOS`
   - `task["status"]["type"] != "closed"` (sigue abierta — cubre tanto `PENDIENTE` como `EN EJECUCIÓN`)
   - `due_date` existe y es anterior al primer día del mes en curso (hora Paraguay, mismo `PARAGUAY_TZ` fijo que ya usa `exportar_tareas.py`)
4. Si hay al menos una candidata en la List y todavía no se le aplicó `update_list_statuses` en esta corrida (una sola vez por List, cachear en un `set` local), aplicarlo.
5. Por cada candidata: `client.update_task_status(task_id, NUEVO_STATUS)`, y armar un registro para el histórico:
   ```python
   {
       "empresa": empresa, "sucursal": sucursal, "sector_lista": container_name,
       "cod": cod, "nombre": nombre, "periodo": periodo,
       "due_date": task["due_date"], "archivado_en": ahora_iso,
   }
   ```
6. Al final, leer `panel:historico_no_ejecutadas` de Upstash (lista JSON, `[]` si no existe todavía), agregar los registros nuevos, y volver a escribir la lista completa (mismo patrón "leer todo + agregar + sobreescribir" que ya usa `publish_snapshot`, no hay operación atómica de append en la REST API de Upstash usada acá).
7. `--dry-run`: imprime qué se archivaría (empresa/sucursal/tarea/período) sin llamar `update_task_status` ni tocar Upstash — mismo contrato que `create_tasks.py --dry-run`.
8. Resiliencia: `try/except` por sucursal (no por tarea individual, ya que `client._request` ya reintenta transitorios) que loguea `[ERROR]` y sigue con la siguiente — mismo patrón que `renovar_tareas.py:main()` ya usa para no abortar la corrida completa por una sucursal problemática. Si alguna sucursal falló, el script termina con `sys.exit(1)` (visible en GitHub Actions) después de procesar todo lo que pudo.

**Nota:** el filtro `status.type != "closed"` hace que el proceso sea naturalmente idempotente — una vez archivada, la tarea nunca vuelve a ser candidata en corridas futuras, así que no hace falta deduplicar el histórico por `task_id`.

## Cambio 3 — Workflow nuevo `.github/workflows/archivar_no_ejecutadas.yml`

```yaml
name: Archivar tareas no ejecutadas

on:
  schedule:
    - cron: '13 9 5 * *'   # 6:13 AM Paraguay (UTC-3), dia 5 de cada mes
  workflow_dispatch:

jobs:
  archivar:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.11'
      - run: pip install -r requirements.txt
      - name: Archivar tareas vencidas no ejecutadas
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: |
          python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
```

Un solo step (a diferencia de `renovar_diario.yml`) porque el script ya recorre todas las empresas del Excel internamente con manejo de errores por sucursal — no hace falta aislar por empresa a nivel de CI. Reusa los secrets de ClickUp ya configurados más los de Upstash (ya existen para `panel_snapshot.yml`).

## Cambio 4 — `panel/js/metrics.js`: `isCumplida` distingue `NO EJECUTADO`

```javascript
export function isCumplida(instance) {
  return instance.status_type === "closed" && instance.status !== "no ejecutado";
}
```

ClickUp normaliza el nombre del status a minúsculas en las respuestas de la API (confirmado en la exploración técnica de este mismo diseño), de ahí `"no ejecutado"` en minúsculas. Este es el único punto de cambio necesario: `calcularCumplimiento`, `atrasoAgregadoPorEstado` y `estadoPeriodo` ya llaman a `isCumplida`, así que el fix se propaga a Resumen, Desglose y el detalle por sucursal sin tocar esas funciones. `estadoBajaFrecuencia` (línea 66-70) compara `status_type` directo sin pasar por `isCumplida`, pero solo se usa para Trimestral/Cuatrimestral/Semestral/Anual (`FRECUENCIAS_BAJA_MES`) — frecuencias que este archivado nunca toca — así que no necesita cambios.

## Cambio 5 — `generar_snapshot_panel.py`: exponer el status crudo

`instance_to_dict` agrega el nombre real del status (hoy solo guarda `status_type`, no alcanza para distinguir `EJECUTADO` de `NO EJECUTADO`):

```python
"status": task.get("status", {}).get("status", ""),
```

## Cambio 6 — Histórico embebido en el snapshot y pestaña nueva del panel

`generar_snapshot_panel.py`:
- `build_snapshot(instances, historico)` agrega `"historico": historico` al dict devuelto.
- `generate()` lee `panel:historico_no_ejecutadas` de Upstash (GET simple, mismo helper que ya usa `publish_snapshot` pero en la dirección de lectura) antes de publicar, y lo pasa a `build_snapshot`.
- `panel/api/snapshot.py` **no cambia** — sigue sirviendo `panel:snapshot` tal cual, que ahora trae también `historico` embebido.

Panel (`panel/js/app.js`, `panel/js/render.js`): pestaña nueva "Histórico" junto a Resumen/Desglose/Anomalías. Tabla simple con orden por columna y buscador de texto libre (mismo patrón ya establecido en el rediseño 2026-07-18): Empresa, Sucursal, Sector/Lista, Cod. Tarea, Nombre, Período, Fecha Vencimiento, Fecha Archivado.

**Aclaración importante:** esta pestaña es un registro de auditoría de *cuándo* se archivó cada tarea, pensado para sobrevivir incluso si la tarea subyacente se llegara a borrar de ClickUp más adelante (ej. un reset con `limpiar_tareas.py`). No participa del cálculo de % de cumplimiento — Resumen/Desglose siguen calculando exclusivamente sobre `instances` (que ya incluye las tareas archivadas con su `status_type: closed` + `status: no ejecutado`, correctamente no-cumplidas gracias al Cambio 4).

Efecto colateral gratuito: `exportar_tareas.py` ya expone `Status` tal cual lo devuelve ClickUp (`task_to_row`, línea 134) — el CSV gerencial va a mostrar `no ejecutado` en esa columna sin ningún cambio de código.

## Cambio 7 — Cache incremental del snapshot (`generar_snapshot_panel.py`)

Nueva clave Upstash `panel:instances_cache`: `{task_id: {"date_updated": "<ms crudo>", "instance": {...instance_to_dict...}}}`.

`fetch_instances` pasa a recibir un `cache: dict` y devolver `(instances, nuevo_cache)`:

1. Al armar `pending` (línea 134 en adelante), cada `all_list_tasks` ya trae `date_updated` sin costo extra (viene en `get_all_tasks`, no hace falta `get_task_detail`).
2. Por cada tarea candidata: si `task_id` está en `cache` y su `date_updated` coincide con el cacheado → se reusa `cache[task_id]["instance"]` directo, sin llamar `get_task_detail`. Si no está o cambió → se agrega a la lista que sí necesita `_fetch_one` (comportamiento actual, sin cambios).
3. `nuevo_cache` se arma solo con los `task_id` efectivamente vistos en esta corrida (reusados + recién fetcheados) — una tarea eliminada de ClickUp simplemente no aparece en `get_all_tasks` y desaparece del cache sin lógica extra.
4. Un fallo al fetchear un cache-miss (ya manejado hoy, retorna `None` y cuenta como `failures`) no se agrega a `nuevo_cache` — la próxima corrida lo vuelve a intentar, mismo comportamiento de warn-and-skip que existe hoy.
5. `generate()`: lee `panel:instances_cache` (default `{}` si no existe), lo pasa a `fetch_instances`, y escribe `nuevo_cache` de vuelta a Upstash después de publicar el snapshot con éxito.

**Nota de comportamiento:** `FAILURE_THRESHOLD` (línea 31, 50%) se sigue calculando sobre `total = len(pending)`, pero `pending` ahora solo contiene los cache-misses (mucho más chico en estado estable) en vez de todas las instancias del año — el umbral pasa a ser más sensible a fallos reales (una corrida donde fallan 2 de 4 fetches necesarios dispara el `RuntimeError` igual que antes fallaban 2 de 400), lo cual es coherente con la intención original del umbral.

**Fallback seguro:** si `panel:instances_cache` se pierde o corrompe (borrado manual, etc.), el próximo run simplemente trata todo como cache-miss y refetchea todo — mismo comportamiento (y mismo costo) que tiene hoy el script sin cache, sin ningún riesgo de corrección.

## Cambio 8 — Sacar el cron de respaldo de `renovar_diario.yml` (sin relación con el archivado)

Pedido aparte del usuario, incluido en el mismo trabajo: `renovar_diario.yml` hoy dispara dos veces por día — `13 6 * * *` (3:13 AM Paraguay, primario) y `13 9 * * *` (6:13 AM Paraguay, respaldo idempotente por si el primario se atrasó o no corrió). Se elimina el disparo de respaldo y queda solo el primario:

```yaml
on:
  schedule:
    - cron: '13 6 * * *'   # 3:13 AM Paraguay (UTC-3) - unico disparo diario
  workflow_dispatch:
```

El resto del workflow (los dos steps por empresa con `continue-on-error`, el step final que falla el job si alguna falló) no cambia — nada de eso depende de cuántos disparos de cron existan.

**Riesgo que esto reintroduce (antes mitigado por el respaldo):** si el disparo primario de las 3:13 AM se atrasa mucho, falla, o GitHub Actions tiene un problema puntual ese día, ya no hay una segunda oportunidad automática en el mismo día — el próximo intento sería recién el primario del día siguiente. Dado que `renovar_tareas.py` es idempotente, no se pierde ningún dato (la próxima corrida crea lo que falte), pero sí puede demorar hasta 24hs adicionales la aparición de un período nuevo si el primario falla ese día. Correr manualmente desde la UI de GitHub Actions (`workflow_dispatch`, ya disponible) o `renovar_diario.bat` sigue siendo el respaldo disponible si eso pasa.

## Testing

- `tests/test_clickup_api.py`: `STATUSES` incluye `NO EJECUTADO` (`type: closed`).
- `tests/test_archivar_no_ejecutadas.py` (nuevo): filtrado de candidatas (frecuencia no archivable se omite, `cod` en `COD_EXCLUIDOS` se omite, `due_date` dentro del mes en curso se omite, tarea ya cerrada se omite), `--dry-run` no llama `update_task_status` ni escribe en Upstash, historico se arma con los campos esperados.
- `panel/js/metrics.test.js`: `isCumplida` con `status_type: "closed"` + `status: "no ejecutado"` → `false`; con `status: "ejecutado"` → `true` (comportamiento actual sin regresión).
- `tests/test_generar_snapshot_panel.py` (o el archivo de test existente que cubra `fetch_instances`): cache-hit (mismo `date_updated` → no llama `get_task_detail`), cache-miss por `date_updated` distinto, cache-miss por tarea nueva, poda de `task_id` que ya no aparece en `get_all_tasks`.
- Sin tests de integración contra ClickUp real ni contra GitHub Actions (convención ya establecida en el resto de los specs del proyecto).

## Riesgos y fuera de alcance

- **Primera corrida con backlog acumulado:** la primera vez que corra `archivar_no_ejecutadas.py` puede encontrar meses de tareas vencidas sin cerrar (todo lo que exista hoy). Se recomienda correr primero con `--dry-run` para dimensionar el volumen antes de habilitar el cron mensual.
- **`COD_EXCLUIDOS` es global, no por empresa:** asume que el código `2` significa "conciliación, no archivar" en cualquier empresa del Excel. Si dos empresas llegaran a reusar el código `2` para tareas de naturaleza distinta (una conciliación, otra no), esto excluiría de más en la que no corresponde. Si eso llegara a pasar, hay que pasar `COD_EXCLUIDOS` a un dict por empresa — no se implementa así de entrada por YAGNI, dado que hoy solo hay un caso conocido.
- **No hay soft-delete ni reubicación de lista:** el archivado es únicamente un cambio de status dentro de la misma List — la tarea sigue viéndose si el auditor filtra por "mostrar cerradas", igual que una `EJECUTADO`.
- **`update_list_statuses` se reintenta cada mes** sobre cualquier List donde haya al menos una candidata — verificado como seguro (no remapea tareas existentes) pero agrega una llamada extra por List tocada.
- **No se implementa un webhook de ClickUp** para detección instantánea de cambios — el panel sigue siendo poll-based cada 3hs, y el archivado es mensual (día 5), con hasta ~1 mes de demora entre que una tarea vence y se archiva (aceptado explícitamente por el usuario).
- **No se modifican** `limpiar_tareas.py`, `create_tasks.py`, `reasignar_auditor.py` — ninguno interactúa con el status nuevo ni con el histórico.
- **Volumen de `panel:historico_no_ejecutadas` sin compactar:** crece indefinidamente mes a mes, sin límite ni archivado propio — aceptable al volumen de auditoría mensual esperado (decenas de registros por corrida, no miles); revisar si el JSON se vuelve pesado a largo plazo, igual criterio que ya se documentó para `panel:snapshot` en `CLAUDE.md`.

## Actualización de `CLAUDE.md`

Se documentará, al terminar la implementación: el status nuevo `NO EJECUTADO` y su semántica, el script `archivar_no_ejecutadas.py` y su cron, la clave `panel:historico_no_ejecutadas` y la pestaña "Histórico" del panel, y el mecanismo de cache incremental de `panel:instances_cache` — siguiendo el mismo estilo de las secciones existentes ("Panel de Control", "Frecuencia S/necesidad").
