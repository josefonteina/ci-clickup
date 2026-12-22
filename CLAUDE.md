# CI ClickUp — Control Interno en ClickUp

Sistema Python que lee `ci_clickup.xlsx` y mantiene en ClickUp las tareas de auditoría de 14
empresas (una subtarea por período, con campos personalizados, checklist de criterios, metodología
y responsable), más un dashboard web de cumplimiento (`panel/`).

## Mapa de la documentación

| Archivo | Qué tiene | Cuándo leerlo |
|---|---|---|
| `CLAUDE.md` (este) | Arquitectura, comandos, reglas vigentes | Siempre cargado |
| `panel/CLAUDE.md` | Detalle del dashboard | Antes de tocar `panel/`, `generar_snapshot_panel.py`, `exportar_tareas.py` o lo que escribe en Upstash |
| `docs/referencia-detallada.md` | El porqué, las mediciones y los bugs detrás de cada regla de este archivo | Antes de cambiar el comportamiento de esa parte |
| `docs/panel-detalle.md` | El porqué y la historia de cada decisión del panel, por fecha | Buscar ahí antes de "corregir" algo del panel |
| `docs/historial-incidentes.md` | Incidentes de la API, schedule/QStash, Upstash, renames, traslados, archivados a mano | Antes de re-investigar esos temas |
| `docs/superpowers/specs/` y `plans/` | Spec y plan de cada cambio, por fecha | A demanda |

**Al agregar contexto:** acá va la *regla*, en una línea; la *historia* (mediciones, descartes, qué
falló primero) va a `docs/`.

## Arquitectura

```
excel_parser.py                 lee ci_clickup.xlsx → list[dict]
doc_builder.py                  markdown de la descripción, por empresa
clickup_api.py                  cliente REST ClickUp API v2 (único punto de retry: _request)
create_tasks.py                 alta inicial: folder, listas, campos y tareas
renovar_tareas.py               renovación diaria; también los helpers compartidos (ubicaciones, contenedoras, períodos)
reasignar_auditor.py            sincroniza el responsable de las tareas abiertas contra el Excel
archivar_no_ejecutadas.py       mensual: vencidas sin cerrar → status NO EJECUTADO
purgar_instancias_antiguas.py   mensual: borra de ClickUp las NO EJECUTADO viejas, previa copia en Upstash
limpiar_tareas.py               borra las listas de una empresa (tareas en cascada)
exportar_tareas.py              CSV gerencial de todas las empresas (solo lectura)
generar_snapshot_panel.py       arma el snapshot del panel y lo publica en Upstash
upstash_json.py                 compresión de los valores grandes de Upstash
unidades_evidencia.py           unidad (Gs, casos, kg...) de la evidencia de cada criterio
informe_ejecutivo_mensual.py    Informe Ejecutivo Mensual en Word (solo local: en .gitignore, igual que su test; requiere python-docx)
qstash_disparos.py              registra en QStash los disparos de los workflows
feriados.json                   feriados nacionales de Paraguay 2026-2027
sucursales_coordenadas.json     lat/lng por (empresa, sucursal) para la pestaña Mapa
panel/                          dashboard: frontend estático + funciones serverless (Vercel)
.github/workflows/              renovar_diario, panel_snapshot, archivar_no_ejecutadas, purgar_instancias_antiguas, vigilante
tests/                          pytest
```

## Cómo ejecutar

`--empresa` acepta varias en `create_tasks`, `limpiar_tareas`, `archivar_no_ejecutadas` y
`purgar_instancias_antiguas`; una sola en `renovar_tareas` y `reasignar_auditor`.

```bash
# Tests
python -m pytest tests/ -v
cd panel && npm test

# Alta. --dry-run no toca ClickUp; --keep-old conserva las listas existentes (sin él las elimina)
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde <hoy> --dry-run
python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde <hoy> --sucursal CDE --keep-old
python create_tasks.py --todas --excluir "NEOMARKET SA" --anio 2026 --excel ci_clickup.xlsx --dry-run

# Renovación manual / backfill puntual. Sin --desde crea todos los períodos faltantes desde el 01/01
python renovar_tareas.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --desde 2026-06-30

# Reasignar responsables según CORREO RESPONSABLE. --cod acota a esos códigos sin tocar el resto
python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO" --cod 97

# Archivar vencidas (--empresa acota). --revertir: ver "Archivado"
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --revertir --dry-run

# Purgar NO EJECUTADO anteriores al mes pasado (borrado irreversible; --empresa acota)
python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run

# Eliminar las listas de una empresa (borrado irreversible; no tiene --dry-run)
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE --excel ci_clickup.xlsx

# CSV gerencial (default: reporte_ci_{fecha}.csv)
python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv

# Snapshot del panel. --forzar (repetible) refetchea esa tarea ignorando el cache; acepta id o URL
python generar_snapshot_panel.py --excel ci_clickup.xlsx --forzar https://app.clickup.com/t/<id>

# Disparos en QStash (upsert idempotente). --borrar-ajenos limpia los que ya no están en DISPAROS
python qstash_disparos.py --dry-run
python qstash_disparos.py --listar

# Informe Ejecutivo Mensual. Sin --mes toma el mes anterior; --snapshot evita tocar Upstash
python informe_ejecutivo_mensual.py --mes 2026-08 --snapshot snapshot.json
```

- `archivar_no_ejecutadas.py`, `--revertir` y `purgar_instancias_antiguas.py`: correr siempre
  `--dry-run` primero.
- **Informe Ejecutivo:** se guarda como `Informe_Ejecutivo_Mensual_<Mes>_<Año>.docx` en la raíz
  (ignorado por git). Estructura fija: Resumen, Supermercados (subgrupos BOX/LJ/CPA/CD),
  Distribuidoras, Patrimoniales, Varios (por empresa) y Conclusiones; sin recomendaciones ni meses
  posteriores al del informe.
- El argumento es `--anio`, en ASCII: la `ñ` falla en cmd.exe.

## Variables de entorno

`.env` está en gitignore; nunca commitear credenciales.

| Variable | Dónde | Valor / uso |
|---|---|---|
| `CLICKUP_API_KEY` | `.env`, GitHub | API key |
| `CLICKUP_TEAM_ID` | `.env`, GitHub | `90171024921` |
| `CLICKUP_ADMIN_EMAIL` | `.env`, GitHub | `controlinternoauditorcampo9@apolo.com.py` |
| `CLICKUP_WATCHER_EMAILS` | `.env`, GitHub | `controlinternoauditorcampo9@apolo.com.py,gtecontrolinterno@apolo.com.py`; si falta, cae al admin |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | `.env`, GitHub, Vercel | snapshot, archivado, purga, informe, login y panel |
| `PANEL_PASSWORD` | Vercel | contraseña compartida del panel |
| `PANEL_SESSION_SECRET` | Vercel | firma HMAC de la cookie de sesión |
| `GEMINI_API_KEY` | Vercel | chat de IA (Google AI Studio, capa gratis) |
| `QSTASH_TOKEN` | solo `.env` | consola de Upstash → QStash → Details |
| `GITHUB_DISPATCH_PAT` | solo `.env` | PAT fine-grained, solo repo ci-clickup, "Actions: Read and write", sin expiración |

## Jerarquía en ClickUp

Todo vive en el Space `Control Interno` (constante `CLICKUP_SPACE_NAME`; si no existe, `ValueError`).
Los Spaces `APOLO IMPORT SA`, `NEOMARKET SA` y `CONTROL INTERNO` son legacy y no se usan.

```
Folder = {EMPRESA}
  └─ List = {SUCURSAL}
      └─ Contenedora = {SECTOR}, o "Tarea {cod}: {nombre}" si la fila no tiene SECTOR
          │   (organizativa: sin fechas, asignado, watchers ni checklist; siempre en PENDIENTE)
          └─ Subtarea = "Tarea {cod}: {nombre} - {período}"
```

Statuses: `PENDIENTE` (open), `EN EJECUCIÓN` (custom), `EJECUTADO` (closed), `NO EJECUTADO` (done:
ClickUp admite un solo status `closed` por List). Por eso, al filtrar "abiertas" hay que excluir
`closed` **y** `done`.

- **Empresas agrupadas por área:** una empresa cuyas filas declaran todas `ÁREA DE CONTROL =
  PATRIMONIALES` (hoy BETANZOS, CASAGRANDE, COTA, SANTA MONICA y TIEAGRI) no tiene Folder propio: es
  una List con su nombre dentro del Folder `PATRIMONIALES`. Se agrupa sola, sin tocar código;
  mezclar esa área con otras es `ValueError`. Es solo presentación: `empresa` y `sucursal` salen
  siempre del Excel.
- **La traducción (empresa, sucursal) ↔ (folder, lista) vive solo en `renovar_tareas.mapa_ubicaciones`**
  y su inversa `resolver_ubicacion`. Recalcularla en otro lado haría que el cron escriba en un lugar
  y el snapshot lea de otro, sin ningún error.
- **Sin Subfolders dentro de los Folders del sistema:** la API no devuelve sus Lists y el cron las
  recrearía vacías. `verificar_sin_subfolders` corta la corrida. Ya se evaluó y descartó pasar a
  Folder/Subfolder/List por sector.
- `limpiar_tareas.py` borra solo las Lists que el Excel atribuye a la empresa pedida, nunca el Folder
  (bajo `PATRIMONIALES` se llevaría a las hermanas). Un Folder vacío se borra aparte con
  `ClickUpClient.delete_folder`.
- El Folder `GERENCIA` es ajeno al sistema: no tocarlo.

## Estructura de cada subtarea

- **Período en el nombre:** Diario `2026-06-26` · Semanal `Semana 27 2026` · Quincenal `1ra Quincena
  Julio 2026` · Mensual `Junio 2026` · Trimestral `3er Trimestre 2026` · Cuatrimestral `2do
  Cuatrimestre 2026` · Semestral `H1 2026` · Anual `Año 2026`.
- **Campos:** `1 AREA DE CONTROL`, `2 COD. TAREA`, `3 FRECUENCIA`, `4 TIPO DE TAREA`, `5 RESULTADO`
  (SIN ANOMALÍAS / CON ANOMALÍAS), `6 COMENTARIOS`. El prefijo fuerza el orden, que ClickUp hace
  alfabético.
- **Checklist `CRITERIOS`:** un ítem por criterio, `{CRITERIO} — Evidencia: 0`; el auditor tilda si
  hubo anomalía y edita el número. "Sin anomalías" no lleva sufijo. Son ítems y no campos porque un
  campo de List aparece en todas las tareas hermanas.
- **Descripción:** Metodología + Premisas + Evidencia requerida, del Excel.
- **Asignados** de `CORREO RESPONSABLE`; **watchers** de `CLICKUP_WATCHER_EMAILS`; `private: true`;
  start/due date = inicio y fin del período.

## Estructura por sector

Hoy todas las filas del Excel traen `SECTOR`. Las definiciones que comparten sector comparten
contenedora; se decide por el dato, nunca por el nombre de la empresa. Un mismo `cod` puede correr en
varios sectores de la misma sucursal, así que **toda clave que identifique una instancia incluye el
sector**.

- El sector de una subtarea se resuelve siempre con `renovar_tareas.container_names_for_list`, nunca
  con un dict armado a mano: ese no ve las contenedoras archivadas desde la UI y la tarea desaparece
  del panel, del archivado y de la purga en silencio.
- `get_or_create_container` desarchiva y reusa una contenedora archivada en vez de duplicarla, y
  devuelve a PENDIENTE las que el Excel pide (cerrada, se esconde en las vistas junto con sus
  subtareas). A propósito no toca las tareas top-level que el Excel no pide.

## Modelo de períodos

No se usa la recurrencia de ClickUp (salta de mes si se cierra tarde): hay **una tarea por período**,
creada por la corrida diaria al llegar su fecha de inicio. Es idempotente por nombre exacto. Las
vencidas quedan en rojo a propósito. Diario omite domingos y feriados (`feriados.json`).

**`S/necesidad` (a demanda):** una sola instancia abierta a la vez, sin due date, con la fecha de
creación en el nombre. Al cerrarse, la corrida siguiente crea la próxima; si sigue abierta,
`_run_bajo_demanda` la **rueda** a hoy con un `PUT` (`rodar_task`). No volver a borrar y recrear:
gastaba ~11 min diarios de Actions, mandaba un email por día al auditor y perdía lo cargado.
Consecuencia aceptada: los cambios de criterio o metodología llegan recién con la próxima instancia,
y los de responsable con `reasignar_auditor.py`.

## Resiliencia de la API de ClickUp

- `clickup_api.py:_request` es el único punto de retry para todos los verbos: 6 intentos ante `429`,
  `>= 500` y `Timeout` (30 s por request), respetando `Retry-After`. Otro `4xx` es un error real.
- Reintentar es seguro porque **toda creación es get-or-create por nombre**; mantenerlo así.
- `get_all_tasks` se pide **una vez por List** y se reparte vía `all_list_tasks`/`existing_tasks`;
  nunca dentro de un loop por tarea. El límite es de 100 req/min: paralelizar no ahorra tiempo.
- Cada sucursal corre en su `try/except` (con `sys.exit(1)` al final si alguna falló) y cada empresa
  en su step con `continue-on-error`: una caída no aborta el resto.
- Riesgo aceptado: no hay throttle proactivo; una ráfaga densa puede agotar los 6 intentos.

## Permisos de auditores guest: acceso por List, no por Folder

Los auditores son **Guests**. Compartir siempre a nivel de **List**: el acceso a un Folder se hereda a
todas sus Lists y expone las demás sucursales; `private: true` no lo evita.

- Este plan no permite compartir Lists por API: `add_guest_to_list`/`remove_guest_from_list`
  devuelven `False` y el script imprime `[ACCIÓN MANUAL]` con la List y el correo, para hacerlo en la UI.
- Si el guest no tiene la List compartida, `create_task` crea la tarea con `assignees: []` **sin
  error**, y `update_task_assignees` devuelve 400.
- `CORREO RESPONSABLE` del Excel es la única fuente de verdad. **Alta o rotación:** actualizar el
  Excel → `create_tasks.py` si es alta → compartir la List a mano si salió `[ACCIÓN MANUAL]` →
  `reasignar_auditor.py`, que detecta solo las diferencias, incluido el assignee vacío.
- En `reasignar_auditor.py`: solo tareas abiertas; el correo esperado se resuelve por `(cod, sector)`,
  no por sucursal, con el sector leído de la contenedora real; `add` y `rem` son diferencia de sets
  (ClickUp remueve un id que esté en ambas listas).
- Sin verificar: que `permission_level="view"` alcance para que el guest edite sus tareas. Si no puede
  tildar el checklist, subirlo a `"edit"`.

## Reporte gerencial (`exportar_tareas.py`)

Una fila por tarea/período. Solo exporta los criterios **tildados**, renumerados desde 1.

- `Tipo de Tarea`, `Área de Control` y `Frecuencia` salen del Excel, no del campo de ClickUp.
  `Responsable(s)` es el `username`, con el correo como fallback.
- Fechas en hora de Paraguay. Las celdas se sanitizan contra CSV formula injection.
- `_normalizar_evidencia` usa formato paraguayo (punto = miles, coma = decimal): `27,52 kg` →
  `27,52`. `_evidencia_a_numero` (snapshot) devuelve `None` ante un valor ilegible, **nunca propaga
  `ValueError`**: haría desaparecer la instancia del panel para siempre.

## Panel de Control (dashboard web)

Solo lectura, para gerencia y auditores: 7 pestañas (Ejecutivo, Resumen, Desglose, Anomalías,
Evolución, Calidad, Mapa) y un chat de IA.

```
QStash → panel_snapshot.yml → generar_snapshot_panel.py → Upstash "panel:snapshot"
Vercel (Root Directory = panel/):
  panel/api/login.py · snapshot.py · chat.py   serverless (cookie HMAC, proxy a Gemini)
  panel/index.html + panel/js/*.js             estático; todo el cálculo de % es del navegador (metrics.js)
```

- Leer `panel/CLAUDE.md` antes de tocarlo: tiene asimetrías deliberadas que parecen bugs.
- Auth: una contraseña compartida, sin roles, con rate-limit en Upstash.
- QA local: `cd panel && npm run fixture && npm run dev` → `http://localhost:4321`, con datos
  sintéticos y cualquier contraseña. `/api/chat` solo se prueba con `vercel dev` o en el deploy.
- `npm test` cubre solo funciones puras; el wiring (`wire*`, listeners, dropdowns) se verifica
  mirando el panel en el navegador.

### Upstash: los valores grandes van comprimidos

`panel:snapshot`, `panel:instances_cache`, `panel:instancias_archivadas` y
`panel:historico_no_ejecutadas` se leen y escriben solo con `upstash_json.comprimir`/`descomprimir`,
nunca con `json.dumps`/`loads` directo: al agotarse el ancho de banda mensual, Upstash rechaza todos
los comandos y cae hasta el login. Las claves chicas van en JSON plano. `panel/api/snapshot.py`
duplica el prefijo en `PREFIJO_GZIP` (hay test). Supabase y Neon ya se descartaron.

## Archivado de tareas no ejecutadas

El día 5, `archivar_no_ejecutadas.py` pasa a **NO EJECUTADO** las tareas Diario/Semanal/Quincenal/
Mensual con due date anterior al mes en curso. No borra nada ni cambia el % (`isCumplida` las trata
como vencidas); `diasAtraso` les sigue creciendo, a propósito.

- **`COD_EXCLUIDOS = {2, 10, 26, 29, 69, 158, 159}`** (pueden cerrarse legítimamente mucho después)
  está en `archivar_no_ejecutadas.py` y en `purgar_instancias_antiguas.py`: cambiarlos juntos.
- Tras agregar un cod, correr `--revertir`: devuelve a PENDIENTE lo ya archivado de esos cods y lo da
  de baja del histórico. Es idempotente.
- `panel:historico_no_ejecutadas` es el log de cuándo se archivó cada tarea. El panel ya no lo lee.
- "Ocultar cerradas" de ClickUp no esconde NO EJECUTADO; hace falta un filtro por status en la vista.

## Cache incremental del snapshot del panel

`fetch_instances` cachea en `panel:instances_cache` e invalida **solo** por `date_updated`. Perder el
cache es inocuo: refetchea todo. Dos cambios no lo invalidan:

- **Editar `TIPO DE TAREA`, `ÁREA DE CONTROL` o `FRECUENCIA` en el Excel:** correr `--forzar` con los
  task_id afectados, o el panel sirve el valor viejo para siempre.
- **Corregir el checklist de una tarea cerrada** (ClickUp no mueve `date_updated`): lo cubre un
  barrido diario que refetchea todo lo que la pestaña Calidad marcaría en el año (marca
  `panel:ultima_revision_calidad`). `--forzar` si no puede esperar.

`necesita_revision_de_calidad` es a propósito un superconjunto de los detectores de tareas cerradas de
`metrics.js`: nunca puede ser más angosta. `sin_responsable` queda afuera porque reasignar sí mueve
`date_updated`.

## Purga de instancias antiguas (NO EJECUTADO)

El día 5, `purgar_instancias_antiguas.py` borra de ClickUp las `NO EJECUTADO` de esas mismas 4
frecuencias vencidas antes del primer día del **mes anterior** (mes calendario, no ventana móvil).

- Persiste el detalle en `panel:instancias_archivadas` **antes** de borrar, sucursal por sucursal; si
  falla la escritura, no borra nada de esa sucursal.
- `EJECUTADO` nunca se purga: suele tener adjuntos, que `instance_to_dict` no captura.
- La clave natural es `(empresa, sucursal, cod, periodo, sector_lista)` y está en la purga, en
  `merge_instancias` (snapshot) y en `claveNatural` (`metrics.js`): cambiar las tres juntas. Sin el
  sector se borran tareas sin persistirlas.
- El panel mezcla vivas y purgadas; ante conflicto gana la viva.

## GitHub Actions

Repo privado: `https://github.com/josefonteina/ci-clickup`. Los 4 workflows de trabajo los dispara
**QStash** por `workflow_dispatch`; solo `vigilante.yml` tiene `schedule:`. A mano: Actions → Run workflow.

| Workflow | Hora Paraguay |
|---|---|
| `renovar_diario.yml` | 00:41 |
| `panel_snapshot.yml` | 02:30, 06:30, 09:30, 12:30, 15:30, 18:30 |
| `archivar_no_ejecutadas.yml` | día 5, 06:13 |
| `purgar_instancias_antiguas.yml` | día 5, 08:43 (archivar tarda ~47 min y la purga depende de él) |
| `vigilante.yml` | 05:27, 09:27, 13:27, 17:27: redispara renovar y el snapshot si no llegaron |

- `renovar_diario.yml` tiene un step por empresa: **una empresa nueva se agrega ahí**. Hoy: APOLO
  IMPORT, NEOMARKET, DUCHEFF, TRENTINO, LOGIPAR, DON JOSE AGROGANADERA, CASAGRANDE, BETANZOS, SANTA
  MONICA, TIEAGRI, COTA, MONTA, EMPOWER y GREENPOINT (todas SA).
- Año y fecha se calculan una vez por corrida, en hora Paraguay (step `hoy`); no hardcodearlos ni usar
  `$(date ...)` inline ni `TZ='America/Asuncion'`, que cae en silencio a UTC si falta tzdata.
- Paraguay es UTC-3 fijo desde octubre 2024. Si cambia: `qstash_disparos.py`, `vigilante.yml` y
  `PARAGUAY_TZ` (`exportar_tareas.py`), los tres juntos.

### Historia del disparo: por qué QStash y no el `schedule` de Actions

GitHub descartaba slots sin dejar rastro y atrasaba otros hasta 12 h (medido; no re-investigarlo).

- No volver a agregar `schedule:` a los 4 workflows (hay test). Los crons de QStash van en UTC, sin
  `CRON_TZ` (hay test).
- Las 6 horas del snapshot están acopladas a los 4 ticks del vigilante (umbral de 210 min): moverlas
  juntas (hay test).
- El vigilante es un respaldo parcial, porque él mismo es un `schedule`. Los dos mensuales no tienen.
- Si vence el PAT, QStash recibe 401 y todo se detiene sin aviso.
- Para saber si un disparo corrió, mirar `gh run list`, no las fechas de creación en ClickUp.
- `date -d '3 hours 30 minutes ago'` devuelve `now + 2h30m`: usar una sola unidad (`210 minutes ago`).

Respaldo local: `renovar_diario.bat`, tarea `CI_ClickUp_Renovar` del Task Scheduler (solo con sesión activa).

## Agregar o renombrar una sucursal

**Agregar:**
1. Filas en `ci_clickup.xlsx` con la `EMPRESA` existente y la `SUCURSAL` nueva.
2. Coordenadas en `sucursales_coordenadas.json` (Google Maps → clic derecho → copiar). Hay test;
   aplica también a renames.
3. `create_tasks.py --empresa "X" --sucursal "NUEVA SUC" --keep-old --desde <hoy> --anio 2026 --excel ci_clickup.xlsx`

**Renombrar:** `ClickUpClient.update_list_name(list_id, name)`, que preserva el `list_id` y el
historial, junto con el cambio de `SUCURSAL` en el Excel, commiteados a la vez. Si no coinciden, el
cron crea una List paralela vacía.

## Agregar una nueva empresa

1. Filas en `ci_clickup.xlsx`, y coordenadas de cada sucursal.
2. En `doc_builder.py`, mapearla en `EMPRESA_TO_KEY`. Solo si usa un marcador nuevo, agregarlo a
   `KNOWN_MARKERS` (hoy `GRUPO APOLO`, `LOS JARDINES`, `BOX`).
3. Metodología, Premisas y Evidencia del Excel llevan una sección por marcador: `GRUPO APOLO: <contenido>`.
4. Agregar su step en `renovar_diario.yml`.
5. `create_tasks.py` con **`--desde <hoy>`**: sin eso crea todos los períodos vencidos desde enero.
6. Si el cron corrió antes que `create_tasks.py`, las subtareas quedaron sin asignar: correr
   `reasignar_auditor.py`.

El Folder y las Lists se crean solos; el Space ya existe.

## Mover o eliminar una tarea del Excel: el historial hay que trasladarlo a mano

Sacar una fila o cambiarle `SUCURSAL`/`SECTOR` no toca las instancias existentes: el panel las descarta
con un `[WARN] Código N no reconocido en el Excel` (el único aviso: mirarlo tras cada cambio de Excel)
y la purga las saltea para siempre.

**Al mover**, todo en el mismo cambio:

1. Editar el Excel y **commitear + pushear antes del cron de las 00:41**, o el cron recrea el período
   en la ubicación vieja.
2. Mover cada instancia viva con `PUT /task/{id}` y `{"parent": <contenedora nueva>}`; preserva todo y
   sirve también entre Lists del mismo Folder. No recrearla: se pierden los adjuntos.
3. Reapuntar `sucursal`/`sector_lista` en `panel:historico_no_ejecutadas` y
   `panel:instancias_archivadas`, con backup previo de las dos claves.
4. `reasignar_auditor.py` si cambia el responsable, y `generar_snapshot_panel.py --forzar <ids>`.

**Al eliminar**, decidir instancia por instancia: las ejecutadas se dejan (son evidencia, aunque salen
del % de su mes); las `NO EJECUTADO` vacías se borran con `delete_task`, conservando su registro en
`panel:historico_no_ejecutadas`.

## Quirks conocidos de la API ClickUp v2

- `create_list`: el POST ignora `statuses`; se aplican con un `PUT` posterior (`update_list_statuses`,
  `override_statuses: true`). No mandar `status` en el payload (400).
- `create_custom_field` responde `{"field": {"id": ...}}`. Los campos no se pueden renombrar ni
  eliminar por API (405).
- Endpoint de ítems: `/checklist/{id}/checklist_item`, sin prefijo de tarea. Watchers:
  `PUT /task/{id}` con `{"watchers": {"add": [id]}}`.
- Vistas: `columns.fields` solo acepta campos built-in (un UUID da 400); las columnas de campos custom
  de "Vista CI" se activan en la UI. `create_list_view` corre a diario y debe reenviar los `filters`
  actuales para no pisar los puestos a mano.
- **Lo archivado desde la UI es invisible por defecto** (`archived=false`). Solo lo piden
  `get_archived_tasks` (por List) y `get_archived_tasks_in_space`, que usa el snapshot para que archivar
  a mano no cambie el %: un único request para todo el Space, nunca uno por List. Archivar, purgar y
  reasignar no ven esas subtareas. Desarchivar: `unarchive_task`.
- No hay historial de tareas por API: quién hizo qué se ve en Activity, en la UI. La Docs API da 404.
- Notificaciones: asignación y @mención mandan email inmediato; el cambio de status, solo in-app.
- Re-ejecutar los scripts no actualiza assignees ni watchers de las tareas existentes.

## Columnas del Excel (`ci_clickup.xlsx`)

| Columna | Uso |
|---|---|
| COD. TAREA | ID numérico |
| CONTROLES ESPECÍFICOS | Nombre de la tarea |
| TIPO DE TAREA, ÁREA DE CONTROL | Campos personalizados |
| FRECUENCIA | Diario / Semanal / Quincenal / Mensual / Trimestral / Cuatrimestral / Semestral / Anual / S/necesidad |
| EMPRESA, SUCURSAL, SECTOR | Ubicación (Folder, List, contenedora) |
| CORREO RESPONSABLE | Uno o varios, separados por coma |
| CRITERIO 0..6 | Ítems del checklist |
| METODOLOGÍA ACTUALIZADA 2026, PREMISAS, EVIDENCIA | Secciones de la descripción |

**Todo criterio nuevo necesita su unidad en `unidades_evidencia.py`** (`UNIDADES`, u
`OVERRIDES_POR_GRUPO` si cambia entre GRUPO APOLO y BOX); hay un test que falla si falta. Es manual a
propósito: el texto de `EVIDENCIA` no es confiable para deducirla.
