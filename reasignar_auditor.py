# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, comparando directamente contra ci_clickup.xlsx: si el auditor
asignado hoy en ClickUp no coincide con el CORREO RESPONSABLE del Excel para
esa tarea, lo reasigna.

El correo esperado se resuelve por (código de tarea, sector) y no solo por
código: un mismo código puede repetirse en sectores distintos de una misma
sucursal, cada uno bajo su propia tarea contenedora y con su propio auditor
(ver CLAUDE.md, "Estructura por sector") -- agrupar solo por código mezclaría
sus correos y reasignaría de más. El sector de cada subtarea se determina por
el nombre de su tarea contenedora real en ClickUp, no por el Excel solo.

No toca: tareas cerradas (EJECUTADO) ni archivadas (NO EJECUTADO) -- ambas
son historial y no van a ejecutarse en ese periodo --, tareas contenedoras
(nunca tienen assignee), watchers, ni ci_clickup.xlsx — es de solo lectura
sobre el Excel.

Uso:
  python reasignar_auditor.py --excel ci_clickup.xlsx --dry-run
  python reasignar_auditor.py --excel ci_clickup.xlsx
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
  python reasignar_auditor.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA" --sucursal "BOX ABASTO"
  python reasignar_auditor.py --excel ci_clickup.xlsx --cod 97
"""

import argparse
import os
import re
import sys
from dotenv import load_dotenv

from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import (
    CLICKUP_SPACE_NAME, container_names_for_list,
    mapa_ubicaciones, folder_name_for, list_name_for, verificar_sin_subfolders,
)

load_dotenv()

TASK_NAME_RE = re.compile(r"^Tarea (\d+):")


def expected_correos_by_sucursal(tasks: list, empresa: str = None, sucursal: str = None) -> dict:
    """Agrupa tasks (de parse_excel) por (empresa, sucursal) -> {(cod, sector):
    lista ordenada de correos unicos de esa fila}. sector es "" para
    empresas/filas sin columna SECTOR. El correo esperado es por tarea
    (código + sector), no por sucursal entera ni por código solo -- dentro de
    una misma sucursal, tareas distintas (incluido el mismo código en
    sectores distintos) pueden tener responsables distintos. Filtra por
    empresa/sucursal si se pasan."""
    if empresa:
        tasks = [t for t in tasks if t["empresa"] == empresa]
    if sucursal:
        tasks = [t for t in tasks if t["sucursal"] == sucursal]

    grouped = {}
    for t in tasks:
        if not t.get("sucursal"):
            continue
        key = (t["empresa"], t["sucursal"])
        by_cod_sector = grouped.setdefault(key, {})
        sector_key = t.get("sector") or ""
        by_cod_sector.setdefault((t["cod"], sector_key), set()).update(t.get("correos", []))

    return {
        key: {cod_sector: sorted(correos) for cod_sector, correos in by_cod_sector.items()}
        for key, by_cod_sector in sorted(grouped.items())
    }


def find_folder_id(client, space_id: str, folder_name: str, mapa: dict = None) -> str:
    folders = client.get_folders(space_id)
    verificar_sin_subfolders(folders, mapa or {})
    for folder in folders:
        if folder["name"] == folder_name:
            return folder["id"]
    return None


def find_list_id(client, folder_id: str, list_name: str) -> str:
    for lst in client.get_lists(folder_id):
        if lst["name"] == list_name:
            return lst["id"]
    return None


def open_subtareas(client, list_id: str, all_tasks: list = None) -> list:
    """Subtareas abiertas de una lista: excluye la contenedora (parent=None),
    las tareas cerradas (EJECUTADO, type "closed") y las archivadas por
    archivar_no_ejecutadas.py (NO EJECUTADO, type "done" -- no es "closed"
    porque ClickUp solo permite un status closed por lista, ver clickup_api.py,
    pero tampoco debe reasignarse: ya no se va a ejecutar en ese periodo).
    all_tasks: tareas ya obtenidas de la lista (incluidas las contenedoras) --
    evita pedirlas de nuevo cuando el caller ya las tiene."""
    tasks = all_tasks if all_tasks is not None else client.get_all_tasks(list_id, include_subtasks=True)
    return [
        t for t in tasks
        if t["status"]["type"] not in ("closed", "done") and t.get("parent") is not None
    ]


def _sector_de_contenedora(container_name: str) -> str:
    """El nombre de una tarea contenedora es el sector literal (ver
    container_name_for en renovar_tareas.py), salvo cuando la tarea no tiene
    sector, en cuyo caso la contenedora se llama igual que la subtarea sin
    período ("Tarea {cod}: {nombre}") -- en ese caso el sector efectivo es ""."""
    return "" if TASK_NAME_RE.match(container_name) else container_name


def sync_sucursal(client, empresa: str, sucursal: str, correos_por_tarea: dict,
                   members: dict, space_id: str, dry_run: bool = False,
                   cods: set = None, mapa: dict = None) -> dict:
    """Reconcilia una sucursal: reasigna cada subtarea abierta al correo
    esperado de SU (código de tarea, sector) (correos_por_tarea, extraído de
    ci_clickup.xlsx) cuando difiere de lo asignado hoy en ClickUp, y
    sincroniza el guest access de la List (a nivel de List, no de tarea) si
    hubo cambios. El código de tarea se obtiene del nombre de la subtarea
    ("Tarea {cod}: ... - {periodo}") y el sector del nombre de su tarea
    contenedora real en ClickUp.

    cods: si se pasa, solo se reasignan las subtareas de esos códigos de
    tarea. El filtro acota qué se reasigna, nunca qué se mira: el guest
    access de la List se sigue calculando sobre TODAS las tareas de la
    sucursal -- si no, el auditor de las tareas no filtradas perdería el
    acceso a la List entera solo porque un código puntual cambió de dueño."""
    todos_los_correos = sorted({c for correos in correos_por_tarea.values() for c in correos})
    print(f"\n{empresa} / {sucursal}: correos esperados (por tarea) = {correos_por_tarea or '(ninguno)'}")

    if not todos_los_correos:
        print("  [--] Sin CORREO RESPONSABLE definido en el Excel")
        return {"reasignadas": 0, "errores": 0}

    missing = [e for e in todos_los_correos if e not in members]
    if missing:
        print(f"  [ERROR] Correos no encontrados en el workspace: {missing}")
        return {"reasignadas": 0, "errores": 1}

    # mapa vacío = layout clásico (folder = empresa, lista = sucursal), que es
    # exactamente lo que devuelven folder_name_for/list_name_for ante un par que
    # no conocen.
    mapa = mapa or {}
    folder_name = folder_name_for(mapa, empresa)
    lista_name  = list_name_for(mapa, empresa, sucursal)

    folder_id = find_folder_id(client, space_id, folder_name, mapa)
    if folder_id is None:
        print(f"  [ERROR] No existe el folder '{folder_name}'")
        return {"reasignadas": 0, "errores": 1}

    list_id = find_list_id(client, folder_id, lista_name)
    if list_id is None:
        print(f"  [ERROR] No existe la lista '{lista_name}' en el folder '{folder_name}'")
        return {"reasignadas": 0, "errores": 1}

    all_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    container_names = container_names_for_list(client, list_id, all_tasks)

    reasignadas = errores = 0
    ids_seen_before = set()
    ids_needed = set()

    for task in open_subtareas(client, list_id, all_tasks=all_tasks):
        match = TASK_NAME_RE.match(task["name"])
        if not match:
            print(f"  [WARN] No se pudo extraer el código de tarea de '{task['name']}', se omite")
            continue

        cod = int(match.group(1))
        container_name = container_names.get(task.get("parent"))
        if container_name is None:
            print(f"  [WARN] No se encontró la tarea contenedora de '{task['name']}', se omite")
            continue

        sector = _sector_de_contenedora(container_name)
        correos_tarea = correos_por_tarea.get((cod, sector))
        if correos_tarea is None:
            print(f"  [WARN] Tarea {cod} (sector '{sector}') no está en el Excel para esta sucursal, se omite: {task['name']}")
            continue

        desired_ids = [members[e] for e in correos_tarea]
        ids_needed.update(desired_ids)

        assignees   = task.get("assignees", [])
        current_ids = [a["id"] for a in assignees]
        ids_seen_before.update(current_ids)

        # Despues de acumular ids_needed/ids_seen_before a proposito (ver
        # docstring): el guest access se calcula sobre la sucursal entera.
        if cods is not None and cod not in cods:
            continue

        current_set = set(current_ids)
        desired_set = set(desired_ids)
        if current_set == desired_set:
            continue

        # add/rem no deben compartir ningun id: ClickUp remueve un id que
        # venga en ambas listas del mismo PUT (confirmado 2026-08-11, ver
        # CLAUDE.md) -- un auditor que ya era co-responsable junto con otro
        # que se le quita quedaba sin ningun assignee en vez de conservado.
        add_ids = sorted(desired_set - current_set)
        rem_ids = sorted(current_set - desired_set)

        if dry_run:
            print(f"  [DRY-RUN] {task['name']} -> {correos_tarea}")
            reasignadas += 1
            continue

        try:
            client.update_task_assignees(task["id"], add=add_ids, rem=rem_ids)
            print(f"  [OK] {task['name']} -> {correos_tarea}")
            reasignadas += 1
        except Exception as e:
            print(f"  [ERROR] {task['name']}: {e}")
            errores += 1

    if reasignadas > 0 and not dry_run:
        for correo in todos_los_correos:
            new_id = members[correo]
            if client.add_guest_to_list(list_id, new_id):
                print(f"  [OK] List '{sucursal}' compartida con {correo}")
            else:
                print(f"  [ACCIÓN MANUAL] Compartir la List '{sucursal}' con {correo} desde la UI de ClickUp")

        reverse_members = {v: k for k, v in members.items()}
        for old_id in sorted(ids_seen_before - ids_needed):
            correo_old = reverse_members.get(old_id, str(old_id))
            if client.remove_guest_from_list(list_id, old_id):
                print(f"  [OK] Acceso de List revocado para {correo_old} en '{sucursal}'")
            else:
                print(f"  [ACCIÓN MANUAL] Revocar el acceso de {correo_old} a la List '{sucursal}' desde la UI de ClickUp")

    print(f"  Resumen: {reasignadas} reasignadas | {errores} errores.")
    return {"reasignadas": reasignadas, "errores": errores}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(
        description="Reasignar auditor responsable por sucursal, sincronizado con ci_clickup.xlsx"
    )
    parser.add_argument("--excel",    required=True)
    parser.add_argument("--empresa",  default=None)
    parser.add_argument("--sucursal", default=None)
    parser.add_argument("--cod",      type=int, nargs="+", default=None,
                        help="Acota la reasignación a estos códigos de tarea (ej. --cod 97)")
    parser.add_argument("--dry-run",  action="store_true")
    args = parser.parse_args()

    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]

    client   = ClickUpClient(api_key)
    members  = client.get_members(team_id)
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    tasks   = parse_excel(args.excel)
    mapa    = mapa_ubicaciones(tasks)
    grouped = expected_correos_by_sucursal(tasks, empresa=args.empresa, sucursal=args.sucursal)

    total_reasignadas = total_errores = 0
    for (empresa, sucursal), correos_por_tarea in grouped.items():
        result = sync_sucursal(client, empresa, sucursal, correos_por_tarea, members, space_id,
                               dry_run=args.dry_run, cods=set(args.cod) if args.cod else None,
                               mapa=mapa)
        total_reasignadas += result["reasignadas"]
        total_errores += result["errores"]

    print(f"\nTotal: {total_reasignadas} reasignadas | {total_errores} errores.")


if __name__ == "__main__":
    main()
