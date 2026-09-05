# -*- coding: utf-8 -*-
"""
Registra en Upstash QStash los disparos programados de los workflows de GitHub
Actions de este repo.

POR QUE EXISTE ESTE SCRIPT
--------------------------
El evento `schedule` de GitHub Actions es best-effort por diseño: la doc admite
que se atrasa bajo carga y que "some queued jobs may be dropped". Medido en este
repo el 31/08/2026 con `gh run list` (fechas de creacion reales de los runs, no
timestamps de ClickUp):

  panel_snapshot (5 slots/dia)   22-25/08: 5 de 5, con 28-65 min de atraso
                                 27/08: 1 de 5 | 28/08: 0 de 5
                                 29/08 y 30/08: 3 de 5, con 10 min a 2h11
                                 31/08 hasta las 14:30Z: 0 de 2
  vigilante (4 ticks/dia)        29/08 y 30/08: 3 de 4 | 31/08: 0 de 2
  renovar_diario (cron 03:41Z)   llegando ~6h tarde los tres ultimos dias
                                 (31/08: 10:04Z = 07:04 PY, pasado el turno)

El slot de las 09:37Z del snapshot y el tick de las 08:27Z del vigilante se
cayeron los 3 dias de 3 -- son las 06:37 y las 05:27 de Paraguay, el pico de
carga de la cola de schedulers de GitHub y justo la ventana en que el panel
tiene que estar fresco. Sin incidente abierto en githubstatus.com y con la cuota
de Actions en 1495 de 2000 min: no es una caida puntual ni falta de cuota, es la
entrega del `schedule` degradada en estado estable.

Las dos mitigaciones anteriores fallaron por la misma razon: correr el cron en un
minuto fuera de la punta de hora (28/08) no cambio nada, y vigilante.yml -- la
red de seguridad -- es tambien un `schedule`, asi que se cae en la misma ventana
que vigila. Cualquier mitigacion que viva dentro de Actions esta construida sobre
el componente que falla.

`workflow_dispatch`, en cambio, se entrega siempre: el problema es exclusivamente
la cola de `schedule`. Asi que el disparo se mueve afuera de GitHub, a QStash
(Upstash, el mismo proveedor que ya guarda el snapshot del panel -- no hay cuenta
ni costo nuevo). QStash pega a la REST API de GitHub con un PAT y dispara el
workflow.

Reparto de responsabilidades resultante:
  - QStash          -> disparador PRIMARIO de los 4 workflows (confiable, con
                       3 reintentos propios por entrega).
  - vigilante.yml   -> red de respaldo de los dos diarios, del lado de GitHub.
                       Sigue siendo un `schedule` poco confiable, pero es un
                       camino independiente de QStash: si el PAT vence o QStash
                       se cae, el vigilante todavia puede levantar la corrida.
  - `schedule:` de los 4 workflows -> ELIMINADO. Dejarlo puesto no agregaba
                       redundancia util (es el mecanismo roto) y si costaba
                       cuota: un cron que llega 2h tarde corre igual, despues de
                       que QStash ya hizo el trabajo. Los `workflow_dispatch`
                       quedan intactos, que es lo que usan QStash y el vigilante.

Uso:
  python qstash_disparos.py --dry-run     # muestra lo que registraria, no toca nada
  python qstash_disparos.py               # crea/actualiza los schedules (idempotente)
  python qstash_disparos.py --listar      # muestra lo que hay hoy en QStash
  python qstash_disparos.py --borrar-ajenos   # elimina schedules de QStash que no
                                              # esten en DISPAROS (limpieza)

Variables de entorno (.env, ya en gitignore):
  QSTASH_TOKEN         token de QStash (consola de Upstash -> QStash -> Details)
  GITHUB_DISPATCH_PAT  PAT fine-grained con acceso solo a este repo y permiso
                       "Actions: Read and write". Es lo unico que QStash guarda
                       de GitHub; ver README de la seccion en CLAUDE.md.
"""

import argparse
import json
import os
import sys
from dataclasses import dataclass

import requests
from dotenv import load_dotenv


QSTASH_BASE = "https://qstash.upstash.io/v2"

# Repo y rama sobre los que se dispara. Constantes y no variables de entorno a
# proposito: un typo silencioso aca registraria los schedules contra otro repo y
# el sintoma seria "QStash dice 200 pero el workflow nunca corre".
REPO = "josefonteina/ci-clickup"
RAMA = "master"

# Timeout de las llamadas a la API de QStash (mismo criterio que REQUEST_TIMEOUT
# de clickup_api.py: nunca dejar un request sin timeout).
REQUEST_TIMEOUT = 30


@dataclass(frozen=True)
class Disparo:
    """Un schedule de QStash que dispara un workflow de este repo."""
    schedule_id: str   # id estable elegido por nosotros -> el POST es un upsert
    workflow: str      # nombre del archivo en .github/workflows/
    cron: str          # 5 campos, SIEMPRE en UTC (ver nota de zona horaria abajo)
    descripcion: str   # solo para el log de este script


# NOTA DE ZONA HORARIA -- los cron de acá van en UTC, no en hora de Paraguay.
# QStash soporta el prefijo `CRON_TZ=America/Asuncion`, que seria mas correcto en
# abstracto (se auto-ajustaria si Paraguay volviera a tener horario de verano).
# Se eligio UTC igual para no partir la convencion del repo: los 4 cron de
# .github/workflows y PARAGUAY_TZ de exportar_tareas.py usan todos UTC-3 fijo.
# Mezclar las dos convenciones es peor que cualquiera de las dos: ante un cambio
# de ley, QStash se ajustaria solo y los workflows no, y renovar y el snapshot
# quedarian desfasados una hora entre si sin que nadie lo note. Si Paraguay
# vuelve al horario de verano hay que actualizar los tres lugares juntos.
#
# NOTA DE ESPACIADO DE LOS SLOTS DEL SNAPSHOT -- no elegir estas horas al azar.
# Estan acopladas al umbral de frescura de vigilante.yml (210 minutos) y a sus
# 4 ticks (08:27/12:27/16:27/20:27 UTC), de forma que el vigilante:
#   (a) NUNCA redispare de gusto cuando QStash entrego todo, y
#   (b) SIEMPRE detecte un slot caido en el primer tick posterior.
# El slot de las 05:30Z (02:30 PY) existe para las dos cosas: le da al panel las
# tareas del dia recien creadas por renovar (00:41 PY, ~40 min de corrida) antes
# de que arranque el turno, y a la vez acorta el hueco nocturno lo suficiente
# para que el tick de las 08:27Z no dispare un snapshot duplicado todos los dias.
# tests/test_qstash_disparos.py verifica (a) y (b) leyendo el umbral y los ticks
# del propio vigilante.yml -- si alguien mueve una hora de acá o el umbral de
# allá, el test falla en vez de degradarse en silencio.
DISPAROS = [
    Disparo(
        schedule_id="ci-clickup-renovar-diario",
        workflow="renovar_diario.yml",
        cron="41 3 * * *",
        descripcion="Renovar tareas -- 00:41 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-0230",
        workflow="panel_snapshot.yml",
        cron="30 5 * * *",
        descripcion="Snapshot panel -- 02:30 Paraguay (post renovar)",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-0630",
        workflow="panel_snapshot.yml",
        cron="30 9 * * *",
        descripcion="Snapshot panel -- 06:30 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-0930",
        workflow="panel_snapshot.yml",
        cron="30 12 * * *",
        descripcion="Snapshot panel -- 09:30 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-1230",
        workflow="panel_snapshot.yml",
        cron="30 15 * * *",
        descripcion="Snapshot panel -- 12:30 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-1530",
        workflow="panel_snapshot.yml",
        cron="30 18 * * *",
        descripcion="Snapshot panel -- 15:30 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-snapshot-1830",
        workflow="panel_snapshot.yml",
        cron="30 21 * * *",
        descripcion="Snapshot panel -- 18:30 Paraguay",
    ),
    # Los dos mensuales del dia 5 tambien se migran: un `schedule` mensual que se
    # cae no se recupera solo y deja un mes entero sin archivar/purgar, y el
    # vigilante no los cubre (solo mira los dos diarios). QStash es su unico
    # disparo, igual que antes lo era el cron -- pero con entrega confiable y con
    # las fallas visibles en la consola de Upstash.
    Disparo(
        schedule_id="ci-clickup-archivar-mensual",
        workflow="archivar_no_ejecutadas.yml",
        cron="13 9 5 * *",
        descripcion="Archivar no ejecutadas -- dia 5, 06:13 Paraguay",
    ),
    Disparo(
        schedule_id="ci-clickup-purgar-mensual",
        workflow="purgar_instancias_antiguas.yml",
        # 2h30m despues de archivar, no 30 minutos: archivar ya tarda ~47 min
        # (1714 tareas el 05/09/2026) y sigue creciendo. Si la purga arranca
        # mientras archivar sigue corriendo, las tareas que este todavia no
        # marco NO EJECUTADO quedan invisibles para esa corrida y esperan un
        # mes mas. Con la purga cortando por mes calendario esto solo muerde
        # en backfills o si archivar se saltea un mes, pero es gratis evitarlo.
        cron="43 11 5 * *",
        descripcion="Purgar instancias antiguas -- dia 5, 08:43 Paraguay",
    ),
]


def destino(workflow: str) -> str:
    """URL de la REST API de GitHub que dispara `workflow` por workflow_dispatch."""
    return f"https://api.github.com/repos/{REPO}/actions/workflows/{workflow}/dispatches"


def _headers_qstash(disparo: Disparo, qstash_token: str, github_pat: str) -> dict:
    """
    Headers del POST a QStash.

    Los `Upstash-Forward-*` son los que QStash le manda a GitHub con el prefijo
    quitado: son la unica forma de que el PAT viaje en el request final sin que
    se confunda con el `Authorization` de QStash, que autentica a QStash mismo.
    """
    return {
        "Authorization": f"Bearer {qstash_token}",
        # Upsert: con un id nuestro, volver a correr este script actualiza el
        # schedule existente en vez de crear un duplicado. Sin esto, cada
        # corrida agregaria 9 schedules mas y el snapshot correria de a montones.
        "Upstash-Schedule-Id": disparo.schedule_id,
        "Upstash-Cron": disparo.cron,
        "Upstash-Method": "POST",
        # 3 reintentos de QStash ante un fallo de entrega (default, explicito acá
        # para que se vea que la resiliencia existe y de donde sale).
        "Upstash-Retries": "3",
        "Content-Type": "application/json",
        # --- lo que recibe GitHub ---
        "Upstash-Forward-Authorization": f"Bearer {github_pat}",
        "Upstash-Forward-Accept": "application/vnd.github+json",
        "Upstash-Forward-X-GitHub-Api-Version": "2022-11-28",
        # La API de GitHub exige User-Agent; QStash manda el suyo, pero uno
        # explicito hace que estas llamadas sean identificables en un audit log.
        "Upstash-Forward-User-Agent": "ci-clickup-qstash",
    }


def cuerpo() -> str:
    """Body que QStash le reenvia a GitHub tal cual, sin tocarlo."""
    return json.dumps({"ref": RAMA})


def registrar(disparo: Disparo, qstash_token: str, github_pat: str) -> str:
    """Crea o actualiza un schedule en QStash. Devuelve el scheduleId."""
    r = requests.post(
        f"{QSTASH_BASE}/schedules/{destino(disparo.workflow)}",
        headers=_headers_qstash(disparo, qstash_token, github_pat),
        data=cuerpo(),
        timeout=REQUEST_TIMEOUT,
    )
    r.raise_for_status()
    return r.json().get("scheduleId", disparo.schedule_id)


def listar(qstash_token: str) -> list:
    r = requests.get(
        f"{QSTASH_BASE}/schedules",
        headers={"Authorization": f"Bearer {qstash_token}"},
        timeout=REQUEST_TIMEOUT,
    )
    r.raise_for_status()
    return r.json()


def borrar(schedule_id: str, qstash_token: str) -> None:
    r = requests.delete(
        f"{QSTASH_BASE}/schedules/{schedule_id}",
        headers={"Authorization": f"Bearer {qstash_token}"},
        timeout=REQUEST_TIMEOUT,
    )
    r.raise_for_status()


def main() -> None:
    ap = argparse.ArgumentParser(description="Registra en QStash los disparos de los workflows")
    ap.add_argument("--dry-run", action="store_true", help="muestra que registraria, sin tocar QStash")
    ap.add_argument("--listar", action="store_true", help="lista los schedules que hay hoy en QStash")
    ap.add_argument("--borrar-ajenos", action="store_true",
                    help="elimina los schedules de QStash que no esten en DISPAROS")
    args = ap.parse_args()

    load_dotenv()

    if args.dry_run:
        print(f"[DRY-RUN] {len(DISPAROS)} disparos a registrar (rama {RAMA}):\n")
        for d in DISPAROS:
            print(f"  {d.schedule_id}")
            print(f"    cron  {d.cron}  (UTC)   {d.descripcion}")
            print(f"    POST  {destino(d.workflow)}")
            print(f"    body  {cuerpo()}")
        return

    qstash_token = os.environ.get("QSTASH_TOKEN")
    if not qstash_token:
        sys.exit("[ERROR] Falta QSTASH_TOKEN. Sacalo de la consola de Upstash -> QStash -> Details.")

    if args.listar:
        actuales = listar(qstash_token)
        if not actuales:
            print("No hay ningun schedule registrado en QStash.")
            return
        print(f"{len(actuales)} schedules en QStash:\n")
        for s in actuales:
            print(f"  {s.get('scheduleId')}")
            print(f"    cron    {s.get('cron')}")
            print(f"    destino {s.get('destination')}")
        return

    if args.borrar_ajenos:
        propios = {d.schedule_id for d in DISPAROS}
        ajenos = [s for s in listar(qstash_token) if s.get("scheduleId") not in propios]
        if not ajenos:
            print("No hay schedules ajenos que borrar.")
            return
        for s in ajenos:
            borrar(s["scheduleId"], qstash_token)
            print(f"[BORRADO] {s['scheduleId']} ({s.get('cron')})")
        return

    github_pat = os.environ.get("GITHUB_DISPATCH_PAT")
    if not github_pat:
        sys.exit("[ERROR] Falta GITHUB_DISPATCH_PAT. Creá un PAT fine-grained con acceso "
                 f"solo a {REPO} y permiso 'Actions: Read and write'.")

    fallos = 0
    for d in DISPAROS:
        try:
            sid = registrar(d, qstash_token, github_pat)
            print(f"[OK] {sid}  cron '{d.cron}' UTC  -> {d.workflow}   ({d.descripcion})")
        except requests.exceptions.RequestException as e:
            fallos += 1
            cuerpo_error = getattr(e.response, "text", "") if getattr(e, "response", None) is not None else ""
            print(f"[ERROR] {d.schedule_id}: {e} {cuerpo_error}", file=sys.stderr)

    if fallos:
        sys.exit(f"\n{fallos} de {len(DISPAROS)} disparos fallaron.")
    print(f"\n{len(DISPAROS)} disparos registrados en QStash.")


if __name__ == "__main__":
    main()
