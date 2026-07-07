# -*- coding: utf-8 -*-
"""
Reasigna el auditor responsable de las tareas abiertas de una o varias
sucursales, para cuando los auditores rotan de tienda.

No toca: tareas cerradas (historial), tareas contenedoras (nunca tienen
assignee), watchers, ni ci_clickup.xlsx — la fuente de verdad para futuras
renovaciones se sigue editando a mano.

Uso:
  python reasignar_auditor.py --swaps swaps.xlsx --dry-run
  python reasignar_auditor.py --swaps swaps.xlsx

El archivo de swaps es un Excel con columnas:
  EMPRESA, SUCURSAL, CORREO_ANTERIOR, CORREO_NUEVO
"""

import argparse
import os
import sys
import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

SWAP_COLUMNS = ["EMPRESA", "SUCURSAL", "CORREO_ANTERIOR", "CORREO_NUEVO"]


def parse_swaps(path: str) -> list[dict]:
    df = pd.read_excel(path, header=0, engine="openpyxl")
    missing_cols = [c for c in SWAP_COLUMNS if c not in df.columns]
    if missing_cols:
        raise ValueError(f"Faltan columnas en el archivo de swaps: {missing_cols}")

    swaps = []
    for _, row in df.iterrows():
        swaps.append({
            "empresa": str(row["EMPRESA"]).strip(),
            "sucursal": str(row["SUCURSAL"]).strip(),
            "correo_anterior": str(row["CORREO_ANTERIOR"]).strip(),
            "correo_nuevo": str(row["CORREO_NUEVO"]).strip(),
        })
    return swaps


def find_folder_id(client, space_id: str, empresa: str) -> str:
    for folder in client.get_folders(space_id):
        if folder["name"] == empresa:
            return folder["id"]
    return None


def find_list_id(client, folder_id: str, sucursal: str) -> str:
    for lst in client.get_lists(folder_id):
        if lst["name"] == sucursal:
            return lst["id"]
    return None


def tasks_to_reassign(client, list_id: str, old_id: int) -> list:
    tasks = client.get_all_tasks(list_id, include_subtasks=True)
    return [
        task for task in tasks
        if task["status"]["type"] != "closed"
        and old_id in [a["id"] for a in task.get("assignees", [])]
    ]


def reassign_task(client, task: dict, old_id: int, new_id: int, dry_run: bool = False) -> bool:
    if dry_run:
        print(f"  [DRY-RUN] {task['name']}")
        return True
    try:
        client.update_task_assignees(task["id"], add=[new_id], rem=[old_id])
        print(f"  [OK] {task['name']}")
        return True
    except Exception as e:
        print(f"  [ERROR] {task['name']}: {e}")
        return False
