# Purga de instancias antiguas (NO EJECUTADO) con archivo completo — Diseño

Fecha: 2026-08-05
Alcance: `purgar_instancias_antiguas.py` (nuevo), `.github/workflows/purgar_instancias_antiguas.yml` (nuevo), `generar_snapshot_panel.py`, `CLAUDE.md`. No requiere cambios en `clickup_api.py` (reusa `get_task_detail`/`delete_task`/`get_all_tasks` ya existentes) ni en `panel/js/*` (el merge produce instancias con la misma forma que hoy, `metrics.js`/`render.js` no necesitan saber de dónde vino cada una).

## Contexto

Las tareas `NO EJECUTADO` (archivadas por `archivar_no_ejecutadas.py`, ver `docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`) y las `EJECUTADO` (el flujo normal de cierre) se acumulan en ClickUp sin límite — cada período nuevo es una tarea nueva que nunca se borra. Esto genera dos problemas a la vez:

1. **Desorden visual en ClickUp:** intentamos resolverlo con un filtro de status en la Vista CI, pero ClickUp tiene una limitación real con subtareas anidadas (el filtro solo evalúa la tarea contenedora, que nunca cambia de status, así que las subtareas de abajo quedan visibles sin importar su propio status). No hay forma de resolver esto solo con configuración de ClickUp.
2. **Carga creciente sobre los scripts:** ya documentado en `CLAUDE.md` como riesgo aceptado a propósito ("Decisiones de alcance tomadas conscientemente") — `fetch_instances` vuelve a pedir el detalle de todas las instancias del año en cada corrida, y el volumen dentro de un año solo crece.

En vez de seguir peleando con las limitaciones de ClickUp, se decide **borrar del todo** las tareas vencidas hace tiempo, guardando antes el detalle completo en Upstash. El panel debe seguir mostrando exactamente los mismos datos que hoy — la diferencia queda del lado de ClickUp, no del lado del dashboard.

**Decisión (2026-08-05, durante la implementación): alcance acotado a `NO EJECUTADO` únicamente.** El diseño original incluía también `EJECUTADO`, pero `instance_to_dict` (la función que arma el registro a persistir) no captura adjuntos/imágenes de la tarea — solo checklist, comentario, resultado, responsable y fechas. Las tareas `EJECUTADO` suelen tener fotos/evidencia adjunta cargadas por el auditor; borrarlas de ClickUp las perdería para siempre, algo que `NO EJECUTADO` no arriesga porque, al no haberse ejecutado nunca, normalmente no tiene adjuntos cargados. `EJECUTADO` queda fuera de esta purga — sigue acumulándose en ClickUp sin límite, mismo riesgo ya documentado y aceptado en el punto 2 de arriba, ahora sin mitigación para ese status. Si en el futuro se quiere purgar `EJECUTADO` también, `instance_to_dict` tendría que capturar y persistir los adjuntos primero (fuera de alcance de este cambio).

## Decisiones de diseño (resumen)

- **Dos etapas de vida independientes.** `archivar_no_ejecutadas.py` no cambia (etapa 1: tarea vencida sin cerrar → `NO EJECUTADO`, sigue viva en ClickUp). Este diseño agrega la etapa 2, un script nuevo que borra de ClickUp cualquier tarea `NO EJECUTADO` una vez pasado el umbral de antigüedad. `EJECUTADO` queda fuera de esta purga — ver la decisión de alcance en "Contexto" arriba (riesgo de pérdida de adjuntos/imágenes).
- **Alcance de frecuencias:** las mismas 4 que ya archiva la etapa 1 — Diario, Semanal, Quincenal, Mensual.
- **Exclusión por código:** `COD_EXCLUIDOS = {2, 10, 29, 159, 69}` — las cinco pueden cerrarse legítimamente mucho después de vencidas (mismo motivo que ya documenta la Tarea 2 en la etapa 1), así que nunca se purgan sin importar la antigüedad.
- **Umbral de antigüedad:** `due_date` de la instancia con más de ~2 meses (60 días corridos, ventana móvil — no atada a límites de mes calendario). Se usa `timedelta(days=60)` en vez de una librería de fechas relativas (`dateutil`) para no agregar una dependencia nueva solo para esto; 60 días es una aproximación aceptable para un umbral de mantenimiento, no necesita ser exacto al día calendario.
- **Persistir antes de borrar, por sucursal.** A diferencia de `archivar_no_ejecutadas.py` (que persiste el histórico una sola vez al final de toda la corrida, aceptable porque cambiar de status no es destructivo), acá `delete_task` es irreversible — el registro completo tiene que estar confirmado en Upstash antes de borrar la tarea de ClickUp. Se agrupa por sucursal (no tarea por tarea, para no generar cientos de escrituras a Upstash; no al final de toda la corrida, para no arriesgar borrados ya hechos si la escritura final fallara).
- **Deduplicación por clave natural** `(empresa, sucursal, cod, periodo)` — si una corrida anterior ya persistió el registro pero falló al borrar la tarea de ClickUp (ej. un 500 que agotó los reintentos), la siguiente corrida no vuelve a duplicar el registro archivado, solo reintenta el borrado.
- **Nunca se tocan las tareas contenedoras** — no cambian de status, no tienen período, son el ancla organizativa de sus subtareas.
- **Almacenamiento en una clave nueva y separada:** `panel:instancias_archivadas`, con la misma forma que ya produce `instance_to_dict()` — distinta de `panel:historico_no_ejecutadas` (que sigue existiendo sin cambios, es un log liviano de *cuándo* se archivó cada `NO EJECUTADO`, alimenta solo la pestaña Histórico). La nueva clave alimenta todas las pestañas del panel, no solo Histórico.
- **El panel mezcla vivas + archivadas de forma transparente** — `metrics.js`/`render.js` no cambian, porque cada registro archivado tiene la misma forma que uno vivo.

## Cambio 1 — Script nuevo `purgar_instancias_antiguas.py`

```python
FRECUENCIAS_PURGABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
COD_EXCLUIDOS = {2, 10, 29, 159, 69}
ESTADOS_PURGABLES = {"no ejecutado"}  # ClickUp normaliza el nombre a minusculas. Solo NO EJECUTADO
                                       # -- EJECUTADO se excluye a proposito: instance_to_dict no
                                       # captura adjuntos/imagenes, y las tareas EJECUTADO suelen
                                       # tenerlos cargados por el auditor (NO EJECUTADO no, porque
                                       # nunca se ejecuto). Ver decision de alcance en "Contexto".
UMBRAL_DIAS = 60
```

Uso:
```bash
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
```

Recorre el Space completo (todas las empresas del Excel), igual que `archivar_no_ejecutadas.py`/`generar_snapshot_panel.py`:

1. `all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)` — una sola vez por List.
2. Para cada subtarea (`parent is not None`): resolver `(cod, nombre, periodo)` con `parse_task_name`, la definición de Excel con `resolve_excel_def` (para `frecuencia`), y el status crudo (`task["status"]["status"]`, normalizado a minúsculas).
3. Es candidata a purgar si **todo** lo siguiente es cierto:
   - `status.lower() in ESTADOS_PURGABLES`
   - `frecuencia in FRECUENCIAS_PURGABLES`
   - `cod not in COD_EXCLUIDOS`
   - `due_date` existe y es anterior a `cutoff = datetime.now(PARAGUAY_TZ) - timedelta(days=UMBRAL_DIAS)`
4. Si no hay candidatas en la List, se sigue con la próxima sin tocar Upstash.
5. Si hay candidatas:
   a. Cargar el archivo actual de Upstash (`panel:instancias_archivadas`) una sola vez al principio de la corrida completa (no por sucursal) y mantenerlo en memoria como un dict indexado por `(empresa, sucursal, cod, periodo)`, para poder chequear duplicados sin relecturas repetidas.
   b. Por cada candidata no ya presente en el archivo: `client.get_task_detail(task_id)` + `instance_to_dict(...)` (reusa la función de `generar_snapshot_panel.py`) + `{"archivado_en": ahora_iso}`.
   c. Escribir a Upstash el archivo completo (existente + los nuevos registros de esta sucursal) — **antes** de borrar nada de ClickUp.
   d. Si la escritura anterior tuvo éxito: `client.delete_task(task_id)` por cada candidata recién persistida (incluidas las que ya estaban en el archivo por una corrida anterior fallida — su registro ya está a salvo, solo falta el borrado).
   e. Si la escritura a Upstash falla: no se borra ninguna tarea de esa sucursal, se loguea `[ERROR]` y se sigue con la siguiente sucursal (mismo patrón try/except por sucursal que el resto de los scripts).
6. `--dry-run`: imprime qué se purgaría (empresa/sucursal/tarea/período) sin llamar a Upstash ni a `delete_task`.
7. Igual que los demás scripts: `try/except` por sucursal, `sys.exit(1)` si alguna falló después de procesar todo lo que pudo.

**Nota sobre el orden persistir-antes-que-borrar:** es la diferencia clave de riesgo respecto a `archivar_no_ejecutadas.py`. Ahí, si la escritura final a Upstash fallara, el peor caso es perder el registro liviano del histórico (recuperable a mano desde el log, y la tarea sigue en ClickUp). Acá, si se borrara antes de confirmar la escritura, un fallo de Upstash significaría *perder la tarea para siempre sin ningún registro en ningún lado* — de ahí que el orden esté invertido a propósito.

## Cambio 2 — Workflow nuevo `.github/workflows/purgar_instancias_antiguas.yml`

```yaml
name: Purgar instancias antiguas

on:
  schedule:
    - cron: '43 9 5 * *'   # 6:43 AM Paraguay (UTC-3), dia 5 de cada mes (30 min despues del archivado de NO EJECUTADO)
  workflow_dispatch:

jobs:
  purgar:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-python@v5
        with:
          python-version: '3.11'
      - run: pip install -r requirements.txt
      - name: Purgar instancias antiguas
        env:
          CLICKUP_API_KEY: ${{ secrets.CLICKUP_API_KEY }}
          CLICKUP_TEAM_ID: ${{ secrets.CLICKUP_TEAM_ID }}
          UPSTASH_REDIS_REST_URL: ${{ secrets.UPSTASH_REDIS_REST_URL }}
          UPSTASH_REDIS_REST_TOKEN: ${{ secrets.UPSTASH_REDIS_REST_TOKEN }}
        run: |
          python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
```

Workflow separado de `archivar_no_ejecutadas.yml` (no un step agregado ahí) — cada uno enfocado en una sola tarea de mantenimiento; si uno falla no bloquea al otro. Se programa 30 minutos después del archivado del mismo día por prolijidad (así una tarea recién marcada `NO EJECUTADO` ese mismo día ya se ve reflejada si por algún motivo quedara vieja de entrada), aunque en la práctica el umbral de 60 días hace que este orden relativo no sea crítico. Reusa los secrets ya existentes, ninguno nuevo.

## Cambio 3 — `generar_snapshot_panel.py`: mezclar vivas + archivadas

```python
def cargar_instancias_archivadas(año, upstash_url, upstash_token) -> list:
    raw = _upstash_get("panel:instancias_archivadas", upstash_url, upstash_token)
    archivadas = json.loads(raw) if raw else []
    return [a for a in archivadas if _año_de_instancia(a) == año]


def merge_instancias(vivas: list, archivadas: list) -> list:
    vistas = {(i["empresa"], i["sucursal"], i["cod"], i["periodo"]) for i in vivas}
    return vivas + [a for a in archivadas if (a["empresa"], a["sucursal"], a["cod"], a["periodo"]) not in vistas]
```

`_año_de_instancia` extrae el año del campo `start_date` (ISO) ya guardado en cada registro — no hay objeto crudo de ClickUp disponible para archivadas, así que no se puede reusar `_is_current_year` tal cual (esa función lee `start_date` epoch-ms de la respuesta cruda de la API).

`generate()` pasa a:
```python
instances_vivas = fetch_instances(client, excel_lookup, año, empresas, space_id, cache=cache)
instances_archivadas = cargar_instancias_archivadas(año, upstash_url, upstash_token)
instances = merge_instancias(instances_vivas, instances_archivadas)
```

Las vivas ganan en caso de conflicto por la misma clave natural — no debería pasar en la práctica (una vez borrada de ClickUp, una tarea no puede reaparecer en `fetch_instances`), pero es una guarda barata contra cualquier inconsistencia de timing entre corridas.

`build_snapshot`/`publish_snapshot`/el resto del pipeline no cambian — reciben la lista ya mezclada como si fuera la única fuente, igual que hoy.

## Testing

- `tests/test_purgar_instancias_antiguas.py` (nuevo):
  - Filtrado de candidatas: status no purgable (`pendiente`/`en ejecución`) se omite; frecuencia no purgable se omite; `cod` en `COD_EXCLUIDOS` se omite; `due_date` dentro del umbral de 60 días se omite; candidata válida se detecta.
  - Orden persistir-antes-que-borrar: si la escritura a Upstash falla (mock de excepción), `delete_task` no se llama ninguna vez para esa sucursal.
  - Deduplicación: una tarea ya presente en el archivo (misma clave natural) no se vuelve a agregar al payload de Upstash, pero sí se reintenta su `delete_task`.
  - `--dry-run`: no llama ni a Upstash ni a `delete_task`.
  - Aislamiento por sucursal: una sucursal que falla no bloquea el procesamiento de las demás.
- `tests/test_generar_snapshot_panel.py`: `merge_instancias` prefiere la instancia viva ante conflicto de clave; `cargar_instancias_archivadas` filtra por año.
- Suite completa (`python -m pytest tests/ -v`) sin regresiones al cerrar la implementación.

## Riesgos y fuera de alcance

- **Primera corrida con backlog acumulado:** el umbral de 60 días probablemente encuentra de entrada meses de tareas `NO EJECUTADO` ya vencidas hace tiempo, sobre todo en empresas con historial largo. Correr primero con `--dry-run` para dimensionar el volumen antes de habilitar el cron mensual, mismo criterio que se usó para `archivar_no_ejecutadas.py`.
- **`EJECUTADO` sigue acumulándose sin límite en ClickUp** — el riesgo de volumen/desorden que motivó este diseño (ver "Contexto") queda sin mitigar para ese status. Aceptado a propósito por el riesgo de pérdida de adjuntos/imágenes; revisar si en el futuro se justifica capturar adjuntos en `instance_to_dict` para poder incluirlo.
- **`COD_EXCLUIDOS` es global, no por empresa** — mismo riesgo aceptado ya documentado para la etapa 1: si dos empresas reusaran alguno de estos códigos para tareas de naturaleza distinta, se excluiría de más en la que no corresponde. No se implementa por empresa por YAGNI.
- **`panel:instancias_archivadas` crece indefinidamente, sin compactar** — mismo criterio ya aceptado para `panel:historico_no_ejecutadas` y `panel:snapshot`: aceptable al volumen esperado, revisar si se vuelve pesado a largo plazo.
- **Umbral aproximado (60 días, no 2 meses calendario exactos)** — aceptado a propósito para no agregar una dependencia nueva (`dateutil`) solo para este cálculo.
- **No hay purga retroactiva de lo ya guardado en `panel:historico_no_ejecutadas`** — la etapa 1 sigue funcionando exactamente igual, sin relación con este cambio.
- **No se modifican** `limpiar_tareas.py`, `create_tasks.py`, `renovar_tareas.py`, `reasignar_auditor.py`, `exportar_tareas.py` — ninguno necesita saber que una tarea vieja fue borrada de ClickUp y vive ahora solo en Upstash.
- **Sin webhook de ClickUp ni purga instantánea** — el ciclo sigue siendo mensual (día 5), igual que la etapa 1.

## Actualización de `CLAUDE.md`

Se documentará, al terminar la implementación: el nuevo script `purgar_instancias_antiguas.py` y su cron, la clave `panel:instancias_archivadas` y su relación con `panel:historico_no_ejecutadas` (distintos propósitos, no se reemplazan entre sí), y el mecanismo de merge vivas+archivadas en `generar_snapshot_panel.py` — siguiendo el mismo estilo de las secciones existentes ("Archivado de tareas no ejecutadas", "Cache incremental del snapshot del panel").
