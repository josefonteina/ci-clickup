# -*- coding: utf-8 -*-
"""
Exporta a CSV todas las tareas de Control Interno cargadas en ClickUp,
para todas las empresas del Excel, con una fila por tarea/periodo.

Uso:
  python exportar_tareas.py --excel ci_clickup.xlsx
  python exportar_tareas.py --excel ci_clickup.xlsx --output reporte_ci_2026-07-01.csv
"""

import re
from datetime import datetime, timedelta, timezone

PARAGUAY_TZ = timezone(timedelta(hours=-3))


def _normalizar_evidencia(crudo: str) -> str:
    """Limpia el sufijo de evidencia a formato numérico paraguayo (punto = miles,
    coma = decimal), descartando letras/unidades/espacios que un auditor haya
    cargado por error (ej. "27,52 kg" -> "27,52", no "2752"). Un punto único
    sin coma se interpreta como separador de miles solo si le siguen exactamente
    3 dígitos (ej. "5.400" -> "5400"); si le siguen 1 o 2 dígitos es decimal
    (ej. "157.2" -> "157,2"), ya que un auditor puede escribir el decimal con
    punto en vez de coma."""
    limpio = re.sub(r"[^0-9,.-]", "", crudo).lstrip("-")
    if limpio.count(",") > 1:
        # Comas de miles estilo internacional (ej. "3,424,209") en vez del
        # formato paraguayo — igual que con varios puntos, se interpretan
        # todas como separador de miles, no como decimal.
        limpio = limpio.replace(",", "")
    elif "," in limpio:
        entero, _, decimal = limpio.rpartition(",")
        return f"{entero.replace('.', '')},{decimal}"
    if limpio.count(".") == 1:
        entero, decimal = limpio.split(".")
        if len(decimal) != 3:
            return f"{entero},{decimal}"
    return limpio.replace(".", "")


def parse_checklist_item(item_name: str) -> tuple:
    # Evidencia es siempre numérica, pero un auditor puede cargar texto libre
    # (unidades, espacios, etc.) en vez de un entero limpio — se conserva el
    # número (incluido su decimal si lo tiene) y se descarta el resto, en vez
    # de dejar todo el sufijo sin parsear como si fuera parte del criterio.
    # re.DOTALL: el criterio puede traer un salto de línea propio (viene de
    # una celda multi-línea del Excel, ej. "Limpieza/ Orden/ Exhibición\nSALA")
    # y "." no cruza "\n" por defecto — sin esto, el match falla completo y
    # el sufijo "— Evidencia: N" queda pegado al criterio.
    m = re.match(r"^(.*) — Evidencia:\s*(.+)$", item_name, re.DOTALL)
    if m:
        evidencia = _normalizar_evidencia(m.group(2))
        return m.group(1), evidencia or None
    return item_name, None


def parse_task_name(name: str) -> tuple:
    prefix, periodo = name.rsplit(" - ", 1)
    cod_str, nombre = prefix.removeprefix("Tarea ").split(": ", 1)
    return cod_str, nombre, periodo


def build_excel_lookup(all_tasks: list) -> dict:
    """Indexa las definiciones de tarea por (empresa, cod, sucursal, sector).
    El sector entra en la clave porque un mismo cod puede repetirse en una
    sucursal bajo sectores distintos con atributos distintos (ej. Tarea 96 en
    NEOMARKET SA: Diario en MATRIZ, S/necesidad en ADMINISTRACION) — sin el
    sector, ambas definiciones colisionan en la misma clave y una pisa a la
    otra (bug real: todas las instancias de Tarea 96 quedaban etiquetadas
    S/necesidad, incluidas las diarias, porque esa fila viene después en el
    Excel)."""
    return {(t["empresa"], t["cod"], t["sucursal"], t.get("sector", "")): t for t in all_tasks}


def resolve_excel_def(excel_lookup: dict, empresa: str, cod: int, sucursal: str, container_name: str) -> dict:
    """Resuelve la definición de Excel de una instancia. container_name es el
    sector real cuando la tarea contenedora agrupa por sector (ver
    container_name_for en renovar_tareas.py); para empresas sin columna
    SECTOR, container_name es "Tarea {cod}: {nombre}" y nunca coincide con un
    sector real, por lo que cae al fallback sector=""."""
    return (excel_lookup.get((empresa, cod, sucursal, container_name))
            or excel_lookup.get((empresa, cod, sucursal, ""), {}))


def _format_epoch_ms(ms_str) -> str:
    if not ms_str:
        return ""
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=PARAGUAY_TZ).strftime("%Y-%m-%d %H:%M")


def _custom_field_value(task: dict, field_name: str) -> str:
    for f in task.get("custom_fields", []):
        if f["name"] == field_name:
            return f.get("value") or ""
    return ""


def _dropdown_option_name(field: dict) -> str:
    value = field.get("value")
    if value is None:
        return ""
    for opt in field.get("type_config", {}).get("options", []):
        if str(opt.get("orderindex")) == str(value):
            return opt.get("name", "")
    return ""


def responsables_str(task: dict) -> str:
    """Nombres de los asignados de una tarea (o el correo si un assignee no
    tiene username cargado en ClickUp), separados por coma."""
    nombres = [a.get("username") or a.get("email") for a in task.get("assignees", []) if a.get("username") or a.get("email")]
    return ", ".join(nombres)


def task_to_row(task: dict, empresa: str, sucursal: str, container_name: str, excel_lookup: dict) -> dict:
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = resolve_excel_def(excel_lookup, empresa, int(cod), sucursal, container_name)
    fecha_actualizacion_cierre = _format_epoch_ms(task.get("date_closed") or task.get("date_updated"))
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)

    row = {
        "Empresa": empresa,
        "Sucursal": sucursal,
        "Sector/Lista": container_name,
        "Cod. Tarea": cod,
        "Nombre": nombre,
        "Periodo": periodo,
        "Tipo de Tarea": excel_def.get("tipo", ""),
        "Área de Control": excel_def.get("area", ""),
        "Frecuencia": excel_def.get("frecuencia", ""),
        "Resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "Comentarios": _custom_field_value(task, "6 COMENTARIOS"),
        "Responsable(s)": responsables_str(task),
        "Status": task.get("status", {}).get("status", ""),
        "Fecha Inicio": _format_epoch_ms(task.get("start_date")),
        "Fecha Vencimiento": _format_epoch_ms(task.get("due_date")),
        "Fecha Actualización/Cierre": fecha_actualizacion_cierre,
    }

    criterios_checklist = next(
        (c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None
    )
    if criterios_checklist:
        cumplidos = [item for item in criterios_checklist.get("items", []) if item.get("resolved")]
        for i, item in enumerate(cumplidos, start=1):
            criterio, evidencia = parse_checklist_item(item["name"])
            row[f"Criterio {i}"] = criterio
            row[f"Evidencia {i}"] = evidencia or ""

    return row


import argparse
import os
import sys
from datetime import date

import pandas as pd
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from renovar_tareas import (
    CLICKUP_SPACE_NAME, container_names_for_list,
    mapa_ubicaciones, resolver_ubicacion, folders_conocidos, verificar_sin_subfolders,
)

load_dotenv()

FIXED_COLUMNS = [
    "Empresa", "Sucursal", "Sector/Lista", "Cod. Tarea", "Nombre", "Periodo",
    "Tipo de Tarea", "Área de Control", "Frecuencia", "Resultado", "Comentarios",
    "Responsable(s)", "Status", "Fecha Inicio", "Fecha Vencimiento", "Fecha Actualización/Cierre",
]


def _sanitize_cell(value):
    """Prefija con ' los strings que Excel/Sheets podrían interpretar como
    fórmula (CSV formula injection) si empiezan con =, +, -, @, tab o CR.
    Valores no-string (NaN, None, números) pasan sin cambios."""
    if not isinstance(value, str) or not value:
        return value
    if value[0] in ("=", "+", "-", "@", "\t", "\r"):
        return "'" + value
    return value


def export(excel_path: str, output_path: str = None) -> str:
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    mapa = mapa_ubicaciones(all_tasks)

    print(f"\nExportando Space '{CLICKUP_SPACE_NAME}'...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    rows = []
    folders = client.get_folders(space_id)
    verificar_sin_subfolders(folders, mapa)
    for folder in folders:
        if folder["name"] not in folders_conocidos(mapa):
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite del export.")
            continue
        for lst in client.get_lists(folder["id"]):
            ubicacion = resolver_ubicacion(mapa, folder["name"], lst["name"])
            if ubicacion is None:
                print(f"  [WARN] Lista '{lst['name']}' del folder '{folder['name']}' no "
                      f"corresponde a ninguna empresa del Excel — se omite del export.")
                continue
            empresa, sucursal = ubicacion
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            containers = container_names_for_list(client, lst["id"], all_list_tasks)
            subtasks   = [t for t in all_list_tasks if t.get("parent") is not None]
            print(f"  {empresa} / {sucursal}: {len(subtasks)} tareas")
            for task_ref in subtasks:
                try:
                    task = client.get_task_detail(task_ref["id"])
                    container_name = containers.get(task_ref.get("parent"), "")
                    rows.append(task_to_row(task, empresa, sucursal, container_name, excel_lookup))
                except Exception as e:
                    print(f"    [WARN] {task_ref.get('name')}: {e}")
                    continue

    max_criterios = max(
        (sum(1 for k in row if k.startswith("Criterio ")) for row in rows),
        default=0,
    )
    criterio_columns = []
    for i in range(1, max_criterios + 1):
        criterio_columns += [f"Criterio {i}", f"Evidencia {i}"]

    df = pd.DataFrame(rows)
    for col in FIXED_COLUMNS + criterio_columns:
        if col not in df.columns:
            df[col] = ""
    df = df[FIXED_COLUMNS + criterio_columns]

    if output_path is None:
        output_path = f"reporte_ci_{date.today().isoformat()}.csv"
    df = df.map(_sanitize_cell)
    df.to_csv(output_path, index=False, encoding="utf-8-sig")
    print(f"\nExport escrito en '{output_path}' ({len(df)} filas).")
    return output_path


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Exportar tareas de ClickUp a CSV")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--output", default=None)
    args = parser.parse_args()
    export(args.excel, args.output)


if __name__ == "__main__":
    main()
