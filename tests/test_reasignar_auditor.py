from unittest.mock import MagicMock, patch
import reasignar_auditor
from reasignar_auditor import (
    expected_correos_by_sucursal,
    find_folder_id,
    find_list_id,
    open_subtareas,
    sync_sucursal,
)


def _tarea(empresa, sucursal, correos):
    return {"empresa": empresa, "sucursal": sucursal, "correos": correos}


def test_expected_correos_by_sucursal_agrupa_y_dedupe():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py", "b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): ["a@apolo.com.py", "b@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_empresa():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("APOLO IMPORT SA", "MATRIZ", ["c@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, empresa="APOLO IMPORT SA")
    assert result == {("APOLO IMPORT SA", "MATRIZ"): ["c@apolo.com.py"]}


def test_expected_correos_by_sucursal_filtra_por_sucursal():
    tasks = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["a@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["b@apolo.com.py"]),
    ]
    result = expected_correos_by_sucursal(tasks, sucursal="BOX AHO AHO")
    assert result == {("NEOMARKET SA", "BOX AHO AHO"): ["b@apolo.com.py"]}


def test_expected_correos_by_sucursal_sin_correos_devuelve_lista_vacia():
    tasks = [_tarea("NEOMARKET SA", "BOX ABASTO", [])]
    result = expected_correos_by_sucursal(tasks)
    assert result == {("NEOMARKET SA", "BOX ABASTO"): []}


def test_expected_correos_by_sucursal_omite_filas_sin_sucursal():
    tasks = [_tarea("NEOMARKET SA", "", ["a@apolo.com.py"])]
    assert expected_correos_by_sucursal(tasks) == {}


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


SYNC_MEMBERS = {"111@apolo.com.py": 111, "222@apolo.com.py": 222}


def test_sync_sucursal_ya_coincide_no_llama_update():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.update_task_assignees.assert_not_called()


def test_sync_sucursal_sin_assignee_asigna_directo():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111], rem=[])


def test_sync_sucursal_auditor_distinto_remueve_y_agrega():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])


def test_sync_sucursal_co_responsables_asigna_todos():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO",
                            ["111@apolo.com.py", "222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[111, 222], rem=[111])


def test_sync_sucursal_sin_cambios_no_sincroniza_guest_access():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_sync_sucursal_con_cambios_comparte_y_revoca():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    client.add_guest_to_list.return_value = True
    client.remove_guest_from_list.return_value = True

    sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"], SYNC_MEMBERS, "space_1")

    client.add_guest_to_list.assert_called_once_with("l1", 222)
    client.remove_guest_from_list.assert_called_once_with("l1", 111)


def test_sync_sucursal_correo_no_encontrado_en_workspace_es_error():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["desconocido@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_folders.assert_not_called()


def test_sync_sucursal_sin_correos_esperados_no_hace_nada():
    client = MagicMock()

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", [], SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 0}
    client.get_folders.assert_not_called()


def test_sync_sucursal_folder_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_lists.assert_not_called()


def test_sync_sucursal_list_inexistente_es_error():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = []

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["111@apolo.com.py"],
                            SYNC_MEMBERS, "space_1")

    assert result == {"reasignadas": 0, "errores": 1}
    client.get_all_tasks.assert_not_called()


def test_sync_sucursal_dry_run_no_llama_api():
    client = MagicMock()
    client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    result = sync_sucursal(client, "NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"],
                            SYNC_MEMBERS, "space_1", dry_run=True)

    assert result == {"reasignadas": 1, "errores": 0}
    client.update_task_assignees.assert_not_called()
    client.add_guest_to_list.assert_not_called()
    client.remove_guest_from_list.assert_not_called()


def test_main_reasigna_segun_excel_y_reporta_total(monkeypatch, capsys):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"])]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]
    mock_client.add_guest_to_list.return_value = True
    mock_client.remove_guest_from_list.return_value = True

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_called_once_with("id_Tarea 1", add=[222], rem=[111])
    out = capsys.readouterr().out
    assert "Total: 1 reasignadas | 0 errores." in out


def test_main_dry_run_no_llama_update(monkeypatch):
    import sys

    tareas = [_tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"])]

    monkeypatch.setenv("CLICKUP_API_KEY", "key")
    monkeypatch.setenv("CLICKUP_TEAM_ID", "team1")
    monkeypatch.setattr(sys, "argv", ["reasignar_auditor.py", "--excel", "dummy.xlsx", "--dry-run"])

    mock_client = MagicMock()
    mock_client.get_members.return_value = SYNC_MEMBERS
    mock_client.get_space_by_name.return_value = "space_1"
    mock_client.get_folders.return_value = [{"id": "f1", "name": "NEOMARKET SA"}]
    mock_client.get_lists.return_value = [{"id": "l1", "name": "BOX ABASTO"}]
    mock_client.get_all_tasks.return_value = [_task("Tarea 1", "open", [111])]

    with patch("reasignar_auditor.parse_excel", return_value=tareas), \
         patch("reasignar_auditor.ClickUpClient", return_value=mock_client):
        reasignar_auditor.main()

    mock_client.update_task_assignees.assert_not_called()


def test_main_filtra_por_empresa_y_sucursal(monkeypatch):
    import sys

    tareas = [
        _tarea("NEOMARKET SA", "BOX ABASTO", ["222@apolo.com.py"]),
        _tarea("NEOMARKET SA", "BOX AHO AHO", ["222@apolo.com.py"]),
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
