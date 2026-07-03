# Jerarquía con tarea contenedora + subtareas — design

## Contexto

El sistema acaba de migrar a un Space único (`CI CONTROL INTERNO`, ver [[2026-07-03-space-unico-ci-control-interno-design]]) compartido por todas las empresas, manteniendo la estructura interna sin cambios: Folder = sucursal, Lista = sector (NEOMARKET) o tarea (APOLO).

Al correr `create_tasks.py` para NEOMARKET SA en el Space nuevo, el usuario vio la estructura resultante en vivo (7 listas por sucursal, una por sector) y decidió ir un paso más allá: quiere un nivel de Folder por **empresa**, y dentro de esa empresa, agrupar las tareas de auditoría bajo una **tarea contenedora** persistente (una por sector, o una por definición de tarea en empresas sin sector) que nunca se cierra, con las tareas de auditoría reales viviendo como **subtareas** por período — retomando la idea original planteada al inicio de esta conversación.

La corrida (`create_tasks.py --empresa "NEOMARKET SA" ... --desde 2026-07-03`) fue interrumpida a mitad de camino: alcanzó a crear los folders `PANEL BOX MINGA GUAZU` y `PANEL BOX SAN JOSE` con listas por sector y ~20 tareas (sin watcher, por el problema de acceso a `gtecontrolinterno@apolo.com.py` ya documentado). Esos datos no tienen valor (es la corrida de prueba de hoy) y se eliminan como parte de este trabajo, antes de recrear con la jerarquía nueva.

## Alcance

Se unifica el modelo para **ambas empresas** (APOLO IMPORT SA y NEOMARKET SA, y cualquier futura), sin ramas de comportamiento por empresa en el código — la única diferencia entre una empresa con SECTOR y una sin SECTOR es la clave de agrupación de la contenedora (sector, o código de tarea), igual que hoy distingue `_group_by_list`.

Fuera de alcance:
- Resolver el acceso faltante de `gtecontrolinterno@apolo.com.py` al Space (limitación ya documentada, no se toca acá).
- Migrar historial de los Spaces legacy por-empresa (`APOLO IMPORT SA`, `NEOMARKET SA`, `CONTROL INTERNO`) — siguen fuera de uso, sin datos migrados.
- Cambiar el checklist "CRITERIOS", los campos personalizados, la asignación por correo, o el manejo de watchers — todo eso sigue aplicándose exactamente igual, solo que ahora al nivel de subtarea en vez de tarea de lista.

## Jerarquía nueva

```
Space: CI CONTROL INTERNO
 └─ Folder: {EMPRESA}                                   "NEOMARKET SA", "APOLO IMPORT SA" (sin prefijo "PANEL")
     └─ Lista: {SUCURSAL}                                "BOX MINGA GUAZU", "CDE" (sin prefijo "PANEL")
         └─ Tarea contenedora: {SECTOR} o "Tarea {cod}: {nombre}"   "TESORERIA", "Tarea 51: Verificación..."
             │   (sin due date, nunca se cierra ni se actualiza tras crearse;
             │    sin asignado, sin watchers, sin checklist propio — es puramente organizativa)
             └─ Subtarea: "Tarea {cod}: {nombre} - {período}"       "Tarea 52: Arqueo... - Semana 27 2026"
                     (asignado, checklist CRITERIOS, campos personalizados, watchers — igual que hoy)
```

- **Empresas con SECTOR (hoy NEOMARKET)**: la contenedora es el sector; varias definiciones de tarea (52, 53, 55...) comparten esa misma contenedora, cada una generando sus propias subtareas por período. Es el mismo agrupamiento que hoy tenía la Lista, un nivel más abajo.
- **Empresas sin SECTOR (hoy APOLO)**: cada definición de tarea es su propia contenedora exclusiva (sin agrupamiento); sus períodos son subtareas de esa contenedora. Decisión 100% por datos (`tarea_def["sector"]` no vacío), igual que hoy — nunca por nombre de empresa.
- **Nombres de subtarea**: idénticos a los nombres de tarea de hoy (`Tarea {cod}: {nombre} - {periodo}`). Solo cambia dónde viven (subtarea de una contenedora, en vez de tarea de nivel-lista) — esto minimiza el cambio en el parsing de nombres que ya usa `exportar_tareas.py` (`parse_task_name`).
- **Frecuencia S/necesidad**: sigue el mismo patrón que hoy (una instancia abierta a la vez; al cerrarse, la siguiente corrida diaria crea la próxima) — la instancia es una subtarea de su contenedora, y la comprobación "¿hay una abierta?" se hace contra las subtareas de esa contenedora, no contra toda la lista.

## Idempotencia

- **Contenedoras**: se buscan por nombre exacto entre las tareas de nivel-lista (mismo mecanismo que hoy usa `create_list`/`get_or_create_folder` para folders/listas). Si no existe, se crea una vez; nunca se vuelve a tocar (no se le actualiza status, asignado ni nada) en corridas posteriores.
- **Subtareas (períodos)**: la comprobación de existencia se hace contra las subtareas de *esa* contenedora específica, no contra todas las tareas de la lista. Técnicamente, se piden las tareas de la lista incluyendo subtareas en una sola llamada (la API de ClickUp lo soporta vía parámetro de query) y se agrupan por su tarea padre (`parent`) — evita una llamada por contenedora.

## Impacto en los demás scripts

**`clickup_api.py`**:
- `create_task` gana un parámetro opcional `parent` (ClickUp ya soporta este campo en el payload de creación; hoy el cliente no lo expone).
- La obtención de tareas de una lista se extiende para incluir subtareas (parámetro de query adicional), de forma que un único llamado devuelve tanto contenedoras como subtareas, distinguibles por su campo `parent`.

**`renovar_tareas.py`** (el que más cambia):
- `folder_name_for` se simplifica a devolver directamente `empresa` — ya no depende de sucursal ni sector (el Folder es la empresa, punto).
- La lógica que hoy calcula "sector, o `Tarea {cod}: {nombre}`" (`list_name_for`) se reutiliza sin cambios en su cálculo, pero pasa a nombrar la **contenedora**, no la Lista (la Lista ahora es simplemente el nombre de la sucursal, sin cómputo).
- Por cada grupo (sector, o tarea sin sector) el flujo pasa a ser: resolver/crear la contenedora dentro de la lista de la sucursal → correr la misma lógica de generación de períodos que existe hoy, pero creando subtareas (`parent=container_id`) en vez de tareas de lista.
- La rama de S/necesidad (`_run_bajo_demanda`) ajusta su chequeo de "instancia abierta" para mirar las subtareas de la contenedora en vez de todas las tareas de la lista.

**`create_tasks.py`**: la orquestación de setup inicial (crear folder, listas, campos personalizados, vista) se ajusta al nuevo orden de niveles, pero conceptualmente hace lo mismo que hoy — delega en `renovar_tareas.run()` para la creación de subtareas por período.

**`exportar_tareas.py`**:
- Cada fila del reporte sigue siendo una subtarea (un período), con exactamente los mismos campos que hoy.
- La columna `Sector/Lista` pasa a leer el nombre de la **contenedora** (antes leía el nombre de la Lista) — mismo dato semántico (sector, o la propia tarea para empresas sin sector), solo cambia la fuente.
- La columna `Sucursal` pasa a leer el nombre de la Lista directamente (ya no hace falta reconstruirlo vía `build_folder_lookup`/`folder_name_for` como en el cambio anterior — el Folder ya es literalmente el nombre de empresa, y la Lista ya es literalmente el nombre de sucursal).
- El recorrido pasa a ser Space → Folder (empresa) → Lista (sucursal) → tareas de nivel-lista (contenedoras) → subtareas de cada contenedora (las filas reales del reporte). Las contenedoras en sí mismas no generan filas (no tienen período, checklist ni assignee).

**`limpiar_tareas.py`**:
- Se simplifica: como el Folder ya es literalmente el nombre de la empresa, "folders que pertenecen a esta empresa" pasa a ser una comparación directa de nombre (`folder["name"] == empresa`), sin reconstrucción por sucursal.
- Sigue borrando a nivel de Lista (`delete_list`), que en cascada arrastra contenedoras y subtareas — sin cambios en ese mecanismo.
- El filtro opcional `--sucursal` sigue aplicándose sobre el nombre de Lista, ahora una comparación directa también (la Lista ya es el nombre de sucursal, sin prefijo que despejar).

**`CLAUDE.md`**: se actualiza la sección "Estado actual en ClickUp" y "Estructura de cada tarea" para describir la jerarquía de 4 niveles (Folder/Lista/Contenedora/Subtarea), y se documenta que las contenedoras nunca se cierran ni se actualizan tras crearse.

## Limpieza de datos de prueba

Antes de implementar el código nuevo, se corre `limpiar_tareas.py` para NEOMARKET SA sobre el Space `CI CONTROL INTERNO` para eliminar los folders/listas creados a medias en la corrida interrumpida (`PANEL BOX MINGA GUAZU`, `PANEL BOX SAN JOSE` y sus ~20 tareas sin watcher). Esto puede hacerse con el `limpiar_tareas.py` ya existente (previo a este cambio) apuntando al Space compartido, ya que esos folders siguen el patrón viejo (`PANEL {SUCURSAL}`) que el `limpiar_tareas.py` actual todavía reconoce.

## Testing

- `folder_name_for(empresa)` devuelve la empresa a secas (test actualizado, ya no recibe sucursal/tareas).
- La función que nombra la contenedora (renombrada conceptualmente, mismo cálculo que hoy) se prueba igual que hoy prueba `list_name_for`: sector cuando hay sector, `Tarea {cod}: {nombre}` cuando no.
- Contenedora se crea una sola vez y no se duplica en corridas repetidas.
- Subtareas se detectan por padre — una subtarea de la contenedora A no aparece como "ya existente" al evaluar la contenedora B, aunque compartan Lista.
- S/necesidad respeta "una instancia abierta" mirando subtareas de su contenedora específica.
- `exportar_tareas.py`: `Sector/Lista` sale del nombre de la contenedora (tarea padre), `Sucursal` del nombre de la Lista; las contenedoras en sí no generan filas.
- `limpiar_tareas.py`: filtro de folder por igualdad directa con el nombre de empresa.
- Checklist "CRITERIOS", campos personalizados, asignados y watchers se siguen probando igual que hoy, solo que contra una subtarea en vez de una tarea de lista (la API los trata igual, sea cual sea el nivel del `task_id`).

## Riesgos aceptados

- Sin migración de historial: las tareas creadas hoy bajo el modelo de Space único sin subtareas (ninguna quedó con valor real, ver "Limpieza de datos de prueba") no se migran — se recrean desde cero con la jerarquía nueva.
- El acceso faltante de `gtecontrolinterno@apolo.com.py` al Space sigue sin resolverse — las subtareas nuevas seguirán quedando con un solo watcher hasta que se le dé acceso.
