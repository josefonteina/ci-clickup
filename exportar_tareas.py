# -*- coding: utf-8 -*-
"""
Exporta a CSV todas las tareas de Control Interno cargadas en ClickUp,
para todas las empresas del Excel, con una fila por tarea/periodo.

Uso:
  python exportar_tareas.py --excel ci_clickup.xlsx
  python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv
"""

import re


def parse_checklist_item(item_name: str) -> tuple:
    m = re.match(r"^(.*) — Evidencia: (\d+)$", item_name)
    if m:
        return m.group(1), m.group(2)
    return item_name, None


def sucursal_from_folder_name(folder_name: str, empresa: str) -> str:
    prefix_con_empresa = f"PANEL {empresa} - "
    if folder_name.startswith(prefix_con_empresa):
        return folder_name[len(prefix_con_empresa):]
    if folder_name.startswith("PANEL "):
        return folder_name[len("PANEL "):]
    return folder_name


def parse_task_name(name: str) -> tuple:
    prefix, periodo = name.rsplit(" - ", 1)
    cod_str, nombre = prefix.removeprefix("Tarea ").split(": ", 1)
    return cod_str, nombre, periodo
