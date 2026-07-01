# -*- coding: utf-8 -*-
"""
Exporta a CSV todas las tareas de Control Interno cargadas en ClickUp,
para todas las empresas del Excel, con una fila por tarea/periodo.

Uso:
  python exportar_tareas.py --excel ci_clickup.xlsx
  python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv
"""

import re
from datetime import datetime, timezone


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


def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=timezone.utc).strftime("%Y-%m-%d %H:%M")


def _custom_field_value(task: dict, field_name: str) -> str:
    for f in task.get("custom_fields", []):
        if f["name"] == field_name:
            return f.get("value") or ""
    return ""


def task_to_row(task: dict, empresa: str, sucursal: str, list_name: str) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    emails = [a["email"] for a in task.get("assignees", []) if a.get("email")]
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": list_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": _custom_field_value(task, "TIPO DE TAREA"),
        "Área de Control": _custom_field_value(task, "AREA DE CONTROL"),
        "Frecuencia": _custom_field_value(task, "FRECUENCIA"),
        "Resultado": _custom_field_value(task, "RESULTADO"),
        "Comentarios": _custom_field_value(task, "COMENTARIOS"),
        "Responsable(s)": ", ".join(emails),
        "Status": task.get("status", {}).get("status", ""),
        "Fecha Inicio": _format_epoch_ms(task.get("start_date")),
        "Fecha Vencimiento": _format_epoch_ms(task.get("due_date")),
        "Fecha Actualización/Cierre": fecha_actualizacion_cierre,
    }

    criterios_checklist = next(
        (c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None
    )
    if criterios_checklist:
        for i, item in enumerate(criterios_checklist.get("items", []), start=1):
            criterio, evidencia = parse_checklist_item(item["name"])
            row[f"Criterio {i}"] = criterio
            row[f"Evidencia {i}"] = evidencia or ""

    return row
