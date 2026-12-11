# -*- coding: utf-8 -*-
"""
Genera el snapshot de datos para el Panel de Control y lo publica en Upstash
Redis. Corre periódicamente vía GitHub Actions (ver .github/workflows/panel_snapshot.yml).

Uso:
  python generar_snapshot_panel.py --excel ci_clickup.xlsx
  python generar_snapshot_panel.py --excel ci_clickup.xlsx --anio 2026
"""

import argparse
import json
import os
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

import requests
from dotenv import load_dotenv

from clickup_api import ClickUpClient
from excel_parser import parse_excel
from exportar_tareas import (
    parse_checklist_item, parse_task_name, _dropdown_option_name, _custom_field_value,
    build_excel_lookup, resolve_excel_def, responsables_str, PARAGUAY_TZ,
)
from unidades_evidencia import medianas_de_evidencia, tabla_para_snapshot, tiene_evidencia_atipica
from upstash_json import comprimir, descomprimir
from renovar_tareas import (
    CLICKUP_SPACE_NAME, container_names_for_list,
    mapa_ubicaciones, resolver_ubicacion, folders_conocidos, verificar_sin_subfolders,
)


FAILURE_THRESHOLD = 0.5

# Version del formato de instance_to_dict guardado en el cache de Upstash
# (panel:instances_cache). Bumpear cada vez que instance_to_dict cambie de
# forma (agregar/quitar/renombrar un campo) -- si no se bumpea, una tarea
# cerrada sin cambios en ClickUp seguiria sirviendo indefinidamente el dict
# viejo desde el cache, sin el campo nuevo, hasta que alguien edite esa tarea
# puntual en ClickUp.
# purgar_instancias_antiguas.py tambien estampa este mismo CACHE_SCHEMA en
# cada registro que persiste en panel:instancias_archivadas -- a diferencia
# del cache, un registro archivado nunca se puede refetchear ni re-derivar
# (la tarea de ClickUp que lo origino ya fue borrada), asi que un desajuste
# de schema ahi no se resuelve solo en la proxima corrida: requeriria una
# migracion manual del dato ya persistido.
CACHE_SCHEMA = 1

# Clave Upstash donde purgar_instancias_antiguas.py persiste el detalle
# completo de las instancias NO EJECUTADO ya borradas de ClickUp. Compartida
# entre ambos scripts via import (no un literal repetido) para que un typo
# en uno de los dos no divida en silencio quien escribe de quien lee.
INSTANCIAS_ARCHIVADAS_KEY = "panel:instancias_archivadas"
REVISION_CALIDAD_KEY = "panel:ultima_revision_calidad"
# generated_at del snapshot publicado, como JSON string. Lo lee panel/api/snapshot.py
# (SNAPSHOT_VERSION_KEY alla tambien): si se renombra, cambiar los dos juntos.
SNAPSHOT_VERSION_KEY = "panel:snapshot_generated_at"
# Claves que se guardan comprimidas (ver upstash_json.py): las grandes. Las chicas, como
# SNAPSHOT_VERSION_KEY, siguen en JSON plano porque el endpoint del panel las lee tal cual.
CLAVES_COMPRIMIDAS = {"panel:snapshot", "panel:instances_cache"}
# Mismo literal que CRITERIO_SIN_ANOMALIAS de panel/js/metrics.js, y comparado igual (exacto):
# el barrido tiene que excluir como mucho lo que excluye el panel, nunca mas, o dejaria de ser
# un superconjunto de inconsistenciasDeCarga.
CRITERIO_SIN_ANOMALIAS = "Sin anomalías"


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


def _año_de_instancia(registro: dict) -> int | None:
    """Extrae el año de start_date (ISO string) de un registro ya archivado
    -- a diferencia de _is_current_year, que lee start_date epoch-ms de la
    respuesta cruda de ClickUp, un registro archivado ya no tiene ese objeto
    crudo disponible."""
    start = registro.get("start_date")
    if not start:
        return None
    return datetime.fromisoformat(start).year


def cargar_instancias_archivadas(año: int, upstash_url: str, upstash_token: str) -> list:
    raw = _upstash_get(INSTANCIAS_ARCHIVADAS_KEY, upstash_url, upstash_token)
    archivadas = descomprimir(raw) or []
    return [a for a in archivadas if _año_de_instancia(a) == año]


def necesita_revision_de_calidad(inst: dict, medianas: dict = None) -> bool:
    """True si la instancia es de las que alguien va a corregir a mano en ClickUp
    despues de cerrada: las que el panel marca en la pestaña Calidad.

    Existe porque ClickUp no bombea date_updated al editar solo un item de
    checklist de una tarea ya cerrada, y el cache incremental invalida
    exclusivamente por ese campo -- una correccion hecha en ClickUp queda
    invisible para el panel PARA SIEMPRE, no hasta el proximo cron (medido el
    05/09/2026: 1957 de 2585 instancias cerradas tienen date_updated ==
    date_closed). Antes solo se podia arreglar sabiendo que tarea pasar a
    --forzar; esto detecta la poblacion sola.

    Es a proposito un SUPERCONJUNTO de los 4 detectores de calidad que aplican a
    tareas cerradas en inconsistenciasDeCarga (panel/js/metrics.js), no una copia
    exacta: esta funcion no reporta nada, solo elige a quien refetchear. Si se
    queda de mas, cuesta un get_task_detail de sobra; si se quedara corta, vuelve
    el agujero. Por eso un resultado desconocido cae en la rama CON ANOMALIAS
    (la mas exigente) en vez de descartarse.

    Queda afuera sin_responsable, el quinto detector: no se corrige tocando el
    checklist sino con reasignar_auditor.py, que hace un PUT sobre la tarea y por
    lo tanto SI mueve date_updated -- el cache lo detecta solo.

    evidencia_atipica (un valor imposible para su unidad, ver unidades_evidencia.py) se evalua
    ANTES del filtro de cerradas: el panel lo lista en Calidad sea cual sea el estado. `medianas`
    son las del año entero (medianas_de_evidencia sobre el cache); sin ellas rige solo el tope."""
    if tiene_evidencia_atipica(inst, medianas):
        return True
    if inst.get("status_type") != "closed":
        return False
    declarado = str(inst.get("resultado") or "").strip().upper()
    if not declarado:
        return True
    # "Sin anomalias" tildado es como se cierra bien una tarea SIN ANOMALIAS en ClickUp, no un
    # criterio: metrics.js lo excluye igual. Contarlo metia ~760 tareas sanas en el barrido
    # (medido 2026-12-05) y obligaba a acotarlo a 45 dias.
    tildados = [c for c in (inst.get("criterios") or [])
                if c.get("resuelto") and c.get("criterio") != CRITERIO_SIN_ANOMALIAS]
    if declarado.startswith("SIN"):
        return bool(tildados)
    return not tildados or any(not c.get("evidencia") for c in tildados)


def ids_a_revisar_por_calidad(cache: dict) -> set:
    """task_id del cache que hay que refetchear si o si en esta corrida: todas las
    candidatas de calidad, sin importar cuando vencieron. El cache es la fuente y no el
    snapshot porque el snapshot no guarda el task_id de ClickUp.

    Sin ventana de tiempo, a proposito. Hasta el 2026-12-05 solo miraba lo vencido en
    los ultimos 45 dias ("nadie corrige a mano una tarea de hace tres meses"), y el caso
    real lo desmintio: la Tarea 158 de CASAGRANDE SA de Septiembre 2026 se destildo en
    ClickUp fuera de esa ventana y el panel la siguio mostrando en Calidad, porque
    ClickUp no mueve date_updated al corregir el checklist de una cerrada. La ventana
    solo existia por costo, y el costo lo inflaba "Sin anomalias" contado como tildado:
    sin ese ruido, el año entero son 459 candidatas contra las 895 que daba la ventana
    de 45 dias (medido sobre las 9817 entradas del cache, 2026-12-05). El cache es solo
    del año en curso, asi que el barrido no crece mas alla de un año."""
    instancias = {task_id: (entry or {}).get("instance") or {} for task_id, entry in (cache or {}).items()}
    medianas = medianas_de_evidencia(instancias.values())
    return {task_id for task_id, inst in instancias.items()
            if necesita_revision_de_calidad(inst, medianas)}


def merge_instancias(vivas: list, archivadas: list) -> list:
    """Combina instancias vivas (siguen en ClickUp) con archivadas (ya
    borradas de ClickUp, solo en Upstash), deduplicando por clave natural
    (empresa, sucursal, cod, periodo, sector_lista). La viva gana en caso de
    conflicto -- no deberia pasar en la practica (una vez borrada de ClickUp una
    tarea no puede reaparecer en fetch_instances), pero es una guarda barata
    contra cualquier inconsistencia de timing entre corridas.

    El sector_lista NO es opcional en la clave: en NEOMARKET la contenedora es
    el SECTOR, asi que un mismo cod corre en varios sectores de la misma
    sucursal en el mismo periodo. Sin el, una instancia viva de un sector hacia
    desaparecer del panel a todas las archivadas de los otros sectores --
    medido el 05/09/2026 en la primera purga masiva: 16 instancias de julio se
    perdieron de la vista aunque estaban intactas en Upstash."""
    def clave(i):
        return (i["empresa"], i["sucursal"], i["cod"], i["periodo"], i.get("sector_lista"))
    vistas = {clave(i) for i in vivas}
    return vivas + [a for a in archivadas if clave(a) not in vistas]


def _evidencia_a_numero(evidencia: str | None):
    """Convierte el string ya normalizado por parse_checklist_item (coma como
    separador decimal, ej. "27,52") a int si es un entero, o float si tiene
    parte decimal — preserva el decimal en vez de aplastarlo a un entero.

    Si el valor no queda numerico ni asi, devuelve None en vez de propagar el
    ValueError: un auditor puede cargar cualquier cosa en ese campo (caso real
    2026-09-08, Tarea 128 de BOX LUQUE: "Evidencia:-745.604 - Ajuste:133426",
    dos numeros en el mismo campo, que se normaliza a "745,604-133426"). Antes
    la excepcion subia hasta instance_to_dict y _fetch_one descartaba la
    instancia entera tras 3 reintentos, haciendola desaparecer del panel en
    TODAS las corridas futuras -- el fallo es determinista, ninguna corrida la
    iba a recuperar sola. Un valor ilegible no debe costar la instancia: queda
    como None, igual que un item sin sufijo de evidencia, y si el criterio esta
    tildado y la tarea declara CON ANOMALIAS la pestaña Calidad lo marca como
    anomalia_sin_evidencia para que el auditor lo corrija."""
    if not evidencia:
        return None
    try:
        valor = float(evidencia.replace(",", "."))
    except ValueError:
        return None
    return int(valor) if valor.is_integer() else valor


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
            "evidencia": _evidencia_a_numero(evidencia),
        })
    return result


def instance_to_dict(task: dict, empresa: str, sucursal: str, container_name: str,
                      excel_lookup: dict) -> dict:
    """Convierte una instancia de tarea (período) a un diccionario de fila
    para el snapshot del panel. Reusa parse_task_name, _dropdown_option_name
    y _custom_field_value de exportar_tareas.

    IMPORTANTE: el resultado de esta función es lo que se cachea en Upstash
    (panel:instances_cache). Si se agrega/quita/renombra un campo acá, bumpear
    CACHE_SCHEMA arriba -- si no, las tareas cerradas sin cambios en ClickUp
    van a seguir sirviendo el shape viejo desde el cache indefinidamente."""
    cod, nombre, periodo = parse_task_name(task["name"])
    excel_def = resolve_excel_def(excel_lookup, empresa, int(cod), sucursal, container_name)
    resultado_field = next((f for f in task.get("custom_fields", []) if f["name"] == "5 RESULTADO"), None)
    return {
        "empresa": empresa,
        "sucursal": sucursal,
        "sector_lista": container_name,
        "cod": int(cod),
        "nombre": nombre,
        "tipo": excel_def.get("tipo", ""),
        "area": excel_def.get("area", ""),
        "frecuencia": excel_def.get("frecuencia", ""),
        "periodo": periodo,
        "start_date": _epoch_ms_to_iso(task.get("start_date")),
        "due_date": _epoch_ms_to_iso(task.get("due_date")),
        "status_type": task.get("status", {}).get("type", ""),
        "status": task.get("status", {}).get("status", ""),
        "date_closed": _epoch_ms_to_iso(task.get("date_closed")),
        "date_updated": _epoch_ms_to_iso(task.get("date_updated")),
        "resultado": _dropdown_option_name(resultado_field) if resultado_field else "",
        "comentario": _custom_field_value(task, "6 COMENTARIOS"),
        "responsable": responsables_str(task),
        "criterios": checklist_criterios(task),
    }


def fetch_instances(client, excel_lookup: dict, año: int, mapa: dict, space_id: str,
                     max_workers: int = 8, cache: dict = None, forzar_ids: set = None,
                     team_id: str = None) -> list:
    """Recorre la jerarquía de ClickUp (carpeta → lista → tarea → subtarea),
    filtra por año, reintenta en caso de fallos transitorios, y retorna una
    lista de diccionarios con los datos de cada instancia de tarea (período).

    Args:
        client: ClickUpClient con métodos get_folders, get_lists, get_all_tasks, get_task_detail
        excel_lookup: dict para resolver campos de tarea por (empresa, cod, sucursal, sector)
        año: año para filtrar subtareas (solo se incluyen las con start_date en ese año)
        mapa: {(empresa, sucursal): (folder, lista)} de renovar_tareas.mapa_ubicaciones,
              usado para filtrar carpetas y para traducir (folder, lista) de ClickUp
              de vuelta a la (empresa, sucursal) del Excel
        space_id: ID del Space de ClickUp
        max_workers: número de workers para ThreadPoolExecutor
        cache: dict opcional {task_id: {"date_updated": str, "instance": dict}}. Si se
            pasa uno, se reusa para evitar volver a pedir el detalle de instancias que no
            cambiaron desde la última corrida, y se muta in-place (se agregan las nuevas,
            se podan las que ya no existen en ClickUp) para que el caller lo persista.
            Si es None (default), el comportamiento es idéntico al de antes de este cache:
            cada tarea se refetchea siempre, sin persistencia entre llamadas.
        forzar_ids: set opcional de task_id a refetchear siempre, aunque su date_updated
            coincida con el cache. Existe porque ClickUp no bombea date_updated cuando se
            edita solo un ítem de checklist de una tarea ya cerrada (confirmado 2026-08-11,
            Tarea 53 APOLO IMPORT SA/VE) -- una corrección de evidencia/checklist hecha
            directamente en ClickUp después del cierre puede quedar invisible para el cache
            incremental para siempre, ya que su condición de invalidación es exclusivamente
            date_updated. --forzar (ver main()) es la vía soportada para esos casos puntuales.

    Returns:
        list[dict]: una entrada por subtarea (período) que cumple los filtros

    Raises:
        RuntimeError: si >50% de las tareas que necesitaron refetch fallan tras reintentos
    """
    if cache is None:
        cache = {}
    if forzar_ids is None:
        forzar_ids = set()

    pending = []   # (task_id, empresa, sucursal, container_name, date_updated) - cache misses
    reused = []    # instancias reusadas directo del cache
    seen_ids = set()

    folders = client.get_folders(space_id)
    verificar_sin_subfolders(folders, mapa)

    # Las archivadas desde la UI de ClickUp no vienen en get_all_tasks, y sin esto
    # desaparecen del panel en silencio: 2026-12-10, BOX MOG, 170 subtareas archivadas
    # a mano dejaron octubre con 23 esperadas y 100%. Se piden siempre, pero con UN
    # request para todo el Space, no uno por List: la corrida ya va al tope de
    # 100 req/min de ClickUp, y 54 requests más eran ~30s de espera de cuota en cada
    # corrida de Actions (pedirlas en paralelo no ayuda contra un límite de tasa).
    # Como trae también las contenedoras archivadas, container_names_for_list ya no
    # necesita hacer su propio pedido.
    archivadas_por_lista = {}
    if team_id is not None:
        for t in client.get_archived_tasks_in_space(team_id, space_id):
            archivadas_por_lista.setdefault((t.get("list") or {}).get("id"), []).append(t)

    for folder in folders:
        if folder["name"] not in folders_conocidos(mapa):
            print(f"  [WARN] Folder '{folder['name']}' no reconocido en el Excel — se omite.")
            continue
        for lst in client.get_lists(folder["id"]):
            ubicacion = resolver_ubicacion(mapa, folder["name"], lst["name"])
            if ubicacion is None:
                print(f"  [WARN] Lista '{lst['name']}' del folder '{folder['name']}' no "
                      f"corresponde a ninguna empresa del Excel — se omite.")
                continue
            empresa, sucursal = ubicacion
            all_list_tasks = client.get_all_tasks(lst["id"], include_subtasks=True)
            ids_vivas = {t["id"] for t in all_list_tasks}
            archivadas = [t for t in archivadas_por_lista.get(lst["id"], []) if t["id"] not in ids_vivas]
            n_sub_archivadas = sum(1 for t in archivadas if t.get("parent") is not None)
            if n_sub_archivadas:
                print(f"  [AVISO] {folder['name']} / {lst['name']}: {n_sub_archivadas} subtarea(s) "
                      f"archivada(s) desde la UI de ClickUp — se incluyen en el panel igual.")
            all_list_tasks = all_list_tasks + archivadas
            containers = container_names_for_list(client, lst["id"], all_list_tasks)
            subtasks = [
                t for t in all_list_tasks
                if t.get("parent") is not None and _is_current_year(t, año)
            ]
            for task_ref in subtasks:
                try:
                    cod_str, _, _ = parse_task_name(task_ref["name"])
                except ValueError:
                    print(f"  [WARN] Nombre de tarea '{task_ref['name']}' no sigue el formato 'Tarea {{cod}}: {{nombre}} - {{periodo}}' para la sucursal '{sucursal}' — se omite (probablemente una tarea ajena al sistema de auditoría).")
                    continue
                container_name = containers.get(task_ref.get("parent"), "")
                if not resolve_excel_def(excel_lookup, empresa, int(cod_str), sucursal, container_name):
                    print(f"  [WARN] Código {cod_str} no reconocido en el Excel ('{task_ref['name']}') para la sucursal '{sucursal}' — se omite.")
                    continue
                task_id = task_ref["id"]
                seen_ids.add(task_id)
                date_updated = task_ref.get("date_updated")
                cached = cache.get(task_id)
                if task_id not in forzar_ids and cached is not None and cached.get("date_updated") == date_updated:
                    reused.append(cached["instance"])
                else:
                    pending.append((task_id, empresa, sucursal, container_name, date_updated))

    def _fetch_one(args):
        task_id, empresa, sucursal, container_name, date_updated = args
        for attempt in range(3):
            try:
                task = client.get_task_detail(task_id)
                return task_id, date_updated, instance_to_dict(task, empresa, sucursal, container_name, excel_lookup)
            except Exception as e:
                if attempt < 2:
                    time.sleep(2 ** attempt)
                    continue
                print(f"  [WARN] {task_id}: {e}")
                return task_id, date_updated, None

    fetched_instances, failures = [], 0
    with ThreadPoolExecutor(max_workers=max_workers) as executor:
        for task_id, date_updated, result in executor.map(_fetch_one, pending):
            if result is None:
                failures += 1
            else:
                cache[task_id] = {"date_updated": date_updated, "instance": result}
                fetched_instances.append(result)

    total = len(pending)
    # Only raise on majority failure if there's more than 1 task: a single isolated failure
    # is a normal skip, not evidence of systemic ClickUp outage. The percentage-based threshold
    # only carries meaning with sample size > 1.
    if total > 1 and failures / total > FAILURE_THRESHOLD:
        raise RuntimeError(
            f"Fallaron {failures} de {total} llamadas a get_task_detail — no se publica el snapshot."
        )

    for tid in list(cache.keys()):
        if tid not in seen_ids:
            del cache[tid]

    return reused + fetched_instances


def _extraer_task_id(referencia: str) -> str:
    """Acepta un task_id crudo o una URL de ClickUp (https://app.clickup.com/t/<id>)
    y devuelve el id -- --forzar (ver main()) admite ambos formatos porque el id
    crudo no es visible en la UI, pero la URL sí se copia fácil desde el navegador."""
    referencia = referencia.strip()
    if "/t/" in referencia:
        return referencia.rsplit("/t/", 1)[1].split("/")[0].split("?")[0]
    return referencia


COORDENADAS_PATH = os.path.join(os.path.dirname(os.path.abspath(__file__)), "sucursales_coordenadas.json")


def cargar_coordenadas_sucursales(path: str = COORDENADAS_PATH) -> list:
    """Ubicacion de cada (empresa, sucursal) para la pestaña Mapa del panel.

    El mapa es accesorio: un archivo ausente o roto devuelve [] con un [WARN] y el
    snapshot se publica igual (el panel muestra el mapa vacio con un aviso)."""
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError) as e:
        print(f"[WARN] No se pudieron leer las coordenadas de sucursales ({path}): {e}")
        return []


def build_snapshot(instances: list, unidades_evidencia: dict = None, sucursales_coords: list = None) -> dict:
    """Construye el snapshot con timestamp de generación e instancias.

    unidades_evidencia (unidades_evidencia.tabla_para_snapshot) dice en qué unidad se cargó
    la evidencia de cada criterio (Gs, unidades, cantidad...). Viaja aparte de las
    instancias y no pasa por panel:instances_cache, a propósito: es un dato del Excel, y
    el cache solo se invalida por cambios en ClickUp.

    Ya no embebe panel:historico_no_ejecutadas: la pestaña "Histórico" se quitó
    del panel el 2026-11-26. Esa clave la sigue escribiendo
    archivar_no_ejecutadas.py (la usa --revertir), pero el panel no la lee."""
    return {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "instances": instances,
        "unidades_evidencia": unidades_evidencia or {"grupos": {}, "unidades": {}},
        # Dato del repo (sucursales_coordenadas.json), no de ClickUp: como unidades_evidencia,
        # viaja aparte de las instancias y no pasa por panel:instances_cache.
        "sucursales_coords": sucursales_coords or [],
    }


def _upstash_get(key: str, upstash_url: str, upstash_token: str):
    r = requests.get(f"{upstash_url}/get/{key}", headers={"Authorization": f"Bearer {upstash_token}"})
    r.raise_for_status()
    return r.json().get("result")


def _upstash_set(key: str, value, upstash_url: str, upstash_token: str) -> None:
    r = requests.post(
        f"{upstash_url}/set/{key}",
        headers={"Authorization": f"Bearer {upstash_token}"},
        data=(comprimir(value) if key in CLAVES_COMPRIMIDAS else json.dumps(value)).encode("utf-8"),
    )
    r.raise_for_status()


def publish_snapshot(snapshot: dict, upstash_url: str, upstash_token: str) -> None:
    """Publica el snapshot a Upstash Redis via REST API.

    Despues del snapshot escribe su generated_at en SNAPSHOT_VERSION_KEY: el auto-refresh del
    panel pregunta esa clave chica y baja los ~9 MB del snapshot solo si cambio. Sin esto cada
    pestaña abierta bajaba el snapshot entero cada 5 min, y eso solo se llevaba la mayor parte
    del bandwidth mensual de Upstash (medido 2026-10-15: 7 de 10 GB a mitad de mes).
    El orden importa: con la version escrita antes, un panel podria ver una version nueva
    mientras el snapshot viejo sigue publicado. Si esta escritura falla, el job falla a la vista:
    los paneles abiertos quedarian con el snapshot anterior hasta la proxima publicacion.
    """
    _upstash_set("panel:snapshot", snapshot, upstash_url, upstash_token)
    if snapshot.get("generated_at"):
        _upstash_set(SNAPSHOT_VERSION_KEY, snapshot["generated_at"], upstash_url, upstash_token)


def generate(excel_path: str, año: int = None, forzar: list = None) -> dict:
    """Orquesta la generación del snapshot: lee Excel, consulta ClickUp, construye y publica.

    Args:
        forzar: lista opcional de task_id o URLs de ClickUp (ver _extraer_task_id) a
            refetchear siempre, ignorando el cache incremental para esas tareas puntuales.
            Ver la nota sobre forzar_ids en fetch_instances -- este es el mecanismo
            soportado para corregir una tarea ya cerrada cuyo checklist/evidencia se
            editó directamente en ClickUp pero el panel sigue mostrando el dato viejo.
    """
    api_key = os.environ["CLICKUP_API_KEY"]
    team_id = os.environ["CLICKUP_TEAM_ID"]
    upstash_url = os.environ["UPSTASH_REDIS_REST_URL"]
    upstash_token = os.environ["UPSTASH_REDIS_REST_TOKEN"]
    client = ClickUpClient(api_key)

    if año is None:
        año = datetime.now(timezone.utc).year

    all_tasks = parse_excel(excel_path)
    excel_lookup = build_excel_lookup(all_tasks)
    mapa = mapa_ubicaciones(all_tasks)

    print(f"\nGenerando snapshot del Panel de Control (año {año})...")
    space_id = client.get_space_by_name(team_id, CLICKUP_SPACE_NAME)

    cache_raw = _upstash_get("panel:instances_cache", upstash_url, upstash_token)
    cache_envelope = descomprimir(cache_raw) or {}
    if isinstance(cache_envelope, dict) and cache_envelope.get("schema") == CACHE_SCHEMA:
        cache = cache_envelope.get("entries", {})
    else:
        # Schema ausente/desactualizado (o cache viejo pre-versionado, que era
        # el dict de entries directo): se trata como cache miss total, nunca
        # como un dict con forma vieja -- evita servir instance_to_dict() con
        # un shape antiguo para siempre en tareas cerradas sin cambios.
        cache = {}

    forzar_ids = {_extraer_task_id(f) for f in (forzar or [])}

    # Barrido diario de calidad: una vez por dia calendario (hora Paraguay) se
    # refetchean si o si las candidatas de la pestaña Calidad, que el cache no
    # puede invalidar solo (ver necesita_revision_de_calidad). La marca en
    # Upstash y no el horario del slot: si la primera corrida del dia falla, lo
    # hace la siguiente, y si el dia ya se cubrio los otros 5 slots no lo repiten.
    hoy_py = datetime.now(PARAGUAY_TZ).date().isoformat()
    marca_raw = _upstash_get(REVISION_CALIDAD_KEY, upstash_url, upstash_token)
    revisar_calidad = (json.loads(marca_raw) if marca_raw else None) != hoy_py
    if revisar_calidad:
        ids_calidad = ids_a_revisar_por_calidad(cache)
        forzar_ids |= ids_calidad
        print(f"  Revision diaria de calidad: {len(ids_calidad)} instancia(s) a refetchear.")

    instances_vivas = fetch_instances(client, excel_lookup, año, mapa, space_id, cache=cache,
                                      forzar_ids=forzar_ids, team_id=team_id)
    instances_archivadas = cargar_instancias_archivadas(año, upstash_url, upstash_token)
    instances = merge_instancias(instances_vivas, instances_archivadas)

    snapshot = build_snapshot(instances, tabla_para_snapshot(all_tasks), cargar_coordenadas_sucursales())
    publish_snapshot(snapshot, upstash_url, upstash_token)
    try:
        _upstash_set(
            "panel:instances_cache",
            {"schema": CACHE_SCHEMA, "entries": cache},
            upstash_url, upstash_token,
        )
    except Exception as e:
        # El snapshot ya se publico con exito arriba -- perder el cache solo
        # cuesta un refetch completo en la proxima corrida, nunca un dato
        # incorrecto. No vale la pena fallar el job entero por esto.
        print(f"[WARN] No se pudo persistir el cache de instancias: {e}")
    if revisar_calidad:
        try:
            _upstash_set(REVISION_CALIDAD_KEY, hoy_py, upstash_url, upstash_token)
        except Exception as e:
            # Sin la marca, el proximo slot repite el barrido: cuesta requests
            # de mas, nunca un dato incorrecto. No justifica fallar el job.
            print(f"[WARN] No se pudo persistir la marca de revision de calidad: {e}")
    print(f"Snapshot publicado: {len(instances)} instancias.")
    return snapshot


def main():
    """Entry point CLI."""
    sys.stdout.reconfigure(encoding="utf-8")
    load_dotenv()
    parser = argparse.ArgumentParser(description="Generar snapshot del Panel de Control")
    parser.add_argument("--excel", required=True)
    parser.add_argument("--anio", type=int, default=None)
    parser.add_argument(
        "--forzar", action="append", default=[],
        help="ID de tarea o URL de ClickUp (ej. https://app.clickup.com/t/<id>) a refrescar "
             "en el snapshot aunque su date_updated no haya cambiado. Usar cuando se corrigió "
             "un checklist/campo en una tarea YA CERRADA directamente en ClickUp y el Panel de "
             "Control sigue mostrando el dato viejo -- ClickUp no actualiza date_updated en ese "
             "caso, así que el cache incremental nunca la refetchea por sí solo. Repetible.",
    )
    args = parser.parse_args()
    generate(args.excel, año=args.anio, forzar=args.forzar)


if __name__ == "__main__":
    main()
