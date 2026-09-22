from unittest.mock import MagicMock, patch
import reasignar_auditor
from reasignar_auditor import (
    expected_correos_by_sucursal,
    find_folder_id,
    find_list_id,
    open_subtareas,
    sync_sucursal,
)


def _tarea(empresa, sucursal, correos, cod=1, sector=""):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos, "cod": cod, "sector": sector}


def test_expected_correos_by_sucursal_agrupa_y_dedupe():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"], cod=1),
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py", "b@apolo.com.py"], cod=1),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): {(1, ""): ["a@apolo.com.py", "b@apolo.com.py"]}}


def test_expected_correos_by_sucursal_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, empresa="APOLO IMPORT SA")
    assert result == {("APOLO IMPORT SA", "MATRIZ"): {(1, ""): ["c@apolo.com.py"]}}


def test_expected_correos_by_sucursal_filtra_por_sucursal():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, sucursal="BOX AHO AHO")
    assert result == {("NEOMARKET SA", "BOX AHO AHO"): {(1, ""): ["b@apolo.com.py"]}}


def test_expected_correos_by_sucursal_sin_correos_devuelve_lista_vacia():
    tasks = [_tarea("NEOMARKET SA", "BOX ABASTO", [])]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): {(1, ""): []}}


def test_expected_correos_by_sucursal_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    assert expected_correos_by_sucursal(tasks) == {}


def test_expected_correos_by_sucursal_no_mezcla_codigos_distintos():
    """Regresion del bug reportado en BOX AHO AHO: la mayoria de las tareas
    son de un auditor y una sola tarea es de otro -- el correo esperado debe
    quedar separado por codigo de tarea, no mezclado en una sola union."""
    tasks = [
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["pablo@apolo.com.py"], cod=1),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["pablo@apolo.com.py"], cod=2),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["katiuska@apolo.com.py"], cod=3),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {
        ("NEOMARKET SA", "BOX AHO AHO"): {
            (1, ""): ["pablo@apolo.com.py"],
            (2, ""): ["pablo@apolo.com.py"],
            (3, ""): ["katiuska@apolo.com.py"],
        }
    }


def test_expected_correos_by_sucursal_mismo_codigo_en_sectores_distintos_no_se_mezcla():
    """Regresion real: el mismo codigo de tarea puede repetirse en dos
    sectores de una misma sucursal, cada uno con su propio auditor -- deben
    quedar separados por (cod, sector), no fusionados en un solo correo."""
    tasks = [
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["pablo@apolo.com.py"], cod=96, sector="SALA VENTA"),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["katiuska@apolo.com.py"], cod=96, sector="DEPOSITO"),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {
        ("NEOMARKET SA", "BOX AHO AHO"): {
            (96, "SALA VENTA"): ["pablo@apolo.com.py"],
            (96, "DEPOSITO"): ["katiuska@apolo.com.py"],
        }
    }


def test_find_folder_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_folders.return_value = [
        {"id": "f_apolo", "name": "APOLO IMPORT SA"},
        {"id": "f_neo", "name": "NEOMARKET SA"},
    ]
    assert find_folder_id(client, "space_1", "NEOMARKET SA") == "f_neo"


def test_find_folder_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f_apolo", "name": "APOLO IMPORT SA"}]
    assert find_folder_id(client, "space_1", "EMPRESA INEXISTENTE") is None


def test_find_list_id_returns_id_on_exact_match():
    client = MagicMock()
    client.get_lists.return_value = [
        {"id": "l_cde", "name": "CDE"},
        {"id": "l_matriz", "name": "MATRIZ"},
    ]
    assert find_list_id(client, "folder_1", "CDE") == "l_cde"


def test_find_list_id_returns_none_when_not_found():
    client = MagicMock()
    client.get_lists.return_value = [{"id": "l_cde", "name": "CDE"}]
    assert find_list_id(client, "folder_1", "SUCURSAL INEXISTENTE") is None


def _task(name, status_type, assignee_ids, parent="container_1"):
    return {
        "id": f"id_{name}",
        "name": name,
        "status": {"type": status_type},
        "assignees": [{"id": aid, "email": f"{aid}@apolo.com.py"} for aid in assignee_ids],
        "parent": parent,
    }


def _container(container_id, name):
    return {
        "id": container_id,
        "name": name,
        "status": {"type": "open"},
        "assignees": [],
        "parent": None,
    }


# Contenedora por defecto usada por la mayoria de los tests: sin sector, la
# misma convencion que container_name_for() en renovar_tareas.py cuando la
# tarea no tiene columna SECTOR ("Tarea {cod}: {nombre}").
DEFAULT_CONTAINER = _container("container_1", "Tarea 1: Algo")


def test_open_subtareas_excluye_cerradas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "closed", [111])]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_excluye_no_ejecutadas():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("Tarea 1", "done", [111])]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_excluye_contenedora():
    client = MagicMock()
    client.get_all_tasks.return_value = [_task("SALA VENTA", "open", [], parent=None)]
    assert open_subtareas(client, "list_1") == []


def test_open_subtareas_incluye_abiertas_con_y_sin_assignees():
    client = MagicMock()
    client.get_all_tasks.return_value = [
        _task("Tarea 1", "open", [111]),
        _task("Tarea 2", "custom", []),
    ]
    result = open_subtareas(client, "list_1")
    assert [t["name"] for t in result] == ["Tarea 1", "Tarea 2"]


def test_open_subtareas_llama_get_all_tasks_con_include_subtasks():
    client = MagicMock()
    client.get_all_tasks.return_value = []
    open_subtareas(client, "list_xyz")
    client.get_all_tasks.assert_called_once_with("list_xyz", include_subtasks=True)


def test_open_subtareas_usa_all_tasks_si_se_pasa_sin_llamar_a_la_api():
    client = MagicMock()
    result = open_subtareas(client, "list_xyz", all_tasks=[_task("Tarea 1", "open", [111])])
    assert [t["name"] for t in result] == ["Tarea 1"]
    client.get_all_tasks.assert_not_called()


SYNC_MEMBERS = {"111@apolo.com.py": 111, "222@apolo.com.py": 222, "333@apolo.com.py": 333}


def test_sync_sucursal_ya_coincide_no_llama_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_assignee_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", []),
    ]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1: Algo - 2026-08-11", add=[111], rem=[])


def test_sync_sucursal_auditor_distinto_remueve_y_agrega():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["222@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1: Algo - 2026-08-11", add=[222], rem=[111])


def test_sync_sucursal_co_responsables_asigna_todos():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                            {(1, ""): ["111@apolo.com.py", "222@apolo.com.py"]}, SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 1: Algo - 2026-08-11", add=[222], rem=[]
    )


def test_sync_sucursal_no_repite_id_entre_add_y_rem():
    """Regresion real (2026-08-11): si la tarea ya tenia DOS assignees por el
    bug historico (union de toda la sucursal) y el correo correcto es uno de
    esos dos, el id compartido NO debe ir en "rem" -- ClickUp remueve un id
    que aparece en ambas listas del mismo PUT, dejando la tarea sin nadie en
    vez de con el auditor correcto (visto en BOX AHO AHO: 67 de 68 tareas
    quedaron sin assignee tras correr la reasignacion)."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX AHO AHO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111, 222]),
    ]
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX AHO AHO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 1: Algo - 2026-08-11", add=[], rem=[222]
    )


def test_sync_sucursal_solo_reasigna_la_tarea_del_codigo_que_difiere():
    """Regresion del bug reportado: BOX AHO AHO tiene varias tareas de un
    auditor y una sola tarea de otro -- reasignar esa tarea puntual no debe
    tocar ni reasignar de mas las demas tareas de la sucursal que ya estan
    correctamente asignadas a su propio auditor."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX AHO AHO"}]
    client.get_all_tasks.return_value = [
        _container("c1", "Tarea 1: Algo"),
        _container("c2", "Tarea 2: Otra"),
        _container("c3", "Tarea 3: Otra mas"),
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="c1"),
        _task("Tarea 2: Otra - 2026-08-11", "open", [111], parent="c2"),
        _task("Tarea 3: Otra mas - 2026-08-11", "open", [], parent="c3"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {
        (1, ""): ["111@apolo.com.py"],
        (2, ""): ["111@apolo.com.py"],
        (3, ""): ["222@apolo.com.py"],
    }
    result = sync_sucursal(client, "NEOMARKET SA", "BOX AHO AHO", correos_por_tarea,
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 3: Otra mas - 2026-08-11", add=[222], rem=[]
    )


def test_sync_sucursal_mismo_codigo_en_sectores_distintos_asigna_por_sector():
    """Regresion real: el mismo codigo de tarea puede tener una contenedora
    por sector, cada una con su propio auditor -- no deben mezclarse los
    correos entre sectores ni asignarse ambos a la misma subtarea."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX AHO AHO"}]
    client.get_all_tasks.return_value = [
        _container("c_venta", "SALA VENTA"),
        _container("c_deposito", "DEPOSITO"),
        _task("Tarea 96: Confirmación de ajustes - 2026-08-11", "open", [111], parent="c_venta"),
        _task("Tarea 96: Confirmación de ajustes - 2026-08-11", "open", [], parent="c_deposito"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {
        (96, "SALA VENTA"): ["111@apolo.com.py"],
        (96, "DEPOSITO"): ["222@apolo.com.py"],
    }
    result = sync_sucursal(client, "NEOMARKET SA", "BOX AHO AHO", correos_por_tarea,
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 96: Confirmación de ajustes - 2026-08-11", add=[222], rem=[]
    )


def test_sync_sucursal_codigo_no_esta_en_excel_se_omite():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _container("c99", "Tarea 99: Vieja"),
        _task("Tarea 99: Vieja - 2026-08-11", "open", [111], parent="c99"),
    ]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_nombre_sin_codigo_se_omite():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _container("p1", "SALA VENTA"),
        _task("SALA VENTA extra", "open", [111], parent="p1"),
    ]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_contenedora_no_encontrada_se_omite():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="huerfana"),
    ]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_cambios_no_sincroniza_guest_access():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]}, SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_con_cambios_comparte_y_revoca():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["222@apolo.com.py"]}, SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_sync_sucursal_guest_access_no_revoca_auditor_que_sigue_teniendo_otra_tarea():
    """El guest access es por List, no por tarea: un auditor que sigue
    siendo responsable de OTRA tarea de la misma sucursal no debe perder el
    acceso solo porque una tarea puntual se reasigno a otro auditor."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX AHO AHO"}]
    client.get_all_tasks.return_value = [
        _container("c1", "Tarea 1: Algo"),
        _container("c2", "Tarea 2: Otra"),
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="c1"),
        _task("Tarea 2: Otra - 2026-08-11", "open", [111], parent="c2"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {(1, ""): ["111@apolo.com.py"], (2, ""): ["222@apolo.com.py"]}
    sync_sucursal(client, "NEOMARKET SA", "BOX AHO AHO", correos_por_tarea, SYNC_MEMBERS, "space_1")

    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_correo_no_encontrado_en_workspace_es_error():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["desconocido@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_folders.assert_not_called()


def test_sync_sucursal_sin_correos_esperados_no_hace_nada():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): []}, SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_folders.assert_not_called()


def test_sync_sucursal_folder_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_sync_sucursal_list_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["111@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_sync_sucursal_dry_run_no_llama_api():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", {(1, ""): ["222@apolo.com.py"]},
                            SYNC_MEMBERS, "space_1", dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_main_reasigna_segun_excel_y_reporta_total(monkeypatch, capsys):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], cod=1)]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]
    mock_client.add_guest_to_list.return_value = True
    mock_client.remove_guest_from_list.return_value = True

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with(
        "id_Tarea 1: Algo - 2026-08-11", add=[222], rem=[111]
    )
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 0 errores." in out


def test_main_dry_run_no_llama_update(monkeypatch):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], cod=1)]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx", "--dry-run"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [
        DEFAULT_CONTAINER, _task("Tarea 1: Algo - 2026-08-11", "open", [111]),
    ]

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_not_called()


def test_main_filtra_por_empresa_y_sucursal(monkeypatch):
    import sys

    tareas = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], cod=1),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["222@apolo.com.py"], cod=1),
    ]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--excel", "dummy.xlsx",
        "--empresa", "NEOMARKET SA", "--sucursal", "BOX ABASTO",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = []

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.get_lists.assert_called_once_with("f1")


def test_sync_sucursal_filtra_por_cod_solo_reasigna_ese_codigo():
    """--cod acota la reasignacion a los codigos indicados: el resto de las
    tareas desincronizadas de esa misma sucursal queda intacto."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _container("c1", "Tarea 1: Algo"),
        _container("c2", "Tarea 2: Otra"),
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="c1"),
        _task("Tarea 2: Otra - 2026-08-11", "open", [111], parent="c2"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {(1, ""): ["222@apolo.com.py"], (2, ""): ["333@apolo.com.py"]}
    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", correos_por_tarea,
                           SYNC_MEMBERS, "space_1", cods={1})

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with(
        "id_Tarea 1: Algo - 2026-08-11", add=[222], rem=[111])


def test_sync_sucursal_filtra_por_cod_no_revoca_guest_del_auditor_de_las_otras_tareas():
    """El filtro por codigo acota que se reasigna, nunca que se mira: el guest
    access de la List se calcula sobre TODAS las tareas de la sucursal, asi
    que el auditor de las tareas no filtradas conserva su acceso."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _container("c1", "Tarea 1: Algo"),
        _container("c2", "Tarea 2: Otra"),
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="c1"),
        _task("Tarea 2: Otra - 2026-08-11", "open", [111], parent="c2"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {(1, ""): ["222@apolo.com.py"], (2, ""): ["111@apolo.com.py"]}
    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", correos_por_tarea,
                  SYNC_MEMBERS, "space_1", cods={1})

    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_sin_cods_reasigna_todo_como_antes():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [
        _container("c1", "Tarea 1: Algo"),
        _container("c2", "Tarea 2: Otra"),
        _task("Tarea 1: Algo - 2026-08-11", "open", [111], parent="c1"),
        _task("Tarea 2: Otra - 2026-08-11", "open", [111], parent="c2"),
    ]
    client.add_guest_to_list.return_value = True

    correos_por_tarea = {(1, ""): ["222@apolo.com.py"], (2, ""): ["333@apolo.com.py"]}
    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", correos_por_tarea,
                           SYNC_MEMBERS, "space_1", cods=None)

    assert result == {"reasignadas": 2, "errores": 0}


def test_main_pasa_cod_a_sync_sucursal(monkeypatch):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], cod=97)]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", [
        "reasignar_auditor.py", "--excel", "dummy.xlsx", "--cod", "97",
    ])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client), \
         patch("reasignar_auditor.sync_sucursal",
               return_value={"reasignadas": 0, "errores": 0}) as mock_sync:
        reasignar_auditor.main()

    assert mock_sync.call_args.kwargs["cods"] == {97}


def test_sync_sucursal_busca_la_lista_en_el_folder_agrupado():
    """BETANZOS SA ya no tiene folder propio: su lista vive dentro de
    PATRIMONIALES y se llama como la empresa, no como la sucursal."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "fp", "name": "PATRIMONIALES"}]
    client.get_lists.return_value = [{"id": "lb", "name": "BETANZOS SA"}]
    client.get_all_tasks.return_value = []
    members = {"campo8@apolo.com.py": 8}
    mapa = {("BETANZOS SA", "MATRIZ"): ("PATRIMONIALES", "BETANZOS SA")}

    result = sync_sucursal(client, "BETANZOS SA", "MATRIZ",
                           {(2, "Finanzas"): ["campo8@apolo.com.py"]},
                           members, "space_1", mapa=mapa)

    assert result["errores"] == 0
    client.get_folders.assert_called_once_with("space_1")
    client.get_lists.assert_called_once_with("fp")


def test_sync_sucursal_sin_mapa_mantiene_el_layout_clasico():
    """El default mapa=None es el layout de siempre: folder = empresa,
    lista = sucursal."""
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                           {(1, ""): ["a@apolo.com.py"]},
                           {"a@apolo.com.py": 1}, "space_1")

    assert result["errores"] == 0
    client.get_lists.assert_called_once_with("f1")


def test_main_le_pasa_el_mapa_a_sync_sucursal(monkeypatch):
    """Olvidarse del mapa no rompe nada visible (el default cae al layout
    clasico), asi que la unica forma de que no se pierda es fijarlo con un test."""
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], cod=1)]
    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx"])

    llamadas = []

    def _fake_sync(*args, **kwargs):
        llamadas.append(kwargs)
        return {"reasignadas": 0, "errores": 0}

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=MagicMock()), \
         patch("reasignar_auditor.sync_sucursal", side_effect=_fake_sync):
        reasignar_auditor.main()

    assert llamadas, "sync_sucursal no fue invocada"
    for kwargs in llamadas:
        assert kwargs.get("mapa") == {("NEOMARKET SA", "BOX ABASTO"): ("NEOMARKET SA", "BOX ABASTO")}
