# -*- coding: utf-8 -*-
"""
Purga de ClickUp las tareas ya resueltas (EJECUTADO o NO EJECUTADO) con mas
de 60 dias desde su periodo, guardando antes el detalle completo en Upstash
(panel:instancias_archivadas) para que el Panel de Control siga mostrando
los mismos datos sin depender de que la tarea siga en ClickUp. Corre
mensualmente el dia 5 via GitHub Actions (ver
.github/workflows/purgar_instancias_antiguas.yml).

Uso:
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

from datetime import datetime, timezone, timedelta

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_PURGABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Mismo motivo que la Tarea 2 en archivar_no_ejecutadas.py: pueden cerrarse
# legitimamente mucho despues de vencidas, nunca se purgan sin importar la
# antiguedad. Agregar aca cualquier otro cod que necesite la misma excepcion.
COD_EXCLUIDOS = {2, 10, 29, 159, 69}
ESTADOS_PURGABLES = {"ejecutado", "no ejecutado"}
UMBRAL_DIAS = 60


def cutoff_actual(ahora: datetime = None) -> datetime:
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    return ahora - timedelta(days=UMBRAL_DIAS)


def es_purgable(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe purgarse: frecuencia purgable, cod no
    exceptuado, status resuelto (ejecutado o no ejecutado), y su due_date es
    anterior al corte (60 dias atras)."""
    if frecuencia not in FRECUENCIAS_PURGABLES:
        return False
    if cod in COD_EXCLUIDOS:
        return False
    status = str(task.get("status", {}).get("status", "")).strip().lower()
    if status not in ESTADOS_PURGABLES:
        return False
    due_ms = task.get("due_date")
    if not due_ms:
        return False
    due = datetime.fromtimestamp(int(due_ms) / 1000, tz=timezone.utc)
    return due < cutoff


def clave_natural(empresa: str, sucursal: str, cod: int, periodo: str) -> tuple:
    return (empresa, sucursal, cod, periodo)
