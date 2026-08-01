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

import argparse
import json
import os
import sys
from datetime import datetime, timezone, timedelta

import requests
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from exportar_tareas import build_excel_lookup, resolve_excel_def, parse_task_name
from generar_snapshot_panel import _epoch_ms_to_iso
from renovar_tareas import CLICKUP_SPACE_NAME

load_dotenv()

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


def procesar_lista(client: ClickUpClient, list_id: str, empresa: str, sucursal: str,
                    excel_lookup: dict, cutoff: datetime, dry_run: bool) -> list:
    """Recorre las subtareas de una List, archiva las candidatas (cambia su
    status a NO EJECUTADO), y devuelve los registros de histórico de lo
    archivado en esta lista (vacío si no hubo ninguna o es dry_run)."""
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
        if es_candidata(task_ref, frecuencia, cod, cutoff):
            candidatas.append((task_ref, cod, nombre, periodo, container_name))

    if not candidatas:
        return []

    if dry_run:
        for task_ref, cod, nombre, periodo, container_name in candidatas:
            print(f"  [DRY-RUN] Archivaria: {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}")
        return []

    client.update_list_statuses(list_id)

    registros = []
    ahora_iso = datetime.now(timezone.utc).isoformat()
    for task_ref, cod, nombre, periodo, container_name in candidatas:
        try:
            client.update_task_status(task_ref["id"], NUEVO_STATUS)
            registros.append({
                "empresa": empresa, "sucursal": sucursal, "sector_lista": container_name,
                "cod": cod, "nombre": nombre, "periodo": periodo,
                "due_date": _epoch_ms_to_iso(task_ref.get("due_date")),
                "archivado_en": ahora_iso,
            })
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
    return registros


def _guardar_historico(registros_nuevos: list) -> None:
    """Lee el histórico actual de Upstash, le agrega los registros nuevos y
    lo vuelve a guardar entero (read-append-write: Upstash no tiene un
    comando de append atómico para un valor JSON arbitrario)."""
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}

    r = requests.get(f"{upstash_url}/get/panel:historico_no_ejecutadas", headers=headers)
    r.raise_for_status()
    raw = r.json().get("result")
    historico = json.loads(raw) if raw else []
    historico.extend(registros_nuevos)

    r2 = requests.post(
        f"{upstash_url}/set/panel:historico_no_ejecutadas",
        headers=headers,
        data=json.dumps(historico).encode("utf-8"),
    )
    r2.raise_for_status()


def run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None:
    """Recorre todas las empresas/sucursales del Space Control Interno,
    archiva las tareas vencidas no ejecutadas de cada Lista (procesar_lista)
    y persiste el histórico acumulado en Upstash (salvo dry_run)."""
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))
    if empresas_filtro:
        desconocidas = set(empresas_filtro) - empresas
        if desconocidas:
            print(f"[WARN] Empresa(s) no encontrada(s) en el Excel: {', '.join(sorted(desconocidas))}")
        empresas = empresas & set(empresas_filtro)

    cutoff = primer_dia_mes_actual()
    print(f"\nArchivando tareas vencidas no ejecutadas (corte: {cutoff.date()})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    historico_nuevo = []
    sucursales_fallidas = []
    for folder in client.get_folders(space_id):
        if folder["name"] not in empresas:
            continue
        empresa = folder["name"]
        try:
            lists = client.get_lists(folder["id"])
        except Exception as e:
            print(f"  [ERROR] {empresa}: no se pudieron obtener las listas ({e}), se continúa con las demás empresas")
            sucursales_fallidas.append(f"{empresa} (todas las sucursales)")
            continue
        for lst in lists:
            sucursal = lst["name"]
            try:
                registros = procesar_lista(client, lst["id"], empresa, sucursal, excel_lookup, cutoff, dry_run)
                historico_nuevo.extend(registros)
                if registros:
                    print(f"  {empresa} / {sucursal}: {len(registros)} tarea(s) archivada(s)")
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal} falló, se continúa con las demás: {e}")
                sucursales_fallidas.append(f"{empresa} / {sucursal}")

    if not dry_run and historico_nuevo:
        try:
            _guardar_historico(historico_nuevo)
        except Exception as e:
            # Las tareas ya se archivaron en ClickUp en este punto -- si no se
            # persiste el historico ahora, se pierde para siempre (una tarea ya
            # cerrada nunca vuelve a ser candidata en una corrida futura). Se
            # imprime el JSON completo para poder recuperarlo a mano desde el
            # log de GitHub Actions.
            print(f"[ERROR] No se pudo guardar el histórico en Upstash: {e}")
            print("[RECUPERACION] Registros archivados en ClickUp pero NO persistidos en Upstash:")
            print(json.dumps(historico_nuevo, ensure_ascii=False))
            sucursales_fallidas.append("persistencia del histórico")

    print(f"\nListo. {len(historico_nuevo)} tarea(s) archivada(s) en total.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: {', '.join(sucursales_fallidas)}")
        sys.exit(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Archivar tareas vencidas no ejecutadas")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    args = parser.parse_args()
    run(args.excel, empresas_filtro=args.empresa, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
