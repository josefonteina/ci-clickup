# CI ClickUp — Control Interno en ClickUp

Sistema Python que lee un Excel y crea tareas de auditoría en ClickUp con campos personalizados, checklists de criterios, descripción con metodología y asignación de responsables.


## Mapa de la documentación

Este archivo es el contexto **siempre cargado**. Dos bloques se movieron el 2026-09-04 para
bajar de ~40k a ~11k tokens por sesión, sin perder una línea de conocimiento:

| Archivo | Qué tiene | Cuándo se carga |
|---|---|---|
| `CLAUDE.md` (este) | Arquitectura, comandos, invariantes vigentes | Siempre |
| `panel/CLAUDE.md` | Todo el detalle del dashboard web | Al tocar archivos de `panel/` — o leerlo a mano antes de tocar `generar_snapshot_panel.py`, que vive en la raíz |
| `docs/historial-incidentes.md` | Narrativas medidas: los 4 incidentes de la API, la degradación del schedule, QStash, los bugs de `reasignar_auditor.py`, el rename de sucursal, las 13 empresas | A demanda, antes de re-investigar cualquiera de esos temas |
| `docs/superpowers/specs/` y `plans/` | Spec y plan de cada cambio, por fecha | A demanda |

**Regla al agregar contexto nuevo:** la *regla* que hay que respetar va acá, en una línea; la
*historia* de cómo se llegó (mediciones, qué se descartó con evidencia, qué falló primero) va al
archivo de historial o al spec correspondiente.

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
unidades_evidencia.py                  → unidad (Gs, casos, unidades, kg...) en que se carga la evidencia de cada criterio; viaja en el snapshot
archivar_no_ejecutadas.py              → archivado mensual de tareas vencidas Diario/Semanal/Quincenal/Mensual al status NO EJECUTADO
purgar_instancias_antiguas.py          → purga mensual de tareas NO EJECUTADO con 60+ días, persistiendo su detalle en Upstash antes de borrarlas
informe_ejecutivo_mensual.py           → (solo local, en .gitignore junto con su test; requiere `pip install python-docx`) genera el INFORME EJECUTIVO MENSUAL (Word) desde panel:snapshot
qstash_disparos.py                     → registra en Upstash QStash los disparos programados de los 4 workflows (el `schedule` de Actions no se entrega — ver "Historia del disparo")
panel/                                  → dashboard web (Panel de Control): frontend estático + funciones serverless
                                          ⚠️ tiene su propio panel/CLAUDE.md — leerlo antes de tocar el panel
.github/workflows/renovar_diario.yml  → corre renovar_tareas.py a las 00:41 Paraguay (disparado por QStash)
.github/workflows/panel_snapshot.yml  → corre generar_snapshot_panel.py 6 veces al día, 02:30-18:30 Paraguay (disparado por QStash)
.github/workflows/vigilante.yml       → único que sigue en cron de Actions: 4 veces al día revisa si renovar y el snapshot llegaron, y los redispara si no (respaldo de QStash)
.github/workflows/archivar_no_ejecutadas.yml → corre archivar_no_ejecutadas.py el día 5 de cada mes (disparado por QStash)
.github/workflows/purgar_instancias_antiguas.yml → corre purgar_instancias_antiguas.py el día 5 de cada mes (disparado por QStash)
feriados.json                          → feriados nacionales Paraguay 2026-2027
sucursales_coordenadas.json            → lat/lng de cada (empresa, sucursal) para la pestaña Mapa del panel; viaja en el snapshot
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
# Borra solo las listas que el Excel le atribuye a esa empresa, nunca el Folder ni
# las listas hermanas (ver "empresas agrupadas por área" abajo).
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --excel ci_clickup.xlsx
python limpiar_tareas.py --empresa "APOLO IMPORT SA" --sucursal CDE --excel ci_clickup.xlsx
python limpiar_tareas.py --empresa "DUCHEFF SA" "TRENTINO SA" --excel ci_clickup.xlsx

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
# --cod acota la reasignacion a esos codigos de tarea, dejando intactas las demas tareas
# desincronizadas de la misma sucursal (el guest access se sigue calculando sobre la
# sucursal entera, para no revocarle la List al auditor de las tareas no filtradas)
python reasignar_auditor.py --excel ci_clickup.xlsx --cod 97

# Archivar tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se cerraron
# (status NO EJECUTADO) -- correr siempre --dry-run primero para revisar qué se archivaría
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"

# Tras agregar un cod a COD_EXCLUIDOS: devuelve a PENDIENTE lo que ya se habia archivado
# de ese cod y lo da de baja de panel:historico_no_ejecutadas. Idempotente.
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --revertir --dry-run
python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --revertir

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

# INFORME EJECUTIVO MENSUAL (Word) desde el snapshot del panel -- script solo local, no versionado. Sin --mes toma el mes anterior.
# Guarda Informe_Ejecutivo_Mensual_<Mes>_<Año>.docx en la raíz (ignorado por git: tiene datos de auditoría).
# Estructura fija: Resumen, Supermercados (subgrupos BOX/LJ/CPA/CD), Distribuidoras, Patrimoniales,
# Varios (por empresa) y Conclusiones; sin recomendaciones ni meses posteriores al del informe.
python informe_ejecutivo_mensual.py --mes 2026-08
python informe_ejecutivo_mensual.py --mes 2026-08 --snapshot snapshot.json   # sin tocar Upstash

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

**Excepción: empresas agrupadas por área.** Una empresa cuyas filas del Excel declaran todas
`ÁREA DE CONTROL = PATRIMONIALES` (hoy BETANZOS SA, CASAGRANDE SA, COTA SA, SANTA MONICA SA y
TIEAGRI SA) **no** tiene Folder propio: vive como una List llamada como la empresa dentro del
Folder `PATRIMONIALES`, y su sucursal desaparece del nombre. El layout Folder/List es solo
presentación de ClickUp — `empresa` y `sucursal` siguen saliendo del Excel en todo el resto del
sistema (panel, histórico, claves naturales, CSV), así que el panel sigue mostrando
`BETANZOS SA` / `MATRIZ` y no hubo nada que migrar en Upstash.

La traducción en las dos direcciones vive en un solo lugar, `renovar_tareas.mapa_ubicaciones`
(`{(empresa, sucursal): (folder, lista)}`), y su inversa `resolver_ubicacion` —
`folder_name_for`/`list_name_for` **leen** ese mapa, no recalculan la regla. Si se evaluara por
separado en cada punta, el cron escribiría en un lugar y el snapshot leería de otro, y el síntoma
sería que las tareas desaparecen del panel sin ningún error. `folders_conocidos(mapa)` permite
saltear un Folder ajeno (ej. `GERENCIA`) sin pedirle las listas.

⚠️ **Sin Subfolders dentro de los Folders del sistema.** ClickUp los tiene desde 2026, pero
`GET /space/{id}/folder` los devuelve mezclados con los Folders y `GET /folder/{id}/list` no trae
sus Lists: una List movida a un Subfolder desaparece para el sistema y el cron la recrea vacía.
`renovar_tareas.verificar_sin_subfolders` corta la corrida con `ValueError` en todos los scripts
que recorren Folders; un Subfolder bajo un Folder ajeno (ej. `GERENCIA`) no molesta. Evaluado el
2026-09-28 y descartado pasar a Folder=empresa/Subfolder=sucursal/List=sector: 50 → 249 Lists,
~5x requests por corrida y 249 "Vista CI" para configurar a mano.

⚠️ **Cualquier empresa nueva que declare `ÁREA DE CONTROL = PATRIMONIALES` se agrupa sola**, sin
tocar código — es la forma de dar de alta la 6ta. Una empresa que mezcle esa área con otras es
`ValueError`: una empresa vive en un solo Folder y adivinar cuál es peor que fallar.

⚠️ `limpiar_tareas.py` borra solo las Lists que el Excel le atribuye a la empresa pedida, nunca
todo lo que cuelga del Folder: bajo `PATRIMONIALES` eso se llevaría puestas a las 4 empresas
hermanas, en cascada y sin vuelta atrás. Por eso ahora lee el Excel (`--excel`, default
`ci_clickup.xlsx`) y nunca borra Folders — un Folder que quedó vacío se borra aparte con
`ClickUpClient.delete_folder`.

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

**El sector se resuelve siempre con `renovar_tareas.container_names_for_list`, nunca con un dict armado a mano.** Ese dict (`{t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}`) estaba repetido en 5 archivos y ninguno veía las contenedoras **archivadas** desde la UI: una subtarea viva colgando de una archivada quedaba con `sector=""`, el panel la descartaba en silencio y archivar/purgar/reasignar la salteaban (2026-09-02, `CAMARAS` de BOX MARIANO: 13 instancias, más 42 subtareas archivadas a mano que se habían ido del % de cumplimiento sin dejar rastro — detalle en `docs/historial-incidentes.md`). El helper pide las archivadas **solo si quedó algún padre sin resolver**, así que en el caso normal no cuesta ningún request extra. Del mismo incidente: `get_or_create_container` ahora **desarchiva y reusa** una contenedora archivada con el nombre pedido en vez de crear una duplicada — mientras el Excel siga pidiendo ese sector, archivarla fue un error.

**La contenedora vuelve sola a PENDIENTE.** `get_or_create_container` corrige el status de
toda contenedora que el Excel pide y encuentra fuera de PENDIENTE (`_asegurar_contenedora_pendiente`),
tanto la viva como la que acaba de desarchivar — así que el cron diario revisa todas una vez por
día, con 0 requests de lectura extra (el dict ya viene en las tareas que el caller pide una sola
vez por lista) y un PUT solo cuando hay desviación. Falla blando: si el PUT falla imprime `[WARN]`
y sigue. Una contenedora cerrada no rompe ningún número — el panel nunca lee su status, solo su
nombre (`container_names_for_list` → `sector_lista`) — pero una vista de ClickUp con "ocultar
cerradas" la esconde y se lleva con ella sus subtareas pendientes, y el auditor deja de ver su
trabajo (`TESORERIA` de LJ LAGUNA GRANDE, 2026-09-11). Cambiar el status del padre **no** toca a
las subtareas (verificado contra ClickUp real). **Alcance deliberado:** solo las contenedoras que
el Excel pide — una tarea top-level suelta en una lista CI (huérfana de un sector removido, o
creada a mano) no se toca, cerrarla puede ser legítimo. ClickUp no ofrece nada nativo para esto:
no hay lock por tarea ni permisos de status, y una Automation no sirve — habría que crear una por
Folder (el folder `GERENCIA` tiene tareas top-level manuales que sí se cierran), vive fuera de git,
y su acción puede re-disparar su propio trigger y agotar la cuota mensual de acciones del workspace.

## Permisos de auditores guest: acceso por List, no por Folder

Los auditores están dados de alta en el workspace de ClickUp como **Guests**. El acceso compartido debe darse siempre a nivel de **List** (una sucursal), nunca a nivel de **Folder** (una empresa) — el acceso a Folder se hereda automáticamente a todas las Lists de adentro, exponiendo las tareas de todas las sucursales (y sus auditores) a cualquier guest que tenga ese acceso. El flag `"private": True` con el que se crean las tareas no evita esto: solo protege frente a alguien sin ningún acceso al contenedor, no frente a un guest que ya tiene acceso al Folder.

**Confirmado en este workspace (2026-07-13):** ni el sharing de List por API (`add_guest_to_list`/`remove_guest_from_list`) ni la asignación directa de un guest sin acceso a la List funcionan de punta a punta en este plan de ClickUp:
- `update_task_assignees` (usado por `reasignar_auditor.py`) devuelve **400 Bad Request** si el guest no tiene la List compartida — no fallo silencioso, error real (atrapado, no rompe el script).
- `create_task` con un guest sin acceso a la List crea la tarea igual, pero con `assignees: []` — falla en silencio, sin error.

- `create_tasks.py` crea las subtareas con `renovar_tareas.run(..., assign=True)` — resuelve `CORREO RESPONSABLE` del Excel y asigna directo al crear, igual que `renovar_tareas.py` (cron diario). **Riesgo aceptado (2026-07-13, revertido a pedido):** si la List todavía no fue compartida con el guest en la UI (ver `_share_list_with_responsables` abajo, que también puede caer en `[ACCIÓN MANUAL]`), la asignación falla en silencio (`assignees: []`) sin ningún error — en ese caso hay que compartir la List a mano y correr `reasignar_auditor.py --excel ci_clickup.xlsx` para esa sucursal (ya detecta el assignee vacío como una diferencia contra el Excel, sin declarar nada aparte). `create_tasks.py --dry-run` no detecta este caso porque no toca ClickUp.
- `reasignar_auditor.py` es el mecanismo para corregir asignaciones fallidas en silencio y para rotaciones: agrupa `CORREO RESPONSABLE` de `ci_clickup.xlsx` por sucursal (`expected_correos_by_sucursal`) y compara ese correo esperado contra el assignee actual de cada subtarea abierta de esa List (`sync_sucursal`). Si difieren (incluida una subtarea sin ningún assignee), reasigna. No hace falta declarar quién era el auditor anterior — se detecta solo comparando contra ClickUp.
- Si hubo al menos una reasignación en una List, `sync_sucursal` sincroniza también el guest access: comparte la List con los correos esperados y revoca a los que se quedaron sin ninguna tarea asignada ahí, vía `ClickUpClient.add_guest_to_list`/`remove_guest_from_list` — ambos devuelven `False` (sin excepción) si la API no lo permite, y el script imprime `[ACCIÓN MANUAL]` con la List y el correo exactos, sin abortar.
- **Tres bugs corregidos el 2026-08-11** — el detalle medido está en `docs/historial-incidentes.md`; las reglas que dejaron: (a) `open_subtareas` excluye `type not in ("closed", "done")`, porque una tarea `NO EJECUTADO` es historial y no debe reasignarse; (b) el correo esperado se resuelve por `(cod, sector)`, **nunca** por sucursal entera, y el sector efectivo se lee de la tarea contenedora real en ClickUp (`_sector_de_contenedora`), no del Excel; (c) `update_task_assignees` recibe `add`/`rem` como **diferencia de sets** — un id que aparece en las dos listas del mismo PUT lo remueve ClickUp en vez de conservarlo (dejó 67 de 68 tareas sin assignee cuando pasó).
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
- Cuando el auditor cierra la instancia (`EJECUTADO`), la siguiente corrida diaria de `renovar_tareas.py` (00:41 Paraguay, ver "GitHub Actions") detecta que no queda ninguna abierta y crea la próxima — demora de hasta ~24hs, no es instantáneo (el sistema no tiene webhooks de ClickUp).
- Si la instancia sigue abierta (no se ejecutó) al llegar la corrida diaria siguiente, **no se acumula**: `_run_bajo_demanda` (`renovar_tareas.py`) la **rueda** a hoy con un solo `PUT` (`ClickUpClient.rodar_task`: nombre + `start_date`), conservando checklist, campos, asignado y watchers. Si hubiera más de una abierta, rueda la más nueva y borra el resto. Si el `PUT` falla, no crea otra al lado: la deja como estaba y la corrida siguiente reintenta.
  - **Hasta el 2026-11-23 la borraba y la recreaba** (`delete_task` + `_crear_tarea`): ~9 requests por tarea, 81 tareas por día solo en NEOMARKET → **~11 de los ~30 min diarios de renovar** en la cuota de Actions, más un email de asignación diario al auditor por cada S/necesidad abierta, y la pérdida silenciosa de lo cargado sin cerrar. No volver a ese esquema.
  - **Consecuencia aceptada:** la instancia rodada conserva la descripción, el checklist y el asignado con los que se creó. Un cambio de `CRITERIO`/metodología en el Excel para una S/necesidad recién llega con la próxima instancia nueva (después de que se cierre la actual), y un cambio de `CORREO RESPONSABLE` se aplica con `reasignar_auditor.py`, como en el resto de las frecuencias.
- `create_tasks.py --dry-run` no puede predecir esta frecuencia (no toca ClickUp) — solo indica que es a demanda, sin contar periodos.

## Modelo de períodos (sin recurrencia nativa de ClickUp)

En vez de usar recurrencia de ClickUp (que salta al mes equivocado si se cierra tarde),
el sistema crea **una tarea por período**. GitHub Actions corre `renovar_tareas.py`
todos los días (00:41 AM Paraguay, ver sección "GitHub Actions" abajo) y crea los
períodos nuevos que hayan llegado a su fecha de inicio.

- Las tareas pasadas vencidas quedan en rojo (due date superada) — visibilidad de atrasos.
- Idempotente: nunca duplica; detecta por nombre exacto (abierta o cerrada).
- Diario: omite domingos y feriados nacionales de Paraguay (`feriados.json`).

### Resiliencia de la API de ClickUp

Cuatro incidentes entre el 2026-07-28 y el 2026-08-05 (429 en ráfaga, 429 en una escritura,
`Read timed out`, `500` genérico). **El detalle medido de cada uno está en
`docs/historial-incidentes.md`** — acá quedan solo las invariantes:

- `clickup_api.py:_request` es el **único** punto de retry, y lo usan los 4 verbos más
  `delete_list`: reintenta hasta 6 veces ante `429` o `>= 500` (respetando `Retry-After`) y ante
  `requests.exceptions.Timeout`, con `timeout=REQUEST_TIMEOUT` (30s) en cada request. Un `4xx`
  que no sea `429` no se reintenta: es un error real de datos o permisos.
- Reintentar es seguro porque **toda creación es get-or-create por nombre**
  (`get_or_create_folder`, `create_list`, `create_custom_field`, `create_dropdown_field`).
- `get_all_tasks` se pide **una sola vez por Lista** y se reparte a todos los grupos y tareas de
  esa Lista vía `all_list_tasks`/`existing_tasks`. Pedirlo por definición de tarea era lo que
  generaba ~945 requests redundantes por corrida — no volver a llamarlo dentro de un loop.
- `renovar_tareas.py:main()` procesa cada sucursal en su propio `try/except` y termina con
  `sys.exit(1)` si alguna falló; `renovar_diario.yml` corre cada empresa en un step aparte con
  `continue-on-error: true`. Una sucursal caída no debe abortar el resto de la corrida.
- **Riesgo residual aceptado:** el retry es reactivo, no hay throttle proactivo entre requests —
  una ráfaga de escritura lo bastante densa todavía puede agotar los 6 intentos.

## Reporte gerencial (`exportar_tareas.py`)

Recorre todas las empresas del Excel en ClickUp (Space → Folder → Lista → Tarea) y genera un único CSV (`reporte_ci_{fecha}.csv`, `utf-8-sig`) con una fila por tarea/período de todas las empresas juntas (columna `Empresa` para distinguir). Es de solo lectura — no modifica nada en ClickUp.

- Columnas fijas: `Empresa, Sucursal, Sector/Lista, Cod. Tarea, Nombre, Periodo, Tipo de Tarea, Área de Control, Frecuencia, Resultado, Comentarios, Responsable(s), Status, Fecha Inicio, Fecha Vencimiento, Fecha Actualización/Cierre`, seguidas de pares dinámicos `Criterio N, Evidencia N` (N = máximo de items de checklist entre todas las tareas exportadas).
- Solo se exportan los items del checklist `"CRITERIOS"` con `resolved: true` (tildados por el auditor como cumplidos en esa ejecución) — se renumeran desde 1 sobre ese subconjunto, no sobre la posición original en el checklist. Una tarea sin ningún criterio tildado no aporta columnas `Criterio N`/`Evidencia N` (igual que una tarea sin checklist).
- El texto de cada criterio cumplido se parsea con `parse_checklist_item` (inverso de `checklist_item_text`): si el item tiene el sufijo `— Evidencia: <lo que sea>`, separa criterio y número; si no matchea ese patrón (ej. tareas viejas de antes de 2026-06-30 que ya tenían un checklist `CRITERIOS` pero sin ese sufijo), deja el texto completo como criterio y la evidencia en blanco — no falla, no la descarta. El campo evidencia es siempre numérico, pero un auditor puede cargar texto libre (unidades, espacios) en vez de un entero limpio — `_normalizar_evidencia` (`exportar_tareas.py`) descarta letras/unidades/espacios y normaliza al formato numérico paraguayo (punto = miles, coma = decimal), preservando el decimal en vez de aplastarlo — ej. `27,52 kg` da evidencia `27,52` (no `2752`). `generar_snapshot_panel.py` (`_evidencia_a_numero`) convierte ese string a `int` si es entero o `float` si tiene decimal — y a `None` si no queda numérico ni así (**nunca propaga el `ValueError`**: un valor ilegible no debe costar la instancia entera. Caso real 2026-09-08, Tarea 128 de BOX LUQUE: `Evidencia:-745.604 - Ajuste:133426`, dos números en el mismo campo, normalizado a `745,604-133426` → la excepción subía a `instance_to_dict`, `_fetch_one` descartaba la instancia tras 3 reintentos y desaparecía del panel en **todas** las corridas futuras, porque el fallo es determinista. Degradado a `None`, si el criterio está tildado y la tarea declara CON ANOMALÍAS la pestaña Calidad lo marca como `anomalia_sin_evidencia`), y el panel (`formatEvidencia` en `panel/js/charts.js`) lo muestra con coma decimal en vez del punto que usa JS por defecto — desde el 2026-07-28 tambien agrupa los miles con punto (`Intl.NumberFormat("es-PY")`). Bug real detectado 2026-07-20 en Tarea 100 de BOX ARATIRI: antes del fix, ese sufijo con coma/unidad no matcheaba el regex original y el criterio quedaba con el `— Evidencia: 27,52 kg` pegado al texto, sin evidencia parseada.
- `Resultado` decodifica el valor crudo del campo dropdown (un índice numérico) contra sus opciones y muestra el texto (`SIN ANOMALÍAS`/`CON ANOMALÍAS`), no el índice.
- `Responsable(s)` muestra el nombre real del auditor (`username` de ClickUp, ej. "José Fonteina"), no su correo — antes del 2026-07-28 mostraba el correo genérico por rol (`controlinternoauditorcampoN@apolo.com.py`), que no permitía identificar al auditor de un vistazo. `responsables_str` (`exportar_tareas.py`, reusada también por `generar_snapshot_panel.py` para el campo `responsable` del panel) cae al correo por asignado puntual si a alguno le falta `username` cargado en ClickUp.
- `Tipo de Tarea`, `Área de Control` y `Frecuencia` se leen de `ci_clickup.xlsx` (por `empresa`+`cod`), no del campo de ClickUp — son atributos fijos de la definición de tarea que nunca deberían cambiar entre períodos; leerlos del Excel protege el reporte de una edición accidental de esos campos en ClickUp.
- Las columnas de fecha (`Fecha Inicio`, `Fecha Vencimiento`, `Fecha Actualización/Cierre`) se formatean en horario de Paraguay (`UTC-3` fijo, mismo criterio que el cron de GitHub Actions), no en UTC.
- Una tarea sin checklist `"CRITERIOS"` (ninguno de sus items o checklist ausente) simplemente no aporta columnas `Criterio N`/`Evidencia N` en su fila.
- Todos los cell values se sanitizan contra CSV formula injection antes de escribir (un valor que empieza con `=`, `+`, `-`, `@`, tab o retorno de carro se prefija con `'`) — el CSV está pensado para abrirse en Excel.
- El archivo generado (`reporte_ci_*.csv`) no se versiona (`.gitignore`) — contiene datos de auditoría (comentarios, evidencia, responsables).

## Panel de Control (dashboard web)

Dashboard de solo lectura para gerencia y auditores: % de cumplimiento y anomalías, en 7 pestañas
(Ejecutivo, Resumen, Desglose, Anomalías, Evolución, Calidad, Mapa) más un chat de IA. La pestaña
Histórico se quitó el 2026-11-26 a pedido del usuario (no aportaba y engordaba el snapshot):
`panel:historico_no_ejecutadas` ya no se embebe en `panel:snapshot` ni la consulta el chat.

```
QStash → .github/workflows/panel_snapshot.yml (6 disparos/día)
  └─ generar_snapshot_panel.py (raíz del repo): recorre ClickUp en paralelo, arma una fila por
       instancia, mezcla las vivas con las ya purgadas, y publica el JSON crudo en Upstash
       (clave "panel:snapshot")

Vercel (proyecto con Root Directory = panel/)
  ├─ panel/api/login.py · snapshot.py · chat.py  → serverless (cookie HMAC, proxy a Gemini)
  └─ panel/index.html + panel/js/*.js            → sitio estático; TODO el cálculo de % y
       clasificación se hace en el navegador (panel/js/metrics.js), nunca en el backend
```

📖 **Antes de tocar cualquier cosa del panel — incluido `generar_snapshot_panel.py`, que vive en
la raíz — leer `panel/CLAUDE.md`.** Ahí están las decisiones deliberadas, las asimetrías a
propósito y los bugs ya corregidos que es muy fácil "arreglar" de buena fe y volver a romper:
qué frecuencia entra al % de cada ventana de tiempo, las funciones distintas que responden
preguntas parecidas (`tareasBajaFrecuencia` vs. `bajaFrecuenciaVencida`, `filtrarPorVentana` vs.
`filtrarPorVentanaSinFrecuencia`), los seis lugares donde hay que declarar una pestaña nueva, y
por qué el chat inyecta la vista del panel en código y no por prompt.

- **Auth:** una sola contraseña compartida (`PANEL_PASSWORD`) para todo el equipo, sin filtrado
  por rol; sesión por cookie HMAC-firmada (`panel/api/_auth.py`), rate-limit en Upstash.
- **QA local:** `cd panel && npm run fixture && npm run dev` → `http://localhost:4321` contra un
  snapshot sintético de ~1670 instancias. El login del dev-server acepta cualquier contraseña y
  nunca se despliega. `panel/dev-server.mjs` **no proxea `/api/chat`**: el chat solo se prueba de
  punta a punta con `vercel dev` o en el deploy.
- **No hay harness de DOM:** `npm test` cubre solo funciones puras. Todo el wiring (las funciones
  `wire*` de `app.js`, dropdowns, listeners, atajos) es invisible para los tests y solo se
  verifica mirando el panel en el navegador.

| Dónde | Variable | Uso |
|-------|----------|-----|
| GitHub Actions secret + Vercel env var | `UPSTASH_REDIS_REST_URL` | URL REST de la base Upstash |
| GitHub Actions secret + Vercel env var | `UPSTASH_REDIS_REST_TOKEN` | Token de Upstash |
| Vercel env var | `PANEL_PASSWORD` | Contraseña compartida del panel |
| Vercel env var | `PANEL_SESSION_SECRET` | Secreto de firma HMAC de la cookie de sesión |
| Vercel env var | `GEMINI_API_KEY` | Google AI Studio (capa gratis) para el chat de IA |

### Upstash: los valores grandes van comprimidos

`panel:snapshot`, `panel:instances_cache`, `panel:instancias_archivadas` y
`panel:historico_no_ejecutadas` se guardan con `upstash_json.comprimir` (`gz:` + base64 de gzip)
y se leen con `upstash_json.descomprimir`, que entiende también el JSON plano viejo. **Nunca volver
a `json.dumps`/`json.loads` directo sobre esas claves:** el plan gratis de Upstash corta *todos* los
comandos —también las lecturas, y con eso el login del panel— al agotar el ancho de banda mensual,
y eso pasó el 2026-10-25 con los valores en plano. Las claves chicas (`panel:snapshot_generated_at`,
`panel:ultima_revision_calidad`, `panel:login_attempts:*`) siguen en JSON plano.
`panel/api/snapshot.py` sirve el gzip tal cual al navegador (`Content-Encoding: gzip`) y copia el
prefijo en `PREFIJO_GZIP` — hay un test que falla si los dos se separan. Supabase y Neon se
evaluaron y descartaron: su plan gratis tiene igual o menos egress (5 GB) que Upstash. Detalle en
`docs/historial-incidentes.md`.

## Archivado de tareas no ejecutadas

Las tareas Diario/Semanal/Quincenal/Mensual que nunca se cierran dentro de su período quedaban abiertas indefinidamente en ClickUp (vencidas en rojo para siempre), ensuciando la vista de las Lists. `archivar_no_ejecutadas.py` corre mensualmente (día 5, `.github/workflows/archivar_no_ejecutadas.yml`) y cambia el status de esas tareas a **NO EJECUTADO** (`type: done`, agregado a `STATUSES` en `clickup_api.py`) — nunca las elimina, solo las cierra con un status distinto de `EJECUTADO`. `type: done` y no `closed` porque ClickUp solo permite un status `closed` por List y `EJECUTADO` ya lo ocupa (confirmado contra la API real el 2026-08-01, 400 "Closed is a required status type and there can only be one" al intentar un segundo).

- **Alcance:** solo frecuencias Diario/Semanal/Quincenal/Mensual. Trimestral/Cuatrimestral/Semestral/Anual y `S/necesidad` quedan fuera.
- **Excepción:** `COD_EXCLUIDOS = {2, 10, 26, 29, 69, 158, 159}` en `archivar_no_ejecutadas.py` — cods que pueden cerrarse legítimamente mucho después de vencidos (2 Conciliación Banco, 10 Análisis bancario integral, 26 Control de OP, 29 Pagos de IPS, 69 Cuentas a Pagar, 158 Legajos físicos, 159 Conciliación Cuentas Internas): nunca se archivan por estar vencidos, se quedan en PENDIENTE (en rojo) hasta que el auditor los cierre. **Hoy es idéntico al `COD_EXCLUIDOS` de `purgar_instancias_antiguas.py` y conviene moverlos juntos** — un cod que no se archiva nunca llega a ser purgable, pero sacarlo de acá sin sacarlo de allá lo deja archivándose sin borrarse nunca, acumulándose para siempre. Hay un test que falla si este set deja de ser subset del de allá.
- **`--revertir`: agregar un cod a la excepción no desarchiva lo ya archivado.** `archivar_no_ejecutadas.py --revertir` recorre el Space y devuelve a **PENDIENTE** toda subtarea `NO EJECUTADO` cuyo cod esté en `COD_EXCLUIDOS` (sin mirar frecuencia ni fecha: una vez exceptuado, ninguna instancia suya debe quedar archivada), y da de baja sus registros de `panel:historico_no_ejecutadas` por la clave natural `(empresa, sucursal, sector_lista, cod, periodo)` — si no, el log de auditoría seguiría diciendo que se archivaron. Es idempotente: correrlo dos veces no hace nada la segunda. Correr siempre `--dry-run` primero. **Correrlo cada vez que se agregue un cod al set.** Ejecutado el 2026-09-07 al agregar 10, 26, 158, 159 (55 subtareas) y después 29 y 69 (6 más): **61 subtareas de Agosto 2026** (14 empresas, todas MATRIZ) volvieron a PENDIENTE y se dieron de baja los 61 registros del histórico; ninguna se había purgado todavía (`panel:instancias_archivadas` no tenía ninguno de esos cods), así que no hubo pérdida.
- **Corte temporal:** cualquier instancia candidata cuyo `due_date` sea anterior al primer día del mes en curso (hora Paraguay).
- **% de cumplimiento sin cambios:** `isCumplida` (`panel/js/metrics.js`) trata `NO EJECUTADO` igual que una vencida-sin-cerrar (nunca cuenta como cumplida) — archivar una tarea no altera el % de un mes ya calculado.
- **`diasAtraso` NO se congela, a propósito:** como `NO EJECUTADO` es `type: done` y no `closed`, ClickUp no fija `date_closed` automáticamente al archivar — `diasAtraso` (`panel/js/metrics.js`) sigue creciendo para esa tarea como si siguiera abierta, en vez de congelarse en la fecha de archivado. Consecuencia aceptada del mismo límite de un-solo-`closed`-por-List: no hay forma de que `NO EJECUTADO` dispare `date_closed` sin quitárselo a `EJECUTADO` (peor tradeoff, congelaría el atraso de tareas realmente completadas en vez de las abandonadas). El % de cumplimiento no se ve afectado por esto.
- **La UI de ClickUp tampoco la oculta con "ocultar cerradas":** ese toggle nativo solo esconde tareas de status type `closed`; como `NO EJECUTADO` es `done`, sigue apareciendo mezclada con las pendientes en cualquier vista. Para ocultarla hay que agregar un filtro explícito por nombre de status ("Status is not EJECUTADO" + "is not NO EJECUTADO") en la vista — ver la nota sobre `create_list_view` preservando filtros manuales en "Quirks conocidos de la API ClickUp v2" más abajo.
- **Histórico:** clave Upstash acumulativa `panel:historico_no_ejecutadas`, escrita por `archivar_no_ejecutadas.py` (y depurada por `--revertir`) — registro de auditoría de cuándo se archivó cada tarea, sobrevive incluso si la tarea se llegara a borrar de ClickUp más adelante. **Desde el 2026-11-26 el panel no la lee** (se quitó la pestaña Histórico): solo se consulta a mano en Upstash.
- Uso manual: `python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run` (o sin `--dry-run` para aplicar; `--empresa "X"` para acotar).

## Cache incremental del snapshot del panel

`generar_snapshot_panel.py:fetch_instances` cachea en Upstash (clave `panel:instances_cache`) las instancias ya fetcheadas, invalidando por `date_updated` de ClickUp — evita repetir `get_task_detail` (la llamada cara) para instancias que no cambiaron desde la corrida anterior, reduciendo el volumen de requests en estado estable (la mayoría de las tareas del año ya están cerradas y sin cambios). Si el cache se pierde o corrompe, el próximo run simplemente refetchea todo (mismo comportamiento y costo que sin cache, sin riesgo de corrección).

⚠️ **El cache no se entera de los cambios del Excel.** `tipo`, `area` y `frecuencia` de cada
instancia salen de `ci_clickup.xlsx` (`instance_to_dict` → `resolve_excel_def`), pero la decisión
de reusar-vs-refetchear mira **solo** el `date_updated` de ClickUp. Editar una de esas tres
columnas en el Excel no invalida nada: toda instancia ya cacheada sigue sirviendo el valor viejo,
y como la mayoría son tareas cerradas que ya no se tocan, lo sirve **para siempre** — ninguna
corrida futura lo detecta sola, igual que el caso del checklist de abajo. Medido el 2026-09-23 al
pasar las 5 empresas patrimoniales a `ÁREA DE CONTROL = PATRIMONIALES`: el panel siguió mostrando
`Finanzas` en las 70 instancias. **Después de editar `TIPO DE TAREA`, `ÁREA DE CONTROL` o
`FRECUENCIA` en el Excel hay que correr `generar_snapshot_panel.py --forzar <id>` con los task_id
afectados** (repetir el flag por cada uno; el barrido diario de calidad no los cubre, porque solo
mira las instancias que la pestaña Calidad marcaría).

Spec completo de ambos cambios: `docs/superpowers/specs/2026-07-30-archivado-no-ejecutadas-design.md`.

**Bug real + fix (2026-08-11): corregir un checklist en una tarea ya cerrada no invalida el cache — ClickUp no bombea `date_updated` en ese caso.** Detectado en Tarea 53 de APOLO IMPORT SA/VE (Agosto 2026): el ítem de checklist se había cargado como `"Sobrante Minimo— Evidencia: 42"` (sin espacio antes del guión largo), rompiendo el regex de `parse_checklist_item` (exige exactamente `" — Evidencia:"`) y dejando `evidencia: null` con el texto crudo como criterio. El auditor corrigió el ítem directamente en ClickUp (quedó `"Sobrante — Evidencia: 42"`), pero el panel siguió mostrando el dato viejo — verificado contra ClickUp real que `date_updated` de la tarea **no cambió** con la corrección (sigue siendo idéntico a `date_closed`, de cuando se cerró la tarea). Como `fetch_instances` decide reusar-vs-refetchear exclusivamente comparando `date_updated`, esa tarea iba a quedar servida con el dato incorrecto **para siempre**, no solo hasta el próximo cron — ninguna corrida futura la iba a detectar por sí sola. Corregido el registro puntual a mano en Upstash (`panel:instances_cache` y `panel:snapshot`) tras confirmar el fix con `instance_to_dict` sobre la tarea real.

**Fix del mecanismo:** `fetch_instances`/`generate` aceptan `forzar_ids`/`forzar` — un set/list de task_id (o URLs de ClickUp, `https://app.clickup.com/t/<id>`, vía `_extraer_task_id`) que se refetchean siempre, ignorando el cache, sin afectar a ninguna otra tarea de la corrida. Vía CLI: `python generar_snapshot_panel.py --excel ci_clickup.xlsx --forzar https://app.clickup.com/t/<id>` (repetible). Es la vía soportada para cualquier corrección hecha directamente en ClickUp sobre una tarea ya cerrada (checklist, evidencia, comentario) que el panel no refleje — no hace falta editar Upstash a mano de nuevo.
**Barrido diario de calidad (2026-09-05), que cierra ese riesgo residual:** `--forzar` seguía exigiendo saber *cuál* tarea forzar, y el agujero resultó ser la norma, no la excepción — medido sobre producción: **1957 de 2585 instancias cerradas tienen `date_updated == date_closed`**, o sea que toda corrección posterior les es invisible para siempre. Ahora `generate()` refetchea, ignorando el cache, **todas** las instancias del año que el panel marcaría en la pestaña Calidad — **una vez por día calendario**, no en los 6 slots.

- **`necesita_revision_de_calidad`** (`generar_snapshot_panel.py`) es a propósito un **superconjunto** de los 4 detectores de `inconsistenciasDeCarga` (`panel/js/metrics.js`) que aplican a tareas cerradas, no una copia exacta: no reporta nada, solo elige a quién refetchear. Si se queda de más cuesta un `get_task_detail`; si se quedara corta vuelve el agujero. Por eso un `resultado` desconocido cae en la rama CON ANOMALÍAS (la más exigente). **No hace falta mantenerla sincronizada al detalle con `metrics.js` — solo que nunca sea más angosta.**
- **Sin ventana de tiempo (desde el 2026-12-05).** Hasta entonces solo miraba lo vencido en los últimos 45 días, y la Tarea 158 de CASAGRANDE SA de Septiembre 2026, destildada en ClickUp fuera de esa ventana, siguió marcada en Calidad como «SIN ANOMALÍAS con criterio tildado» aunque en ClickUp ya estaba bien. La ventana existía solo por costo, y el costo lo inflaba un error del gemelo: contaba **«Sin anomalías» tildado** como criterio, y así es justamente como se cierra bien una tarea SIN ANOMALÍAS. Excluido igual que en `metrics.js` (`CRITERIO_SIN_ANOMALIAS`, comparación exacta, para no excluir nunca más que el panel), el año entero da **459 candidatas contra las 895 de la ventana de 45 días** (9817 entradas de cache). El cache se poda al año en curso, así que el barrido no crece más allá de eso.
- **`sin_responsable` (el 5º detector) queda afuera a propósito:** no se corrige tocando el checklist sino con `reasignar_auditor.py`, que hace un PUT sobre la tarea y por lo tanto **sí** mueve `date_updated` — el cache lo detecta solo.
- **La cadencia se controla con una marca en Upstash (`panel:ultima_revision_calidad`), no con el horario del slot:** si la primera corrida del día falla, la hace la siguiente; si el día ya se cubrió, los otros 5 slots no lo repiten. Si falla la escritura de la marca, el siguiente slot repite el barrido — cuesta requests, nunca un dato incorrecto.
- **Costo medido el 2026-12-05:** 459 `get_task_detail` extra por día sobre 9817 entradas de cache (antes del fix: 895 con la ventana de 45 días, 2930 sin ella).
- `--forzar` sigue existiendo para el caso puntual que no puede esperar al día siguiente.

## Purga de instancias antiguas (NO EJECUTADO)

Además de la etapa anterior (vencida sin cerrar → `NO EJECUTADO`, sigue viva en ClickUp), `purgar_instancias_antiguas.py` corre mensualmente (día 5, `.github/workflows/purgar_instancias_antiguas.yml`) y **borra de ClickUp** cualquier subtarea `NO EJECUTADO` vencida antes del mes pasado — guardando antes el detalle completo (mismo shape que `instance_to_dict`) en la clave Upstash `panel:instancias_archivadas`. `EJECUTADO` queda fuera a propósito: `instance_to_dict` no captura adjuntos/imágenes, y las tareas `EJECUTADO` suelen tener fotos/evidencia adjunta cargadas por el auditor que se perderían para siempre si se borraran — `NO EJECUTADO` no arriesga esto porque nunca se ejecutó.

- **Alcance:** mismas 4 frecuencias que la etapa anterior (Diario/Semanal/Quincenal/Mensual). `COD_EXCLUIDOS = {2, 10, 26, 29, 69, 158, 159}` — pueden cerrarse legítimamente mucho después de vencidas, nunca se purgan. Hoy es **idéntico** al `COD_EXCLUIDOS` de `archivar_no_ejecutadas.py`: ninguno de estos cods llega siquiera a marcarse `NO EJECUTADO`, así que la exclusión de acá es la red de seguridad de la de allá. Moverlos juntos.
- **Corte por mes calendario, no por ventana móvil:** `cutoff_actual` es el primer día del **mes anterior** (medianoche Paraguay), siempre un mes atrás del corte de `archivar_no_ejecutadas.py` — la corrida del 5 de septiembre borra julio entero, la del 5 de octubre agosto entero, y así. Todo lo purgado pasó al menos un mes calendario completo como `NO EJECUTADO`. Hasta el 2026-09-05 eran 60 días corridos: esa ventana móvil partía el mes al medio (el corte cayó el 07/07 y dejó 494 tareas de julio sin purgar). Las `due_date` son 23:59:59 **UTC** del último día del período, así que las 3h entre el corte (00:00 Paraguay = 03:00 UTC) y el cambio de mes en UTC caen donde no vence nada — el límite queda exacto.
- **Persistir antes de borrar, por sucursal:** a diferencia de `archivar_no_ejecutadas.py` (que persiste al final de toda la corrida, aceptable porque cambiar de status no es destructivo), acá `delete_task` es irreversible — el registro completo tiene que estar confirmado en Upstash antes de borrar. Si la escritura a Upstash falla para una sucursal, no se borra nada de esa sucursal.
- **Deduplicación por clave natural** `(empresa, sucursal, cod, periodo, sector_lista)`: si una corrida anterior ya persistió el registro pero falló al borrar la tarea de ClickUp, la siguiente corrida no lo vuelve a persistir, solo reintenta el borrado.
  - **El `sector_lista` entró a la clave el 2026-09-05 y no es opcional:** en NEOMARKET la contenedora es el SECTOR, así que un mismo `cod` corre en varios sectores de la misma sucursal en el mismo período (`LJ JACARANDA` / cod 76 / `Semana 30 2026` corre en 4). Con la clave de 4 campos, la tarea del sector B se daba por archivada porque ya se había archivado la del sector A, y se borraba de ClickUp **sin persistirse** — pérdida irreversible. La misma clave se usa en `merge_instancias` (`generar_snapshot_panel.py`) y en `claveNatural` (`panel/js/metrics.js`): **los tres tienen que cambiar juntos.**
- **`panel:instancias_archivadas` es distinta de `panel:historico_no_ejecutadas`:** la primera tiene el detalle completo de cualquier tarea `NO EJECUTADO` ya borrada de ClickUp y alimenta todas las pestañas del panel; la segunda es el log liviano de *cuándo* se archivó cada `NO EJECUTADO`, y desde el 2026-11-26 el panel ya no la lee.
- **`EJECUTADO` sigue acumulándose sin límite en ClickUp** — riesgo de volumen/desorden aceptado a propósito por el riesgo de pérdida de adjuntos; revisar si en el futuro se justifica capturar adjuntos en `instance_to_dict` para poder incluirlo en la purga.
- **El panel mezcla vivas + archivadas de forma transparente:** `generar_snapshot_panel.py:generate()` combina `fetch_instances` (lo que sigue en ClickUp) con `cargar_instancias_archivadas` (lo que ya se borró), vía `merge_instancias` (la instancia viva gana en caso de conflicto de clave). **Bug medido y corregido el 2026-09-05:** sin `sector_lista` en la clave, una instancia viva de un sector hacía desaparecer del panel a todas las archivadas de los otros sectores de la misma sucursal — 16 instancias de julio quedaron invisibles pese a estar intactas en Upstash (`LJ MORA CUE` / cod 76 / `Semana 30 2026`: 3 sectores purgados, 1 vivo, las 3 archivadas descartadas). Como el shape es idéntico al de una instancia viva, `metrics.js`/`render.js` no necesitan saber de dónde vino cada una — el panel muestra exactamente los mismos datos antes y después de que ClickUp pierda la tarea.
- Uso manual: `python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run` (recomendado correr así primero la primera vez, para dimensionar el volumen del backlog acumulado antes de habilitar el cron).

Spec completo: `docs/superpowers/specs/2026-08-05-purga-instancias-antiguas-design.md`.

## GitHub Actions (automatización en la nube)

Los workflows corren en la nube, sin depender de que la PC esté encendida. **Desde el
2026-08-31 el disparo programado NO lo hace GitHub**: los 4 workflows de trabajo perdieron
su `schedule:` y los dispara Upstash QStash por `workflow_dispatch` (ver "Historia del
disparo" abajo). El único que sigue en cron de Actions es `vigilante.yml`, que es el respaldo.

- `renovar_diario.yml` → 00:41 Paraguay (cron QStash `41 3 * * *` UTC). Los ~5h19m de margen
  hasta las 6am siguen siendo el criterio de la hora elegida, aunque con QStash el atraso
  esperado sea de segundos y no de horas.
- `panel_snapshot.yml` → 6 disparos: 02:30 / 06:30 / 09:30 / 12:30 / 15:30 / 18:30 Paraguay.
- `archivar_no_ejecutadas.yml` y `purgar_instancias_antiguas.yml` → día 5 de cada mes,
  06:13 y 08:43 Paraguay. Las 2h30m entre los dos no son cosméticas: archivar ya tarda
  ~47 min (1714 tareas el 2026-09-05) y la purga solo ve lo que archivar ya marcó
  `NO EJECUTADO`; con 30 min de separación se pisaban.

⚠️ Paraguay eliminó el horario de verano en octubre 2024 y quedó fijo en UTC-3 todo el año
(antes alternaba UTC-4 invierno / UTC-3 verano) — si esto cambia por ley en el futuro, hay
que actualizar los crons de `qstash_disparos.py`, el de `vigilante.yml` y `PARAGUAY_TZ` en
`exportar_tareas.py`, **los tres juntos**.

- Repo: `https://github.com/josefonteina/ci-clickup` (privado)
- Trigger automático: QStash (`qstash_disparos.py`), más `vigilante.yml` como red de seguridad
- Trigger manual: Actions → "Renovar tareas CI ClickUp" → Run workflow
- Empresas cubiertas: APOLO IMPORT SA, NEOMARKET SA, DUCHEFF SA, TRENTINO SA, LOGIPAR SA, DON JOSE AGROGANADERA SA, CASAGRANDE SA, BETANZOS SA, SANTA MONICA SA, TIEAGRI SA, COTA SA, MONTA SA, EMPOWER SA y GREENPOINT SA (las 12 últimas agregadas 2026-07-31 para la carga inicial del 2026-08-01 — detalle en `docs/historial-incidentes.md`). SINERGIS SA se dio de baja el 2026-09-22: salió del Excel y se borró de ClickUp
- Año y fecha son dinámicos y se calculan **en hora Paraguay, una sola vez por corrida** (step `Fecha de hoy en Paraguay (UTC-3)`, outputs `steps.hoy.outputs.anio`/`.fecha`) — no hardcodear en el workflow ni volver a `$(date +%Y-%m-%d)` inline (ver "Historia del disparo" y `docs/historial-incidentes.md`)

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

### Historia del disparo: por qué QStash y no el `schedule` de Actions

**Las mediciones, las tablas de runs y todo lo que se descartó con evidencia están en
`docs/historial-incidentes.md`** — no re-investigarlo. Lo que hay que respetar:

- El `schedule` de Actions se degradó de forma sostenida (2026-08-27 al 08-31): slots descartados
  sin dejar ningún rastro y atrasos de hasta 12h. **No** era incidente de GitHub, ni cuota, ni el
  job. Por eso los 4 workflows de trabajo perdieron su `schedule:` y los dispara QStash por
  `workflow_dispatch`. No volver a agregarles `schedule:` — hay un test que falla.
- `vigilante.yml` es el único que conserva `schedule:` y respalda a los dos diarios. **No puede
  ser el respaldo del `schedule` porque él mismo es un `schedule`** y se cae en la misma ventana:
  se acepta como red de seguridad parcial, nunca como garantía. Los dos mensuales no tienen respaldo.
- **Las horas de los 6 slots del snapshot están acopladas a los 4 ticks del vigilante** (umbral de
  210 min): mover una hora sin mirar la otra no da error en ningún lado.
  `tests/test_qstash_disparos.py` verifica el acoplamiento leyendo el propio `vigilante.yml`.
- Los crons de QStash van en **UTC**, nunca con `CRON_TZ` — mezclar las dos convenciones haría que
  QStash se auto-ajuste y los workflows no. Hay un test que falla si aparece `CRON_TZ`.
- El PAT (`GITHUB_DISPATCH_PAT`) conviene **sin expiración**: si vence, QStash entrega 401, el
  panel se congela y los dos mensuales quedan sin disparo sin que nadie se entere.
- ⚠️ `date -d '3 hours 30 minutes ago'` devuelve `now + 2h30m` en el `date` de los runners — el
  `ago` solo niega la última unidad. Usar siempre **una sola unidad**.
- `renovar_diario.yml` calcula `--anio`/`--desde` en hora Paraguay (step `hoy`, aritmética
  `date -u -d '3 hours ago'`, **no `TZ='America/Asuncion'`**, que cae en silencio a UTC si la
  imagen no trae tzdata) **una sola vez por corrida**, compartida por los 15 steps de empresa.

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
2. Cargar su ubicación en `sucursales_coordenadas.json` (Google Maps → clic derecho → copiar coordenadas); `test_toda_sucursal_del_excel_tiene_coordenadas` falla hasta hacerlo. También al renombrar una sucursal.
3. Ejecutar (solo crea la nueva lista, no toca las existentes gracias a `--sucursal`):
   ```bash
   python create_tasks.py --empresa "APOLO IMPORT SA" --anio 2026 --excel ci_clickup.xlsx --sucursal "NUEVA SUC" --keep-old
   ```


**Renombrar una sucursal existente:** usar `ClickUpClient.update_list_name(list_id, name)`
(`clickup_api.py`) para renombrar la List en ClickUp **preservando el `list_id` y todo su
historial de auditoría** — dejar que `create_tasks.py` cree una List nueva parte ese historial en
dos para siempre. El rename de la List y el de `SUCURSAL` en `ci_clickup.xlsx` van en el mismo
cambio y se commitean juntos: si no coinciden, el cron crea una List paralela vacía. Los códigos
de tarea nuevos se cargan con `--desde <hoy>`. Precedente y detalle: MATRIZ → BOX MATRIZ en
`docs/historial-incidentes.md`. Ojo con el panel: los snapshots anteriores al rename siguen
mostrando el nombre viejo bajo el mismo `list_id`.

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


⚠️ **Carga inicial: usar siempre `--desde <la fecha de hoy>`.** Sin `--desde`, `generate_periods`
backfilea desde el 01/01 del año — para las 13 empresas nuevas del 2026-07-31 eso daba ~2221
períodos ya vencidos en rojo desde enero. Y si el cron llega antes que `create_tasks.py`, las
subtareas quedan con `assignees: []` **en silencio** (`renovar_tareas.py:main()` no comparte la
List con los responsables): correr después `python reasignar_auditor.py --excel ci_clickup.xlsx`,
que detecta el assignee vacío contra el Excel. Detalle en `docs/historial-incidentes.md`.

## Mover o eliminar una tarea del Excel: el historial hay que trasladarlo a mano

Sacar una fila de `ci_clickup.xlsx` (o cambiarle `SUCURSAL`/`SECTOR`) **no toca las instancias
que ya existen en ClickUp**, y desde ese momento el panel las descarta en silencio:
`resolve_excel_def` no encuentra la clave `(empresa, cod, sucursal, sector)` y
`generar_snapshot_panel.py` las omite con un `[WARN] Código N no reconocido en el Excel` — ese
WARN es el único aviso que hay, mirarlo después de cada cambio de Excel. Y una huérfana en
`NO EJECUTADO` **no la purga nadie nunca**: `purgar_instancias_antiguas.py` resuelve la
frecuencia contra el Excel y `""` no está en `FRECUENCIAS_PURGABLES`, así que queda como zombi
en la List para siempre.

Al **mover** una tarea de contenedora o de sucursal, todo en el mismo cambio:

1. Editar el Excel y **commitear + pushear antes del cron de las 00:41** — con el Excel viejo el
   cron recrea el período en la ubicación vieja (duplicado) y no crea el nuevo.
2. Mover cada instancia viva con `PUT /task/{id}` y `{"parent": <id contenedora nueva>}`.
   Preserva status, campos personalizados, checklist, adjuntos, fechas y asignados, y **sirve
   igual para cambiar de List**: las Lists de un mismo Folder comparten los IDs de campo, así
   que los valores viajan con la tarea (medido 2026-09-09). Nunca recrear la tarea a mano — se
   pierden los adjuntos, que `instance_to_dict` no captura.
3. Reapuntar `sucursal`/`sector_lista` de los registros de esa tarea en
   `panel:historico_no_ejecutadas` y `panel:instancias_archivadas`: lo ya purgado vive **solo**
   ahí y ningún `PUT` lo alcanza. Bajar antes las dos claves completas a un backup.
4. `reasignar_auditor.py --excel ci_clickup.xlsx --empresa "X" --sucursal "Y"` si cambia el
   responsable (solo toca las abiertas; las cerradas conservan al auditor que las ejecutó), y
   `generar_snapshot_panel.py --excel ci_clickup.xlsx --forzar <ids>` para que el panel no siga
   sirviendo la ubicación vieja desde el cache.

Si la tarea se **elimina** en vez de moverse, decidir instancia por instancia: las ejecutadas se
dejan (son evidencia — el costo es que salen del % de su mes), y las `NO EJECUTADO` sin nada
cargado conviene borrarlas de ClickUp con `delete_task`, dejando su registro de
`panel:historico_no_ejecutadas`, que está pensado justamente para sobrevivir al borrado.

Precedentes medidos (116/124/141 de CPA PANADERIA, y los huérfanos 138 y 126) en
`docs/historial-incidentes.md`.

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
- **`archived` es `false` por defecto en todo endpoint de listado**, y `ClickUpClient.get_archived_tasks` (por List) y `get_archived_tasks_in_space` (por Space) son los únicos puntos que piden `archived=true`. Consecuencia: cualquier cosa archivada desde la UI es invisible para el resto del sistema — **salvo el snapshot del panel**: desde el 2026-12-10 `fetch_instances` pide también las archivadas y las suma a las vivas, para que archivar a mano no cambie el %. Las pide con **un solo request para todo el Space** (`ClickUpClient.get_archived_tasks_in_space`), nunca uno por List: el snapshot ya va al tope de 100 req/min de ClickUp y 54 requests más costaban ~30s de cuota por corrida de Actions (en paralelo no se gana nada contra un límite de tasa) (BOX MOG: 170 subtareas archivadas a mano dejaban octubre con 23 esperadas y 100% — detalle en `docs/historial-incidentes.md`). Archivar/purgar/reasignar siguen sin verlas. La API **no expone historial de tarea** (`/task/{id}/history`, `/activity` y `/audit` dan 404 en v2 y v1) — el "quién archivó y cuándo" solo se ve en el feed de Activity de la tarea en la UI. Para desarchivar: `PUT /task/{id}` con `{"archived": false}`. Para mover una subtarea a otra contenedora sin perder status, checklist ni lista: `PUT /task/{id}` con `{"parent": <id>}`.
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

⚠️ **Todo criterio nuevo del Excel necesita su unidad en `unidades_evidencia.py`** (`UNIDADES`, o
`OVERRIDES_POR_GRUPO` si cambia entre GRUPO APOLO y BOX): sin ella el panel no sabe si sumar su
evidencia como guaraníes, casos o unidades, y la vista Magnitud de Anomalías lo deja afuera.
`test_todo_criterio_del_excel_tiene_unidad_declarada` falla hasta que se declare. El mapa es manual
a propósito: el texto de la columna `EVIDENCIA` tiene copias de otras tareas y tareas sin texto.
Detalle en `panel/CLAUDE.md` ("Magnitud de anomalías").
