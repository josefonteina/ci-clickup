# -*- coding: utf-8 -*-
"""
Genera el snapshot de datos para el Panel de Control y lo publica en Upstash
Redis. Corre periódicamente vía GitHub Actions (ver .github/workflows/panel_snapshot.yml).

Uso:
  python generar_snapshot_panel.py --excel ci_clickup.xlsx
  python generar_snapshot_panel.py --excel ci_clickup.xlsx --anio 2026
"""

from datetime import datetime, timezone

from exportar_tareas import parse_checklist_item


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
