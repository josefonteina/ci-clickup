# -*- coding: utf-8 -*-
"""
Purga de ClickUp las tareas NO EJECUTADO vencidas antes del mes pasado,
guardando antes el detalle completo en Upstash (panel:instancias_archivadas)
para que el Panel de Control siga mostrando los mismos datos sin depender de
que la tarea siga en ClickUp. EJECUTADO queda fuera a proposito: instance_to_dict
no captura adjuntos/imagenes, y las tareas EJECUTADO suelen tenerlos cargados
por el auditor. Corre mensualmente el dia 5 via GitHub Actions (ver
.github/workflows/purgar_instancias_antiguas.yml).

Uso:
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --dry-run
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx
  python purgar_instancias_antiguas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"
"""

import os
import requests
import sys
import time
import argparse
from datetime import datetime, timezone, timedelta
from dotenv import load_dotenv

from exportar_tareas import parse_task_name, resolve_excel_def, build_excel_lookup
from generar_snapshot_panel import instance_to_dict, CACHE_SCHEMA, INSTANCIAS_ARCHIVADAS_KEY
from excel_parser import parse_excel
from clickup_api import ClickUpClient
from renovar_tareas import (
    CLICKUP_SPACE_NAME, container_names_for_list,
    mapa_ubicaciones, resolver_ubicacion, folders_conocidos, verificar_sin_subfolders,
)
from upstash_json import comprimir, descomprimir

load_dotenv()

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_PURGABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Mismo motivo que en archivar_no_ejecutadas.py: pueden cerrarse legitimamente
# mucho despues de vencidas, nunca se purgan sin importar la antiguedad.
# Agregar aca cualquier otro cod que necesite la misma excepcion. Hoy es
# identico al COD_EXCLUIDOS de archivar_no_ejecutadas.py (ninguno de estos
# cods llega siquiera a marcarse NO EJECUTADO) y conviene moverlos juntos:
# sacar un cod de alla sin sacarlo de aca lo deja archivandose sin borrarse
# nunca, acumulandose como NO EJECUTADO para siempre.
COD_EXCLUIDOS = {2, 10, 26, 29, 69, 158, 159}
ESTADOS_PURGABLES = {"no ejecutado"}
UPSTASH_TIMEOUT = 30


def cutoff_actual(ahora: datetime = None) -> datetime:
    """Primer dia del mes ANTERIOR, medianoche hora Paraguay: la corrida del
    dia 5 borra el mes calendario entero que archivar_no_ejecutadas.py marco
    NO EJECUTADO un mes atras (el 05/09 borra todo julio, el 05/10 todo agosto,
    y asi). Antes eran 60 dias corridos, una ventana movil que partia el mes al
    medio -- la corrida real del 05/09/2026 corto el 07/07 y dejo 494 tareas de
    julio sin purgar. El corte va siempre un mes atras del de archivar
    (primer_dia_mes_actual), asi nada se borra sin haber pasado un mes entero
    como NO EJECUTADO.

    Las due_date que genera renovar_tareas.py son 23:59:59 UTC del ultimo dia
    del periodo, asi que las 3 horas entre este corte (medianoche Paraguay =
    03:00 UTC) y el cambio de mes en UTC caen en una franja donde no vence
    nada: el limite de mes queda exacto."""
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    primero_del_mes = ahora.replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    return (primero_del_mes - timedelta(days=1)).replace(day=1)


def es_purgable(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe purgarse: frecuencia purgable, cod no
    exceptuado, status NO EJECUTADO (EJECUTADO se excluye a proposito, ver
    docstring del modulo), y su due_date es anterior al corte (primer dia del
    mes anterior)."""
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


def clave_natural(empresa: str, sucursal: str, cod: int, periodo: str, sector: str) -> tuple:
    """Identidad de una instancia para la dedup de lo ya persistido en Upstash.
    El sector es parte de la clave porque en NEOMARKET la contenedora es el
    SECTOR: un mismo cod corre en varios sectores de la misma sucursal en el
    mismo periodo (caso real: LJ JACARANDA / cod 76 / Semana 30 2026 en 4
    sectores). Sin el, la tarea del sector B se daba por archivada porque ya se
    habia archivado la del sector A, y se borraba de ClickUp sin persistirse."""
    return (empresa, sucursal, cod, periodo, sector)


def procesar_lista(client, list_id: str, empresa: str, sucursal: str, excel_lookup: dict,
                    cutoff: datetime, claves_archivadas: set, dry_run: bool) -> list:
    """Recorre las subtareas de una List y devuelve las candidatas a purgar.
    Cada elemento es {"task_id": ..., "registro": dict|None} -- registro es
    None si la clave natural ya estaba archivada (solo falta reintentar el
    borrado en ClickUp, no hay que volver a pedir el detalle ni persistir de
    nuevo)."""
    all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    containers = container_names_for_list(client, list_id, all_list_tasks)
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
            candidatas.append({"task_id": task_ref["id"], "registro": None})
            continue

        clave = clave_natural(empresa, sucursal, cod, periodo, container_name)
        if clave in claves_archivadas:
            candidatas.append({"task_id": task_ref["id"], "registro": None})
            continue

        try:
            detail = client.get_task_detail(task_ref["id"])
            registro = instance_to_dict(detail, empresa, sucursal, container_name, excel_lookup)
            registro["archivado_en"] = datetime.now(timezone.utc).isoformat()
            registro["schema"] = CACHE_SCHEMA
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
            continue
        candidatas.append({"task_id": task_ref["id"], "registro": registro})

    return candidatas


def _leer_archivo() -> list:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    for attempt in range(3):
        try:
            r = requests.get(
                f"{upstash_url}/get/{INSTANCIAS_ARCHIVADAS_KEY}",
                headers=headers, timeout=UPSTASH_TIMEOUT,
            )
            break
        except requests.exceptions.Timeout:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)
    r.raise_for_status()
    raw = r.json().get("result")
    return descomprimir(raw) or []


def _escribir_archivo(archivo: list) -> None:
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}
    for attempt in range(3):
        try:
            r = requests.post(
                f"{upstash_url}/set/{INSTANCIAS_ARCHIVADAS_KEY}",
                headers=headers,
                data=comprimir(archivo).encode("utf-8"),
                timeout=UPSTASH_TIMEOUT,
            )
            break
        except requests.exceptions.Timeout:
            if attempt == 2:
                raise
            time.sleep(2 ** attempt)
    r.raise_for_status()


def run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False) -> None:
    """Recorre todas las empresas/sucursales del Space Control Interno,
    purga las instancias NO EJECUTADO vencidas antes del mes pasado (persistiendo su
    detalle completo en Upstash antes de borrarlas de ClickUp) y termina con
    sys.exit(1) si alguna sucursal falló, tras procesar todo lo que pudo."""
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    client = ClickUpClient(api_key)

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    mapa = mapa_ubicaciones(all_tasks)
    if empresas_filtro:
        empresas = set(t["empresa"] for t in all_tasks if t.get("empresa"))
        desconocidas = set(empresas_filtro) - empresas
        if desconocidas:
            print(f"[WARN] Empresa(s) no encontrada(s) en el Excel: {', '.join(sorted(desconocidas))}")
        # Acotar el mapa a las empresas pedidas hace el filtro por si solo: bajo un
        # folder agrupado, la lista de una empresa no pedida deja de resolver y se
        # saltea, en vez de procesarse por estar en el mismo folder.
        mapa = {k: v for k, v in mapa.items() if k[0] in empresas_filtro}

    cutoff = cutoff_actual()
    print(f"\nPurgando instancias antiguas (corte: {cutoff.date()})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    archivo = [] if dry_run else _leer_archivo()
    claves_archivadas = {clave_natural(r["empresa"], r["sucursal"], r["cod"], r["periodo"],
                                       r.get("sector_lista", "")) for r in archivo}

    total_purgadas = 0
    sucursales_fallidas = []
    folders = client.get_folders(space_id)
    verificar_sin_subfolders(folders, mapa)
    for folder in folders:
        if folder["name"] not in folders_conocidos(mapa):
            continue
        try:
            lists = client.get_lists(folder["id"])
        except Exception as e:
            print(f"  [ERROR] {folder['name']}: no se pudieron obtener las listas ({e}), se continúa con las demás empresas")
            sucursales_fallidas.append(f"{folder['name']} (todas las sucursales)")
            continue
        for lst in lists:
            ubicacion = resolver_ubicacion(mapa, folder["name"], lst["name"])
            if ubicacion is None:
                continue
            empresa, sucursal = ubicacion
            try:
                candidatas = procesar_lista(client, lst["id"], empresa, sucursal, excel_lookup,
                                             cutoff, claves_archivadas, dry_run)
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal} falló, se continúa con las demás: {e}")
                sucursales_fallidas.append(f"{empresa} / {sucursal}")
                continue

            if not candidatas:
                continue
            if dry_run:
                total_purgadas += len(candidatas)
                continue

            nuevos = [c for c in candidatas if c["registro"] is not None]
            if nuevos:
                archivo_actualizado = archivo + [c["registro"] for c in nuevos]
                try:
                    _escribir_archivo(archivo_actualizado)
                except Exception as e:
                    print(f"  [ERROR] {empresa} / {sucursal}: no se pudo persistir el archivo, no se borra nada de esta sucursal: {e}")
                    sucursales_fallidas.append(f"{empresa} / {sucursal}")
                    continue
                archivo = archivo_actualizado
                for c in nuevos:
                    r = c["registro"]
                    claves_archivadas.add(clave_natural(r["empresa"], r["sucursal"], r["cod"],
                                                        r["periodo"], r.get("sector_lista", "")))

            for c in candidatas:
                try:
                    client.delete_task(c["task_id"])
                    total_purgadas += 1
                except Exception as e:
                    print(f"    [ERROR] No se pudo borrar la tarea {c['task_id']} de {empresa} / {sucursal}: {e}")

    if dry_run:
        print(f"\nListo. {total_purgadas} tarea(s) se purgarían en total (dry-run, no se aplicó nada).")
    else:
        print(f"\nListo. {total_purgadas} tarea(s) purgada(s) en total.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: {', '.join(sucursales_fallidas)}")
        sys.exit(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Purgar instancias antiguas NO EJECUTADO")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    args = parser.parse_args()
    run(args.excel, empresas_filtro=args.empresa, dry_run=args.dry_run)


if __name__ == "__main__":
    main()
