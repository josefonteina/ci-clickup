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

import os
import json
import requests
from datetime import datetime, timezone, timedelta

from exportar_tareas import parse_task_name, resolve_excel_def, build_excel_lookup
from generar_snapshot_panel import instance_to_dict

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


def procesar_lista(client, list_id: str, empresa: str, sucursal: str, excel_lookup: dict,
                    cutoff: datetime, claves_archivadas: set, dry_run: bool) -> list:
    """Recorre las subtareas de una List y devuelve las candidatas a purgar.
    Cada elemento es {"task_id": ..., "registro": dict|None} -- registro es
    None si la clave natural ya estaba archivada (solo falta reintentar el
    borrado en ClickUp, no hay que volver a pedir el detalle ni persistir de
    nuevo)."""
    all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    containers = {t["id"]: t["name"] for t in all_list_tasks if t.get("parent") is None}
    subtasks = [t for t in all_list_tasks if t.get("parent") is not None]

    candidatas = []
    for task_ref in subtasks:
        try:
            cod_str, nombre, periodo = parse_task_name(task_ref["name"])
        except ValueError:
            print(f"  [WARN] Nombre de tarea '{task_ref['name']}' no sigue el formato 'Tarea {{cod}}: {{nombre}} - {{periodo}}' para la sucursal '{sucursal}' — se omite (probablemente una tarea ajena al sistema de auditoría).")
            continue
        cod = int(cod_str)
        container_name = containers.get(task_ref.get("parent"), "")
        excel_def = resolve_excel_def(excel_lookup, empresa, cod, sucursal, container_name)
        frecuencia = excel_def.get("frecuencia", "")
        if not es_purgable(task_ref, frecuencia, cod, cutoff):
            continue

        if dry_run:
            print(f"  [DRY-RUN] Purgaria: {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}")
            continue

        clave = clave_natural(empresa, sucursal, cod, periodo)
        if clave in claves_archivadas:
            candidatas.append({"task_id": task_ref["id"], "registro": None})
            continue

        try:
            detail = client.get_task_detail(task_ref["id"])
            registro = instance_to_dict(detail, empresa, sucursal, container_name, excel_lookup)
            registro["archivado_en"] = datetime.now(timezone.utc).isoformat()
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
            continue
        candidatas.append({"task_id": task_ref["id"], "registro": registro})

    return candidatas


def _leer_archivo() -> list:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    r = requests.get(f"{upstash_url}/get/panel:instancias_archivadas", headers=headers)
    r.raise_for_status()
    raw = r.json().get("result")
    return json.loads(raw) if raw else []


def _escribir_archivo(archivo: list) -> None:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    r = requests.post(
        f"{upstash_url}/set/panel:instancias_archivadas",
        headers=headers,
        data=json.dumps(archivo).encode("utf-8"),
    )
    r.raise_for_status()
