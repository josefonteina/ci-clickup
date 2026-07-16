# -*- coding: utf-8 -*-
"""
Genera el snapshot de datos para el Panel de Control y lo publica en Upstash
Redis. Corre periódicamente vía GitHub Actions (ver .github/workflows/panel_snapshot.yml).

Uso:
  python generar_snapshot_panel.py --excel ci_clickup.xlsx
  python generar_snapshot_panel.py --excel ci_clickup.xlsx --anio 2026
"""

import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from exportar_tareas import parse_checklist_item, parse_task_name, _dropdown_option_name


FAILURE_THRESHOLD = 0.5


def _epoch_ms_to_iso(ms_str) -> str | None:
    if not ms_str:
        return None
    return datetime.fromtimestamp(int(ms_str) / 1000, tz=timezone.utc).isoformat()


def _is_current_year(task: dict, año: int) -> bool:
    """True si task['start_date'] cae en el año dado. Tareas sin start_date
    (no debería pasar para subtareas reales) se incluyen igual, para no
    perder datos por un campo faltante inesperado."""
    start = task.get("start_date")
    if not start:
        return True
    dt = datetime.fromtimestamp(int(start) / 1000, tz=timezone.utc)
    return dt.year == año


def checklist_criterios(task: dict) -> list:
    """Todos los items del checklist CRITERIOS (resueltos o no) — a
    diferencia de exportar_tareas.py, que solo exporta los resueltos, acá
    se necesitan todos porque el frontend decide qué contar como anomalía.

    Nota: evidencia es None únicamente cuando el item no tiene sufijo
    '— Evidencia: N' (ej. "Sin anomalías"). Un valor explícito de 0
    (auditor marcó anomalía pero no editó la evidencia desde el default)
    se preserva como el entero 0, distinto de None."""
    checklist = next((c for c in task.get("checklists", []) if c["name"] == "CRITERIOS"), None)
    if not checklist:
        return []
    result = []
    for item in checklist.get("items", []):
        criterio, evidencia = parse_checklist_item(item["name"])
        result.append({
            "criterio": criterio,
            "resuelto": bool(item.get("resolved")),
            "evidencia": int(evidencia) if evidencia else None,
        })
    return result


def instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str,
                      excel_lookup: dict) -> dict:
    """Convierte una instancia de tarea (período) a un diccionario de fila
    para el snapshot del panel. Reusa parse_task_name y _dropdown_option_name
    de exportar_tareas."""
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = excel_lookup.get((empresa, int(cod)), {})
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)
    return {
        "empresa": empresa,
        "sucursal": sucursal,
        "sector_lista": container_name,
        "cod": int(cod),
        "nombre": nombre,
        "area": excel_def.get("area", ""),
        "frecuencia": excel_def.get("frecuencia", ""),
        "periodo": periodo,
        "start_date": _epoch_ms_to_iso(task.get("start_date")),
        "due_date": _epoch_ms_to_iso(task.get("due_date")),
        "status_type": task.get("status", {}).get("type", ""),
        "date_closed": _epoch_ms_to_iso(task.get("date_closed")),
        "resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "criterios": checklist_criterios(task),
    }


def fetch_instances(client, excel_lookup: dict, año: int, empresas: set, space_id: str,
                     max_workers: int = 8) -> list:
    """Recorre la jerarquía de ClickUp (carpeta → lista → tarea → subtarea),
    filtra por año, reintenta en caso de fallos transitorios, y retorna una
    lista de diccionarios con los datos de cada instancia de tarea (período).

    Args:
        client: ClickUpClient con métodos get_folders, get_lists, get_all_tasks, get_task_detail
        excel_lookup: dict para resolver campos de tarea por (empresa, cod)
        año: año para filtrar subtareas (solo se incluyen las con start_date en ese año)
        empresas: set de nombres de empresa a incluir (filtra carpetas)
        space_id: ID del Space de ClickUp
        max_workers: número de workers para ThreadPoolExecutor

    Returns:
        list[dict]: una entrada por subtarea (período) que cumple los filtros

    Raises:
        RuntimeError: si >50% de las tareas fallan tras reintentos
    """
    pending = []  # (task_id, empresa, sucursal, container_name)

    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        empresa = folder["name"]
        for lst in client.get_lists(folder["id"]):
            sucursal = lst["name"]
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
            subtasks = [
                t for t in all_list_tasks
                if t.get("parent") is not None and _is_current_year(t, año)
            ]
            for task_ref in subtasks:
                cod_str, _, _ = parse_task_name(task_ref["name"])
                if (empresa, int(cod_str)) not in excel_lookup:
                    print(f"  [WARN] Código {cod_str} no reconocido en el Excel ('{task_ref['name']}') — se omite.")
                    continue
                container_name = containers.get(task_ref.get("parent"), "")
                pending.append((task_ref["id"], empresa, sucursal, container_name))

    def _fetch_one(args):
        task_id, empresa, sucursal, container_name = args
        for attempt in range(3):
            try:
                task = client.get_task_detail(task_id)
                return instance_to_dict(task, empresa, sucursal, container_name, excel_lookup)
            except Exception as e:
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                print(f"  [WARN] {task_id}: {e}")
                return None

    instances, failures = [], 0
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        for result in executor.map(_fetch_one, pending):
            if result is None:
                failures += 1
            else:
                instances.append(result)

    total = len(pending)
    # Only raise on majority failure if there's more than 1 task: a single isolated failure
    # is a normal skip, not evidence of systemic ClickUp outage. The percentage-based threshold
    # only carries meaning with sample size > 1.
    if total > 1 and failures / total > FAILURE_THRESHOLD:
        raise RuntimeError(
            f"Fallaron {failures} de {total} llamadas a get_task_detail — no se publica el snapshot."
        )

    return instances
