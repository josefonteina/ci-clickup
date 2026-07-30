# -*- coding: utf-8 -*-
"""
Archiva tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se
cerraron, cambiandolas al status NO EJECUTADO (cerrado). Corre mensualmente
el dia 5 via GitHub Actions (ver .github/workflows/archivar_no_ejecutadas.yml).

Uso:
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

from datetime import datetime, timezone, timedelta

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_ARCHIVABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Tarea 2 (Conciliacion Banco): se puede cerrar mas adelante de lo previsto,
# nunca se archiva por estar vencida. Agregar acá cualquier otro cod que
# necesite la misma excepcion.
COD_EXCLUIDOS = {2}
NUEVO_STATUS = "NO EJECUTADO"


def primer_dia_mes_actual(ahora: datetime = None) -> datetime:
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    return ahora.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def es_candidata(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe archivarse: frecuencia archivable, cod no
    exceptuado, sigue abierta, y su due_date es anterior al corte (primer
    dia del mes en curso)."""
    if frecuencia not in FRECUENCIAS_ARCHIVABLES:
        return False
    if cod in COD_EXCLUIDOS:
        return False
    if task.get("status", {}).get("type") == "closed":
        return False
    due_ms = task.get("due_date")
    if not due_ms:
        return False
    due = datetime.fromtimestamp(int(due_ms) / 1000, tz=timezone.utc)
    return due < cutoff
