# Historial de incidentes y decisiones — detalle completo

Narrativas que salieron del `CLAUDE.md` raíz el 2026-09-04 para no pagar ~7k tokens en cada
sesión. **No es material de archivo muerto:** cada bloque documenta qué se midió, qué se
descartó con evidencia y por qué la solución es la que es. Leerlo antes de re-investigar
cualquiera de estos temas — el raíz conserva solo la regla que sobrevivió, no el cómo se llegó.

Índice:
- [Resiliencia de la API de ClickUp: cuatro incidentes seguidos](#resiliencia-de-la-api-de-clickup-cuatro-incidentes-seguidos)
- [Bugs de `reasignar_auditor.py` (2026-08-11)](#bugs-de-reasignar_auditorpy-2026-08-11)
- [Degradación del schedule de GitHub Actions y `vigilante.yml`](#degradación-del-schedule-2026-08-2728-y-vigilanteyml)
- [Disparo desde QStash (2026-08-31)](#disparo-desde-qstash-2026-08-31--el-schedule-de-actions-quedó-fuera-del-camino)
- [Incorporación de las 13 empresas nuevas (2026-07-31)](#incorporación-de-las-13-empresas-nuevas-2026-07-31)
- [Rename de sucursal NEOMARKET SA (2026-08-03)](#rename-de-sucursal-neomarket-sa-matriz--box-matriz-y-alta-de-lj-matriz-2026-08-03)
- [Contenedora archivada desde la UI (2026-09-02 al 09-08)](#contenedora-archivada-desde-la-ui-duplicado-y-13-instancias-descartadas-en-silencio-2026-09-02-al-2026-09-08)
- [Evidencia ilegible borraba la instancia del panel (2026-09-08)](#un-valor-de-evidencia-ilegible-borraba-la-instancia-del-panel-para-siempre-2026-09-08)
- [Traslado de historial al mover una tarea de contenedora (2026-09-09)](#traslado-de-historial-al-mover-una-tarea-de-contenedora-2026-09-09)

---

## Resiliencia de la API de ClickUp: cuatro incidentes seguidos

Cuatro fallas distintas en nueve días, todas con la misma forma: `_request` no cubría un caso
transitorio y la corrida entera se caía. El fix acumulado vive en `clickup_api.py:_request`.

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


---

## Bugs de `reasignar_auditor.py` (2026-08-11)

Tres bugs encontrados el mismo día, en cascada: el segundo se descubrió al arreglar el primero,
y el tercero al aplicar el segundo contra ClickUp real.

- **Bug corregido (2026-08-11):** `open_subtareas` (`reasignar_auditor.py`) excluía solo `type == "closed"` (EJECUTADO) — las tareas `NO EJECUTADO` (`type: done`, ver "Archivado de tareas no ejecutadas" abajo) no son `closed`, así que seguían tratándose como "abiertas" y el script intentaba reasignarlas igual que PENDIENTE/EN EJECUCIÓN. Encontrado por un 400 real (`update_task_assignees` sobre una tarea ya archivada cuyo guest esperado todavía no tenía la List compartida) en la Tarea 50 de NEOMARKET SA / BOX AHO AHO. Fix: `open_subtareas` ahora excluye `type not in ("closed", "done")` — una tarea archivada es historial, no debe reasignarse ni disparar el guest-access sync.
- **Bug corregido (2026-08-11): el correo esperado se resolvía por sucursal entera (union de `CORREO RESPONSABLE` de todas sus filas), no por tarea.** `expected_correos_by_sucursal` agrupaba y unía todos los correos de una misma sucursal en una sola lista, y `sync_sucursal` asignaba esa lista completa a **cada** subtarea de la List — si BOX AHO AHO tenía 66 tareas de un auditor y 1 de otro, las 67 quedaban con ambos assignees. Reportado por el usuario tras notar que todas las tareas de esa sucursal se estaban co-asignando a los dos auditores en vez de solo la tarea correcta a cada uno. Fix: el correo esperado ahora se resuelve por `(código de tarea, sector)` (`expected_correos_by_sucursal` devuelve `{(cod, sector): correos}`) — un mismo código puede repetirse en sectores distintos de una misma sucursal, cada uno bajo su propia tarea contenedora y con su propio auditor (ver "Estructura por sector" arriba), así que agrupar solo por código también mezclaría sus correos. El sector efectivo de cada subtarea se lee de su tarea contenedora real en ClickUp (`_sector_de_contenedora`, por nombre de la contenedora vía `container_names[task["parent"]]`), no del Excel directamente, para no depender de que la fila correcta se infiera solo por código.
- **Bug corregido (2026-08-11), encontrado al aplicar el fix anterior contra ClickUp real: `update_task_assignees(add=desired_ids, rem=current_ids)` podía recibir el mismo id en `add` y en `rem` del mismo PUT.** Pasaba cuando una tarea ya tenía como assignee a uno de los correos co-asignados por el bug anterior (ej. BOX AHO AHO, donde el bug de arriba ya había dejado los dos correos de la sucursal en casi todas las tareas) y el correo correcto era uno de esos dos: `add` incluía ese id (porque es el correo deseado) y `rem` también (porque `rem` era `current_ids` completo, sin descontar la intersección con lo deseado). ClickUp remueve un id que aparece en ambas listas del mismo PUT en vez de conservarlo — resultado real: 67 de las 68 tareas abiertas de BOX AHO AHO quedaron sin ningún assignee tras correr `reasignar_auditor.py` (la única que no se tocó fue la que ya coincidía exactamente y por eso no generó ningún PUT). Fix: `add`/`rem` ahora son la diferencia de sets (`desired_set - current_set` / `current_set - desired_set`) — nunca comparten un id. Corregido reasignando manualmente BOX AHO AHO tras el fix; **cualquier otra sucursal que haya corrido `reasignar_auditor.py` (sin `--dry-run`) entre el primer fix de arriba y este** puede tener el mismo problema (tareas que deberían tener un solo assignee y quedaron en `assignees: []`) y conviene volver a correr `reasignar_auditor.py --excel ci_clickup.xlsx` sobre ella para confirmar.

---


## Degradación del schedule (2026-08-27/28) y `vigilante.yml`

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

---

## Disparo desde QStash (2026-08-31) — el `schedule` de Actions quedó fuera del camino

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

---

## Incorporación de las 13 empresas nuevas (2026-07-31)

El Excel se cargó (commit `8c38a3c`) con datos reales de 13 empresas nuevas además de APOLO IMPORT SA y NEOMARKET SA: DUCHEFF SA, TRENTINO SA, LOGIPAR SA, DON JOSE AGROGANADERA SA, CASAGRANDE SA, BETANZOS SA, SANTA MONICA SA, TIEAGRI SA, COTA SA, MONTA SA, EMPOWER SA, SINERGIS SA y GREENPOINT SA — todas ya mapeadas en `EMPRESA_TO_KEY` (`doc_builder.py`) a `"GRUPO APOLO"`, sin cambios de código necesarios.

**Decisión sobre el `--desde` de la carga inicial:** `create_tasks.py` sin `--desde` genera periodos desde el 01/01/año hasta hoy — para 13 empresas nuevas eso da ~2221 periodos backfileados (verificado con `--dry-run` el 2026-07-31), la mayoría Diario/Semanal/Quincenal ya vencidos en rojo desde enero. Se decidió arrancar limpio: la carga inicial de estas 13 empresas debe correr **el 2026-08-01 (no antes)** con `--desde 2026-08-01` — ese día `generate_periods` calcula "hasta hoy" = "desde", así que cada tarea arranca en su período vigente (el Diario de hoy, el Mensual/Quincenal de agosto) sin arrastrar nada de meses anteriores. Corrido antes del 01/08 con ese mismo `--desde`, da ~0 periodos porque "hasta hoy" todavía es anterior a la fecha de `--desde` (`generate_periods` exige `p_start <= until`).

**Decisión sobre el orden cron vs. `create_tasks.py`:** se agregaron las 13 empresas a `renovar_diario.yml` el mismo 2026-07-31, antes de correr la carga inicial manual — a propósito, sabiendo la consecuencia: el cron del 01/08 (3:13 AM) va a crear folder/lista/campos/contenedora/primer periodo de las 13 vía `renovar_tareas.py` (idempotente, get-or-create), pero **sin compartir la List con los responsables** (`_share_list_with_responsables` solo existe en `create_tasks.py`, no en `renovar_tareas.py:main()`) — por lo tanto esas subtareas van a quedar con `assignees: []` en silencio (mismo comportamiento que el guest sin acceso, documentado arriba en "Permisos de auditores guest"). Se decidió aceptar esto en vez de esperar a correr `create_tasks.py` primero, porque el fix ya es rutina conocida: correr `reasignar_auditor.py --excel ci_clickup.xlsx` el 01/08 después del cron — detecta el assignee vacío contra el Excel, reasigna, y comparte/marca `[ACCIÓN MANUAL]` la List de cada sucursal. No hace falta correr `create_tasks.py` para estas 13 empresas si este flujo se sigue.

---

## Rename de sucursal NEOMARKET SA: MATRIZ → BOX MATRIZ y alta de LJ MATRIZ (2026-08-03)

El Excel renombró la sucursal `MATRIZ` de NEOMARKET SA a `BOX MATRIZ` (mismos códigos 2, 65, 91 más 3 nuevos: 161, 92, 59) y agregó `LJ MATRIZ` como sucursal nueva (cod 92, 59), siguiendo el mismo patrón que las demás sucursales `LJ ...` ya existentes.

Ningún script tiene nombres de sucursal hardcodeados — todo se resuelve desde la columna `SUCURSAL` del Excel. El único problema real fue del lado de ClickUp: el sistema no tenía ningún wrapper para renombrar una List — la API v2 sí lo soporta vía `PUT /list/{id}` con `{"name": ...}`, simplemente no estaba expuesto en `ClickUpClient` (distinto de los quirks reales sin solución documentados en "Quirks conocidos de la API ClickUp v2" más arriba, como la Docs API devolviendo 404, los campos de Space sin endpoint de eliminación, `add_guest_to_list`/`remove_guest_from_list` siendo exclusivos del plan Enterprise, o `columns.fields` rechazando UUIDs de campo personalizado con 400 — ninguno de esos aplica al rename de List). Se agregó `ClickUpClient.update_list_name(list_id, name)` (`clickup_api.py`, análogo a `update_list_statuses`) y se usó una sola vez, vía script ad hoc no versionado, para renombrar la List `MATRIZ` existente (`list_id` `901715375317`) a `BOX MATRIZ` preservando el mismo `list_id` y todo su historial de auditoría (checklists, evidencia, comentarios de las tareas 2, 65 y 91) — la alternativa de dejar que `create_tasks.py` creara una `BOX MATRIZ` vacía habría partido ese historial en dos Lists para siempre.

Los códigos de tarea nuevos (161, 92, 59 en BOX MATRIZ; 92, 59 en LJ MATRIZ) se crearon con `--desde 2026-08-03` (mismo día de la migración) para no arrastrar backfill histórico desde enero — mismo criterio que la carga inicial de las 13 empresas nuevas. `update_list_name` queda disponible en `clickup_api.py` como precedente reutilizable para cualquier futuro rename de sucursal.

**Advertencia para el Panel de Control:** los snapshots históricos van a mostrar `MATRIZ` como sucursal hasta el momento del rename (2026-08-03) y `BOX MATRIZ` de ahí en adelante, bajo el mismo `list_id` (`901715375317`) — sin ninguna discontinuidad real en ClickUp, pero sí un cambio de etiqueta visible si alguien filtra la pestaña Histórico o un CSV viejo por nombre de sucursal en un rango que cruce la migración.

**Regla operativa para futuros renames de sucursal:** cualquier rename de List debe hacerse en el mismo cambio que el rename correspondiente en `ci_clickup.xlsx`, y el Excel debe commitearse y pushearse junto con eso — si el nombre de la List y el valor de `SUCURSAL` no coinciden, el cron (`renovar_tareas.py` vía `create_list`, que resuelve por nombre exacto) crea una List paralela vacía en vez de reusar la ya renombrada.

Spec completo: `docs/superpowers/specs/2026-08-03-neomarket-box-matriz-lj-matriz-design.md`.


## Contenedora archivada desde la UI: duplicado y 13 instancias descartadas en silencio (2026-09-02 al 2026-09-08)

El **2026-09-02 07:59** alguien archivó desde la UI de ClickUp la tarea contenedora
`CAMARAS` de BOX MARIANO (`86e2dkkmr`, creada el 2026-07-20). ClickUp archivó la
contenedora y 17 de sus subtareas, pero dejó **13 vivas** colgando de ella.

Todo el daño posterior sale de una sola línea: **`get_all_tasks` no pide `archived=true`**
(la API v2 asume `false`), así que lo archivado no existe para ningún script.

1. `get_or_create_container` no encontró `CAMARAS` entre las vivas y **creó una segunda**
   (`86e33r9jw`) el 2026-09-03 00:52.
2. `existing_names` (`renovar_tareas.py`) está acotado a las subtareas *de esa
   contenedora*, y la nueva estaba vacía → **recreó 3 instancias que ya existían**:
   `136 Septiembre`, `137 Septiembre`, `138 Semana 36`.
3. Las 13 subtareas vivas quedaron con `parent` fuera del mapa `containers` →
   `container_name=""` → `resolve_excel_def` cae al fallback `sector=""`, que para
   NEOMARKET no existe → `{}` → descarte. El Excel estaba **bien**: los cods 136/137/138
   sí están para BOX MARIANO / sector CAMARAS.

El mismo patrón `containers = {t["id"]: t["name"] ... if t.get("parent") is None}` estaba
repetido en 5 archivos, así que las 13 desaparecían del panel (solo un WARN), y
`archivar_no_ejecutadas.py`, `purgar_instancias_antiguas.py` y `reasignar_auditor.py` las
salteaban; `exportar_tareas.py` las exportaba con Sector y Frecuencia en blanco.

### Lo medido

Un barrido del Space entero encontró **una sola** contenedora archivada y exactamente esas
13 huérfanas — pero destapó algo mayor: **44 subtareas archivadas a mano** (17 bajo la
contenedora archivada, 25 más en BOX MARIANO con padre vivo, 2 en BOX ARATIRI).

| | ClickUp | Panel (snapshot del 2026-09-08 09:32) |
|---|---|---|
| Subtareas de BOX MARIANO | 322 | **267** |
| Sector CAMARAS, julio + agosto | 30 | **0** |

`panel:instancias_archivadas` tenía **0** registros de BOX MARIANO: la purga tampoco ve
archivadas, así que nada se había salvado. Casi todas las 25 archivadas con padre vivo eran
`no ejecutado` de julio — **incumplimientos que salieron del denominador**, inflando el % de
cumplimiento de julio/agosto de esa sucursal en silencio. Dos de BOX ARATIRI eran
`pendiente` de Semana 36 (semana en curso), invisibles tanto para el auditor como para el
panel.

La API **no expone historial de tarea**: `/task/{id}/history`, `/activity` y `/audit`
devuelven 404 en v2 y v1. El "quién archivó" solo se ve en el feed de Activity de la tarea
en la UI.

### La corrección de datos (2026-09-08)

Verificado antes de tocar nada: **cero colisiones de nombre** en los tres cruces
(archivadas vs. contenedora destino, archivadas de CAMARAS vs. las 10 huérfanas únicas que
se movían al mismo destino).

- Las 17 archivadas bajo `86e2dkkmr`: desarchivadas y re-parenteadas a `86e33r9jw`.
- Las 10 huérfanas vivas únicas: re-parenteadas a `86e33r9jw`.
- Las 26 archivadas con padre vivo (BOX MARIANO + BOX ARATIRI): desarchivadas.
- Las 3 duplicadas: a borrar (0/2 ítems de checklist tildados, sin `5 RESULTADO` ni
  `6 COMENTARIOS` — no se pierde trabajo; la copia gemela bajo la contenedora viva se
  conserva).
- `86e2dkkmr` queda archivada y vacía — inofensiva.

Resultado: 322 subtareas vivas en BOX MARIANO, **0 sin sector resoluble**.

Las dos operaciones se verificaron primero en una tarea sola: `PUT /task/{id}`
`{"archived": false}` desarchiva, y `PUT /task/{id}` `{"parent": <id>}` mueve la subtarea
**preservando status, checklist y lista**.

### Lo que dejó como regla

- `ClickUpClient.get_archived_tasks` es el **único** punto que pide `archived=true`.
- `get_or_create_container`: antes de crear, busca el nombre entre las contenedoras
  archivadas; si aparece, la **desarchiva y la reusa**. Mientras el Excel siga pidiendo ese
  sector, archivarla fue un error, así que se auto-cura en la corrida siguiente en vez de
  duplicar. El request extra solo se paga en el caso raro de "no existe viva".
- `renovar_tareas.container_names_for_list` reemplaza el dict repetido en los 5 archivos:
  pide las archivadas **solo si quedó alguna subtarea con el padre sin resolver**, así que
  en el caso normal no cuesta ningún request extra.
- Efecto lateral deseado: las `NO EJECUTADO` que estaban archivadas vuelven al alcance de
  `purgar_instancias_antiguas.py`, que ahora sí va a persistir su detalle en
  `panel:instancias_archivadas` antes de borrarlas. Antes se acumulaban invisibles para
  siempre.
- `es_candidata` (`archivar_no_ejecutadas.py`) excluye el status type **`done`** junto con
  `closed`. Salió de esta misma limpieza: NO EJECUTADO es `done`, así que una tarea ya
  archivada volvía a salir candidata y **duplicaba su registro** en
  `panel:historico_no_ejecutadas` en cada corrida. En la operación normal está enmascarado
  porque `purgar_instancias_antiguas.py` la borra un mes después, antes de que llegue un
  segundo archivado — solo muerde con una población que sobrevive a la purga, como estas 3
  de CAMARAS (ya estaban en el histórico desde el 05/08 y el dry-run del 08/09 las volvió a
  listar). Mismo criterio que `open_subtareas` en `reasignar_auditor.py`.
- Sigue sin cubrirse: **archivar una subtarea suelta desde la UI la saca del panel sin
  dejar rastro** (el cache la poda por `seen_ids`). El fix resuelve la contenedora, no esto.

## Un valor de evidencia ilegible borraba la instancia del panel para siempre (2026-09-08)

Apareció al verificar la corrida posterior al arreglo de la contenedora archivada, en un
WARN que antes no estaba: `86e2kjtmk: could not convert string to float: '745.604-133426'`.

Un auditor cargó el ítem de checklist de **Tarea 128 "Conteos de Seguridad" – Agosto 2026 –
BOX LUQUE** con dos números en el mismo campo:

```
Faltante — Evidencia:-745.604 - Ajuste:133426
```

`_normalizar_evidencia` (`exportar_tareas.py`) lo reduce a `745,604-133426` — descarta las
letras, pero no puede saber que hay dos números — y `_evidencia_a_numero`
(`generar_snapshot_panel.py`) reventaba con `ValueError` al hacer `float()`. La excepción
subía por `checklist_criterios` → `instance_to_dict` → `_fetch_one`, que reintenta 3 veces y
devuelve `None`: **la instancia entera quedaba fuera del snapshot**. Confirmado ausente del
`panel:snapshot` publicado a las 12:17 UTC.

Lo grave no era el dato perdido sino que **el fallo es determinista**: ninguna corrida futura
la iba a recuperar sola, a diferencia de un error transitorio de API. Y `fetch_instances`
levanta `RuntimeError` si más del 50% de los refetch fallan, así que si el patrón de carga se
generalizaba rompía el snapshot completo.

El cache tenía la versión vieja y limpia de esa tarea (`evidencia: 0`, `date_updated` de
mayo), así que el disparador fue la edición reciente del auditor: `date_updated` cambió →
refetch → parse → excepción.

**Fix:** `_evidencia_a_numero` devuelve `None` si el string no queda numérico, en vez de
propagar. Se eligió ese punto y no `_normalizar_evidencia`, que es delicada y está bien
testeada, y cuyo string crudo el CSV de `exportar_tareas.py` ya escribe tal cual sin
reventar. `None` es el mismo valor que ya tiene un ítem sin sufijo de evidencia, así que
`necesita_revision_de_calidad` la agarra sola (`not c.get("evidencia")` matchea `None`,
línea 120) y la refetchea a diario, y la pestaña Calidad la marca como
`anomalia_sin_evidencia` si el criterio está tildado y la tarea declara CON ANOMALÍAS — el
auditor se entera de que hay que corregir la carga, en vez de que el número se adivine.

## Traslado de historial al mover una tarea de contenedora (2026-09-09)

Tres cambios de ubicación pedidos sobre NEOMARKET SA / CPA (commit del Excel `c73390a`):
la **124** salió de `CPA PANADERIA/ADMINISTRACION` a `CPA PANADERIA/MATRIZ`, la **116** salió
de `CPA ATOMATADOS/DEPOSITO` a `CPA PANADERIA/MATRIZ` (cambia de List, no solo de contenedora)
y la **141** se agregó en `CPA PANADERIA/MATRIZ` sin historial que mover. Las tres pasaron a
Cesar Caceres (`eduardo.caceres@amiria.com.py`); en MATRIZ conviven con la 16 y la 89, que
siguen siendo de Marcio — `reasignar_auditor.py` resuelve por `(cod, sector)`, así que no chocan.

**El `PUT /task/{id}` con `{"parent": ...}` alcanza también para cruzar de List.** Se movieron
5 instancias vivas (124: Julio ejecutado, Agosto no ejecutado, Septiembre pendiente; 116: Agosto
no ejecutado, Septiembre ejecutado) y se comparó cada una contra un snapshot previo: status,
los 6 campos personalizados, checklist CRITERIOS, fechas, descripción, asignados y **los 2
adjuntos de WhatsApp de la 116 Septiembre** quedaron idénticos. El motivo verificado de que los
campos sobrevivan al cruce de List es que `GET /list/{id}/field` devuelve **los mismos UUIDs**
en las dos Lists (son heredados del Folder, no creados por Lista como sugiere
`create_custom_field`). La alternativa de recrear la tarea en el destino y borrar la vieja
habría perdido los adjuntos, que `instance_to_dict` no captura.

**La ubicación vieja era un error de carga, no un hecho histórico:** los comentarios cargados
por el propio auditor en la 116 Septiembre ("inventario de insumos local realizado ... CPA
MATRIZ") y en la 124 Julio ("arqueo de fondo fijo, en la sucursal de CPA - MATRIZ") ya decían
MATRIZ mientras las tareas vivían en ADMINISTRACION y en ATOMATADOS. Por eso se reapuntó también
el historial de Upstash y no solo lo vivo: 4 registros de `panel:historico_no_ejecutadas`
(116 Julio ×2 — duplicado del re-archivado ya conocido —, 116 Agosto, 124 Agosto) y 1 de
`panel:instancias_archivadas` (**116 Julio 2026, purgada el 05/09: solo existía ahí, ningún
`PUT` la alcanzaba**). Se cambiaron únicamente `sucursal` y `sector_lista`, con backup previo de
las dos claves completas; los conteos quedaron iguales (2250 y 517).

**La 141 puede vivir en dos sectores de la misma List:** `run()` arma `existing_names` desde
`container_tasks` (hijos de esa contenedora), no desde la List entera, así que la Septiembre 2026
de ADMINISTRACION no bloquea la creación de la de MATRIZ. Y `generate_periods` incluye los
períodos que **se superponen** con `[desde, until]`, así que con el `--desde <hoy>` del cron el
Mensual de septiembre se crea igual el 10/09, no hay que esperar a octubre.

### Los dos huérfanos que quedaron a la vista en el mismo barrido

El `[WARN] Código N no reconocido en el Excel` de `generar_snapshot_panel.py` es el único aviso
de que una fila borrada del Excel dejó instancias que el panel ya no cuenta. Había dos:

- **Tarea 138, Julio 2026, `CPA ATOMATADOS/PRODUCCION` (`86e2dyr32`) — se dejó.** La fila
  `138/CPA ATOMATADOS/PRODUCCION/Mensual` vivió en el Excel entre el 16/07 (`b1af5be`) y el
  21/07 (`46e9a6a`); la instancia se creó en esa ventana y **se ejecutó**: SIN ANOMALÍAS, con
  el comentario "No cuentan con cámara de frío actualmente" — o sea, se verificó que la sucursal
  no tiene cámara y por eso se sacó el control. Es evidencia de trabajo hecho: borrarla destruye
  el registro y re-agregar la fila resucitaría el control. Costo aceptado: julio de CPA
  ATOMATADOS se calcula sobre 11 instancias en vez de 12, y la que falta es una cumplida (el %
  sale levemente más bajo que la realidad).
- **Tarea 126, Agosto 2026, `DON JOSE AGROGANADERA SA / MATRIZ / Agroganaderas` (`86e2kk1tr`) —
  se borró.** La fila se sacó el 08/09 (`c11aa7e`) al pasar el control a GUAZU RENDA y YASYRETA.
  La instancia estaba en `NO EJECUTADO` (archivada el 05/09, antes del cambio) y **vacía**: sin
  resultado, sin comentario, sin criterios tildados, sin adjuntos, sin comentarios de ClickUp.
  Además no se limpiaba sola nunca: `purgar_instancias_antiguas.py` toma la frecuencia de
  `resolve_excel_def`, que ya devolvía `""`, y `""` no está en `FRECUENCIAS_PURGABLES` — la purga
  del 5/10 la iba a saltear para siempre. Se borró con `delete_task` conservando su registro de
  `panel:historico_no_ejecutadas` (que existe justamente para sobrevivir al borrado, así que la
  pestaña Histórico sigue mostrando que en agosto no se ejecutó) y el % de agosto de DJA MATRIZ
  no cambia, porque el panel ya la descartaba. Backup del JSON completo de la tarea antes de
  borrar.

- **Tarea 103, `MONTA SA` y `GREENPOINT SA` / MATRIZ, 3er y 4to Trimestre 2026 — se borraron
  (2026-11-27).** La fila se sacó el 13/10 (`51b9ed5`) con los dos trimestres ya creados. Las 4
  (`86e2kk2pz`, `86e3hbav1`, `86e2kk2z7`, `86e3hbahd`) estaban en PENDIENTE y vacías: sin
  resultado, comentario, criterios tildados ni adjuntos. Siendo Trimestral no las alcanza ni el
  archivado ni la purga, así que iban a quedar vencidas en rojo para siempre en la List del
  auditor. No tenían registro en Upstash (nunca pasaron a `NO EJECUTADO`). Backup del JSON
  completo antes de borrar.

La regla operativa que salió de todo esto vive en `CLAUDE.md`, sección "Mover o eliminar una
tarea del Excel".

## Upstash agotó el ancho de banda mensual y el panel dejó de iniciar sesión (2026-10-25)

- **Síntoma:** el login del panel daba error. Desde el 2026-10-25 12:30 UTC todas las corridas de
  `panel_snapshot.yml` fallan en 25 s con `403` en el primer `GET panel:instances_cache`.
- **Medido el 2026-10-26:** Upstash rechaza **todo** comando, incluso `DBSIZE` y `GET`, con
  `ERR This database has reached current Fixed plan limits`. Que fallen también las lecturas
  descarta "memoria llena" (256 MB solo bloquearía escrituras): es la cuota mensual de ancho de
  banda, que el 2026-10-15 ya iba 7 de 10 GB. `login.py` consulta el rate-limit en Upstash antes
  de mirar la contraseña, así que el login muere con la base.
- **Por qué no alcanzó el fix del 2026-10-15** (auto-refresh con `?desde=`): ese fix sacó las
  descargas repetidas de las pestañas abiertas, pero cada corrida del snapshot sigue moviendo ~4
  valores de ~9 MB (leer cache + archivadas, escribir snapshot + cache) × 6 corridas/día, más
  ~9 MB por cada carga del panel y por cada pestaña abierta cada vez que se publica un snapshot
  nuevo. Solo el script ya ronda los 5–6 GB/mes.
- **Descartado: migrar a Supabase o Neon.** Sus planes gratis tienen 5 GB/mes de egress (Supabase
  documenta 5 GB sin cache + 5 GB con cache), igual o menos que Upstash; con el mismo tamaño de
  payload se hubieran cortado antes. El problema es el tamaño de lo que viaja, no el proveedor.
- **Arreglo:** `upstash_json.py` guarda los 4 valores grandes como gzip+base64 y
  `panel/api/snapshot.py` se lo manda al navegador con `Content-Encoding: gzip` sin
  descomprimirlo. Con el fixture del panel, 1160 KB pasan a 40 KB en Upstash; con datos reales se
  espera bastante menos que eso (son menos repetitivos), pero igual un orden de magnitud.


## Subtareas archivadas a mano desde la UI: BOX MOG octubre con 23 esperadas y 100% (2026-12-10)

- **Síntoma:** en Evolución, NEOMARKET SA / BOX MOG mostraba octubre con 100% de cumplimiento
  y solo 23 esperadas, contra más de 100 en agosto y septiembre. El resto de las sucursales de
  NEOMARKET seguía con 130 a 170 instancias por mes.
- **Causa:** alguien archivó a mano, desde la UI de ClickUp, 170 subtareas de la List BOX MOG:
  122 el 01/12 entre las 07 y las 08 h, 44 el 02/12 a las 12 h y 4 el 10/12 (horas de Paraguay).
  Eran 104 NO EJECUTADO de octubre, 43 NO EJECUTADO y 17 PENDIENTE de noviembre y 5 de diciembre;
  la mayoría de ADMINISTRACION (107) y LINEA DE CAJA (28). `get_all_tasks` no devuelve
  archivadas, así que en octubre solo quedaban visibles las 26 EJECUTADO, y por eso el 100%. El
  porcentaje de noviembre también estaba inflado: se ocultaban 17 pendientes.
- **Daño colateral:** la purga del 05/12 tampoco las vio. Las 104 de octubre seguían en ClickUp
  pero no tenían registro en `panel:instancias_archivadas`. No se perdió nada: estaban archivadas,
  no borradas.
- **Quién lo hizo:** la API no lo expone; solo se ve en el feed de Activity de la tarea. Que
  siguiera pasando el 10/12 indica que alguien lo usa para "limpiar" su vista de las NO EJECUTADO,
  que el toggle de ocultar cerradas no esconde. Lo correcto es un filtro por status en la vista.
- **Corrección:** se desarchivaron las 170 con `ClickUpClient.unarchive_task` (0 fallas).
  `fetch_instances` ahora pide las archivadas y las suma a las vivas, avisando con
  `[AVISO] ... subtarea(s) archivada(s)`. Archivar ya no cambia el porcentaje del panel.
- **Costo en minutos de Actions, medido:** la primera versión pedía las archivadas List por List
  (54 requests). En serie eran 22,4 s por corrida. En paralelo bajaba a ~4 s, pero solo con cuota
  libre: el paso "Generar snapshot" ya hace ~150 requests en ~91 s, o sea que va al tope de
  **100 req/min** de ClickUp (`X-Ratelimit-Limit: 100`). Con la cuota agotada, una medición tardó
  65 s esperando el reset. Contra un límite de tasa, paralelizar no ahorra nada: 54 requests son
  ~30 s igual. Con el redondeo por corrida, eso pasaba las corridas cortas de 2 a 3 min
  facturados (~60–150 min/mes). Se cambió a **un solo request para todo el Space**,
  `GET /team/{id}/task?space_ids[]=...&archived=true&subtasks=true`
  (`get_archived_tasks_in_space`, ~0,5 s), verificado contra ClickUp real: devuelve solo las
  archivadas, subtareas incluidas, cada una con su `list.id`.
- **Qué sigue sin cubrirse:** `archivar_no_ejecutadas.py`, `purgar_instancias_antiguas.py` y
  `reasignar_auditor.py` siguen sin ver las subtareas archivadas. Una tarea archivada a mano en
  NO EJECUTADO no se purga nunca: queda viva en ClickUp y el panel la sigue mostrando, sin pérdida
  de datos.
