# -*- coding: utf-8 -*-
"""
Renovar tareas de Control Interno.

Crea una tarea por cada periodo (dia/mes/semestre) desde el 1 de enero del
año indicado hasta hoy. Las tareas ya existentes (abiertas o cerradas) no
se duplican. ClickUp marca automaticamente en rojo las que superan su due date.

Nomenclatura de nombres:
  Diario        -> "Tarea 61: Verificacion cierres - 2026-06-26"
  Semanal       -> "Tarea 30: Arqueo caja          - Semana 27 2026"
  Quincenal     -> "Tarea 40: Revision stock        - 1ra Quincena Julio 2026"
  Mensual       -> "Tarea 2:  Conciliacion Banco    - Junio 2026"
  Trimestral    -> "Tarea 80: Revision presupuesto  - 3er Trimestre 2026"
  Cuatrimestral -> "Tarea 85: Revision inventario   - 2do Cuatrimestre 2026"
  Semestral     -> "Tarea 71: Inventario facturas   - H1 2026"
  Anual         -> "Tarea 90: Auditoria general     - Año 2026"

Uso:
  python renovar_tareas.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx
  python renovar_tareas.py --empresa "APOLO IMPORT SA" --año 2026 --excel ci_clickup.xlsx --sucursal CDE

Puede correrse diariamente via Task Scheduler: los periodos nuevos se crean
solos a medida que llega su fecha de inicio.
"""

import argparse
import calendar
import json
import os
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path
from dotenv import load_dotenv

from excel_parser import parse_excel
from doc_builder import build_doc_content
from clickup_api import ClickUpClient

load_dotenv()

MONTHS_ES = {
    1: "Enero", 2: "Febrero",   3: "Marzo",     4: "Abril",
    5: "Mayo",  6: "Junio",     7: "Julio",      8: "Agosto",
    9: "Septiembre", 10: "Octubre", 11: "Noviembre", 12: "Diciembre",
}

# Prefijo numerico fuerza el orden alfabetico de ClickUp a mostrar los campos
# en este orden (ver CLAUDE.md). Prefijos de un solo digito: si se llega a un
# 7mo campo (10+), hay que usar cero-padding ("01", "02", ...) o "10" se
# ordena entre "1" y "2", no al final.
CUSTOM_FIELDS_DEF = [
    ("4 TIPO DE TAREA",   "short_text"),
    ("1 AREA DE CONTROL", "short_text"),
    ("2 COD. TAREA",      "number"),
    ("3 FRECUENCIA",      "short_text"),
    ("6 COMENTARIOS",     "text"),
]

RESULTADO_FIELD_NAME = "5 RESULTADO"
RESULTADO_OPTIONS    = ["SIN ANOMALÍAS", "CON ANOMALÍAS"]

CLICKUP_SPACE_NAME = "Control Interno"

# Status en el que vive siempre una tarea contenedora: es organizativa, nunca se
# ejecuta ni se cierra (ver _asegurar_contenedora_pendiente).
CONTAINER_STATUS = "PENDIENTE"


def _es_sin_anomalias(criterio: str) -> bool:
    return " ".join(criterio.strip().lower().split()) == "sin anomalías"


def checklist_item_text(criterio: str) -> str:
    if _es_sin_anomalias(criterio):
        return criterio
    return f"{criterio} — Evidencia: 0"


def _group_by_list(tareas: list[dict]) -> list[list[dict]]:
    """Agrupa definiciones de tarea que comparten una Lista de ClickUp.
    Con sector: agrupa por sector. Sin sector: cada tarea es su propio grupo."""
    groups = {}
    for t in tareas:
        key = ("sector", t["sector"]) if t.get("sector") else ("cod", t["cod"])
        groups.setdefault(key, []).append(t)
    return list(groups.values())


def container_name_for(group: list[dict]) -> str:
    if group[0].get("sector"):
        return group[0]["sector"]
    return f"Tarea {group[0]['cod']}: {group[0]['nombre']}"


# Nombre del Folder de ClickUp que agrupa a las empresas cuya ÁREA DE CONTROL es
# esta. El layout Folder/List es solo presentación: la empresa y la sucursal que
# ve el panel, el histórico y el CSV siguen saliendo del Excel, no del nombre del
# Folder (ver docs/superpowers/specs/2026-09-22-folder-patrimoniales-design.md).
AREA_COMO_FOLDER = "PATRIMONIALES"


def _empresa_agrupada(empresa: str, tareas: list[dict]) -> bool:
    areas = {(t.get("area") or "").strip().upper() for t in tareas}
    if AREA_COMO_FOLDER not in areas:
        return False
    if areas != {AREA_COMO_FOLDER}:
        raise ValueError(
            f"La empresa '{empresa}' mezcla '{AREA_COMO_FOLDER}' con otras áreas de "
            f"control ({sorted(areas)}). Una empresa vive en un solo Folder de "
            f"ClickUp: corregí ÁREA DE CONTROL en ci_clickup.xlsx."
        )
    return True


def mapa_ubicaciones(all_tasks: list[dict]) -> dict:
    """{(empresa, sucursal): (folder_name, list_name)} para todo el Excel.

    Es el ÚNICO lugar donde se evalúa la regla de agrupación. folder_name_for,
    list_name_for y resolver_ubicacion leen este mapa, no la recalculan: si cada
    una evaluara la condición por su cuenta terminarían desincronizándose en
    silencio, el cron escribiría en un lugar y el snapshot leería de otro, y el
    síntoma sería que las tareas desaparecen del panel sin ningún error."""
    por_empresa = {}
    for t in all_tasks:
        por_empresa.setdefault(t["empresa"], []).append(t)

    mapa = {}
    for empresa, tareas in por_empresa.items():
        agrupada = _empresa_agrupada(empresa, tareas)
        for t in tareas:
            mapa[(empresa, t["sucursal"])] = (
                (AREA_COMO_FOLDER, empresa) if agrupada else (empresa, t["sucursal"])
            )
    return mapa


def folder_name_for(mapa: dict, empresa: str) -> str:
    """Folder de una empresa. Una empresa que el mapa no conoce cae al layout
    clásico (Folder = empresa), igual que antes de que existiera el mapa."""
    for (e, _sucursal), (folder, _lista) in mapa.items():
        if e == empresa:
            return folder
    return empresa


def list_name_for(mapa: dict, empresa: str, sucursal: str) -> str:
    """List de una sucursal. Par desconocido -> layout clásico (List = sucursal)."""
    return mapa.get((empresa, sucursal), (empresa, sucursal))[1]


def resolver_ubicacion(mapa: dict, folder_name: str, lista_name: str):
    """La inversa del mapa: de (Folder, List) de ClickUp a (empresa, sucursal) del
    Excel. None si ese par no corresponde a nada del Excel — una lista ajena al
    sistema de auditoría, o una empresa dada de baja."""
    for par, ubicacion in mapa.items():
        if ubicacion == (folder_name, lista_name):
            return par
    return None


def folders_conocidos(mapa: dict) -> set:
    """Nombres de Folder que el Excel pide. Permite saltear un Folder entero sin
    pedir sus listas, que es como se evita que el Folder GERENCIA (tareas manuales,
    ajenas al sistema) cueste un request y un WARN por lista en cada corrida."""
    return {folder for folder, _lista in mapa.values()}


def verificar_sin_subfolders(folders: list, mapa: dict) -> None:
    """ValueError si hay un Subfolder colgando de un Folder del sistema, o uno que
    se llama como un Folder del sistema. El esquema es Folder -> List, sin Subfolders.

    GET /space/{id}/folder devuelve los Subfolders en la misma lista plana que los
    Folders, marcados con `parent_folder`, y GET /folder/{id}/list no trae las Lists
    de sus Subfolders. Si alguien crea un Subfolder desde la UI y mete adentro Lists
    de sucursal, el sistema deja de verlas: el cron crea Lists nuevas vacías con el
    mismo nombre (historial partido en dos) y el panel pierde las tareas, sin ningún
    error. Fallar acá es la única forma de que eso haga ruido.
    Un Subfolder bajo un Folder ajeno (ej. GERENCIA) no se toca."""
    conocidos = folders_conocidos(mapa)
    ids_sistema = {f["id"] for f in folders
                   if not f.get("parent_folder") and f["name"] in conocidos}
    invalidos = [f for f in folders if f.get("parent_folder")
                 and (f["parent_folder"] in ids_sistema or f["name"] in conocidos)]
    if invalidos:
        nombres = ", ".join(f"'{f['name']}' (id {f['id']}, dentro de {f['parent_folder']})"
                            for f in invalidos)
        raise ValueError(
            f"Subfolder dentro de un Folder del sistema: {nombres}. El esquema de CI "
            f"es Folder (empresa) -> List (sucursal), sin Subfolders: volvé sus Lists "
            f"al Folder padre y borrá el Subfolder desde la UI de ClickUp antes de "
            f"volver a correr."
        )


def _asegurar_contenedora_pendiente(client: ClickUpClient, task: dict) -> None:
    """La contenedora es puramente organizativa y nunca se cierra. Si alguien la pasa
    a EJECUTADO desde la UI, una vista con "ocultar cerradas" la esconde y se lleva
    con ella sus subtareas pendientes: el auditor deja de ver su trabajo (TESORERIA de
    LJ LAGUNA GRANDE, 2026-09-11). Cambiar el status del padre no toca a las subtareas
    (verificado contra ClickUp real), así que corregirlo es seguro.
    Cuesta 0 requests de lectura — el dict ya viene en las tareas que el caller pidió
    una sola vez por lista — y un PUT solo cuando hay desviación. Falla blando: el
    guard es cosmético y la renovación diaria no se puede caer por él."""
    status = (task.get("status") or {}).get("status")
    if not status or status.upper() == CONTAINER_STATUS:
        return
    try:
        client.update_task_status(task["id"], CONTAINER_STATUS)
        print(f"  [AVISO] Contenedora '{task['name']}' estaba en {status.upper()} — "
              f"se devuelve a {CONTAINER_STATUS}.")
    except Exception as e:
        print(f"  [WARN] No se pudo devolver la contenedora '{task['name']}' a "
              f"{CONTAINER_STATUS}: {e}")


def get_or_create_container(client: ClickUpClient, list_id: str, name: str,
                             existing_tasks: list = None) -> str:
    """Busca una tarea contenedora por nombre exacto entre las tareas de nivel-lista
    (get_all_tasks sin include_subtasks ya excluye subtareas). Si no existe, la crea
    sin fecha de vencimiento, sin asignado ni watchers — es puramente organizativa.
    existing_tasks: tareas de nivel-lista ya obtenidas (evita volver a pedirlas a la
    API cuando el caller ya las tiene, p.ej. una por cada grupo de la misma lista)."""
    tasks = existing_tasks if existing_tasks is not None else client.get_all_tasks(list_id)
    for task in tasks:
        if task["name"] == name:
            _asegurar_contenedora_pendiente(client, task)
            return task["id"]
    # Antes de crear: la contenedora puede existir pero estar archivada desde la UI,
    # invisible para get_all_tasks. Crear una segunda con el mismo nombre deja a las
    # subtareas vivas de la vieja colgando de un padre que nadie puede resolver, y el
    # panel las descarta en silencio (CAMARAS de BOX MARIANO, 2026-09-02). Si el Excel
    # todavia pide ese sector, archivarla fue un error: se desarchiva y se reusa.
    for task in client.get_archived_tasks(list_id):
        if task["name"] == name:
            print(f"  [AVISO] Contenedora '{name}' estaba archivada — se desarchiva y se reusa en vez de duplicarla.")
            client.unarchive_task(task["id"])
            _asegurar_contenedora_pendiente(client, task)
            return task["id"]
    now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
    return client.create_task(
        list_id=list_id,
        name=name,
        assignee_ids=[],
        start_ms=now_ms,
        due_ms=None,
        private=True,
        custom_fields=[],
        description="",
    )


def container_names_for_list(client: ClickUpClient, list_id: str, all_list_tasks: list) -> dict:
    """Mapa {id de contenedora: nombre} para resolver el sector de cada subtarea.

    Las contenedoras archivadas desde la UI no vienen en all_list_tasks, y una
    subtarea viva que cuelga de una de ellas se quedaba con sector "" -> el panel
    la descartaba en silencio y archivar/purgar/reasignar la salteaban (CAMARAS de
    BOX MARIANO, 2026-09-02: 13 instancias). Las archivadas se piden solo si quedo
    alguna subtarea con el padre sin resolver, asi que en el caso normal no cuesta
    ningun request extra.
    """
    names = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
    huerfanas = {t["parent"] for t in all_list_tasks
                 if t.get("parent") and t["parent"] not in names}
    if huerfanas:
        print(f"  [AVISO] {len(huerfanas)} contenedora(s) archivada(s) con subtareas vivas colgando — se resuelve su sector desde las archivadas.")
        for task in client.get_archived_tasks(list_id):
            if task["id"] in huerfanas:
                names[task["id"]] = task["name"]
    return names


# ---------------------------------------------------------------------------
# Feriados
# ---------------------------------------------------------------------------

def _load_feriados(año: int) -> set:
    """Carga los feriados del año desde feriados.json (mismo directorio)."""
    path = Path(__file__).parent / "feriados.json"
    if not path.exists():
        return set()
    data = json.loads(path.read_text(encoding="utf-8"))
    return {
        datetime.strptime(d, "%Y-%m-%d").date()
        for d in data.get(str(año), [])
    }

def _es_dia_habil(day: datetime, feriados: set) -> bool:
    """True si el dia no es domingo ni feriado nacional."""
    return day.weekday() != 6 and day.date() not in feriados


# ---------------------------------------------------------------------------
# Helpers de periodos (importables desde create_tasks.py)
# ---------------------------------------------------------------------------

TRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er", 4: "4to"}
CUATRIMESTRE_ORDINAL = {1: "1er", 2: "2do", 3: "3er"}

FRECUENCIA_BAJO_DEMANDA = "S/necesidad"


def period_label(frecuencia: str, period_start: datetime) -> str:
    """Etiqueta legible del periodo para incluir en el nombre de la tarea."""
    if frecuencia == "Diario":
        return period_start.strftime("%Y-%m-%d")
    if frecuencia == "Semanal":
        week = period_start.isocalendar()[1]
        return f"Semana {week} {period_start.year}"
    if frecuencia == "Quincenal":
        quincena = "1ra" if period_start.day <= 15 else "2da"
        return f"{quincena} Quincena {MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Mensual":
        return f"{MONTHS_ES[period_start.month]} {period_start.year}"
    if frecuencia == "Trimestral":
        ordinal = TRIMESTRE_ORDINAL[(period_start.month - 1) // 3 + 1]
        return f"{ordinal} Trimestre {period_start.year}"
    if frecuencia == "Cuatrimestral":
        ordinal = CUATRIMESTRE_ORDINAL[(period_start.month - 1) // 4 + 1]
        return f"{ordinal} Cuatrimestre {period_start.year}"
    if frecuencia == "Semestral":
        h = 1 if period_start.month <= 6 else 2
        return f"H{h} {period_start.year}"
    if frecuencia == "Anual":
        return f"Año {period_start.year}"
    return ""


def generate_periods(frecuencia: str, año: int, until: datetime,
                     desde: datetime = None) -> list[tuple]:
    """
    Genera periodos que se SUPERPONEN con el rango [desde, until].

    desde: fecha de inicio (default: 01/01/año).
           Solo se incluyen periodos cuyo fin >= desde Y cuyo inicio <= until.
           Ej: desde=01/06 incluye el semestre H1 (ene-jun) aunque empiece en enero,
               porque H1 todavia esta activo en junio.
    """
    if desde is None:
        desde = datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc)

    year_end = datetime(año, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
    limit    = min(until, year_end)

    def overlaps(p_start, p_end):
        return p_end >= desde and p_start <= limit

    periods = []

    if frecuencia == "Diario":
        feriados = _load_feriados(año)
        day = desde.replace(hour=0, minute=0, second=0, microsecond=0)
        if day.year < año:
            day = datetime(año, 1, 1, tzinfo=timezone.utc)
        while day.date() <= limit.date():
            if _es_dia_habil(day, feriados):
                end = day.replace(hour=23, minute=59, second=59)
                periods.append((day, end))
            day += timedelta(days=1)

    elif frecuencia == "Semanal":
        # Semanas ISO: lunes a domingo
        year_start = datetime(año, 1, 1, tzinfo=timezone.utc)
        # Retroceder al lunes de la primera semana del año
        week_start = year_start - timedelta(days=year_start.weekday())
        if week_start.year < año:
            week_start += timedelta(weeks=1)
        while week_start.year <= año:
            week_end = week_start + timedelta(days=6, hours=23, minutes=59, seconds=59)
            if week_start.year > año:
                break
            if overlaps(week_start, week_end):
                periods.append((week_start, week_end))
            week_start += timedelta(weeks=1)

    elif frecuencia == "Quincenal":
        for month in range(1, 13):
            last_day = calendar.monthrange(año, month)[1]
            for start_day, end_day in [(1, 15), (16, last_day)]:
                start = datetime(año, month, start_day, 0, 0, 0, tzinfo=timezone.utc)
                end   = datetime(año, month, end_day, 23, 59, 59, tzinfo=timezone.utc)
                if overlaps(start, end):
                    periods.append((start, end))

    elif frecuencia == "Mensual":
        for month in range(1, 13):
            start = datetime(año, month, 1, 0, 0, 0, tzinfo=timezone.utc)
            last_day = calendar.monthrange(año, month)[1]
            end = datetime(año, month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Trimestral":
        for q_start_month in (1, 4, 7, 10):
            q_end_month = q_start_month + 2
            last_day = calendar.monthrange(año, q_end_month)[1]
            start = datetime(año, q_start_month, 1, 0, 0, 0, tzinfo=timezone.utc)
            end   = datetime(año, q_end_month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Cuatrimestral":
        for c_start_month in (1, 5, 9):
            c_end_month = c_start_month + 3
            last_day = calendar.monthrange(año, c_end_month)[1]
            start = datetime(año, c_start_month, 1, 0, 0, 0, tzinfo=timezone.utc)
            end   = datetime(año, c_end_month, last_day, 23, 59, 59, tzinfo=timezone.utc)
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Semestral":
        for start, end in [
            (datetime(año, 1, 1, tzinfo=timezone.utc),
             datetime(año, 6, 30, 23, 59, 59, tzinfo=timezone.utc)),
            (datetime(año, 7, 1, tzinfo=timezone.utc),
             datetime(año, 12, 31, 23, 59, 59, tzinfo=timezone.utc)),
        ]:
            if overlaps(start, end):
                periods.append((start, end))

    elif frecuencia == "Anual":
        start = datetime(año, 1, 1, 0, 0, 0, tzinfo=timezone.utc)
        end   = datetime(año, 12, 31, 23, 59, 59, tzinfo=timezone.utc)
        if overlaps(start, end):
            periods.append((start, end))

    return periods


# ---------------------------------------------------------------------------
# Core — una sucursal a la vez
# ---------------------------------------------------------------------------

def build_custom_field_values(task: dict, field_ids: dict) -> list:
    return [
        {"id": field_ids["4 TIPO DE TAREA"],   "value": task["tipo"]},
        {"id": field_ids["1 AREA DE CONTROL"], "value": task["area"]},
        {"id": field_ids["2 COD. TAREA"],      "value": task["cod"]},
        {"id": field_ids["3 FRECUENCIA"],      "value": task["frecuencia"]},
    ]


def _run_bajo_demanda(t: dict, empresa: str, base_name: str, container_tasks: list,
                       existing_names: set, now: datetime,
                       client: ClickUpClient, list_id: str, container_id: str,
                       field_ids: dict, members: dict, watcher_ids: list,
                       assign: bool = True) -> None:
    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [S/necesidad]")

    hoy = now.strftime("%Y-%m-%d")
    task_name = f"{base_name} - {hoy}"
    if task_name in existing_names:
        print(f"  [--] Ya se creó una instancia hoy ({task_name}).")
        return

    start_ms = int(now.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)

    # No se acumulan instancias sin ejecutar ni quedan con fecha vieja: la de un dia
    # anterior que sigue abierta RUEDA a hoy (nombre + start_date) con un solo PUT.
    # Hasta 2026-11-23 se borraba y se recreaba: ~9 requests por tarea (81 tareas por
    # dia solo en NEOMARKET, ~11 min de Actions), un email de asignacion diario al
    # auditor y la perdida de lo que hubiera cargado sin cerrar.
    prefix = f"{base_name} - "
    mis_instancias = [task for task in container_tasks if task["name"].startswith(prefix)]
    abiertas = sorted((task for task in mis_instancias if task["status"]["type"] != "closed"),
                      key=lambda task: task["name"])
    if abiertas:
        a_rodar, sobrantes = abiertas[-1], abiertas[:-1]
        for task in sobrantes:
            print(f"  [DELETE] '{task['name']}' duplicada abierta, se elimina.")
            client.delete_task(task["id"])
        try:
            client.rodar_task(a_rodar["id"], task_name, start_ms)
            print(f"  [RUEDA] '{a_rodar['name']}' -> '{task_name}'")
        except Exception as e:
            print(f"  [ERROR] no se pudo rodar '{a_rodar['name']}': {e}")
        return

    if assign:
        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing      = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")
    else:
        assignee_ids = []

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)

    ok = _crear_tarea(t, empresa, task_name, start_ms, None,
                       client, list_id, container_id, assignee_ids, cf_values, description, watcher_ids)
    print(f"  Resumen: {1 if ok else 0} creada | {0 if ok else 1} error.")


def _crear_tarea(t: dict, empresa: str, task_name: str, start_ms: int, due_ms,
                  client: ClickUpClient, list_id: str, parent_id: str, assignee_ids: list,
                  cf_values: list, description: str, watcher_ids: list) -> bool:
    """Crea una subtarea de ClickUp (parent=parent_id) + checklist CRITERIOS + watchers.
    True si tuvo éxito."""
    try:
        task_id = client.create_task(
            list_id=list_id,
            name=task_name,
            assignee_ids=assignee_ids,
            start_ms=start_ms,
            due_ms=due_ms,
            private=True,
            custom_fields=cf_values,
            description=description,
            parent=parent_id,
        )
        if t.get("criterios"):
            checklist_id = client.create_checklist(task_id, "CRITERIOS")
            for criterio in t["criterios"]:
                client.add_checklist_item(task_id, checklist_id, checklist_item_text(criterio))
        for wid in watcher_ids:
            client.add_watcher(task_id, wid)
        print(f"  [OK] {task_name}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task_name}: {e}")
        return False


def run(tarea_def: dict, año: int, desde: datetime = None,
        client: ClickUpClient = None, members: dict = None,
        admin_id: int = None, list_id: str = None, container_id: str = None,
        field_ids: dict = None, watcher_ids: list = None, assign: bool = True,
        all_list_tasks: list = None):
    """
    Crea subtareas (una por período faltante) de UNA definición de tarea,
    dentro de su tarea contenedora (container_id).
    Requiere que client/members/admin_id/list_id/container_id/field_ids ya estén listos.
    assign=False fuerza assignee_ids=[] sin resolver correos — usado por create_tasks.py,
    que crea las tareas antes de que el auditor tenga acceso compartido a la List
    (ver CLAUDE.md, seccion Permisos de auditores guest).
    all_list_tasks: tareas de la lista (con subtareas) ya obtenidas por el caller — evita
    volver a pedirlas a la API por cada definición de tarea de una misma lista (una lista
    puede agrupar hasta ~14 definiciones bajo el mismo sector), lo que multiplicaba
    innecesariamente las llamadas a la API y disparaba 429 Too Many Requests a medida que
    las listas acumulan tareas durante el año.
    """
    if not all([client, members is not None, admin_id, list_id, container_id, field_ids]):
        raise ValueError("run() requiere client, members, admin_id, list_id, container_id y field_ids.")
    if watcher_ids is None:
        watcher_ids = [admin_id]

    t       = tarea_def
    empresa = t["empresa"]
    now     = datetime.now(timezone.utc)

    if all_list_tasks is None:
        all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    container_tasks = [task for task in all_list_tasks if task.get("parent") == container_id]
    existing_names  = {task["name"] for task in container_tasks}

    base_name = f"Tarea {t['cod']}: {t['nombre']}"

    if t["frecuencia"] == FRECUENCIA_BAJO_DEMANDA:
        _run_bajo_demanda(t, empresa, base_name, container_tasks, existing_names, now,
                           client, list_id, container_id, field_ids, members, watcher_ids,
                           assign=assign)
        return

    periods   = generate_periods(t["frecuencia"], año, now, desde=desde)

    to_create = [
        (s, e) for s, e in periods
        if f"{base_name} - {period_label(t['frecuencia'], s)}" not in existing_names
    ]

    now_str = datetime.now().strftime("%Y-%m-%d %H:%M")
    print(f"\n[{now_str}] '{base_name}' [{t['frecuencia']}]")
    print(f"  Periodos totales: {len(periods)} | A crear: {len(to_create)}")

    if not to_create:
        print(f"  [--] Todos los periodos ya existen.")
        return

    if assign:
        assignee_ids = [members[e] for e in t["correos"] if e in members]
        missing      = [e for e in t["correos"] if e not in members]
        if missing:
            print(f"  [WARN] Correos no encontrados: {missing}")
    else:
        assignee_ids = []

    cf_values   = build_custom_field_values(t, field_ids)
    description = build_doc_content(t, empresa)
    created = errors = 0

    for period_start, period_end in to_create:
        label     = period_label(t["frecuencia"], period_start)
        task_name = f"{base_name} - {label}"
        ok = _crear_tarea(
            t, empresa, task_name,
            start_ms=int(period_start.timestamp() * 1000),
            due_ms=int(period_end.timestamp() * 1000),
            client=client, list_id=list_id, parent_id=container_id, assignee_ids=assignee_ids,
            cf_values=cf_values, description=description, watcher_ids=watcher_ids,
        )
        if ok:
            created += 1
            existing_names.add(task_name)
        else:
            errors += 1

    print(f"  Resumen: {created} creadas | {errors} errores.")


# ---------------------------------------------------------------------------
# Entrada standalone (Task Scheduler)
# ---------------------------------------------------------------------------

def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Renovar tareas de Control Interno")
    parser.add_argument("--empresa",   required=True)
    parser.add_argument("--anio",      type=int, default=datetime.now().year,
                        dest="año")
    parser.add_argument("--excel",     required=True)
    parser.add_argument("--sucursal",  default=None,
                        help="Procesar solo esta sucursal (default: todas)")
    parser.add_argument("--desde",     default=None,
                        help="Fecha de inicio YYYY-MM-DD (default: 01/01/año)")
    args = parser.parse_args()

    desde = (datetime.strptime(args.desde, "%Y-%m-%d").replace(tzinfo=timezone.utc)
             if args.desde else None)

    api_key     = os.environ["CLICKUP_API_KEY"]
    team_id     = os.environ["CLICKUP_TEAM_ID"]
    admin_email     = os.environ["CLICKUP_ADMIN_EMAIL"]
    watcher_emails  = [e.strip() for e in os.environ.get("CLICKUP_WATCHER_EMAILS", admin_email).split(",") if e.strip()]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    admin_id = members.get(admin_email)
    if not admin_id:
        raise ValueError(f"Admin '{admin_email}' no encontrado en el workspace.")

    watcher_ids = []
    for email in watcher_emails:
        uid = members.get(email)
        if uid:
            watcher_ids.append(uid)
        else:
            print(f"[WARN] Watcher '{email}' no encontrado en el workspace — omitido.")
    if not watcher_ids:
        watcher_ids = [admin_id]

    all_tasks     = parse_excel(args.excel)
    mapa          = mapa_ubicaciones(all_tasks)
    empresa_tasks = [t for t in all_tasks if t["empresa"] == args.empresa]
    all_sucursales = sorted(set(t["sucursal"] for t in empresa_tasks if t.get("sucursal")))
    target = [args.sucursal] if args.sucursal else all_sucursales

    space_id  = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)
    verificar_sin_subfolders(client.get_folders(space_id), mapa)
    folder_id = client.get_or_create_folder(space_id, folder_name_for(mapa, args.empresa))

    sucursales_fallidas = []
    for sucursal in target:
        try:
            suc_tasks = [t for t in empresa_tasks if t["sucursal"] == sucursal]
            list_id   = client.create_list(folder_id, list_name_for(mapa, args.empresa, sucursal))

            field_ids = {}
            for fname, ftype in CUSTOM_FIELDS_DEF:
                field_ids[fname] = client.create_custom_field(list_id, fname, ftype)
            client.create_dropdown_field(list_id, RESULTADO_FIELD_NAME, RESULTADO_OPTIONS)
            client.create_list_view(list_id)

            # Se pide UNA sola vez por lista y se reutiliza para todos los grupos/tareas de
            # esa lista — evitar re-pedir esto por cada definición de tarea es lo que evita
            # disparar el rate limit de la API de ClickUp (ver docstring de run()).
            all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
            top_level_tasks = [task for task in all_list_tasks if task.get("parent") is None]

            for group in _group_by_list(suc_tasks):
                container_id = get_or_create_container(client, list_id, container_name_for(group),
                                                        existing_tasks=top_level_tasks)
                for tarea_def in group:
                    run(
                        tarea_def=tarea_def,
                        año=args.año,
                        desde=desde,
                        client=client,
                        members=members,
                        admin_id=admin_id,
                        list_id=list_id,
                        container_id=container_id,
                        field_ids=field_ids,
                        watcher_ids=watcher_ids,
                        all_list_tasks=all_list_tasks,
                    )
        except Exception as e:
            # Una excepción sin capturar acá (ej. 429 agotando los reintentos de
            # clickup_api.py) abortaba el for entero y dejaba sin procesar todas
            # las sucursales restantes — lo que agranda la ráfaga de la corrida
            # de respaldo 3hs después y puede volver a disparar el mismo 429.
            print(f"[ERROR] Sucursal '{sucursal}' falló, se continúa con las demás: {e}")
            sucursales_fallidas.append(sucursal)

    print("\nListo.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: "
              f"{', '.join(sucursales_fallidas)} — la corrida de respaldo las reintentará.")
        sys.exit(1)


if __name__ == "__main__":
    main()
