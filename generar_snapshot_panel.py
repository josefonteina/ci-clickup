# -*- coding: utf-8 -*-
"""
Genera el snapshot de datos para el Panel de Control y lo publica en Upstash
Redis. Corre periódicamente vía GitHub Actions (ver .github/workflows/panel_snapshot.yml).

Uso:
  python generar_snapshot_panel.py --excel ci_clickup.xlsx
  python generar_snapshot_panel.py --excel ci_clickup.xlsx --anio 2026
"""

from datetime import datetime, timezone

from exportar_tareas import parse_checklist_item, parse_task_name, _dropdown_option_name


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
