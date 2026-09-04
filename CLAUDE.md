# CI ClickUp — Control Interno en ClickUp

Sistema Python que lee un Excel y crea tareas de auditoría en ClickUp con campos personalizados, checklists de criterios, descripción con metodología y asignación de responsables.

## Arquitectura

```
excel_parser.py                        → lee ci_clickup.xlsx, retorna list[dict] (incluye campo sucursal)
doc_builder.py                         → construye markdown de descripción por empresa
clickup_api.py                         → cliente REST ClickUp API v2
create_tasks.py                        → setup inicial: crea folder, listas por tarea, campos y tareas
renovar_tareas.py                      → renovación diaria: crea períodos nuevos
limpiar_tareas.py                      → elimina todas las listas (y tareas en cascada) de los folders de una empresa
exportar_tareas.py                     → exporta a CSV todas las tareas de todas las empresas (reporte gerencial)
reasignar_auditor.py                   → sincroniza el auditor responsable de tareas abiertas contra ci_clickup.xlsx
generar_snapshot_panel.py              → genera el snapshot de datos del Panel de Control y lo publica en Upstash
archivar_no_ejecutadas.py              → archivado mensual de tareas vencidas Diario/Semanal/Quincenal/Mensual al status NO EJECUTADO
purgar_instancias_antiguas.py          → purga mensual de tareas NO EJECUTADO con 60+ días, persistiendo su detalle en Upstash antes de borrarlas
qstash_disparos.py                     → registra en Upstash QStash los disparos programados de los 4 workflows (el `schedule` de Actions no se entrega — ver "Disparo desde QStash")
panel/                                  → dashboard web (Panel de Control): frontend estático + funciones serverless de Vercel
.github/workflows/renovar_diario.yml  → corre renovar_tareas.py a las 00:41 Paraguay (disparado por QStash)
.github/workflows/panel_snapshot.yml  → corre generar_snapshot_panel.py 6 veces al día, 02:30-18:30 Paraguay (disparado por QStash)
.github/workflows/vigilante.yml       → único que sigue en cron de Actions: 4 veces al día revisa si renovar y el snapshot llegaron, y los redispara si no (respaldo de QStash)
.github/workflows/archivar_no_ejecutadas.yml → corre archivar_no_ejecutadas.py el día 5 de cada mes (disparado por QStash)
.github/workflows/purgar_instancias_antiguas.yml → corre purgar_instancias_antiguas.py el día 5 de cada mes (disparado por QStash)
feriados.json                          → feriados nacionales Paraguay 2026-2027
tests/                                 → pytest
```

## Cómo ejecutar

```bash
# Vista previa sin tocar ClickUp
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

# Ejecución real (crea las 3 sucursales)
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx

# Solo una sucursal
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal CDE

# Conservar listas viejas (no elimina listas existentes)
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --keep-old

# Varias empresas en una sola corrida (ej. prueba de carga)
python create_tasks.py --empresa "APOLO IMPORT SA" "DUCHEFF SA" "TRENTINO SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

# Todas las empresas del Excel menos las excluidas
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

# Renovación manual de una fecha específica (backfill puntual)
python renovar_tareas.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-30
# ADVERTENCIA: omitir --desde escanea desde 01/01/año y crea todos los períodos faltantes del año

# Eliminar todas las tareas y listas de una empresa (útil para resetear)
python limpiar_tareas.py --empresa "APOLO IMPORT SA"
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE
python limpiar_tareas.py --empresa "DUCHEFF SA" "TRENTINO SA"

# Exportar a CSV todas las tareas de todas las empresas (reporte gerencial)
python exportar_tareas.py --excel ci_clickup.xlsx
python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv

# Reasignar auditor responsable: compara CORREO RESPONSABLE de ci_clickup.xlsx contra
# el assignee actual en ClickUp por sucursal, y reasigna las que difieren. El plan de
# ClickUp de este workspace no soporta compartir List por API (confirmado) -> el output
# incluye [ACCION MANUAL] con la List y los correos exactos para compartir/revocar a
# mano en la UI.
python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
python reasignar_auditor.py --excel ci_clickup.xlsx
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"

# Archivar tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se cerraron
# (status NO EJECUTADO) -- correr siempre --dry-run primero para revisar qué se archivaría
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"

# Purgar (borrar de ClickUp) tareas NO EJECUTADO con 60+ días desde su período,
# persistiendo antes su detalle completo en Upstash -- correr siempre --dry-run
# primero para dimensionar el volumen antes de habilitar el cron
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"

# Registrar/actualizar en QStash los disparos programados de los workflows.
# Idempotente (upsert por schedule_id): correrlo dos veces no duplica nada.
python qstash_disparos.py --dry-run
python qstash_disparos.py
python qstash_disparos.py --listar          # que hay hoy en QStash
python qstash_disparos.py --borrar-ajenos   # limpia schedules que ya no esten en DISPAROS

# Tests
python -m pytest tests/ -v
```

## Variables de entorno (.env)

```
CLICKUP_API_KEY=...
CLICKUP_TEAM_ID=90171024921
CLICKUP_ADMIN_EMAIL=controlinternoauditorcampo9@apolo.com.py
CLICKUP_WATCHER_EMAILS=controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py
```

Para correr `qstash_disparos.py` hacen falta además (solo local, no son secrets de GitHub —
ningún workflow los usa):

```
QSTASH_TOKEN=...           # consola de Upstash → QStash → Details
GITHUB_DISPATCH_PAT=...    # PAT fine-grained, solo repo ci-clickup, "Actions: Read and write"
```

El archivo `.env` está en gitignore. Nunca commitear la API key.

## Estado actual en ClickUp

**Space único `Control Interno`:** todas las empresas del Excel comparten este Space (resuelto por nombre fijo vía la constante `CLICKUP_SPACE_NAME` en `renovar_tareas.py`). Dentro del Space, la jerarquía es:

```
Folder = {EMPRESA}            "NEOMARKET SA", "APOLO IMPORT SA" (sin prefijo "PANEL")
  └─ Lista = {SUCURSAL}         "BOX MINGA GUAZU", "CDE" (sin prefijo "PANEL")
      └─ Tarea contenedora = {SECTOR} o "Tarea {cod}: {nombre}"
          │   (sin due date, nunca se cierra ni se actualiza tras crearse;
          │    sin asignado, watchers ni checklist propio — puramente organizativa)
          └─ Subtarea = "Tarea {cod}: {nombre} - {periodo}"
                  (asignado, checklist CRITERIOS, campos personalizados, watchers)
```

- Empresas con SECTOR en el Excel (hoy NEOMARKET SA): la contenedora es el sector; varias definiciones de tarea comparten esa misma contenedora (ver "Estructura por sector" abajo).
- Empresas sin SECTOR (hoy APOLO IMPORT SA): cada definición de tarea es su propia contenedora exclusiva.
- ⚠️ Riesgo aceptado: los nombres de sucursal/sector no llevan prefijo de empresa — si dos empresas tuvieran una sucursal con el mismo nombre, no colisionarían entre sí porque ahora cada una vive en su propio Folder (a diferencia del modelo anterior a este cambio).
- ~~`gtecontrolinterno@apolo.com.py` no tiene acceso al Space `Control Interno`~~ — resuelto: verificado el 2026-07-11 (recreación de NEOMARKET SA) que las subtareas nuevas ya incluyen a todos los `CLICKUP_WATCHER_EMAILS` como watchers sin error 400, incluido `gtecontrolinterno@apolo.com.py`. Debe haberse otorgado acceso al Space en algún momento.

**Spaces legacy (sin uso, sin datos migrados):** `APOLO IMPORT SA` (Space `90176219637`), `NEOMARKET SA` (Space `90176217379`) y `CONTROL INTERNO` (Space `90176162847`, nombre legacy sin cambiar). Ninguno recibe tareas nuevas.

Statuses: **PENDIENTE** (open) → **EN EJECUCIÓN** (custom) → **EJECUTADO** (closed)

## Estructura de cada subtarea (tarea de período)

Todo lo de esta sección aplica a la SUBTAREA (el período de auditoría), no a la tarea contenedora — la contenedora no tiene nombre-con-período, campos personalizados, checklist, asignado ni watchers propios.

- **Nombre**: `Tarea {cod}: {nombre} - {periodo}` donde periodo es:
  - Diario → `2026-06-26`
  - Semanal → `Semana 27 2026`
  - Quincenal → `1ra Quincena Julio 2026`
  - Mensual → `Junio 2026`
  - Trimestral → `3er Trimestre 2026`
  - Cuatrimestral → `2do Cuatrimestre 2026`
  - Semestral → `H1 2026`
  - Anual → `Año 2026`
- **Campos personalizados**: `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `4 TIPO DE TAREA`, `5 RESULTADO` (dropdown: SIN ANOMALÍAS / CON ANOMALÍAS), `6 COMENTARIOS` (text) — el prefijo numérico fuerza el orden de visualización en el panel de la tarea, ya que ClickUp ordena los Custom Fields alfabéticamente y no expone ningún endpoint para fijar el orden. Como efecto secundario, empuja al final el campo `Empresa` (ajeno, de Space, no eliminable vía API). Solo aplica a listas creadas desde 2026-07-01 — no se puede renombrar un campo ya existente.
- **Checklist "CRITERIOS"**: un item por criterio del Excel, creado por tarea de ClickUp (no por lista) — cada item es `{CRITERIO} — Evidencia: 0` (el auditor tilda el check si hubo anomalía y edita el número al final del texto con la cantidad de evidencia revisada), salvo el criterio "Sin anomalías" que no lleva sufijo de evidencia.
- **Descripción**: Metodología + Premisas + Evidencia requerida (extraídos del Excel)
- **Asignados**: por correo desde columna `CORREO RESPONSABLE` del Excel
- **Watchers**: todos los emails en `CLICKUP_WATCHER_EMAILS` (separados por coma); si la var no existe, cae a `CLICKUP_ADMIN_EMAIL`
- **Privada**: sí — cada responsable solo ve sus tareas; el admin ve todas
- **Start date / Due date**: inicio y fin del período correspondiente

## Estructura por sector (NEOMARKET SA)

Cuando el Excel trae columna `SECTOR` para una fila, varias definiciones de tarea que comparten sector quedan bajo la misma tarea contenedora (ej. la contenedora `SALA VENTA` agrupa las subtareas de Tarea 55, 65 y 130). Decisión 100% por datos (`tarea_def["sector"]` no vacío), nunca por nombre de empresa — si APOLO IMPORT SA agregara SECTOR a su Excel, se agruparía igual sin tocar código.

Dentro de una lista compartida:
- Los 5 campos genéricos (`4 TIPO DE TAREA`, `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `6 COMENTARIOS`) y `5 RESULTADO` se crean una sola vez y los usa cualquier tarea de la lista (cada tarea de ClickUp carga su propio valor) — son igualmente relevantes para cualquier tarea, no generan clutter cruzado.
- Los criterios y la evidencia por criterio **no** son campos de Lista — ClickUp no tiene ningún campo (ni siquiera de tipo number) cuya visibilidad se pueda acotar a una sola tarea dentro de una lista compartida; cualquier campo creado en la lista aparece en el detalle de todas sus tareas. Por eso viven en un checklist creado por subtarea (ver arriba, "Checklist CRITERIOS") — los checklists de ClickUp son exclusivos de la tarea que los contiene, nunca se filtran a tareas hermanas de la misma contenedora. Antes de 2026-07-01 existían como campos de Lista (`CRITERIOS T{cod}` labels + `EVIDENCIA {CRITERIO}` number) y causaban que cada tarea mostrara también los criterios/evidencia de sus tareas hermanas de sector.

Helpers en `renovar_tareas.py`: `_group_by_list`, `folder_name_for`, `container_name_for`, `get_or_create_container` — los usan tanto `create_tasks.py` como `renovar_tareas.py`.

## Permisos de auditores guest: acceso por List, no por Folder

Los auditores están dados de alta en el workspace de ClickUp como **Guests**. El acceso compartido debe darse siempre a nivel de **List** (una sucursal), nunca a nivel de **Folder** (una empresa) — el acceso a Folder se hereda automáticamente a todas las Lists de adentro, exponiendo las tareas de todas las sucursales (y sus auditores) a cualquier guest que tenga ese acceso. El flag `"private": True` con el que se crean las tareas no evita esto: solo protege frente a alguien sin ningún acceso al contenedor, no frente a un guest que ya tiene acceso al Folder.

**Confirmado en este workspace (2026-07-13):** ni el sharing de List por API (`add_guest_to_list`/`remove_guest_from_list`) ni la asignación directa de un guest sin acceso a la List funcionan de punta a punta en este plan de ClickUp:
- `update_task_assignees` (usado por `reasignar_auditor.py`) devuelve **400 Bad Request** si el guest no tiene la List compartida — no fallo silencioso, error real (atrapado, no rompe el script).
- `create_task` con un guest sin acceso a la List crea la tarea igual, pero con `assignees: []` — falla en silencio, sin error.

- `create_tasks.py` crea las subtareas con `renovar_tareas.run(..., assign=True)` — resuelve `CORREO RESPONSABLE` del Excel y asigna directo al crear, igual que `renovar_tareas.py` (cron diario). **Riesgo aceptado (2026-07-13, revertido a pedido):** si la List todavía no fue compartida con el guest en la UI (ver `_share_list_with_responsables` abajo, que también puede caer en `[ACCIÓN MANUAL]`), la asignación falla en silencio (`assignees: []`) sin ningún error — en ese caso hay que compartir la List a mano y correr `reasignar_auditor.py --excel ci_clickup.xlsx` para esa sucursal (ya detecta el assignee vacío como una diferencia contra el Excel, sin declarar nada aparte). `create_tasks.py --dry-run` no detecta este caso porque no toca ClickUp.
- `reasignar_auditor.py` es el mecanismo para corregir asignaciones fallidas en silencio y para rotaciones: agrupa `CORREO RESPONSABLE` de `ci_clickup.xlsx` por sucursal (`expected_correos_by_sucursal`) y compara ese correo esperado contra el assignee actual de cada subtarea abierta de esa List (`sync_sucursal`). Si difieren (incluida una subtarea sin ningún assignee), reasigna. No hace falta declarar quién era el auditor anterior — se detecta solo comparando contra ClickUp.
- **Bug corregido (2026-08-11):** `open_subtareas` (`reasignar_auditor.py`) excluía solo `type == "closed"` (EJECUTADO) — las tareas `NO EJECUTADO` (`type: done`, ver "Archivado de tareas no ejecutadas" abajo) no son `closed`, así que seguían tratándose como "abiertas" y el script intentaba reasignarlas igual que PENDIENTE/EN EJECUCIÓN. Encontrado por un 400 real (`update_task_assignees` sobre una tarea ya archivada cuyo guest esperado todavía no tenía la List compartida) en la Tarea 50 de NEOMARKET SA / BOX AHO AHO. Fix: `open_subtareas` ahora excluye `type not in ("closed", "done")` — una tarea archivada es historial, no debe reasignarse ni disparar el guest-access sync.
- Si hubo al menos una reasignación en una List, `sync_sucursal` sincroniza también el guest access: comparte la List con los correos esperados y revoca a los que se quedaron sin ninguna tarea asignada ahí, vía `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` — ambos devuelven `False` (sin excepción) si la API no lo permite, y el script imprime `[ACCIÓN MANUAL]` con la List y el correo exactos, sin abortar.
- **Bug corregido (2026-08-11): el correo esperado se resolvía por sucursal entera (union de `CORREO RESPONSABLE` de todas sus filas), no por tarea.** `expected_correos_by_sucursal` agrupaba y unía todos los correos de una misma sucursal en una sola lista, y `sync_sucursal` asignaba esa lista completa a **cada** subtarea de la List — si BOX AHO AHO tenía 66 tareas de un auditor y 1 de otro, las 67 quedaban con ambos assignees. Reportado por el usuario tras notar que todas las tareas de esa sucursal se estaban co-asignando a los dos auditores en vez de solo la tarea correcta a cada uno. Fix: el correo esperado ahora se resuelve por `(código de tarea, sector)` (`expected_correos_by_sucursal` devuelve `{(cod, sector): correos}`) — un mismo código puede repetirse en sectores distintos de una misma sucursal, cada uno bajo su propia tarea contenedora y con su propio auditor (ver "Estructura por sector" arriba), así que agrupar solo por código también mezclaría sus correos. El sector efectivo de cada subtarea se lee de su tarea contenedora real en ClickUp (`_sector_de_contenedora`, por nombre de la contenedora vía `container_names[task["parent"]]`), no del Excel directamente, para no depender de que la fila correcta se infiera solo por código.
- **Bug corregido (2026-08-11), encontrado al aplicar el fix anterior contra ClickUp real: `update_task_assignees(add=desired_ids, rem=current_ids)` podía recibir el mismo id en `add` y en `rem` del mismo PUT.** Pasaba cuando una tarea ya tenía como assignee a uno de los correos co-asignados por el bug anterior (ej. BOX AHO AHO, donde el bug de arriba ya había dejado los dos correos de la sucursal en casi todas las tareas) y el correo correcto era uno de esos dos: `add` incluía ese id (porque es el correo deseado) y `rem` también (porque `rem` era `current_ids` completo, sin descontar la intersección con lo deseado). ClickUp remueve un id que aparece en ambas listas del mismo PUT en vez de conservarlo — resultado real: 67 de las 68 tareas abiertas de BOX AHO AHO quedaron sin ningún assignee tras correr `reasignar_auditor.py` (la única que no se tocó fue la que ya coincidía exactamente y por eso no generó ningún PUT). Fix: `add`/`rem` ahora son la diferencia de sets (`desired_set - current_set` / `current_set - desired_set`) — nunca comparten un id. Corregido reasignando manualmente BOX AHO AHO tras el fix; **cualquier otra sucursal que haya corrido `reasignar_auditor.py` (sin `--dry-run`) entre el primer fix de arriba y este** puede tener el mismo problema (tareas que deberían tener un solo assignee y quedaron en `assignees: []`) y conviene volver a correr `reasignar_auditor.py --excel ci_clickup.xlsx` sobre ella para confirmar.
- Asume que **una List tiene un solo auditor responsable a la vez** (confirmado: no hay sectores de una misma sucursal con auditores distintos simultáneos) — si `CORREO RESPONSABLE` varía entre filas de una misma sucursal para el mismo `(cod, sector)`, el correo esperado es la unión de todas (puede reasignar de más si esto no fuera realmente así).
- **Flujo recomendado:**
  1. `python create_tasks.py --empresa "X" --anio 2026 --excel ci_clickup.xlsx` — intenta compartir la List y asignar en el mismo paso; si el guest ya tenía acceso previo a la List, queda asignado sin pasos extra.
  2. `python reasignar_auditor.py --excel ci_clickup.xlsx` (o acotado con `--empresa`/`--sucursal`) — corrige cualquier sucursal donde el assignee de ClickUp no coincida con el Excel (asignación fallida en silencio, rotación de auditor, etc.).
  3. Si `sync_sucursal` cae en `[ACCIÓN MANUAL]` al compartir/revocar la List, hacerlo a mano en la UI de ClickUp.
  4. `CORREO RESPONSABLE` en `ci_clickup.xlsx` es la única fuente de verdad — actualizarlo ahí antes de correr `reasignar_auditor.py` para que la sucursal quede sincronizada con el auditor correcto.
- Limpieza inicial (una sola vez, manual): quitar el acceso a nivel de Folder que hoy tienen los auditores guest y compartir cada List individualmente con su responsable vigente.
- **Riesgo sin verificar:** `permission_level="view"` (el default de `add_guest_to_list`) asume que el guest no necesita edición a nivel de List porque ya edita sus propias tareas asignadas — esto no está verificado contra el ClickUp real. Si un auditor no puede tildar su checklist o cambiar `5 RESULTADO` con ese nivel de permiso, hay que subir el nivel (ej. a `"edit"`) en el default de `add_guest_to_list` (`clickup_api.py`).

## Frecuencia "S/necesidad" (tareas a demanda)

Para tareas que el auditor ejecuta según necesidad (sin periodo fijo), la fila del Excel lleva `FRECUENCIA` = `S/necesidad`. A diferencia de las demás frecuencias, no pasa por `period_label`/`generate_periods` (esas son funciones de calendario puras; esta depende del estado real de la tarea en ClickUp) — la resuelve una rama separada en `run()` (`renovar_tareas.py`):

- Se mantiene **una sola instancia abierta a la vez**, sin `due_date` (solo `start_date` = fecha de creación).
- Nombre: `Tarea {cod}: {nombre} - {fecha de creación}` (formato `YYYY-MM-DD`).
- Cuando el auditor cierra la instancia (`EJECUTADO`), la siguiente corrida diaria de `renovar_tareas.py` (cron 6am, ver sección GitHub Actions) detecta que no queda ninguna abierta y crea la próxima — demora de hasta ~24hs, no es instantáneo (el sistema no tiene webhooks de ClickUp).
- Si la instancia sigue abierta (no se ejecutó) al llegar la corrida diaria siguiente, **no se acumula**: `_run_bajo_demanda` (`renovar_tareas.py`) elimina esa instancia vieja (`ClickUpClient.delete_task`) y crea una nueva con la fecha de hoy — la tarea "rueda" de fecha en vez de quedar indefinidamente con la fecha original. Antes de este fix (corregido 2026-07-21) una instancia abierta simplemente bloqueaba la creación de una nueva sin eliminarla, dejándola con fecha vieja para siempre.
- `create_tasks.py --dry-run` no puede predecir esta frecuencia (no toca ClickUp) — solo indica que es a demanda, sin contar periodos.

## Modelo de períodos (sin recurrencia nativa de ClickUp)

En vez de usar recurrencia de ClickUp (que salta al mes equivocado si se cierra tarde),
el sistema crea **una tarea por período**. GitHub Actions corre `renovar_tareas.py`
todos los días (00:41 AM Paraguay, ver sección "GitHub Actions" abajo) y crea los
períodos nuevos que hayan llegado a su fecha de inicio.

- Las tareas pasadas vencidas quedan en rojo (due date superada) — visibilidad de atrasos.
- Idempotente: nunca duplica; detecta por nombre exacto (abierta o cerrada).
- Diario: omite domingos y feriados nacionales de Paraguay (`feriados.json`).

### Incidente 429 Too Many Requests (2026-07-28) y fix

`renovar_tareas.py:run()` y `get_or_create_container()` pedían `client.get_all_tasks(list_id, ...)` completo (paginado) en **cada llamada**, pero `main()` llama a `run()` una vez por cada definición de tarea y a `get_or_create_container()` una vez por cada grupo/sector — no una vez por Lista. En NEOMARKET SA, con sectores que agrupan hasta 14 definiciones de tarea bajo la misma Lista, esto redisparaba el mismo fetch paginado decenas de veces por sucursal, sin ninguna pausa entre llamadas. `create_tasks.py` tenía el mismo patrón.

Con los 26 sucursales de NEOMARKET SA, la suma de estas llamadas redundantes en una corrida completa da **~945 requests** solo para `get_all_tasks` (más ~200 de creación/verificación de campos y vista), es decir ~1200-1500 requests en ráfaga en los pocos minutos que tarda la corrida — suficiente para superar el rate limit de la API de ClickUp.

**Por qué falló el 2026-07-28 y no antes:** se verificó contra ClickUp real que la lista que disparó el 429 (`901715366144`) tenía solo 91 tareas (creadas entre el 20 y el 28/07 — cabían en una sola página de 100), así que el tamaño de esa lista puntual no fue la causa. El volumen total de llamadas redundantes (~945) viene siendo igual de alto desde que NEOMARKET SA se recreó el 2026-07-11 — el script probablemente ya corría al borde del rate limit desde hace semanas, y los 2 reintentos con ~3s de espera que tenía `clickup_api.py:_get` lo venían "salvando" en silencio. El 28/07 la ráfaga fue lo bastante densa (variación normal de timing/red del runner de GitHub Actions) como para que ese margen ya no alcanzara. No fue un cambio de código de ese día ni de tamaño de listas — fue un problema de arquitectura (llamadas redundantes) que venía al límite y cruzó el umbral por variabilidad normal.

**Fix:** `run()` y `get_or_create_container()` ahora aceptan `all_list_tasks`/`existing_tasks` opcionales; `renovar_tareas.py:main()` y `create_tasks.py:run()` piden `get_all_tasks(list_id, include_subtasks=True)` **una sola vez por Lista** y lo reutilizan para todos los grupos/tareas de esa Lista — de ~945 a ~26 llamadas en el ejemplo de arriba. Como defensa adicional, `clickup_api.py:_get` ahora respeta el header `Retry-After` de ClickUp y reintenta hasta 5 veces (antes 2) ante un 429.

### Segunda vez (2026-07-29): el retry de 429 solo cubría `_get`

El mismo rate limit volvió a saltar, esta vez en `client.delete_task()` (`_run_bajo_demanda` reemplazando una instancia vieja de una tarea `S/necesidad`) — un `DELETE`, no un `GET`. El fix del 2026-07-28 agregó retry-con-backoff únicamente a `clickup_api.py:_get`; `_post`, `_put` y `_delete` seguían llamando `raise_for_status()` sin ningún reintento, y `delete_list` ni siquiera pasaba por `_delete` (llamaba a `session.request` directo). Cualquier 429 durante una escritura (crear tarea, setear campo, agregar item de checklist, agregar watcher, borrar tarea) crasheaba la corrida entera de inmediato.

**Fix:** se extrajo el loop de retry a un `_request(method, path, json)` compartido en `clickup_api.py`, usado ahora por los 4 verbos (`_get`, `_post`, `_put`, `_delete`) y por `delete_list`.

**Riesgo residual que sigue sin resolver a propósito (para no volverlo más lento):** el retry es reactivo (backoff después de un 429), no hay ningún pacing/throttle proactivo entre requests — así que una ráfaga de escritura lo bastante densa (ej. muchos períodos nuevos el mismo día en las 26+ sucursales de NEOMARKET SA) todavía puede agotar los 6 intentos y fallar. Para contener el daño si eso pasa:
- `renovar_tareas.py:main()` ahora envuelve el procesamiento de cada sucursal en un `try/except` — si una sucursal agota los reintentos, se loguea y se sigue con las demás en vez de abortar el `for` entero (antes, una sucursal fallida dejaba sin procesar TODAS las sucursales restantes de esa corrida, agrandando la ráfaga que la corrida de respaldo 3hs después tiene que absorber de una — el mecanismo que probablemente causó la segunda ocurrencia). Si alguna sucursal falló, `main()` termina con `sys.exit(1)` para que quede visible en GitHub Actions, pero ya procesó todo lo que pudo.
- `.github/workflows/renovar_diario.yml` corre APOLO IMPORT SA y NEOMARKET SA en steps separados con `continue-on-error: true` — antes estaban en el mismo `run:` bash (que corre con `set -e` por default en Actions), así que si APOLO fallaba, NEOMARKET **ni se ejecutaba** ese disparo. Un step final revisa el outcome de ambos y falla el job si alguno falló, sin bloquear al otro.

### Tercera vez (2026-07-29): `Read timed out` sin ningún timeout configurado

Durante la prueba de carga multiempresa (`create_tasks.py --todas`) aparecieron dos `[ERROR] ... HTTPSConnectionPool(host='api.clickup.com', port=443): Read timed out. (read timeout=None)` — uno creando una tarea `S/necesidad`, otro creando un custom field. Causa distinta a los dos incidentes anteriores (que eran 429): `clickup_api.py:_request` nunca pasaba `timeout=` a `session.request(...)`, así que el cliente esperaba indefinidamente una respuesta; cuando la conexión se colgaba igual (red o servidor lento), `requests` lo reporta como `ReadTimeout`/`ConnectTimeout` — una excepción, no un status code — así que nunca entraba al retry-por-429 ya existente. Como sí queda dentro del `try/except` por tarea/empresa (ver arriba), no aborta la corrida completa, pero tampoco se reintenta solo: hay que volver a correr el comando a mano para esa tarea/empresa.

**Fix:** `_request` ahora pasa `timeout=REQUEST_TIMEOUT` (30s) a `session.request(...)` y atrapa `requests.exceptions.Timeout` con el mismo backoff exponencial que ya usaba el 429 (hasta 6 intentos). Reintentar es seguro porque todos los pasos de creación (`get_or_create_folder`, `create_list`, `create_custom_field`, `create_dropdown_field`) ya son get-or-create por nombre — un reintento nunca duplica lo que ya se llegó a crear antes del timeout.

### Cuarta vez (2026-08-05): `500 Internal Server Error` genérico, tampoco cubierto

La corrida diaria de NEOMARKET SA falló en la sucursal `CD LUQUE` con `500 Server Error: Internal Server Error` al crear un custom field (`POST /list/{id}/field`) — un error transitorio del lado de los servidores de ClickUp, no de nuestros datos. Mismo patrón que los dos incidentes anteriores: `_request` solo reintentaba ante `429` y ante `Timeout`; un `5xx` genérico caía directo a `r.raise_for_status()` en el primer intento, sin ningún retry.

**Fix:** la condición de retry en `_request` pasó de `r.status_code == 429` a `r.status_code == 429 or r.status_code >= 500` — mismo backoff (`Retry-After` si viene, si no exponencial), mismos 6 intentos. Un `4xx` que no sea `429` sigue sin reintentarse (es un error real de datos/permisos, no transitorio). Seguro por la misma razón que el fix de timeout: todas las creaciones son get-or-create por nombre.

## Reporte gerencial (`exportar_tareas.py`)

Recorre todas las empresas del Excel en ClickUp (Space → Folder → Lista → Tarea) y genera un único CSV (`reporte_ci_{fecha}.csv`, `utf-8-sig`) con una fila por tarea/período de todas las empresas juntas (columna `Empresa` para distinguir). Es de solo lectura — no modifica nada en ClickUp.

- Columnas fijas: `Empresa, Sucursal, Sector/Lista, Cod. Tarea, Nombre, Periodo, Tipo de Tarea, Área de Control, Frecuencia, Resultado, Comentarios, Responsable(s), Status, Fecha Inicio, Fecha Vencimiento, Fecha Actualización/Cierre`, seguidas de pares dinámicos `Criterio N, Evidencia N` (N = máximo de items de checklist entre todas las tareas exportadas).
- Solo se exportan los items del checklist `"CRITERIOS"` con `resolved: true` (tildados por el auditor como cumplidos en esa ejecución) — se renumeran desde 1 sobre ese subconjunto, no sobre la posición original en el checklist. Una tarea sin ningún criterio tildado no aporta columnas `Criterio N`/`Evidencia N` (igual que una tarea sin checklist).
- El texto de cada criterio cumplido se parsea con `parse_checklist_item` (inverso de `checklist_item_text`): si el item tiene el sufijo `— Evidencia: <lo que sea>`, separa criterio y número; si no matchea ese patrón (ej. tareas viejas de antes de 2026-06-30 que ya tenían un checklist `CRITERIOS` pero sin ese sufijo), deja el texto completo como criterio y la evidencia en blanco — no falla, no la descarta. El campo evidencia es siempre numérico, pero un auditor puede cargar texto libre (unidades, espacios) en vez de un entero limpio — `_normalizar_evidencia` (`exportar_tareas.py`) descarta letras/unidades/espacios y normaliza al formato numérico paraguayo (punto = miles, coma = decimal), preservando el decimal en vez de aplastarlo — ej. `27,52 kg` da evidencia `27,52` (no `2752`). `generar_snapshot_panel.py` (`_evidencia_a_numero`) convierte ese string a `int` si es entero o `float` si tiene decimal, y el panel (`formatEvidencia` en `panel/js/charts.js`) lo muestra con coma decimal en vez del punto que usa JS por defecto — desde el 2026-07-28 tambien agrupa los miles con punto (`Intl.NumberFormat("es-PY")`). Bug real detectado 2026-07-20 en Tarea 100 de BOX ARATIRI: antes del fix, ese sufijo con coma/unidad no matcheaba el regex original y el criterio quedaba con el `— Evidencia: 27,52 kg` pegado al texto, sin evidencia parseada.
- `Resultado` decodifica el valor crudo del campo dropdown (un índice numérico) contra sus opciones y muestra el texto (`SIN ANOMALÍAS`/`CON ANOMALÍAS`), no el índice.
- `Responsable(s)` muestra el nombre real del auditor (`username` de ClickUp, ej. "José Fonteina"), no su correo — antes del 2026-07-28 mostraba el correo genérico por rol (`controlinternoauditorcampoN@apolo.com.py`), que no permitía identificar al auditor de un vistazo. `responsables_str` (`exportar_tareas.py`, reusada también por `generar_snapshot_panel.py` para el campo `responsable` del panel) cae al correo por asignado puntual si a alguno le falta `username` cargado en ClickUp.
- `Tipo de Tarea`, `Área de Control` y `Frecuencia` se leen de `ci_clickup.xlsx` (por `empresa`+`cod`), no del campo de ClickUp — son atributos fijos de la definición de tarea que nunca deberían cambiar entre períodos; leerlos del Excel protege el reporte de una edición accidental de esos campos en ClickUp.
- Las columnas de fecha (`Fecha Inicio`, `Fecha Vencimiento`, `Fecha Actualización/Cierre`) se formatean en horario de Paraguay (`UTC-3` fijo, mismo criterio que el cron de GitHub Actions), no en UTC.
- Una tarea sin checklist `"CRITERIOS"` (ninguno de sus items o checklist ausente) simplemente no aporta columnas `Criterio N`/`Evidencia N` en su fila.
- Todos los cell values se sanitizan contra CSV formula injection antes de escribir (un valor que empieza con `=`, `+`, `-`, `@`, tab o retorno de carro se prefija con `'`) — el CSV está pensado para abrirse en Excel.
- El archivo generado (`reporte_ci_*.csv`) no se versiona (`.gitignore`) — contiene datos de auditoría (comentarios, evidencia, responsables).

## Panel de Control (dashboard web)

Dashboard de solo lectura para gerencia y auditores: % de cumplimiento (general, por área/frecuencia/código de tarea) y vista de anomalías detectadas. Diseño completo en `docs/superpowers/specs/2026-07-16-panel-control-design.md`, plan de implementación en `docs/superpowers/plans/2026-07-16-panel-control.md`.

```
GitHub Actions (cron cada 3 horas, 6:37am-8:37pm hora Paraguay — .github/workflows/panel_snapshot.yml)
  └─ generar_snapshot_panel.py: recorre ClickUp en paralelo, arma una fila por instancia
       (empresa, sucursal, cod, área, frecuencia, período, fechas, checklist CRITERIOS
       completo), y publica el JSON crudo a Upstash Redis (clave "panel:snapshot")

Vercel (proyecto con Root Directory = panel/)
  ├─ panel/api/login.py    → valida PANEL_PASSWORD, setea cookie de sesión firmada (HMAC)
  ├─ panel/api/snapshot.py → valida la cookie, sirve el JSON de Upstash tal cual
  └─ panel/index.html + panel/js/*.js → sitio estático (login, filtros, 6 pestañas);
       todo el cálculo de % / clasificación / anomalías se hace en el navegador
       (panel/js/metrics.js), no en el backend — el snapshot es crudo, fila por instancia
```

- **Autenticación:** una sola contraseña compartida para todo el equipo (gerencia + auditores ven el panel completo, sin filtrado por rol). Sesión vía cookie HMAC-firmada (`panel/api/_auth.py`), con rate-limit de intentos fallidos guardado en Upstash.
- **Fórmulas de cumplimiento** (implementadas en `panel/js/metrics.js`, no en Python): una instancia "cuenta" cuando ya cerró o ya venció su `due_date`; "cumple" si está cerrada (a tiempo o tarde, cuenta igual). Trimestral/Cuatrimestral/Semestral/Anual solo entran al % en la ventana "Año completo"; S/necesidad nunca entra al %, y desde 2026-07-21 tampoco aparece en la sección de baja frecuencia del Resumen (antes sí aparecía ahí); solo sigue siendo visible en la pestaña Anomalías si tiene una anomalía cargada, vía `filtrarInstanciasPorFecha` (que no filtra por frecuencia).
- **Variables de entorno nuevas** (además de las de `.env` de arriba):

| Dónde | Variable | Uso |
|-------|----------|-----|
| GitHub Actions secret + Vercel env var | `UPSTASH_REDIS_REST_URL` | URL REST de la base de datos Upstash |
| GitHub Actions secret + Vercel env var | `UPSTASH_REDIS_REST_TOKEN` | Token de Upstash |
| Vercel env var | `PANEL_PASSWORD` | Contraseña compartida del panel |
| Vercel env var | `PANEL_SESSION_SECRET` | Secreto de firma HMAC de la cookie de sesión |
| Vercel env var | `GEMINI_API_KEY` | API key de Google AI Studio (capa gratis) para el chat de IA del panel |

- **Decisiones de alcance tomadas conscientemente (2026-07-17), documentadas acá para que no se redescubran como bugs:**
  - `fetch_instances` vuelve a pedir el detalle de **todas** las instancias del año en curso en cada corrida, incluidas las ya cerradas hace meses — no reutiliza el snapshot anterior para las cerradas. Barato hoy, pero a medida que crece el volumen dentro del año (miles de instancias hacia fin de año) el tiempo de corrida y la carga sobre la API de ClickUp van a crecer. **No se optimizó a propósito** — revisar si una corrida completa empieza a tardar mucho o si empieza a chocar con el umbral de aborto por fallas (`FAILURE_THRESHOLD` en `generar_snapshot_panel.py`).
  - ~~La pestaña Desglose y la tabla de anomalías muestran tablas simples, no gráficos de barras~~ — resuelto en el rediseño visual del 2026-07-18 (ver bullet de abajo): ahora son gráficos SVG a medida, clickeables, y las tablas tienen orden por columna y buscador de texto libre.
  - ~~La tabla de detalle de Anomalías no tiene columnas `Responsable` ni `fecha` (el spec original las mencionaba) y la columna `Comentario` siempre queda vacía — `instance_to_dict` (`generar_snapshot_panel.py`) no captura el campo `6 COMENTARIOS` de ClickUp en el snapshot.~~ — desactualizado (detectado 2026-07-28): la tabla ya tiene columnas `Responsable` y `Comentario` (`panel/js/render.js`), y `instance_to_dict` sí captura `6 COMENTARIOS` (`generar_snapshot_panel.py`) — no se identificó cuándo se resolvió, este bullet había quedado sin actualizar. Sigue sin existir una columna `fecha` dedicada (solo `Período`, la etiqueta del periodo, no una fecha ISO) — agregar eso sigue siendo un cambio chico si se decide hacerlo.
  - **Decisión (2026-07-28):** el CSV descargable del panel (`panel/js/export.js`, columna `Evidencia N`) y el CSV gerencial (`exportar_tareas.py`, mismo nombre de columna) muestran la evidencia con formato distinto desde que `formatEvidencia` empezó a agrupar los miles con punto — el panel muestra `3.424.209`, el gerencial `3424209`. Es intencional, no un bug: el CSV del panel es para lectura humana en el dashboard (más legible con separador de miles), el gerencial es un reporte más formal/plano pensado para procesarse en Excel. No alinear ambos formatos a propósito.
- **Deploy:** desplegado (2026-07-17) — proyecto de Vercel con Root Directory `panel/`, variables de entorno cargadas (`UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN`/`PANEL_PASSWORD`/`PANEL_SESSION_SECRET`), login y snapshot funcionando con datos reales.
- **Rediseño visual (2026-07-18):** sistema de diseño con tokens CSS (paleta clara/oscura, `panel/styles.css`), gráficos SVG a medida sin dependencias externas (`panel/js/charts.js` — donut de KPI y barras horizontales, con tests en `charts.test.js`), interacciones conectadas (click en un chip de Resumen o una barra de Desglose/Anomalías filtra la tabla relacionada, con chip removible), tablas con orden por columna y buscador de texto libre que retiene el foco entre tecleos, y accesibilidad de teclado (`role="button"` + Enter/Espacio) en gráficos y headers ordenables. Spec: `docs/superpowers/specs/2026-07-17-panel-control-redesign-design.md`, plan: `docs/superpowers/plans/2026-07-17-panel-control-redesign.md`.
  - `panel/js/render.js` interpola texto libre del Excel (nombre de tarea, área, criterio, comentario, valor de filtro activo, eco del buscador) usando `escapeHtml` (exportado desde `charts.js`) para evitar que un criterio/comentario con `<`, `>`, `&` o `"` rompa el render — no es solo XSS teórico, es un bug de correctness real en un panel de auditoría.
  - Bug encontrado en QA manual real (no por revisión de código estática, que no tiene acceso a navegador): `.skeleton { display: flex }` (`styles.css`) le ganaba al `display: none` por defecto del atributo `hidden` del navegador, porque los estilos de autor siempre le ganan a los estilos por defecto del user-agent sin importar especificidad — el skeleton de carga quedaba pegado arriba del contenido ya cargado. Fix: `.skeleton[hidden] { display: none; }`. Confirma por qué la verificación manual en `vercel dev` real sigue siendo necesaria pese a que el código pase revisión estática.
  - `panel/vercel.json` queda vacío (`{}`) — Vercel autodetecta el runtime de Python por la sola presencia de `requirements.txt`; especificar `"runtime": "python3.x"` en `functions` produce el error "Function Runtimes must have a valid version" (ese campo espera un paquete de runtime custom, formato `nombre@version`, no una versión de lenguaje builtin).
  - `panel/api/login.py` y `panel/api/snapshot.py` agregan `sys.path.insert(0, os.path.dirname(__file__))` antes de importar `_auth`/`_upstash` — Vercel no agrega automáticamente el directorio propio de la función al `sys.path` en runtime, así que el import relativo sin esto falla con `ModuleNotFoundError`.
  - Cuidado clásico al cargar `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` en Vercel: son dos campos separados (Key/Value) — si se pegan cruzados (la URL en el campo del token o viceversa), el síntoma es `requests.exceptions.InvalidSchema: No connection adapters were found for '<token>/get/...'` porque el código intenta usar el token como si fuera la URL base.
- **Bug corregido (2026-07-20):** la pestaña Anomalías filtraba las instancias con `filtrarInstanciasParaVentana` (`panel/js/metrics.js`), la misma función que usan Resumen/Desglose para el % de cumplimiento — esa función excluye la frecuencia `S/necesidad` a propósito (nunca entra al %). Efecto colateral no buscado: cualquier anomalía cargada en una tarea `S/necesidad` (ej. Tarea 100 de BOX ARATIRI) quedaba invisible en todo el panel, sin importar la ventana seleccionada, porque nunca llegaba a `anomaliasDe`. Fix: se agregó `filtrarInstanciasPorFecha` (mismo filtro de año/mes, sin la exclusión por frecuencia) y `renderAnomalias` (`panel/js/render.js`) pasó a usarla en vez de `filtrarInstanciasParaVentana`. Resumen/Desglose siguen usando `filtrarInstanciasParaVentana` sin cambios — el % de cumplimiento sigue excluyendo `S/necesidad` como está documentado arriba.
- **Bug corregido (2026-07-28):** el kanban de "Tareas de baja frecuencia" del Resumen mostraba un solo estado por tarea (`tareasBajaFrecuencia`, `panel/js/metrics.js`), tomando arbitrariamente la instancia de `start_date` más reciente entre todas las sucursales — una tarea ejecutada en algunas sucursales pero no en otras (ej. Tarea 163) aparecía con un estado que no reflejaba la realidad de todas sus sucursales. Fix: se agrupa por `cod`+`sucursal` en vez de solo `cod`, y la tarjeta aparece en cada columna donde tenga al menos una sucursal en ese estado, con un desplegable que muestra solo las sucursales de esa columna. Corregido el mismo día: la primera versión desplegaba todas las sucursales de la tarea sin importar la columna; ahora `tarjetaBajaFrecuenciaHTML` (`panel/js/render.js`) itera sobre `relevantes` (las de esa columna), el mismo subconjunto del que ya salía la fecha de la tarjeta contraída. El estado de expandido sigue siendo un `Set` por `cod` compartido entre columnas (`app.js`), así que expandir en una columna expande la tarjeta en todas — cada una con su propio subconjunto.
- **Pestaña Evolución (2026-08-06):** quinta pestaña del panel — tabla-heatmap de % de cumplimiento mensual (una fila por entidad, una columna por mes de `anio` + columna `Año` con el agregado del año completo), con dos modos vía toggle: "Por Empresa" (una fila por empresa, con drill-down clickeable en el nombre que cambia el filtro global de empresa y pasa a modo "Por Sucursal") y "Por Sucursal" (una fila por sucursal de la empresa activa). Reemplazó la sección "Evolución mensual" (una sola serie, gráfico de barras verticales) que antes vivía en la pestaña Desglose. Implementado en `tendenciaMensualComparativa`/`tendenciaMensual` (`panel/js/metrics.js`), `renderEvolucion` (`panel/js/render.js`), estado `evolucionModo`/`evolucionBusqueda` (`panel/js/app.js`).
  - **Asimetría de alcance de filtros, la trampa más probable para un mantenimiento futuro:** el modo "Por Empresa" ignora TODOS los filtros globales (empresa y sucursal) — siempre muestra todas las empresas, a propósito, para poder comparar entre ellas. El modo "Por Sucursal" solo respeta el filtro global de empresa (para saber de qué empresa listar sucursales); el filtro global de sucursal no aplica en ningún modo. Por eso `renderEvolucion` recibe siempre `state.snapshot.instances` (el dataset completo, sin filtrar) y nunca `filtradas` — pasarle `filtradas` rompería ambos modos en silencio (ver comentario en `app.js:rerender()`).
  - **Ampliada a 4 niveles de drill-down (2026-08-07):** se agregaron "Por Sector" (agrupa por `sector_lista` dentro de la sucursal activa) y "Por Tarea" (agrupa por `cod`, mostrando "Tarea {cod}: {nombre}" — nivel hoja, sin drill hacia abajo) a continuación de Empresa→Sucursal. Cada fila de Empresa/Sucursal/Sector es clickeable (`data-evolucion-drill` + `data-evolucion-drill-nivel` en `filaMatrizHTML`, `panel/js/render.js`) y perfora al nivel siguiente; el handler en `app.js` decide el próximo modo según `dataset.evolucionDrillNivel` en vez de asumir siempre "sucursal" como antes. `tendenciaMensualComparativaTarea` (`panel/js/metrics.js`) es la única función de agregación nueva -- Empresa/Sucursal/Sector siguen reusando `tendenciaMensualComparativa(campo)` genérica (`campo = "sector_lista"` para Sector), ya que Tarea no es un solo campo de texto de la instancia (se identifica por `cod`, se muestra con `nombre`).
  - **La sucursal/sector perforados NO tocan los filtros globales, a propósito** (`state.evolucionSucursal`/`state.evolucionSector` en `app.js`, distintos de `state.sucursales`) — al contrario del nivel Empresa, que sí sincroniza `state.empresa` (comportamiento heredado sin cambios, ver bullet de arriba: el modo "Por Sucursal" ya ignoraba el filtro global de sucursal antes de este cambio, así que un dropdown de sucursal en la barra de filtros no tendría con qué sincronizarse). Se limpian al cambiar de empresa (filtro global) o al perforar un nivel superior (drill de Empresa limpia ambos, drill de Sucursal limpia sector) — nunca al tocar el toggle de modo, ver bug corregido abajo.
  - **Bug corregido (2026-08-07): el toggle de modo no dejaba "volver" a un nivel ya perforado.** La primera versión del handler de `data-evolucion-modo` (`app.js`) limpiaba `evolucionSucursal`/`evolucionSector` en CUALQUIER click del toggle, sin importar el destino — así que perforar hasta Tarea y después tocar el botón "Por Sector" para volver borraba la sucursal que el propio nivel Sector necesita para renderizar, mostrando el mensaje de "elegí una sucursal" en vez de la vista esperada. Fix: el handler solo limpia lo que el nivel destino ya no necesita (`evolucionSucursal` solo si se vuelve a "empresa"; `evolucionSector` en cualquier nivel salvo "tarea") — así el toggle sirve tanto para comparar en un nivel superior como para volver a un nivel ya perforado sin perder el contexto.
- **Rediseño e interactividad (2026-08-20):** seis frentes, todos del lado del cliente — spec en `docs/superpowers/specs/2026-08-20-panel-rediseno-interactivo-design.md`, plan en `docs/superpowers/plans/2026-08-20-panel-rediseno-interactivo.md`. El panel pasó de 5 a 6 pestañas y de 238 a 360 tests.
  - **`panel/js/state.js` (nuevo):** el estado de vista se serializa al hash de la URL (`serializarEstado`/`deserializarEstado`, funciones puras) — una vista queda compartible por link y sobrevive el reload, y el botón "atrás" del navegador navega entre pestañas. La **fecha ancla (`state.fecha`) es la única fuente de verdad del período**: `anio`/`mes` se derivan con `anioMesDe` (`metrics.js`). Antes existían `state.anio` y `state.mes` por separado, lo que permitía estados internamente inconsistentes. El snapshot y los tres `Set` de filas expandidas **no** se serializan a propósito (ensuciarían la URL sin aportar a una vista compartida). `validarContraSnapshot` (`app.js`) descarta una empresa o sucursal que venga en la URL y no exista en el snapshot (link viejo, sucursal renombrada en ClickUp) — sin eso el `<select>` queda en valor vacío y el panel muestra cero filas sin explicar por qué.
  - **Render lazy:** `rerender()` (`app.js`) renderiza **solo la pestaña activa** y marca el resto como sucia; `activarTab` renderiza al mostrar. Antes se renderizaban las seis pestañas —incluidas las ocultas— en cada tecla de cualquier buscador. **Si se agrega una pestaña hay que sumarla a `TABS` (`state.js`) Y a `renderizarTab` (`app.js`):** si falta en `TABS` nunca se marca sucia, y si falta en `renderizarTab` queda en blanco. En ninguno de los dos casos hay error en consola. Los handlers que cambian estado *y* saltan de pestaña llaman `marcarTodoSucio()` antes de `activarTab`, para que quede un solo render con los datos nuevos en vez de dos.
  - **Seis ventanas de tiempo** (`dia`/`semana`/`quincena`/`mes`/`trimestre`/`anio`) vía `filtrarPorVentana`/`filtrarPorVentanaSinFrecuencia` (`metrics.js`), que unifican el filtro de período, más navegación de período con `desplazarAncla`. **`mes` y `anio` conservan su filtro histórico por `start_date`; las cuatro ventanas nuevas filtran por `due_date`** (igual que lo que ya hacía el chat con `filtrarInstanciasPorDia`/`PorRango`) — asimetría deliberada para que ningún número ya publicado cambiara, verificada contra el dataset completo en los 12 meses (mismo conteo y mismo %). `frecuenciasParaVentana` define qué frecuencias entran al % de cada ventana con la regla "el período completo tiene que caber en la ventana": `dia` solo Diario, `semana` Diario+Semanal, y así. `S/necesidad` sigue sin entrar al % en ninguna ventana.
  - **Deltas y tendencia:** `compararConPeriodoAnterior` y `serieDePeriodos` (`metrics.js`), con `indicadorDeltaHTML` y `sparklineSVG` (`charts.js`). **`deltaPuntos` es `null`, nunca 0, si alguno de los dos períodos no tiene instancias resueltas** — un período sin datos no es una caída a 0 (caso real: los primeros meses de una empresa recién cargada, o la ventana `anio` comparada contra un año sin datos). El sparkline usa **escala vertical fija 0-100** a propósito: una escala automática exageraría visualmente una variación de 2 puntos.
  - **Pestaña Ejecutivo** (`panel/js/ejecutivo.js`, primera y por defecto): KPI + delta + sparkline, cuatro tiles clickeables, distribución de estados en barra apilada, ranking comparativo de empresas y "Requiere atención" (top 10 de pares sucursal+tarea, primero las vencidas por días de atraso, después el peor % con al menos 3 instancias resueltas). El **ranking de empresas ignora los filtros globales de empresa y sucursal a propósito** (sirve para comparar entre empresas), misma asimetría ya documentada para el modo "Por Empresa" de Evolución. El tile de anomalías emite el pseudo-filtro `periodoActual`, que `renderAnomalias` descarta antes de `aplicarFiltros` — sin eso filtraría por un campo que no existe en la instancia y mostraría cero filas.
  - **"Requiere atención" se acotó al período en pantalla (2026-08-27).** Era la única sección de la pestaña que recibía `instances` sin filtrar por período mientras el resto (KPI, delta, tiles, distribución, ranking) ya trabajaba sobre la ventana activa. Consecuencia real: una vez cerrado el mes, las Diario/Semanal/Quincenal/Mensual vencidas ahí ya no se ejecutan nunca, pero seguían encabezando la lista porque el primer criterio de orden es *mayor* días de atraso — empujando fuera del tope de 10 justo lo que todavía se puede hacer. Medido contra el fixture de ~1670 instancias: el atraso máximo listado pasó de 235 días (enero) a 23 (agosto), y las vencidas por fila de 9-10 a 1-2. `requiereAtencion` (`metrics.js`) **no se tocó** — sigue siendo pura y recibe el conjunto que le den; el cambio es de una línea en `renderEjecutivo`.
    - **Usa `filtrarPorVentanaSinFrecuencia`, no `filtrarPorVentana`** — misma asimetría deliberada ya documentada para las tools operativas del chat (`listar_instancias`, anomalías): la sección responde "qué hay que hacer", no un porcentaje. Con filtro de frecuencia, una Mensual que vence dentro de la quincena en pantalla desaparecería de la lista aunque todavía se pueda ejecutar. Hay un test que falla si alguien lo "corrige" a `filtrarPorVentana`.
    - **Consecuencia aceptada:** con la ventana en "Hoy" la sección queda casi siempre vacía (solo lo que vence ese día). El default del panel es `mes`, así que es el caso raro. La nota bajo el título ("Solo del período en pantalla") existe para que una sección vacía no se lea como "no hay nada atrasado" en vez de "no hay nada atrasado *en este período*".
    - **Segundo bloque "Arrastradas de baja frecuencia" + bug del tile (mismo día).** Acotar el bloque 1 al período dejó al descubierto un agujero preexistente: Trimestral/Cuatrimestral/Semestral/Anual son las únicas frecuencias que **no** mueren al cerrar el mes (siguen siendo ejecutables, y `archivar_no_ejecutadas.py` no las toca — su alcance son las cuatro cortas), pero la ventana `mes` las ubica por `start_date`, así que una **Semestral H1 vive en el balde de enero todo el semestre: no aparece ni en junio (el mes en que venció) ni en julio**. Y el tile "Baja frecuencia vencida" tampoco las mostraba: `tareasBajaFrecuencia` se queda con la instancia de `start_date` más reciente por tarea+sucursal, así que un Trimestral nunca ejecutado en Q1 queda tapado por el Q3 vigente en plazo — **medido contra el fixture, el tile decía 0 con 10 instancias vencidas sin cerrar**. O sea: una baja frecuencia vencida no la veía nadie en el panel. Fix: `bajaFrecuenciaVencida` (`metrics.js`, función nueva y pura) lista toda vencida sin cerrar de esas cuatro frecuencias, de cualquier período del año, una fila **por instancia** (no por tarea+sucursal) y con el `periodo` en la fila — es lo único que explica por qué una tarea aparece fuera del período en pantalla. Alimenta el bloque 2 y el tile, que ahora cuentan lo mismo.
      - **`tareasBajaFrecuencia` NO se tocó:** el kanban de baja frecuencia del Resumen responde otra pregunta (estado actual de cada tarea, por columna) y su regla de "la instancia más reciente" es correcta ahí. Son dos preguntas distintas, dos funciones.
      - **La deduplicación entre los dos bloques se resuelve sola, sin tratar la ventana `anio` como caso especial:** `bajaFrecuenciaVencida` recibe `excluir` con las claves naturales ya listadas en el bloque del período. En `anio` la baja frecuencia entra toda al bloque 1, así que el bloque 2 queda vacío y el tile en 0 — mismo comportamiento que ya tenía `FRECUENCIAS_BAJA_ANIO` (set vacío), pero emergente en vez de hardcodeado. Verificado contra el fixture: `mes` → tile 10 + bloque de 10 filas; `anio` → tile 0, sin bloque.
      - **`claveNatural`** (`metrics.js`) es `(empresa, sucursal, cod, periodo)` — la misma clave natural con la que `purgar_instancias_antiguas.py` deduplica en Upstash. El snapshot no trae el `task_id` de ClickUp, así que es la única identidad estable que tiene el panel.
  - **Auto-refresh del navegador** (`panel/js/vivo.js`): revalida `/api/snapshot` cada 5 min y al volver el foco a la pestaña. **No cambia el cron:** `panel_snapshot.yml` sigue corriendo cada 3 horas con el mismo script, y `/api/snapshot` solo lee la clave de Upstash — cero requests extra a ClickUp. Si la revalidación falla, conserva el snapshot en memoria sin mostrar error bloqueante (un panel con datos de hace 20 minutos es mejor que un panel vacío); el único síntoma es el indicador de frescura, que ahora se recalcula cada 60 s — antes se calculaba una sola vez al cargar, así que un panel abierto hacía cuatro horas seguía diciendo "hace 2 min".
  - **Tema claro/oscuro/sistema** (`panel/js/tema.js`, persistido en `localStorage`, aplicado también en la pantalla de login): `"sistema"` **no** estampa `data-theme` a propósito, para que el `@media (prefers-color-scheme: dark)` que ya existía siga actuando. **La paleta oscura queda duplicada** (en el `@media` y en `:root[data-theme="oscuro"]`) y la clara redeclarada en `:root[data-theme="claro"]` — necesario porque una `@media` no se puede reusar como selector, y sin el bloque de claro explícito elegir "claro" con el sistema en oscuro no hacía nada visible. **Si se cambia un color de la paleta oscura hay que cambiarlo en los dos lugares** (está comentado en el CSS).
  - **Paleta de comandos `Ctrl+K`** (`panel/js/atajos.js`) y atajos `1-6` / `←→` / `/` / `Esc` / `?` (con diálogo de ayuda). El índice de sucursales se agrupa por **empresa+sucursal**, no solo sucursal: `MATRIZ` la comparten 14 empresas en el Excel real, así que elegir una sucursal aplica su empresa junto con ella. Los atajos se ignoran con el foco en un input (salvo `Esc` y `Ctrl+K`) para no robarle teclas a los buscadores ni al chat.
  - **Escala tipográfica en tokens y contenedor de ancho máximo** (`styles.css`): las 31 declaraciones `font-size` sueltas (9 tamaños distintos) pasaron a 7 tokens `--txt-*`, con corrimientos de hasta 0,075rem — normalización deliberada. El contenido tiene tope de 1600px centrado; el flex y el padding horizontal de `#tabs` y `#app-header` pasaron a un contenedor interno, y en el caso de `#tabs` ese contenedor (`.tabs-lista`) es el **nuevo `offsetParent` de `#tabs-indicador`**, por eso lleva `position: relative` — si el indicador aparece pegado al borde izquierdo de la pantalla, es que ese `relative` se perdió. Los tokens `--sp-*` de espaciado están definidos pero **el espaciado existente no se reescribió en masa**, a diferencia de lo que pedía el plan: 500 líneas de CSS que funciona, con riesgo de regresiones no verificables sin navegador y sin ganancia real.
  - **Tooltips accesibles y vista imprimible:** el tooltip era hover-only con `white-space: nowrap` (invisible en touch y con teclado, cortado fuera de pantalla si el texto era largo); ahora dispara también en `:focus-visible` y con un tap (handler de `pointerdown` que ignora `pointerType === "mouse"`), y hace wrap con tope de 260px. El bloque `@media print` fuerza la paleta clara, expande las tablas (sin scroll interno), oculta el chrome e imprime un encabezado con empresa, sucursal y período — una copia impresa sin ese contexto no sirve como respaldo de auditoría. En el heatmap de Evolución la celda pasa a borde negro con el número, porque el color de fondo no sobrevive al blanco y negro.
  - **El CSV ahora exporta la vista filtrada** ("Descargar vista": filtros globales + período activo), con un botón aparte para el dataset completo ("Todo el año", nombre de archivo idéntico al de antes). Antes el único botón bajaba siempre `state.snapshot.instances` completo ignorando los filtros, así que el archivo no coincidía con lo que el usuario veía. El alcance va en el nombre del archivo, normalizado porque Windows rechaza `\ / : * ? " < > |` y el CSV se abre en Excel.
  - **QA local:** `cd panel && npm run fixture && npm run dev` levanta el panel en `http://localhost:4321` contra un snapshot sintético de ~1670 instancias (`panel/dev-server.mjs`, `panel/fixtures/generar-demo.mjs`; el JSON generado está en `.gitignore`). Cubre las 9 frecuencias, 4 empresas, sucursales con nombre repetido entre empresas, los 4 estados de período y un criterio con `<`, `>`, `&` y `"` como guard contra regresiones de `escapeHtml`. **El login del `dev-server` acepta cualquier contraseña: es solo para desarrollo local, nunca se despliega** (Vercel sirve `panel/` como estático y las funciones reales viven en `panel/api/*.py`, que sí validan `PANEL_PASSWORD`).
- **Completado del encabezado (2026-08-21):** el commit `48af2db` reestructuró el HTML del encabezado y no escribió el CSS ni el JS que ese HTML necesitaba — quedaron cinco clases sin ninguna regla (`.header-fila`, `.header-fila-titulo`, `.header-acciones`, `.header-subtitulo`, `.btn-icono`), el botón `?` sin listener y dos comportamientos incompletos. Arreglado en `557c902` y `a64d9a8`. Las decisiones que conviene no "corregir" creyendo que son olvidos:
  - **El encabezado son dos filas, no tres, a propósito:** es `sticky` y `#tabs` se cuelga de `--header-height`, así que cada fila que se agregue le come alto útil a la tabla en **todo** scroll. La fila 1 tiene lo que no cambia la vista (identidad, descargas, tema, ayuda) y la fila 2 lo que sí (filtros + ventana de tiempo). Las acciones se alinean con `margin-left: auto` y no con `justify-content: space-between`: si el título envuelve en una pantalla angosta, así siguen pegadas a la derecha en vez de repartirse solas.
  - **`.btn-icono` y `.btn-descarga` se dibujan con velos blancos (`rgba(255,255,255,…)`) y no con `--color-borde`:** viven sobre `--color-acento`, donde ese token no se ve (en tema oscuro queda más oscuro que el fondo del propio botón). Mismo criterio que ya usaba `.btn-descarga--secundario`.
  - **`--alto-control` (32px) es el alto único de todo control del encabezado** (selects, inputs de fecha/mes/año, nav de período, toggle, descargas, íconos). Antes cada uno lo derivaba de su propio padding y había tres alturas distintas en la misma fila.
  - **`Esc` limpia empresa, sucursal y el drill-down, pero NO el período ni la ventana, a propósito** (`hayFiltrosActivos`/`limpiarFiltros` en `app.js`): el período es el recorte de tiempo de la vista, no un filtro, y no tiene chip removible en el encabezado — volver a "hoy" con `Esc` sería una sorpresa, no un atajo. Antes `Esc` solo limpiaba el drill-down, así que con una empresa elegida en el dropdown no hacía nada (el caso más común).
  - **`#periodo-etiqueta` se oculta solo en la ventana de un día:** ahí el control de fecha ya *es* el período exacto y no hay rango que agregar. En las otras cinco muestra `etiquetaPeriodo · rangoPeriodoTexto` (ej. `2da Quincena de agosto 2026 · 16/08 – 31/08/2026`), porque el control de ancla muestra una fecha suelta o un mes que no dicen qué período está activo. `rangoPeriodoTexto` (`render.js`) no calcula calendario propio: delega en `rangoCalendario` (`metrics.js`), la misma función con la que el panel decide qué instancias entran en cada ventana, para que la etiqueta no pueda desincronizarse de los números que muestra.
  - **⚠️ `etiquetaPeriodo("semana", …)` usa el año CALENDARIO del lunes, no el año ISO** — el detalle más fácil de romper de buena fe. Replica `period_label()` de `renovar_tareas.py` (`period_start.year`), así que el lunes 29/12/2025 es `Semana 1 2025` aunque su año ISO sea 2026. Usar el año ISO (lo natural de escribir) haría que la etiqueta del panel discrepe del **nombre real de la tarea en ClickUp** justo en el cambio de año. `numeroSemanaIso` se verificó contra `isocalendar()` de Python en los 156 lunes de 2025-2027, sin discrepancias; los casos de borde quedaron como tests en `render.test.js`.
  - **Ninguna de las funciones `wire*` de `app.js` tiene test:** el panel no tiene harness de DOM (no hay jsdom), así que los tests cubren solo funciones puras. Los tres bugs de wiring de este arreglo (botón sin listener, atributo `hidden` que nadie saca, alcance de `Esc`) son invisibles para `npm test` y solo se detectan mirando el panel en `npm run dev`.
- **Filtro de sucursal con selección múltiple (2026-09-02):** el `<select>` de valor único pasó a un dropdown propio de checkboxes (`#filtro-sucursal`, cableado por `wireFiltroSucursal` en `app.js`), y `state.sucursal` pasó a **`state.sucursales`** (array; `[]` = todas). Spec: `docs/superpowers/specs/2026-09-02-multiselect-sucursal-design.md`, plan: `docs/superpowers/plans/2026-09-02-multiselect-sucursal.md`.
  - **El renombre a plural es deliberado, no cosmético:** con el nombre en singular, los 12 `state.sucursal !== "todas"` de `app.js` seguirían evaluando a `true` con un array adentro (un array nunca es `!== "todas"`) y después `i.sucursal !== state.sucursal` también, dejando el panel en **cero filas sin ningún error en consola**. Con el nombre nuevo, cualquier consumidor sin migrar falla ruidoso.
  - **La clave del hash sigue en singular y repetida** (`sucursal=A&sucursal=B`), igual que `fa`: un nombre con coma sobrevive el round-trip, y los links ya compartidos con `sucursal=CDE` se leen como `["CDE"]` sin código de compatibilidad. No renombrarla a plural ni unirla por coma.
  - **La semántica del filtro no cambió:** sigue matcheando por *nombre* de sucursal, no por el par empresa+sucursal. Con empresa = "todas", elegir `MATRIZ` trae las 14 empresas que comparten ese nombre — igual que antes con una sola sucursal elegida.
  - **Al cambiar de empresa la selección se VACÍA** (`wireFiltros`), rompiendo a propósito la herencia del `<select>` viejo, que conservaba la sucursal si su nombre existía en la empresa nueva. CDE de APOLO no es CDE de DUCHEFF: son sucursales distintas que comparten nombre (`MATRIZ` la comparten 14 empresas del Excel, así que el caso es el común, no el raro). Intersecar dejaba una selección parcial y arbitraria —de 3 elegidas sobrevivían las 2 que por casualidad se llamaban igual— y como el botón solo dice "2 sucursales", era fácil leer los números creyendo que eran de toda la empresa nueva. Detectado en QA con datos reales, no por revisión de código.
  - **`validarContraSnapshot` sí filtra en vez de vaciar**, y es el caso opuesto a propósito: un link trae una selección pedida explícitamente *para esa empresa*, así que descartar los nombres inexistentes y conservar los válidos es lo correcto (un link con 3 sucursales donde una fue renombrada en ClickUp conserva las 2 válidas).
  - **`poblarSucursales` reconstruye la lista; `sincronizarFiltroSucursal` decide qué queda tildado** (etiqueta del botón **y** estado de cada checkbox). La división importa: reconstruir la lista en cada tilde destruiría el foco del checkbox recién tildado, y sincronizar solo la etiqueta dejaba los checkboxes desactualizados en todo camino que cambia `state.sucursales` **sin pasar por el dropdown** — quitar un chip, `Esc`, la paleta `Ctrl+K`, el drill de Evolución. Ese bug existió y se corrigió en el mismo cambio; ningún test lo habría visto.
  - **El buscador del dropdown solo oculta filas.** Una sucursal ya tildada que no matchee el término sigue seleccionada y sigue visible como chip: buscar nunca cambia el filtro aplicado. `.multiselect-opcion[hidden]` y `.multiselect-panel[hidden]` necesitan su regla explícita de `display: none` — los estilos de autor le ganan siempre al default del atributo `hidden` (el mismo bug que tuvo `.skeleton`).
  - **`Esc` con el dropdown abierto lo cierra y detiene la propagación**, para no caer en `limpiarFiltros` (el handler global) y borrar todos los filtros de un saque.
  - **Chat:** el schema de las tools **no cambió** — el modelo sigue mandando `sucursal` como string. El array lo produce solo `aplicarVista` (`chat.js`) al inyectar la vista, y el closure de vista manda `sucursales` (plural) y nada más: dos campos diciendo lo mismo es cómo se desincronizan. `_describir_vista` (`chat.py`) lista hasta 10 nombres + "y N más": con empresa = "todas" la selección puede pasar de 100 y eso inflaría el system prompt.
  - **`aplicarVista` inyecta `args.sucursal` en TODAS las tools, y hay tres sitios que resuelven ese argumento, no uno** — con un array, `normalizar(["CDE","VE"])` da `"cde,ve"` y la tool devuelve un "no encontré" contra un nombre inventado. `porEmpresaSucursalArea` y `get_historico` (este último contra `historico`, no contra `instances`) **soportan** la lista vía el helper `resolverSucursales(universo, valor)`; `get_evolucion` con `campo='sector_lista'` **la rechaza** con un error legible, porque ese nivel es de una sola sucursal por definición (igual que el modo "Por Sector" de la pestaña Evolución). Invariante para cualquier tool nueva que filtre por sucursal: `grep -n 'resolverNombre([^)]*args\.sucursal' panel/js/chat.js` debe seguir sin devolver nada.
  - **Dos bugs encontrados en el QA del chat (2026-09-02), ninguno detectable por tests:**
    - **La guarda de `sector_lista` no es la restricción que ataja el caso real.** Rechaza el *array* inyectado, pero el modelo la esquiva mandando **una** sucursal explícita (lo explícito le gana a `aplicarVista`), así que con CDE+VE en pantalla respondía la evolución por sector **solo de CDE**, y repreguntando le decía al usuario que seleccionara VE en el panel — una consulta que la propia tool podía hacer. La guarda de código quedó (cubre la inyección), y se sumó al system prompt: con varias sucursales elegidas, **una llamada por sucursal si son 3 o menos, y preguntar cuál si son más**. El tope no es estético: `MAX_VUELTAS` es 6 (`chat.js`) y NEOMARKET SA tiene 27 sucursales, así que "una por sucursal" sin límite agota el loop sin respuesta final. Hay dos tests en `tests/test_panel_chat.py` que fallan si esa instrucción o su tope desaparecen del prompt.
    - **El chip de la tarjeta de resumen mostraba la fecha ancla cruda** (`"2026-08-01"`) en toda ventana que no fuera de un día: una consulta por todo agosto o por todo el año se leía como un solo día. `etiquetaResumen` (`chat.js`) tenía su propia tabla de etiquetas que solo cubría semana/quincena/trimestre. Ahora delega en **`etiquetaPeriodo`**, la misma función con la que el encabezado del panel nombra el período — mismo criterio que `rangoPeriodoTexto` delegando en `rangoCalendario`, para que el chip del chat no pueda decir un período distinto del que se ve en pantalla. Cambió la redacción de las etiquetas ya existentes (`"semana del 2026-08-10"` → `"Semana 33 2026"`), y hay un test que compara las 6 ventanas contra `etiquetaPeriodo`.
  - **Bug corregido (2026-09-02, QA en producción): con el panel en "Año" el chat seguía respondiendo del MES.** Es la misma familia que el bug del 2026-08-21 —el chat contestando sobre otro período que el que se ve— entrando por otra puerta. El modelo manda `mes`+`anio` explícitos (era la única forma que las tools tenían de pedir un mes), y `sinPeriodo` trataba eso como intención deliberada, así que la ventana del panel **no se inyectaba nunca**; al cambiar la ventana en pantalla, el modelo repetía el mes de los turnos anteriores del historial y los args quedaban **idénticos**. Medido: con el panel en Mes y en Año, `aplicarVista({mes:9, anio:2026})` devolvía exactamente lo mismo.
    - **Fix en código, no en el prompt** (misma lección del 2026-08-21: "copiar los filtros es mecánico, así que lo hace el código"): un `mes` **sin `ventana`** cuando el panel no está en `mes` se descarta y gana el período del panel. La regla es **"ante la duda, el número coincide con la pantalla"** — los args solos no permiten distinguir "el usuario pidió septiembre" de "copié el mes del turno anterior", y de las dos lecturas la menos engañosa es la que coincide con lo que el usuario está mirando.
    - **Para pedir a propósito otro período, el modelo manda `ventana` explícita junto con el mes** (`ventana='mes'` + `mes=7`) — `ventanaEfectiva` ya la respetaba, no hubo que tocar el filtrado. Lo enseña el bloque de vista, con un test que falla si esa instrucción desaparece. **Riesgo residual:** si el modelo no manda `ventana` al pedir un mes distinto mientras el panel está en Año, se responde el año — el número sigue coincidiendo con la pantalla, que es el modo de falla elegido.
    - Un `anio` suelto **no** necesita nada de esto (`sinPeriodo` no lo mira, ya tomaba la ventana del panel), y una `fecha` suelta sigue siendo un día puntual a propósito.
  - **Bug corregido (2026-09-02, mismo QA): el chip de la tarjeta decía `"9/2026"`.** El fix de la etiqueta del día anterior solo cubrió la rama `ventana`+`fecha`, que es la que se da cuando el período se **inyecta**; el camino real es el otro — el modelo manda `mes`+`anio`, y ahí caía al crudo `${mes}/${anio}`. Ahora esa rama también pasa por `etiquetaPeriodo` (armando una fecha ancla dentro del mes/año), así que dice "Septiembre 2026" y "Año 2026". Cambió la redacción de dos tests que afirmaban el formato viejo.
  - **Bug corregido (2026-09-02, mismo QA): pedir otro mes a propósito respondía bien pero el chip decía el mes del panel.** Preguntado "¿y en julio?" con el panel en Año, la respuesta y los números eran de julio y el chip decía "Septiembre 2026". La rama que completa el ancla ("ventana de rango sin su fecha") disparaba también con `ventana='mes'`, donde el ancla **no** hace falta —`mes`+`anio` ya determinan el período—, así que se colaba la fecha del panel en una consulta que decía `mes=7`, y la etiqueta prefiere `fecha` sobre `mes`. Es el mismo riesgo que ya estaba documentado para el camino sin ventana ("un `mes` explícito NO recibe `fecha`"), que no cubría este. **La wrongness era preexistente**, no del fix de la etiqueta: antes el chip mostraba el crudo `"2026-09-02"` ahí, igual de equivocado pero menos autoritario que un nombre de mes. Fix: `traePeriodoPropio(args)` — el ancla se inyecta solo si la ventana no trae su propio parámetro (`ventana='anio'` sin `anio`, `'mes'` sin `mes`, y las cuatro de rango, que no tienen de dónde derivarlo).
  - **Lo que quedó sin resolver, a propósito:** una pregunta que se sale del filtro de sucursal del panel ("¿y las demás sucursales?") puede agotar `MAX_VUELTAS` y terminar en "No pude completar la respuesta" — ese mensaje sale **solo** de ahí, no de la cuota de Gemini (que tiene el suyo) ni de una excepción. Sospecha razonable pero **no verificada**: las primeras llamadas se van con las sucursales del panel inyectadas, dan un resultado que no sirve, y el modelo gasta vueltas corrigiendo. Reintentar la misma pregunta funciona porque el historial ya trae esos resultados. Si se vuelve frecuente, mirar los logs de la función antes de subir `MAX_VUELTAS`.
  - **Sin cobertura automática:** todo el wiring del dropdown (abrir/cerrar, `Esc`, foco entre tildes, intersección al cambiar de empresa) es invisible para `npm test` — mismo límite ya documentado para las funciones `wire*`. Se verifica a mano con `cd panel && npm run fixture && npm run dev`.
- **Chat de IA (2026-08-06):** widget flotante (`panel/js/chat.js`, visible en las 6 pestañas) que responde preguntas sobre los datos del snapshot y preguntas de ayuda sobre el panel. Arquitectura: `panel/api/chat.py` es un proxy stateless hacia la API de Gemini (Google, capa gratis, `generateContent` con `functionDeclarations`) — nunca toca los datos de auditoría. Las "tools" que Gemini puede invocar (`get_cumplimiento`, `get_desglose`, `get_anomalias`, `get_evolucion`, `listar_valores`) se ejecutan en el **navegador** contra `state.snapshot.instances`, reusando tal cual las funciones de `panel/js/metrics.js` (sin duplicar lógica de agregación en Python) — el modelo nunca ve el detalle crudo de instancias, solo los agregados chicos que cada tool devuelve. El wire format entre `chat.js` y `chat.py` es el shape nativo de Gemini (`{role, parts}`) tal cual, sin capa de traducción propia — más simple y con menos superficie de bugs que un formato custom. Sin persistencia de conversación (se pierde al recargar). Tope de 6 idas y vueltas tool-call↔resultado por pregunta (`MAX_VUELTAS` en `chat.js`).
  - **Decisión de costo/proveedor (2026-08-06):** se eligió Gemini API en su capa gratis (no Anthropic) porque todavía no existe una cuenta de facturación por API para la empresa. Riesgo aceptado a propósito: en el free tier de Gemini, el contenido (preguntas + datos de auditoría que pasan por el chat) se usa por Google para mejorar sus productos — a diferencia de un tier pago. Si en el futuro se contrata un tier pago (de Gemini o de otro proveedor), el cambio es solo de configuración (API key + nombre de modelo en `chat.py`), no de arquitectura.
  - Spec completo: `docs/superpowers/specs/2026-08-06-chat-ia-panel-design.md`, plan: `docs/superpowers/plans/2026-08-06-chat-ia-panel.md`.
  - **Modelo en uso:** `gemini-3.6-flash` (constante `GEMINI_MODEL` en `chat.py`) — `gemini-2.5-flash` (el elegido originalmente) empezó a devolver 404 "no longer available to new users" en la cuenta de Google AI Studio usada por este proyecto. Los IDs de modelo de Gemini quedan obsoletos con el tiempo; si el chat empieza a fallar con 404, revisar el log de error (ver bullet de logging abajo) y actualizar `GEMINI_MODEL` al Flash estable vigente.
  - **Límite real del free tier:** ~20 requests en una ventana corta (el 429 real devuelto trae `retry-after` en segundos). Como cada pregunta puede disparar hasta `MAX_VUELTAS` (6) llamadas internas a Gemini, una sesión de prueba con varias preguntas seguidas agota la cuota rápido. `chat.py` distingue este caso (`status == 429`) y le muestra al usuario un mensaje específico ("se alcanzó el límite, esperá un minuto") en vez del genérico de error.
  - **Logging del error real:** el mensaje genérico de fallo ("No pude responder...") es intencional para el usuario final, pero oculta la causa — `chat.py` imprime a stderr el tipo de excepción, status code, reason y body de Gemini antes de devolver el mensaje genérico, visible en la terminal de `vercel dev` o en los logs de función de Vercel. La API key va como header `x-goog-api-key`, nunca como query param — un query param queda incluido en la URL que `requests` expone en el mensaje de cualquier `HTTPError`, y ese log se habría filtrado a los logs de Vercel en texto plano (encontrado por la revisión de seguridad automática de un commit).
  - **Incidente (2026-08-06): variables de entorno del proyecto no cargadas para el ambiente Development de Vercel.** `vercel dev` local crasheaba con `KeyError` en `login.py`/`snapshot.py`/`chat.py` (archivos preexistentes, no solo el chat) porque las 5 variables (`PANEL_PASSWORD`, `PANEL_SESSION_SECRET`, `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN`, `GEMINI_API_KEY`) solo estaban cargadas en Vercel para Production/Preview, nunca para Development — confirmado con `vercel env ls`. Se cargaron para Development también (mismo valor real para las de Upstash, un `PANEL_SESSION_SECRET` nuevo generado al azar ya que no necesita coincidir entre ambientes, y un `PANEL_PASSWORD` de desarrollo elegido para esta cuenta). El `panel/.env.local` viejo (previo a este incidente) tenía la mayoría de estos valores vacíos (`""`) — no confiar en ese archivo sin verificar contenido; la fuente de verdad es `vercel env ls` / `vercel pull`.
  - **Bug corregido (2026-08-07): preguntar por "hoy" devolvía el acumulado del año.** Las tools (`get_cumplimiento`, `get_desglose`, `get_anomalias`) y el filtro subyacente (`filtrarInstanciasParaVentana`/`filtrarInstanciasPorFecha` en `panel/js/metrics.js`) solo soportaban granularidad `mes` o `anio` — no existía ningún parámetro para un día puntual. Al preguntar "cómo va la ejecución de tareas hoy en NEOMARKET SA", Gemini no tenía forma de expresar "hoy", así que cayó en el default de `instanciasFiltradas` (`ventana ?? (mes != null ? "mes" : "anio")` → `anio` al no venir `mes`) y respondió con el % acumulado del año completo (40%, 571/1.419) en vez del día. Fix: se agregó `filtrarInstanciasPorDia(instances, fecha)` (`panel/js/metrics.js`), que filtra por `due_date` en el día exacto (no por `start_date` — Diario tiene `due_date == start_date`, y para el resto de las frecuencias captura las que justo vencen ese día, la lectura natural de "cómo van las tareas de hoy"). `instanciasFiltradas` (`panel/js/chat.js`) ahora prioriza un parámetro `fecha` (YYYY-MM-DD) sobre ventana/mes/anio si viene presente. Las 3 tools que aceptan filtro de fecha (`get_cumplimiento`, `get_desglose`, `get_anomalias`) declaran el nuevo parámetro `fecha` en su schema (`panel/api/chat.py`), y el system prompt instruye a Gemini a usarlo para preguntas de "hoy" o un día puntual, usando la fecha de "hoy" ya inyectada en el prompt.
  - **Mismo bug, extendido a "semana"/"quincena" (2026-08-07):** el fix de "hoy" arriba no cubría preguntas por un rango de días ("esta semana", "esta quincena") — el `ventana` enum seguía sin esas opciones, así que hubieran caído en el mismo default de `mes`/`anio` que el bug original. Se agregaron `filtrarInstanciasPorRango(instances, desde, hasta)`, `rangoSemana(fecha)` y `rangoQuincena(fecha)` (`panel/js/metrics.js`) — mismas definiciones que ya usa `period_label()`/`generate_periods()` en `renovar_tareas.py` (semana ISO lunes-domingo vía `isocalendar()[1]`; quincena día 1-15 o 16-fin de mes), para que el rango coincida con cómo ClickUp ya agrupa esos períodos. `instanciasFiltradas` (`panel/js/chat.js`) ahora acepta `ventana: "semana"|"quincena"` con `fecha` como ancla obligatoria (el día dentro de la semana/quincena a calcular) y filtra por rango de `due_date` en vez de por mes/año. `get_cumplimiento`/`get_desglose` extendieron su enum de `ventana` con estas dos opciones; `get_anomalias` (que no tenía `ventana` en absoluto) también las agregó, ya que sufría el mismo problema. El system prompt instruye a Gemini a mandar `ventana` + `fecha` juntos para estas preguntas y a nunca calcular el rango de fechas por su cuenta.
  - **2 bugs mas encontrados en revisión sistemática posterior (2026-08-07), sin relación directa con "hoy"/semana/quincena pero de la misma familia (parámetro faltante → resultado vacío en silencio, en vez de error):**
    1. **`ventana='semana'/'quincena'` sin `fecha` (o con `fecha` mal formada) devolvía `{esperadas:0, cumplidas:0, porcentaje:null}` en silencio** en vez de avisar que faltaba el dato — mismo patrón que el bug de `get_anomalias` sin `mes` de 2026-07-XX (ver comentario histórico en el código de `instanciasFiltradas`). Fix: `requerirFecha(fecha, motivo)` (`panel/js/chat.js`) valida formato `YYYY-MM-DD` con `FECHA_RE` y lanza una excepción legible -- `ejecutarTool` ya la atrapa y la devuelve como `{error: ...}`, y el system prompt (`chat.py`) le indica a Gemini que ante cualquier `{error: ...}` le pida aclaración al usuario en vez de seguir como si hubiera funcionado.
    2. **Varias empresas comparten nombre de sucursal** (confirmado contra `ci_clickup.xlsx`: `MATRIZ` la tienen 14 empresas, `CDE` 3, `VE` 2) **— filtrar solo por `sucursal` sin `empresa` mezclaba sus datos en un solo número, y `get_evolucion` con `campo='sucursal'` ni siquiera tenía forma de especificar la empresa.** Fix: `porEmpresaSucursalArea` (`panel/js/chat.js`) detecta la ambigüedad contra los datos reales ya filtrados (no una lista hardcodeada, para no desactualizarse si el Excel cambia) y lanza un error listando las empresas candidatas cuando hace falta desambiguar -- una sucursal sin colisión real sigue funcionando sin pedir la empresa. Mismo criterio para agrupar TODAS las sucursales a la vez (`get_desglose`/`get_atraso`/`get_evolucion` con `campo='sucursal'`): `clavesConVariasEmpresas`/`requerirSucursalSinAmbiguedad` (`panel/js/chat.js`) lanza error solo si el subconjunto filtrado realmente mezclaría empresas -- no exige `empresa` a ciegas como la primera versión de este fix. Ambos schemas se actualizaron en `panel/api/chat.py`.
  - **Cobertura del chat ampliada de 5 a 9 tools tras revisión sistemática (2026-08-07), a pedido explícito del usuario ("¿estamos cubriendo todas las posibles preguntas?").** Comparando las 5 tools originales contra todo lo que expone `panel/js/metrics.js` y contra las 5 pestañas reales de la UI, se encontraron gaps donde el chat solo podía dar agregados (%, conteos) pero ninguna pregunta operativa puntual tenía respuesta. Fixes, todos en `panel/js/chat.js` (`TOOL_DISPATCH`) + `panel/api/chat.py` (`TOOLS`/system prompt), sin cambios de lógica en `metrics.js` salvo `filtrarHistoricoPorFecha` (nueva):
    - **`listar_instancias`** (nueva tool): responde "¿QUÉ tareas puntuales están vencidas/pendientes/al día?" -- ninguna tool devolvía antes una lista de tareas concretas (nombre, sucursal, responsable, estado), solo agregados o, como mucho, filas de *anomalías*. Reusa `instanciasFiltradas` + `estadoPeriodo`/`diasAtraso` de `metrics.js`; cap de 30 filas + `total` real, mismo patrón que `get_anomalias`; filtro opcional por `estado` (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`).
    - **Filtro por `responsable`** (auditor) agregado a `porEmpresaSucursalArea` (`chat.js`) -- antes ninguna tool podía responder "¿cuántas tareas tiene pendiente el auditor X?". Sumado a `get_cumplimiento`/`get_desglose`/`get_anomalias`/`get_atraso`/`listar_instancias`; `get_desglose` también admite `campo='responsable'` para desglosar % por auditor (ya lo hace la UI real, pestaña Desglose).
    - **`get_historico`** (nueva tool) + **`get_atraso`** (nueva tool, envuelve `agruparYCalcularAtraso`) + **`get_ranking_anomalias`** (nueva tool, envuelve `rankingAnomalias` sobre el TOTAL real de anomalías, no las 30 que cap ea `get_anomalias` -- evita que el modelo cuente mal si hay más de 30). La pestaña Histórico usa un array `historico` separado de `instances` en el snapshot (`generar_snapshot_panel.py:build_snapshot`) que **nunca llegaba al chat**: `app.js` solo pasaba `state.snapshot.instances` a `initChat`. Fix: `initChat(obtenerInstances, obtenerHistorico)` (`chat.js`) acepta un segundo closure; `ejecutarTool(instances, name, args, historico)` lo recibe como cuarto parámetro (default `[]`, no rompe las ~180 llamadas existentes que no lo pasan); `app.js` ahora llama `initChat(() => state.snapshot.instances, () => state.snapshot.historico || [])`.
    - **`get_desglose` ahora admite `campo='sucursal'`** (antes solo `area`/`frecuencia`/`cod`) con el mismo guard de ambigüedad que `get_evolucion`.
    - Arreglos chicos: `get_anomalias` ahora incluye `comentario` y `responsable` en cada fila resumida (antes los descartaba al desestructurar aunque el dato ya estaba ahí); `listar_valores(campo='sucursal', empresa=X)` ahora acota a las sucursales de esa empresa (reusa `sucursalesDeEmpresa` de `metrics.js`) en vez de mezclar siempre las de todas las empresas -- sin `empresa` sigue devolviendo la lista completa, sin romper el uso anterior.
    - Gap identificado y **descartado a propósito**: el campo `tipo` (tipo de tarea, del Excel) no es filtrable/agrupable en ninguna tool -- no se usa en ningún tab real de la UI tampoco (solo aparece en la exportación CSV), así que no se agregó.
  - **`get_evolucion` ampliada a 4 niveles (2026-08-07), al agregar los niveles Sector/Tarea a la pestaña Evolución (ver más arriba):** antes solo aceptaba `campo='empresa'|'sucursal'`, quedando desalineada de la UI real en cuanto esta ganó los niveles Sector/Tarea. Se agregó `campo='sector_lista'|'cod'` al enum de `panel/api/chat.py` y a `TOOL_DISPATCH.get_evolucion` (`panel/js/chat.js`). `sector_lista` exige **siempre** `empresa` + `sucursal` (no solo cuando hay ambigüedad real, a diferencia de `sucursal`): el mismo nombre de sector se repite entre sucursales de una misma empresa (ej. "SALA VENTA" en casi todas las sucursales de NEOMARKET SA), y agruparlo por sector solo tiene sentido dentro de UNA sucursal puntual -- igual que el modo "Por Sector" de la UI, que nunca lista sectores de más de una sucursal a la vez. `campo='cod'` no exige ningún filtro adicional, mismo criterio ya aceptado en `get_desglose`/`get_atraso` con ese campo (sin guard de ambigüedad ahí tampoco).

  - **Bug corregido (2026-08-10): nombres de empresa/sucursal/area/responsable exigian coincidencia EXACTA y devolvian 0 resultados en silencio si no matcheaban (ej. "Neomarket" no matcheaba "NEOMARKET SA"), y `get_cumplimiento` no servia para preguntas de "como va hoy" porque su % solo cuenta instancias ya resueltas.** Fix en dos partes, ambas en `panel/js/chat.js`/`panel/js/metrics.js`: (1) `resolverNombre` (`chat.js`) intenta match exacto y despues match parcial (`contains`, normalizado) antes de filtrar -- con una sola candidata la usa de forma transparente, con 0 o 2+ lanza un error explicito listando los valores reales en vez de un resultado vacio; se usa en `porEmpresaSucursalArea`, `requerirSucursalSinAmbiguedad`, `get_evolucion` (campo `sector_lista`) y `get_historico` (este ultimo resuelve contra el propio `historico`, no contra `instances`, para no romper el desacople ya existente entre ambos). (2) nueva funcion pura `resumenEstados` (`metrics.js`) devuelve el conteo por cada bucket de `estadoPeriodo` (`cumplida_a_tiempo`/`cumplida_tarde`/`en_plazo`/`vencida_abierta`) mas `total` -- `get_cumplimiento` la mezcla con `calcularCumplimiento`, y `get_desglose` con `campo='sucursal'` la agrega por fila, para que una pregunta de "como va hoy" tenga numeros reales aunque `porcentaje` salga `null` por no haber nada "resuelto" todavia. `calcularCumplimiento`/`agruparYCalcular` NO se modificaron (siguen devolviendo su shape original) para no afectar a sus consumidores reales (pestañas Resumen/Desglose) -- el merge ocurre solo dentro de los dispatchers de `chat.js`. **Corrección post-revisión final (mismo día):** `resolverNombre` resolvía inicialmente contra el subconjunto ya filtrado por ventana/fecha (`porEmpresaSucursalArea`/`requerirSucursalSinAmbiguedad` recibían el array recortado), así que una empresa real sin tareas en el período pedido (ej. cualquier consulta de un domingo) volvía a caer en el mismo error de "no encontrada" que el fix pretendía eliminar -- peor que el bug original, porque ahora afirma que la empresa no existe en vez de devolver ceros. Fix: ambas funciones reciben un tercer parámetro `universo` (default: su propio primer argumento, para no romper las llamadas que ya pasan el dataset completo) -- `instanciasFiltradas`/`get_desglose`/`get_atraso` lo pasan explícitamente como el `instances` sin filtrar, así la resolución de nombre siempre ve el dataset completo aunque el filtrado por período deje el resultado en cero filas. Mismo problema encontrado en `listar_valores(campo='sucursal', empresa=X)`, que delegaba en `sucursalesDeEmpresa` (`metrics.js`) con comparación exacta sin pasar por `resolverNombre` -- ahora resuelve el nombre de empresa primero.
  - **Tarjetas de resumen (chips) construidas por codigo, nunca por el modelo (2026-08-10):** el modelo de IA no puede garantizar un formato visual exacto en texto libre. `construirTarjetaResumen` (`chat.js`) inspecciona el resultado JSON de `get_cumplimiento`/`get_desglose(sucursal)` dentro de la vuelta de tool-calling y arma una fila por resultado; `tarjetaResumenAHtml` la renderiza como chips de color reusando las clases `.badge-cumplida_a_tiempo`/`.badge-en_plazo`/`.badge-vencida_abierta` ya existentes (mismos tokens de color que el resto del panel, sin paleta nueva). El texto del modelo se renderiza aparte con un Markdown-lite propio (`markdownLiteAHtml` -- negrita, listas, parrafos, sin tablas/links/codigo) en vez del `escapeHtml + <br>` anterior, que mostraba `**negrita**` y listas numeradas con la sintaxis literal. **Correcciones post-revisión final (mismo día):** `etiquetaResumen` etiquetaba una consulta con `ventana='semana'/'quincena'` con un solo día (el ancla de `fecha`) en vez del rango real -- ahora antepone "semana del"/"quincena del" cuando `ventana` viene presente. `construirTarjetaResumen` devolvía una tarjeta con `filas: []` para un `get_desglose(sucursal)` sin filas, renderizando una burbuja vacía -- ahora devuelve `null` en ese caso. El system prompt (`chat.py`) y la descripción de `get_desglose` no mencionaban que sus filas también traen el conteo por estado -- el modelo podía seguir leyendo `porcentaje` (posiblemente `null`) para preguntas de "cómo va hoy" por sucursal en vez de usar esos conteos; ambos textos se actualizaron para instruir lo mismo que ya aplica a `get_cumplimiento`.
  - **Bug corregido (2026-08-21): el chat respondía sobre un período distinto del que el panel tenía en pantalla, y además re-derivaba los números.** Preguntado "¿qué es el 62% que muestra la pestaña Ejecutivo?" respondió "1.487 cumplidas sobre 2.413 esperadas = 62%". El 62% real era el de la ventana `mes` (agosto 2026: **937/1514**, el default de `state.js`); el año completo daba **1487/2632 = 56%**; y el `2.413` no salía de ningún tool (`get_cumplimiento` había devuelto `esperadas: 2632, porcentaje: 56`) — el modelo acomodó las cifras para que cuadraran con el 62% que el usuario mencionó en la pregunta. Los chips (961/526/793/1145), que los arma el código, sí eran correctos para el año. Tres causas independientes, arregladas juntas:
    1. **El chat no sabía qué estaba viendo el panel.** `app.js` solo le pasaba datos (`initChat(instances, historico)`), nunca el estado de vista, así que caía en su default de año completo. Ahora `initChat` acepta un tercer closure con `{tab, ventana, fecha, empresa, sucursal}`, `chat.js` lo manda en cada pregunta (`body: {contents, vista}`) y `_describir_vista` (`chat.py`) lo inyecta al system prompt con la instrucción de usar esos mismos parámetros cuando la pregunta es sobre un número que el usuario ve en pantalla (un pedido explícito de otro período/empresa le gana a la vista activa). El campo es **opcional a propósito**: si no llega, el prompt queda como antes en vez de fallar. Los valores se validan contra whitelists (`_VENTANAS_VALIDAS`/`_TABS_VALIDAS`/`_FECHA_RE`) y los nombres se colapsan a una sola línea y se recortan a 80 chars — vienen del navegador y se interpolan en el system prompt, así que un salto de línea permitiría colar algo con forma de instrucción del sistema.
    2. **El chat tenía su propia copia del filtro de período y quedó desincronizada del rediseño del 2026-08-20.** `instanciasFiltradas` calculaba a mano el rango de semana/quincena y el día puntual, sin aplicar nunca `frecuenciasParaVentana`, y su enum de `ventana` no tenía `dia` ni `trimestre`. Medido contra el snapshot real: la quincena daba **60% en el panel y 67% en el chat** (el chat contaba las Mensuales que vencen el 31/08, que el panel excluye por la regla "el período completo tiene que caber en la ventana"), y `trimestre` no se podía pedir de ninguna forma. Ahora `instanciasFiltradas` delega en `filtrarPorVentana` — la misma función con la que el panel decide qué instancias entran en cada ventana — así que cualquier ventana nueva del panel llega sola. Verificado contra el snapshot completo: las 6 ventanas dan cumplidas/esperadas idénticas en las dos rutas.
    3. **`PESTANAS_PANEL` describía "EXACTAMENTE estas 5" pestañas**, sin Ejecutivo (que es la primera y la default), y el prompt no prohibía recalcular. Ahora son 6 con su contenido real, más la regla explícita de citar `porcentaje`/`cumplidas`/`esperadas` tal cual vienen del tool y de decir en voz alta cuando el número que menciona el usuario no coincide, en vez de acomodar cifras.
    - **Asimetría deliberada del filtro de frecuencia:** las tools de porcentaje (`get_cumplimiento`/`get_desglose`/`get_atraso`) usan `filtrarPorVentana`, con filtro de frecuencia, idéntico al panel; las operativas (`get_anomalias`/`get_ranking_anomalias`/`listar_instancias`) usan `filtrarPorVentanaSinFrecuencia`. Acotar "¿cuáles tareas vencen hoy?" a la frecuencia de la ventana esconderá una Mensual que vence justo ese día o una `S/necesidad` atrasada — `listar_instancias` del 31/08 devuelve 559 tareas Quincenales y Mensuales, que con el filtro de frecuencia habrían sido 0. `listar_instancias` cambió de camino en este fix; las anomalías ya usaban la variante sin frecuencia desde el 2026-07-20.
    - **Un `mes`/`anio` sin su propio parámetro devolvía cero filas en silencio** (el filtro compara el mes/año de la instancia contra `undefined`, que nunca matchea) y el modelo lo reportaba como si fuera un dato real. Ahora se deriva de la fecha ancla si vino (igual que en el panel, donde la fecha es la única fuente de verdad del período) y si no hay nada de dónde derivarlo es un error explícito — mismo criterio que el `requerirFecha` del 2026-08-07.
    - **Guards contra la próxima desincronización:** un test por cada una de las 6 ventanas compara `instanciasFiltradas` contra `filtrarPorVentana` (`chat.test.js`), y `tests/test_panel_chat.py` compara el enum de `ventana` de **todas** las tools contra `VENTANAS` leído directamente de `panel/js/state.js`, además de exigir que `PESTANAS_PANEL` mencione Ejecutivo y las 6. Suites: 400 tests JS + 365 pytest.
    - **Segunda vuelta (mismo día): pasarle la vista al system prompt no alcanzó — los filtros se aplican ahora en código.** Con el panel en NEOMARKET SA + ventana `mes` (**657/1211 = 54%**), preguntado "¿y el 54% que se ve ahora?", el modelo **recitó la vista correctamente** ("empresa NEOMARKET SA, ventana mes, fecha 2026-08-21") pero llamó a `get_cumplimiento` **sin `empresa`** — devolvió 62% (todas las empresas, 937/1514) y después especuló que el 54% "debe ser de una sucursal específica"; en la misma respuesta, el `get_desglose(campo='sucursal')` **sí** llevaba la empresa (los chips eran las 27 sucursales de NEOMARKET). O sea: copiar los filtros a cada llamada es mecánico y el modelo lo hace de forma inconsistente. Fix: `aplicarVista(args, vista)` (`chat.js`, función pura) rellena `empresa`/`sucursal`/`ventana`/`fecha` **en los argumentos de la tool** antes de ejecutarla, y `enviarPregunta` la aplica en cada vuelta del tool-calling. Reglas:
      - **Lo explícito del modelo siempre gana** — un `empresa: "APOLO IMPORT SA"` nunca se pisa.
      - **`"todas"` es el centinela de sin-filtro del panel** (`state.empresa` arranca en `"todas"`, no en vacío; `state.sucursales` es una lista y su sin-filtro es `[]` desde 2026-09-02 — esto rompía la primera versión de `_describir_vista`, que describía "empresa 'todas'" como si fuera un nombre). Y sirve de **opt-out explícito**: el modelo manda `empresa='todas'` para consultar a propósito fuera del filtro del panel ("¿y las demás empresas?").
      - **El período solo se inyecta si el modelo no acotó ninguno** (`ventana`, `mes` y `fecha` ausentes). Si mandó `ventana='anio'` explícito, se respeta. Si mandó una ventana de rango sin `fecha`, se completa con el ancla del panel en vez de fallar. **Un `mes` explícito NO recibe `fecha`**: agregarle una fecha ancla convertiría la consulta en un día puntual (`ventanaEfectiva` prioriza `fecha`), que es el bug que este mismo mecanismo vendría a arreglar.
      - **`campo='empresa'` (comparar empresas entre sí) queda exento de la inyección** — misma asimetría que el ranking del Ejecutivo y el modo "Por Empresa" de Evolución, que ignoran esos filtros a propósito. Verificado: `get_evolucion(campo='empresa')` sigue devolviendo las 15 empresas.
      - **Efecto colateral bueno:** `get_desglose`/`get_evolucion` con `campo='sucursal'` heredan la empresa del panel, así que ya no caen en el error de ambigüedad de `MATRIZ` (14 empresas la comparten) cuando el usuario obviamente estaba mirando una empresa puntual.
      - **Riesgo aceptado:** `get_historico` también hereda el filtro de empresa, así que una empresa sin ninguna tarea archivada ahora devuelve el error de "no encontré X en empresa" (resuelto contra el propio `historico`) en vez de mostrar el histórico de todas. Es más correcto que mezclar empresas, y el prompt ya instruye a pedir aclaración ante un `{error: ...}`.
    - **`filtros_aplicados` viaja con cada resultado de tool** (fuera de `result`, para no cambiarle el shape a ninguna tool ni romper sus ~190 tests): le dice al modelo con qué se consultó de verdad después de la inyección, así puede citarlo cuando el usuario pregunta por qué un número es el que es.
    - **La vista ahora incluye también `agruparPor`, el drill-down de Evolución y los chips de filtro de las tablas** (`filtro`, `anomaliasFiltros`), validados contra `AGRUPACIONES`/`MODOS_EVOLUCION` de `state.js` — el usuario pidió explícitamente que el chat sepa "qué pestaña y filtro están aplicados". Y el prompt ahora dice que **el bloque de vista llega actualizado en cada pregunta, no solo en la primera**: el modelo le había respondido al usuario que solo recibía el contexto "al inicio de la conversación" y que no podía saber si había cambiado de filtro — una descripción inventada de su propio wiring, que además desorientaba al usuario. Junto con eso se le prohíbe especular sobre el origen de un número que el usuario ve en pantalla.
    - **Descripciones de tools corregidas para no contradecir al código:** las cuatro que decían "si se omite `mes`, se asume `ventana=anio` automáticamente" ahora explican que omitir ventana/mes/fecha usa el período del panel y que para el año completo hay que mandar `ventana='anio'` explícito. Hay un test que falla si alguna descripción vuelve a prometer el default viejo.
    - **Lo que no se pudo verificar sin navegador:** el wiring nuevo (`initChat` → `body.vista` → `aplicarVista` en el loop de tool-calling) no tiene test — no hay harness de DOM (mismo límite ya documentado para las funciones `wire*` de `app.js`) y `panel/dev-server.mjs` **no proxea `/api/chat`**, así que el chat no funciona en `npm run dev` y la única forma de probar esto de punta a punta es `vercel dev` o el deploy.
- **Profundidad analítica (2026-09-03):** séptima pestaña, **Calidad** (`panel/js/calidad.js`), más un endurecimiento de Anomalías y Ejecutivo — motivado por números reales medidos contra el snapshot de producción, no hipotéticos: 53 tareas cerradas que declaran `CON ANOMALÍAS` sin ningún criterio tildado (subregistro invisible en toda la pestaña Anomalías), 73 que declaran `SIN ANOMALÍAS` con un criterio tildado (contradicen al auditor), 38 sin `5 RESULTADO` cargado y 17 sin ningún responsable asignado; y, del lado de Anomalías, 463 filas que colapsan a 319 problemas distintos, de los cuales 79 se repiten (64 con 2-3 ocurrencias, 15 con 4+ — el peor, `NEOMARKET SA / BOX SAN JOSE / T55 Arqueo en riñoneras de supervisores`, 13 períodos). Spec: `docs/superpowers/specs/2026-09-03-panel-profundidad-analitica-design.md`.
  - **`anomaliasDe` NO se tocó, a propósito:** el conteo de anomalías del panel sigue siendo exclusivamente el del checklist tildado. Los 53 registros `CON ANOMALÍAS` sin criterio se muestran en Calidad como problema de *carga de datos*, no como anomalía — son dos preguntas distintas ("¿qué falló?" vs. "¿qué se cargó mal?"), mismo precedente que `tareasBajaFrecuencia` vs. `bajaFrecuenciaVencida`. Sumarlos a `anomaliasDe` habría inflado el conteo de anomalías con datos que ni siquiera dicen cuál fue el criterio.
  - **`inconsistenciasDeCarga` evalúa los tres problemas de `RESULTADO` (`declara_con_sin_criterio`/`declara_sin_con_criterio`/`sin_resultado`) solo sobre `status_type === "closed"`:** incluir `NO EJECUTADO` (`type: done`) sumaría ~500 falsos positivos — una tarea nunca ejecutada no tiene `5 RESULTADO` por definición, y esos falsos positivos ahogarían los problemas reales. `sin_responsable` es la excepción: se evalúa sobre **todas** las instancias (abiertas incluidas), porque una tarea sin asignado es justamente el caso accionable, y es el mismo detector del fallo silencioso de asignación (`assignees: []` sin error) ya documentado arriba en "Permisos de auditores guest".
  - ~~**Calidad cubre todo el año, al revés que las otras seis pestañas** (que son del período en pantalla) — un problema de carga no es "de este mes", es acumulado, y acotarlo al período activo escondería la mayoría.~~ — **revertido el 2026-09-04 a pedido del usuario:** Calidad y el tile "Registros mal cargados" del Ejecutivo ahora cubren el mismo período que el resto del panel. La objeción original sigue siendo cierta (con la ventana en el mes en curso la pestaña se ve casi vacía: medido sobre el snapshot real, 6 registros contra los 272 del año), pero era peor la incoherencia de tener una pestaña y un tile hablando de otro período que todos los demás números en pantalla. La nota de la pestaña apunta a la ventana «Año» para el acumulado.
    - **Usa `filtrarPorVentanaSinFrecuencia`, no `filtrarPorVentana`** — misma asimetría deliberada que "Requiere atención" y las tools operativas del chat: un registro mal cargado lo está igual sea Mensual o Diario, y filtrar por frecuencia escondería una Mensual mal cargada al mirar una quincena. Hay un test que falla si alguien lo "corrige".
    - **El tile del Ejecutivo dejó de recibir el resumen por parámetro y lo calcula adentro, del mismo `delPeriodoSinFrecuencia` que el tile de anomalías que tiene al lado** — recibirlo ya listo desde `app.js` era exactamente por donde entraba el año entero. Con eso desapareció también el `inconsistencias = null` opcional: el tile se dibuja siempre.
    - **`.tiles` pasó a `repeat(auto-fit, minmax(180px, 1fr))`** (antes `repeat(4, 1fr)`, con un `@media` a 2 columnas por debajo de 1100px que se eliminó): con el quinto tile en las dos pestañas, el último caía solo a una segunda fila. Con `auto-fit` las pistas vacías colapsan y los tiles que haya se estiran para ocupar la fila, así que ganar o perder un tile no vuelve a partirla. Verificado a 1600, 1280 y 1024px (una sola fila en los tres); a 640px sigue el `@media` de una columna. Hay un test que falla si alguien restaura un número fijo de columnas.
    - **Ojo con leer los números entre ventanas:** por la asimetría `start_date`/`due_date` ya documentada, la ventana `semana` puede mostrar **más** que la del `mes` que la contiene (medido: 71 contra 6 el 2026-09-04). No es un bug de este cambio — la semana filtra por `due_date` y se lleva los 608 vencimientos del 31/08 (las Mensuales y Quincenales de agosto, ya cerradas), mientras que el mes de septiembre filtra por `start_date` y solo ve lo que arrancó en septiembre, casi todo todavía abierto.
  - **La pestaña pasó de 6 a 7 y son SEIS los lugares donde se declara una pestaña, no cinco como decía el plan original:** `TABS` (`state.js`), `renderizarTab` (`app.js`), `PESTANAS` (`atajos.js`), `PESTANAS_PANEL` y `_TABS_VALIDAS` (dos lugares distintos dentro de `panel/api/chat.py` — ahí estaba el que faltaba contar) y el `<nav id="tabs">` + su `<section>` en `index.html`. Ninguno de los seis da error si falta — una pestaña ausente de `TABS` sirve datos viejos en silencio, ausente de `renderizarTab` queda en blanco, ausente de `_TABS_VALIDAS` hace que el chat descarte el campo `tab` sin avisar. **Pero el sexto lugar nunca estuvo desprotegido:** `test_las_listas_de_la_vista_siguen_a_state_js` (`tests/test_panel_chat.py`) ya ataba `_TABS_VALIDAS` (junto con `_AGRUPACIONES_VALIDAS` y `_MODOS_EVOLUCION_VALIDOS`) contra las constantes reales de `state.js` — ese test fue justamente el que hizo evidente el sexto lugar al implementar la pestaña nueva. Lo que falló fue la prosa del plan al contar cinco, no la cobertura de tests. Agregar una pestaña, agrupación o ventana nueva y tocar solo `state.js` hace fallar ese test — es el diseño correcto, no un hueco a tapar.
  - **La tira de ocurrencias de un issue de Anomalías incluye las ejecuciones limpias**, no solo las que tuvieron el criterio tildado — sin ellas, "falló 3 de 3 veces" es indistinguible de "falló 3 de 40". Se recorta a 24 períodos solo para el dibujo (ancho razonable); `ocurrencias` y `racha` (el número y la racha que se muestran aparte) siguen calculados sobre el año completo, sin recorte.
  - **La línea de objetivo (80%) es opt-in** (`conObjetivo`, `sparklineSVG`/barras) y **`rankingBarrasHTML` deliberadamente no la lleva** — esas barras son conteos (de anomalías), no porcentajes, así que una línea de "80%" ahí no significaría nada.
  - **Las vistas guardadas viven solo en la paleta `Ctrl+K`, sin control propio en el encabezado:** el encabezado es `sticky` y le cuesta alto útil a la tabla en cada scroll (mismo criterio ya documentado en "Completado del encabezado"), así que un control más ahí no se justificaba para una feature de uso ocasional.
  - **Los bins del histograma de cierre son fijos, no derivados de los datos** — para que el mismo bin signifique lo mismo comparando dos períodos distintos; un binning automático haría que "el bin de +3 días" cambiara de ancho de un mes a otro.
  - **No se implementó ningún morph de barras entre filtros** (una barra que se anima al cambiar de valor en vez de redibujarse) — habría exigido DOM keyed en vez del `container.innerHTML` que usan los siete renders del panel, y con eso se pierde la testeabilidad sin jsdom que hoy los sostiene a todos.
  - **Performance medida, no asumida — y no hace falta tocar nada:** el render más pesado (`renderEjecutivo`) tarda 40 ms sobre las 5.231 instancias reales del snapshot, y el JSON completo pesa 0,36 MB gzip. Ninguna virtualización ni paginación se justifica. Se deja escrito para que nadie "optimice" eso más adelante sin motivo real. ~~Mismo criterio para los datos: la evidencia numérica de las anomalías está 99% completa (458 de 463) — no hay ahí ningún problema que arreglar.~~ — **falso, corregido el 2026-09-04**: esa medición contó "evidencia no nula" y el `0` es justamente el valor con el que nace el ítem del checklist, así que contó como completo el caso que faltaba detectar. Medido de nuevo sobre 473 criterios tildados: **210 tienen evidencia 0 y 5 null** — 46%, no 1%. Ver el bullet de `anomalia_sin_evidencia` abajo.
  - **Quinto problema de Calidad: `anomalia_sin_evidencia` (2026-09-04).** Reportado por el usuario, no encontrado por revisión de código: si el resultado es `CON ANOMALÍAS` y el criterio está tildado pero la evidencia quedó en 0, el registro no dice cuánta evidencia se revisó. Medido contra el snapshot de producción: **82 registros**, y los cuatro conteos anteriores no se movieron ni un caso (53/75/39/23 antes y después) — es un bucket nuevo, no una redistribución.
    - **El `0` no es una medición, es el default sin tocar:** `checklist_item_text` (`renovar_tareas.py`) crea cada ítem como `{CRITERIO} — Evidencia: 0`. El `null` es el mismo agujero por otra vía — el ítem quedó sin el sufijo y `parse_checklist_item` no encontró número (5 casos reales, ej. el criterio "Con anomalía" de la Tarea 94). Los dos cuentan igual: `!(typeof evidencia === "number" && evidencia > 0)`. En el snapshot la evidencia solo llega como `number` o `null`, nunca string.
    - **Solo sobre las que declaran `CON ANOMALÍAS`, a propósito.** Hay 142 instancias cerradas con algún criterio tildado sin evidencia, pero 59 de ellas declaran `SIN ANOMALÍAS` y ya salen como `declara_sin_con_criterio`: ahí el arreglo es **destildar** el criterio, no cargar un número, así que listarlas de nuevo daría el consejo contrario sobre el mismo registro. Las ramas del `if/else` son excluyentes entre sí y hay un test que fija esa decisión. **Consecuencia que ya confundió una vez (2026-09-04):** en Anomalías se ven filas con evidencia 0 que en este tile no aparecen — en septiembre los 5 casos con evidencia 0 declaran todos `SIN ANOMALÍAS`, así que el tile marca 0 mientras esas 5 filas están en la tabla bajo el otro problema. Por eso el subtítulo del tile dice su alcance (**"Declara CON ANOMALÍAS y el criterio quedó en 0"**) en vez de solo describir el síntoma: sin eso, un 0 legítimo se lee como un detector roto.
    - **La fila lista SOLO los criterios sin evidencia, no todos los tildados** — 11 de los 82 registros tienen más de un criterio faltante y 8 tienen uno con evidencia y otro sin: mostrar los dos juntos no diría cuál hay que ir a corregir. Es la única fila de la tabla donde la columna "Criterios tildados" es un subconjunto.
    - **Se evalúa solo sobre `closed`,** igual que los otros tres problemas de `RESULTADO`: fuera de ahí hay 3 casos en todo el snapshot (2 `NO EJECUTADO`, 1 abierta), y una tarea abierta puede estar a mitad de carga.
    - **Tile en "medio" y no en "bajo":** la anomalía **sí** se ve en el panel, lo que falta es el número. El rojo queda para `declara_con_sin_criterio`, donde la anomalía no se ve en ninguna parte.
    - **`anomaliasDe` sigue sin tocarse** (mismo criterio que el resto de la pestaña): el conteo de anomalías del panel sigue siendo el del checklist tildado, y estos 82 ya estaban ahí adentro — lo que faltaba era decir que su evidencia no sirve.
  - **Ícono del chat: bola de energía (2026-09-04).** El botón flotante es un SVG inline animado con CSS (`panel/index.html` + el bloque `.chat-nucleo-*` de `styles.css`), sin dependencias. Lo que conviene no deshacer creyendo que sobra:
    - **La paleta del núcleo son 4 tokens propios (`--chat-brillo`/`--chat-cian`/`--chat-violeta`/`--chat-glow`) y NO los colores de la marca**, porque en modo claro tiene que ir **más saturada y oscura** que en oscuro: el cian `#40e6ff` que se ve bien sobre `#0b1220` prácticamente desaparece sobre `#f8fafc` (era el reclamo concreto del usuario). Como cualquier token de color del panel, viven en los **cuatro** lugares (`:root`, el `@media` dark y los dos `[data-theme]`) — hay un test que cuenta 4 apariciones de cada uno.
    - **Los `stop-color` del `<radialGradient>` en el HTML son solo un fallback**: los pisa CSS vía `.chat-nucleo-stop-*`. Un custom property no se puede usar dentro de un atributo de presentación del markup, así que todo color del ícono se declara en el CSS y no en el SVG — un test falla si aparece un hex en ese bloque.
    - **Radial y descentrado, no lineal:** un degradado lineal pinta un disco plano. Junto con el borde (`stroke` violeta al 50%) es lo que hace leer el círculo como una esfera sobre fondo claro.
    - **El plasma va recortado (`clipPath`) contra la esfera y desenfocado (`filter: blur`) en la elipse, no en el grupo.** Sin el clip las dos elipses se salen de la bola y el ícono vuelve a ser un átomo; sin el blur se leen como figuras geométricas superpuestas; con el blur en el grupo, el desenfoque derrite también el borde de la esfera.
    - **Las tres ondas tienen duraciones distintas (3,6 / 4,4 / 5,2 s) y delays escalonados, a propósito:** con la misma duración salen en fila ordenada y parece un radar. El pulso tiene cuatro pasos desparejos en vez de un `50%` por la misma razón — un pulso sinusoidal se lee como un latido mecánico.
    - **Las partículas van adentro de los `<g>` que rotan** (orbitan de verdad) y usan `transform-box: fill-box`, al revés que las demás capas: con el `view-box` heredado, escalar una partícula la aleja del centro del SVG en vez de hacerla titilar en su lugar.
    - **Verificado con Chrome headless, no a ojo:** `--headless=new --screenshot` sobre una página que inyecta `styles.css` real y varias copias del botón con `animation-delay` negativo, una por fase del ciclo, en los dos temas y sobre los dos fondos de cada uno. **Trampa del método:** pisar `animation-delay` con `!important` para todas las capas también borra el escalonado propio de las ondas 2 y 3, y el preview muestra un disco sincronizado que en la realidad no existe — hay que sumarle la fase (`calc(1.1s + var(--f))`), no reemplazarla.
  - **Bug corregido (2026-09-04): la tabla "Problemas recurrentes" nació sin ningún encabezado ordenable.** Como el modo `agrupadas` es el default de la pestaña, el efecto para el usuario fue que Anomalías **dejó de poder ordenarse** (reportado por la columna de evidencia, pero aplicaba a las 11 columnas) — el modo `detalle` conservaba sus `encabezadoOrdenable` intactos, así que el orden seguía existiendo pero escondido detrás del toggle. Fix: 9 de las 11 columnas de la tabla agrupada usan ahora `encabezadoOrdenable` (quedan fuera "Últimas ejecuciones", que es un SVG, y "Comentario", igual que en `detalle`), y `renderAnomalias` ordena `issues` con el mismo helper que las demás tablas. El wiring de `app.js` no necesitó nada: el handler de `[data-orden]` ya mapeaba cualquier click dentro de `#tab-anomalias` a `state.anomaliasOrden`.
    - **Sin `orden` explícito manda el default de `agruparAnomalias`** (ocurrencias desc, desempate por la más reciente) — es el orden útil de esa tabla y no debe reemplazarse por un sort alfabético "por prolijidad".
    - **Los dos modos comparten `state.anomaliasOrden` y NO comparten todos los nombres de campo** (`evidencia` vs `ultimaEvidencia`; `periodo`/`sector_lista`/`nombre` solo existen en `detalle`). Es deliberado que el orden sobreviva al toggle para las columnas comunes (empresa, sucursal, cod, criterio, responsable); para las que no existen en el otro modo, el comparante colapsa a `""` en ambas filas → `cmp = 0` en todas y, como `Array.prototype.sort` es estable, queda el orden por defecto en vez de una tabla revuelta. No "arreglar" eso limpiando el orden al togglear: se perdería el caso común.
    - **Los cuatro bloques de sort duplicados** (Desglose, Anomalías, Histórico, Calidad) se unificaron parcialmente en `ordenarPor` (`render.js`). Desglose sigue con su copia porque usa `?? -1` y no `?? ""` (un `porcentaje` nulo tiene que ordenarse por debajo del 0%, no como texto vacío), y `calidad.js` está en otro archivo — no vale la pena exportar el helper solo por eso.
  - **RULING R9, la trampa más filosa para quien mantenga esto:** el test que cuenta columnas de Desglose usaba `/<th[^>]*>/g` — ese regex también matchea `<thead>` (el `[^>]*` se come "ead"), así que contaba 8 con 7 columnas reales y **pasaba en falso** desde antes de este trabajo. Ahora es `/<th[\s>]/g` (exige espacio o `>` después de "th", así que no matchea `<thead>` ni `</th>`). Cualquiera que cuente `<th>` por regex en este repo no debe reintroducir la forma vieja — verificado forzando la falla (sacar la columna nueva hace que el test falle 7 !== 8, ya no pasa en falso).
  - **RULING R14:** `panel/fixtures/generar-demo.mjs` ya generaba ~59 filas de `declara_con_sin_criterio` por su cuenta (quirk preexistente del generador, ajeno a este cambio: el loop cicla criterios y a veces el que tilda es justo "Sin anomalías" mientras el resultado declarado es `CON ANOMALÍAS`). El plan afirmaba que el fixture no generaba ninguna inconsistencia — es falso. En QA local la pestaña Calidad muestra ~63 filas, no los 4 casos deliberados que sí se agregaron al fixture (identificables porque su `nombre` empieza con `QA `) — no es un bug, es dataset sintético gitignoreado que nunca toca producción, y con más filas de un tipo se ejercita mejor el filtrado por tile que con 4 sueltas.
  - **Todo el wiring nuevo (filtros de los tiles de Calidad, el toggle de Anomalías, el flujo de guardar/aplicar/borrar una vista en la paleta) es invisible para `npm test`** — mismo límite ya documentado para las funciones `wire*`: no hay harness de DOM en este repo. Se verifica con `cd panel && npm run fixture && npm run dev`.
  - **La distribución de cierre** (2.122 tareas cerradas con ambas fechas) da mediana **−1 día**, p90 **+6**, máximo +35; **859 de 2.122 cierran exactamente el día de vencimiento** — el bin más grande del histograma, a propósito de datos y no un artefacto del binning.
  - **Pendiente, no hecho:** el checklist de 8 puntos de QA manual en navegador y la prueba de impresión (`Ctrl+P`) de la pestaña Calidad nunca se ejecutaron — no hubo navegador disponible en la sesión que construyó esto. Correrlos antes de dar esta pestaña por verificada de punta a punta.

## Archivado de tareas no ejecutadas

Las tareas Diario/Semanal/Quincenal/Mensual que nunca se cierran dentro de su período quedaban abiertas indefinidamente en ClickUp (vencidas en rojo para siempre), ensuciando la vista de las Lists. `archivar_no_ejecutadas.py` corre mensualmente (día 5, `.github/workflows/archivar_no_ejecutadas.yml`) y cambia el status de esas tareas a **NO EJECUTADO** (`type: done`, agregado a `STATUSES` en `clickup_api.py`) — nunca las elimina, solo las cierra con un status distinto de `EJECUTADO`. `type: done` y no `closed` porque ClickUp solo permite un status `closed` por List y `EJECUTADO` ya lo ocupa (confirmado contra la API real el 2026-08-01, 400 "Closed is a required status type and there can only be one" al intentar un segundo).

- **Alcance:** solo frecuencias Diario/Semanal/Quincenal/Mensual. Trimestral/Cuatrimestral/Semestral/Anual y `S/necesidad` quedan fuera.
- **Excepción:** `COD_EXCLUIDOS = {2}` en `archivar_no_ejecutadas.py` — la Tarea 2 (Conciliación Banco) nunca se archiva por estar vencida, puede cerrarse legítimamente más adelante.
- **Corte temporal:** cualquier instancia candidata cuyo `due_date` sea anterior al primer día del mes en curso (hora Paraguay).
- **% de cumplimiento sin cambios:** `isCumplida` (`panel/js/metrics.js`) trata `NO EJECUTADO` igual que una vencida-sin-cerrar (nunca cuenta como cumplida) — archivar una tarea no altera el % de un mes ya calculado.
- **`diasAtraso` NO se congela, a propósito:** como `NO EJECUTADO` es `type: done` y no `closed`, ClickUp no fija `date_closed` automáticamente al archivar — `diasAtraso` (`panel/js/metrics.js`) sigue creciendo para esa tarea como si siguiera abierta, en vez de congelarse en la fecha de archivado. Consecuencia aceptada del mismo límite de un-solo-`closed`-por-List: no hay forma de que `NO EJECUTADO` dispare `date_closed` sin quitárselo a `EJECUTADO` (peor tradeoff, congelaría el atraso de tareas realmente completadas en vez de las abandonadas). El % de cumplimiento no se ve afectado por esto.
- **La UI de ClickUp tampoco la oculta con "ocultar cerradas":** ese toggle nativo solo esconde tareas de status type `closed`; como `NO EJECUTADO` es `done`, sigue apareciendo mezclada con las pendientes en cualquier vista. Para ocultarla hay que agregar un filtro explícito por nombre de status ("Status is not EJECUTADO" + "is not NO EJECUTADO") en la vista — ver la nota sobre `create_list_view` preservando filtros manuales en "Quirks conocidos de la API ClickUp v2" más abajo.
- **Histórico:** clave Upstash acumulativa `panel:historico_no_ejecutadas`, escrita por `archivar_no_ejecutadas.py`, embebida en `panel:snapshot` (`generar_snapshot_panel.py`) y mostrada en la pestaña "Histórico" del panel — registro de auditoría de cuándo se archivó cada tarea, sobrevive incluso si la tarea se llegara a borrar de ClickUp más adelante.
- Uso manual: `python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run` (o sin `--dry-run` para aplicar; `--empresa "X"` para acotar).

## Cache incremental del snapshot del panel

`generar_snapshot_panel.py:fetch_instances` cachea en Upstash (clave `panel:instances_cache`) las instancias ya fetcheadas, invalidando por `date_updated` de ClickUp — evita repetir `get_task_detail` (la llamada cara) para instancias que no cambiaron desde la corrida anterior, reduciendo el volumen de requests en estado estable (la mayoría de las tareas del año ya están cerradas y sin cambios). Si el cache se pierde o corrompe, el próximo run simplemente refetchea todo (mismo comportamiento y costo que sin cache, sin riesgo de corrección).

Spec completo de ambos cambios: `docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`.

**Bug real + fix (2026-08-11): corregir un checklist en una tarea ya cerrada no invalida el cache — ClickUp no bombea `date_updated` en ese caso.** Detectado en Tarea 53 de APOLO IMPORT SA/VE (Agosto 2026): el ítem de checklist se había cargado como `"Sobrante Minimo— Evidencia: 42"` (sin espacio antes del guión largo), rompiendo el regex de `parse_checklist_item` (exige exactamente `" — Evidencia:"`) y dejando `evidencia: null` con el texto crudo como criterio. El auditor corrigió el ítem directamente en ClickUp (quedó `"Sobrante — Evidencia: 42"`), pero el panel siguió mostrando el dato viejo — verificado contra ClickUp real que `date_updated` de la tarea **no cambió** con la corrección (sigue siendo idéntico a `date_closed`, de cuando se cerró la tarea). Como `fetch_instances` decide reusar-vs-refetchear exclusivamente comparando `date_updated`, esa tarea iba a quedar servida con el dato incorrecto **para siempre**, no solo hasta el próximo cron — ninguna corrida futura la iba a detectar por sí sola. Corregido el registro puntual a mano en Upstash (`panel:instances_cache` y `panel:snapshot`) tras confirmar el fix con `instance_to_dict` sobre la tarea real.

**Fix del mecanismo:** `fetch_instances`/`generate` aceptan `forzar_ids`/`forzar` — un set/list de task_id (o URLs de ClickUp, `https://app.clickup.com/t/<id>`, vía `_extraer_task_id`) que se refetchean siempre, ignorando el cache, sin afectar a ninguna otra tarea de la corrida. Vía CLI: `python generar_snapshot_panel.py --excel ci_clickup.xlsx --forzar https://app.clickup.com/t/<id>` (repetible). Es la vía soportada para cualquier corrección hecha directamente en ClickUp sobre una tarea ya cerrada (checklist, evidencia, comentario) que el panel no refleje — no hace falta editar Upstash a mano de nuevo.
**Riesgo residual, aceptado a propósito:** el mecanismo es reactivo (hay que saber qué tarea forzar) — no hay forma de detectar automáticamente qué tareas cerradas tienen una corrección de checklist pendiente sin volver a pedir el detalle de todas (lo que anula el propósito del cache). Si esto se vuelve frecuente, reconsiderar.

## Purga de instancias antiguas (NO EJECUTADO)

Además de la etapa anterior (vencida sin cerrar → `NO EJECUTADO`, sigue viva en ClickUp), `purgar_instancias_antiguas.py` corre mensualmente (día 5, `.github/workflows/purgar_instancias_antiguas.yml`) y **borra de ClickUp** cualquier subtarea `NO EJECUTADO` cuyo `due_date` tenga más de 60 días — guardando antes el detalle completo (mismo shape que `instance_to_dict`) en la clave Upstash `panel:instancias_archivadas`. `EJECUTADO` queda fuera a propósito: `instance_to_dict` no captura adjuntos/imágenes, y las tareas `EJECUTADO` suelen tener fotos/evidencia adjunta cargadas por el auditor que se perderían para siempre si se borraran — `NO EJECUTADO` no arriesga esto porque nunca se ejecutó.

- **Alcance:** mismas 4 frecuencias que la etapa anterior (Diario/Semanal/Quincenal/Mensual). `COD_EXCLUIDOS = {2, 10, 29, 159, 69}` — pueden cerrarse legítimamente mucho después de vencidas, nunca se purgan.
- **Umbral:** 60 días corridos desde `due_date` (aproximación de "2 meses", sin agregar la dependencia `dateutil` solo para este cálculo).
- **Persistir antes de borrar, por sucursal:** a diferencia de `archivar_no_ejecutadas.py` (que persiste al final de toda la corrida, aceptable porque cambiar de status no es destructivo), acá `delete_task` es irreversible — el registro completo tiene que estar confirmado en Upstash antes de borrar. Si la escritura a Upstash falla para una sucursal, no se borra nada de esa sucursal.
- **Deduplicación por clave natural** `(empresa, sucursal, cod, periodo)`: si una corrida anterior ya persistió el registro pero falló al borrar la tarea de ClickUp, la siguiente corrida no lo vuelve a persistir, solo reintenta el borrado.
- **`panel:instancias_archivadas` es distinta de `panel:historico_no_ejecutadas`:** la primera tiene el detalle completo de cualquier tarea `NO EJECUTADO` ya borrada de ClickUp y alimenta todas las pestañas del panel (Resumen/Desglose/Anomalías/Histórico); la segunda sigue siendo el log liviano de *cuándo* se archivó cada `NO EJECUTADO` (sin relación con este cambio), y alimenta solo la pestaña Histórico.
- **`EJECUTADO` sigue acumulándose sin límite en ClickUp** — riesgo de volumen/desorden aceptado a propósito por el riesgo de pérdida de adjuntos; revisar si en el futuro se justifica capturar adjuntos en `instance_to_dict` para poder incluirlo en la purga.
- **El panel mezcla vivas + archivadas de forma transparente:** `generar_snapshot_panel.py:generate()` combina `fetch_instances` (lo que sigue en ClickUp) con `cargar_instancias_archivadas` (lo que ya se borró), vía `merge_instancias` (la instancia viva gana en caso de conflicto de clave). Como el shape es idéntico al de una instancia viva, `metrics.js`/`render.js` no necesitan saber de dónde vino cada una — el panel muestra exactamente los mismos datos antes y después de que ClickUp pierda la tarea.
- Uso manual: `python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run` (recomendado correr así primero la primera vez, para dimensionar el volumen del backlog acumulado antes de habilitar el cron).

Spec completo: `docs/superpowers/specs/2026-08-05-purga-instancias-antiguas-design.md`.

## GitHub Actions (automatización en la nube)

Los workflows corren en la nube, sin depender de que la PC esté encendida. **Desde el
2026-08-31 el disparo programado NO lo hace GitHub**: los 4 workflows de trabajo perdieron
su `schedule:` y los dispara Upstash QStash por `workflow_dispatch` (ver "Disparo desde
QStash" abajo). El único que sigue en cron de Actions es `vigilante.yml`, que es el respaldo.

- `renovar_diario.yml` → 00:41 Paraguay (cron QStash `41 3 * * *` UTC). Los ~5h19m de margen
  hasta las 6am siguen siendo el criterio de la hora elegida, aunque con QStash el atraso
  esperado sea de segundos y no de horas.
- `panel_snapshot.yml` → 6 disparos: 02:30 / 06:30 / 09:30 / 12:30 / 15:30 / 18:30 Paraguay.
- `archivar_no_ejecutadas.yml` y `purgar_instancias_antiguas.yml` → día 5 de cada mes,
  06:13 y 06:43 Paraguay.

⚠️ Paraguay eliminó el horario de verano en octubre 2024 y quedó fijo en UTC-3 todo el año
(antes alternaba UTC-4 invierno / UTC-3 verano) — si esto cambia por ley en el futuro, hay
que actualizar los crons de `qstash_disparos.py`, el de `vigilante.yml` y `PARAGUAY_TZ` en
`exportar_tareas.py`, **los tres juntos**.

- Repo: `https://github.com/josefonteina/ci-clickup` (privado)
- Trigger automático: QStash (`qstash_disparos.py`), más `vigilante.yml` como red de seguridad
- Trigger manual: Actions → "Renovar tareas CI ClickUp" → Run workflow
- Empresas cubiertas: APOLO IMPORT SA, NEOMARKET SA, DUCHEFF SA, TRENTINO SA, LOGIPAR SA, DON JOSE AGROGANADERA SA, CASAGRANDE SA, BETANZOS SA, SANTA MONICA SA, TIEAGRI SA, COTA SA, MONTA SA, EMPOWER SA, SINERGIS SA y GREENPOINT SA (las 13 últimas agregadas 2026-07-31 para la carga inicial del 2026-08-01 — ver sección "Incorporación de las 13 empresas nuevas" abajo)
- Año y fecha son dinámicos y se calculan **en hora Paraguay, una sola vez por corrida** (step `Fecha de hoy en Paraguay (UTC-3)`, outputs `steps.hoy.outputs.anio`/`.fecha`) — no hardcodear en el workflow ni volver a `$(date +%Y-%m-%d)` inline (ver punto 4 de "Degradación del schedule")

### Quirks del cron de GitHub Actions

⚠️ Desde el 2026-08-31 esto aplica **solo a `vigilante.yml`**, el único workflow que sigue
teniendo `schedule:`. Los otros 4 los dispara QStash y no están sujetos a nada de esto.

- Primer run tras agregar o modificar el cron puede demorar hasta 24h — GitHub tarda en descubrir el schedule
- Cambiar la expresión cron resetea el reloj de descubrimiento (cuenta como workflow nuevo)
- El horario es best-effort: puede demorar minutos o horas bajo alta carga
- Si Actions está deshabilitado: Settings → Actions → General → "Allow all actions and reusable workflows"
- Si se salta un día, correr manualmente desde la UI o con `renovar_diario.bat`
- **El descarte de runs no deja rastro:** un slot que GitHub descarta no aparece como `queued`
  ni como `failure` — simplemente nunca existe. Y ojo al diagnosticar renovar: como el script
  es idempotente, un run que llega tardísimo no crea ninguna tarea, así que **mirar los
  timestamps de creación en ClickUp no dice si el disparo corrió**. Hay que mirar `gh run list`.

### Degradación del schedule (2026-08-27/28) y `vigilante.yml`

El disparo programado de Actions se degradó de golpe y hay que entender bien qué se midió,
porque la conclusión intuitiva ("se cayó GitHub") es la equivocada.

**Lo medido** (fechas de creación real de los runs, `gh run list`, no timestamps de ClickUp):

| Workflow | 13–26/08 | 27/08 | 28/08 |
|---|---|---|---|
| `renovar_diario` (cron 06:13 UTC) | llegaba 42–96 min tarde | **11h 23m** tarde (run creado 17:35Z) | **12h 24m** tarde (18:37Z = 15:37 PY) |
| `panel_snapshot` (5 slots/día) | 5 de 5 slots entregados, 36–65 min tarde | **2 de 5** | **0 de 4** slots ya vencidos |

Los slots faltantes del snapshot no aparecieron ni como `queued` ni como `failure`:
simplemente nunca existieron. Es el comportamiento documentado del evento `schedule`
("if the load is sufficiently high enough, some queued jobs may be dropped").

**Lo que NO era**, descartado con evidencia y por eso no hay que volver a investigarlo:
- **No era el incidente de GitHub.** Los dos incidentes de Actions del 26/08 se resolvieron
  el 27/08 a las 00:26 UTC, antes del disparo de las 06:13 UTC de ese día, y el 28/08 la
  status page no tenía ningún incidente abierto.
- **No era la cuota de Actions.** ~1335 de 2000 min consumidos en agosto (67%): 937 de
  renovar, 384 del snapshot. Y el agotamiento de cuota bloquea runs, no los atrasa.
- **No era el job.** 22 corridas exitosas al hilo desde el 06/08; el snapshot completo tarda
  ~4 min, así que ni el timeout default de 6h ni el `FAILURE_THRESHOLD` estaban en juego.
- **No era falta de disparo.** El 27 y el 28 las tareas se crearon a las ~08:00 PY por un
  `workflow_dispatch` manual, no por el cron. Ojo con este detalle al diagnosticar: el run
  programado que llegó a las 15:37 PY no creó ninguna tarea (todo ya existía, el script es
  idempotente), así que **mirar timestamps de creación en ClickUp no muestra que el cron
  corrió** — hay que mirar `gh run list`.

**Los cuatro cambios aplicados** (los tres primeros el 2026-08-28, el cuarto el 2026-08-29),
todos dentro de Actions, sin PAT ni schedulers
externos:
1. **`panel_snapshot.yml`: cron `0 9-23/3` → `37 9-23/3`.** Estaba exactamente en la punta de
   hora, el único de los 4 cron del repo que caía ahí, y es la única mitigación que GitHub
   documenta: *"To decrease the chance of delay, schedule your workflow to run at a different
   time of the hour"*.
2. **`renovar_diario.yml`: cron `13 6` → `41 3`** (00:41 PY). No es por congestión sino por
   margen: 5h19m hasta las 06:00 PY en vez de 2h47m. Se eligió 03:41 UTC y no antes para no
   cruzar la medianoche de Paraguay: hasta el 2026-08-29 el workflow pasaba
   `--desde $(date +%Y-%m-%d)`, que es la fecha **UTC del runner**, y a las 00:41 PY el día UTC
   y el día PY todavía coinciden. Un cron más temprano (ej. 01:00 UTC = 22:00 PY del día
   anterior) habría creado los períodos del día siguiente antes de que ese día empiece en
   Paraguay. **Ese acoplamiento entre la hora del cron y la corrección de `--desde` ya no
   existe** (ver punto 4): la elección de `41 3` sigue siendo válida por el margen, no por el
   borde de fecha.
3. **`vigilante.yml` (nuevo).** 4 ticks diarios (`27 8,12,16,20`) que preguntan por API si el
   disparo llegó y, si no, lo lanzan con `gh workflow run`. Detalles que importan:
   - **No necesita PAT:** `workflow_dispatch` y `repository_dispatch` son las dos únicas
     excepciones a la regla de que un evento disparado con `GITHUB_TOKEN` no crea un run nuevo.
     Requiere `permissions: actions: write` porque el default del repo es `read`.
   - **Redispara renovar solo si hoy no hubo NINGÚN run**, no "ningún run exitoso": una
     corrida que falla sola se redispararía en cada tick, a ~28 min de cuota cada una.
   - **El tick de las 08:27Z siempre redispara el snapshot** (el slot anterior es el de 21:37Z
     del día previo, ~10h50m antes). Es deliberado: deja un snapshot fresco a las 05:27 PY,
     antes del turno, sin depender de que el slot de 09:37Z llegue.
   - ⚠️ **`date -d '3 hours 30 minutes ago'` devuelve `now + 2h30m`** en GNU coreutils 8.32
     (el `date` de los runners): el `ago` solo niega la última unidad. Con ese valor el límite
     de frescura queda en el futuro, ningún run lo supera y el vigilante redispara en cada
     tick. Se usa `'210 minutes ago'` — una sola unidad. Encontrado probando la lógica contra
     el repo real antes de commitear, no por revisión del YAML.
   - `renovar_diario.yml` y `panel_snapshot.yml` recibieron `concurrency` (grupo propio,
     `cancel-in-progress: false`) porque ahora hay dos fuentes de disparo: dos corridas
     simultáneas de renovar podrían intentar crear el mismo período a la vez (el
     get-or-create por nombre no es atómico).
4. **`renovar_diario.yml`: `--anio`/`--desde` en hora Paraguay, calculados una sola vez**
   (2026-08-29, step `Fecha de hoy en Paraguay (UTC-3)` con id `hoy`). El runner corre en UTC,
   así que `$(date +%Y-%m-%d)` inline era la fecha UTC: mientras el único disparo era el cron
   de las 03:41Z (00:41 PY) coincidía siempre, pero el vigilante dispara a cualquier hora —
   el 2026-08-29 lo hizo a las 02:51Z = **23:51 PY del 28**, creando los períodos del 29
   nueve minutos antes de que ese día empezara en Paraguay. En el borde de año nuevo era
   peor: un disparo entre las 21:00 y las 00:00 PY del 31/12 le daba a `--anio` el ejercicio
   siguiente. Detalles que importan:
   - **Se usa aritmética UTC-3 (`date -u -d '3 hours ago'`) y no `TZ='America/Asuncion'`,
     a propósito:** si la imagen del runner no tuviera tzdata, `TZ` cae **en silencio** a UTC
     y el fix sería un no-op indetectable (verificado que eso es exactamente lo que pasa en el
     Git Bash de Windows del entorno de desarrollo). El offset fijo es además el mismo criterio
     ya usado en los 4 cron del repo y en `PARAGUAY_TZ` de `exportar_tareas.py`. Si Paraguay
     vuelve a tener horario de verano por ley, hay que actualizar los tres lugares juntos.
   - **Una sola unidad en el `-d`** (`'3 hours ago'`), por el quirk de GNU date ya documentado
     en el punto 3.
   - **Calculada una sola vez y compartida por los 15 steps de empresa** (vía `GITHUB_OUTPUT`),
     no una vez por step: una corrida con mucho para crear tarda ~30 min y podría cruzar la
     medianoche PY a mitad de camino, dejando unas empresas en un día y otras en el siguiente.
   - **No resetea el reloj de descubrimiento del cron:** el cambio es solo dentro de los `run:`,
     `on.schedule.cron` quedó idéntico — GitHub solo re-registra el schedule cuando cambia la
     expresión.

**Riesgo residual, aceptado:** los cron del vigilante están expuestos al mismo descarte que
los que vigilan. Son disparos independientes, así que es menos probable que se caigan todos
el mismo día, pero no es cero — no existe ninguna opción, plan ni API de GitHub que garantice
la entrega de un `schedule`. Si un día no hay rastro de ninguno de los tres workflows, hay
que disparar a mano desde la UI. La alternativa evaluada y **descartada por decisión del
usuario** (2026-08-28) fue mover el disparo afuera de GitHub: Vercel Cron no sirve (el team
está en plan Hobby, que limita a **un disparo por día** con precisión de ±59 min y **falla el
deploy** ante una expresión más frecuente), y quedaba Upstash QStash o una tarea local de
Windows; se prefirió mantener todo dentro de Actions.

### Disparo desde QStash (2026-08-31) — el `schedule` de Actions quedó fuera del camino

Los tres cambios del 28/08 (minuto fuera de la punta de hora, más margen, `vigilante.yml`)
**no alcanzaron**. Medido el 31/08 con `gh run list`:

| Workflow | 22–25/08 | 29/08 | 30/08 | 31/08 hasta 14:30Z |
|---|---|---|---|---|
| `panel_snapshot` (5 slots) | 5/5 los 4 días, 28–65 min tarde | 3/5 | 3/5 | **0/2** |
| `vigilante` (4 ticks) | — (no existía) | 3/4 | 3/4 | **0/2** |
| `renovar_diario` | 42–96 min tarde | 6h44 tarde | 5h46 | 6h23 (**07:04 PY**) |

Los dos hallazgos que decidieron el cambio:

1. **El slot de las 09:37Z del snapshot y el tick de las 08:27Z del vigilante se cayeron los
   3 días de 3.** Son las 06:37 y las 05:27 de Paraguay — exactamente la ventana en que el
   panel tiene que estar fresco, y el pico de carga de la cola de schedulers de GitHub.
2. **El vigilante no puede ser el respaldo del `schedule` porque él mismo es un `schedule`.**
   Se cae en la misma ventana que vigila. Cualquier mitigación que viva dentro de Actions
   está construida sobre el componente que falla.

Descartado con evidencia, para no volver a investigarlo: no había incidente abierto en
githubstatus.com (Actions "Operational"), los 5 workflows estaban `active`, y la cuota iba en
**1495 de 2000 min** de agosto (renovar solo: 1051) — además renovar sí corrió ese día, así
que no era cuota agotada.

**El cambio:** `workflow_dispatch` sí se entrega siempre; el problema es exclusivamente la
cola de `schedule`. Así que el disparo se mudó a **Upstash QStash** (mismo proveedor que ya
guarda el snapshot — sin cuenta ni costo nuevo), que pega a la REST API de GitHub con un PAT.

- **`qstash_disparos.py`** es la fuente de verdad de los 9 disparos (`DISPAROS`). Idempotente
  vía `Upstash-Schedule-Id` con ids propios: el POST es un upsert, correrlo dos veces no
  duplica nada. Es un script local, no corre en ningún workflow.
- **Los 4 workflows de trabajo perdieron su `schedule:`**, y conservan `workflow_dispatch`.
  Dejar el cron viejo puesto no agregaba redundancia útil (es el mecanismo roto) y sí costaba
  cuota: al llegar horas tarde corría de nuevo, después de que QStash ya había hecho el trabajo.
- **`vigilante.yml` no se tocó** y es el respaldo del lado de GitHub para los dos diarios: es
  un camino independiente de QStash, así que si el PAT vence o QStash se cae, todavía levanta
  la corrida. Sigue siendo poco confiable, pero como respaldo eso es aceptable.
- **Los dos mensuales no tienen respaldo:** el vigilante solo mira renovar y el snapshot.
  QStash es su único disparo — igual que antes lo era el cron, pero con entrega confiable y
  con las fallas visibles en la consola de Upstash.
- **Costo de cuota: prácticamente sin cambio.** Los slots del snapshot pasaron de 5 a 6 (el
  nuevo es el de las 02:30 PY, ver abajo) → ~510 min/mes contra los ~425 actuales, sobre un
  total de ~1590/2000. Renovar sigue siendo el 70% del consumo (~1050 min en 35 corridas).

**Lo más fácil de romper de buena fe — las horas de los slots están acopladas al vigilante.**
`vigilante.yml` redispara el snapshot si el último tiene más de 210 min. Las 6 horas elegidas
(05:30/09:30/12:30/15:30/18:30/21:30 UTC) son las que cumplen las dos condiciones a la vez
contra sus 4 ticks (08:27/12:27/16:27/20:27 UTC): que **nunca** redispare de gusto cuando
QStash entregó todo, y que **siempre** detecte un slot caído en el primer tick posterior. El
slot de las 05:30Z (02:30 PY) existe para las dos cosas: le da al panel las tareas del día
recién creadas por renovar (00:41 PY, ~40 min de corrida) antes de que arranque el turno, y a
la vez acorta el hueco nocturno lo suficiente para que el tick de las 08:27Z no dispare un
snapshot duplicado todos los días. Mover una hora de un lado sin mirar el otro no da error en
ningún lado — `tests/test_qstash_disparos.py` verifica ambas condiciones leyendo el umbral y
los ticks del propio `vigilante.yml`, y también que ningún workflow con disparo de QStash
tenga `schedule:` de vuelta.

**Zona horaria:** los crons de QStash van en **UTC**, no con el prefijo `CRON_TZ=America/Asuncion`
que QStash soporta. Sería más correcto en abstracto (se auto-ajustaría ante un cambio de ley),
pero mezclar las dos convenciones es peor que cualquiera de las dos: QStash se ajustaría solo
y los workflows no, y renovar quedaría desfasado una hora del snapshot sin que nadie lo note.
Hay un test que falla si alguien agrega `CRON_TZ`.

**El PAT:** fine-grained, con acceso **solo** a `ci-clickup` y permiso `Actions: Read and write`
(nada más). Vive en QStash como header forwardeado y en `.env` local. **Conviene crearlo sin
expiración:** si vence, el síntoma es que QStash entrega 401 y el panel se congela — el
vigilante taparía a medias los dos diarios, pero los mensuales quedarían sin disparo y nadie
se enteraría hasta notar un mes sin archivar.

**Riesgo residual:** ahora el disparo depende de QStash. Está fuera de la cadena que falló, y
tiene 3 reintentos propios por entrega, pero es un proveedor más. El vigilante cubre los dos
diarios; los dos mensuales quedan expuestos a que QStash falle.

### Incorporación de las 13 empresas nuevas (2026-07-31)

El Excel se cargó (commit `8c38a3c`) con datos reales de 13 empresas nuevas además de APOLO IMPORT SA y NEOMARKET SA: DUCHEFF SA, TRENTINO SA, LOGIPAR SA, DON JOSE AGROGANADERA SA, CASAGRANDE SA, BETANZOS SA, SANTA MONICA SA, TIEAGRI SA, COTA SA, MONTA SA, EMPOWER SA, SINERGIS SA y GREENPOINT SA — todas ya mapeadas en `EMPRESA_TO_KEY` (`doc_builder.py`) a `"GRUPO APOLO"`, sin cambios de código necesarios.

**Decisión sobre el `--desde` de la carga inicial:** `create_tasks.py` sin `--desde` genera periodos desde el 01/01/año hasta hoy — para 13 empresas nuevas eso da ~2221 periodos backfileados (verificado con `--dry-run` el 2026-07-31), la mayoría Diario/Semanal/Quincenal ya vencidos en rojo desde enero. Se decidió arrancar limpio: la carga inicial de estas 13 empresas debe correr **el 2026-08-01 (no antes)** con `--desde 2026-08-01` — ese día `generate_periods` calcula "hasta hoy" = "desde", así que cada tarea arranca en su período vigente (el Diario de hoy, el Mensual/Quincenal de agosto) sin arrastrar nada de meses anteriores. Corrido antes del 01/08 con ese mismo `--desde`, da ~0 periodos porque "hasta hoy" todavía es anterior a la fecha de `--desde` (`generate_periods` exige `p_start <= until`).

**Decisión sobre el orden cron vs. `create_tasks.py`:** se agregaron las 13 empresas a `renovar_diario.yml` el mismo 2026-07-31, antes de correr la carga inicial manual — a propósito, sabiendo la consecuencia: el cron del 01/08 (3:13 AM) va a crear folder/lista/campos/contenedora/primer periodo de las 13 vía `renovar_tareas.py` (idempotente, get-or-create), pero **sin compartir la List con los responsables** (`_share_list_with_responsables` solo existe en `create_tasks.py`, no en `renovar_tareas.py:main()`) — por lo tanto esas subtareas van a quedar con `assignees: []` en silencio (mismo comportamiento que el guest sin acceso, documentado arriba en "Permisos de auditores guest"). Se decidió aceptar esto en vez de esperar a correr `create_tasks.py` primero, porque el fix ya es rutina conocida: correr `reasignar_auditor.py --excel ci_clickup.xlsx` el 01/08 después del cron — detecta el assignee vacío contra el Excel, reasigna, y comparte/marca `[ACCIÓN MANUAL]` la List de cada sucursal. No hace falta correr `create_tasks.py` para estas 13 empresas si este flujo se sigue.

### Rename de sucursal NEOMARKET SA: MATRIZ → BOX MATRIZ y alta de LJ MATRIZ (2026-08-03)

El Excel renombró la sucursal `MATRIZ` de NEOMARKET SA a `BOX MATRIZ` (mismos códigos 2, 65, 91 más 3 nuevos: 161, 92, 59) y agregó `LJ MATRIZ` como sucursal nueva (cod 92, 59), siguiendo el mismo patrón que las demás sucursales `LJ ...` ya existentes.

Ningún script tiene nombres de sucursal hardcodeados — todo se resuelve desde la columna `SUCURSAL` del Excel. El único problema real fue del lado de ClickUp: el sistema no tenía ningún wrapper para renombrar una List — la API v2 sí lo soporta vía `PUT /list/{id}` con `{"name": ...}`, simplemente no estaba expuesto en `ClickUpClient` (distinto de los quirks reales sin solución documentados en "Quirks conocidos de la API ClickUp v2" más arriba, como la Docs API devolviendo 404, los campos de Space sin endpoint de eliminación, `add_guest_to_list`/`remove_guest_from_list` siendo exclusivos del plan Enterprise, o `columns.fields` rechazando UUIDs de campo personalizado con 400 — ninguno de esos aplica al rename de List). Se agregó `ClickUpClient.update_list_name(list_id, name)` (`clickup_api.py`, análogo a `update_list_statuses`) y se usó una sola vez, vía script ad hoc no versionado, para renombrar la List `MATRIZ` existente (`list_id` `901715375317`) a `BOX MATRIZ` preservando el mismo `list_id` y todo su historial de auditoría (checklists, evidencia, comentarios de las tareas 2, 65 y 91) — la alternativa de dejar que `create_tasks.py` creara una `BOX MATRIZ` vacía habría partido ese historial en dos Lists para siempre.

Los códigos de tarea nuevos (161, 92, 59 en BOX MATRIZ; 92, 59 en LJ MATRIZ) se crearon con `--desde 2026-08-03` (mismo día de la migración) para no arrastrar backfill histórico desde enero — mismo criterio que la carga inicial de las 13 empresas nuevas. `update_list_name` queda disponible en `clickup_api.py` como precedente reutilizable para cualquier futuro rename de sucursal.

**Advertencia para el Panel de Control:** los snapshots históricos van a mostrar `MATRIZ` como sucursal hasta el momento del rename (2026-08-03) y `BOX MATRIZ` de ahí en adelante, bajo el mismo `list_id` (`901715375317`) — sin ninguna discontinuidad real en ClickUp, pero sí un cambio de etiqueta visible si alguien filtra la pestaña Histórico o un CSV viejo por nombre de sucursal en un rango que cruce la migración.

**Regla operativa para futuros renames de sucursal:** cualquier rename de List debe hacerse en el mismo cambio que el rename correspondiente en `ci_clickup.xlsx`, y el Excel debe commitearse y pushearse junto con eso — si el nombre de la List y el valor de `SUCURSAL` no coinciden, el cron (`renovar_tareas.py` vía `create_list`, que resuelve por nombre exacto) crea una List paralela vacía en vez de reusar la ya renombrada.

Spec completo: `docs/superpowers/specs/2026-08-03-neomarket-box-matriz-lj-matriz-design.md`.

### Secrets requeridos en GitHub (Settings → Secrets → Actions)

| Secret | Valor |
|--------|-------|
| `CLICKUP_API_KEY` | API key de ClickUp |
| `CLICKUP_TEAM_ID` | `90171024921` |
| `CLICKUP_ADMIN_EMAIL` | `controlinternoauditorcampo9@apolo.com.py` |
| `CLICKUP_WATCHER_EMAILS` | `controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py` |

`QSTASH_TOKEN` y `GITHUB_DISPATCH_PAT` **no van acá**: ningún workflow los usa. Son solo
para correr `qstash_disparos.py` desde la PC, y viven en `.env` (ver "Variables de entorno"
arriba) y dentro de la propia configuración de QStash.

`panel_snapshot.yml` (Panel de Control) reusa `CLICKUP_API_KEY`/`CLICKUP_TEAM_ID` y además necesita `UPSTASH_REDIS_REST_URL`/`UPSTASH_REDIS_REST_TOKEN` — ver sección "Panel de Control" arriba. `archivar_no_ejecutadas.yml` y `purgar_instancias_antiguas.yml` también reusan `CLICKUP_API_KEY`/`CLICKUP_TEAM_ID` y necesitan esos mismos dos secrets de Upstash (el primero escribe el histórico en `panel:historico_no_ejecutadas`, ver sección "Archivado de tareas no ejecutadas" abajo; el segundo escribe el detalle archivado en `panel:instancias_archivadas`, ver sección "Purga de instancias antiguas" arriba).

### Task Scheduler local (respaldo, no es el principal)

`renovar_diario.bat` también existe para correr localmente si hace falta.
La tarea `CI_ClickUp_Renovar` está configurada en el Task Scheduler de Windows
pero solo corre si la sesión está activa (modo interactivo).

## Agregar una nueva sucursal a una empresa existente

1. Agregar filas en `ci_clickup.xlsx` con `EMPRESA` = empresa existente y `SUCURSAL` = nombre nuevo.
2. Ejecutar (solo crea la nueva lista, no toca las existentes gracias a `--sucursal`):
   ```bash
   python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "NUEVA SUC" --keep-old
   ```

## Agregar una nueva empresa

1. Agregar filas en `ci_clickup.xlsx` con `EMPRESA` = nombre de la empresa nueva y `SUCURSAL` = nombre de sucursal.
2. En `doc_builder.py`, agregar el mapeo en `EMPRESA_TO_KEY` y el marcador en `KNOWN_MARKERS`:
   ```python
   EMPRESA_TO_KEY = {
       "APOLO IMPORT SA": "GRUPO APOLO",
       "NUEVA EMPRESA SRL": "NUEVA EMPRESA",   # agregar aquí
   }
   KNOWN_MARKERS = ["GRUPO APOLO", "LOS JARDINES", "BOX", "NUEVA EMPRESA"]
   ```
3. En el Excel, las columnas de texto multi-empresa (Metodología, Premisas, Evidencia) deben seguir el formato:
   ```
   GRUPO APOLO: <contenido>
   NUEVA EMPRESA: <contenido>
   ```
4. Ejecutar:
   ```bash
   python create_tasks.py --empresa "NUEVA EMPRESA SRL" --anio 2026 --excel ci_clickup.xlsx
   ```
   Se crea automáticamente el folder `{EMPRESA}` (o se reutiliza si ya existe, compartido por todas las sucursales de esa empresa) y una lista `{SUCURSAL}` por cada sucursal, con una tarea contenedora por sector (o por definición de tarea si no hay sector) dentro de cada lista.
   El Space (`Control Interno`) ya existe y es compartido por todas las empresas — no hace falta crear uno nuevo.

## Usuarios pendientes de invitar a ClickUp

Estos correos no están en el workspace y sus tareas quedaron sin asignar. Invitarlos desde **Settings → Members → Invite**, luego re-ejecutar el script (las tareas existentes no se duplican, pero tampoco se actualizan los assignees):

- `controlinternoauditorcampo1@apolo.com.py`
- `controlinternoauditorcampo2@apolo.com.py`
- `controlinternoauditorcampo5@apolo.com.py`

## Quirks conocidos de la API ClickUp v2

- `GET /team/{team_id}/space`: se usa para resolver el Space por nombre fijo (`CLICKUP_SPACE_NAME` en `renovar_tareas.py`, hoy `Control Interno`), no por el nombre de la empresa — el nombre debe coincidir exactamente con el Space en ClickUp; si no existe, el script falla con ValueError en vez de crearlo.
- `--anio` usa ASCII (no `--año`) — `ñ` falla en Windows cmd.exe por codificación CP850/CP437
- `create_list`: payload solo con `statuses`, NO incluir `status` (conflicto → 400)
- `create_custom_field`: respuesta es `{"field": {"id": "..."}}`, no `{"id": "..."}`
- `add_checklist_item`: endpoint es `/checklist/{id}/checklist_item` (sin prefijo `/task/{id}`)
- Docs API (`/workspaces/{id}/docs`): devuelve 404 en este plan — la metodología va en la descripción de la tarea
- `add_watcher`: usa PUT a `/task/{id}` con body `{"watchers": {"add": [user_id]}}`
- `delete_list`: `DELETE /list/{list_id}` — elimina la lista y todas sus tareas en cascada
- `create_list`: el POST ignora completamente el payload `statuses` — los statuses correctos se aplican con un PUT inmediato después de crear (`update_list_statuses`); `"override_statuses": True` solo funciona en PUT, no en POST
- `DELETE/PUT /list/{id}/field/{fid}`: devuelve **405 siempre** — no hay endpoint para renombrar ni eliminar campos customizados vía API v2; la única forma es eliminar la lista completa y recrearla
- Campos de Space (`GET /space/{id}/field`) tampoco tienen endpoint de eliminación funcional en nuestro plan
- `POST /list/{id}/view` y `PUT /view/{id}`: el payload `columns.fields` **solo acepta campos built-in** (`assignee`, `dueDate`, `dateUpdated`, etc.) — incluir un UUID de campo personalizado devuelve 400. Las columnas de campos custom (Resultado, Criterio, Evidencia) deben habilitarse manualmente en la UI: abrir la "Vista CI" → ícono de columnas → activar cada campo.
- `create_list_view` (`clickup_api.py`) corre en cada corrida (`renovar_tareas.py:main()` y `create_tasks.py`) y hace `PUT /view/{id}` sobre "Vista CI" si ya existe. **Bug corregido (2026-08-05):** antes pisaba siempre `filters` con el default hardcodeado (`{"fields": [], "show_closed": True}`), así que un filtro agregado a mano en la UI de ClickUp (ej. "Status is not EJECUTADO / NO EJECUTADO", para no ver tareas archivadas mezcladas con las pendientes — necesario porque el toggle nativo "ocultar cerradas" solo oculta status type `closed`, y NO EJECUTADO es type `done`, ver más abajo) se perdía sin aviso en la próxima corrida del cron. Ahora `create_list_view` lee los `filters` actuales de la vista vía el `GET /list/{id}/view` previo y los reenvía tal cual en el `PUT`, preservando cualquier filtro manual — solo una vista recién creada (sin filtro previo) recibe el default.
- `Add Guest To List` / `Remove Guest From List` (`POST`/`DELETE /list/{list_id}/guest/{guest_id}`): son endpoints exclusivos del **plan Enterprise** de ClickUp — en planes inferiores devuelven error y hay que compartir/revocar manualmente desde la UI. `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` devuelven `False` en ese caso en vez de propagar la excepción.

## Notificaciones ClickUp (comportamiento por defecto)

- **Asignación de tarea** → email inmediato al responsable
- **Cambio de status** → solo in-app, NO email (el usuario debe habilitarlo en Settings → Notifications)
- **@mención en comentario** → email inmediato
- **Due date próxima** → email (configurable por usuario)
- Las tareas existentes NO actualizan watchers/assignees al re-ejecutar el script — solo las nuevas los reciben

## Columnas del Excel (`ci_clickup.xlsx`)

| Columna | Uso |
|---------|-----|
| COD. TAREA | ID numérico de la tarea |
| CONTROLES ESPECÍFICOS | Nombre de la tarea |
| TIPO DE TAREA | Campo personalizado |
| ÁREA DE CONTROL | Campo personalizado |
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Cuatrimestral / Semestral / Anual / S/necesidad |
| EMPRESA | Filtro por empresa |
| SUCURSAL | Filtro por sucursal (MATRIZ / CDE / VILLA ELISA) |
| CORREO RESPONSABLE | Uno o varios, separados por coma |
| CRITERIO 0..6 | Ítems del checklist CRITERIOS |
| METODOLOGÍA ACTUALIZADA 2026 | Descripción: sección Metodología |
| PREMISAS | Descripción: sección Premisas |
| EVIDENCIA | Descripción: sección Evidencia requerida |
