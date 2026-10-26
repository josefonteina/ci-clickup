# -*- coding: utf-8 -*-
"""
Archiva tareas Diario/Semanal/Quincenal/Mensual vencidas que nunca se
cerraron, cambiandolas al status NO EJECUTADO (cerrado). Corre mensualmente
el dia 5 via GitHub Actions (ver .github/workflows/archivar_no_ejecutadas.yml).

Uso:
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --dry-run
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --empresa "NEOMARKET SA"

Tras agregar un cod a COD_EXCLUIDOS, devolver a PENDIENTE lo que ya se habia
archivado de ese cod (y darlo de baja del historico del panel):
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --revertir --dry-run
  python archivar_no_ejecutadas.py --excel ci_clickup.xlsx --revertir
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
from renovar_tareas import (
    CLICKUP_SPACE_NAME, container_names_for_list,
    mapa_ubicaciones, resolver_ubicacion, folders_conocidos, verificar_sin_subfolders,
)
from upstash_json import comprimir, descomprimir

load_dotenv()

PARAGUAY_TZ = timezone(timedelta(hours=-3))

FRECUENCIAS_ARCHIVABLES = {"Diario", "Semanal", "Quincenal", "Mensual"}
# Cods que se pueden cerrar mas adelante de lo previsto (la 2 es Conciliacion
# Banco): nunca se archivan por estar vencidas, se quedan en PENDIENTE hasta
# que el auditor las cierre. Agregar aca cualquier otro cod que necesite la
# misma excepcion -- y despues correr `--revertir` para devolver a PENDIENTE
# las que ya hubieran quedado en NO EJECUTADO antes de la excepcion.
# Hoy es identico al COD_EXCLUIDOS de purgar_instancias_antiguas.py y conviene
# moverlos juntos: un cod que no se archiva nunca llega a ser purgable, pero
# sacarlo de aca sin sacarlo de alla lo deja archivandose sin borrarse nunca
# (se acumula para siempre). Hay un test que exige que este set siga siendo
# subset del de alla.
COD_EXCLUIDOS = {2, 10, 26, 29, 69, 158, 159}
NUEVO_STATUS = "NO EJECUTADO"
ESTADO_REVERTIDO = "PENDIENTE"


def primer_dia_mes_actual(ahora: datetime = None) -> datetime:
    ahora = ahora or datetime.now(PARAGUAY_TZ)
    return ahora.replace(day=1, hour=0, minute=0, second=0, microsecond=0)


def es_candidata(task: dict, frecuencia: str, cod: int, cutoff: datetime) -> bool:
    """True si la tarea debe archivarse: frecuencia archivable, cod no
    exceptuado, sigue abierta, y su due_date es anterior al corte (primer
    dia del mes en curso).

    "done" se excluye junto con "closed" porque NO EJECUTADO es type "done":
    sin eso, una tarea ya archivada volvia a salir candidata y duplicaba su
    registro en panel:historico_no_ejecutadas en cada corrida. En la operacion
    normal queda enmascarado -- purgar_instancias_antiguas.py la borra un mes
    despues, antes de que llegue un segundo archivado -- y solo muerde con una
    poblacion que sobrevive a la purga (medido el 2026-09-08 sobre las 3
    instancias de CAMARAS/BOX MARIANO restauradas de un archivado manual en la
    UI, ya presentes en el historico desde el 05/08). Mismo criterio que
    open_subtareas en reasignar_auditor.py."""
    if frecuencia not in FRECUENCIAS_ARCHIVABLES:
        return False
    if cod in COD_EXCLUIDOS:
        return False
    if task.get("status", {}).get("type") in ("closed", "done"):
        return False
    due_ms = task.get("due_date")
    if not due_ms:
        return False
    due = datetime.fromtimestamp(int(due_ms) / 1000, tz=timezone.utc)
    return due < cutoff


def es_revertible(task: dict, cod: int) -> bool:
    """True si la tarea quedo en NO EJECUTADO pero su cod ya esta en
    COD_EXCLUIDOS: hay que devolverla a PENDIENTE. No mira frecuencia ni
    fecha a proposito -- una vez que un cod entra en la excepcion, ninguna de
    sus instancias debe quedar archivada, sin importar cuando vencio."""
    if cod not in COD_EXCLUIDOS:
        return False
    status = str(task.get("status", {}).get("status", "")).strip().lower()
    return status == NUEVO_STATUS.lower()


def revertir_lista(client: ClickUpClient, list_id: str, empresa: str, sucursal: str,
                    dry_run: bool) -> list:
    """Devuelve a PENDIENTE las subtareas NO EJECUTADO cuyo cod esta en
    COD_EXCLUIDOS, y retorna los registros de histórico a dar de baja (mismos
    campos de identidad que escribe procesar_lista)."""
    all_list_tasks = client.get_all_tasks(list_id, include_subtasks=True)
    containers = container_names_for_list(client, list_id, all_list_tasks)
    subtasks = [t for t in all_list_tasks if t.get("parent") is not None]

    candidatas = []
    for task_ref in subtasks:
        try:
            cod_str, nombre, periodo = parse_task_name(task_ref["name"])
        except ValueError:
            continue
        cod = int(cod_str)
        if es_revertible(task_ref, cod):
            candidatas.append((task_ref, cod, nombre, periodo,
                               containers.get(task_ref.get("parent"), "")))

    if not candidatas:
        return []

    if dry_run:
        for _, cod, nombre, periodo, _ in candidatas:
            print(f"  [DRY-RUN] Revertiria a {ESTADO_REVERTIDO}: {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}")
        return []

    revertidos = []
    for task_ref, cod, nombre, periodo, container_name in candidatas:
        try:
            client.update_task_status(task_ref["id"], ESTADO_REVERTIDO)
            revertidos.append({
                "empresa": empresa, "sucursal": sucursal, "sector_lista": container_name,
                "cod": cod, "periodo": periodo,
            })
        except Exception as e:
            print(f"    [ERROR] {empresa} / {sucursal} / Tarea {cod}: {nombre} - {periodo}: {e}")
    return revertidos


def procesar_lista(client: ClickUpClient, list_id: str, empresa: str, sucursal: str,
                    excel_lookup: dict, cutoff: datetime, dry_run: bool) -> list:
    """Recorre las subtareas de una List, archiva las candidatas (cambia su
    status a NO EJECUTADO), y devuelve los registros de histórico de lo
    archivado en esta lista (vacío si no hubo ninguna o es dry_run)."""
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
    historico = descomprimir(raw) or []
    historico.extend(registros_nuevos)

    r2 = requests.post(
        f"{upstash_url}/set/panel:historico_no_ejecutadas",
        headers=headers,
        data=comprimir(historico).encode("utf-8"),
    )
    r2.raise_for_status()


def _purgar_historico(revertidos: list) -> None:
    """Saca del histórico de Upstash los registros de las tareas que volvieron
    a PENDIENTE: si no, la pestaña Histórico del panel seguiría diciendo que
    se archivaron. Identidad por (empresa, sucursal, sector_lista, cod,
    periodo) — la misma clave natural que usan purgar_instancias_antiguas.py
    y merge_instancias."""
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    headers = {"Authorization": f"Bearer {upstash_token}"}

    r = requests.get(f"{upstash_url}/get/panel:historico_no_ejecutadas", headers=headers)
    r.raise_for_status()
    raw = r.json().get("result")
    historico = descomprimir(raw) or []

    def clave(h):
        return (h.get("empresa"), h.get("sucursal"), h.get("sector_lista"),
                h.get("cod"), h.get("periodo"))

    a_borrar = {clave(x) for x in revertidos}
    quedan = [h for h in historico if clave(h) not in a_borrar]
    print(f"  Histórico: {len(historico) - len(quedan)} registro(s) dado(s) de baja.")

    r2 = requests.post(
        f"{upstash_url}/set/panel:historico_no_ejecutadas",
        headers=headers,
        data=comprimir(quedan).encode("utf-8"),
    )
    r2.raise_for_status()


def run(excel_path: str, empresas_filtro: list = None, dry_run: bool = False,
        revertir: bool = False) -> None:
    """Recorre todas las empresas/sucursales del Space Control Interno,
    archiva las tareas vencidas no ejecutadas de cada Lista (procesar_lista)
    y persiste el histórico acumulado en Upstash (salvo dry_run).

    Con revertir=True hace lo inverso y acotado a COD_EXCLUIDOS: devuelve a
    PENDIENTE las instancias NO EJECUTADO de esos cods (revertir_lista) y las
    da de baja del histórico. Es la contraparte manual de agregar un cod a la
    excepción: sin esto, lo ya archivado antes del cambio se queda archivado."""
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

    cutoff = primer_dia_mes_actual()
    if revertir:
        print(f"\nRevirtiendo a {ESTADO_REVERTIDO} las tareas {NUEVO_STATUS} de los cods exceptuados {sorted(COD_EXCLUIDOS)}...")
    else:
        print(f"\nArchivando tareas vencidas no ejecutadas (corte: {cutoff.date()})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    historico_nuevo = []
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
                if revertir:
                    registros = revertir_lista(client, lst["id"], empresa, sucursal, dry_run)
                else:
                    registros = procesar_lista(client, lst["id"], empresa, sucursal, excel_lookup, cutoff, dry_run)
                historico_nuevo.extend(registros)
                if registros:
                    verbo = "revertida(s)" if revertir else "archivada(s)"
                    print(f"  {empresa} / {sucursal}: {len(registros)} tarea(s) {verbo}")
            except Exception as e:
                print(f"  [ERROR] {empresa} / {sucursal} falló, se continúa con las demás: {e}")
                sucursales_fallidas.append(f"{empresa} / {sucursal}")

    if not dry_run and historico_nuevo and revertir:
        try:
            _purgar_historico(historico_nuevo)
        except Exception as e:
            # Las tareas ya volvieron a PENDIENTE en ClickUp: lo unico que
            # queda desalineado es la pestaña Histórico del panel, que sigue
            # mostrandolas como archivadas. Se imprime el JSON para poder
            # limpiarlo a mano desde el log.
            print(f"[ERROR] No se pudo dar de baja el histórico en Upstash: {e}")
            print("[RECUPERACION] Registros revertidos en ClickUp pero NO dados de baja en Upstash:")
            print(json.dumps(historico_nuevo, ensure_ascii=False))
            sucursales_fallidas.append("baja del histórico")
    elif not dry_run and historico_nuevo:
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

    accion = f"revertida(s) a {ESTADO_REVERTIDO}" if revertir else "archivada(s)"
    print(f"\nListo. {len(historico_nuevo)} tarea(s) {accion} en total.")
    if sucursales_fallidas:
        print(f"[WARN] {len(sucursales_fallidas)} sucursal(es) fallaron: {', '.join(sucursales_fallidas)}")
        sys.exit(1)


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    parser = argparse.ArgumentParser(description="Archivar tareas vencidas no ejecutadas")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--empresa", nargs="+", default=None)
    parser.add_argument("--dry-run", action="store_true", dest="dry_run")
    parser.add_argument("--revertir", action="store_true",
                        help="Devuelve a PENDIENTE las tareas NO EJECUTADO cuyo cod este en COD_EXCLUIDOS (correr tras agregar un cod a la excepcion)")
    args = parser.parse_args()
    run(args.excel, empresas_filtro=args.empresa, dry_run=args.dry_run, revertir=args.revertir)


if __name__ == "__main__":
    main()
