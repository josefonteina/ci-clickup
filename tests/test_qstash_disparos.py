# -*- coding: utf-8 -*-
"""
Tests de qstash_disparos.py.

El grueso de estos tests no valida el script en si (es un wrapper fino sobre la
REST API de QStash), sino los DOS ACOPLAMIENTOS que no se ven leyendo un archivo
solo y que se romperian en silencio:

  1. Los workflows migrados a QStash no pueden conservar su `schedule:`, o
     correrian dos veces (una por QStash, otra cuando el cron atrasado de GitHub
     finalmente llega) gastando cuota al aire.
  2. Las horas de los slots del snapshot estan calzadas con el umbral de frescura
     y los ticks de vigilante.yml. Mover una hora de un lado sin mirar el otro
     hace que el vigilante redispare todos los dias de gusto, o que deje de
     detectar un slot caido. Ninguna de las dos cosas da error en ningun lado.
"""

import os
import re

import pytest

from qstash_disparos import DISPAROS, REPO, RAMA, destino, cuerpo


WORKFLOWS_DIR = os.path.join(os.path.dirname(__file__), "..", ".github", "workflows")


def _leer_workflow(nombre):
    with open(os.path.join(WORKFLOWS_DIR, nombre), encoding="utf-8") as f:
        return f.read()


def _minutos(cron):
    """'30 9 * * *' -> 570 (minutos desde medianoche UTC). Solo para crones diarios."""
    minuto, hora = cron.split()[0], cron.split()[1]
    return int(hora) * 60 + int(minuto)


def _slots_snapshot():
    return sorted(_minutos(d.cron) for d in DISPAROS if d.workflow == "panel_snapshot.yml")


def _ticks_vigilante():
    """Lee los ticks reales del cron de vigilante.yml: '27 8,12,16,20 * * *'."""
    texto = _leer_workflow("vigilante.yml")
    m = re.search(r"^\s*- cron: '(\d+) ([\d,]+) \* \* \*'", texto, re.MULTILINE)
    assert m, "no se encontro el cron de vigilante.yml"
    minuto = int(m.group(1))
    return sorted(int(h) * 60 + minuto for h in m.group(2).split(","))


def _umbral_vigilante():
    """Lee el umbral de frescura real del vigilante: `date -u -d '210 minutes ago'`."""
    texto = _leer_workflow("vigilante.yml")
    m = re.search(r"'(\d+) minutes ago'", texto)
    assert m, "no se encontro el umbral de frescura en vigilante.yml"
    return int(m.group(1))


# --------------------------------------------------------------------------
# Coherencia interna de DISPAROS
# --------------------------------------------------------------------------

def test_los_schedule_id_son_unicos():
    # Un id repetido no da error: el segundo POST pisa al primero y uno de los
    # dos disparos desaparece sin dejar rastro.
    ids = [d.schedule_id for d in DISPAROS]
    assert len(ids) == len(set(ids))


def test_todos_los_workflows_referenciados_existen():
    for d in DISPAROS:
        assert os.path.isfile(os.path.join(WORKFLOWS_DIR, d.workflow)), d.workflow


def test_los_cron_tienen_cinco_campos():
    for d in DISPAROS:
        assert len(d.cron.split()) == 5, f"{d.schedule_id}: '{d.cron}'"


def test_los_cron_van_en_utc_sin_prefijo_de_zona():
    # QStash acepta 'CRON_TZ=America/Asuncion ...'. No se usa a proposito: el
    # repo entero (los cron de Actions y PARAGUAY_TZ) va en UTC-3 fijo, y mezclar
    # las dos convenciones desfasaria renovar del snapshot ante un cambio de ley.
    for d in DISPAROS:
        assert "CRON_TZ" not in d.cron, d.schedule_id


def test_el_destino_apunta_al_endpoint_de_dispatch_del_repo():
    d = DISPAROS[0]
    assert destino(d.workflow) == (
        f"https://api.github.com/repos/{REPO}/actions/workflows/{d.workflow}/dispatches"
    )


def test_el_cuerpo_manda_la_rama_que_github_exige():
    # workflow_dispatch sin `ref` responde 422; con la rama equivocada dispara
    # el workflow de otra rama sin avisar.
    assert cuerpo() == '{"ref": "%s"}' % RAMA


# --------------------------------------------------------------------------
# Acoplamiento 1: los workflows migrados no conservan su `schedule:`
# --------------------------------------------------------------------------

def test_los_workflows_disparados_por_qstash_no_tienen_schedule():
    for nombre in {d.workflow for d in DISPAROS}:
        texto = _leer_workflow(nombre)
        assert not re.search(r"^  schedule:", texto, re.MULTILINE), (
            f"{nombre} tiene `schedule:` y ademas un disparo de QStash: va a correr "
            f"dos veces cada vez que el cron atrasado de GitHub finalmente llegue."
        )


def test_los_workflows_disparados_por_qstash_conservan_workflow_dispatch():
    # Es el trigger que usan tanto QStash como el vigilante. Sacarlo deja al
    # workflow sin ninguna forma de arrancar.
    for nombre in {d.workflow for d in DISPAROS}:
        assert re.search(r"^  workflow_dispatch:", _leer_workflow(nombre), re.MULTILINE), nombre


def test_el_vigilante_sigue_teniendo_su_schedule():
    # El vigilante es el unico que se queda en `schedule`: es la red de respaldo
    # del lado de GitHub, un camino independiente de QStash por si el PAT vence.
    assert re.search(r"^  schedule:", _leer_workflow("vigilante.yml"), re.MULTILINE)


def test_el_vigilante_cubre_los_dos_workflows_diarios():
    texto = _leer_workflow("vigilante.yml")
    assert "renovar_diario.yml" in texto
    assert "panel_snapshot.yml" in texto


# --------------------------------------------------------------------------
# Acoplamiento 2: los slots calzan con el umbral y los ticks del vigilante
# --------------------------------------------------------------------------

def test_el_vigilante_no_redispara_cuando_qstash_entrego_todo():
    """
    Para cada tick, el slot mas reciente ya entregado tiene que estar DENTRO del
    umbral de frescura. Si no, el vigilante lanza un snapshot duplicado en cada
    tick de ese horario, todos los dias, sin que nada falle a la vista.
    """
    slots, ticks, umbral = _slots_snapshot(), _ticks_vigilante(), _umbral_vigilante()
    for tick in ticks:
        anteriores = [s for s in slots if s <= tick] or [max(slots) - 1440]
        edad = tick - max(anteriores)
        assert edad < umbral, (
            f"tick {tick // 60:02d}:{tick % 60:02d}Z ve el snapshot con {edad} min "
            f"(umbral {umbral}): va a redisparar de gusto todos los dias."
        )


def test_el_vigilante_detecta_cualquier_slot_caido():
    """
    Si un slot no se entrega, el primer tick posterior tiene que ver el snapshot
    mas viejo que el umbral. Si no, el respaldo no sirve para ese slot.
    """
    slots, ticks, umbral = _slots_snapshot(), _ticks_vigilante(), _umbral_vigilante()
    for i, slot in enumerate(slots):
        previo = slots[i - 1] if i > 0 else slots[-1] - 1440
        posteriores = [t for t in ticks if t > slot] or [min(ticks) + 1440]
        edad = min(posteriores) - previo
        assert edad > umbral, (
            f"si se cae el slot de las {slot // 60:02d}:{slot % 60:02d}Z, el primer "
            f"tick posterior ve el snapshot con solo {edad} min (umbral {umbral}): "
            f"el vigilante no lo va a detectar."
        )


def test_hay_un_slot_nocturno_despues_de_renovar():
    """
    El slot de la madrugada tiene que caer DESPUES de que renovar termine, o el
    panel amanece sin las tareas del dia. renovar arranca 03:41Z y tarda ~40 min
    en el peor caso medido (10:04Z -> 10:47Z el 31/08/2026).
    """
    renovar = [_minutos(d.cron) for d in DISPAROS if d.workflow == "renovar_diario.yml"]
    assert len(renovar) == 1
    fin_renovar = renovar[0] + 45
    nocturnos = [s for s in _slots_snapshot() if renovar[0] < s < renovar[0] + 300]
    assert nocturnos, "no hay ningun slot de snapshot en la madrugada, despues de renovar"
    assert min(nocturnos) >= fin_renovar, (
        f"el slot nocturno ({min(nocturnos)}) arranca antes de que renovar termine "
        f"({fin_renovar}): el panel no veria las tareas creadas esa madrugada."
    )


def test_los_slots_diurnos_estan_espaciados_tres_horas():
    # Es la cadencia que el panel promete ("cada 3 horas") y la que asumen los
    # dos tests de arriba.
    slots = _slots_snapshot()
    diurnos = [s for s in slots if s >= 9 * 60]
    diffs = {b - a for a, b in zip(diurnos, diurnos[1:])}
    assert diffs == {180}, f"los slots diurnos no estan cada 3h: {sorted(diffs)}"


@pytest.mark.parametrize("workflow, esperados", [
    ("panel_snapshot.yml", 6),
    ("renovar_diario.yml", 1),
    ("archivar_no_ejecutadas.yml", 1),
    ("purgar_instancias_antiguas.yml", 1),
])
def test_cantidad_de_disparos_por_workflow(workflow, esperados):
    # La cuota de Actions es de 2000 min/mes y renovar solo se lleva ~1050.
    # Agregar slots de snapshot sin querer es la forma mas facil de agotarla.
    assert len([d for d in DISPAROS if d.workflow == workflow]) == esperados


def test_el_workflow_diario_no_corre_empresas_fuera_del_excel():
    """Un step que corre una empresa que el Excel ya no tiene no crea nada, pero
    gasta un job por dia y deja una referencia muerta que el proximo que lea el
    workflow va a tener que ir a buscar."""
    from excel_parser import parse_excel

    excel = os.path.join(os.path.dirname(__file__), "..", "ci_clickup.xlsx")
    empresas = {t["empresa"] for t in parse_excel(excel) if t.get("empresa")}
    yml = _leer_workflow("renovar_diario.yml")

    del_workflow = set(re.findall(r'--empresa "([^"]+)"', yml))
    assert del_workflow <= empresas, (
        f"El workflow corre empresas que no estan en ci_clickup.xlsx: "
        f"{sorted(del_workflow - empresas)}"
    )


def test_el_workflow_diario_no_referencia_steps_inexistentes():
    """Un id de step borrado evalua a vacio y la condicion sigue siendo YAML
    valido: la referencia colgada no rompe nada visible."""
    yml = _leer_workflow("renovar_diario.yml")
    ids = set(re.findall(r"^\s+id:\s*(\S+)\s*$", yml, re.MULTILINE))
    referenciados = set(re.findall(r"steps\.(\w+)\.outcome", yml))
    assert referenciados <= ids, f"ids referenciados que no existen: {sorted(referenciados - ids)}"
