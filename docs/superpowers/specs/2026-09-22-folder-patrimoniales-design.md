# Folder PATRIMONIALES y baja de SINERGIS SA

Fecha: 2026-09-22

## Problema

Dos cambios de Excel ya hechos, sin su contraparte en ClickUp ni en el código:

1. **Agrupar 5 empresas bajo un Folder `PATRIMONIALES`.** BETANZOS SA, CASAGRANDE SA,
   COTA SA, SANTA MONICA SA y TIEAGRI SA pasaron a `ÁREA DE CONTROL = PATRIMONIALES`
   (antes `Finanzas`/`RR.HH.`). Cada una ocupa hoy un Folder entero para una sola
   sucursal de 14 subtareas, y son 5 de las 16 entradas del Space. Tienen que pasar a
   ser Lists dentro de un único Folder `PATRIMONIALES`.
2. **Dar de baja SINERGIS SA.** Sus 8 filas ya no están en `ci_clickup.xlsx`.

El obstáculo real no es escribir en la ubicación nueva: es que **los 6 scripts de
lectura infieren `empresa` del nombre del Folder y `sucursal` del nombre de la List**
(`generar_snapshot_panel.py`, `exportar_tareas.py`, `archivar_no_ejecutadas.py`,
`purgar_instancias_antiguas.py`, `reasignar_auditor.py`, `limpiar_tareas.py`). Cambiar
el layout rompe esa inferencia en todos a la vez.

## Decisión de fondo: `PATRIMONIALES` es solo archivo de ClickUp

El layout Folder/List pasa a ser una **capa de presentación**. En todo el resto del
sistema BETANZOS SA sigue siendo `empresa` y MATRIZ sigue siendo `sucursal`.

Por qué, y no lo contrario (que `PATRIMONIALES` fuera la empresa y cada sociedad una
sucursal):

- Son 5 sociedades reales y distintas. Un reporte gerencial que diga
  `Empresa: PATRIMONIALES, Sucursal: BETANZOS SA` es peor información, no mejor.
- El panel, las claves naturales, el histórico y el CSV no cambian ni una línea.
  La alternativa obliga a reescribir identidad en Upstash y parte el % de
  cumplimiento de estas empresas en dos eras, antes y después del cambio.
- El cambio queda contenido en un mapa de ubicaciones derivado del propio Excel.

**No cambia nada de:** `panel/js/*`, las claves naturales
`(empresa, sucursal, sector_lista, cod, periodo)`, `panel:historico_no_ejecutadas`,
`panel:instancias_archivadas`, `panel:instances_cache`, el CSV de `exportar_tareas.py`.

## Estado medido antes de tocar nada (2026-09-22)

| Hecho | Valor |
|---|---|
| Diferencia real del Excel | solo `ÁREA DE CONTROL` en las 5 empresas, más las 8 filas de SINERGIS borradas. `SECTOR` sigue `Finanzas`/`RR.HH.` |
| `ÁREA DE CONTROL = PATRIMONIALES` en otras empresas | ninguna. Discrimina exacto |
| Layout actual de cada una | Folder `{EMPRESA}` → List `MATRIZ` → contenedoras `Finanzas` y `RR.HH.` → 14 subtareas |
| Registros en `panel:historico_no_ejecutadas` | **0** para las 6 empresas |
| Registros en `panel:instancias_archivadas` | **0** para las 6 empresas |
| Instancias vivas en `panel:snapshot` | 14 por empresa |

Los 0 no son casualidad: sus cods `2, 10, 26, 69, 158, 159` están en `COD_EXCLUIDOS`, y
`103` (Trimestral) y `151` (S/necesidad) no son frecuencias archivables. **No hay
historial que migrar en Upstash.**

## Diseño

### 1. Un mapa de ubicaciones con las dos direcciones juntas

En `renovar_tareas.py`, que ya es el módulo dueño del layout (`CLICKUP_SPACE_NAME`,
`container_name_for`, `container_names_for_list`, y del que ya importan los demás):

```python
AREA_COMO_FOLDER = "PATRIMONIALES"

def mapa_ubicaciones(all_tasks: list[dict]) -> dict:
    """{(empresa, sucursal): (folder_name, list_name)} para todo el Excel."""

def resolver_ubicacion(mapa, folder_name, lista_name) -> tuple | None:
    """La inversa. None si ese par no corresponde a nada del Excel."""

def folder_name_for(mapa, empresa) -> str
def list_name_for(mapa, empresa, sucursal) -> str
```

Regla: una empresa va al Folder `AREA_COMO_FOLDER` si **todas** sus filas declaran esa
área; su List pasa a llamarse como la empresa. Si no, sigue con Folder `{EMPRESA}` y
List `{SUCURSAL}`.

**La regla se evalúa en un solo lugar: `mapa_ubicaciones`.** `folder_name_for` y
`list_name_for` son accesores que leen el mapa ya construido, no lo recalculan, y
`resolver_ubicacion` invierte ese mismo mapa. Si cada una evaluara la condición por su
cuenta, terminarían desincronizándose en silencio: el cron escribiría en un lugar y el
snapshot leería de otro, y el síntoma sería que las tareas desaparecen del panel sin
ningún error.

**Una empresa con áreas mezcladas es `ValueError`, no adivinanza.** Una empresa vive en
un solo Folder; si el Excel no lo dice sin ambigüedad es un error de carga que hay que
ver. Fallar es barato: el workflow corre cada empresa en su propio step con
`continue-on-error`, así que una empresa mal cargada no tumba a las otras 13.

### 2. Camino de lectura: resolver por el par, no por el Folder

Los 4 scripts que hoy hacen

```python
if folder["name"] not in empresas: warn; continue
empresa = folder["name"]
for lst in client.get_lists(folder["id"]):
    sucursal = lst["name"]
```

pasan a resolver `(folder, lista)` contra el mapa. **El corte por Folder se conserva**:
si el nombre del Folder no es ni una empresa ni un folder-de-área conocido, se avisa una
sola vez y se saltea el Folder entero sin pedir sus listas. Eso deja el ruido y el costo
en requests exactamente como están hoy — el Folder `GERENCIA`, que tiene tareas manuales
ajenas al sistema, sigue generando un solo `[WARN]` por corrida y no uno por lista.
Dentro de un Folder conocido, una List que no resuelve avisa y se saltea sola.

### 3. Qué se toca

| Archivo | Cambio |
|---|---|
| `renovar_tareas.py` | `AREA_COMO_FOLDER`, `mapa_ubicaciones`, `resolver_ubicacion`, `list_name_for`; `folder_name_for` cambia de firma |
| `create_tasks.py` | usa las funciones nuevas en el dry-run y en el real |
| `generar_snapshot_panel.py` · `exportar_tareas.py` · `archivar_no_ejecutadas.py` · `purgar_instancias_antiguas.py` | resolución por par en el loop de folders |
| `reasignar_auditor.py` | `find_folder_id`/`find_list_id` resuelven por par |
| `limpiar_tareas.py` | apunta a la List exacta, nunca al Folder (ver abajo) |
| `clickup_api.py` | `delete_folder` (`DELETE /folder/{id}`), que hoy no existe |
| `doc_builder.py` · `renovar_diario.yml` · `CLAUDE.md` | baja de SINERGIS SA |
| `tests/` | ver sección 6 |

**`limpiar_tareas.py` es el cambio más delicado de todos.** Hoy busca el Folder que se
llama como la empresa y borra *todas* sus listas. Bajo `PATRIMONIALES` eso borraría las
4 empresas hermanas con sus tareas en cascada, irreversible. Pasa a resolver la List
exacta por el par y no borra nunca un Folder.

### 4. Migración en ClickUp: mover la List, no recrearla

Mover la List preserva `list_id`, campos personalizados, checklists, adjuntos, asignados
e historial. Recrearla y re-parentear las 14 subtareas cruzaría de Folder, y lo único
medido (`CLAUDE.md`, 2026-09-09) es que los valores de campo viajan **dentro del mismo
Folder**: arriesgaría `5 RESULTADO` y `6 COMENTARIOS` para ahorrar 5 clics. Mismo
criterio que el precedente MATRIZ → BOX MATRIZ.

**Código y ClickUp se mueven en la misma ventana, entre dos corridas del cron.** Con uno
solo de los dos desplegado, la corrida de las 00:41 crea Lists paralelas vacías — el
riesgo ya documentado para el rename de sucursal.

Orden:

1. Crear el Folder `PATRIMONIALES` en el Space `Control Interno`.
2. En la UI, mover las 5 Lists `MATRIZ` ahí (clic derecho → Move).
3. Renombrar cada una a su empresa con `ClickUpClient.update_list_name`.
4. **Verificar sobre una tarea real** que conserva `5 RESULTADO`, `6 COMENTARIOS` y el
   checklist `CRITERIOS`. Si no los conserva, revertir moviendo la List de vuelta antes
   de seguir: es el único paso del plan que no se deshace solo.
5. `reasignar_auditor.py --dry-run` sobre las 5. Si algún guest tenía acceso a nivel
   *Folder* en vez de List, lo perdió al mover el contenido, y el dry-run lo delata como
   assignee vacío contra el Excel.
6. Borrar los 5 Folders vacíos con `delete_folder`.
7. Correr `generar_snapshot_panel.py` a mano y confirmar que las 70 instancias siguen
   apareciendo con la misma empresa y sucursal de siempre.

### 5. Baja de SINERGIS SA

`limpiar_tareas.py --empresa "SINERGIS SA"` borra su List y las 16 tareas en cascada;
`delete_folder` borra el Folder. **En Upstash no hay nada que limpiar** (medido arriba).
Sus 14 instancias vivas salen solas del snapshot en la próxima corrida, porque el Excel
ya no la tiene. Quedan 14 entradas huérfanas en `panel:instances_cache`, inertes: se
indexan por `task_id` y nadie las vuelve a pedir.

Fuera de ClickUp: el step de `renovar_diario.yml` (quedan 14 empresas), la entrada de
`EMPRESA_TO_KEY` en `doc_builder.py`, y la lista de empresas cubiertas de `CLAUDE.md`.

### 6. Tests

- `test_renovar_tareas.py::test_folder_name_for_is_empresa_name_directly` cambia de firma.
- Nuevos, sobre fixtures sintéticas: empresa agrupada da `(PATRIMONIALES, {EMPRESA})`;
  empresa normal da `({EMPRESA}, {SUCURSAL})`; la inversa devuelve `(empresa, sucursal)`
  para ambos casos; un par desconocido devuelve `None`; áreas mezcladas levantan
  `ValueError`.
- Un test de `limpiar_tareas` que falle si se llama a `delete_list` sobre una List
  hermana del Folder agrupado. Es el escenario destructivo; tiene que tener una prueba
  que lo cuide, no solo una revisión.

## Riesgos aceptados

- **Cualquier empresa futura que declare `ÁREA DE CONTROL = PATRIMONIALES` se agrupa
  sola.** Es el comportamiento pedido y la forma de dar de alta la 6ta sin tocar código,
  pero es implícito: queda escrito en `CLAUDE.md`.
- **El campo `1 AREA DE CONTROL` de las 70 subtareas vivas sigue diciendo
  `Finanzas`/`RR.HH.`** Nada lo lee — el panel y el CSV toman el área del Excel, así que
  ya muestran `PATRIMONIALES` — pero el auditor lo ve viejo en la UI de ClickUp. Se
  corrige aparte si molesta.

## Encontrado de paso, fuera de alcance

`create_tasks.py:run()` recibe `delete_old` y nunca lo usa: `--keep-old` no hace nada y
`CLAUDE.md` lo documenta como si conservara listas. Es benigno hoy (ningún camino borra
listas), pero la doc miente y conviene arreglarlo en su propio cambio.
